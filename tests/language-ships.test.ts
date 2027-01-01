// The hangar and the fittings for a German and an English player.
import { afterEach, expect, test } from 'vitest';
import { CATEGORIES } from '../src/lib/hangar/categories.ts';
import { groupShips, readView, type Ship } from '../src/lib/hangar/hangar.ts';
import { HANGAR_TEXTS, packedText, stateTexts } from '../src/lib/hangar/texts.ts';
import { ownParts, valueLines } from '../src/lib/hangar/values.ts';
import { securityText } from '../src/lib/hangar/where.ts';
import { readLocaleFrom } from '../src/lib/i18n.ts';
import { nameSchema, noteSchema } from '../src/lib/server/fits/store.ts';
import { groupFits, readFitView, type ListedFit } from '../src/lib/ships/fits.ts';

afterEach(() => readLocaleFrom(() => 'de'));
const inBoth = <T>(run: () => T) => (['de', 'en'] as const).map((language) => (readLocaleFrom(() => language), run()));

const ship = (name: string, rest: Partial<Ship>): Ship => ({ type: 1, name, group: 'Frigate', category: 'damage', place: 'station:1', placeName: 'Hof', placeLong: 'Hof', where: null, character: 'Mara', count: 1, packed: 0, fits: 0, singles: [], ...rest });
const fleet = [ship('Rifter', { count: 1500, where: { system: { id: 30000142, name: 'Jita' }, region: { id: 10000002, name: 'The Forge' }, security: 0.9 } }), ship('Guardian', { category: 'logistics' }), ship('Atron', { place: 'system:1' }), ship('Ibis', { place: 'other:0' })];

test('an address of the hangar picks the same ships in both languages, and its groups keep their keys', () => {
  const shown = (query: string) => inBoth(() => groupShips(fleet, readView(new URLSearchParams(query))).groups.map(({ key, title, ships }) => ({ key, title, ships: ships.map(({ name }) => name) })));
  for (const query of ['gruppe=kategorie', 'gruppe=sicherheit', 'sicherheit=high', 'sicherheit=unbekannt', 'station=all', 'kategorie=logistics&gruppe=klasse']) {
    const [german, english] = shown(query).map((groups) => groups.map(({ title: _, ...rest }) => rest));
    expect(german!.length, query).toBeGreaterThan(0);
    expect(english, query).toEqual(german);
  }
  // Ships in space come before those nobody can find, however both are called.
  expect(shown('gruppe=kategorie').map((groups) => groups.map(({ title }) => title))).toEqual([
    ['Schaden', 'Logistik', 'Im All', 'Asset Safety oder unbekannter Ort'],
    ['Damage', 'Logistics', 'In space', 'Asset Safety or unknown place'],
  ]);
});

test('an address of the fittings picks the same fits in both languages, also of a class nobody knows', () => {
  const fits = (group: string): ListedFit[] => [{ name: 'a', shipTypeId: 1, ship: 'x', group, category: 'other' }, { name: 'b', shipTypeId: 2, ship: 'y', group: 'Frigate', category: 'damage' }];
  for (const typ of ['Unbekannte Klasse', 'Unknown class']) {
    const [german, english] = inBoth(() => (unknown: string) => groupFits(fits(unknown), readFitView(new URLSearchParams({ typ, gruppe: 'kategorie' }))));
    readLocaleFrom(() => 'de');
    expect(german!('Unbekannte Klasse')).toMatchObject({ total: 1, groups: [{ key: 'other', title: 'Sonstiges' }] });
    readLocaleFrom(() => 'en');
    expect(english!('Unknown class')).toMatchObject({ total: 1, groups: [{ key: 'other', title: 'Other' }] });
  }
});

test('numbers and sentences about ships are written in the language of the page', () => {
  expect(inBoth(() => [securityText(-0.5), HANGAR_TEXTS.count(1500), HANGAR_TEXTS.fits(1), packedText({ count: 3000, packed: 1500 })])).toEqual([
    ['-0,5', '1.500 Schiffe', '1 Fitting', '1.500\u00a0zusammengebaut, 1.500\u00a0verpackt'],
    ['-0.5', '1,500 ships', '1 fit', '1,500\u00a0assembled, 1,500\u00a0packaged'],
  ]);
  expect(inBoth(() => HANGAR_TEXTS.without('x', 2))).toEqual(['Ohne „x“: 2 Schiffe', 'Without “x”: 2 ships']);
  const values = { dps: 1234.5, alpha: '', ehp: 40_000, repair: { kind: 'shieldBoost', value: 0 }, remote: { kind: 'armor', value: 12.5 }, speed: 0, align: 3.25, capacitor: { stable: false, value: 90 }, reach: 12_500 } as const;
  expect(inBoth(() => valueLines(values).map(({ label, value }) => `${label} ${value}`))).toEqual([
    ['DPS 1.234,5', 'EHP 40.000', 'Fernreparatur 12,5 HP/s', 'Ausrichten 3,3 s', 'Capacitor 90 s', 'Reichweite 12,5 km'],
    ['DPS 1,234.5', 'EHP 40,000', 'Remote repair 12.5 HP/s', 'Align 3.3 s', 'Capacitor 90 s', 'Range 12.5 km'],
  ]);
  expect(inBoth(() => valueLines({ ...values, capacitor: { stable: true, value: 45.5 } })[4]!.value)).toEqual(['45,5 %', '45.5%']);
  expect(inBoth(() => ownParts([{ flag: 'FighterBay', type: 1, quantity: 1500 }], () => 'Dragonfly I', () => false))).toEqual([
    [{ title: 'Fighter', parts: ['1.500 × Dragonfly I'] }],
    [{ title: 'Fighters', parts: ['1,500 × Dragonfly I'] }],
  ]);
  readLocaleFrom(() => 'en');
  const now = Date.parse('2026-12-28T12:00:00Z');
  expect(stateTexts({ at: '2026-12-28T11:48:00Z', without: ['Mara', 'Alpha'], denied: ['Mara'], failed: ['Alpha'] }, now, true)).toEqual([
    'Updated 12 minutes ago.', 'The permission “Assets and contracts” is missing: Mara.', 'EVE is not answering right now. Missing: Alpha.',
  ]);
  expect(Object.keys(CATEGORIES)).toContain('mining');
});

test('what a form refuses is said in the language of the moment, though the checks are made once', () => {
  const note = noteSchema(10_000);
  const said = () => [nameSchema.safeParse(''), nameSchema.safeParse('x'.repeat(201)), nameSchema.safeParse('x'.repeat(2000)), note.safeParse('x'.repeat(10_001))].map(({ error }) => error!.issues[0]!.message);
  expect(inBoth(said)).toEqual([
    ['Der Name fehlt.', 'Der Name ist zu lang (höchstens 200 Zeichen).', 'Der Name ist zu lang (höchstens 200 Zeichen).', 'Die Notiz ist zu lang (höchstens 10.000 Zeichen).'],
    ['The name is missing.', 'The name is too long (at most 200 characters).', 'The name is too long (at most 200 characters).', 'The note is too long (at most 10,000 characters).'],
  ]);
});
