import { expect, test } from 'vitest';
import { compareVersions } from '../src/lib/doctrine/compare.ts';
import type { DoctrineFit, Position } from '../src/lib/doctrine/types.ts';

const fit = (key: string, rest: Partial<DoctrineFit> = {}): DoctrineFit => ({ id: crypto.randomUUID(), key, name: key, shipTypeId: 587, esf: 'x', note: '', refits: [], ...rest });
const position = (fits: DoctrineFit[], rest: Partial<Position> = {}): Position => ({ role: 'damage', count: 1, required: true, fits, ...rest });
const keys = (before: Position[], after: Position[]) =>
  Object.fromEntries(Object.entries(compareVersions(before, after)).map(([kind, fits]) => [kind, fits.map(({ key }) => key)]));
const same = { added: [], changed: [], removed: [] };

test('the same fits with new ids are no difference, also in another order', () => {
  expect(keys([position([fit('a')]), position([fit('b')])], [position([fit('b')]), position([fit('a')])])).toEqual(same);
  expect(keys([], [])).toEqual(same);
});

test('new, changed and gone, by key and not by name', () => {
  const before = [position([fit('a'), fit('b', { name: 'Rifter' })]), position([fit('c')])];
  const after = [position([fit('a', { esf: 'y' }), fit('d', { name: 'Rifter' })]), position([fit('c')])];
  expect(keys(before, after)).toEqual({ added: ['d'], changed: ['a'], removed: ['b'] });
  expect(compareVersions(before, after).removed[0]).toBe(before[0]!.fits[1]);
  expect(compareVersions(before, after).changed[0]).toBe(after[0]!.fits[0]);
});

test('what a player has to know about a fit is a change of it', () => {
  for (const changed of [position([fit('a')], { count: 2 }), position([fit('a')], { role: 'tackle' }), position([fit('a')], { required: false }), position([fit('a', { note: 'n' })]), position([fit('a', { name: 'n' })]), position([fit('a', { shipTypeId: 1 })]), position([fit('a', { refits: [{ id: 'r', name: 'r', esf: 'x' }] })])]) {
    expect(keys([position([fit('a')])], [changed])).toEqual({ ...same, changed: ['a'] });
  }
});
