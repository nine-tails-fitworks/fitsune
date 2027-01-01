import sdePackage from '@eveshipfit/sde/package.json' with { type: 'json' };
import { describe, expect, test } from 'vitest';
import { ATTR, ATTR_BY_EVE_NAME, FITTING_ATTR } from '../src/lib/sim/attributes.ts';
import { calculateFit, exportEsf, importFit, importKnown, withPilot, type Fit, type FitItem } from '../src/lib/sim/engine.ts';
import { exportEft } from '../src/lib/sim/export.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { readReferenceFits } from '../tools/pyfa-ref/reference-fits.ts';
import { expectWithin, RIFTER } from './helpers.ts';
import { within } from './limit.ts';

const { build, sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);

const FRENCH: Record<string, string> = {
  '1MN Afterburner I': 'Post-combustion 1MN I',
  '200mm AutoCannon I': 'Canon automatique 200mm I',
  'Damage Control I': 'Contrôle des dégâts I',
  '200mm Steel Plates I': 'Blindage en acier 200mm I',
  'Republic Fleet EMP S': 'IEM de la Republic Fleet S',
};

const bySlot = (items: FitItem[]) =>
  items.toSorted((a, b) => JSON.stringify(a.slot).localeCompare(JSON.stringify(b.slot)) || a.type_id - b.type_id);

test('uses the game data of the installed package', () => expect(String(build)).toBe(sdePackage.version.split('.')[1]));

test('matches the published Rifter example', () => {
  const ship = calculateFit(importFit(RIFTER, all5).fit).ship.attributes;
  expectWithin(ship.get(ATTR.maxVelocity)!.value, 1048.36, 1);
  // Two guns at 33.94 each. The hull has no drone bay, so an import leaves the drones docked.
  expectWithin(ship.get(ATTR.dps)!.value, 67.88, 1);
  expectWithin(ship.get(ATTR.ehp)!.value, 3623.46, 1);
  expectWithin(ship.get(ATTR.alignTime)!.value, 4.98, 1);
});

test('every EVE attribute constant has the right id', () => {
  for (const [name, id] of Object.entries({ ...ATTR_BY_EVE_NAME, ...FITTING_ATTR })) expect(sde.attributeId(name), name).toBe(id);
});

test('reads Windows line endings and surrounding whitespace', () => {
  const windows = '\r\n  ' + RIFTER.replaceAll('\n', '\r\n') + '\r\n\r\n';
  expect(importFit(windows, all5).fit).toEqual(importFit(RIFTER, all5).fit);
});

test('reads localized item names', () => {
  let french = RIFTER;
  for (const [en, fr] of Object.entries(FRENCH)) french = french.replaceAll(en, fr);
  expect(french).not.toBe(RIFTER);
  expect(importFit(french, all5).fit.items).toEqual(importFit(RIFTER, all5).fit.items);
});

test.each([
  ['empty', '', 'EMPTY'],
  ['blank', '   \n ', 'EMPTY'],
  ['prose', 'hello world', 'NOT_A_FIT'],
  ['two esf documents in one', '%esf/1\nRifter "a"\n\n%esf/1\nPunisher "b"\n', 'NOT_A_FIT'],
  ['two esf documents with Windows lines in one', '%esf/1\r\nRifter "a"\r\n\r\n  %esf/1\r\nPunisher "b"', 'NOT_A_FIT'],
  ['unknown item', '[Rifter, X]\nFlux Capacitor 9000', 'UNKNOWN_TYPE'],
  ['huge', '[Rifter, X]\n' + 'a'.repeat(65536), 'TOO_LARGE'],
  ['too many lines of', '[Rifter, X]\n' + 'Gecko x1\n'.repeat(7000), 'TOO_LARGE'],
  ['too many items in', '[Rifter, X]\n' + 'Siege Module I\n'.repeat(600), 'TOO_LARGE'],
  ['huge in bytes only', '[Rifter, X]\n' + 'ü'.repeat(40000), 'TOO_LARGE'],
])('rejects %s input', (_, text, code) => {
  expect(() => importFit(text, all5)).toThrow(expect.objectContaining({ code }));
});

