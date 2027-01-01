import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PriceLoader, type Asked, type Need } from '../src/lib/market/loader.ts';
import type { Offer } from '../src/lib/market/price.ts';

type Call = { place: string; items: Need[]; answer: (asked: Asked) => Promise<void> };
let calls: Call[];
let loader: PriceLoader;
let changes: number;

beforeEach(() => {
  vi.useFakeTimers();
  [calls, changes] = [[], 0];
  loader = new PriceLoader(
    (place, items) =>
      new Promise((resolve) => {
        calls.push({ place, items, answer: async (asked) => (resolve(asked), void (await vi.advanceTimersByTimeAsync(0))) });
      }),
    () => changes++,
  );
});
afterEach(() => {
  loader.stop();
  vi.useRealTimers();
});

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const need = (...types: number[]): Need[] => types.map((type) => ({ type, quantity: 1 }));
const offers = (items: Need[], state: Offer['state'] = 'available') =>
  items.map(({ type, quantity }) => ({ type, state, found: state === 'available' ? quantity : 0, total: state === 'available' ? quantity * type : 0 }));
const good = (items: Need[], pending = false): Asked => ({ at: Date.now(), pending, items: offers(items) });
const unknown = (items: Need[], pending = true): Asked => ({ at: null, pending, items: offers(items, 'unknown') });
const asked = () => calls.map(({ place, items }) => `${place}: ${items.map(({ type, quantity }) => `${quantity}x${type}`).join(' ')}`);
const known = (place: string, type: number, quantity = 1) => loader.answer(place, { type, quantity });

test('of what there is more of there is less, too, at about the price of the average', async () => {
  loader.want(['A'], [{ type: 1, quantity: 3 }, { type: 2, quantity: 3 }]);
  await pass(0);
  await calls[0]!.answer({ at: 5, pending: false, items: [{ type: 1, state: 'available', found: 3, total: 100 }, { type: 2, state: 'partial', found: 2, total: 50 }] });
  expect(loader.guess('A', { type: 1, quantity: 2 })).toEqual({ offer: { state: 'available', found: 2, total: 66.67 }, at: 5, why: null, again: false, guessed: true });
  expect(loader.answer('A', { type: 1, quantity: 2 })).toBeUndefined();
  for (const [place, type, quantity] of [['A', 1, 4], ['B', 1, 2], ['A', 2, 1], ['A', 11, 1]] as const) expect(loader.guess(place, { type, quantity })).toBeUndefined();
});

test('the first fit is asked for at once, a change after a rest, and then only what is new', async () => {
  loader.want(['A'], need(1, 2));
  await pass(0);
  expect(asked()).toEqual(['A: 1x1 1x2']);
  await calls[0]!.answer(good(calls[0]!.items));
  expect(known('A', 2)).toMatchObject({ offer: { state: 'available', total: 2 }, why: null, again: false });
  loader.want(['A'], need(1, 2, 3));
  await pass(300);
  loader.want(['A'], [...need(1, 4), { type: 2, quantity: 5 }]);
  await pass(499);
  expect(calls).toHaveLength(1);
  await pass(1);
  // Nobody wants 3 any more, and another quantity can have another price.
  expect(asked().slice(1)).toEqual(['A: 1x4 5x2']);
  expect(changes).toBeGreaterThan(0);
});

test('undo asks for nothing', async () => {
  loader.want(['A'], need(1));
  await pass(0);
  await calls[0]!.answer(good(need(1)));
  loader.want(['A'], need(2));
  await pass(500);
  await calls[1]!.answer(good(need(2)));
  loader.want(['A'], need(1));
  await pass(60_000);
  expect(calls).toHaveLength(2);
});

