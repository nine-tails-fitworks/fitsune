import { expect, test } from 'vitest';
import { answerSchema, checkAnswer, jsonSchema, NOT_PROVEN as OPENINGS, type Answer, type Checked } from '../src/lib/advisor/answer.ts';
import { questionSchema } from '../src/lib/advisor/question.ts';
import { foreignDigits, otherWay } from '../src/lib/advisor/digits.ts';
import { within } from './limit.ts';

const NOT_PROVEN = OPENINGS.de;

const known = (names: string[] = [], question = '') => ({ names, question });

test.each([
  ['ca. 500 DPS', ['500']],
  ['1.200', ['1.200']],
  ['½', ['½']],
  ['٥٠٠ und ５００ und 𝟓 und ⑤ und ²', ['٥٠٠', '５００', '𝟓', '⑤', '²']],
  ['5\u200b00', ['500']],
  ['五百 DPS und 〇', ['五百', '〇']],
  ['Das T1-Modul, das T2-Modul und T3', []],
  ['T4, T5 und XT1', ['T4', 'T5', 'XT1']],
  ['ohne Zahl, mit AutoCannon II', []],
])('digits without a source: %s', (text, foreign) => {
  expect(foreignDigits(text, known())).toEqual(foreign);
});

test('the numbers of a text as the other language writes them', () => {
  expect(otherWay('1.200,5 EHP, 850 DPS, 1,234 und T5 in E-FIC0?')).toBe('1,200.5 EHP, 850 DPS, 1.234 und T5 in E-FIC0?');
});

test('digits in names from the tools, and only there', () => {
  const names = known(['200mm AutoCannon II', 'E-FIC0', 'EMP S', 'T5', '5MN Microwarpdrive II', '125mm Gatling AutoCannon II']);
  expect(foreignDigits('Mit 200mm AutoCannon II und 5mn Microwarpdrive II in E-FIC0 auf T5.', names)).toEqual([]);
  expect(foreignDigits('Die 200mm AutoCannon IIs machen 200 DPS', names)).toEqual(['200']);
  expect(foreignDigits('200mm-Kanonen, 1200mm AutoCannon II, E-FIC05, T50', names)).toEqual(['200mm', '1200mm', 'FIC05', 'T50']);
  expect(foreignDigits('200mm AutoCannon II', known())).toEqual(['200mm']);
  expect(foreignDigits('E-FIC0', known())).toEqual(['FIC0']);
});

test('whatever the player wrote, but nothing made of it', () => {
  const asked = known([], 'Schaffe ich T5 mit 500 DPS, 1.200 EHP und 5 Schiffen? 40k ISK, E-FIC0');
  expect(foreignDigits('T5 mit 500 DPS, 1.200 EHP, 5 Schiffe, 40k und E-FIC0. Ein T5-Fit.', asked)).toEqual([]);
  for (const made of ['1500', '500.000', '5,5', '500k', '5.500', '12', '55', 'T55', 'T500']) expect(foreignDigits(`Es sind ${made}.`, asked), made).toHaveLength(1);
  expect(foreignDigits('500-600', asked)).toEqual(['600']);
});

test('a tier with an ending is the same tier, and no other number comes through with it', () => {
  const forms = ['T5', 'T5s', "T5's", 'T5’s', 'T5er'];
  for (const asked of forms) for (const said of forms) expect(foreignDigits(`Fly ${said} with it, ${said}.`, known([], `Can I run ${asked} here?`)), `${asked}: ${said}`).toEqual([]);
  expect(foreignDigits('T2s and T3er', known())).toEqual([]);
  for (const other of ['T4s', 'T4er', 'T55', 'T5s5', 'T5x', 'T5st', '5s', '5', 'XT5s']) expect(foreignDigits(`It is ${other}.`, known([], 'T5s?')), other).toEqual([other]);
  for (const other of ['500s', '500er', 'T500s']) expect(foreignDigits(`It is ${other}.`, known([], '500 and T500')), other).toEqual([other]);
});

test('the time for a hostile text stays short', () => {
  const start = performance.now();
  foreignDigits(`${'a'.repeat(1200)}1`.repeat(3), known(['200mm AutoCannon II'], '1'.repeat(1000)));
  expect(performance.now() - start).toBeLessThan(within(200));
  // As many names as 40 fits and long lists of parts can bring, for the longest answer.
  const names = Array.from({ length: 5000 }, (_, n) => `${n}mm Railgun II`);
  const long = Date.now();
  for (let field = 0; field < 31; field++) foreignDigits('Nimm die 7mm Railgun II. '.repeat(40), known(names));
  expect(Date.now() - long).toBeLessThan(within(500));
});

const answer = (more: Partial<Answer> = {}): Answer => ({ text: 'Nimm die Rifter.', pro: [], contra: [], unproven: [], proposals: [], ...more });
const fit = (more: Partial<Checked> = {}): Checked => ({ esf: 'esf', name: 'Rifter', violations: [], missingSkills: [], ...more });
const context = (names: string[] = [], question = '', abyss = false) => ({ names, question, abyss });
const proposal = (ref: string, more = {}) => ({ ref, role: 'Tackle', reason: 'Sie ist schnell.', ...more });

