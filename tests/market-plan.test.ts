import { expect, test } from 'vitest';
import type { Need } from '../src/lib/market/loader.ts';
import { planCheapest, planLocalFirst, planOnePlace, type Market, type Plan } from '../src/lib/market/plan.ts';
import type { Order } from '../src/lib/market/price.ts';

const order = (price: number, remain: number, min = 1): Order => ({ price, remain, min });
/** `orders` by type. A type that is not in it nobody sells, null is not known. */
const at = (place: string, orders: Record<number, Order[] | null>, iskPerM3 = 0): Market => ({ place, iskPerM3, orders: (type) => (type in orders ? orders[type]! : []) });
const needs = (...all: [type: number, quantity: number][]): Need[] => all.map(([type, quantity]) => ({ type, quantity }));
const one = () => 1;
const where = ({ stops }: Plan) => stops.map(({ place, items }) => [place, ...items.map(({ type, quantity }) => `${type}x${quantity}`)]);

test('one place: the cheapest that has everything, and the haul can change which one that is', () => {
  const places = (haul: number) => [at('Jita', { 1: [order(100, 10)], 2: [order(50, 10)] }, haul), at('Amarr', { 1: [order(110, 10)], 2: [order(60, 10)] })];
  const wanted = needs([1, 2], [2, 1]);
  expect(planOnePlace(wanted, places(0), one)).toEqual({
    stops: [{ place: 'Jita', items: [{ type: 1, quantity: 2, total: 200 }, { type: 2, quantity: 1, total: 50 }] }],
    goods: 250, haul: 0, volume: 3, missing: [], unknown: [], noVolume: [],
  });
  // 250 + 3 * 10 is as much as 280 in Amarr: the first place wins. One cent more, and it is Amarr.
  expect(planOnePlace(wanted, places(10), one)).toMatchObject({ goods: 250, haul: 30, stops: [{ place: 'Jita' }] });
  expect(planOnePlace(wanted, places(10.01), one)).toMatchObject({ goods: 280, haul: 0, stops: [{ place: 'Amarr' }] });
});

test('no place has everything: the one with the fewest gaps, whatever it costs', () => {
  const places = [at('Jita', { 1: [order(1, 5)] }), at('Amarr', { 1: [order(900, 5)], 2: [order(900, 5)], 3: [order(1, 1)] }), at('Hek', {})];
  expect(planOnePlace(needs([1, 1], [2, 1], [3, 4]), places, one)).toMatchObject({ stops: [{ place: 'Amarr' }], missing: [{ type: 3, quantity: 3 }], unknown: [] });
  // As many gaps, but more of the wanted there.
  expect(planOnePlace(needs([1, 10]), [at('Hek', {}), at('Rens', { 1: [order(5, 9)] })], one)).toMatchObject({ stops: [{ place: 'Rens' }], missing: [{ type: 1, quantity: 1 }] });
});

test('the cheapest: each type where it costs least, one in parts from two places', () => {
  const plan = planCheapest(needs([1, 5], [2, 1]), [at('Jita', { 1: [order(10, 3), order(40, 9)], 2: [order(9, 1)] }), at('Amarr', { 1: [order(12, 9)], 2: [order(8, 1)] }, 5)], one);
  expect(where(plan)).toEqual([['Jita', '1x3', '2x1'], ['Amarr', '1x2']]);
  expect(plan).toMatchObject({ goods: 3 * 10 + 2 * 12 + 9, haul: 10, volume: 6, missing: [] });
});

test('equal prices: the first place', () => {
  const same = { 1: [order(10, 9)] };
  expect(where(planCheapest(needs([1, 4]), [at('Hek', same), at('Jita', same)], one))).toEqual([['Hek', '1x4']]);
});

test('float noise does not beat the first place', () => {
  // 0.1 * 3 is a little more than 0.3, and so is 0.1 + 0.2.
  expect(where(planCheapest(needs([1, 1]), [at('Hek', { 1: [order(0.7, 1)] }, 3), at('Jita', { 1: [order(1, 1)] })], () => 0.1))).toEqual([['Hek', '1x1']]);
  expect(where(planOnePlace(needs([1, 1]), [at('Hek', { 1: [order(0.1, 1)] }, 0.2), at('Jita', { 1: [order(0.3, 1)] })], one))).toEqual([['Hek', '1x1']]);
});

test('at the own place first, whatever it costs, and only the rest from others', () => {
  const places = [at('Hof', { 1: [order(500, 2)], 2: [] }), at('Jita', { 1: [order(1, 9)], 2: [order(1, 1)] }), at('Amarr', { 1: [order(2, 9)] })];
  const plan = planLocalFirst(needs([1, 5], [2, 3]), places, one);
  expect(where(plan)).toEqual([['Hof', '1x2'], ['Jita', '1x3', '2x1']]);
  expect(plan).toMatchObject({ goods: 1004, missing: [{ type: 2, quantity: 2 }], unknown: [] });
});

