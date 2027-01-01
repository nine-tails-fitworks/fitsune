import { expect, test } from 'vitest';
import { haveText } from '../src/lib/market/stock-text.ts';
import { leftToBuy, stock, suggestPlace, type Asset } from '../src/lib/market/stock.ts';

const [JITA, AMARR, HOME] = ['station:60003760', 'station:60008494', 'structure:1030000000001'];
const [RIFTER, GUN, AMMO] = [587, 484, 185];
const has = (type: number, quantity: number, place: string, more: Partial<Asset> = {}): Asset => ({
  character: 'Mara', type, quantity, place, fitted: false, copy: false, assembled: false, ...more,
});
const parts = [{ type: RIFTER, quantity: 1 }, { type: GUN, quantity: 3 }, { type: AMMO, quantity: 100 }];

test('what is at the place, what is elsewhere and with whom, and what is missing', () => {
  const assets = [has(RIFTER, 1, HOME), has(GUN, 1, HOME), has(GUN, 1, AMARR, { character: 'Alpha' }), has(AMMO, 5000, JITA)];
  const { at, parts: found } = stock(assets, parts, { at: HOME, fitted: false });
  expect(at).toBe(HOME);
  expect(found).toEqual([
    { type: RIFTER, quantity: 1, here: [{ place: HOME, character: 'Mara', quantity: 1 }], elsewhere: [], missing: 0, assembled: 0, out: [] },
    {
      type: GUN, quantity: 3, missing: 1, assembled: 0, out: [],
      here: [{ place: HOME, character: 'Mara', quantity: 1 }],
      elsewhere: [{ place: AMARR, character: 'Alpha', quantity: 1 }],
    },
    { type: AMMO, quantity: 100, here: [], elsewhere: [{ place: JITA, character: 'Mara', quantity: 5000 }], missing: 0, assembled: 0, out: [] },
  ]);
  expect(leftToBuy(found)).toEqual([{ type: GUN, quantity: 1 }]);
});

test('the characters of an account count together, and the largest pile comes first', () => {
  const { parts: [guns] } = stock([has(GUN, 1, JITA), has(GUN, 2, JITA, { character: 'Alpha' })], [{ type: GUN, quantity: 3 }], { at: JITA, fitted: false });
  expect(guns).toMatchObject({ missing: 0, here: [{ character: 'Alpha', quantity: 2 }, { character: 'Mara', quantity: 1 }] });
});

test('what is fitted to another ship counts only on request, and a blueprint copy never', () => {
  const assets = [has(GUN, 2, JITA, { fitted: true }), has(GUN, 1, JITA), has(GUN, 9, JITA, { copy: true }), has(GUN, 9, JITA, { copy: true, fitted: true })];
  const guns = (fitted: boolean) => stock(assets, [{ type: GUN, quantity: 9 }], { at: JITA, fitted }).parts[0]!;
  expect(guns(false)).toMatchObject({ here: [{ quantity: 1 }], missing: 8 });
  // One line for one character at one place.
  expect(guns(true)).toMatchObject({ here: [{ quantity: 3 }], missing: 6 });
});

test('a hull that is put together counts and is marked', () => {
  const assets = [has(RIFTER, 1, JITA, { assembled: true }), has(RIFTER, 2, JITA)];
  expect(stock(assets, [{ type: RIFTER, quantity: 3 }], { at: JITA, fitted: false }).parts[0]).toMatchObject({ here: [{ quantity: 3 }], assembled: 1, missing: 0 });
});

test('the place suggested is where the hull is, then where most of the parts are', () => {
  expect(suggestPlace([], RIFTER, parts)).toBeNull();
  const guns = [has(GUN, 3, JITA), has(AMMO, 100, JITA), has(GUN, 3, AMARR)];
  expect(suggestPlace(guns, RIFTER, parts)).toBe(JITA);
  expect(suggestPlace([...guns, has(RIFTER, 1, HOME)], RIFTER, parts)).toBe(HOME);
  expect(suggestPlace([...guns, has(RIFTER, 1, HOME)], null, parts)).toBe(JITA);
  // Neither copies nor what is fitted, nor what nobody needs.
  expect(suggestPlace([has(RIFTER, 1, HOME, { copy: true }), has(34, 9, AMARR), has(GUN, 1, JITA)], RIFTER, parts)).toBe(JITA);
  // A thousand rounds are not worth more than three guns.
  expect(suggestPlace([has(AMMO, 5, AMARR), has(GUN, 3, JITA)], RIFTER, parts)).toBe(JITA);
  expect(stock([has(GUN, 1, AMARR)], parts, { hull: RIFTER, fitted: false }).at).toBe(AMARR);
});

test('what is in space or in asset safety is said, but nobody can use it', () => {
  const [SPACE, SAFETY] = ['system:30000142', 'other:0'];
  const assets = [has(RIFTER, 1, SPACE, { assembled: true }), has(GUN, 3, SAFETY), has(AMMO, 60, JITA), has(AMMO, 900, SPACE)];
  const { at, parts: found } = stock(assets, parts, { hull: RIFTER, fitted: false });
  expect(at).toBe(JITA);
  expect(leftToBuy(found)).toEqual([{ type: RIFTER, quantity: 1 }, { type: GUN, quantity: 3 }, { type: AMMO, quantity: 40 }]);
  expect(found[0]).toMatchObject({ here: [], elsewhere: [], assembled: 0, out: [{ place: SPACE, quantity: 1 }] });
  const own = { assets, places: { [SPACE]: 'Jita' }, at: '', latest: '', pending: false, naming: false, loading: [], without: [], denied: [], failed: [] };
  expect(found.map((have) => haveText(have, own))).toEqual([
    'Hast du: 1 im All in Jita (Mara), das zählt nicht, fehlt: 1',
    'Hast du: 3 in Asset Safety oder an einem unbekannten Ort (Mara), das zählt nicht, fehlt: 3',
    'Hast du: 60 am Bauort (Mara), 900 im All in Jita (Mara), das zählt nicht, fehlt: 40',
  ]);
  expect(suggestPlace([has(RIFTER, 1, SPACE), has(GUN, 9, SAFETY)], RIFTER, parts)).toBeNull();
});
