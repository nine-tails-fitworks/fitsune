import { expect, test } from 'vitest';
import { iskShort, number, numberIn } from '../src/lib/bench/format.ts';
import { bounds, COLUMNS, readFilter, refusedNumbers, sortBy, sortNext, sortRises, turnedRanges, writeFilter, type Filter } from '../src/lib/library/filter.ts';
import { LIBRARY_TEXTS, usedText } from '../src/lib/library/texts.ts';

const read = (query: string) => readFilter(new URLSearchParams(query));
const ALL: Filter = { period: 30, ship: 24698, group: 419, activity: 'abyss', region: 10000002, faction: 500010, tier: 0, tank: 'shield', dps: 500, ehp: 40_000, repair: 12.5, speed: 1_234.567, price: 50_000_000, fly: true, hull: true, owned: true, fitted: true,
  dpsMax: 900, ehpMax: 90_000, repairMax: 99.5, speedMax: 3000, priceMin: 1_500_000, seen: 2, seenMax: 40, cap: 'stable', sort: '-price' };

test('writing and reading gives the same, for each filter alone and for all together', () => {
  for (const filter of [ALL, ...Object.entries(ALL).map(([name, value]) => ({ period: 1, sort: 'seen', [name]: value }) as Filter)]) expect(read(writeFilter(filter))).toEqual(filter);
  // Millions with three decimals would look like thousands with a point.
  for (const price of [0, 1, 1_234_000, 1_234_567, 999_999_999_999, 1_000_000_000_000]) expect(read(writeFilter({ price, sort: 'seen' })).price, `${price}`).toBe(price);
});

test('the address is short: nothing chosen is nothing in it', () => {
  expect(writeFilter({ sort: 'seen' })).toBe('');
  expect(writeFilter({ period: 1, sort: 'seen' })).toBe('');
  expect(writeFilter({ period: 7, sort: 'seen' })).toBe('tage=7');
  expect(writeFilter({ sort: 'dps', ship: 587, price: 50_000_000 })).toBe('schiff=587&preis=50&sort=dps');
  expect(writeFilter(ALL).length).toBeLessThan(350);
});

test('numbers are read as people write them, the price in millions', () => {
  expect(read('dps=1.500&ehp=40%20000&tempo=12,5&preis=1,5')).toEqual({ dps: 1500, speed: 12.5, price: 1_500_000, period: 1, sort: 'seen' });
});

test('"bis" is read like "von", and addresses from before mean what they meant', () => {
  expect(read('dpsbis=1,5k&ehpbis=90k&repbis=99,5&tempobis=1.500&preisab=2,5&verloren=3&verlorenbis=10&cap=empty')).toEqual({
    dpsMax: 1500, ehpMax: 90_000, repairMax: 99.5, speedMax: 1500, priceMin: 2_500_000, seen: 3, seenMax: 10, cap: 'empty', period: 1, sort: 'seen',
  });
  expect(read('dps=500&preis=50&sort=price')).toEqual({ dps: 500, price: 50_000_000, period: 1, sort: 'price' });
});

test('each column sorts in both directions, first in the one that makes sense', () => {
  for (const column of COLUMNS) {
    expect(read(`sort=${column}`).sort).toBe(column);
    expect(read(`sort=-${column}`).sort).toBe(`-${column}`);
    expect([sortBy(column), sortBy(`-${column}`)]).toEqual([column, column]);
    expect(sortRises(column), column).toBe(column === 'ship' || column === 'price');
    expect(sortRises(`-${column}`), column).toBe(!sortRises(column));
    // Once, and once more. From another column it begins anew.
    expect([sortNext(column, column), sortNext(`-${column}`, column)]).toEqual([`-${column}`, column]);
    expect(sortNext(column === 'dps' ? '-ehp' : '-dps', column)).toBe(column);
  }
});

test('"von" above "bis" is named', () => {
  expect(turnedRanges(read('dps=500&dpsbis=300&ehp=5&ehpbis=5&preisab=3&preis=2&verloren=9'))).toEqual(['dps', 'price']);
});

