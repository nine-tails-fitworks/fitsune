// Where to buy what is needed.
import type { Need } from './loader.ts';
import { buy, cents, type Order, type Priced } from './price.ts';

/** A place with what the haul from there costs. `orders` gives null for a type whose orders are not known. */
export type Market = { place: string; iskPerM3: number; orders: (type: number) => Order[] | null };
/** m³ of one packaged piece, null when nobody knows. */
export type VolumeOf = (type: number) => number | null;
export type Plan = {
  /** In the order of the places. */
  stops: { place: string; items: (Need & { /** ISK without the haul. */ total: number })[] }[];
  goods: number;
  haul: number;
  volume: number;
  /** What none of the places has, and all of them are known. */
  missing: Need[];
  /** Not or only partly found, but not all of the places are known. */
  unknown: number[];
  /** Bought here, but in `haul` and `volume` with nothing: both are higher. */
  noVolume: number[];
};

type Offered = Priced & { market: Market };

/** Costs are compared to a millionth of a cent: a haul can be less than a cent for one piece, and still count for many. */
const withoutNoise = (cents: number) => Math.round(cents * 1e6) / 1e6;

const offersAt = (markets: Market[], { type }: Need, volume: number | null): Offered[] =>
  markets.flatMap((market) => {
    const haul = (volume ?? 0) * market.iskPerM3 * 100;
    return (market.orders(type) ?? []).map((order) => ({ ...order, market, each: withoutNoise(cents(order.price) + haul) }));
  });

/** `steps`: what the first ones do not have is bought at the next ones. */
function planOf(needs: Need[], steps: Market[][], volumeOf: VolumeOf): Plan {
  const markets = steps.flat();
  const stops = new Map(markets.map((market) => [market, [] as { type: number; quantity: number; cents: number }[]]));
  const plan: Plan = { stops: [], goods: 0, haul: 0, volume: 0, missing: [], unknown: [], noVolume: [] };
  let goods = 0;
  for (const need of needs) {
    const { type } = need;
    const volume = volumeOf(type);
    let rest = need.quantity;
    for (const step of steps) {
      const { taken, found } = buy(offersAt(step, need, volume), rest);
      rest -= found;
      for (const { offer, quantity } of taken) {
        const items = stops.get(offer.market)!;
        if (items.at(-1)?.type !== type) items.push({ type, quantity: 0, cents: 0 });
        const item = items.at(-1)!;
        item.quantity += quantity;
        item.cents += quantity * cents(offer.price);
        goods += quantity * cents(offer.price);
        plan.volume += quantity * (volume ?? 0);
        plan.haul += quantity * (volume ?? 0) * offer.market.iskPerM3;
      }
    }
    if (volume === null && rest < need.quantity) plan.noVolume.push(type);
    if (rest === 0) continue;
    if (markets.length === 0 || markets.some(({ orders }) => orders(type) === null)) plan.unknown.push(type);
    else plan.missing.push({ type, quantity: rest });
  }
  plan.goods = goods / 100;
  plan.haul = Math.round(plan.haul * 100) / 100;
  for (const [{ place }, items] of stops) {
    if (items.length > 0) plan.stops.push({ place, items: items.map(({ type, quantity, cents }) => ({ type, quantity, total: cents / 100 })) });
  }
  return plan;
}

/** The cheapest place that has everything, with the haul. None has: the one with the fewest gaps. The first of equal ones. */
export function planOnePlace(needs: Need[], markets: Market[], volumeOf: VolumeOf): Plan {
  const wanted = new Map(needs.map(({ type, quantity }) => [type, quantity]));
  const ranked = markets.map((market) => {
    const plan = planOf(needs, [[market]], volumeOf);
    const { missing, unknown, goods, haul } = plan;
    // How much is lacking counts too: a place with nothing of a type would always be cheaper than one with a part.
    const lack = missing.reduce((sum, { type, quantity }) => sum + quantity / wanted.get(type)!, unknown.length);
    return { plan, rank: [missing.length + unknown.length, lack, cents(goods + haul)] };
  });
  const [best] = ranked.sort((a, b) => a.rank[0]! - b.rank[0]! || a.rank[1]! - b.rank[1]! || a.rank[2]! - b.rank[2]!);
  return best?.plan ?? planOf(needs, [], volumeOf);
}

/** Each type for the least with its haul, also in parts from several places. Of equal prices the first place wins. */
export const planCheapest = (needs: Need[], markets: Market[], volumeOf: VolumeOf): Plan => planOf(needs, [markets], volumeOf);

/** As much as there is at the first place, whatever it costs, and only the rest from the others. */
export const planLocalFirst = (needs: Need[], [first, ...others]: Market[], volumeOf: VolumeOf): Plan =>
  planOf(needs, first ? [[first], others] : [], volumeOf);
