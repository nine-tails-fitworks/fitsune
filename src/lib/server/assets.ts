// What the characters of an account own. Valuable for spies: the account is in every query, and nothing of it in the log.
import { setImmediate, setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { Need } from '../market/loader.ts';
import { isMutated } from '../bench/sheet.ts';
import { isOut, leftToBuy, stock, type Asset, type OwnStock } from '../market/stock.ts';
import { oneLine } from '../sim/engine.ts';
import { forChanges, type Query, type Sql } from './db.ts';
import { esi, EsiError } from './esi.ts';
import { serverSde } from './fits/ships.ts';
import { errorCode, log } from './log.ts';
import { authFor } from './market/structures.ts';
import { allPages, twice } from './pages.ts';
import { places } from './places.ts';
import { allows, GROUPS, type Grant } from './scopes.ts';
import { lockGrant, TokenError } from './tokens.ts';
import { namePlaces, placeNames } from './where.ts';

const SCOPE = GROUPS.assets.scopes[0];
/** An answer waits this long for EVE. What comes later is stored for the next one. */
const WAIT_MS = 3000;
/** After a load that failed. */
const REST_MS = 5 * 60_000;
/** Rows per insert, so that a long list does not hold up everybody. */
const CHUNK = 1000;
const SHIP = 6;
/** Slots of a ship, and the bays whose content belongs to its fit. */
const FITTED = /^((Hi|Med|Lo|SubSystem|Service)Slot\d|FighterTube\d|FighterBay$|DroneBay$)/;
/** In a head and not in a hangar. */
const WORN = ['Implant', 'Booster', 'Skill'];
/** EVE destroys a rig that is taken out, so nobody has it for another ship. Kept only with the ship it is in. */
const RIG = /^RigSlot/;
/** More kinds of things than this are not kept of one ship. A fit cannot have more either, see MAX_FIT_ITEMS. */
const MOST_CONTENT = 512;
/** As many as EVE names at once. */
const NAMED_AT_ONCE = 1000;
/** After so many refusals for one character nobody asks on: EVE counts them for all of Fitsune. */
const MOST_REFUSED = 8;
const MAX_NAME = 100;
/** Ships per insert: one can have some KB in it. */
const SHIPS_CHUNK = 200;
const namesSchema = z.array(z.object({ item_id: z.int(), name: z.string() }));

// Characters of all accounts together, one page at a time each.
const background = places(2);
// shortcut: kept per process, move to the database when a second server runs
const rests = new Map<number, number>();
const running = new Map<string, Promise<boolean>>();
/** Accounts whose places are being named. */
const naming = new Set<string>();

/** The next sync takes this character without a rest, because what it may do has just changed. */
export const expediteAssets = (characterId: number) => void rests.delete(characterId);

const pageSchema = z.array(
  z.object({
    item_id: z.int(),
    type_id: z.int().positive(),
    location_id: z.int().min(0),
    location_type: z.string(),
    location_flag: z.string(),
    // Some lists of EVE have -1 for a single piece.
    quantity: z.int().transform((quantity) => Math.max(1, quantity)),
    is_singleton: z.boolean(),
    is_blueprint_copy: z.boolean().optional(),
  }),
);
type Item = z.infer<typeof pageSchema>[number];
type Stored = Omit<Asset, 'character'>;
type BuiltShip = { type: number; rigs: number[]; count: number };
/** What is in a ship. `flag` is the place as EVE calls it. `item` only for mutated parts: EVE gives their values by it. */
export type Content = { flag: string; type: number; quantity: number; item?: number };
type OwnShip = { id: number; type: number; place: string; content: Content[]; /** So many kinds are not in it. */ left: number };

type Owner = Grant & { id: number; name: string; at: Date | null; due: boolean };
export const ownersOf = (sql: Query, accountId: string) => sql<Owner[]>`
  select character.id, name, coalesce(scopes, '{}') as scopes, groups_off as off, fetched_at as at, coalesce(expires_at <= now(), true) as due
  from character
    left join character_token on character_token.character_id = character.id
    left join character_data on character_data.character_id = character.id and kind = 'assets'
  where account_id = ${accountId} order by name, character.id`;

/** Fetches the assets that are missing here or past their Expires. Never throws. True when some are still waiting for their turn. */
export function syncAssets(sql: Sql, accountId: string): Promise<boolean> {
  let work = running.get(accountId);
  if (!work) {
    work = loadDue(sql, accountId).finally(() => running.delete(accountId));
    running.set(accountId, work);
  }
  return work;
}

async function loadDue(sql: Sql, accountId: string): Promise<boolean> {
  try {
    for (const owner of await ownersOf(sql, accountId)) {
      if (!owner.due || !allows(owner, SCOPE) || (rests.get(owner.id) ?? 0) > Date.now()) continue;
      if (!(await background.take())) return true;
      try {
        await load(sql, accountId, owner.id);
        rests.delete(owner.id);
      } catch (error) {
        // One that fails must not stop the others.
        rests.set(owner.id, Date.now() + REST_MS);
        log('warn', 'assets not refreshed', { reason: error instanceof EsiError || error instanceof TokenError ? error.code : errorCode(error) });
      } finally {
        background.leave();
      }
    }
  } catch (error) {
    log('error', 'assets not refreshed', { reason: errorCode(error) });
  }
  return false;
}

async function load(sql: Sql, accountId: string, characterId: number): Promise<void> {
  const ask = async (page: number) => {
    const auth = await authFor(sql, accountId, characterId, SCOPE);
    const answer = await esi({ path: `/characters/${characterId}/assets?page=${page}`, schema: pageSchema, group: 'char-asset' }, { ...auth, bulk: true as const });
    if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
    return answer;
  };
  const { items, expiresAt } = await twice(async () => {
    // By id: a thing can move to the next page between two calls.
    // shortcut: one that moves to a page read before is missing until the next load. Load twice and compare when players notice it.
    const items = new Map<number, Item>();
    const expiresAt = await allPages(ask, 1, (page) => page.forEach((item) => items.set(item.item_id, item)));
    return { items, expiresAt };
  });
  const sde = await serverSde();
  const isShip = (type: number) => sde?.type(type)?.categoryId === SHIP;
  const { rows, ships } = await summedUp(items, isShip);
  const own = await ownShipsIn(items, isShip, (type) => sde !== undefined && isMutated({ type_id: type }, sde));
  const names = await shipNames(sql, accountId, characterId, own.map(({ id }) => id));
  // Exchanged at once: a reader sees the old or the new ones. Nothing is written without the permission.
  await forChanges(sql).begin(async (tx) => {
    if (!(await lockGrant(tx, accountId, characterId, SCOPE))) return;
    // At most every 5 minutes, whatever EVE says.
    await tx`
      insert into character_data (character_id, kind, data, expires_at)
      values (${characterId}, 'assets', '{}', greatest(${expiresAt}, now() + interval '5 minutes'))
      on conflict (character_id, kind) do update set fetched_at = now(), expires_at = excluded.expires_at`;
    await tx`delete from asset where character_id = ${characterId}`;
    for (let i = 0; i < rows.length; i += CHUNK) {
      await tx`insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity)
        select ${characterId}, type, place, fitted, copy, assembled, quantity from jsonb_to_recordset(${tx.json(rows.slice(i, i + CHUNK))})
          as row (type bigint, place text, fitted boolean, copy boolean, assembled boolean, quantity bigint)`;
      await setImmediate();
    }
    await tx`delete from built_ship where character_id = ${characterId}`;
    for (let i = 0; i < ships.length; i += CHUNK) {
      await tx`insert into built_ship (character_id, ship_type_id, rigs, count)
        select ${characterId}, type, rigs, count from jsonb_to_recordset(${tx.json(ships.slice(i, i + CHUNK))}) as row (type bigint, rigs bigint[], count integer)`;
      await setImmediate();
    }
    // Without an answer a ship keeps the name it had.
    const old = await tx<{ id: number; name: string | null }[]>`delete from own_ship where character_id = ${characterId} returning item_id as id, name`;
    const before = new Map(old.map(({ id, name }) => [id, name]));
    for (let i = 0; i < own.length; i += SHIPS_CHUNK) {
      const some = own.slice(i, i + SHIPS_CHUNK).map((ship) => ({ ...ship, name: (names.has(ship.id) ? names.get(ship.id) : before.get(ship.id)) ?? null }));
      await tx`insert into own_ship (character_id, item_id, ship_type_id, place, name, content, left_out)
        select ${characterId}, id, type, place, name, content, "left" from jsonb_to_recordset(${tx.json(some)}) as row (id bigint, type bigint, place text, name text, content jsonb, "left" integer)`;
      await setImmediate();
    }
    await tx`delete from place_name where character_id = ${characterId} and kind = 'assets'
      and place not in (select place from asset where character_id = ${characterId})`;
  });
}

/** One row for the same type at the same place, whatever container or ship it is in. And the ships that can be flown, with their rigs. */
async function summedUp(items: Map<number, Item>, isShip: (type: number) => boolean): Promise<{ rows: Stored[]; ships: BuiltShip[] }> {
  const rows = new Map<string, Stored>();
  /** By the item they are in. */
  const rigs = new Map<number, number[]>();
  const built: Item[] = [];
  let count = 0;
  for (const item of items.values()) {
    if (++count % 20_000 === 0) await setImmediate();
    if (RIG.test(item.location_flag)) {
      const same = rigs.get(item.location_id);
      if (same) same.push(item.type_id);
      else rigs.set(item.location_id, [item.type_id]);
      continue;
    }
    if (WORN.includes(item.location_flag)) continue;
    const fitted = FITTED.test(item.location_flag);
    const row: Stored = {
      type: item.type_id,
      quantity: item.quantity,
      place: placeOf(item, items),
      fitted,
      copy: item.is_blueprint_copy ?? false,
      assembled: item.is_singleton && isShip(item.type_id),
    };
    if (row.assembled && !isOut(row.place)) built.push(item);
    const key = `${row.type} ${row.place} ${row.fitted} ${row.copy} ${row.assembled}`;
    const known = rows.get(key);
    if (known) known.quantity += row.quantity;
    else rows.set(key, row);
  }
  const ships = new Map<string, BuiltShip>();
  for (const { item_id, type_id } of built) {
    const ship = { type: type_id, rigs: (rigs.get(item_id) ?? []).sort((a, b) => a - b), count: 1 };
    const key = `${ship.type} ${ship.rigs}`;
    const known = ships.get(key);
    if (known) known.count++;
    else ships.set(key, ship);
  }
  return { rows: [...rows.values()], ships: [...ships.values()] };
}

/** Each ship that is unpacked, with what is in it, also in containers there. A ship in it is cargo, and what is in that one belongs to that one. */
async function ownShipsIn(items: Map<number, Item>, isShip: (type: number) => boolean, isMutated: (type: number) => boolean): Promise<OwnShip[]> {
  const built = ({ is_singleton, is_blueprint_copy, type_id }: Item) => is_singleton && !is_blueprint_copy && isShip(type_id);
  const inside = new Map<number, Map<string, Content>>();
  let count = 0;
  for (const item of items.values()) {
    if (++count % 20_000 === 0) await setImmediate();
    if (built(item) && !inside.has(item.item_id)) inside.set(item.item_id, new Map());
    if (WORN.includes(item.location_flag)) continue;
    let [inner, outer] = [item, items.get(item.location_id)];
    for (let depth = 0; outer && !built(outer) && depth < 20; depth++) [inner, outer] = [outer, items.get(outer.location_id)];
    if (!outer || !built(outer)) continue;
    const content = inside.get(outer.item_id) ?? new Map<string, Content>();
    inside.set(outer.item_id, content);
    const flag = /^\w{1,40}$/.test(inner.location_flag) ? inner.location_flag : 'Unknown';
    const own = isMutated(item.type_id) && isPart(flag);
    const key = `${flag} ${item.type_id} ${own ? item.item_id : ''}`;
    const known = content.get(key);
    if (known) known.quantity += item.quantity;
    else content.set(key, { flag, type: item.type_id, quantity: item.quantity, ...(own && { item: item.item_id }) });
  }
  return [...inside].map(([id, content]) => {
    const ship = items.get(id)!;
    // What is built in comes first, so that only cargo is left out.
    const all = [...content.values()].sort((a, b) => Number(isPart(b.flag)) - Number(isPart(a.flag)) || a.flag.localeCompare(b.flag, 'en') || a.type - b.type);
    return { id, type: ship.type_id, place: placeOf(ship, items), content: all.slice(0, MOST_CONTENT), left: Math.max(0, all.length - MOST_CONTENT) };
  });
}

/** Whether what is there belongs to the fit and is no cargo. */
export const isPart = (flag: string) => FITTED.test(flag) || RIG.test(flag);

/**
 * What the player calls these ships, null for one without a name. One that is not in the answer was not answered. It only reads, though EVE
 * wants a POST. Never throws: without the names everything else is still worth having.
 */
async function shipNames(sql: Sql, accountId: string, characterId: number, ids: number[]): Promise<Map<number, string | null>> {
  const names = new Map<number, string | null>();
  const batches: number[][] = [];
  for (let i = 0; i < ids.length; i += NAMED_AT_ONCE) batches.push(ids.slice(i, i + NAMED_AT_ONCE));
  let refused = 0;
  // It grows while it runs.
  for (const batch of batches) {
    try {
      const auth = await authFor(sql, accountId, characterId, SCOPE);
      const route = { method: 'POST' as const, path: `/characters/${characterId}/assets/names`, body: batch, schema: namesSchema, group: 'char-asset' };
      const answer = await esi(route, { ...auth, bulk: true as const });
      if (answer.status !== 'fresh') break;
      for (const { item_id, name } of answer.data) {
        const line = [...oneLine(name)].slice(0, MAX_NAME).join('').trim();
        // So EVE says that it has none.
        names.set(item_id, line && line !== 'None' ? line : null);
      }
    } catch (error) {
      log('warn', 'ships not named', { reason: error instanceof EsiError || error instanceof TokenError ? error.code : errorCode(error) });
      // One ship that is gone since the list was made fails all of them.
      if (!(error instanceof EsiError && error.code === 'REJECTED') || ++refused >= MOST_REFUSED) break;
      const half = Math.ceil(batch.length / 2);
      if (batch.length > 1) batches.push(batch.slice(0, half), batch.slice(half));
    }
  }
  return names;
}

/** Out of containers and ships, however deep. */
function placeOf(item: Item, items: Map<number, Item>): string {
  let outer = item;
  for (let depth = 0; ; depth++) {
    // Nobody can fetch it from there at once. And no list of EVE goes round in circles, but this one is not ours.
    if (outer.location_flag === 'AssetSafety' || depth > 20) return 'other:0';
    const next = items.get(outer.location_id);
    if (!next) break;
    outer = next;
  }
  // A structure is an item that is not in the list.
  const kind = { station: 'station', solar_system: 'system', item: 'structure' }[outer.location_type] ?? 'other';
  return `${kind}:${outer.location_id}`;
}

type Wanted = number[] | 'ships';
const wantedTypes = async (types: Wanted) => (types === 'ships' ? ((await serverSde())?.typesInCategory(SHIP).map(({ id }) => id) ?? []) : types);
/** One that is assembled was a ship when it was fetched, also when the game data of now do not know it. */
const isWanted = (sql: Sql, types: Wanted, ids: number[]) => (types === 'ships' ? sql`(assembled or type_id = any(${ids}))` : sql`type_id = any(${ids})`);

/**
 * What the account owns of these types, or of all ships. With `refresh` it asks EVE for what is due and waits a few seconds at most,
 * without it only what is stored counts.
 */
export async function ownStock(sql: Sql, accountId: string, types: Wanted, refresh: boolean): Promise<OwnStock> {
  let [more, unnamed] = [refresh, refresh];
  const work = async () => {
    more = await syncAssets(sql, accountId);
    unnamed = await nameThem(sql, accountId, types);
  };
  if (refresh) await Promise.race([work(), sleep(WAIT_MS, undefined, { ref: false })]);
  // What comes from now on may not be in what is read below.
  const [pending, naming] = [more, unnamed];
  const owners = await ownersOf(sql, accountId);
  // Whoever has lost the permission shows nothing old either.
  const known = owners.filter((owner) => owner.at && allows(owner, SCOPE));
  const times = known.map(({ at }) => at!.getTime());
  const ids = await wantedTypes(types);
  const rows = await sql<Asset[]>`
    select character.name as character, type_id as type, quantity, place, fitted, copy, assembled
    from asset join character on character.id = character_id
    where account_id = ${accountId} and character_id = any(${known.map(({ id }) => id)}) and ${isWanted(sql, types, ids)}
    order by character.name, character_id, type_id, place, quantity desc`;
  const nameOf = await placeNames(sql, accountId, 'assets');
  const isResting = ({ id }: Owner) => (rests.get(id) ?? 0) > Date.now();
  const names = (some: Owner[]) => some.map(({ name }) => name);
  // Also one that was switched on after the load had begun. One that has failed rests.
  const loading = refresh ? owners.filter((owner) => !owner.at && allows(owner, SCOPE) && !isResting(owner)) : [];
  return {
    assets: [...rows],
    places: Object.fromEntries(rows.map(({ place }) => [place, nameOf(place)])),
    at: known.length > 0 ? new Date(Math.min(...times)).toISOString() : null,
    latest: known.length > 0 ? new Date(Math.max(...times)).toISOString() : null,
    pending: pending || loading.length > 0,
    naming,
    loading: names(loading),
    without: names(owners.filter((owner) => !known.includes(owner) && !loading.includes(owner))),
    denied: names(owners.filter((owner) => !allows(owner, SCOPE))),
    failed: names(owners.filter((owner) => allows(owner, SCOPE) && isResting(owner))),
  };
}

/** What the address of a shopping page says about the own stock. Without it everything is bought. */
export const stockQuery = (query: URLSearchParams) => ({ stock: query.get('bestand') === 'ab', fitted: query.get('verbaut') === 'mit' });

/** What is left to buy of a list, from what is stored. `own` is about all of the `shown` types. */
export async function stockLeft(sql: Sql, accountId: string, needs: Need[], use: { stock: boolean; fitted: boolean }, shown = needs): Promise<{ own: OwnStock; left: Need[] }> {
  const own = await ownStock(sql, accountId, shown.map(({ type }) => type), false);
  return { own, left: use.stock ? leftToBuy(stock(own.assets, needs, { fitted: use.fitted }).parts) : needs };
}

/** Only places that are shown. Once at a time for an account, or two would ask for the same. Never throws. */
async function nameThem(sql: Sql, accountId: string, types: Wanted): Promise<boolean> {
  if (naming.has(accountId)) return true;
  naming.add(accountId);
  try {
    const ids = await wantedTypes(types);
    const rows = await sql<{ characterId: number; places: string[] }[]>`
      select character_id as "characterId", array_agg(distinct place) as places from asset join character on character.id = character_id
      where account_id = ${accountId} and ${isWanted(sql, types, ids)} group by character_id`;
    let more = false;
    for (const { characterId, places } of rows) more = (await namePlaces(sql, accountId, characterId, 'assets', places)) || more;
    return more;
  } catch (error) {
    log('error', 'places not named', { reason: errorCode(error) });
    return false;
  } finally {
    naming.delete(accountId);
  }
}
