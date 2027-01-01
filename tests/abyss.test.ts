import { describe, expect, test } from 'vitest';
import { baseOf, abyssOf } from '../src/lib/sim/abyss.ts';
import { calculateFit, exportEsf, importFit, importKnown, withPilot, withStatesAnew, type Fit, type FitItem } from '../src/lib/sim/engine.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { computeStats } from '../src/lib/sim/stats.ts';
import { sheetOf } from '../src/lib/bench/sheet.ts';
import { factsOf } from '../src/lib/library/facts.ts';
import { readReferenceFits } from '../tools/pyfa-ref/reference-fits.ts';
import { allNumbers } from './helpers.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const ABYSSAL = [...sde.types()].filter(({ metaGroupId, groupId }) => metaGroupId === 15 && !sde.group(groupId)!.name.startsWith('Mutaplasmid'));
const idOf = (name: string) => sde.typeByName(name)!.id;
const read = (text: string) => importKnown(text, all5, sde).fit;
const sheet = (fit: Fit) => sheetOf(fit, calculateFit(fit, { validate: true }), sde);

describe('the module that stands in for an unknown one', () => {
  test('every mutated type has one that can be mutated into it and that somebody can own', () => {
    expect(ABYSSAL.length).toBe(97);
    for (const { id, name } of ABYSSAL) {
      const { assumed, mutaplasmids } = abyssOf(sde, id)!;
      expect(mutaplasmids.some(({ mappings }) => mappings.some(({ resultingTypeId, applicableTypeIds }) => resultingTypeId === id && applicableTypeIds.includes(assumed.id))), name).toBe(true);
      expect(assumed.published, name).toBe(true);
    }
    expect(abyssOf(sde, idOf('Stasis Webifier II'))).toBeUndefined();
  });

  test.each([
    // The only one with the level 4 is not in the game any more.
    ['Abyssal Ballistic Control System', 'Crosslink Compact Ballistic Control System'],
    // Of level 3, and not in the game either: Small Automated Carapace Restoration.
    ['Small Abyssal Armor Repairer', 'Small ACM Compact Armor Repairer'],
    ['Abyssal Damage Control', 'IFFA Compact Damage Control'],
    // Of two sizes the large one.
    ['Medium Abyssal Armor Plates', '800mm Rolled Tungsten Compact Plates'],
    ['Large Abyssal Ancillary Shield Booster', 'Large Ancillary Shield Booster'],
    // Nothing is named: Tech I before Tech II, and that before the rest.
    ['Abyssal Siege Module', 'Siege Module I'],
    ['Abyssal Modulated Strip Miner', 'Modulated Strip Miner II'],
    ['Abyssal Deep Core Strip Miner', 'ORE Deep Core Strip Miner'],
  ])('%s: %s', (abyssal, base) => expect(abyssOf(sde, idOf(abyssal))!.assumed.name).toBe(base));
});

