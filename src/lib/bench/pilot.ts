import type { SkillLevels } from '../sim/skills.ts';
import { TEXTS } from './texts.ts';

/** A jump clone. `name` is text of strangers: what the player has called it, or its place. */
export type Clone = { id: number; name: string; implants: number[] };
/** The answer of /pilot/[id]. */
export type Pilot = { name: string; skills: SkillLevels; implants: number[]; clones: Clone[]; fetchedAt: string; stale: boolean };
/** What the form sends. `pilot` is all5, none or the id of a character, `implants` is empty for automatic, clone:<id> for a jump clone. */
export type PilotChoice = { pilot: string; implants: string };
export type Implants = 'pilot' | 'fit' | 'none';

/** Without a pilot of your own there are no implants to take from one. */
export function usedImplants(choice: string, hasPilot: boolean): Implants {
  if (choice === 'none' || choice === 'fit') return choice;
  return hasPilot ? 'pilot' : 'fit';
}

export const isClone = (choice: string) => choice.startsWith('clone:');
export const cloneOf = (choice: string, clones: Clone[]) => clones.find(({ id }) => choice === `clone:${id}`);

/** Null without a pilot of your own. */
export type Source = { name: string; clones: Clone[]; fetchedAt: Date | string; stale: boolean } | null;
/** Whose skills and implants the values use. `time` writes when they are from. */
export function sourceText(choice: PilotChoice, pilot: Source, time: (at: Date | string) => string): string {
  const texts = TEXTS.pilot;
  const skills = pilot
    ? texts.from(pilot.name, time(pilot.fetchedAt), pilot.stale)
    : choice.pilot === 'none' ? texts.noSkills : texts.all5;
  const clone = pilot && cloneOf(choice.implants, pilot.clones);
  const implants = clone ? texts.fromClone(clone.name) : texts.used[usedImplants(choice.implants, pilot !== null)];
  return texts.source(skills, `${implants}${pilot && isClone(choice.implants) && !clone ? `, ${texts.cloneGone}` : ''}`);
}
