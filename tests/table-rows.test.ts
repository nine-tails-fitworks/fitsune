import { expect, test } from 'vitest';
import { wholePrice, type Price } from '../src/lib/advisor/card.ts';
import { arrange, isTurned, sortedBy, unread, type Asked, type Column } from '../src/lib/table/rows.ts';

type Ship = { name: string; dps: number | null; price: number };
const COLUMNS: Column<Ship>[] = [
  { key: 'name', title: 'Schiff', of: ({ name }) => name },
  { key: 'dps', title: 'DPS', of: ({ dps }) => dps },
  { key: 'price', title: 'Preis', of: ({ price }) => price, low: true },
];
const SHIPS: Ship[] = [
  { name: 'Rifter', dps: 100, price: 5 },
  { name: 'ärger', dps: null, price: 7 },
  { name: 'Drake', dps: 400, price: 5 },
  { name: 'Vexor', dps: 400, price: 1_500 },
];
const NONE: Asked = { by: null, turned: false, filters: {} };
const names = (asked: Partial<Asked>) => arrange(SHIPS, COLUMNS, { ...NONE, ...asked }).map(({ name }) => name);

test('without a choice the rows stay as they are', () => {
  expect(names({})).toEqual(['Rifter', 'ärger', 'Drake', 'Vexor']);
});

test('names begin with A, numbers with the most, and what is better when it is low with the least', () => {
  expect(names({ by: 'name' })).toEqual(['ärger', 'Drake', 'Rifter', 'Vexor']);
  expect(names({ by: 'dps' })).toEqual(['Drake', 'Vexor', 'Rifter', 'ärger']);
  expect(names({ by: 'price' })).toEqual(['Rifter', 'Drake', 'ärger', 'Vexor']);
});

test('the other way round equal ones keep their order, and what is not known stays last', () => {
  expect(names({ by: 'dps', turned: true })).toEqual(['Rifter', 'Drake', 'Vexor', 'ärger']);
  expect(names({ by: 'price', turned: true })).toEqual(['Vexor', 'ärger', 'Rifter', 'Drake']);
  expect(names({ by: 'name', turned: true })).toEqual(['Vexor', 'Rifter', 'Drake', 'ärger']);
});

test('a filter for a name looks for a part of it, one for numbers has "von" and "bis"', () => {
  expect(names({ filters: { name: { text: ' R ' } } })).toEqual(['Rifter', 'ärger', 'Drake', 'Vexor']);
  expect(names({ filters: { name: { text: 'RA' } } })).toEqual(['Drake']);
  expect(names({ filters: { dps: { from: '0,4k' } } })).toEqual(['Drake', 'Vexor']);
  // Nobody knows whether the other one has so little.
  expect(names({ filters: { dps: { to: '399,5' } } })).toEqual(['Rifter']);
  expect(names({ filters: { dps: { from: '400' }, price: { from: '1.500' } } })).toEqual(['Vexor']);
  expect(names({ filters: { dps: { from: '500', to: '1' } } })).toEqual([]);
});

test('a number that is shown as the limit is inside', () => {
  const rows = [{ value: 522.4 }, { value: 521.4 }, { value: 3.504 }];
  const left = (column: Partial<Column<{ value: number }>>, from: string, to: string) =>
    arrange(rows, [{ key: 'value', title: 'Wert', of: ({ value }) => value, ...column }], { ...NONE, filters: { value: { from, to } } }).map(({ value }) => value);
  expect(left({}, '522', '522')).toEqual([522.4]);
  expect(left({}, '', '521')).toEqual([521.4, 3.504]);
  // Cents are shown, too.
  expect(left({ round: (value) => Number(value.toFixed(2)) }, '3,5', '3,5')).toEqual([3.504]);
});

test('"von" above "bis" is known, and with only one of them there is nothing wrong', () => {
  expect([{ from: '1k', to: '999' }, { from: '5', to: '5' }, { from: '5' }, { from: 'x', to: '1' }, undefined].map(isTurned)).toEqual([true, false, false, false, false]);
});

test('a price without some of its parts is no price to sort by', () => {
  const price = (rest: Partial<Price>): Price => ({ total: 100, about: false, left: 0, missing: 0, unknown: 0, loading: false, ...rest });
  expect(wholePrice(price({}))).toBe(100);
  // There is not enough of a part, but an estimate for all of it.
  expect(wholePrice(price({ about: true, missing: 1 }))).toBe(100);
  expect([price({ left: 1 }), price({ loading: true }), price({ total: null, left: 2 })].map(wholePrice)).toEqual([null, null, null]);
});

test('what is no number filters nothing and is named', () => {
  const filters = { dps: { from: 'viel', to: '100' }, price: { to: '' } };
  expect(names({ filters })).toEqual(['Rifter']);
  expect([unread(filters.dps.from), unread('100'), unread(''), unread(undefined)]).toEqual([true, false, false, false]);
});

test('a second click turns it round, and another column begins anew', () => {
  const once = sortedBy(NONE, 'dps');
  expect(once).toMatchObject({ by: 'dps', turned: false });
  expect(sortedBy(once, 'dps')).toMatchObject({ by: 'dps', turned: true });
  expect(sortedBy(sortedBy(once, 'dps'), 'name')).toMatchObject({ by: 'name', turned: false });
});

test('a time is sorted as a number and found as it is shown', () => {
  const rows = [{ at: 1, text: '29.12.2026' }, { at: 3, text: '01.01.2027' }, { at: 2, text: '30.12.2026' }];
  const columns: Column<(typeof rows)[number]>[] = [{ key: 'at', title: 'Wann', of: ({ at }) => at, shown: ({ text }) => text }];
  expect(arrange(rows, columns, { ...NONE, by: 'at' }).map(({ at }) => at)).toEqual([3, 2, 1]);
  expect(arrange(rows, columns, { ...NONE, filters: { at: { text: '.12.' } } }).map(({ at }) => at)).toEqual([1, 2]);
});