describe('the calculation', () => {
  // Only mutated drones profit from this skill, and only they need it.
  const pilot = { skills: { ...all5, [idOf('Mutated Drone Specialization')]: 0 } };
  const fitted = (ship: string, item: Omit<FitItem, 'quantity'>, quantity = 1): Fit => ({ ship: { type_id: idOf(ship) }, items: [{ ...item, quantity }], character: pilot });

  test.each([
    ['Hurricane', 'medium', 'Abyssal Stasis Webifier'],
    ['Hurricane', 'medium', '50MN Abyssal Microwarpdrive'],
    ['Hurricane', 'medium', 'Large Abyssal Shield Extender'],
    ['Hurricane', 'low', 'Abyssal Damage Control'],
    ['Hurricane', 'low', 'Abyssal Gyrostabilizer'],
    ['Vexor', 'drone_bay', 'Medium Mutated Drone'],
  ] as const)('%s: in %s an unknown %s counts like its base', (ship, type, name) => {
    const slot = type === 'drone_bay' ? { type } : { type, index: 0 };
    const count = type === 'drone_bay' ? 5 : 1;
    const { assumed } = abyssOf(sde, idOf(name))!;
    const fit = fitted(ship, { type_id: idOf(name), slot, state: 'active' }, count);
    const [unknown, plain, empty] = [fit, fitted(ship, { type_id: assumed.id, slot, state: 'active' }, count), { ...fit, items: [] }].map((one) => ({ ...computeStats(one), missingSkills: null }));
    expect(unknown).toEqual(plain);
    expect(unknown).not.toEqual(empty);
    // What is assumed is never written into the fit.
    expect(fit.items[0]).not.toHaveProperty('mutation');
    expect(exportEsf(fit)).toContain(name);
  });

  test('a known mutation counts as before, and what is missing of it is as in its base', () => {
    const { fit } = importFit(readReferenceFits().find(({ name }) => name === 'mutated-abaddon')!.text, all5);
    const known = fit.items.find(({ mutation }) => mutation)!;
    const drive = (attributes: Record<number, number>) =>
      calculateFit({ ...fit, items: [{ ...known, mutation: { base: known.mutation!.base, attributes } }] }).items[0]!.attributes;
    const given = Object.fromEntries(known.mutation!.attributes as Map<number, number>);
    expect(drive(given).get(50)!.base).toBeCloseTo(88.125, 2);
    const { 50: _, ...others } = given;
    expect(drive(others).get(50)!.base).toBe(sde.type(known.mutation!.base)!.attributes.get(50));
    expect(drive(others).get(20)!.base).toBeCloseTo(519.562, 2);
    // The type of a drone has hit points of its own, which are not those of the base.
    const hammerhead = sde.typeByName('Hammerhead II')!;
    const drone = fitted('Vexor', { type_id: idOf('Medium Mutated Drone'), slot: { type: 'drone_bay' }, state: 'active', mutation: { base: hammerhead.id, attributes: new Map([[64, 2]]) } });
    expect(calculateFit(drone).items[0]!.attributes.get(265)!.base).toBe(hammerhead.attributes.get(265));
    expect(calculateFit(drone).items[0]!.attributes.get(64)!.base).toBe(2);
  });

  test('values without the module they were rolled on count, and the rest is as in the one that stands in', () => {
    const { fit } = importFit('%esf/1\nHurricane "x"\n\n50MN Abyssal Microwarpdrive {speedFactor 520}\nAbyssal Stasis Webifier {speedFactor -60}\n', all5);
    const { assumed } = abyssOf(sde, idOf('50MN Abyssal Microwarpdrive'))!;
    expect(baseOf(fit.items[0]!, sde)).toBe(assumed);
    const speed = computeStats(fit).speed;
    expect(speed).toBeGreaterThan(1000);
    expect(sheet(fit).withoutValues).toHaveLength(2);
    expect(factsOf(fit, calculateFit(fit, { validate: true }), computeStats(fit), sde)).toMatchObject({ mutated: true });
  });

  test('no mutated type gives a value that is no number', () => {
    for (const { id, name, categoryId, groupId } of ABYSSAL) {
      const slot = categoryId === 18 ? ({ type: 'drone_bay' } as const) : ({ type: 'medium', index: 0 } as const);
      const fit = fitted(groupId === 515 ? 'Naglfar' : 'Vexor', { type_id: id, slot, state: 'active' });
      expect(allNumbers(computeStats(fit)).every((value) => !Number.isNaN(value)), name).toBe(true);
      const { withoutValues, racks, holds } = sheet(fit);
      const base = abyssOf(sde, id)!.assumed.name;
      expect(withoutValues, name).toEqual([`${name} (wie ${base})`]);
      const part = [...racks.flatMap(({ slots }) => slots.flatMap(({ part }) => part ?? [])), ...holds.flatMap(({ parts }) => parts)][0]!;
      expect(part.mutated, name).toBe(`${categoryId === 18 ? 'Mutierte Drohne' : 'Abyss-Modul'}, gerechnet wie ${base}`);
    }
  });

  test('CPU and powergrid of the base are part of the rules', () => {
    const drive = fitted('Rifter', { type_id: idOf('50MN Abyssal Microwarpdrive'), slot: { type: 'medium', index: 0 }, state: 'active' });
    expect(sheet(drive).violations.join()).toMatch(/Powergrid reicht nicht/);
    expect(sheet(withPilot(drive, all5, {})).missingSkills).not.toEqual([]);
  });
});