test('what is not known is never missing, never free and never complete', () => {
  const places = [at('Jita', { 1: null, 2: [order(5, 1)], 3: [order(1, 9)] }), at('Amarr', { 1: [], 2: null, 3: null })];
  const all = needs([1, 1], [2, 2], [3, 1]);
  expect(planCheapest(all, places, one)).toMatchObject({ goods: 6, missing: [], unknown: [1, 2] });
  expect(planLocalFirst(all, places, one)).toMatchObject({ goods: 6, missing: [], unknown: [1, 2] });
  expect(planOnePlace(all, places, one)).toMatchObject({ stops: [{ place: 'Jita' }], missing: [{ type: 2, quantity: 1 }], unknown: [1] });
  for (const plan of [planOnePlace, planCheapest, planLocalFirst]) expect(plan(all, [], one)).toMatchObject({ stops: [], goods: 0, missing: [], unknown: [1, 2, 3] });
});

test('a volume nobody knows is named, for what is bought only', () => {
  const plan = planCheapest(needs([1, 2], [2, 1], [3, 1]), [at('Jita', { 1: [order(10, 9)], 2: [order(10, 9)] }, 100)], (type) => (type === 2 ? 0.5 : null));
  expect(plan).toMatchObject({ goods: 30, haul: 50, volume: 0.5, noVolume: [1], missing: [{ type: 3, quantity: 1 }] });
});

test('an order with a minimum: skipped when it is above the need, or above the rest', () => {
  const buy = (quantity: number, ...orders: Order[]) => planCheapest(needs([1, quantity]), [at('Jita', { 1: orders })], one);
  expect(buy(6, order(1, 100, 50))).toMatchObject({ goods: 0, stops: [], missing: [{ type: 1, quantity: 6 }] });
  expect(buy(6, order(10, 4), order(11, 100, 5), order(50, 9))).toMatchObject({ goods: 140, missing: [] });
  expect(buy(6, order(10, 4), order(11, 100, 3))).toMatchObject({ goods: 40, missing: [{ type: 1, quantity: 2 }] });
  // With less left than the minimum, the rest of the order is the minimum.
  expect(buy(6, order(10, 5, 50))).toMatchObject({ goods: 50, missing: [{ type: 1, quantity: 1 }] });
});

test('many orders with minimums do not take long', () => {
  const orders = Array.from({ length: 1000 }, (_, i) => order(100 + (i % 37), 90 + (i % 13), 60 + (i % 31)));
  const started = performance.now();
  const plan = planCheapest(needs(...Array.from({ length: 50 }, (_, i): [number, number] => [i, 1009 + i])), [at('Jita', Object.fromEntries(Array.from({ length: 50 }, (_, i) => [i, orders])))], one);
  expect(plan.stops[0]!.items).toHaveLength(50);
  expect(performance.now() - started).toBeLessThan(1500);
});

test('money stays exact', () => {
  const plan = planCheapest(needs([1, 3], [2, 1_000_000_000]), [at('Jita', { 1: [order(0.1, 1), order(0.2, 9)], 2: [order(4.35, 1_000_000_000)] }, 0.1)], () => 0.1);
  expect(plan.goods).toBe(4_350_000_000.5);
  expect(plan.stops[0]!.items.map(({ total }) => total)).toEqual([0.5, 4_350_000_000]);
  expect(plan.haul).toBe(10_000_000.03);
});

type Offer = { price: number; remain: number; min: number; haul: number };

/** The rule of the orders with minimums, written once more: the cheapest one that may be bought now, until there is none. */
function oneByOne(orders: Offer[], need: number): { found: number; cost: number } {
  const possible = orders.map((order, index) => ({ ...order, index })).filter(({ min, remain }) => remain <= need || min <= need);
  if (need === 0 || possible.length === 0) return { found: 0, cost: 0 };
  const dear = ({ price, haul }: Offer) => Math.round((price + haul) * 1e6);
  const best = possible.reduce((a, b) => (dear(b) < dear(a) ? b : a));
  const pieces = Math.min(best.remain, need);
  const rest = oneByOne(orders.filter((_, index) => index !== best.index), need - pieces);
  return { found: pieces + rest.found, cost: pieces * (best.price + best.haul) + rest.cost };
}

/** Tries every way to take pieces from these orders, which have no minimums. Written without looking at the plan. */
function everyWay(orders: Offer[], need: number): { found: number; cost: number } {
  let best = { found: 0, cost: 0 };
  const go = (index: number, found: number, cost: number) => {
    if (index === orders.length) {
      if (found > best.found || (found === best.found && cost < best.cost - 1e-6)) best = { found, cost };
      return;
    }
    const { price, remain, haul } = orders[index]!;
    go(index + 1, found, cost);
    for (let pieces = 1; pieces <= Math.min(remain, need - found); pieces++) go(index + 1, found + pieces, cost + pieces * (price + haul));
  };
  go(0, 0, 0);
  return best;
}

