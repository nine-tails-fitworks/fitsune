// What a pilot has to train so that a fit works: first what its parts require, then what makes CPU, powergrid and the like enough.
import type { Sde } from '@eveshipfit/sde-loader';
import { calculateFit, withPilot, type Fit } from './engine.ts';
import { allSkills, type SkillLevels } from './skills.ts';
import { statsFrom, type MissingSkill } from './stats.ts';

/** `fits` is null when nothing is exceeded, and [] when no skill is enough. */
export type Training = { flies: MissingSkill[]; fits: { typeId: number; required: number }[] | null };

/** Calculated together, to find out quickly that none of them matters. */
const TOGETHER = 30;
/** Points for the next level of a skill of rank 1. */
const pointsTo = (level: number) => 250 * (32 ** ((level - 1) / 2) - (level === 1 ? 0 : 32 ** ((level - 2) / 2)));
const RANK = 275;

/** What the parts of a fit require, for a pilot without any skill. */
export const neededFor = (fit: Fit, sde: Sde): MissingSkill[] => statsOf(fit, {}, allSkills(sde, 5)).missingSkills;

const statsOf = (fit: Fit, skills: SkillLevels, all5: SkillLevels) => {
  const flown = withPilot(fit, all5, skills);
  return statsFrom(flown, calculateFit(flown, { validate: true }));
};

/** `fit` with the implants that count. */
export function trainingFor(fit: Fit, have: SkillLevels, sde: Sde): Training {
  const all5 = allSkills(sde, 5);
  const flies = statsOf(fit, have, all5).missingSkills;
  let skills: SkillLevels = { ...have };
  for (const { typeId, required } of flies) skills[typeId] = required;
  /** How far the limits are exceeded, as parts of what the ship has. */
  const over = (levels: SkillLevels) => statsOf(fit, levels, all5).violations.reduce((sum, { rule }) => (rule.type === 'resource' ? sum + (rule.used - rule.available) / Math.max(rule.available, 1) : sum), 0);
  let left = over(skills);
  if (left <= 0) return { flies, fits: null };

  const trainable = Object.keys(all5).map(Number).filter((id) => (skills[id] ?? 0) < 5).sort((a, b) => sde.type(a)!.groupId - sde.type(b)!.groupId);
  const raised = (ids: number[]) => ({ ...skills, ...Object.fromEntries(ids.map((id) => [id, 5])) });
  const helps = (ids: number[]) => Math.abs(over(raised(ids)) - left) > 1e-9;
  const useful: number[] = [];
  for (let i = 0; i < trainable.length; i += TOGETHER) {
    const some = trainable.slice(i, i + TOGETHER);
    if (helps(some)) useful.push(...some.filter((id) => helps([id])));
  }
  if (over(raised(useful)) > 0) return { flies, fits: [] };

  const costOf = (id: number, level: number) => (sde.type(id)!.attributes.get(RANK) ?? 1) * pointsTo(level);
  const before = skills;
  // Always the level that brings most for its points.
  while (left > 0) {
    let best: { skills: SkillLevels; left: number; worth: number } | null = null;
    for (const id of useful) {
      const level = (skills[id] ?? 0) + 1;
      if (level > 5) continue;
      const next = { ...skills, [id]: level };
      const then = over(next);
      const worth = (left - then) / costOf(id, level);
      if (worth > (best?.worth ?? 0)) best = { skills: next, left: then, worth };
    }
    if (!best) return { flies, fits: [] };
    ({ skills, left } = best);
  }
  // The last one may make an earlier one needless. The dearest first.
  const extra = useful.filter((id) => skills[id] !== before[id]).sort((a, b) => costOf(b, skills[b]!) - costOf(a, skills[a]!));
  for (const id of extra) {
    while (skills[id]! > (before[id] ?? 0) && over({ ...skills, [id]: skills[id]! - 1 }) <= 0) skills = { ...skills, [id]: skills[id]! - 1 };
  }
  return { flies, fits: extra.filter((id) => skills[id]! > (before[id] ?? 0)).map((typeId) => ({ typeId, required: skills[typeId]! })) };
}
