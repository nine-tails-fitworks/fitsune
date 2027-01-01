// The names of the places where a character has things or clones. Which structures those are is worth a lot to spies.
import { texts } from '../i18n.ts';
import { HUBS } from '../market/places.ts';
import { forChanges, type Query, type Sql } from './db.ts';
import { EsiError } from './esi.ts';
import { free, take } from './limits.ts';
import { findPlace } from './library/places.ts';
import { errorCode, log } from './log.ts';
import { askUniverse, refusedBy, structure, whereSchema } from './market/structures.ts';
import { GROUPS } from './scopes.ts';
import { lockGrant, TokenError } from './tokens.ts';

const TEXTS = texts({
  de: { noAccess: 'Struktur ohne Zugang', unnamed: 'Struktur mit unbekanntem Namen', unknown: 'Unbekannter Ort', nameless: 'Ort ohne Namen' },
  en: { noAccess: 'Structure without access', unnamed: 'Structure with an unknown name', unknown: 'Unknown place', nameless: 'Place without a name' },
});

type Kind = 'assets' | 'clones';
/** What the places themselves were read with. */
const SCOPE: Record<Kind, string> = { assets: GROUPS.assets.scopes[0], clones: GROUPS.skills.scopes[3] };
const NAMES = GROUPS.markets.scopes[1];
/** One after the other, so that nobody waits long for the first ones. The rest follows the next time. */
const AT_ONCE = 10;
/** Each one counts against the 100 errors a minute of this whole server. So for all characters of an account together, however often it asks. */
const REFUSED = { name: 'refused names of places', max: 3, windowMs: 60_000 };

/** Asks for names that are missing here or old. Never throws. True when asking again brings more. */
export async function namePlaces(sql: Sql, accountId: string, characterId: number, kind: Kind, places: string[]): Promise<boolean> {
  try {
    if (places.length === 0) return false;
    const fresh = await sql<{ place: string }[]>`
      select place from place_name join character on character.id = character_id
      where account_id = ${accountId} and character_id = ${characterId} and kind = ${kind}
        and asked_at > now() - case when place_name.name is null then interval '1 day' else interval '30 days' end`;
    const known = new Set(fresh.map(({ place }) => place));
    const due = [...new Set(places)].filter((place) => !known.has(place) && !place.startsWith('other:'));
    let [asked, mayAsk] = [0, true];
    for (const place of due) {
      // What waits for a refusal to be allowed again has its turn with a later visit, so nobody has to ask for it soon.
      if (place.startsWith('structure:') && (!mayAsk || !free([[REFUSED, accountId]]))) continue;
      if (asked === AT_ONCE) return true;
      asked++;
      let [name, system]: [string | null, number | null] = [null, null];
      try {
        [name, system] = await ask(sql, accountId, characterId, place);
      } catch (error) {
        if (error instanceof TokenError && error.code === 'NOT_GRANTED') {
          mayAsk = false;
          continue;
        }
        if (!refusedBy(error)) throw error;
        take(REFUSED, accountId);
      }
      await forChanges(sql).begin(async (tx) => {
        if (!(await lockGrant(tx, accountId, characterId, SCOPE[kind]))) return;
        if (place.startsWith('structure:') && !(await lockGrant(tx, accountId, characterId, NAMES))) return;
        // Without the data nobody needs the name any more.
        await tx`
          insert into place_name (character_id, kind, place, name, system_id)
          select character_id, kind, ${place}, ${name || null}, ${system} from character_data where character_id = ${characterId} and kind = ${kind}
          on conflict (character_id, kind, place) do update set name = excluded.name, system_id = excluded.system_id, asked_at = now()`;
      });
    }
    return false;
  } catch (error) {
    // Without the place: the log must not say where somebody has something.
    log('warn', 'places not named', { reason: error instanceof EsiError || error instanceof TokenError ? error.code : errorCode(error) });
    return false;
  }
}

async function ask(sql: Sql, accountId: string, characterId: number, place: string): Promise<[name: string, system: number | null]> {
  const [kind, number] = place.split(':');
  const id = Number(number);
  if (kind === 'structure') {
    const { name, solar_system_id } = await structure(sql, accountId, characterId, id, true);
    return [name, solar_system_id ?? null];
  }
  const hub = HUBS.find((hub) => hub.id === id);
  if (hub) return [hub.name, findPlace(hub.system)?.system?.id ?? null];
  const { name, system_id } = await askUniverse(accountId, `${kind}s/${id}`, whereSchema);
  return [name, system_id ?? (kind === 'system' ? id : null)];
}

/** Of one character or of all of the account: what one of them can read, the player may know. */
export async function placeNames(sql: Query, accountId: string, kind: Kind, characterId: number | null = null): Promise<(place: string) => string> {
  // A name that one of them has read counts more than that another one was refused.
  const rows = await sql<{ place: string; name: string | null }[]>`
    select place, place_name.name from place_name join character on character.id = character_id
    where account_id = ${accountId} and kind = ${kind}
      and (${characterId}::bigint is null or character_id = ${characterId})
    order by place_name.name nulls first`;
  const names = new Map(rows.map(({ place, name }) => [place, name]));
  return (place) => names.get(place) ?? (place.startsWith('structure:') ? (names.has(place) ? TEXTS.noAccess : TEXTS.unnamed) : place.startsWith('other:') ? TEXTS.unknown : TEXTS.nameless);
}

/** The solar systems of the places with assets, as far as one of the characters has got them. */
export async function placeSystems(sql: Query, accountId: string): Promise<(place: string) => number | null> {
  const rows = await sql<{ place: string; system: number }[]>`
    select distinct place, system_id as system from place_name join character on character.id = character_id
    where account_id = ${accountId} and kind = 'assets' and system_id is not null`;
  const systems = new Map(rows.map(({ place, system }) => [place, system]));
  return (place) => (place.startsWith('system:') ? Number(place.slice('system:'.length)) : (systems.get(place) ?? null));
}