test('a late answer belongs to its own quantity and place, and holds up nothing', async () => {
  loader.want(['A'], [{ type: 1, quantity: 6 }]);
  await pass(0);
  loader.want(['A'], [{ type: 1, quantity: 5 }]);
  await pass(500);
  expect(asked()).toEqual(['A: 6x1', 'A: 5x1']);
  await calls[1]!.answer(good([{ type: 1, quantity: 5 }]));
  await calls[0]!.answer(good([{ type: 1, quantity: 6 }]));
  expect(known('A', 1, 5)!.offer.total).toBe(5);
  // Another place at once, although A has not been waited for.
  loader.want(['A'], need(7));
  await pass(500);
  loader.want(['B'], need(7));
  await pass(0);
  expect(asked().slice(2)).toEqual(['A: 1x7', 'B: 1x7']);
  await calls[2]!.answer(good(need(7)));
  expect(known('B', 7)).toBeUndefined();
});

test('the chosen place first, then the others one after another', async () => {
  loader.want(['A', 'B', 'C'], need(1));
  await pass(5000);
  expect(asked()).toEqual(['A: 1x1']);
  await calls[0]!.answer(good(need(1)));
  await pass(0);
  expect(asked()).toEqual(['A: 1x1', 'B: 1x1']);
  await pass(5000);
  expect(calls).toHaveLength(2);
  await calls[1]!.answer(good(need(1)));
  await pass(0);
  expect(asked()[2]).toBe('C: 1x1');
});

test('while parts change one after another only the chosen place is asked', async () => {
  loader.want(['A', 'B'], need(1));
  await pass(0);
  await calls[0]!.answer(good(need(1)));
  await pass(0);
  await calls[1]!.answer(good(need(1)));
  for (const type of [2, 3, 4]) {
    loader.want(['A', 'B'], need(1, type));
    await pass(1500);
    await calls.at(-1)!.answer(good(need(type)));
  }
  expect(asked().slice(2)).toEqual(['A: 1x2', 'A: 1x3', 'A: 1x4']);
  await pass(5000);
  expect(asked().slice(5)).toEqual(['B: 1x4']);
});

test('the others leave enough questions for the chosen place', async () => {
  const many = need(...Array.from({ length: 130 }, (_, i) => i + 1));
  loader.want(['A', 'B', 'C', 'D'], many);
  for (let i = 0; i < 4; i++) {
    await pass(0);
    await calls[i]?.answer(good(many));
  }
  expect(asked().map((call) => call[0])).toEqual(['A', 'B']);
  expect(loader.resting).toBe(true);
  const more = need(...many.map(({ type }) => type + 200));
  loader.want(['A', 'B', 'C', 'D'], more);
  await pass(500);
  expect(asked().at(-1)![0]).toBe('A');
  await calls.at(-1)!.answer(good(more));
  await pass(60_000);
  expect(calls).toHaveLength(3);
  // After 15 minutes there is room again, and it goes on by itself.
  await pass(14 * 60_000);
  expect(asked().slice(3).map((call) => call[0])).toEqual(['B']);
  expect(loader.resting).toBe(false);
});

test('a fit of few types is compared everywhere, a fleet that changes all the time stays below the 500 questions', async () => {
  // Twenty fits have about 112 types.
  for (const [types, places] of [[30, 5], [112, 2]] as const) {
    // Like the server: it keeps the orders of a type at a place for 5 minutes.
    const kept = new Map<string, number>();
    const questions: number[] = [];
    const compared = new Set<string>();
    const fleet = new PriceLoader((place, items) => {
      compared.add(place);
      for (const { type } of items) {
        if (Date.now() - (kept.get(`${place} ${type}`) ?? -Infinity) < 5 * 60_000) continue;
        kept.set(`${place} ${type}`, Date.now());
        questions.push(Date.now());
      }
      return Promise.resolve(good(items));
    }, () => {});
    for (let second = 0; second < 40 * 60; second += 20) {
      fleet.want(['A', 'B', 'C', 'D', 'E'], Array.from({ length: types }, (_, i) => ({ type: i + 1, quantity: second + 1 })));
      await pass(20_000);
      if (second === 60) expect(compared.size, `${types}`).toBe(places);
    }
    fleet.stop();
    const most = Math.max(...questions.map((start) => questions.filter((time) => time >= start && time < start + 15 * 60_000).length));
    expect(most, `${types}`).toBeLessThanOrEqual(500);
    expect(most).toBeGreaterThan(types * 3);
  }
});

