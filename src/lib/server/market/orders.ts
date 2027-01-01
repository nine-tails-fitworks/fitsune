// The sell orders at stations, stored once for all visitors.
import { setImmediate, setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { Order, Reason } from '../../market/price.ts';
import type { Sql } from '../db.ts';
import { blocked, esi, EsiError, type Visitor } from '../esi.ts';
import { networkOf } from '../limits.ts';
import { errorCode, log } from '../log.ts';
import { places } from '../places.ts';

type Hub = { id: number; region: number };
type Row = { stationId: number; typeId: number; orders: Order[]; at: Date; expiresAt: Date };

/** An answer waits this long for EVE. What comes later is stored for the next one. */
const WAIT_MS = 3000;
/** Nothing new is asked for a request that began so long ago. */
const LINE_MS = 10_000;
const GROUP = 'market-order';
const MAX_PAGES = 20;
/** So many orders ESI puts on a page. */
const FULL_PAGE = 1000;
/** Calls of one visitor or household at once. The others wait in a line of their own, so that they are in nobody's way. */
const VISITOR_PLACES = 8;
const lines = new Map<string, { line: ReturnType<typeof places>; users: number }>();
/** What EVE is being asked for right now. */
const running = new Map<string, Promise<void>>();
/** When this process has stored something, for those who still wait in line for the same. */
const stored = new Map<string, number>();
/** Nobody waits as long as this. */
const STORED_MS = 60_000;

const read = (sql: Sql, hubs: Hub[], types: number[]) => sql<Row[]>`
  select station_id as "stationId", type_id as "typeId", orders, fetched_at as at, expires_at as "expiresAt"
  from market_orders where station_id = any(${hubs.map(({ id }) => id)}) and type_id = any(${types})`;

/**
 * The known orders of these types, after asking EVE for what is missing or past its Expires. Old ones stay when that
 * fails: `why` has the reason by station. `pending` has the stations for which EVE has not answered yet.
 */
export async function ordersAt(
  sql: Sql,
  hubs: Hub[],
  types: number[],
  visitor: Visitor,
): Promise<{ rows: Row[]; pending: Set<number>; why: Map<number, Reason> }> {
  const since = Date.now();
  const known = await read(sql, hubs, types);
  const fresh = new Set(known.filter(({ expiresAt }) => expiresAt.getTime() > Date.now()).map(({ stationId, typeId }) => `${stationId} ${typeId}`));
  const inStore = new Set(known.map(({ stationId, typeId }) => `${stationId} ${typeId}`));
  const isOld = ({ hub, type }: { hub: Hub; type: number }) => Number(inStore.has(`${hub.id} ${type}`));
  // First what has no price at all: a long list at many places needs more questions than a visitor has at once, and would
  // never get to its last place.
  const due = hubs.flatMap((hub) => types.filter((type) => !fresh.has(`${hub.id} ${type}`)).map((type) => ({ hub, type }))).sort((a, b) => isOld(a) - isOld(b));
  if (due.length === 0) return { rows: known, pending: new Set(), why: new Map() };

  const stop = blocked(GROUP, visitor);
  if (stop) {
    log('warn', 'prices not refreshed', { reason: stop });
    return { rows: known, pending: new Set(), why: new Map(due.map(({ hub }) => [hub.id, stop])) };
  }

  const key = visitor.signedIn ? visitor.visitor : networkOf(visitor.visitor);
  const own = lines.get(key) ?? { line: places(VISITOR_PLACES), users: 0 };
  lines.set(key, own);
  own.users++;
  const open = new Set(due);
  let next = 0;
  const reasons: Record<string, number> = {};
  const why = new Map<number, Reason>();
  const fail = ({ hub }: { hub: Hub }, reason: string, said: Reason) => {
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    if (why.get(hub.id) !== 'limit') why.set(hub.id, said);
  };
  const work = async () => {
    while (next < due.length) {
      // A long list must not fail one by one when nothing can be sent any more, or when EVE is too slow for it.
      const stop = blocked(GROUP, visitor) ?? (Date.now() > since + LINE_MS ? 'eve' : null);
      if (stop) {
        for (; next < due.length; next++) {
          fail(due[next]!, stop, stop);
          open.delete(due[next]!);
        }
        return;
      }
      const one = due[next++]!;
      try {
        if (!(await own.line.take())) throw new EsiError('BUSY');
        try {
          await refresh(sql, one.hub, one.type, visitor, since);
        } finally {
          own.line.leave();
        }
      } catch (error) {
        const reason = error instanceof EsiError ? error.code : errorCode(error);
        fail(one, reason, reason === 'TOO_MANY_CALLS' ? 'limit' : 'eve');
      } finally {
        open.delete(one);
      }
      // Other requests get their turn, also when nothing here had to wait.
      await setImmediate();
    }
  };
  const all = Promise.all(Array.from({ length: VISITOR_PLACES }, work)).then(() => {
    if (--own.users === 0) lines.delete(key);
    // Without the types: they are the fit of somebody.
    if (Object.keys(reasons).length > 0) log('warn', 'prices not refreshed', { reasons });
  });
  await Promise.race([all, sleep(WAIT_MS, undefined, { ref: false })]);
  const pending = new Set([...open].map(({ hub }) => hub.id));
  // What fails from here on belongs to what is pending.
  const failed = new Map(why);
  return { rows: await read(sql, hubs, types), pending, why: failed };
}

/** Joins the call of somebody else for the same, or uses what it has brought after `since`. */
async function refresh(sql: Sql, hub: Hub, type: number, visitor: Visitor, since: number): Promise<void> {
  const key = `${hub.id} ${type}`;
  for (let other; (other = running.get(key)); ) {
    try {
      return await other;
    } catch (error) {
      // That is about the other visitor only.
      if (!(error instanceof EsiError && error.code === 'TOO_MANY_CALLS')) throw error;
    }
  }
  if ((stored.get(key) ?? 0) >= since) return;
  const work = load(sql, hub, type, visitor).finally(() => running.delete(key));
  running.set(key, work);
  await work;
}

async function load(sql: Sql, hub: Hub, type: number, visitor: Visitor): Promise<void> {
  const { orders, expiresAt } = await ask(hub, type, visitor);
  await sql`
    insert into market_orders (station_id, type_id, orders, expires_at)
    values (${hub.id}, ${type}, ${sql.json(orders)}, ${expiresAt})
    on conflict (station_id, type_id) do update set orders = excluded.orders, fetched_at = now(), expires_at = excluded.expires_at`;
  const now = Date.now();
  const key = `${hub.id} ${type}`;
  stored.delete(key);
  stored.set(key, now);
  // The oldest come first.
  for (const [old, time] of stored) {
    if (time > now - STORED_MS) break;
    stored.delete(old);
  }
}

/** All pages or an EsiError. */
async function ask(hub: Hub, type: number, visitor: Visitor): Promise<{ orders: Order[]; expiresAt: Date }> {
  const schema = z.array(
    z.object({
      order_id: z.int(),
      type_id: z.literal(type),
      location_id: z.int(),
      is_buy_order: z.boolean(),
      price: z.number().positive(),
      volume_remain: z.int().min(0),
      min_volume: z.int().min(1),
    }),
  );
  // By id: an order can move to the next page between two calls.
  const orders = new Map<number, Order>();
  let expiresAt = new Date(8.64e15);
  let pages = 1;
  for (let page = 1; page <= pages; page++) {
    const answer = await esi(
      { path: `/markets/${hub.region}/orders?order_type=sell&type_id=${type}&page=${page}`, schema, group: GROUP },
      visitor,
    );
    if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
    // A full page that does not say how many there are may not be the only one.
    const all = answer.pages ?? (answer.data.length < FULL_PAGE ? 1 : NaN);
    // Another number of pages than before: they do not belong together.
    if (!(all >= 1 && all <= MAX_PAGES) || (page > 1 && all !== pages)) throw new EsiError('UNEXPECTED_ANSWER');
    pages = all;
    if (answer.expiresAt < expiresAt) expiresAt = answer.expiresAt;
    for (const { order_id, location_id, is_buy_order, price, volume_remain, min_volume } of answer.data) {
      if (location_id === hub.id && !is_buy_order) orders.set(order_id, { price, remain: volume_remain, min: min_volume });
    }
  }
  return { orders: [...orders.values()], expiresAt };
}
