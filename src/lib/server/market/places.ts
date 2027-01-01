// The trade places an account has chosen. Without a choice of its own it has the trade hubs.
import { HUBS, type OwnPlace } from '../../market/places.ts';
import { texts } from '../../i18n.ts';
import type { Query, Sql } from '../db.ts';
import { allows, GROUPS, type Grant } from '../scopes.ts';

/** As many as POST /preise takes at once. */
export const MAX_PLACES = 10;
export const MAX_ISK_PER_M3 = 1_000_000;
export const PLACE_TEXTS = texts({
  de: {
    /** The same words for a place that does not exist, belongs to somebody else or refuses. */
    unknown: 'Diesen Handelsplatz gibt es nicht, oder du hast dort keinen Zugang.',
    noAccess: 'Struktur ohne Zugang',
  },
  en: { unknown: 'This trading place does not exist, or you have no access there.', noAccess: 'Structure without access' },
});

type Kind = 'station' | 'structure';
/** A row of market_place. Only stations have a name and a region here. */
type Entry = { kind: Kind; placeId: number; iskPerM3: number; name: string | null; region: number | null };
export type Station = { id: number; region: number; name: string };
export type Place = OwnPlace & { kind: Kind; placeId: number; region: number | null };
/** FULL: no more places than MAX_PLACES. LAST: one has to stay as the standard. UNKNOWN: not a place of this account. */
export type PlaceProblem = 'FULL' | 'LAST' | 'UNKNOWN';

export const stationEntry = ({ id, region, name }: Station): Entry => ({ kind: 'station', placeId: id, iskPerM3: 0, name, region });
export const structureEntry = (placeId: number): Entry => ({ kind: 'structure', placeId, iskPerM3: 0, name: null, region: null });
export const placeIdOf = ({ kind, placeId }: Pick<Entry, 'kind' | 'placeId'>) => `${kind}:${placeId}`;

async function entriesOf(sql: Query, accountId: string): Promise<Entry[]> {
  const rows = await sql<Entry[]>`
    select kind, place_id as "placeId", isk_per_m3 as "iskPerM3", name, region_id as region
    from market_place where account_id = ${accountId} order by position`;
  return rows.length > 0 ? [...rows] : HUBS.map(stationEntry);
}

export type Access = { characterId: number; structureId: number; name: string; refused: boolean; /** Within the last hour. */ proven: boolean };

/** What the characters of this account have shown to EVE, without those whose permission is gone. The latest proof comes first. */
export async function accessOf(sql: Query, accountId: string): Promise<Access[]> {
  const rows = await sql<(Access & Grant)[]>`
    select structure_access.character_id as "characterId", structure_id as "structureId", structure_access.name, refused,
      coalesce(proved_at > now() - interval '1 hour', false) as proven, scopes, groups_off as off
    from structure_access join character on character.id = structure_access.character_id
      join character_token on character_token.character_id = character.id
    where account_id = ${accountId} order by proved_at desc nulls last, character.id`;
  return rows.filter((row) => allows(row, GROUPS.markets.scopes[0]));
}

/** In the order of the account, the first one is the standard. */
export async function placesOf(sql: Query, accountId: string): Promise<Place[]> {
  const entries = await entriesOf(sql, accountId);
  const access = entries.some(({ kind }) => kind === 'structure') ? await accessOf(sql, accountId) : [];
  return entries.map(({ name, ...entry }) => {
    const mine = access.filter(({ structureId }) => entry.kind === 'structure' && structureId === entry.placeId);
    return {
      ...entry,
      id: placeIdOf(entry),
      name: name ?? mine[0]?.name ?? PLACE_TEXTS.noAccess,
      refused: entry.kind === 'structure' && !mine.some(({ refused }) => !refused),
    };
  });
}

/** Needs a transaction. Locks the account, so that two changes at once do not undo each other. */
async function rewrite(tx: Query, accountId: string, edit: (entries: Entry[]) => Entry[] | PlaceProblem): Promise<PlaceProblem | null> {
  const account = await tx`select from account where id = ${accountId} for update`;
  // Deleted meanwhile.
  if (account.length === 0) return 'UNKNOWN';
  const entries = edit(await entriesOf(tx, accountId));
  if (typeof entries === 'string') return entries;
  await tx`delete from market_place where account_id = ${accountId}`;
  await tx`insert into market_place ${tx(
    entries.map(({ kind, placeId, iskPerM3, name, region }, position) => ({
      account_id: accountId, kind, place_id: placeId, position, isk_per_m3: iskPerM3, name, region_id: region,
    })),
  )}`;
  return null;
}

/** Adds it at the end. One that is there already stays as it is. Needs a transaction. */
export const appendPlace = (tx: Query, accountId: string, entry: Entry): Promise<PlaceProblem | null> =>
  rewrite(tx, accountId, (entries) => {
    if (entries.some((known) => placeIdOf(known) === placeIdOf(entry))) return entries;
    return entries.length < MAX_PLACES ? [...entries, entry] : 'FULL';
  });

/** `change`: one step towards the start or the end of the list, away from it, or what the haul from there costs. */
export async function changePlace(
  sql: Sql,
  accountId: string,
  id: string,
  change: 'up' | 'down' | 'remove' | { iskPerM3: number },
): Promise<PlaceProblem | null> {
  return sql.begin(async (tx) => {
    let gone: Entry | undefined;
    const problem = await rewrite(tx, accountId, (entries) => {
      const index = entries.findIndex((entry) => placeIdOf(entry) === id);
      const entry = entries[index];
      if (!entry) return 'UNKNOWN';
      if (typeof change === 'object') return entries.with(index, { ...entry, ...change });
      const others = entries.toSpliced(index, 1);
      if (change !== 'remove') return others.toSpliced(change === 'up' ? Math.max(0, index - 1) : index + 1, 0, entry);
      if (others.length === 0) return 'LAST';
      gone = entry;
      return others;
    });
    if (gone?.kind === 'structure') {
      await tx`delete from structure_access using character
        where character.id = character_id and account_id = ${accountId} and structure_id = ${gone.placeId}`;
    }
    return problem;
  });
}

/**
 * Forgets which structures this character has access to, and the places nobody else in the account has shown access to.
 * Needs a transaction that has locked the account.
 */
export async function forgetStructures(tx: Query, accountId: string, characterId: number): Promise<void> {
  await tx`delete from structure_access using character
    where character.id = character_id and account_id = ${accountId} and character_id = ${characterId}`;
  // The names of others came with the same permission.
  await tx`delete from place_name using character
    where character.id = character_id and account_id = ${accountId} and character_id = ${characterId} and place like 'structure:%'`;
  await tx`delete from market_place where account_id = ${accountId} and kind = 'structure' and not exists (
    select from structure_access join character on character.id = character_id
    where character.account_id = ${accountId} and structure_id = place_id)`;
}
