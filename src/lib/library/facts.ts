import type { Sde } from '@eveshipfit/sde-loader';
import { lacksValues } from '../bench/sheet.ts';
import { partsOf, type Part } from '../market/parts.ts';
import type { Calculation, Fit } from '../sim/engine.ts';
import { REQUIRED_SKILLS, type SkillLevels } from '../sim/skills.ts';
import type { FitStats } from '../sim/stats.ts';
import { fingerprint, FITTED } from './fingerprint.ts';

/** What the library keeps of a fit beside its values. */
export type LibraryFacts = {
  fingerprint: string;
  /** Without what lies in the hold. */
  parts: Part[];
  /** The highest level each skill needs, for what is flown and for the skills themselves. */
  required: SkillLevels;
  /** The layer with the most EHP. */
  tank: 'shield' | 'armor' | 'hull';
  /** Has a fitted module or drone that the killmail gives without its rolled values, so an assumed one stands in for it. */
  mutated: boolean;
};

export function factsOf(fit: Fit, calc: Calculation, { shield, armor, hull }: FitStats, sde: Sde): LibraryFacts {
  const flown = fit.items.filter(({ slot }) => FITTED.has(slot.type) || /^(drone|fighter)_/.test(slot.type));
  const held = fit.items.map(({ slot }) => slot.type === 'cargo');
  const ship = <T>(items: T[]) => items.filter((_, i) => !held[i]);
  const layers = { shield, armor, hull };
  return {
    fingerprint: fingerprint(fit),
    parts: partsOf({ ...fit, items: ship(fit.items) }, { ...calc, items: ship(calc.items) }, sde),
    required: requiredSkills([fit.ship.type_id, ...flown.flatMap(({ type_id, charge }) => [type_id, ...(charge ? [charge.type_id] : [])])], sde),
    tank: (['shield', 'armor', 'hull'] as const).reduce((best, layer) => (layers[layer].ehp > layers[best].ehp ? layer : best)),
    mutated: flown.some((item) => lacksValues(item, sde)),
  };
}

function requiredSkills(types: number[], sde: Sde): SkillLevels {
  const levels: SkillLevels = {};
  const add = (typeId: number) => {
    const attributes = sde.type(typeId)?.attributes;
    for (const [skillAttr, levelAttr] of REQUIRED_SKILLS) {
      const [skill, level] = [attributes?.get(skillAttr), attributes?.get(levelAttr) ?? 0];
      if (!skill) continue;
      const known = levels[skill];
      levels[skill] = Math.max(known ?? 0, level);
      // What a skill needs does not depend on its level.
      if (known === undefined) add(skill);
    }
  };
  for (const type of new Set(types)) add(type);
  return levels;
}