test('the pause of the others lasts while the chosen place is asked', async () => {
  const many = need(...Array.from({ length: 160 }, (_, i) => i + 1));
  loader.want(['A', 'B', 'C'], many);
  for (let i = 0; i < 2; i++) {
    await pass(0);
    await calls[i]!.answer(good(many));
  }
  expect(loader.resting).toBe(true);
  loader.want(['A', 'B', 'C'], need(1000));
  await pass(500);
  expect(asked().at(-1)).toBe('A: 1x1000');
  expect(loader.resting).toBe(true);
  await calls.at(-1)!.answer(good(need(1000)));
  expect(loader.resting).toBe(true);
});

test('the share of the others counts types: another quantity and a repeat cost EVE nothing', async () => {
  const many = (quantity: number) => Array.from({ length: 250 }, (_, i) => ({ type: i + 1, quantity }));
  loader.want(['A', 'B'], many(1));
  await pass(0);
  await calls[0]!.answer(good(many(1)));
  await calls[1]!.answer(unknown(many(1)));
  await pass(3000);
  await calls[2]!.answer(good(many(1)));
  loader.want(['A', 'B'], many(2));
  await pass(500);
  await calls[3]!.answer(good(many(2)));
  await pass(4000);
  expect(asked().map((call) => call[0])).toEqual(['A', 'B', 'B', 'A', 'B']);
  expect(loader.resting).toBe(false);
  // The server has them for 5 minutes.
  await calls[4]!.answer(good(many(2)));
  await pass(6 * 60_000);
  loader.want(['A', 'B'], many(3));
  await pass(500);
  await calls[5]!.answer(good(many(3)));
  await pass(4000);
  expect(calls).toHaveLength(6);
  expect(loader.resting).toBe(true);
});

test('at the other places a price is old after 15 minutes, and nobody knows after one', async () => {
  loader.want(['A', 'B'], need(1, 2));
  await pass(0);
  await calls[0]!.answer(good(need(1, 2)));
  await calls[1]!.answer({ at: Date.now(), pending: false, items: [...offers(need(1)), ...offers(need(2), 'unknown')] });
  await pass(59_000);
  loader.want(['A', 'B'], need(1, 2));
  await pass(0);
  expect(calls).toHaveLength(2);
  await pass(2000);
  loader.want(['A', 'B'], need(1, 2));
  await pass(0);
  expect(asked().slice(2)).toEqual(['B: 1x2']);
  await calls[2]!.answer(good(need(2)));
  await pass(13.9 * 60_000);
  loader.want(['A', 'B'], need(1, 2));
  await pass(0);
  await calls[3]!.answer(good(need(1, 2)));
  await pass(0);
  expect(asked().slice(3)).toEqual(['A: 1x1 1x2']);
  await pass(60_000);
  loader.want(['A', 'B'], need(1, 2));
  await pass(0);
  expect(asked().slice(4)).toEqual(['B: 1x1']);
});

test('back online only what got no answer is asked for again', async () => {
  loader.want(['A'], need(1));
  await pass(0);
  await calls[0]!.answer(unknown(need(1), false));
  loader.want(['A'], need(1, 2));
  await pass(500);
  for (let i = 0; i < 5; i++) {
    await calls.at(-1)!.answer({ problem: 'failed' });
    await pass(20_000);
  }
  const before = calls.length;
  loader.retry('failed');
  await pass(0);
  expect(asked().slice(before)).toEqual(['A: 1x2']);
});

