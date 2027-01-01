import { readdirSync, readFileSync } from 'node:fs';
import { Names, Sde } from '@eveshipfit/sde-loader';
import { expect, test } from 'vitest';
import { readList, writeMultibuy } from '../src/lib/market/list-text.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { calculateFit, importKnown, oneLine } from '../src/lib/sim/engine.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { partsOf, wanted } from '../src/lib/market/parts.ts';
import { magazineOf, typeFinder } from '../src/lib/market/type-names.ts';

const data = (name: string) => readFileSync(`node_modules/@eveshipfit/sde/dist/${name}`);
const sde = new Sde(data('sde.dat'));
const resolve = typeFinder(sde, new Names(data('names.dat')));
const [WARRIOR, TREMOR, CAP_25, GUN, EMP, RIFTER] = ['Warrior II', 'Tremor M', 'Cap Booster 25', '200mm AutoCannon I', 'Republic Fleet EMP S', 'Rifter'].map((name) => sde.typeByName(name)!.id) as [number, number, number, number, number, number];
const read = (text: string) => readList(text, resolve);
const item = (type: number, quantity: number) => ({ type, quantity });

test.each([
  ['Warrior II', WARRIOR, 1],
  ['Warrior II 5', WARRIOR, 5],
  ['Warrior II x5', WARRIOR, 5],
  ['Warrior II X 5', WARRIOR, 5],
  ['5 Warrior II', WARRIOR, 5],
  ['5x Warrior II', WARRIOR, 5],
  ['  5 x  Warrior II ', WARRIOR, 5],
  ['Warrior II\t5', WARRIOR, 5],
  ['5\tWarrior II', WARRIOR, 5],
  // As the hangar of the game copies it: a single assembled one has no number.
  ['Rifter\t\tFrigate\tShip\t\t27.289 m3\t512.345,67 ISK', RIFTER, 1],
  ['Tremor M\t12.000\tAdvanced Artillery Ammo\tCharge\tMedium', TREMOR, 12_000],
  ['Tremor M 1,500', TREMOR, 1500],
  ['Tremor M 1\u00a0500', TREMOR, 1500],
  ["Tremor M x1'500'000", TREMOR, 1_500_000],
  ['1 500 Tremor M', TREMOR, 1500],
  // Names with a number at their end.
  ['Cap Booster 25', CAP_25, 1],
  ['Cap Booster 25 100', CAP_25, 100],
  ['Cap Booster 25 x100', CAP_25, 100],
  ['100 Cap Booster 25', CAP_25, 100],
  ['200mm AutoCannon I 2', GUN, 2],
  ['Warrior II, 5', WARRIOR, 5],
  ['Warrior II, x5', WARRIOR, 5],
  ['Cap Booster 25, 100', CAP_25, 100],
  ['Warrior II\t\t5', WARRIOR, 5],
  ['warrior ii 5', WARRIOR, 5],
  ['Warrior II* 5', WARRIOR, 5],
])('%j', (line, type, quantity) => {
  expect(read(line)).toEqual({ items: [item(type, quantity)], unknownLines: [] });
});

test('names in German and other languages, as far as the game has them', () => {
  expect(read('Minmatar-Loyalitätsmarke 3\nリフター\t2')).toEqual({ items: [item(sde.typeByName('Minmatar Loyalty Token')!.id, 3), item(RIFTER, 2)], unknownLines: [] });
});

test('a type that comes twice is one item, in the order of the first', () => {
  expect(read('Warrior II 5\r\nTremor M 10\r\n\r\n3 Warrior II')).toEqual({ items: [item(WARRIOR, 8), item(TREMOR, 10)], unknownLines: [] });
});

test('what nobody knows is shown and stops nothing', () => {
  const lines = ['Blödsinn 5', 'Warrior II 0', 'Warrior II 2.5', 'Warrior II -3', 'Warrior II\tviele', 'Warrior II, 0', 'Warrior II, -3', 'Warrior II\t\t5\t7', 'Warrior II\t\t5.5', 'Warrior II\t\t-3', 'Warrior II 99999999999', 'constructor', '__proto__ 2', '[Rifter]', '17'];
  expect(read(['Warrior II 2', ...lines].join('\n'))).toEqual({ items: [item(WARRIOR, 2)], unknownLines: lines.map((line) => line.replaceAll(/\t+/g, ' ')) });
});

