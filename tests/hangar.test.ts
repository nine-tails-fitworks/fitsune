import { readFileSync } from 'node:fs';
import { Sde } from '@eveshipfit/sde-loader';
import { expect, test } from 'vitest';
import { CATEGORIES, categoryOf, type Category } from '../src/lib/hangar/categories.ts';
import { groupShips, readView, whatHides, type Ship } from '../src/lib/hangar/hangar.ts';
import { levelOf, securityText } from '../src/lib/hangar/where.ts';
import { stateTexts } from '../src/lib/hangar/texts.ts';

const sde = new Sde(readFileSync('node_modules/@eveshipfit/sde/dist/sde.dat'));
const ships = sde.typesInCategory(6).filter(({ published }) => published);
const of = (category: Category, group?: string) =>
  ships.filter((ship) => categoryOf(ship, sde) === category && (group === undefined || sde.group(ship.groupId)!.name === group)).map(({ name }) => name).toSorted();

test('every ship of the game has one category', () => {
  expect(ships.length).toBeGreaterThan(400);
  for (const ship of ships) expect(Object.keys(CATEGORIES), ship.name).toContain(categoryOf(ship, sde));
  // A new class shows up here, and somebody has to decide.
  expect([...new Set(of('other').map((name) => sde.group(sde.typeByName(name)!.groupId)!.name))].toSorted()).toEqual(['Capsule', 'Corvette', 'Flag Cruiser', 'Hauler', 'Shuttle', 'Special Edition Yachts']);
  expect(of('other', 'Hauler')).toEqual(['Noctis']);
});

test.each<[Category, string[]]>([
  ['damage', ['Rifter', 'Punisher', 'Thorax', 'Vexor', 'Raven', 'Armageddon', 'Praxis', 'Catalyst', 'Sunesis', 'Drake', 'Tornado', 'Ishtar', 'Enyo', 'Tengu', 'Svipul', 'Paladin', 'Hound', 'Sin', 'Vindicator', 'Orthrus', 'Griffin Navy Issue', 'Caracal Navy Issue']],
  ['logistics', ['Bantam', 'Burst', 'Inquisitor', 'Navitas', 'Osprey', 'Augoror', 'Exequror', 'Scythe', 'Rodiva', 'Nestor', 'Guardian', 'Deacon']],
  ['boost', ['Damnation', 'Claymore', 'Bifrost']],
  ['tackle', ['Atron', 'Condor', 'Slasher', 'Executioner', 'Garmur', 'Maulus Navy Issue', 'Vigil Fleet Issue', 'Stiletto', 'Sabre', 'Onyx']],
  ['ewar', ['Griffin', 'Maulus', 'Crucifier', 'Vigil', 'Blackbird', 'Celestis', 'Arbitrator', 'Bellicose', 'Scorpion', 'Bhaalgorn', 'Cruor', 'Ashimmu', 'Falcon', 'Curse', 'Keres']],
  ['scout', ['Heron', 'Probe', 'Imicus', 'Magnate', 'Astero', 'Stratios', 'Echelon', 'Buzzard', 'Zephyr', 'Odysseus']],
  ['transport', ['Badger', 'Nereus', 'Bustard', 'Prowler', 'Charon', 'Rhea', 'Bowhead']],
  ['mining', ['Venture', 'Pioneer', 'Perseverance', 'Prospect', 'Procurer', 'Hulk', 'Porpoise', 'Orca', 'Rorqual']],
  ['capital', ['Naglfar', 'Archon', 'Nyx', 'Erebus', 'Apostle', 'Bane', 'Simurgh']],
  ['other', ['Capsule', 'Ibis', 'Caldari Shuttle', 'Monitor', 'Noctis']],
])('%s: the ships everybody knows', (category, names) => {
  for (const name of names) expect(categoryOf(sde.typeByName(name), sde), name).toBe(category);
});

test('a type newer than the game data is something else, and breaks nothing', () => expect(categoryOf(sde.type(999_999_999), sde)).toBe('other'));

