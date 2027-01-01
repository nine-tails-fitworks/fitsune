import type { Sde } from '@eveshipfit/sde-loader';

/** Skill level by skill type ID. */
export type SkillLevels = Record<number, number>;

const SKILL_CATEGORY = 16;
/** requiredSkill1 to 6, each with its level. */
export const REQUIRED_SKILLS = [[182, 277], [183, 278], [184, 279], [1285, 1286], [1289, 1287], [1290, 1288]] as const;

export function allSkills(sde: Sde, level: 0 | 1 | 2 | 3 | 4 | 5): SkillLevels {
  const skills: SkillLevels = {};
  for (const type of sde.typesInCategory(SKILL_CATEGORY)) if (type.published) skills[type.id] = level;
  return skills;
}

/** The levels to train, each on a line of its own and after what it requires: the form a skill plan of the game is pasted in. */
export function skillPlan(wanted: { typeId: number; required: number }[], have: SkillLevels, sde: Sde): string[] {
  const reached: SkillLevels = { ...have };
  const lines: string[] = [];
  const train = (typeId: number, level: number) => {
    const skill = sde.type(typeId);
    const from = reached[typeId] ?? 0;
    if (!skill || from >= level) return;
    // Set first, so that no data of the game can make this run forever.
    reached[typeId] = level;
    // Whoever has the skill once could train it.
    if (from === 0) for (const [id, needed] of REQUIRED_SKILLS) train(skill.attributes.get(id) ?? 0, skill.attributes.get(needed) ?? 0);
    for (let next = from + 1; next <= level; next++) lines.push(`${skill.name} ${next}`);
  };
  for (const { typeId, required } of wanted) train(typeId, required);
  return lines;
}