test('a name may look like the start of an esf document', () => {
  expect(importFit('%esf/1\nRifter "%esf/1 x"\n', all5).fit.name).toBe('%esf/1 x');
});

test('an unknown item is named', () => {
  expect(() => importFit('[Rifter, X]\nFlux Capacitor 9000', all5)).toThrow(
    expect.objectContaining({ typeName: 'Flux Capacitor 9000' }),
  );
});

test('an unknown item in esf is named too', () => {
  expect(() => importFit('%esf/1\nRifter "x"\n\nFlux Capacitor 9000\n', all5)).toThrow(
    expect.objectContaining({ code: 'UNKNOWN_TYPE', typeName: 'Flux Capacitor 9000' }),
  );
});

test.each(['/OFFLINE', '/offline', '/Offline'])('%s after a module or its charge switches it off', (suffix) => {
  const { items } = importFit(`[Rifter, x]\nDamage Control II ${suffix}\n\n\n200mm AutoCannon II, EMP S ${suffix}`, all5).fit;
  expect(items.map(({ state }) => state)).toEqual(['offline', 'offline']);
});

test('blanks and lines of blanks refuse no EFT', () => {
  const plain = importFit('[Rifter, x]\nDamage Control II\n\n200mm AutoCannon II, EMP S\n\n\nHobgoblin II x1', all5).fit;
  const blanks = importFit('\ufeff [Rifter, x] \t\r\nDamage Control II \r\n   \r\n200mm AutoCannon II , EMP S\u00a0\r\n \t\r\n\r\n  Hobgoblin II x1 ', all5).fit;
  expect(blanks).toEqual(plain);
  const start = performance.now();
  expect(() => importFit(`[Rifter, x]\n${' '.repeat(65_000)}x`, all5)).toThrow();
  expect(performance.now() - start).toBeLessThan(within(200));
});

test('of two drives that run only the first one stays active, and the other one is named', () => {
  const states = (text: string) => {
    const { fit, stopped } = importFit(text, all5);
    return [fit.items.map(({ state }) => state), stopped.map((typeId) => sde.type(typeId)!.name)];
  };
  expect(states('%esf/1\nCaracal "x"\n\n50MN Microwarpdrive II\n10MN Afterburner II !heat\nWarp Scrambler II\n')).toEqual([['active', 'online', 'active'], ['10MN Afterburner II']]);
  expect(states('%esf/1\nCaracal "x"\n\n50MN Microwarpdrive II !on\n10MN Afterburner II !heat\n')).toEqual([['online', 'overload'], []]);
  expect(states('[Caracal, x]\n\n50MN Microwarpdrive II\n10MN Afterburner II')).toEqual([['active', 'online'], []]);
});

