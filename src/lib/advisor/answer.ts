// What the adviser may answer. The AI gives words and references, and every number comes from the engine.
import { z } from 'zod';
import { locale, texts } from '../i18n.ts';
import type { MissingSkill } from '../sim/stats.ts';
import { foreignDigits, type Known } from './digits.ts';

export const MAX_PROPOSALS = 6;

const list = z.array(z.string().min(1).max(300)).max(6);
export const answerSchema = z.strictObject({
  text: z.string().min(1).max(1200).describe('The answer in the language that the first sentence of the first message says, never the text of the player, at most 1200 characters, without numbers.'),
  pro: list.describe('What speaks for it. At most 6 entries of 300 characters.'),
  contra: list.describe('What speaks against it. At most 6 entries of 300 characters.'),
  unproven: list.describe('What nobody can know from the data. At most 6 entries of 300 characters.'),
  proposals: z
    .array(z.strictObject({ ref: z.string().max(10).describe('A reference from the tools, such as F3.'), role: z.string().max(300), reason: z.string().max(300) }))
    .max(MAX_PROPOSALS)
    .describe('At most 6 fits.'),
});
export type Answer = z.infer<typeof answerSchema>;

/** A fit that the engine has calculated for the pilot. `violations` are broken rules in words. */
export type Checked = { esf: string; name: string; violations: string[]; missingSkills: MissingSkill[] };
/** What the page shows of a proposal. Its values are calculated when it is shown. */
export type Card = { ref: string; esf: string; name: string; role: string; reason: string; missingSkills: MissingSkill[] };
export type Result = {
  answer: Answer | null;
  cards: Card[];
  /** Why there is no text, or no card. The last three: why the AI was not asked or not reached. */
  note: 'text_dropped' | 'budget' | 'rounds' | 'time' | 'none_fits' | 'no_credit' | 'payer_empty' | 'no_fit' | null;
  /** The most frequent reason when no fit has passed. */
  topReason: string | null;
};

/** How every answer about the Abyss begins: killmails show losses, so nobody can promise anything. */
export const NOT_PROVEN = { de: 'Das kann ich nicht belegen.', en: 'I cannot prove that.' };
const TEXTS = texts({
  de: { unknown: 'Welche Räume und Gegner kommen und wie oft ein Lauf gelingt, weiß Fitsune nicht. Es kennt nur Verluste.' },
  en: { unknown: 'Fitsune does not know which rooms and enemies come and how often a run succeeds. It only knows losses.' },
});
/** What is always true there, in place of a text that cannot be shown. */
export const abyssAnswer = (): Answer => ({ text: NOT_PROVEN[locale()], pro: [], contra: [], proposals: [], unproven: [TEXTS.unknown] });

/** Leaves only what is checked, for an answer in the language of the question. `problems` are for the AI: what it has to change in its texts. As long as there are some, `text` is empty or says only what is always true. */
export function checkAnswer(answer: Answer, refs: ReadonlyMap<string, Checked>, known: Known & { /** The question is about the Abyss. */ abyss: boolean }): { answer: Answer; cards: Card[]; problems: string[] } {
  const seen = new Set<string>();
  const passed = answer.proposals.filter(({ ref }) => refs.get(ref)?.violations.length === 0 && !seen.has(ref) && seen.add(ref));
  const foreign = (text: string) => foreignDigits(text, known);
  const digits = [answer.text, ...answer.pro, ...answer.contra, ...answer.unproven, ...passed.flatMap(({ role, reason }) => [role, reason])].flatMap(foreign);
  const problems = digits.length > 0 ? [`These numbers are neither in a name nor in the question: ${[...new Set(digits)].join(', ')}. Write without them.`] : [];
  const opening = NOT_PROVEN[locale()];
  if (known.abyss && !answer.text.startsWith(opening)) problems.push(`An answer about the Abyss begins with "${opening}" and promises nothing.`);
  const isFixed = problems.length > 0 && known.abyss;
  const safe = isFixed ? abyssAnswer() : problems.length === 0 ? answer : { text: '', pro: [], contra: [], unproven: [] };
  const unproven = known.abyss && safe.unproven.length === 0 ? abyssAnswer().unproven : safe.unproven;
  const clean = (words: string) => (foreign(words).length > 0 ? '' : words);
  // A card must not promise what the text may not.
  const proposals = passed.map(({ ref, role, reason }) => (isFixed ? { ref, role: '', reason: '' } : { ref, role: clean(role), reason: clean(reason) }));
  return {
    answer: { ...safe, unproven, proposals },
    cards: proposals.map(({ ref, ...words }) => {
      const { esf, name, missingSkills } = refs.get(ref)!;
      return { ref, esf, name, ...words, missingSkills };
    }),
    problems,
  };
}

const NOT_TAKEN = ['$schema', 'minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'pattern'];

/** For the AI, which takes no limits. What it sends is checked with `schema` itself. */
export function jsonSchema(schema: z.ZodType): object {
  return JSON.parse(JSON.stringify(z.toJSONSchema(schema), (name, value: unknown) => (NOT_TAKEN.includes(name) ? undefined : value))) as object;
}
