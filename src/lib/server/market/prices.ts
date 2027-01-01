// What is sold at some places, for whoever may see it. Everything on the server that needs a price comes through here.
import { HUBS, PLEX } from '../../market/places.ts';
import { walk, type Order, type Prices, type Reason } from '../../market/price.ts';
import type { Sql } from '../db.ts';
import type { Visitor } from '../esi.ts';
import { serverSde } from '../fits/ships.ts';
import { ordersAt } from './orders.ts';
import { placesOf } from './places.ts';
import { structureOrders } from './structures.ts';

export type Here = {
  id: string;
  /** Empty without access. */
  name: string;
  /** By type, null when they are not known. */
  orders: Map<number, Order[] | null>;
  /** When the oldest of them were fetched, null when there are none. */
  at: Date | null;
  /** EVE is still being asked for some of them. */
  pending: boolean;
  /** Of what is not known and not pending, see Prices. */
  why: Reason | null;
  /** So many types have a price that should have been renewed. */
  old: number;
  /** Why they were not, null while EVE is still being asked. */
  whyOld: Reason | null;
};
type Chosen = { id: number; name: string } & ({ structure: true } | { structure: false; region: number });

/**
 * The sell orders of these types at these places, in the order of `places`. The trade hubs are for everybody, others only
 * for the account that has chosen them. A place that does not exist, belongs to somebody else or refuses has the reason
 * `access`, and nobody learns which. Waits a few seconds for EVE at most.
 */
export async function ordersFor(sql: Sql, visitor: Visitor, accountId: string | null, places: string[], types: number[]): Promise<Here[]> {
  const own = accountId === null ? [] : (await placesOf(sql, accountId)).filter(({ refused }) => !refused);
  // Before EVE is asked for anything.
  const chosen = places.map((id): Chosen | null => {
    const hub = HUBS.find((hub) => `station:${hub.id}` === id);
    if (hub) return { ...hub, structure: false };
    const place = own.find((place) => place.id === id);
    if (!place) return null;
    const { placeId, name, region } = place;
    return region === null ? { id: placeId, name, structure: true } : { id: placeId, name, region, structure: false };
  });

  const since = Date.now();
  const sde = await serverSde();
  /** Whether the market has this type at all, null when these game data do not know it: it may be newer. */
  const sold = new Map(
    types.map((type) => {
      const known = type === PLEX ? undefined : sde?.type(type);
      return [type, known ? known.published && known.marketGroupId !== undefined : null] as const;
    }),
  );
  const asked = types.filter((type) => sold.get(type));
  const stations = chosen.filter((place) => place?.structure === false);
  const [hubs, structures] = await Promise.all([
    asked.length > 0 && stations.length > 0 ? ordersAt(sql, stations, asked, visitor) : { rows: [], pending: new Set<number>(), why: new Map<number, Reason>() },
    Promise.all(chosen.map((place) => (place?.structure ? structureOrders(sql, accountId!, place.id, asked) : null))),
  ]);
  const strange = [...sold.values()].includes(null);

  return chosen.map((place, index) => {
    const id = places[index]!;
    // Or the access ended while EVE was asked.
    if (!place || (place.structure && !structures[index])) {
      return { id, name: '', orders: new Map(types.map((type) => [type, null])), at: null, pending: false, why: 'access', old: 0, whyOld: null };
    }
    let here: { orders: Map<number, Order[]> | null; at: Date | null; pending: boolean; why: Reason | null };
    let old = 0;
    if (place.structure) {
      here = structures[index]!;
      if (here.orders && (here.pending || here.why)) old = asked.length;
    } else {
      const rows = hubs.rows.filter(({ stationId }) => stationId === place.id);
      old = rows.filter(({ expiresAt }) => expiresAt.getTime() <= since).length;
      here = {
        orders: new Map(rows.map(({ typeId, orders }) => [typeId, orders])),
        at: rows.length > 0 ? new Date(Math.min(...rows.map(({ at }) => at.getTime()))) : null,
        pending: hubs.pending.has(place.id),
        why: hubs.why.get(place.id) ?? null,
      };
    }
    const orders = new Map(types.map((type) => [type, sold.get(type) === false ? [] : (here.orders?.get(type) ?? null)]));
    // An old price is a price: then nothing is unknown, whatever has failed.
    const why = asked.some((type) => orders.get(type) === null) ? here.why : strange ? 'type' : null;
    return { id, name: place.name, orders, at: here.at, pending: here.pending, why, old, whyOld: old > 0 ? here.why : null };
  });
}

/** What these parts cost at these places. The answer of POST /preise. */
export async function pricesFor(
  sql: Sql,
  visitor: Visitor,
  accountId: string | null,
  places: string[],
  items: { type: number; quantity: number }[],
): Promise<Prices> {
  const all = await ordersFor(sql, visitor, accountId, places, items.map(({ type }) => type));
  return {
    places: all.map(({ id, name, orders, at, pending, why }) => ({
      id,
      name,
      at: at?.toISOString() ?? null,
      pending,
      why,
      items: items.map(({ type, quantity }) => ({ type, ...walk(orders.get(type)!, quantity) })),
    })),
  };
}
