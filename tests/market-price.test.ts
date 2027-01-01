import { expect, test } from 'vitest';
import { HUBS } from '../src/lib/market/places.ts';
import { priceFor, walk, type Order } from '../src/lib/market/price.ts';

const order = (price: number, remain: number, min = 1): Order => ({ price, remain, min });

test('takes the cheapest first, whatever their order, and does not change the list', () => {
  const orders = [order(30, 10), order(10, 2), order(20, 3)];
  expect(walk(orders, 6)).toEqual({ state: 'available', found: 6, total: 2 * 10 + 3 * 20 + 30 });
  expect(orders.map(({ price }) => price)).toEqual([30, 10, 20]);
});

test.each([
  ['exactly enough', [order(10, 2), order(20, 3)], 5, { state: 'available', found: 5, total: 80 }],
  ['partly', [order(10, 2), order(20, 3)], 6, { state: 'partial', found: 5, total: 80 }],
  ['nothing on the market', [], 1, { state: 'none', found: 0, total: 0 }],
  ['not known', null, 1, { state: 'unknown', found: 0, total: 0 }],
  ['equal prices', [order(10, 2), order(10, 2)], 3, { state: 'available', found: 3, total: 30 }],
  ['a minimum above the need is skipped, a later order taken', [order(10, 4), order(11, 100, 7), order(50, 9)], 6, { state: 'available', found: 6, total: 140 }],
  ['a minimum above the rest is skipped, a later order taken', [order(10, 4), order(11, 100, 5), order(50, 9)], 6, { state: 'available', found: 6, total: 140 }],
  ['an order with less left than its minimum is taken whole', [order(10, 3, 50), order(20, 9)], 6, { state: 'available', found: 6, total: 90 }],
  ['but not when that is more than the rest', [order(10, 4), order(11, 3, 50)], 6, { state: 'partial', found: 4, total: 40 }],
  ['a minimum that is just reached', [order(10, 4), order(11, 100, 2)], 6, { state: 'available', found: 6, total: 62 }],
  ['only minimums above the need', [order(10, 100, 50)], 6, { state: 'none', found: 0, total: 0 }],
] as const)('%s', (_, orders, need, result) => {
  expect(walk(orders as Order[] | null, need)).toEqual(result);
});

test('what is not on sale counts like what is, so that a few on sale do not look cheap', () => {
  const few = walk([order(60, 2)], 10);
  expect([few.total, priceFor(few, 10), priceFor(few, 2)]).toEqual([120, 600, 120]);
  expect(priceFor(walk([], 10), 10)).toBe(0);
  expect(priceFor(walk(null, 10), 10)).toBe(0);
});

test('the sum has no float noise', () => {
  expect(walk([order(0.1, 1), order(0.2, 1)], 2).total).toBe(0.3);
  expect(walk([order(1.005e6 + 0.07, 3)], 3).total).toBe(3015000.21);
  expect(walk([order(4.35, 1_000_000_000)], 1_000_000_000).total).toBe(4_350_000_000);
});

test('the five trade hubs', () => {
  expect(HUBS.map(({ id, system }) => [id, system])).toEqual([
    [60003760, 'Jita'],
    [60008494, 'Amarr'],
    [60011866, 'Dodixie'],
    [60004588, 'Rens'],
    [60005686, 'Hek'],
  ]);
});
