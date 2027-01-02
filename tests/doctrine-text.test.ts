import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { doctrineParts, hasRolled, shipsIn, splitFits as split_, writeDoctrine } from '../src/lib/doctrine/text.ts';
import type { DoctrineFit, Position } from '../src/lib/doctrine/types.ts';
import { readList, writeMultibuy } from '../src/lib/market/list-text.ts';
import { partsOf, wanted } from '../src/lib/market/parts.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { calculateFit, exportEsf, FitImportError, importFit, importKnown } from '../src/lib/sim/engine.ts';
import { exportEft, exportRolledEft } from '../src/lib/sim/export.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { RIFTER } from './helpers.ts';
import { within } from './limit.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const read = (text: string) => importFit(text, all5).fit;
const names = (texts: string[]) => texts.map((text) => read(text).name);
const isShip = shipsIn(sde);
const split = (text: string) => split_(text, isShip);
const splitFits = (text: string) => split(text).fits;
const EFTS = readdirSync('tests/fits').filter((file) => file.endsWith('.eft')).map((file) => readFileSync(`tests/fits/${file}`, 'utf8'));

/** A fit of a doctrine and what the engine says about it. */
function stored(text: string, name?: string) {
  const fit = read(text);
  const doctrineFit: DoctrineFit = { id: crypto.randomUUID(), key: crypto.randomUUID(), name: name ?? fit.name!, shipTypeId: fit.ship.type_id, esf: exportEsf(fit), note: '', refits: [] };
  return { doctrineFit, written: { eft: exportEft(fit), eftRolled: exportRolledEft(fit), parts: partsOf(fit, calculateFit(fit), sde) } };
}
const position = (fits: DoctrineFit[], count = 1): Position => ({ role: 'other', count, required: true, fits });

test('one fit, two fits, and none', () => {
  expect(splitFits(RIFTER)).toEqual([RIFTER]);
  expect(names(splitFits(`${RIFTER}\n\n${RIFTER.replace('Example', 'Second')}`))).toEqual(['Example', 'Second']);
  expect(splitFits('')).toEqual([]);
  expect(splitFits('Hallo, wir fliegen heute um 20:00.')).toEqual([]);
});

test('Windows line breaks, empty slots and mutated modules are no headers', () => {
  const text = `[Rifter, A]\r\n[Empty Low slot]\r\nDamage Control I\r\n\r\n[Empty Med slot]\r\n\r\n[Empty High slot]\r\n\r\n\r\n[Rifter, B]\r\nDamage Control I [1]\r\n\r\n[1] Damage Control I\r\n  Unstable Damage Control Mutaplasmid\r\n  hull 1.0, armor 2.0`;
  const found = splitFits(text);
  expect(found).toHaveLength(2);
  expect(found[0]).toBe('[Rifter, A]\n[Empty Low slot]\nDamage Control I\n\n[Empty Med slot]\n\n[Empty High slot]');
  expect(found[1]).toContain('[1] Damage Control I');
});

test('a head that is broken starts a fit of its own, and what is before the first one is said', () => {
  expect(split(`Hallo\nDamage Control I\n\n[Rifter ohne Komma]\nGyrostabilizer I\n[Rifter, A]\n[Empty Low slot]\n[Leerer Slot]\n[Rifter, B\n[1] x\n[Rifter, C] :)`)).toEqual({
    before: 'Hallo\nDamage Control I',
    fits: ['[Rifter ohne Komma]\nGyrostabilizer I', '[Rifter, A]\n[Empty Low slot]\n[Leerer Slot]', '[Rifter, B', '[1] x', '[Rifter, C] :)'],
  });
  expect(split('587:2048;1::')).toEqual({ before: '587:2048;1::', fits: [] });
});

test.each(['[00:12] Gyros', '[1:02:03] Ende', '[1] Einleitung', '[20:00] Mara > hallo'])('what follows %j does not reach the fit before, and nothing is lost', (heading) => {
  expect(splitFits(`[Rifter, A]\nDamage Control I\n\n${heading}\nGyrostabilizer I\n[Rifter, B]`)).toEqual(['[Rifter, A]\nDamage Control I', `${heading}\nGyrostabilizer I`, '[Rifter, B]']);
});

test.each(['```', '**', '- ', '> ', '2. ', 'Logi: ', '\u200b', '[12:34] ', '[1] ', '[Logi] ', '0:12 '])('a head behind %j is a head as well, and its fit can be read', (before) => {
  const second = RIFTER.replace('Example', 'Second');
  const found = splitFits(`${RIFTER}\n\n${before}${second}`);
  expect(found).toEqual([RIFTER, second]);
  expect(names(found)).toEqual(['Example', 'Second']);
});

test.each(['Rigs [T1, billig]', 'Highs [long, short]', 'Kim [cheap, fast]', 'Tank [Damage Control I, kalt]'])('a remark like %j cuts no fit: it is named, and all parts stay', (remark) => {
  const rows = RIFTER.split('\n');
  for (let at = 1; at <= rows.length; at++) {
    const found = splitFits([...rows.slice(0, at), remark, ...rows.slice(at)].join('\n'));
    expect(found, String(at)).toHaveLength(1);
    const { fit, missing } = importKnown(found[0]!, all5, sde);
    expect([fit.items, missing.length], String(at)).toEqual([read(RIFTER).items, 1]);
  }
});

test('a ship is known in small letters, a structure is one, and a head that is misspelt stays by itself', () => {
  expect(splitFits(`- [rifter, A]\nLogi [T1, x]: [Punisher, B]\n1x [Astrahus, C]\n[Riftr, D]`)).toEqual(['[rifter, A]', '[Punisher, B]', '[Astrahus, C]', '[Riftr, D]']);
});