test('a proposal becomes a card with what the engine has checked', () => {
  const missingSkills = [{ typeId: 3300, required: 5, level: 3 }];
  const { cards, problems, answer: kept } = checkAnswer(answer({ proposals: [proposal('F1'), proposal('F2')] }), new Map([['F1', fit()], ['F2', fit({ esf: 'other', missingSkills })]]), context());
  expect(problems).toEqual([]);
  expect(kept.proposals).toHaveLength(2);
  expect(cards).toEqual([
    { ref: 'F1', esf: 'esf', name: 'Rifter', role: 'Tackle', reason: 'Sie ist schnell.', missingSkills: [] },
    { ref: 'F2', esf: 'other', name: 'Rifter', role: 'Tackle', reason: 'Sie ist schnell.', missingSkills },
  ]);
});

test('unknown references, broken rules and the same fit twice go', () => {
  const refs = new Map([['F1', fit()], ['F2', fit({ violations: ['CPU reicht nicht'] })]]);
  const { cards, answer: kept } = checkAnswer(answer({ proposals: [proposal('F9'), proposal('F2'), proposal('F1'), proposal('F1'), proposal('__proto__')] }), refs, context());
  expect(cards.map(({ ref }) => ref)).toEqual(['F1']);
  expect(kept.proposals.map(({ ref }) => ref)).toEqual(['F1']);
});

test('digits are found in every field of the text, also of a proposal', () => {
  for (const more of [{ text: '777' }, { pro: ['777'] }, { contra: ['x', '777'] }, { unproven: ['777'] }, { proposals: [proposal('F1', { role: '777' })] }, { proposals: [proposal('F1', { reason: '777' })] }]) {
    expect(checkAnswer(answer(more), new Map([['F1', fit()]]), context()).problems, JSON.stringify(more)).toEqual([expect.stringContaining('777')]);
  }
  // What is thrown away needs no correction, and a card keeps no such text.
  expect(checkAnswer(answer({ proposals: [proposal('F9', { reason: '777' })] }), new Map(), context()).problems).toEqual([]);
  expect(checkAnswer(answer({ proposals: [proposal('F1', { reason: 'Mit 777 DPS.' })] }), new Map([['F1', fit()]]), context()).cards).toMatchObject([{ role: 'Tackle', reason: '' }]);
});

test('nothing about the Abyss is a promise, and what is not known is always named', () => {
  const promise = checkAnswer(answer({ text: 'Ja, das schaffst du.' }), new Map(), context([], '', true));
  expect(promise.problems).toHaveLength(1);
  expect(promise.answer.text).toBe(NOT_PROVEN);
  expect(promise.answer.unproven.length).toBeGreaterThan(0);
  // A card must not promise what the text may not.
  const onCard = checkAnswer(answer({ text: 'Ja!', proposals: [proposal('F1', { reason: 'Damit schaffst du es garantiert.' })] }), new Map([['F1', fit()]]), context([], '', true));
  expect(onCard.cards).toMatchObject([{ ref: 'F1', role: '', reason: '' }]);
  expect(JSON.stringify(onCard.answer)).not.toContain('garantiert');
  const honest = checkAnswer(answer({ text: `${NOT_PROVEN} Dafür spricht der Tank.`, unproven: Array(6).fill('Die Räume.') }), new Map(), context([], '', true));
  expect(honest.problems).toEqual([]);
  expect(honest.answer.text).toContain('Dafür spricht');
  expect(honest.answer.unproven).toHaveLength(6);
  expect(checkAnswer(answer(), new Map(), context()).answer.unproven).toEqual([]);
});

test('the limits of an answer', () => {
  expect(answerSchema.safeParse(answer({ text: 'x'.repeat(1200), pro: Array(6).fill('x'.repeat(300)) })).success).toBe(true);
  for (const more of [{ text: 'x'.repeat(1201) }, { text: '' }, { pro: Array(7).fill('x') }, { contra: ['x'.repeat(301)] }, { proposals: Array(7).fill(proposal('F1')) }, { more: 1 }]) {
    expect(answerSchema.safeParse(answer(more as Partial<Answer>)).success, JSON.stringify(more).slice(0, 60)).toBe(false);
  }
});

test('the schema for the AI has the same fields and only words it takes', () => {
  const schema = jsonSchema(answerSchema) as { properties: object; required: string[]; additionalProperties: unknown };
  expect(Object.keys(schema.properties)).toEqual(['text', 'pro', 'contra', 'unproven', 'proposals']);
  expect(schema.required).toEqual(Object.keys(schema.properties));
  expect(schema.additionalProperties).toBe(false);
  expect(JSON.stringify(schema)).not.toMatch(/\$schema|m(ax|in)(Length|Items|imum)|exclusive|pattern/);
});

test('a question has 1 to 1000 characters and no NUL', () => {
  expect(questionSchema.parse('  Welches Fit? ')).toBe('Welches Fit?');
  expect(questionSchema.safeParse('🚀'.repeat(1000)).success).toBe(true);
  for (const bad of ['', '   ', 'x'.repeat(1001), 'a\0b', 5, null]) expect(questionSchema.safeParse(bad).success).toBe(false);
});