describe('what nobody knows is left out and named', () => {
  const names = ({ fit }: { fit: Fit }) => fit.items.map((item) => `${sde.type(item.type_id)!.name}${item.charge ? `, ${sde.type(item.charge.type_id)!.name}` : ''}`);
  const known = (text: string) => importKnown(text, all5, sde);

  test('in EFT, also a charge alone, and the rest stays in its place', () => {
    const read = known('[Rifter, x]\nGone I\nDamage Control II\nGone I /OFFLINE\n\n\n200mm AutoCannon II, Gone S\nGone Gun, EMP S\n\n\nHobgoblin II x2\nGone Drone x5\n[garbage]');
    expect(names(read)).toEqual(['Damage Control II', '200mm AutoCannon II', 'Hobgoblin II']);
    expect(read.missing).toEqual([
      { name: 'Gone I', quantity: 2 },
      { name: 'Gone S', quantity: 1 },
      { name: 'Gone Gun, EMP S', quantity: 1 },
      { name: 'Gone Drone', quantity: 5 },
      { name: '[garbage]', quantity: 1 },
    ]);
  });

  test('in esf/1, DNA and JSON', () => {
    const esf = known('%esf/1\nRifter "x"\n\nDamage Control II\nGone I :EMP S !off\n\n5x Gone Drone\n2x Hobgoblin II');
    expect(names(esf)).toEqual(['Damage Control II', 'Hobgoblin II']);
    expect(esf.missing).toEqual([{ name: 'Gone I :EMP S', quantity: 1 }, { name: 'Gone Drone', quantity: 5 }]);
    const dna = known('587:2048;1:999999999;3:999999998_;1::');
    expect(names(dna)).toEqual(['Damage Control II']);
    expect(dna.missing).toEqual([{ name: '999999999', quantity: 3 }, { name: '999999998', quantity: 1 }]);
    const items = [{ type_id: 2048, flag: 'LoSlot0', quantity: 1 }, { type_id: 999999999, flag: 'Cargo', quantity: 4 }];
    const esi = known(JSON.stringify({ name: 'x', description: '', ship_type_id: 587, items }));
    expect(names(esi)).toEqual(['Damage Control II']);
    expect(esi.missing).toEqual([{ name: 'Typ 999999999', quantity: 4 }]);
  });

  test('also a mutated module whose base, mutaplasmid or value is unknown', () => {
    const esf = (line: string) => `%esf/1\nAbaddon "x"\n\n${line}\n\nDamage Control II\n`;
    const mutated = '500MN Microwarpdrive II +Decayed {capacitorNeed 322.625, cpu 88.125, power 1615.625, signatureRadiusBonus 480.937, speedFactor 519.562}';
    expect(known(esf(mutated)).missing).toEqual([]);
    for (const [line, missing] of [
      [mutated.replace('500MN Microwarpdrive II', 'Gone Drive'), { name: 'Gone Drive', quantity: 1 }],
      [`2x ${mutated.replace('500MN Microwarpdrive II', 'Gone Drive')}`, { name: 'Gone Drive', quantity: 2 }],
      [mutated.replace('Decayed', 'Vanished'), { name: '500MN Microwarpdrive II', quantity: 1 }],
      [`2x ${mutated.replace('capacitorNeed', 'goneNeed')}`, { name: '500MN Microwarpdrive II', quantity: 2 }],
    ] as const) {
      const read = known(esf(line));
      expect(names(read), line).toEqual(['Damage Control II']);
      expect(read.missing, line).toEqual([missing]);
    }

    const eft = (base: string, plasmid: string, values: string, module = '500MN Microwarpdrive II') =>
      `[Abaddon, x]\nDamage Control II\n\n${module} [1]\nWarp Scrambler II\n\nMega Pulse Laser II, Scorch L\n\n\n[1] ${base}\n  ${plasmid}\n  ${values}`;
    const good = ['500MN Microwarpdrive II', 'Decayed 500MN Microwarpdrive Mutaplasmid', 'capacitorNeed 322.625, cpu 88.125, power 1615.625, signatureRadiusBonus 480.937, speedFactor 519.562'] as const;
    expect(known(eft(...good)).missing).toEqual([]);
    for (const text of [eft('Gone Drive', good[1], good[2]), eft(good[0], 'Vanished Mutaplasmid', good[2]), eft(good[0], good[1], 'goneNeed 3')]) {
      const read = known(text);
      expect(names(read), text).toEqual(['Damage Control II', 'Warp Scrambler II', 'Mega Pulse Laser II, Scorch L']);
      expect(read.missing, text).toEqual([{ name: '500MN Microwarpdrive II', quantity: 1 }]);
    }
    expect(known(eft('Gone Drive', good[1], good[2], 'Gone Drive')).missing).toEqual([{ name: 'Gone Drive', quantity: 1 }]);
  });

  test('a heading like that of a mutated module does not take the parts below it', () => {
    const read = known('[Rifter, x]\nDamage Control II\n[1] Zweite Reihe\nGyrostabilizer II\n\n200mm AutoCannon II, EMP S');
    expect(names(read)).toEqual(['Damage Control II', 'Gyrostabilizer II', '200mm AutoCannon II, EMP S']);
    expect(read.missing).toEqual([{ name: 'Zweite Reihe', quantity: 1 }]);
    // Also one that has the name of a part, and that is said once.
    for (const [mark, before, missing] of [['[1] Gyrostabilizer II', '\n', ['Gyrostabilizer II']], ['[1] Gyrostabilizer II', '', ['Gyrostabilizer II']], ['[1] ', '\n', []]] as const) {
      const read = known(`[Rifter, x]\nDamage Control II\n${before}${mark}\n200mm AutoCannon II`);
      expect([names(read), read.missing.map(({ name }) => name)]).toEqual([['Damage Control II', '200mm AutoCannon II'], missing]);
    }
    const rolled = known('[Abaddon, x]\nDamage Control II\n\n[1] 500MN Microwarpdrive II\n  Decayed 500MN Microwarpdrive Mutaplasmid\n  cpu 88.1\n\nHail L x5');
    expect([names(rolled), rolled.missing]).toEqual([['Damage Control II', 'Hail L'], [{ name: '500MN Microwarpdrive II', quantity: 1 }]]);
  });

  test('a fit in which everything is known loses nothing', () => {
    expect(known(RIFTER)).toMatchObject({ fit: importFit(RIFTER, all5).fit, missing: [] });
  });

  test('without its ship, with a second fit or with too much of it the text stays refused', () => {
    expect(() => known('[Gone, x]\nDamage Control II')).toThrow(expect.objectContaining({ code: 'UNKNOWN_TYPE', typeName: 'Gone' }));
    expect(() => known('{"name":"x","description":"","ship_type_id":999999999,"items":[]}')).toThrow(expect.objectContaining({ code: 'UNKNOWN_TYPE' }));
    expect(() => known('[Rifter, x]\nDamage Control II\n\n[Punisher, y]\nDamage Control II')).toThrow(expect.objectContaining({ code: 'NOT_A_FIT' }));
    const start = performance.now();
    expect(() => known(`[Rifter, x]\n${Array.from({ length: 900 }, (_, i) => `Gone ${i}`).join('\n')}`)).toThrow(expect.objectContaining({ code: 'UNKNOWN_TYPE' }));
    expect(performance.now() - start).toBeLessThan(within(500));
  });
});