test('the signs of Discord around a head go, and a name with brackets stays', () => {
  expect(splitFits('**[Rifter, A]**\nDamage Control I\n- __[Rifter, B [PvP]]__')).toEqual(['[Rifter, A]\nDamage Control I', '[Rifter, B [PvP]]']);
});

test('what is in quotes is no head: other forms of a fit have names in them', () => {
  for (const text of ['%esf/1\nRifter "a [b, c]"\nDamage Control I', '{"name":"a [b, c]","items":[{"flag":5,"type_id":2046}],"x":[1,2]}']) expect(split(text)).toEqual({ before: text, fits: [] });
});

test('text between fits hurts neither of them', () => {
  const found = splitFits(`Unsere Doktrin:\n${RIFTER}\n\nUnd die Alternative:\n${RIFTER.replace('Example', 'Second')}\nViel Spaß!`);
  expect(found).toHaveLength(2);
  const [first, second] = found.map((text) => importKnown(text, all5, sde));
  expect([first!.fit.name, second!.fit.name]).toEqual(['Example', 'Second']);
  expect(first!.fit.items).toEqual(read(RIFTER).items);
  expect(second!.fit.items).toEqual(read(RIFTER).items);
});

test('a broken fit between two good ones costs only itself', () => {
  const found = splitFits(`${RIFTER}\n\n[Nichtsschiff, broken]\nDamage Control I\n\n${RIFTER.replace('Example', 'Third')}`);
  expect(found).toHaveLength(3);
  expect(() => importKnown(found[1]!, all5, sde)).toThrow(FitImportError);
  expect(names([found[0]!, found[2]!])).toEqual(['Example', 'Third']);
});

test('256 KB below 100 ms, whatever is in it', () => {
  for (const piece of ['[', '[a,', 'x[a,', 'x [a, b]\n', '[Rifter, A]\n', ' \t', '\r', '[1] x\n', 'x [1]\n[1] x\n', 'x [1] ', 'x']) {
    const text = piece.repeat(Math.ceil(262_144 / piece.length)).slice(0, 262_144);
    splitFits(text);
    const start = performance.now();
    splitFits(text);
    expect(performance.now() - start, JSON.stringify(piece)).toBeLessThan(within(100));
  }
});

test('a doctrine with mutated modules can be written with their values, and only such a fit says so', () => {
  const mutated = stored(readFileSync('tests/fits/mutated-abaddon.esf', 'utf8'));
  const plain = stored(RIFTER, 'a +b {c');
  expect([mutated, plain].map(({ doctrineFit }) => hasRolled(doctrineFit.esf))).toEqual([true, false]);
  const read = new Map([mutated, plain].map(({ doctrineFit, written }) => [doctrineFit.id, written]));
  const positions = [position([mutated.doctrineFit]), position([plain.doctrineFit])];
  expect(writeDoctrine({ positions }, read)).not.toMatch(/\[1\]/);
  expect(writeDoctrine({ positions }, read, true)).toMatch(/\n\[1\] [^]*\n\[Rifter, a \+b \{c\]/);
});

test('writing and reading a doctrine gives the same fits', () => {
  const all = EFTS.map((text) => stored(text));
  const positions = [position([all[0]!.doctrineFit, all[1]!.doctrineFit]), ...all.slice(2).map(({ doctrineFit }) => position([doctrineFit]))];
  const text = writeDoctrine({ positions }, new Map(all.map(({ doctrineFit, written }) => [doctrineFit.id, written])));
  for (const given of [text, text.replaceAll('\n', '\r\n')]) {
    const found = splitFits(given);
    expect(found).toHaveLength(all.length);
    // What an EFT cannot hold is lost once, and never again.
    expect(found.map((one) => exportEsf(read(one)))).toEqual(all.map(({ written }) => exportEsf(read(written.eft))));
  }
});

test('a hostile name adds no line and no fit, to the EFT and to the shopping list', () => {
  const name = '] x\n[Rifter, y]\n https://example.org [Drake, z]';
  const one = stored(RIFTER, 'x] [Drake, y]');
  const text = writeDoctrine({ positions: [position([one.doctrineFit])] }, new Map([[one.doctrineFit.id, one.written]]));
  expect(text.split('\n')).toHaveLength(one.written.eft.split('\n').length);
  expect(splitFits(text)).toHaveLength(1);
  expect(read(text).items).toEqual(read(RIFTER).items);
  expect(writeMultibuy([{ name, quantity: 1 }]).split('\n')).toHaveLength(1);
});

test('the parts are those of the first fit of each position, as often as it is needed', () => {
  const [rifter, other, second] = [stored(RIFTER), stored('[Punisher, B]'), stored('[Rifter, C]')];
  const read = new Map([rifter, other, second].map(({ doctrineFit, written }) => [doctrineFit.id, written]));
  const parts = wanted(doctrineParts({ positions: [position([rifter.doctrineFit, other.doctrineFit], 10), position([second.doctrineFit], 3)] }, read), false);
  const text = writeMultibuy(parts.map(({ type, quantity }) => ({ name: sde.type(type)!.name, quantity })));
  expect(text.split('\n')).toEqual(expect.arrayContaining(['Rifter 13', '200mm AutoCannon I 20', 'Hobgoblin I 20']));
  expect(text).not.toContain('Punisher');
  const back = readList(text, (name) => sde.typeByName(name)?.id);
  expect([back.unknownLines, back.items]).toEqual([[], parts.map(({ type, quantity }) => ({ type, quantity }))]);
  expect(doctrineParts({ positions: [] }, read)).toEqual([]);
});
