// The same filters, amounts and dates for a German and an English player.
import { afterEach, expect, test } from 'vitest';
import { readLocaleFrom, type Locale } from '../src/lib/i18n.ts';
import { activeFilters, LIBRARY_TEXTS, sortText, usedText } from '../src/lib/library/texts.ts';
import { inField, LANGUAGE, readFilter, refusedNumbers, toSay, writeFilter, writeRefused, writtenIn, type Filter } from '../src/lib/library/filter.ts';
import { quantityIn } from '../src/lib/market/list-text.ts';
import { ageText, countText, haveText } from '../src/lib/market/stock-text.ts';
import type { Have, OwnStock } from '../src/lib/market/stock.ts';
import { arrange, isTurned, unread } from '../src/lib/table/rows.ts';

const speak = (language: Locale) => readLocaleFrom(() => language);
afterEach(() => speak('de'));
const inBoth = <T>(run: () => T) => (['de', 'en'] as const).map((language) => (speak(language), run()));
/** What the form on a page of this language sends. */
const sent = (language: Locale, fields: Record<string, string>) => {
  const said = toSay(language);
  return new URLSearchParams({ ...fields, ...(said && { [LANGUAGE]: said }) });
};

test('what a German and an English player type gives the same address, and it means the same to both', () => {
  const typed = { de: { dps: '1.500', ehp: '40,5k', tempo: '1.234,5', preis: '1,234', preisab: '0,5' }, en: { dps: '1,500', ehp: '40.5k', tempo: '1,234.5', preis: '1.234', preisab: '0.5' } };
  const wanted: Filter = { period: 1, sort: 'seen', dps: 1500, ehp: 40_500, speed: 1234.5, price: 1_234_000, priceMin: 500_000 };
  const address = 'dps=1500&ehp=40500&tempo=1234%2C5&preisab=0%2C5&preis=1%2C2340';
  // Also when the page of the one opens what the form of the other has sent.
  for (const by of ['de', 'en'] as const) for (const read of inBoth(() => readFilter(sent(by, typed[by])))) expect(read).toEqual(wanted);
  for (const written of inBoth(() => writeFilter(wanted))) {
    expect(new Set(written.split('&'))).toEqual(new Set(address.split('&')));
    for (const read of inBoth(() => readFilter(new URLSearchParams(written)))) expect(read).toEqual(wanted);
  }
});

test('a field shows a number as its language types it, and reads it back', () => {
  for (const price of [1_234_000, 1_500_000, 50_000_000, 1_234_567]) {
    for (const language of ['de', 'en'] as const) {
      speak(language);
      expect(readFilter(sent(language, { preis: inField('price', price) })).price, `${language} ${price}`).toBe(price);
    }
  }
  expect(inBoth(() => inField('price', 1_234_000))).toEqual(['1,234', '1.234']);
  expect(inBoth(() => inField('dps', 40_000))).toEqual(['40000', '40000']);
});

test('what could not be read stays refused, whoever opens it', () => {
  for (const [by, text] of [['de', '1,234.5'], ['en', '1.234,5']] as const) {
    const refused = refusedNumbers(sent(by, { dps: text }));
    expect(refused).toEqual({ dps: text });
    const address = new URLSearchParams(writeRefused(refused, by));
    expect(inBoth(() => refusedNumbers(address))).toEqual([{ dps: text }, { dps: text }]);
    expect(writtenIn(address)).toBe(by);
  }
  // A good number beside it stays what it is, however often the address is written again.
  let query = sent('en', { preis: '1.234', rep: '250.125', dps: 'abc' });
  for (let i = 0; i < 3; i++) {
    expect(readFilter(query)).toMatchObject({ price: 1_234_000, repair: 250.125 });
    query = new URLSearchParams(`${writeFilter(readFilter(query))}&${writeRefused(refusedNumbers(query), writtenIn(query))}`);
  }
  // Nothing refused, nothing said.
  expect(writeRefused({}, 'en')).toBe('');
  expect(readFilter(new URLSearchParams('zahlen=xx&dps=1.500')).dps).toBe(1500);
});

test('the filters of a table read numbers in the language of the page and sort by the words that are shown', () => {
  const rows = [{ name: 'b', count: 1500 }, { name: 'a', count: 2 }, { name: 'Z', count: 1 }];
  const columns = [{ key: 'name', title: '', of: ({ name }: (typeof rows)[number]) => name }, { key: 'count', title: '', of: ({ count }: (typeof rows)[number]) => count }];
  const left = (from: string) => arrange(rows, columns, { by: 'name', turned: false, filters: { count: { from } } }).map(({ name }) => name);
  expect(inBoth(() => left('1.500'))).toEqual([['b'], ['a', 'b']]);
  expect(inBoth(() => left('1,500'))).toEqual([['a', 'b'], ['b']]);
  expect(inBoth(() => left(''))).toEqual([['a', 'b', 'Z'], ['a', 'b', 'Z']]);
  expect(inBoth(() => unread('1.234,5'))).toEqual([false, true]);
  expect(inBoth(() => isTurned({ from: '1.500', to: '2' }))).toEqual([true, false]);
});

