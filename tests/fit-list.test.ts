import { expect, test } from 'vitest';
import { GAME, groupFits, readFitView, type ListedFit } from '../src/lib/ships/fits.ts';

const fit = (name: string, ship: string, group: string, category: ListedFit['category'], tags?: string[]): ListedFit => ({ name, shipTypeId: 1, ship, group, category, ...(tags && { tags }) });
const fits = [
  fit('Übung', 'Rifter', 'Frigate', 'damage', ['pvp']),
  fit('100% Tackle', 'Atron', 'Frigate', 'tackle'),
  fit('Heiler <b>', 'Guardian', 'Logistics', 'logistics'),
  fit('Zwei Rifter', 'Raven', 'Battleship', 'damage'),
];
const view = (query = '', prefix?: string) => readFitView(new URLSearchParams(query), prefix);
const shown = (query = '') => groupFits(fits, view(query)).groups.map(({ title, count, fits }) => `${title} ${count}: ${fits.map(({ ship }) => ship).join()}`);

test('in one group and in the order they come, unless something else is chosen', () => {
  expect(shown()).toEqual([' 4: Rifter,Atron,Guardian,Raven']);
  expect(shown('gruppe=klasse')).toEqual(['Frigate 2: Rifter,Atron', 'Battleship 1: Raven', 'Logistics 1: Guardian']);
  expect(shown('gruppe=kategorie')).toEqual(['Schaden 2: Rifter,Raven', 'Logistik 1: Guardian', 'Tackle 1: Atron']);
});

test('the search goes by name, ship, class and tag, and all filters count together', () => {
  expect(shown('q=RIFTER')).toEqual([' 2: Rifter,Raven']);
  expect(shown('q=frigate+pvp')).toEqual([' 1: Rifter']);
  expect(shown('q=%25')).toEqual([' 1: Atron']);
  expect(shown('q=<b>')).toEqual([' 1: Guardian']);
  expect(shown('q=rifter&kategorie=damage&typ=Battleship')).toEqual([' 1: Raven']);
  expect(shown('q=nichts')).toEqual([]);
});

test('classes are offered with what is left, and one that no fit has is dropped', () => {
  const of = (query: string) => groupFits(fits, view(query));
  expect(of('kategorie=damage').classes).toEqual([{ name: 'Battleship', count: 1 }, { name: 'Frigate', count: 1 }]);
  expect(of('typ=Titan')).toMatchObject({ total: 4, typ: undefined });
  // Chosen, it stays to be seen also when nothing is left of it.
  expect(of('typ=Logistics&kategorie=damage')).toMatchObject({ total: 0, typ: 'Logistics', classes: [{ name: 'Battleship' }, { name: 'Frigate' }, { name: 'Logistics', count: 0 }] });
});

test('only the first are there, each group with its whole number', () => {
  const many = Array.from({ length: 2000 }, (_, i) => fit(`Fit ${i}`, 'Rifter', i % 2 ? 'Frigate' : 'Cruiser', 'damage'));
  const of = (query: string) => groupFits(many, view(query));
  expect(of('').left).toBe(1976);
  expect(of('zeigen=3').groups[0]!.fits).toHaveLength(72);
  expect(of('zeigen=100').left).toBe(0);
  expect(of('gruppe=klasse').groups.map(({ count, fits }) => [count, fits.length])).toEqual([[1000, 24]]);
});

test('each list reads its own names in the address, and what nobody can read counts as not chosen', () => {
  const query = 'q=a&spiel-q=b&spiel-gruppe=klasse&gruppe=x&zeigen=0&kategorie=__proto__';
  expect(view(query)).toEqual({ q: 'a', gruppe: 'keine', zeigen: 1, kategorie: undefined, typ: undefined });
  expect(view(query, GAME)).toMatchObject({ q: 'b', gruppe: 'klasse' });
});

test('fits of groups are found by group and doctrine, and by where they come from', () => {
  const from = (source: 'corp' | 'allianz', id: string, name: string) => ({ ...fit(`Fit ${id}`, 'Muninn', 'Heavy Assault Cruiser', 'damage'), from: { source, id, name, doctrine: 'Nachtflotte' } });
  const all = [...fits, from('corp', 'a', 'Werkstatt'), from('allianz', 'b', 'Bund'), from('allianz', 'b', 'Bund')];
  const of = (query: string) => groupFits(all, view(query));
  expect(of('').sources).toEqual([{ id: 'eigene', count: 4 }, { id: 'corp', count: 1 }, { id: 'allianz', count: 2 }]);
  expect(of('herkunft=allianz')).toMatchObject({ total: 2, classes: [{ name: 'Heavy Assault Cruiser', count: 2 }] });
  expect(of('herkunft=eigene').total).toBe(4);
  expect(of('q=nachtflotte+bund').total).toBe(2);
  // Chosen, it stays to be seen also when nothing is left of it.
  expect(of('herkunft=corp&q=rifter')).toMatchObject({ total: 0, sources: [{ id: 'eigene', count: 2 }, { id: 'corp', count: 0 }] });
  expect(of('herkunft=fremd').total).toBe(7);
  expect(of('gruppe=herkunft').groups.map(({ title, count }) => `${title} ${count}`)).toEqual(['Eigene 4', 'Bund 2', 'Werkstatt 1']);
});