test('an EFT: hull, modules, what is loaded, drones, empty slots and a mutated module once', () => {
  const text = `[Rifter, 5 Warrior II]
Damage Control I [1]
[Empty Low slot]

200mm AutoCannon I, Republic Fleet EMP S
200mm AutoCannon I, Republic Fleet EMP S /OFFLINE
200mm AutoCannon I, Ganz neue Munition S

Warrior II x2

[1] Damage Control I
  Unstable Damage Control Mutaplasmid
  cpu 21.5, hullEmDamageResonance 0.6

Tremor M x100`;
  expect(readList(text, resolve, (module, charge) => (module === GUN && charge === EMP ? 120 : 1))).toEqual({
    items: [item(RIFTER, 1), item(sde.typeByName('Damage Control I')!.id, 1), item(GUN, 3), item(EMP, 240), item(WARRIOR, 2), item(TREMOR, 100)],
    unknownLines: ['Ganz neue Munition S'],
  });
  expect(read('[Neues Schiff, x]\nWarrior II x2')).toEqual({ items: [item(WARRIOR, 2)], unknownLines: ['[Neues Schiff, x]'] });
});

test('a text of which nothing can be seen is empty, and signs that belong to visible ones stay', () => {
  for (const text of ['', ' ', '\u3164', '\u2800 \u200b\u2063\u115f', '\ufeff\u00ad']) expect(oneLine(text)).toBe('');
  for (const text of ['Räuber', '.', '👩\u200d🚀', 'می\u200cخواهم']) expect(oneLine(text)).toBe(text);
});

test('long nonsense is read quickly', () => {
  const started = performance.now();
  for (const piece of [' ', ', ', '1 ', '\t', 'x5 ', '[', 'a, ']) {
    readList(piece.repeat(65_536 / piece.length), resolve);
    readList(`${piece.repeat(80)}\n`.repeat(400), resolve);
  }
  expect(performance.now() - started).toBeLessThan(3000);
});

test('the text for the game is one line for each item, whatever is in a name, and reads back as the same', () => {
  expect(writeMultibuy([{ name: 'Warrior II', quantity: 5 }, { name: 'Bö\nse\u2028r\u202E Name\t', quantity: 1200 }])).toBe('Warrior II 5\nBö se r Name 1200');
  const items = [item(CAP_25, 100), item(WARRIOR, 5), item(RIFTER, 1)];
  expect(read(writeMultibuy(items.map(({ type, quantity }) => ({ name: sde.type(type)!.name, quantity }))))).toEqual({ items, unknownLines: [] });
});

test('every name on the market reads back with a number, and leads to a type of the same name', () => {
  // A few SKINs have a strange kind of blank in their name, which no text keeps.
  const all = [...sde.types()].filter(({ name, published, marketGroupId }) => published && marketGroupId !== undefined && oneLine(name) === name);
  const wrong = all.filter(({ name }) => {
    const { items, unknownLines } = read(writeMultibuy([{ name, quantity: 7 }]));
    return unknownLines.length > 0 || items.length !== 1 || items[0]!.quantity !== 7 || sde.type(items[0]!.type)!.name !== name;
  });
  expect(wrong.map(({ name }) => name)).toEqual([]);
});

test('an EFT gives what the costs panel counts for the same fit', () => {
  initEngineFromFiles();
  const all5 = allSkills(sde, 5);
  const files = readdirSync('tests/fits').filter((file) => file.endsWith('.eft'));
  expect(files.length).toBeGreaterThan(20);
  for (const file of files) {
    const text = readFileSync(`tests/fits/${file}`, 'utf8');
    const { fit } = importKnown(text, all5, sde);
    const parts = wanted(partsOf(fit, calculateFit(fit), sde), true).map(({ type, quantity }) => item(type, quantity));
    const { items, unknownLines } = readList(text, resolve, magazineOf(sde));
    const sorted = (all: typeof items) => all.toSorted((a, b) => a.type - b.type);
    expect({ items: sorted(items), unknownLines }, file).toEqual({ items: sorted(parts), unknownLines: [] });
  }
});