test.each([
  ['nothing at all', ''],
  ['empty fields of the form', 'schiff=&gruppe=&einsatz=&region=&fraktion=&stufe=&tank=&dps=&ehp=&rep=&tempo=&preis=&sort='],
  ['names of no filter', 'ship=587&__proto__=1&constructor=2&toString=3'],
  ['ids that are none', 'schiff=0&gruppe=-1&region=1.5&fraktion=99999999999999999999&stufe=7'],
  ['other forms of numbers', 'schiff=0x24B&gruppe=1e3&stufe=%2B5&dps=NaN&ehp=Infinity&rep=-1&tempo=1e3&preis=%00'],
  ['numbers that are too large', 'dps=1000000000001&preis=1000001'],
  ['switches that are not on', 'fliegbar=nein&rumpf=1&alles=true&verbaut='],
  ['directions of no column', 'sort=--dps'],
  ['numbers above that are none', 'dpsbis=x&ehpbis=-1&repbis=1e3&tempobis=2k&preisab=1000001&verloren=k&verlorenbis=%00&cap=voll'],
  ['words of no choice', 'tage=2&einsatz=PVP&tank=armour&sort=price%3Bdrop%20table'],
])('%s changes nothing', (_, query) => {
  expect(read(query)).toEqual({ period: 1, sort: 'seen' });
});

test('40k is 40.000 for DPS, EHP and repair', () => {
  for (const text of ['40k', '40 k', '40K', ' 40.000 ']) expect(read(new URLSearchParams({ dps: text, ehp: text, rep: text }).toString()), text).toEqual({ dps: 40_000, ehp: 40_000, repair: 40_000, period: 1, sort: 'seen' });
  expect(read('dps=1,5k')).toEqual({ dps: 1500, period: 1, sort: 'seen' });
  expect(read('tempo=2k&preis=2k&ehp=k')).toEqual({ period: 1, sort: 'seen' });
});

test('what stands in place of a number is known, so that nothing looks filtered', () => {
  const refused = (query: string) => refusedNumbers(new URLSearchParams(query));
  expect(refused('dps=500+dps&ehp=-5&rep=1e3&tempo=2k&preis=1000001')).toEqual({ dps: '500 dps', ehp: '-5', repair: '1e3', speed: '2k', price: '1000001' });
  expect(refused('dpsbis=x&preisab=y&verloren=z')).toEqual({ dpsMax: 'x', priceMin: 'y', seen: 'z' });
  expect(refused('dps=&ehp=40k&rep=+&tempo=1.500&preis=2,5&schiff=x')).toEqual({});
});

test('the first one counts when a name comes twice', () => {
  expect(read('schiff=587&schiff=588')).toEqual({ ship: 587, period: 1, sort: 'seen' });
});

test('the rats of a place: what they do, and what they resist least', () => {
  const profile = { faction: 'Guristas Pirates', share: 0.9, deals: { em: 0, thermal: 0.2, kinetic: 0.78, explosive: 0.02 }, resist: { em: 0.6, thermal: 0.4, kinetic: 0.3, explosive: 0.5 } };
  const { who, says } = LIBRARY_TEXTS.rats;
  expect(who(profile)).toMatch(/^Guristas Pirates 90\s?%$/);
  expect(says(profile)).toMatch(/^machen Kinetisch 78\s?%, Thermisch 20\s?%, schieß Kinetisch\.$/);
  // Nearly as good is good, too.
  expect(says({ ...profile, resist: { ...profile.resist, thermal: 0.32 } })).toContain('schieß Kinetisch oder Thermisch.');
  expect(who({ ...profile, faction: null, share: 1 })).toBe('Alle zusammen');
});