test.each([['every possible purchase', false, everyWay], ['the rule for minimums', true, oneByOne]] as const)('against %s, for 1500 small markets', (_, minimums, bought) => {
  let seed = 20261226;
  const random = (below: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * below);
  };
  let [split, partly] = [0, 0];
  for (let round = 0; round < 1500; round++) {
    const volumes = Array.from({ length: 4 }, () => [0, 0.5, 1, 7][random(4)]!);
    const volumeOf = (type: number) => volumes[type]!;
    const wanted = needs(...Array.from({ length: 1 + random(4) }, (_, type): [number, number] => [type, 1 + random(7)]));
    const markets = Array.from({ length: 2 + random(2) }, (_, i) =>
      at(`P${i}`, Object.fromEntries(wanted.map(({ type }) => [type, Array.from({ length: random(3) }, () => order(1 + random(6), 1 + random(6), minimums && random(2) ? 1 + random(9) : 1))])), [0, 1, 2.5][random(3)]!),
    );
    const ordersAt = (some: Market[], type: number) => some.flatMap((market) => market.orders(type)!.map((one) => ({ ...one, haul: volumeOf(type) * market.iskPerM3 })));
    const best = (some: Market[]) => wanted.map(({ type, quantity }) => ({ type, quantity, ...bought(ordersAt(some, type), quantity) }));
    const sum = (all: { cost: number }[]) => all.reduce((total, { cost }) => total + cost, 0);
    const lacking = (all: { type: number; quantity: number; found: number }[]) => all.filter(({ quantity, found }) => found < quantity).map(({ type, quantity, found }) => ({ type, quantity: quantity - found }));
    const checked = (plan: Plan) => {
      // What the plan says about itself, from the orders.
      for (const { place, items } of plan.stops) {
        for (const { type, quantity, total } of items) {
          const here = everyWay(ordersAt([markets.find((market) => market.place === place)!], type).map((one) => ({ ...one, haul: 0 })), quantity);
          expect([here.found, total >= here.cost], JSON.stringify({ round, place, type })).toEqual([quantity, true]);
        }
      }
      const items = plan.stops.flatMap(({ place, items }) => items.map((item) => ({ ...item, market: markets.find((market) => market.place === place)! })));
      expect(plan.goods).toBeCloseTo(items.reduce((total, item) => total + item.total, 0), 6);
      expect(plan.volume).toBeCloseTo(items.reduce((total, { type, quantity }) => total + quantity * volumeOf(type), 0), 6);
      expect(plan.haul).toBeCloseTo(items.reduce((total, { type, quantity, market }) => total + quantity * volumeOf(type) * market.iskPerM3, 0), 6);
      return plan;
    };

    const cheapest = checked(planCheapest(wanted, markets, volumeOf));
    const all = best(markets);
    expect(cheapest.missing, `round ${round}`).toEqual(lacking(all));
    expect(cheapest.goods + cheapest.haul, `round ${round}`).toBeCloseTo(sum(all), 6);

    const onePlace = checked(planOnePlace(wanted, markets, volumeOf));
    const each = markets.map((market) => {
      const here = best([market]);
      return { here, gaps: lacking(here).length, share: here.reduce((total, { quantity, found }) => total + 1 - found / quantity, 0), cost: sum(here) };
    });
    const [winner] = each.toSorted((a, b) => a.gaps - b.gaps || (Math.abs(a.share - b.share) > 1e-9 ? a.share - b.share : a.cost - b.cost));
    expect(onePlace.missing.length, `round ${round}`).toBe(winner!.gaps);
    expect(onePlace.stops.length).toBeLessThanOrEqual(1);
    expect(onePlace.goods + onePlace.haul, `round ${round}`).toBeCloseTo(winner!.cost, 6);

    const local = checked(planLocalFirst(wanted, markets, volumeOf));
    const [first, ...others] = markets;
    const atFirst = best([first!]);
    const rest = atFirst.map(({ type, quantity, found }) => ({ type, quantity: quantity - found, ...bought(ordersAt(others, type), quantity - found) }));
    expect(local.missing, `round ${round}`).toEqual(lacking(rest));
    expect(local.goods + local.haul, `round ${round}`).toBeCloseTo(sum(atFirst) + sum(rest), 6);

    // The cheapest is never dearer than another one that has as much.
    if (!minimums) for (const other of [onePlace, local]) if (other.missing.length === 0) expect(cheapest.goods + cheapest.haul).toBeLessThanOrEqual(other.goods + other.haul + 1e-6);
    if (cheapest.stops.flatMap(({ items }) => items).length > wanted.length - cheapest.missing.length) split++;
    if (cheapest.missing.length > 0) partly++;
  }
  // The markets are of the kinds that matter.
  expect(Math.min(split, partly)).toBeGreaterThan(200);
});