test('pending prices are asked for again, less and less often, and then no more', async () => {
  loader.want(['A'], need(1, 2));
  await pass(0);
  await calls[0]!.answer({ at: Date.now(), pending: true, items: [...offers(need(1)), ...offers(need(2), 'unknown')] });
  expect(known('A', 2)).toMatchObject({ again: true, why: null });
  const times: number[] = [];
  for (let second = 1; second <= 3600; second++) {
    await pass(1000);
    if (calls.length > times.length + 1) {
      times.push(second);
      // What is known stays while newer ones load.
      expect(known('A', 1)!.offer.total).toBe(1);
      await calls.at(-1)!.answer({ at: Date.now(), pending: true, items: [...offers(need(1)), ...offers(need(2), 'unknown')] });
    }
  }
  expect(times).toEqual([3, 8, 18, 38]);
  expect(known('A', 2)).toMatchObject({ offer: { state: 'unknown' }, again: false, why: 'eve' });
  expect(known('A', 1)).toMatchObject({ again: false, why: null });
});

test('repeats end with the answer, and with the fit they were for', async () => {
  loader.want(['A'], need(1));
  await pass(0);
  await calls[0]!.answer(unknown(need(1)));
  await pass(3000);
  await calls[1]!.answer(good(need(1)));
  await pass(60_000);
  expect(calls).toHaveLength(2);
  loader.want(['A'], need(2));
  await pass(500);
  await calls[2]!.answer(unknown(need(2)));
  loader.want(['A'], need(1));
  await pass(60_000);
  expect(calls).toHaveLength(3);
});

test('EVE could not be asked: that is said, and asked again only when somebody does something a while later', async () => {
  loader.want(['A'], need(1));
  await pass(0);
  await calls[0]!.answer(unknown(need(1), false));
  expect(known('A', 1)).toMatchObject({ why: 'eve', again: false });
  await pass(30_000);
  loader.want(['A'], need(1));
  await pass(600_000);
  expect(calls).toHaveLength(1);
  loader.want(['A'], need(1));
  await pass(500);
  expect(calls).toHaveLength(2);
});

test('the button asks at once for everything, and what is known stays until the answer', async () => {
  loader.want(['A'], need(1, 2));
  await pass(0);
  await calls[0]!.answer({ at: Date.now(), pending: false, items: [...offers(need(1)), ...offers(need(2), 'unknown')] });
  const before = changes;
  loader.retry();
  expect(changes).toBeGreaterThan(before);
  expect(known('A', 2)!.again).toBe(true);
  expect(known('A', 1)).toMatchObject({ offer: { state: 'available', total: 1 }, again: true });
  await pass(0);
  expect(asked()[1]).toBe('A: 1x1 1x2');
  // Once more while EVE is being asked is no second question.
  loader.retry();
  await pass(0);
  expect(calls).toHaveLength(2);
});

test('too many questions: nothing is asked until the server allows it, and what is known stays', async () => {
  loader.want(['A'], need(1));
  await pass(0);
  await calls[0]!.answer(good(need(1)));
  loader.want(['A'], need(1, 2));
  await pass(500);
  await calls[1]!.answer({ problem: 'busy', waitMs: 60_000 });
  expect(known('A', 2)).toMatchObject({ offer: { state: 'unknown' }, why: 'busy', again: true });
  loader.want(['A'], need(1, 3));
  // Not even asked for yet, and it is said why.
  expect(known('A', 3)).toMatchObject({ why: 'busy', again: true });
  loader.want(['B'], need(1, 3));
  loader.retry();
  await pass(59_000);
  expect(calls).toHaveLength(2);
  expect(known('A', 1)!.offer.total).toBe(1);
  await pass(1500);
  expect(asked().slice(2)).toEqual(['B: 1x1 1x3']);
});

test('without an answer from the server it tries a few times and then says so', async () => {
  loader.want(['A'], need(1));
  await pass(0);
  for (let i = 0; i < 10; i++) {
    await calls.at(-1)!.answer({ problem: 'failed' });
    await pass(30_000);
  }
  expect(calls).toHaveLength(5);
  expect(known('A', 1)).toMatchObject({ why: 'failed', again: false });
});