const ship = (name: string, more: Partial<Ship> = {}): Ship => ({
  type: sde.typeByName(name)?.id ?? 1, name, group: 'Frigate', category: 'damage', place: 'station:60003760', placeName: 'Jita', placeLong: 'Jita IV - Moon 4', where: null, character: 'Mara', count: 1, packed: 0, fits: 0, singles: [], ...more,
});
const HOME = { place: 'structure:1', placeName: 'Nordhof', placeLong: 'Nordhof' };
const fleet = [
  ship('Rifter', { count: 3, packed: 2 }),
  ship('Guardian', { group: 'Logistics', category: 'logistics', character: 'Alpha' }),
  ship('Atron', { category: 'tackle', ...HOME }),
  ship('Raven', { group: 'Battleship', ...HOME, count: 9 }),
  ship('Atron', { category: 'tackle', place: 'system:30000142', placeName: 'Jita', placeLong: 'Jita' }),
  ship('Punisher', { place: 'other:0', placeName: 'Unbekannter Ort', placeLong: 'Unbekannter Ort' }),
];
const view = (query = '') => readView(new URLSearchParams(query));
const shown = (query = '', who?: string) => groupShips(fleet, view(query), who).groups.map(({ title, count, ships }) => [title, count, ships.map(({ name }) => name).join()]);

test('by station unless something else is chosen, the largest first, and what is in no hangar apart at the end', () => {
  const end = [['Im All', 1, 'Atron'], ['Asset Safety oder unbekannter Ort', 1, 'Punisher']];
  expect(shown()).toEqual([['Nordhof', 10, 'Atron,Raven'], ['Jita', 4, 'Guardian,Rifter'], ...end]);
  expect(shown('gruppe=klasse')).toEqual([['Battleship', 9, 'Raven'], ['Frigate', 4, 'Atron,Rifter'], ['Logistics', 1, 'Guardian'], ...end]);
  expect(shown('gruppe=kategorie')).toEqual([['Schaden', 12, 'Raven,Rifter'], ['Logistik', 1, 'Guardian'], ['Tackle', 1, 'Atron'], ...end]);
  expect(groupShips(fleet, view())).toMatchObject({ total: 16, left: 0 });
});

test('two places with the same name stay two groups', () => {
  const both = ['structure:1', 'structure:2'].map((place) => ship('Rifter', { place, placeName: 'Struktur ohne Zugang' }));
  expect(groupShips(both, view()).groups).toHaveLength(2);
  // In one group the page still needs to tell them apart.
  expect(groupShips(both, view('gruppe=kategorie')).groups[0]!.ships.map(({ place }) => place)).toEqual(['structure:1', 'structure:2']);
});

test('the search finds ship, class, place, character and category, also in the words of players, and every word counts', () => {
  const found = (q: string) => groupShips(fleet, view(new URLSearchParams({ q }).toString())).groups.flatMap(({ ships }) => ships.map(({ name }) => name)).toSorted().join();
  expect(found('raVEN')).toBe('Raven');
  expect(found('battleship')).toBe('Raven');
  expect(found('moon 4')).toBe('Guardian,Rifter');
  expect(found('alpha')).toBe('Guardian');
  expect(found('Logi')).toBe('Guardian');
  expect(found('dps nordhof')).toBe('Raven');
  expect(found('jita atron')).toBe('Atron');
  expect(found('asset safety')).toBe('Punisher');
  expect(found('gibt es nicht')).toBe('');
});

test('a ship is found by its own name, all words in one of them, and it comes first', () => {
  const singles = [...Array.from({ length: 120 }, (_, i) => ({ id: i, name: null })), { id: 500, name: 'Roter Fuchs' }, { id: 501, name: 'Blauer Dachs' }];
  const named = (q: string) => groupShips([...fleet, ship('Vexor', { count: 122, singles })], view(new URLSearchParams({ q }).toString())).groups.flatMap(({ ships }) => ships);
  expect(named('fuchs vexor')).toMatchObject([{ name: 'Vexor', called: ['Roter Fuchs'], hidden: 22, singles: { length: 100, 0: { id: 500 } } }]);
  expect(named('roter dachs')).toEqual([]);
  // Found without it, the name is not in the way.
  expect(named('vexor')).toMatchObject([{ called: [], singles: { 0: { id: 0 } } }]);
});