test('"meist" says that there were others, too, and nobody asks for only those', () => {
  const lost = { seen: 4, lastSeen: '2026-12-24', activity: 'npc', isMostly: true, region: 'The Forge', tier: null } as const;
  expect(usedText(lost)).toBe('meist gegen NPCs in The Forge');
  expect(usedText(lost, true)).toBe('gegen NPCs in The Forge');
  expect(usedText({ ...lost, seen: 1 })).toBe('gegen NPCs in The Forge');
  // Only above half.
  expect(usedText({ ...lost, isMostly: false })).toBe('teils gegen NPCs in The Forge');
});

test('a value that is shown as the limit is inside, and one that is shown next to it is not', () => {
  const isIn = (name: 'dps' | 'price', value: number, from?: number, to?: number) => {
    const [least = -Infinity, end = Infinity] = bounds(name, from, to);
    return value >= least && value < end;
  };
  for (const value of [0, 0.4, 521.5, 522, 522.3, 522.499, 99_999.6]) {
    const shown = numberIn(number(value));
    expect(isIn('dps', value, shown, shown), `${value}`).toBe(true);
    expect([isIn('dps', value, shown + 1), isIn('dps', value, undefined, shown - 1)], `${value}`).toEqual([false, false]);
  }
  // Prices are shown with three digits that count, and below a million as they are.
  for (const value of [1200, 125_626.4, 999_499, 999_500, 1_000_000, 1_004_999, 6_917_000, 9_994_000, 9_996_000, 99_940_000, 99_960_000, 123_456_789, 999_600_000, 2_345_000_000]) {
    const [amount, unit] = iskShort(value).split('\u00a0');
    const shown = Math.round(numberIn(amount!) * ({ 'Mio.': 1e6, 'Mrd.': 1e9 }[unit!] ?? 1));
    const step = shown < 1_000_000 ? 1 : shown / 100;
    expect(isIn('price', value, shown, shown), `${value}`).toBe(true);
    expect([isIn('price', value, shown + step), isIn('price', value, undefined, shown - step)], `${value}`).toEqual([false, false]);
  }
  expect(bounds('dps')).toEqual([undefined, undefined]);
});

test('the page says which days it shows and how many are missing', () => {
  const { shown, missing } = LIBRARY_TEXTS.period;
  expect(shown('2026-12-24', '2026-12-24')).toBe('24.12.2026');
  expect(shown('2026-12-18', '2026-12-24')).toBe('18.12. bis 24.12.2026');
  expect(missing({ missing: 1, last: '2026-12-24' }, 1)).toBe('Der 24.12.2026 fehlt noch.');
  expect(missing({ missing: 1, last: '2026-12-24' }, 7)).toBe('1 von 7 Tagen fehlt.');
  expect(missing({ missing: 7, last: '2026-12-24' }, 30)).toBe('7 von 30 Tagen fehlen.');
});

test('the page says how far the worker is, and why it waits', () => {
  const now = (rest: object) => LIBRARY_TEXTS.work.now({ asked: true, done: 1, left: 5, reading: null, minutes: 1, waits: null, ...rest }, '2026-12-24');
  expect(now({})).toBe('Gleich geht es los.');
  expect(now({ reading: '2026-12-23', left: 1 })).toBe('Der 23.12.2026 lädt, fertig in etwa 1 Minute.');
  expect(now({ reading: '2026-12-23', minutes: 90 })).toBe('Gerade lädt der 23.12.2026. Alles fertig in etwa 2 Stunden.');
  expect(now({ waits: { why: 'paused', minutes: 5 } })).toBe('zKillboard möchte eine Pause. Weiter in etwa 5 Minuten.');
  expect(now({ waits: { why: 'unreachable', minutes: 10 } })).toBe('zKillboard antwortet gerade nicht. Nächster Versuch in etwa 10 Minuten.');
  expect(now({ waits: { why: 'failed', minutes: 60 } })).toBe('Der Rest ließ sich nicht lesen. Nächster Versuch in etwa 1 Stunde.');
  expect(now({ waits: { why: 'later', minutes: 60 } })).toBe('zKillboard hat den 24.12.2026 noch nicht fertig. Fitsune fragt jede Stunde nach.');
});
