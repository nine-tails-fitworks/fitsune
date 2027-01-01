import type { Need } from '../../market/loader.ts';
import { planCheapest, planLocalFirst, planOnePlace } from '../../market/plan.ts';
import type { ShownPlans } from '../../market/shown-plans.ts';
import type { Sql } from '../db.ts';
import { placesOf } from './places.ts';
import { ordersFor } from './prices.ts';
import { volumesOf } from './volumes.ts';

/** What reaches EVE is limited in esi.ts. */
export const PLANS = { name: 'shopping plans', max: 60, windowMs: 60_000 };

/** Of the 500 calls in 15 minutes these stay for the workbench, however long a list is. */
const KEEP = 100;

/** Where this account buys these things best, at its own places. Waits a few seconds for EVE at most. */
export async function plansFor(sql: Sql, accountId: string, needs: Need[]): Promise<ShownPlans> {
  const own = await placesOf(sql, accountId);
  const types = needs.map(({ type }) => type);
  const visitor = { visitor: accountId, signedIn: true, keep: KEEP };
  const [here, { volumes, unpacked, pending }] = await Promise.all([
    // A refused place is not asked again, and none of it is known.
    ordersFor(sql, visitor, accountId, own.map(({ id }) => id), types),
    volumesOf(sql, visitor, types),
  ]);
  // Nobody can buy without access, so what is only there is missing and not unknown.
  const markets = here.flatMap(({ id, why, orders }, i) =>
    why === 'access' ? [] : { place: id, iskPerM3: own[i]!.iskPerM3, orders: (type: number) => orders.get(type) ?? null },
  );
  const volumeOf = (type: number) => volumes.get(type) ?? null;
  return {
    places: here.map(({ id, at, pending, why, orders, old, whyOld }) => ({
      id,
      at: at?.toISOString() ?? null,
      pending,
      why: why ?? whyOld,
      old,
      unknown: [...orders.values()].filter((all) => all === null).length,
    })),
    unpacked,
    noVolume: types.filter((type) => volumeOf(type) === null),
    pending: pending || here.some((place) => place.pending),
    plans: { one: planOnePlace(needs, markets, volumeOf), cheapest: planCheapest(needs, markets, volumeOf), local: planLocalFirst(needs, markets, volumeOf) },
  };
}