test('old prices are asked for again with the next thing somebody does, and stay until the answer', async () => {
  loader.want(['A', 'B'], need(1));
  await pass(0);
  await calls[0]!.answer(good(need(1)));
  await pass(0);
  await calls[1]!.answer(good(need(1)));
  await pass(6 * 60_000);
  expect(calls).toHaveLength(2);
  loader.want(['A', 'B'], need(1));
  await pass(10_000);
  expect(asked().slice(2)).toEqual(['A: 1x1']);
  expect(known('A', 1)).toMatchObject({ offer: { total: 1 } });
  await calls[2]!.answer({ problem: 'failed' });
  expect(known('A', 1)).toMatchObject({ offer: { total: 1 }, why: null });
});

test('more than 300 types go in parts', async () => {
  loader.want(['A'], need(...Array.from({ length: 301 }, (_, i) => i + 1)));
  await pass(0);
  expect(calls.map(({ items }) => items.length)).toEqual([300, 1]);
});

test('between two fits nothing is asked for, and what is known and the pause stay', async () => {
  loader.want(['A'], need(1, 2));
  await pass(0);
  loader.stop();
  await calls[0]!.answer(good(need(1, 2)));
  await pass(60_000);
  expect(calls).toHaveLength(1);
  // Going through several fits asks only for the one somebody stays with.
  loader.want(['A'], need(2, 3));
  await pass(300);
  loader.stop();
  loader.want(['A'], need(2, 4));
  await pass(499);
  expect(calls).toHaveLength(1);
  await pass(1);
  expect(asked().slice(1)).toEqual(['A: 1x4']);
  await calls[1]!.answer({ problem: 'busy', waitMs: 30_000 });
  loader.stop();
  loader.want(['A'], need(5));
  await pass(29_000);
  expect(calls).toHaveLength(2);
  expect(known('A', 5)).toMatchObject({ why: 'busy', again: true });
  await pass(1000);
  expect(asked().slice(2)).toEqual(['A: 1x5']);
});

test.each(['limit', 'type', 'eve', 'access'] as const)('the reason %s of the server is kept for what is unknown', async (why) => {
  loader.want(['A'], need(1, 2));
  await pass(0);
  await calls[0]!.answer({ at: Date.now(), pending: false, why, items: [...offers(need(1)), ...offers(need(2), 'unknown')] });
  expect([known('A', 1)!.why, known('A', 2)!.why]).toEqual([null, why]);
});