describe('what an import switches on', () => {
  const dps = (text: string) => computeStats(read(text)).dps.total;
  const drones = (text: string) => read(text).items.map(({ type_id, quantity, state, mutation }) => [sde.type(type_id)!.name, quantity, state, mutation]);

  test('mutated drones need bandwidth like others', () => {
    expect(drones('[Vexor, x]\n\n\n\n\nHeavy Mutated Drone x5')).toEqual([['Heavy Mutated Drone', 3, 'active', undefined], ['Heavy Mutated Drone', 2, 'offline', undefined]]);
    const base = abyssOf(sde, idOf('Heavy Mutated Drone'))!.assumed.name;
    // The skill for mutated drones gives 10 % more.
    expect(dps('[Vexor, x]\n\n\n\n\nHeavy Mutated Drone x5')).toBeCloseTo(1.1 * dps(`[Vexor, x]\n\n\n\n\n${base} x5`), 5);
    // In the order of the text, as with ordinary ones.
    expect(drones('[Vexor, x]\n\n\n\n\nHeavy Mutated Drone x2\nHammerhead II x5').map(([name, count, state]) => `${count} ${name} ${state}`)).toEqual([
      '2 Heavy Mutated Drone active', '2 Hammerhead II active', '3 Hammerhead II offline',
    ]);
    // What a stored text says stays.
    const stored = importFit('%esf/1\nVexor "x"\n\n5x Heavy Mutated Drone\n', all5).fit.items;
    expect(stored).toMatchObject([{ quantity: 5, state: 'active' }]);
  });

  test('a stored find gets the states of a new import, and what a player has stored keeps them and says what is wrong', () => {
    for (const [text, stored] of [
      ['[Vexor, x]\n\n\n\n\nHeavy Mutated Drone x5\nHobgoblin II x3', '%esf/1\nVexor "x"\n\n5x Heavy Mutated Drone\n3x Hobgoblin II\n'],
      ['[Naglfar, x]\n\n\nAbyssal Siege Module', '%esf/1\nNaglfar "x"\n\nAbyssal Siege Module\n'],
      ['[Hurricane, x]\nAbyssal Assault Damage Control', '%esf/1\nHurricane "x"\n\nAbyssal Assault Damage Control\n'],
      ['[Covetor, x]\n\n\nAbyssal Modulated Strip Miner', '%esf/1\nCovetor "x"\n\nAbyssal Modulated Strip Miner !on\n'],
      ['[Hurricane, x]\n\n50MN Abyssal Microwarpdrive\n50MN Microwarpdrive II', '%esf/1\nHurricane "x"\n\n50MN Abyssal Microwarpdrive !on\n50MN Microwarpdrive II\n'],
    ] as const) {
      const old = importFit(stored, all5).fit;
      const fresh = importFit(exportEsf(read(text)), all5).fit;
      expect(old.items, text).not.toEqual(fresh.items);
      expect(exportEsf(withStatesAnew(old, sde)), text).toBe(exportEsf(fresh));
    }
    // Nothing is unknown here, so nothing changes.
    const known = importFit('%esf/1\nVexor "x"\n\n10MN Afterburner II !off\n\n5x Hammerhead II @bay\n', all5).fit;
    expect(withStatesAnew(known, sde)).toBe(known);
    expect(sheet(importFit('%esf/1\nVexor "x"\n\n5x Heavy Mutated Drone\n', all5).fit).violations.join()).toMatch(/Bandbreite/);
  });

  test('an Assault Damage Control waits, also a mutated one, and lasts long when it is good', () => {
    const fit = read('[Hurricane, x]\nAbyssal Assault Damage Control');
    expect(fit.items[0]!.state).toBe('online');
    expect(sheet(fit).momentary).toMatchObject([{ name: 'Abyssal Assault Damage Control', on: false }]);
    expect(baseOf(fit.items[0]!, sde)!.groupId).toBe(60);
  });
});

test('the library marks it, and gives the skills of the mutated type', () => {
  const fit = read('[Hurricane, x]\n\nAbyssal Stasis Webifier');
  const calc = calculateFit(fit, { validate: true });
  expect(factsOf(fit, calc, computeStats(fit), sde)).toMatchObject({ mutated: true });
});