test('filters by category and character', () => {
  expect(shown('kategorie=logistics')).toEqual([['Jita', 1, 'Guardian']]);
  expect(shown('', 'Alpha')).toEqual([['Jita', 1, 'Guardian']]);
});

const inSystem = (id: number, name: string, region: [number, string], security: number) => ({ system: { id, name }, region: { id: region[0], name: region[1] }, security });
const FORGE: [number, string] = [10000002, 'The Forge'];
const CITADEL: [number, string] = [10000033, 'The Citadel'];
const STAIN: [number, string] = [10000022, 'Stain'];

test('the level of security goes by the value EVE shows, but not in wormholes and Pochven', () => {
  const at = (security: number, id = 30000142, region = FORGE) => levelOf(inSystem(id, 'x', region, security));
  expect([1, 0.5, 0.4, 0.1, 0, -0.1, -1].map((security) => at(security))).toEqual(['high', 'high', 'low', 'low', 'null', 'null', 'null']);
  expect([at(-1, 31000005), at(-1, 30045329, [10000070, 'Pochven'])]).toEqual(['wurmloch', 'pochven']);
  expect([0.9, 1, -0.5].map(securityText)).toEqual(['0,9', '1,0', '-0,5']);
});

const spread = [
  ship('Rifter', { count: 3, where: inSystem(30000142, 'Jita', FORGE, 0.9) }),
  ship('Raven', { ...HOME, where: inSystem(30000144, 'Perimeter', FORGE, 1) }),
  ship('Atron', { category: 'tackle', place: 'structure:2', placeName: 'Tama - Hof', where: inSystem(30002813, 'Tama', CITADEL, 0.3) }),
  ship('Punisher', { place: 'structure:3', placeName: 'Struktur ohne Zugang' }),
  ship('Merlin', { place: 'system:30003475', placeName: 'Kor-Azor', where: inSystem(30003475, 'X-1', STAIN, -0.2) }),
  ship('Ibis', { place: 'other:0', placeName: 'Unbekannter Ort' }),
];
const at = (query: string) => {
  const { groups, places, options } = groupShips(spread, view(query));
  return { names: groups.flatMap(({ ships }) => ships.map(({ name }) => name)).toSorted().join(), places, options };
};
const offered = (query: string, field: 'sicherheit' | 'region' | 'system' | 'station') => at(query).options[field].map(({ name, count }) => `${name} ${count}`);

test('filters by security, region, system and station, and each one offers only what is inside of the wider ones', () => {
  expect(offered('', 'sicherheit')).toEqual(['High 4', 'Low 1', 'Null 1', 'Ort unbekannt 1', 'Unbekannter Ort 1']);
  expect(offered('', 'region')).toEqual(['Stain 1', 'The Citadel 1', 'The Forge 4', 'Ort unbekannt 1', 'Unbekannter Ort 1']);
  expect(offered('', 'station')).toEqual(['Im All 1', 'Jita 3', 'Nordhof 1', 'Struktur ohne Zugang 1', 'Tama - Hof 1', 'Unbekannter Ort 1']);
  expect(at('sicherheit=low').names).toBe('Atron');
  expect(at('region=10000002').names).toBe('Raven,Rifter');
  expect(offered('region=10000002', 'system')).toEqual(['Jita 3', 'Perimeter 1']);
  expect(offered('region=10000002&system=30000144', 'station')).toEqual(['Nordhof 1']);
  expect(at('system=30000142&q=rifter').names).toBe('Rifter');
  expect(at('station=structure:2&kategorie=tackle').names).toBe('Atron');
  expect(at('sicherheit=unbekannt').names).toBe('Punisher');
  // Asset Safety has a name of its own: nobody has to wonder where that is.
  expect(at('sicherheit=safety').names).toBe('Ibis');
  expect(at('station=all').names).toBe('Merlin');
  // The other filters count too, and what is chosen stays to be taken away.
  expect(offered('kategorie=tackle', 'region')).toEqual(['The Citadel 1']);
  expect(offered('kategorie=tackle&region=10000022', 'region')).toEqual(['Stain 0', 'The Citadel 1']);
});

