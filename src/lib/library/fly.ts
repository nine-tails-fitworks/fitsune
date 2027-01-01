// Whether a pilot can fly a fit of the library, and whether its parts are there.
import type { Sde } from '@eveshipfit/sde-loader';
import { ruleText } from '../bench/texts.ts';
import { wanted, type Part } from '../market/parts.ts';
import { UNNAMED } from '../market/type-names.ts';
import { calculateFit, importFit, withImplants, type Violation } from '../sim/engine.ts';
import { allSkills, type SkillLevels } from '../sim/skills.ts';
import { statsFrom, strongestRepair, type FitStats, type MissingSkill } from '../sim/stats.ts';

export type Fly = { yes: true } | { yes: false; skills: MissingSkill[]; violations: Violation[] };
/** `lacks` says in words why it cannot be flown, the skills first. */
export type OwnFit = { stats: FitStats; fly: Fly; lacks: string[] };

/** So many hits of a search are calculated for a pilot. */
export const CALCULATED = 500;
export const LEVELS = ['0', 'I', 'II', 'III', 'IV', 'V'];

export function canFly({ missingSkills: skills, violations }: Pick<FitStats, 'missingSkills' | 'violations'>): Fly {
  return skills.length === 0 && violations.length === 0 ? { yes: true } : { yes: false, skills, violations };
}

/** A fit of the library with these skills and implants. Throws when it cannot be read. */
export function forPilot(esf: string, { skills }: { skills: SkillLevels }, implants: number[], sde: Sde): OwnFit {
  const fit = withImplants(importFit(esf, allSkills(sde, 5), skills).fit, implants, sde);
  const stats = statsFrom(fit, calculateFit(fit, { validate: true }));
  const nameOf = (id: number) => sde.type(id)?.name ?? UNNAMED.type(id);
  const groupOf = (id: number) => sde.group(id)?.name ?? UNNAMED.group(id);
  return {
    stats,
    fly: canFly(stats),
    lacks: [...new Set([
      ...stats.missingSkills.map(({ typeId, required }) => `${nameOf(typeId)} ${LEVELS[required]}`),
      ...stats.violations.map(({ target, rule }) => `${target.type === 'ship' ? '' : `${nameOf(fit.items[target.index]!.type_id)}: `}${ruleText(rule, nameOf, groupOf)}`),
    ])],
  };
}

/** The values the library shows and searches for. */
export const coreOf = (stats: FitStats) => ({
  dps: stats.dps.total,
  ehp: stats.ehp,
  repair: stats.repair[strongestRepair(stats)].effective,
  speed: stats.speed,
  capStable: stats.capacitor.stable,
});

export type Coverage = { /** So many positions are there with all their pieces. */ have: number; of: number; missing: Omit<Part, 'worn'>[] };

/** `owned` is how many there are of each type. Of a mutated part nobody knows whether it is the same, and implants stay out. */
export function coverage(parts: Part[], owned: Map<number, number>): Coverage {
  const positions = wanted(parts, false);
  const missing = positions.flatMap(({ type, quantity, unbuyable }) => {
    const left = unbuyable === 'mutated' ? quantity : quantity - (owned.get(type) ?? 0);
    return left > 0 ? [{ type, quantity: left, ...(unbuyable && { unbuyable }) }] : [];
  });
  return { have: positions.length - missing.length, of: positions.length, missing };
}