test.each([['EFT', exportEft], ['esf', exportEsf]])('%s export and import give the same fit', (_, save) => {
  const { fit } = importFit(RIFTER, all5);
  const again = importFit(save(fit), all5).fit;
  // Saving sorts the items by rack; which rack comes first means nothing.
  expect({ ...again, items: bySlot(again.items) }).toEqual({ ...fit, items: bySlot(fit.items) });
});

test('the pilot does not change module states', () => {
  const states = (pilot: Record<number, number>) => importFit(RIFTER, all5, pilot).fit.items.map((i) => i.state);
  expect(states({})).toEqual(states(all5));
});

test('another pilot can fly an imported fit', () => {
  const pilot = { 3300: 3 };
  const { fit } = importFit(RIFTER, all5);
  expect(withPilot(fit, all5, pilot)).toEqual(importFit(RIFTER, all5, pilot).fit);
  expect(fit.character?.skills).toEqual(all5);
});

test('a skill missing from the pilot counts as untrained, not as level I', () => {
  const none = allSkills(sde, 0);
  for (const { name, text } of readReferenceFits()) {
    const ship = (pilot: Record<number, number>) => calculateFit(importFit(text, all5, pilot).fit).ship.attributes;
    expect(ship({}), name).toEqual(ship(none));
  }
});

test('text with thousands of lines is refused before the slow import', () => {
  const start = performance.now();
  expect(() => importFit('[Rifter, X]\n' + 'Gecko x1\n'.repeat(7000), all5)).toThrow();
  expect(performance.now() - start).toBeLessThan(within(200));
});

test.each([
  ['CR', '\r'],
  ['LF', '\n'],
  ['CRLF', '\r\n'],
  ['U+2028', '\u2028'],
  ['U+2029', '\u2029'],
  ['a BOM', '\n\uFEFF'],
])('rejects a second esf document after %s', (_, before) => {
  const text = `%esf/1\nRifter "a"${before}%esf/1\nPunisher "b"`;
  expect(() => importFit(text, all5)).toThrow(expect.objectContaining({ code: 'NOT_A_FIT', message: 'more than one fit' }));
});

test('many line breaks do not slow the search for a second document down', () => {
  const start = performance.now();
  expect(() => importFit(`{${'\n'.repeat(65_000)}x`, all5)).toThrow(expect.objectContaining({ code: 'NOT_A_FIT' }));
  expect(performance.now() - start).toBeLessThan(within(500));
});
