import { expect, test } from 'vitest';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { calculateFit, importFit, withPilot } from '../src/lib/sim/engine.ts';
import { allSkills, REQUIRED_SKILLS, skillPlan, type SkillLevels } from '../src/lib/sim/skills.ts';
import { statsFrom } from '../src/lib/sim/stats.ts';
import { neededFor, trainingFor } from '../src/lib/sim/training.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const id = (name: string) => sde.typeByName(name)!.id;
const missing = (text: string, skills: SkillLevels) => {
  const fit = withPilot(importFit(text, all5).fit, all5, skills);
  return statsFrom(fit, calculateFit(fit, { validate: true })).missingSkills;
};

test.each([
  '[Rifter, x]\n125mm Gatling AutoCannon I, EMP S',
  '[Sacrilege, x]\nDamage Control II\n\n50MN Microwarpdrive II\n\nHeavy Assault Missile Launcher II, Inferno Rage Heavy Assault Missile\n\n\nWarrior II x5',
])('whoever trains a plan from nothing, line after line, may train each one and can fly the fit then', (text) => {
  const skills: SkillLevels = {};
  const plan = skillPlan(missing(text, {}), {}, sde);
  expect(plan.length).toBeGreaterThan(3);
  for (const line of plan) {
    const [, name, level] = /^(.+) ([1-5])$/.exec(line)!;
    const skill = sde.typeByName(name!)!;
    expect(skills[skill.id] ?? 0, line).toBe(Number(level) - 1);
    for (const [needs, at] of REQUIRED_SKILLS) {
      const needed = skill.attributes.get(needs);
      if (needed) expect(skills[needed] ?? 0, `${line} needs ${sde.type(needed)!.name}`).toBeGreaterThanOrEqual(skill.attributes.get(at)!);
    }
    skills[skill.id] = Number(level);
  }
  expect(missing(text, skills)).toEqual([]);
});

test('a plan starts where the pilot is, and is empty for who has it all', () => {
  const wanted = [{ typeId: id('Minmatar Frigate'), required: 3 }];
  expect(skillPlan(wanted, { [id('Minmatar Frigate')]: 1 }, sde)).toEqual(['Minmatar Frigate 2', 'Minmatar Frigate 3']);
  expect(skillPlan(wanted, {}, sde).slice(-3)).toEqual(['Minmatar Frigate 1', 'Minmatar Frigate 2', 'Minmatar Frigate 3']);
  expect(skillPlan(wanted, all5, sde)).toEqual([]);
});

const ZEALOT = (plate: string) => importFit(`[Zealot, x]\n${plate}\nHeat Sink II\n\n10MN Afterburner II\n\n${'Heavy Pulse Laser II\n'.repeat(5)}`, all5).fit;
const exceeded = (fit: ReturnType<typeof ZEALOT>, skills: SkillLevels) => {
  const flown = withPilot(fit, all5, skills);
  return statsFrom(flown, calculateFit(flown, { validate: true })).violations.length;
};

test('who can fly a fit but has too little powergrid is told the skills that make it enough, and none too many', () => {
  const [fit, have] = [ZEALOT('1600mm Rolled Tungsten Compact Plates'), allSkills(sde, 4)];
  const { flies, fits } = trainingFor(fit, have, sde);
  const trained = { ...have };
  for (const { typeId, required } of [...flies, ...(fits ?? [])]) trained[typeId] = required;
  expect(exceeded(fit, have)).toBeGreaterThan(0);
  expect(fits!.map(({ typeId, required }) => `${sde.type(typeId)!.name} ${required}`).sort()).toEqual(['Advanced Weapon Upgrades 5', 'Power Grid Management 5']);
  expect(exceeded(fit, trained)).toBe(0);
  for (const { typeId, required } of fits!) expect(exceeded(fit, { ...trained, [typeId]: required - 1 }), sde.type(typeId)!.name).toBeGreaterThan(0);
});

test('no limit exceeded and no skill that helps are told apart', () => {
  expect(trainingFor(ZEALOT(''), all5, sde)).toEqual({ flies: [], fits: null });
  expect(trainingFor(ZEALOT('1600mm Steel Plates II\n1600mm Steel Plates II\n1600mm Steel Plates II'), all5, sde)).toEqual({ flies: [], fits: [] });
  expect(neededFor(ZEALOT(''), sde).map(({ typeId }) => typeId)).toContain(id('Heavy Assault Cruisers'));
});