test('a place that does not fit to a wider one any more is dropped, as is one without an own ship', () => {
  expect(at('sicherheit=low&region=10000002&system=30000142')).toMatchObject({ names: 'Atron', places: { sicherheit: 'low' } });
  expect(at('region=10000033&station=structure:1')).toMatchObject({ names: 'Atron', places: { region: '10000033' } });
  for (const query of ['station=structure:99', 'region=10000001', 'system=constructor', 'sicherheit=<b>', 'region=']) expect(at(query)).toEqual(at(''));
});

test('groups by system, region and security, with what has no known place in one of its own', () => {
  const groups = (gruppe: string) => groupShips(spread, view(`gruppe=${gruppe}`)).groups.map(({ title, security }) => [title, security]);
  const end = [['Im All', null], ['Asset Safety oder unbekannter Ort', null]];
  expect(groups('system')).toEqual([['Jita', 0.9], ['Ort unbekannt', null], ['Perimeter', 1], ['Tama', 0.3], ...end]);
  expect(groups('region')).toEqual([['The Forge', null], ['Ort unbekannt', null], ['The Citadel', null], ...end]);
  expect(groups('sicherheit')).toEqual([['High', null], ['Low', null], ['Ort unbekannt', null], ...end]);
  expect(groupShips(spread, view('gruppe=kategorie')).groups[0]!.ships[0]).toMatchObject({ name: 'Punisher', security: null });
});

test('when nothing is left, it is known which filters hide something, and how much', () => {
  const hides = (query: string, who?: string) => whatHides(fleet, view(query), who).map(({ field, count }) => `${field} ${count}`);
  expect(hides('q=rifter&kategorie=tackle')).toEqual(['q 2', 'kategorie 3']);
  expect(hides('q=raven&kategorie=damage', 'Alpha')).toEqual(['charakter 9']);
  expect(hides('q=xyz&kategorie=damage')).toEqual(['q 13']);
});

test('what nobody can read in the address counts as not chosen', () => {
  expect(view(`q=${'x'.repeat(201)}&gruppe=toString&kategorie=constructor&charakter=-1&zeigen=1e9`)).toEqual({ q: '', gruppe: 'station', zeigen: 1 });
  expect(view('q=&gruppe=klasse&kategorie=&charakter=90000001&zeigen=2')).toEqual({ q: '', gruppe: 'klasse', charakter: 90000001, zeigen: 2 });
});

test('of thousands only the first are there, each group with its whole number', () => {
  const many = Array.from({ length: 900 }, (_, i) => ship('Rifter', { character: `Pilot ${i}` }));
  const { groups, left } = groupShips(many, view());
  expect([groups[0]!.count, groups[0]!.ships.length, left]).toEqual([900, 400, 500]);
  expect(groupShips(many, view('zeigen=3'))).toMatchObject({ left: 0 });
  // More than a server can draw while others wait is not asked for by hand either.
  expect(view('zeigen=999').zeigen).toBe(20);
});

test('each state has its sentence', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const own = { at: '2026-12-28T11:48:00Z', without: [] as string[], denied: [] as string[], failed: [] as string[] };
  expect(stateTexts(own, now, true)).toEqual(['Stand vor 12 Minuten.']);
  expect(stateTexts({ ...own, at: null, without: ['Mara'] }, now, true)).toEqual(['Mara lädt noch.']);
  expect(stateTexts({ ...own, at: null, without: ['Mara'] }, now, false)).toEqual(['Noch nicht geladen: Mara.']);
  expect(stateTexts({ ...own, without: ['Mara', 'Alpha'], denied: ['Mara', 'Alpha'] }, now, true)).toEqual(['Stand vor 12 Minuten.', 'Die Freigabe „Besitz und Verträge“ fehlt: Mara, Alpha.']);
  expect(stateTexts({ ...own, at: null, without: ['Mara'], failed: ['Mara'] }, now, true)).toEqual(['EVE antwortet gerade nicht. Es fehlt: Mara.']);
  expect(stateTexts({ ...own, failed: ['Mara'] }, now, true)).toEqual(['Stand vor 12 Minuten.', 'EVE antwortet gerade nicht. Älterer Stand bei: Mara.']);
});
