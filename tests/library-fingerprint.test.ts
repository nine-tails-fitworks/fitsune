import { beforeAll, expect, test } from 'vitest';
import type { Sde } from '@eveshipfit/sde-loader';
import { factsOf } from '../src/lib/library/facts.ts';
import { fingerprint } from '../src/lib/library/fingerprint.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { calculateFit, importFit } from '../src/lib/sim/engine.ts';
import { allSkills, type SkillLevels } from '../src/lib/sim/skills.ts';
import { statsFrom } from '../src/lib/sim/stats.ts';

let sde: Sde;
let all5: SkillLevels;
beforeAll(() => {
  sde = initEngineFromFiles().sde;
  all5 = allSkills(sde, 5);
});

const read = (text: string) => importFit(text, all5).fit;
const print = (text: string) => fingerprint(read(text));
const FIT = `[Rifter, a]
Damage Control II
Gyrostabilizer II

1MN Afterburner II

200mm AutoCannon II, Hail S
200mm AutoCannon II, Hail S

Small Projectile Burst Aerator I`;

test('the order of slots, names, charges, drones, cargo, implants and states do not count', () => {
  const same = print(FIT);
  expect(same).toMatch(/^[0-9a-f]{64}$/);
  expect(print(FIT.replace('Damage Control II\nGyrostabilizer II', 'Gyrostabilizer II\nDamage Control II'))).toBe(same);
  expect(print(FIT.replace('[Rifter, a]', '[Rifter, another name]'))).toBe(same);
  expect(print(FIT.replaceAll('Hail S', 'Barrage S'))).toBe(same);
  expect(print(FIT.replaceAll(', Hail S', ''))).toBe(same);
  expect(print(`${FIT}\n\n\nHobgoblin II x3\n\nHail S x500`)).toBe(same);
  expect(print(FIT.replace('Gyrostabilizer II', 'Gyrostabilizer II /offline'))).toBe(same);
  const worn = read(FIT);
  expect(fingerprint({ ...worn, items: [...worn.items, { type_id: 20121, slot: { type: 'implant', index: 1 }, state: 'online' }] })).toBe(same);
});

test('the hull, every module, its number and its variant count', () => {
  const others = [
    FIT,
    FIT.replace('[Rifter', '[Slasher'),
    FIT.replace('Gyrostabilizer II', 'Republic Fleet Gyrostabilizer'),
    FIT.replace('200mm AutoCannon II, Hail S\n', ''),
    FIT.replace('Small Projectile Burst Aerator I', 'Small Projectile Burst Aerator II'),
    FIT.replace('1MN Afterburner II', '5MN Microwarpdrive II'),
  ].map(print);
  expect(new Set(others).size).toBe(others.length);
});

const facts = (text: string) => {
  const fit = read(text);
  const calc = calculateFit(fit, { validate: true });
  return factsOf(fit, calc, statsFrom(fit, calc), sde);
};
test('the parts are the ship as it is fitted, without what lies in the hold', () => {
  const inHold = `${FIT}\n\n\nHobgoblin II x3\n\nHail S x500\nLarge Shield Extender II x1`;
  const { parts } = facts(inHold);
  expect(parts).toEqual(facts(`${FIT}\n\n\nHobgoblin II x3`).parts);
  expect(parts.find(({ type }) => type === sde.typeByName('Hobgoblin II')!.id)).toMatchObject({ quantity: 3 });
  // Two magazines.
  expect(parts.find(({ type }) => type === sde.typeByName('Hail S')!.id)!.quantity).toBeGreaterThan(1);
  expect(parts.find(({ type }) => type === sde.typeByName('Hail S')!.id)!.quantity).toBeLessThan(500);
});

const skill = (name: string) => [...sde.typesInCategory(16)].find((type) => type.name === name)!.id;

test('the skills of hull, modules, charges and drones, with the skills those need', () => {
  const { required } = facts(`${FIT}\n\n\nHobgoblin II x3`);
  expect(required[skill('Minmatar Frigate')]).toBe(1);
  // From the gun, and from its charge.
  expect(required[skill('Small Autocannon Specialization')]).toBe(1);
  expect(required[skill('Small Projectile Turret')]).toBe(5);
  // Only another skill needs this one.
  expect(required[skill('Gunnery')]).toBe(2);
  expect(required[skill('Light Drone Operation')]).toBe(5);
  expect(facts(FIT).required[skill('Light Drone Operation')]).toBeUndefined();
  // With exactly these the engine misses none.
  const fit = importFit(`${FIT}\n\n\nHobgoblin II x3`, all5, required).fit;
  expect(statsFrom(fit, calculateFit(fit, { validate: true })).missingSkills).toEqual([]);
  // What only lies in the cargo hold is not flown.
  expect(facts('[Rifter, a]\n\n\n\n\n\n\n\nLarge Shield Extender II x1').required).toEqual(facts('[Rifter, a]').required);
});

test('the layer with the most hit points is the tank, and modules without values are marked', () => {
  expect(facts('[Drake, a]\n\nLarge Shield Extender II')).toMatchObject({ tank: 'shield', mutated: false });
  expect(facts('[Abaddon, a]\n1600mm Steel Plates II')).toMatchObject({ tank: 'armor' });
  const bulkheads = facts('[Brutix, a]\nDamage Control II\nReinforced Bulkheads II\nReinforced Bulkheads II');
  expect(bulkheads.tank).toBe('hull');
  expect(bulkheads.parts).toContainEqual({ type: sde.type(16229)!.id, quantity: 1 });
  const booster = (flag: string) => JSON.stringify({ name: 'x', description: '', ship_type_id: 24698, items: [{ type_id: 47793, flag, quantity: 1 }] });
  expect(facts(booster('MedSlot0')).mutated).toBe(true);
  expect(facts(booster('Cargo')).mutated).toBe(false);
});
