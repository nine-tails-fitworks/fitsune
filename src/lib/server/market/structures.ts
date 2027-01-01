// The markets of player structures. Which ones there are and who may trade there is worth a lot to spies: every answer
// here needs a character of the asking account that has just shown EVE its access.
import { setImmediate, setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { HUBS } from '../../market/places.ts';
import type { Order, Reason } from '../../market/price.ts';
import { oneLine } from '../../sim/engine.ts';
import { forChanges, type Sql } from '../db.ts';
import { esi, EsiError } from '../esi.ts';
import { take } from '../limits.ts';
import { errorCode, log } from '../log.ts';
import { allPages, twice, type FreshPage } from '../pages.ts';
import { GROUPS } from '../scopes.ts';
import { accessToken, lockGrant, requireGrant, TokenError } from '../tokens.ts';
import { forgetNames, remembered } from './names.ts';
import { accessOf, appendPlace, stationEntry, structureEntry, type PlaceProblem } from './places.ts';

const [MARKET, NAMES, SEARCH] = GROUPS.markets.scopes;
/** An answer waits this long for EVE. What comes later is stored for the next one. */
const WAIT_MS = 3000;
/** After a load that failed for a reason that is not about one account. */
const REST_MS = 60_000;
/** With two structures these are 4 of the 20 calls the server makes at once. 2 are for assets, 12 for calls without a token. */
const PAGES_AT_ONCE = 2;
/** Types per insert, so that a long list does not hold up everybody. */
const CHUNK = 500;
/** Results of a search whose names are asked for, by kind. */
const MAX_FOUND = 10;
/** Each may end in a refusal, and those count against the 100 errors a minute of this whole server. */
export const CHECKS = { name: 'structure checks', max: 12, windowMs: 600_000 };

type Load = { accountId: string; structureId: number; run: () => Promise<void>; resolve: () => void; reject: (error: unknown) => void };
// shortcut: counted per process, move to the database when a second server runs
const LOADS_AT_ONCE = 2;
const loading = new Set<Load>();
/** In the order they came. */
const waiting: Load[] = [];
const rests = new Map<number, number>();
/** What an account is asking for right now. */
const refreshes = new Map<string, Promise<Reason | null>>();

export const refusedBy = (error: unknown) => error instanceof EsiError && (error.code === 'FORBIDDEN' || error.code === 'REJECTED');
/** These say nothing about the structure. A pause is for one character, or for all of ESI, and then nothing is sent anyway. */
const PERSONAL: EsiError['code'][] = ['FORBIDDEN', 'TOO_MANY_CALLS', 'PAUSED', 'BUSY'];
const isPersonal = (error: unknown) => error instanceof TokenError || (error instanceof EsiError && PERSONAL.includes(error.code));

export async function authFor(sql: Sql, accountId: string, characterId: number, scope: string) {
  const token = await accessToken(sql, accountId, characterId, scope);
  return { token, characterId, accountId, granted: () => requireGrant(sql, accountId, characterId, scope) };
}

const ordersOf = (structureId: number) =>
  z.array(
    z.object({
      order_id: z.int(),
      type_id: z.int().positive(),
      location_id: z.literal(structureId),
      is_buy_order: z.boolean(),
      price: z.number().positive(),
      volume_remain: z.int().min(0),
      min_volume: z.int().min(1),
    }),
  );
type Page = z.infer<ReturnType<typeof ordersOf>>;

/** A good answer to this is the only proof that the character may trade there. `sending` is called when EVE is really asked. */
async function askPage(
  sql: Sql,
  accountId: string,
  characterId: number,
  structureId: number,
  page: number,
  sending?: () => void,
): Promise<FreshPage<Page>> {
  const auth = await authFor(sql, accountId, characterId, MARKET);
  const granted = async () => {
    await auth.granted();
    sending?.();
  };
  const answer = await esi(
    { path: `/markets/structures/${structureId}?page=${page}`, schema: ordersOf(structureId), group: 'market-structure' },
    { ...auth, granted, bulk: true as const },
  );
  if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
  return answer;
}

/**
 * The orders of these types, for an account with access. Null: this account has none, or has lost it. `orders` is null as
 * long as they are not known. Asks EVE for what is past its Expires and for a proof older than an hour.
 */
export async function structureOrders(
  sql: Sql,
  accountId: string,
  structureId: number,
  types: number[],
): Promise<{ orders: Map<number, Order[]> | null; at: Date | null; pending: boolean; why: Reason | null } | null> {
  const key = `${accountId} ${structureId}`;
  let work = refreshes.get(key);
  if (!work) {
    work = refresh(sql, accountId, structureId).finally(() => refreshes.delete(key));
    refreshes.set(key, work);
  }
  const why = await Promise.race([work, sleep(WAIT_MS, 'pending' as const, { ref: false })]);
  const rows = await sql<{ at: Date; type: number | null; orders: Order[] }[]>`
    select fetched_at as at, type_id as type, orders
    from structure_market left join structure_order
      on structure_order.structure_id = structure_market.structure_id and type_id = any(${types})
    where structure_market.structure_id = ${structureId}`;
  // After reading: whatever ended the access meanwhile counts.
  const access = (await accessOf(sql, accountId)).filter((row) => row.structureId === structureId && !row.refused);
  if (access.length === 0) return null;
  const state = { pending: why === 'pending', why: why === 'pending' ? null : why };
  if (rows.length === 0 || !access.some(({ proven }) => proven)) return { orders: null, at: null, ...state };
  // The set is complete: what is not in it nobody sells there.
  const orders = new Map(types.map((type) => [type, [] as Order[]]));
  for (const row of rows) if (row.type !== null) orders.set(row.type, row.orders);
  return { orders, at: rows[0]!.at, ...state };
}

/** Never throws. The reason why there is nothing newer, null when all is well or no access is left. */
async function refresh(sql: Sql, accountId: string, structureId: number): Promise<Reason | null> {
  try {
    for (;;) {
      const [own] = (await accessOf(sql, accountId)).filter((row) => row.structureId === structureId && !row.refused);
      if (!own) return null;
      let { proven } = own;
      try {
        if (!proven) await prove(sql, accountId, own.characterId, structureId);
        proven = true;
        await load(sql, accountId, own.characterId, structureId);
        return null;
      } catch (error) {
        // REJECTED: a page that is gone, or without a proof the whole structure.
        if (refusedBy(error) && !(proven && (error as EsiError).code === 'REJECTED')) await refuse(sql, accountId, own.characterId, structureId);
        // Without a permission it is not among the next ones.
        else if (!(error instanceof TokenError) || error.code === 'UNAVAILABLE') throw error;
      }
    }
  } catch (error) {
    const reason = error instanceof EsiError || error instanceof TokenError ? error.code : errorCode(error);
    // Without the structure: the log must not say where somebody trades.
    log('warn', 'structure not refreshed', { reason });
    return reason === 'TOO_MANY_CALLS' ? 'limit' : 'eve';
  }
}

async function prove(sql: Sql, accountId: string, characterId: number, structureId: number, sending?: () => void): Promise<void> {
  await askPage(sql, accountId, characterId, structureId, 1, sending);
  await forChanges(sql).begin(async (tx) => {
    if (!(await lockGrant(tx, accountId, characterId, MARKET))) throw new TokenError('NOT_GRANTED');
    await tx`update structure_access set proved_at = now(), refused = false
      where character_id = ${characterId} and structure_id = ${structureId}`;
  });
}

const refuse = (sql: Sql, accountId: string, characterId: number, structureId: number) => sql`
  update structure_access set proved_at = null, refused = true from character
  where character.id = character_id and account_id = ${accountId} and character_id = ${characterId} and structure_id = ${structureId}`;

/** Loads the whole market when it is due. Waits for its turn, or for somebody else who loads the same. */
async function load(sql: Sql, accountId: string, characterId: number, structureId: number): Promise<void> {
  if (!(await isDue(sql, structureId))) return;
  await new Promise<void>((resolve, reject) => {
    waiting.push({ accountId, structureId, run: () => loadNow(sql, accountId, characterId, structureId), resolve, reject });
    startLoads();
  });
}

/** The first ones whose account loads nothing else. */
function startLoads(): void {
  while (loading.size < LOADS_AT_ONCE) {
    const index = waiting.findIndex((one) => [...loading].every((other) => other.accountId !== one.accountId && other.structureId !== one.structureId));
    if (index < 0) return;
    const [next] = waiting.splice(index, 1) as [Load];
    loading.add(next);
    next.run().then(() => endLoad(next, null), (error: unknown) => endLoad(next, error));
  }
}

function endLoad(ended: Load, error: unknown): void {
  loading.delete(ended);
  // Those who wait for the same get the same, unless it is about this account only: then the next one tries itself.
  const others = isPersonal(error) ? [] : waiting.filter(({ structureId }) => structureId === ended.structureId);
  for (const other of others) waiting.splice(waiting.indexOf(other), 1);
  for (const one of [ended, ...others]) {
    if (error === null) one.resolve();
    else one.reject(error);
  }
  startLoads();
}

const isDue = async (sql: Sql, structureId: number) =>
  (await sql`select from structure_market where structure_id = ${structureId} and expires_at > now()`).length === 0;

async function loadNow(sql: Sql, accountId: string, characterId: number, structureId: number): Promise<void> {
  try {
    // Somebody may have stored it since.
    if (!(await isDue(sql, structureId))) return;
    if ((rests.get(structureId) ?? 0) > Date.now()) throw new EsiError('UNAVAILABLE');
    rests.delete(structureId);
    const ask = (page: number) => askPage(sql, accountId, characterId, structureId, page);
    const set = await twice(() => allOrders(ask));
    await store(sql, accountId, characterId, structureId, set);
  } catch (error) {
    if (!isPersonal(error)) rests.set(structureId, Date.now() + REST_MS);
    throw error;
  }
}

type OrderSet = { orders: Map<number, { type: number; order: Order }>; expiresAt: Date };

/** The sell orders of all pages, or an error. */
async function allOrders(ask: (page: number) => Promise<FreshPage<Page>>): Promise<OrderSet> {
  // By id: an order can move to the next page between two calls.
  const orders: OrderSet['orders'] = new Map();
  const expiresAt = await allPages(ask, PAGES_AT_ONCE, (page) => {
    for (const { order_id, type_id, is_buy_order, price, volume_remain, min_volume } of page) {
      if (!is_buy_order) orders.set(order_id, { type: type_id, order: { price, remain: volume_remain, min: min_volume } });
    }
  });
  return { orders, expiresAt };
}

/** Exchanges the whole set at once: a reader sees the old or the new one. Nothing is written without the permission. */
async function store(sql: Sql, accountId: string, characterId: number, structureId: number, { orders, expiresAt }: OrderSet): Promise<void> {
  const byType = [...Map.groupBy(orders.values(), ({ type }) => type)];
  await setImmediate();
  await forChanges(sql).begin(async (tx) => {
    if (!(await lockGrant(tx, accountId, characterId, MARKET))) throw new TokenError('NOT_GRANTED');
    const { count } = await tx`update structure_access set proved_at = now()
      where character_id = ${characterId} and structure_id = ${structureId} and not refused`;
    // The place was removed meanwhile.
    if (count === 0) throw new TokenError('NOT_GRANTED');
    // At most every 5 minutes, whatever EVE says.
    await tx`
      insert into structure_market (structure_id, expires_at) values (${structureId}, greatest(${expiresAt}, now() + interval '5 minutes'))
      on conflict (structure_id) do update set fetched_at = now(), expires_at = excluded.expires_at`;
    await tx`delete from structure_order where structure_id = ${structureId}`;
    for (let i = 0; i < byType.length; i += CHUNK) {
      const rows = byType.slice(i, i + CHUNK).map(([type_id, list]) => ({ type_id, orders: list.map(({ order }) => order) }));
      await tx`insert into structure_order select ${structureId}, type_id, orders
        from jsonb_to_recordset(${tx.json(rows)}) as row (type_id bigint, orders jsonb)`;
      await setImmediate();
    }
  });
}

/** Text of strangers: one line without invisible signs, and not too long. Empty when nothing of it can be seen. U+2800 is an empty Braille sign. */
export const strangeName = z.string().transform((name) =>
  [...oneLine(name.replaceAll('\u2800', ' ').replaceAll(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, ''))].slice(0, 100).join('').trim(),
);
export const nameSchema = z.object({ name: strangeName });

/** Without it the name still counts. */
const systemId = z.int().positive().nullish().catch(null);
const structureSchema = nameSchema.extend({ solar_system_id: systemId });
export const whereSchema = nameSchema.extend({ system_id: systemId });

export const structureName = async (sql: Sql, accountId: string, characterId: number, structureId: number): Promise<string> =>
  (await structure(sql, accountId, characterId, structureId)).name;

/** `bulk`: nobody has clicked for it, so it leaves the calls for that alone. */
export async function structure(sql: Sql, accountId: string, characterId: number, structureId: number, bulk = false): Promise<{ name: string; solar_system_id?: number | null }> {
  const answer = await esi(
    { path: `/universe/structures/${structureId}`, schema: structureSchema, group: 'universe-structure' },
    { ...(await authFor(sql, accountId, characterId, NAMES)), ...(bulk && { bulk }) },
  );
  if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
  return answer.data;
}

/** Of a station, a system or a constellation. Public, so EVE does not get the character. */
export async function askUniverse<T>(accountId: string, path: string, schema: z.ZodType<T>): Promise<T> {
  const answer = await esi({ path: `/universe/${path}`, schema, group: 'universe' }, { visitor: accountId, signedIn: true });
  if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
  return answer.data;
}
const stationSchema = nameSchema.extend({ system_id: z.int().positive() });

export type FoundPlaces = { found: { id: string; name: string }[]; /** There are more than these. */ more: boolean; /** EVE did not give all of the names. */ cut: boolean };

/** Stations and the structures this character may dock at. Throws a TokenError or an EsiError. */
export async function searchPlaces(sql: Sql, accountId: string, characterId: number, text: string): Promise<FoundPlaces> {
  const ids = z.array(z.int().positive()).default([]);
  const answer = await esi(
    {
      path: `/characters/${characterId}/search?categories=structure,station&search=${encodeURIComponent(text)}`,
      schema: z.object({ structure: ids, station: ids }),
      group: 'char-search',
    },
    await authFor(sql, accountId, characterId, SEARCH),
  );
  if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
  const { structure, station } = answer.data;
  const found: FoundPlaces['found'] = [];
  let missing: unknown = null;
  const add = async (id: string, owner: [accountId: string, characterId: number] | null, ask: () => Promise<string>) => {
    try {
      const name = await remembered(owner, id, ask);
      if (name) found.push({ id, name });
      return true;
    } catch (error) {
      if (!(error instanceof EsiError)) throw error;
      missing = error;
      return false;
    }
  };
  // One after the other and only until the first refusal, because each one counts against the whole server.
  for (const id of structure.slice(0, MAX_FOUND)) {
    if (!(await add(`structure:${id}`, [accountId, characterId], () => structureName(sql, accountId, characterId, id)))) break;
  }
  for (const id of station.slice(0, MAX_FOUND)) {
    const name = async () => HUBS.find((hub) => hub.id === id)?.name ?? (await askUniverse(accountId, `stations/${id}`, stationSchema)).name;
    if (!(await add(`station:${id}`, null, name))) break;
  }
  if (found.length === 0 && missing) throw missing;
  // It may have been switched off while EVE answered.
  await requireGrant(sql, accountId, characterId, SEARCH).catch((error: unknown) => {
    // Kept after the switch had forgotten the others.
    forgetNames(accountId, characterId);
    throw error;
  });
  return { found, more: Math.max(structure.length, station.length) > MAX_FOUND, cut: missing !== null };
}

/** UNKNOWN: there is no such place, or this character has no access to it. */
export async function addStation(sql: Sql, accountId: string, id: number): Promise<PlaceProblem | null> {
  let station = HUBS.find((hub) => hub.id === id);
  if (!station) {
    try {
      const { name, system_id } = await askUniverse(accountId, `stations/${id}`, stationSchema);
      const { constellation_id } = await askUniverse(accountId, `systems/${system_id}`, z.object({ constellation_id: z.int().positive() }));
      const { region_id } = await askUniverse(accountId, `constellations/${constellation_id}`, z.object({ region_id: z.int().positive() }));
      if (!name) throw new EsiError('UNEXPECTED_ANSWER');
      station = { id, name, region: region_id, system: '' };
    } catch (error) {
      if (refusedBy(error)) return 'UNKNOWN';
      throw error;
    }
  }
  const entry = stationEntry(station);
  return sql.begin((tx) => appendPlace(tx, accountId, entry));
}

/** Like addStation. The market is asked first, so that everything EVE refuses costs the same one call. */
export async function addStructure(sql: Sql, accountId: string, characterId: number, structureId: number): Promise<PlaceProblem | null> {
  let name: string;
  try {
    await askPage(sql, accountId, characterId, structureId, 1);
    name = await structureName(sql, accountId, characterId, structureId);
    if (!name) throw new EsiError('UNEXPECTED_ANSWER');
  } catch (error) {
    if (refusedBy(error)) return 'UNKNOWN';
    throw error;
  }
  return sql.begin(async (tx) => {
    const problem = await appendPlace(tx, accountId, structureEntry(structureId));
    if (problem) return problem;
    // The place goes too when this throws.
    if (!(await lockGrant(tx, accountId, characterId, MARKET))) throw new TokenError('NOT_GRANTED');
    await tx`
      insert into structure_access (character_id, structure_id, name, proved_at) values (${characterId}, ${structureId}, ${name}, now())
      on conflict (character_id, structure_id) do update set name = excluded.name, proved_at = now(), refused = false`;
    return null;
  });
}

/**
 * Asks EVE once more after a refusal. Null: a character may trade there again. RESTING: the refusal is so new that EVE is
 * not asked, see esi(), and nothing is counted. OFTEN: no check is left.
 */
export async function checkAgain(sql: Sql, accountId: string, structureId: number): Promise<'UNKNOWN' | 'RESTING' | 'OFTEN' | null> {
  const mine = (await accessOf(sql, accountId)).filter((row) => row.structureId === structureId);
  if (mine.some(({ refused }) => !refused)) return null;
  let asked = false;
  let often = false;
  const count = () => {
    often = !take(CHECKS, accountId);
    if (often) throw new EsiError('TOO_MANY_CALLS');
    asked = true;
  };
  for (const { characterId } of mine) {
    try {
      await prove(sql, accountId, characterId, structureId, count);
      return null;
    } catch (error) {
      if (often) return 'OFTEN';
      if (!refusedBy(error)) throw error;
    }
  }
  return asked || mine.length === 0 ? 'UNKNOWN' : 'RESTING';
}
