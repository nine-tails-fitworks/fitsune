import { expect, test } from 'vitest';
import { canFly, coverage, forPilot } from '../src/lib/library/fly.ts';
import { partsOf, type Part } from '../src/lib/market/parts.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { exportEsf, importFit, calculateFit, withImplants, withPilot } from '../src/lib/sim/engine.ts';
import { allSkills, type SkillLevels } from '../src/lib/sim/skills.ts';
import { computeStats } from '../src/lib/sim/stats.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const id = (name: string) => sde.typeByName(name)!.id;
const esf = (text: string) => exportEsf(importFit(text, all5).fit);
const CPU = id('CPU Management');
const HAMS = id('Heavy Assault Missiles');

/** Needs nearly all of the CPU that a pilot with every skill at V has. */
const TIGHT = esf(`[Sacrilege, x]
Damage Control II
Ballistic Control System II
Ballistic Control System II
Ballistic Control System II
Ballistic Control System II

50MN Quad LiF Restrained Microwarpdrive
Large Shield Extender II
Warp Scrambler II
Warp Disruptor II

Heavy Assault Missile Launcher II, Inferno Rage Heavy Assault Missile
Heavy Assault Missile Launcher II, Inferno Rage Heavy Assault Missile
Heavy Assault Missile Launcher II, Inferno Rage Heavy Assault Missile
Heavy Assault Missile Launcher II, Inferno Rage Heavy Assault Missile`);
const fly = (skills: SkillLevels, implants: number[] = []) => forPilot(TIGHT, { skills }, implants, sde);

test('yes only without missing skills and without broken rules', () => {
  expect(fly(all5).fly).toEqual({ yes: true });
  expect(fly(all5).lacks).toEqual([]);

  const skill = fly({ ...all5, [HAMS]: 4 });
  expect(skill.fly).toMatchObject({ yes: false, skills: [{ typeId: HAMS, required: 5, level: 4 }], violations: [] });
  expect(skill.lacks).toEqual(['Heavy Assault Missiles V']);

  const cpu = fly({ ...all5, [CPU]: 4 });
  expect(cpu.fly).toMatchObject({ yes: false, skills: [], violations: [{ rule: { type: 'resource', resource: 'cpu' } }] });
  expect(cpu.lacks).toEqual([expect.stringMatching(/^CPU reicht nicht: \d+(,\d)?\stf gebraucht, \d+(,\d)?\stf da$/)]);

  const both = fly({ ...all5, [HAMS]: 4, [CPU]: 4 });
  expect(both.fly).toMatchObject({ yes: false, skills: [{ typeId: HAMS }], violations: [{}] });
  expect(both.lacks).toHaveLength(2);
});

test('a rule that a single module breaks names the module', () => {
  const twice = forPilot(esf('[Rifter, x]\nDamage Control II\nDamage Control II'), { skills: all5 }, [], sde);
  expect(twice.fly.yes).toBe(false);
  expect(twice.lacks[0]).toMatch(/^Damage Control II: zu viele/);
});

// The browser test compares the two pages.
test('it is calculated like in the workbench, for any skills and implants', () => {
  const implant = id("Zainou 'Deadeye' Missile Bombardment MB-705");
  const seen = new Set<number>();
  for (const skills of [all5, {}, { ...all5, [CPU]: 4 }, { [HAMS]: 5, [CPU]: 3 }]) {
    for (const implants of [[], [implant]]) {
      const stats = computeStats(withImplants(withPilot(importFit(TIGHT, all5).fit, all5, skills), implants, sde));
      const own = forPilot(TIGHT, { skills }, implants, sde);
      expect(own.stats).toEqual(stats);
      expect(own.fly).toEqual(canFly(stats));
      seen.add(Math.round(stats.dps.total * 10) + stats.missingSkills.length);
    }
  }
  expect(seen.size).toBeGreaterThan(3);
});

const parts = (...all: [type: number, quantity: number, more?: Partial<Part>][]): Part[] => all.map(([type, quantity, more]) => ({ type, quantity, ...more }));

test('a position is there when all pieces of it are', () => {
  expect(coverage(parts([1, 1], [2, 3], [3, 100]), new Map([[1, 1], [2, 2], [4, 9]]))).toEqual({ have: 1, of: 3, missing: [{ type: 2, quantity: 1 }, { type: 3, quantity: 100 }] });
  expect(coverage(parts([1, 1], [2, 3]), new Map([[1, 5], [2, 3]]))).toEqual({ have: 2, of: 2, missing: [] });
  expect(coverage([], new Map())).toEqual({ have: 0, of: 0, missing: [] });
});

test('charges in guns and in the hold are one position, implants are none, and a mutated part is never there', () => {
  const { fit } = importFit('[Rifter, x]\n\n\n200mm AutoCannon II, Hail S\n\n\nHail S x500', all5);
  const all = partsOf(fit, calculateFit(fit), sde);
  const hail = all.find(({ type }) => type === id('Hail S'))!;
  expect(hail.quantity).toBeGreaterThan(500);
  expect(coverage(all, new Map([[id('Hail S'), 500]])).missing).toContainEqual({ type: id('Hail S'), quantity: hail.quantity - 500 });
  expect(coverage(all, new Map()).of).toBe(3);

  expect(coverage(parts([1, 1], [2, 1, { worn: true }], [3, 1, { unbuyable: 'mutated' }]), new Map([[1, 1], [3, 7]]))).toEqual({ have: 1, of: 2, missing: [{ type: 3, quantity: 1, unbuyable: 'mutated' }] });
});