test('a number of pieces is whole, so both ways to write thousands mean the same everywhere', () => {
  for (const text of ['1.500', '1,500', '1 500', '1500']) expect(inBoth(() => quantityIn(text)), text).toEqual([1500, 1500]);
  expect(inBoth(() => quantityIn('1.5'))).toEqual([NaN, NaN]);
});

test('days, amounts and sentences are English on an English page', () => {
  speak('en');
  const { period, work, own, rats, badNumber, lost, columns } = LIBRARY_TEXTS;
  expect(period.shown('2026-12-18', '2026-12-24')).toBe('18 Dec to 24 Dec 2026');
  expect(period.absent(['2026-12-18', '2026-12-19'])).toBe('zKillboard has no losses from 18 Dec, 19 Dec.');
  expect(work.now({ asked: true, done: 1, left: 5, reading: '2026-12-23', minutes: 90, waits: null }, '2026-12-24')).toBe('23 Dec 2026 is loading now. All done in about 2 hours.');
  expect(badNumber(true)).toContain('1,500 or 40k');
  expect(own.first(500, 1234, true, 'dps')).toBe('Only the first 500 of over 1,234 are calculated, by DPS with all skills at V');
  expect(lost({ seen: 1, lastSeen: '2026-12-24', activity: 'npc', isMostly: true, region: 'The Forge', tier: null })).toBe('Lost once, last on 24 Dec 2026, against NPCs in The Forge.');
  expect(usedText({ seen: 3, lastSeen: '2026-12-24', activity: 'abyss', isMostly: false, region: null, tier: 5 })).toBe('partly in the Abyss, T5 (Chaotic)');
  expect(rats.says({ faction: null, share: 1, deals: { em: 0, thermal: 0.2, kinetic: 0.78, explosive: 0.02 }, resist: { em: 0.6, thermal: 0.32, kinetic: 0.3, explosive: 0.5 } })).toBe('deal Kinetic 78%, Thermal 20%, shoot Kinetic or Thermal.');
  expect([sortText('-price'), columns.seen]).toEqual(['Price, expensive first', 'Lost']);
  const texts = activeFilters({ sort: 'seen', activity: 'npc', dps: 1500, price: 1_500_000, seen: 2, seenMax: 4 }, { ehp: 'x' }, () => '').map(({ text }) => text);
  expect(texts).toEqual(['Activity: against NPCs', 'DPS at least 1,500', 'EHP at least “x”', 'Price at most 1.5M ISK', 'Lost 2 to 4×']);
});

test('what somebody owns is said in both languages', () => {
  const own = { places: { 'station:1': 'Hof' } } as unknown as OwnStock;
  const pile = (quantity: number, place: string) => ({ quantity, place, character: 'Mara' });
  const have = { type: 1, quantity: 5000, here: [pile(1500, 'station:60003760')], elsewhere: [pile(1, 'station:1'), pile(2, 'station:2'), pile(3, 'station:3')], out: [pile(7, 'system:1')], assembled: 2, missing: 10 } as unknown as Have;
  expect(inBoth(() => haveText(have, own))).toEqual([
    'Hast du: 1.500 am Bauort (Mara), 1 in Hof (Mara), 2 in Unbekannter Ort (Mara) und 3 weitere, davon 2 montierte Schiffe, 7 im All in Unbekannter Ort (Mara), das zählt nicht, fehlt: 10',
    'You have: 1,500 at the build site (Mara), 1 in Hof (Mara), 2 in Unknown place (Mara) and 3 more, including 2 assembled ships, 7 in space in Unknown place (Mara), which does not count, missing: 10',
  ]);
  const now = Date.parse('2026-12-24T12:00:00Z');
  expect(inBoth(() => [ageText('2026-12-24T11:59:00Z', now), ageText('2026-12-24T09:00:00Z', now), countText([have])])).toEqual([['Stand vor 1 Minute', 'Stand vor 3 Stunden', '0 von 1 Teilen, 1 zum Teil'], ['Updated 1 minute ago', 'Updated 3 hours ago', '0 of 1 parts, 1 in part']]);
});