describe('what might take the place of a part', () => {
  const range = (from: number, count: number) => need(...Array.from({ length: count }, (_, i) => from + i));

  test('comes after the prices of the fit, a few at a time in the order given, only at the chosen place, and before the others', async () => {
    loader.want(['A', 'B'], need(1), range(100, 15));
    await pass(5000);
    expect(asked()).toEqual(['A: 1x1']);
    await calls[0]!.answer(good(need(1)));
    expect(calls[1]).toMatchObject({ place: 'A', items: range(100, 10) });
    await pass(5000);
    expect(calls).toHaveLength(2);
    await calls[1]!.answer(good(calls[1]!.items));
    expect(calls[2]).toMatchObject({ place: 'A', items: range(110, 5) });
    expect(known('A', 104)).toMatchObject({ offer: { state: 'available' } });
    await calls[2]!.answer(good(calls[2]!.items));
    expect(asked()[3]).toBe('B: 1x1');
    await calls[3]!.answer(good(need(1)));
    // Chosen, it is a part of the fit, and known.
    loader.want(['A'], need(100));
    await pass(60_000);
    expect(calls).toHaveLength(4);
  });

  test('never takes the questions the fit itself needs', async () => {
    const fit = range(1, 100);
    let from = 1000;
    let count = 0;
    loader.want(['A'], fit);
    await pass(0);
    await calls[0]!.answer(good(fit));
    // Somebody opens the alternatives of one part after another.
    for (let i = 0; i < 12; i++, from += 40) {
      let at = calls.length;
      loader.want(['A'], fit, range(from, 40));
      for (; ; at++) {
        await pass(0);
        if (!calls[at]) break;
        count += calls[at]!.items.length;
        await calls[at]!.answer(good(calls[at]!.items));
      }
    }
    expect(count).toBeGreaterThan(150);
    expect(count).toBeLessThanOrEqual(500 - 3 * 100);
    expect(loader.enough).toBe(true);
    // The fit still gets its own at once.
    loader.want(['A'], [...fit, ...need(5000)], range(from, 40));
    await pass(500);
    expect(asked().at(-1)).toBe('A: 1x5000');
    await calls.at(-1)!.answer(good(need(5000)));
    // And it goes on by itself.
    const before = calls.length;
    await pass(15 * 60_000);
    expect(calls.length).toBeGreaterThan(before);
  });

  test('what the server has already takes no question, so it is asked for when there are none left', async () => {
    const fit = range(1, 100);
    loader.want(['A'], fit);
    await pass(0);
    await calls[0]!.answer(good(fit));
    loader.want(['A'], fit, range(1000, 200));
    for (let at = 1; at <= 20; at++) await calls[at]!.answer(good(calls[at]!.items));
    expect([calls.length, loader.enough]).toEqual([21, false]);
    // A larger fit leaves fewer questions than were asked.
    const larger = [...fit, ...need(5000)];
    loader.want(['A'], larger, [{ type: 1000, quantity: 7 }]);
    await pass(500);
    await calls.at(-1)!.answer(good(need(5000)));
    expect(asked().slice(21)).toEqual(['A: 1x5000', 'A: 7x1000']);
    expect(loader.enough).toBe(false);
    await calls.at(-1)!.answer(good(calls.at(-1)!.items));
    // What is new has to wait.
    loader.want(['A'], larger, need(6000));
    expect([calls.length, loader.enough]).toEqual([23, true]);
  });

  test('nobody looks at it any more: nothing more is asked', async () => {
    loader.want(['A'], need(1), range(100, 15));
    await pass(0);
    await calls[0]!.answer(good(need(1)));
    loader.want(['A'], need(1));
    await calls[1]!.answer(good(calls[1]!.items));
    await pass(60_000);
    expect(calls).toHaveLength(2);
  });

  test('asks for one type in two quantities one after the other, because an answer goes by the type', async () => {
    loader.want(['A'], need(1), [{ type: 100, quantity: 3 }, { type: 100, quantity: 1 }, { type: 101, quantity: 1 }]);
    await pass(0);
    await calls[0]!.answer(good(need(1)));
    expect(asked()[1]).toBe('A: 3x100 1x101');
    await calls[1]!.answer(good(calls[1]!.items));
    expect(asked()[2]).toBe('A: 1x100');
    await calls[2]!.answer(good(calls[2]!.items));
    expect([known('A', 100, 3)!.offer.total, known('A', 100)!.offer.total]).toEqual([300, 100]);
  });

  test('once more, for what has no price only', async () => {
    loader.want(['A'], need(1), need(100, 101));
    await pass(0);
    await calls[0]!.answer(good(need(1)));
    await calls[1]!.answer({ at: Date.now(), pending: false, why: 'eve', items: [...offers(need(100)), ...offers(need(101), 'unknown')] });
    expect(known('A', 101)).toMatchObject({ why: 'eve', again: false });
    loader.retry();
    expect([known('A', 100)!.again, known('A', 101)!.again]).toEqual([false, true]);
    await pass(0);
    await calls[2]!.answer(good(need(1)));
    expect(asked().slice(2)).toEqual(['A: 1x1', 'A: 1x101']);
  });

  test('says when it goes on after too many questions', async () => {
    loader.want(['A'], need(1), need(100));
    await pass(0);
    expect(loader.pausedUntil).toBe(0);
    await calls[0]!.answer(good(need(1)));
    await calls[1]!.answer({ problem: 'busy', waitMs: 60_000 });
    expect(loader.pausedUntil).toBe(Date.now() + 60_000);
  });
});
