// The adviser in English: the answer, its steps and its notices come in the language of the page that has asked.
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { NOT_PROVEN } from '../../src/lib/advisor/answer.ts';
import { speaking } from '../../src/lib/server/language.ts';
import { isAboutAbyss, type Progress } from '../../src/lib/server/advisor/loop.ts';
import { serverSde } from '../../src/lib/server/fits/ships.ts';
import { AI_KEYS } from '../../tools/fake-ai/server.ts';
import { CARACAL, find, MARA, propose, RIFTER, say, startWorld, use, type World } from './advisor-world.ts';
import type { Client } from './harness.ts';

let world: World;
beforeAll(async () => void (world = await startWorld()));
afterAll(() => world?.stop());
beforeEach(() => world.reset());

let next = 94000000;
function somebody(): number {
  const id = ++next;
  world.eve.characters.push({ ...world.eve.characters.find((one) => one.id === MARA)!, id, name: `Pilot ${id}`, owner: `owner-${id}` });
  return id;
}
const post = (browser: Client, path: string, fields: Record<string, string>, language = 'en') =>
  browser.fetch(path, { method: 'POST', body: new URLSearchParams(fields), headers: { accept: 'text/html', 'accept-language': language } });
const read = async (response: Response) => (await response.text()).replace(/<!--.*?-->/gs, '').replace(/<script.*?<\/script>/gs, '').replace(/<[^>]+>/g, ' ').replaceAll('&nbsp;', ' ').replace(/\s+/g, ' ');
const html = async (browser: Client, path: string, language = 'en') => read(await browser.fetch(path, { headers: { 'accept-language': language } }));
const idIn = (response: Response) => /^\/berater\/([0-9a-f-]{36})$/.exec(response.headers.get('location') ?? '')![1]!;
async function ended(browser: Client, id: string) {
  for (let i = 0; i < 300; i++) {
    const { state } = (await (await browser.fetch(`/berater/${id}/stand`)).json()) as { state: string };
    if (state !== 'running') return;
    await sleep(100);
  }
  throw new Error('The question does not end');
}
const first = (n = 0) => world.asked()[n]!.messages[0]!.content[0].text as string;

test('two ask at once, and each gets the steps and the answer in the own language', async () => {
  await world.library([{ text: CARACAL }]);
  const [english, german] = [await world.player(somebody()), await world.player(somebody())];
  // Whoever has agreed in German has agreed for both.
  expect(await html(english.browser, '/berater')).toContain('Your question');
  const turns = (body: string) => ({ ...(body.includes('tool_result') ? say({ text: body.includes('Answer in English.') ? 'Take this one.' : 'Nimm das hier.' }) : use(find())), delayMs: 1200 });
  world.ai.answers.set('POST /v1/messages', turns);
  const both = await Promise.all([[english, 'en'], [german, 'de']].map(async ([player, language]) => {
    const { browser } = player as typeof english;
    const id = idIn(await post(browser, '/berater?/ask', { text: 'Rifter?', pilot: 'all5' }, language as string));
    await sleep(1800);
    const { progress } = (await (await browser.fetch(`/berater/${id}/stand`)).json()) as { progress: Progress };
    await ended(browser, id);
    return { id, steps: progress.steps.map(({ text }) => text) };
  }));
  expect(both[0]!.steps.slice(0, 3)).toEqual(['Prepares your question', 'Thinks about your question', 'Searches flown fits']);
  expect(both[1]!.steps.slice(0, 3)).toEqual(['Bereitet deine Frage vor', 'Denkt über deine Frage nach', 'Sucht geflogene Fits']);
  const rows = await world.sql`select locale, result -> 'answer' ->> 'text' as text from ai_question order by locale`;
  expect(rows.map((row) => ({ ...row }))).toEqual([{ locale: 'de', text: 'Nimm das hier.' }, { locale: 'en', text: 'Take this one.' }]);
  // An English page around a German answer says what is German.
  const page = await (await german.browser.fetch(`/berater/${both[1]!.id}`, { headers: { 'accept-language': 'en' } })).text();
  expect(page).toMatch(/<p class="text[^"]*" lang="de">Nimm das hier\./);
  expect(await html(english.browser, `/berater/${both[0]!.id}`)).toContain('Not proven');
  expect((JSON.parse(await (await english.browser.fetch('/konto/export')).text()) as { questions: object[] }).questions).toMatchObject([{ locale: 'en' }]);
}, 60_000);

test('a follow-up is answered in the language it was asked in, and the rules are the same for both', async () => {
  const player = await world.player();
  const { id: talk } = await world.ask(player, [say()], { text: 'Was geht mit 1.200,5 EHP?' });
  const second = await speaking('en', () => world.ask(player, [say({ text: 'With 1,200.5 EHP this goes, too.' })], { text: 'And now?', talk }));
  expect(second.result).toMatchObject({ note: null, answer: { text: 'With 1,200.5 EHP this goes, too.' } });
  const third = await world.ask(player, [say()], { text: 'Und jetzt?', talk });
  expect(third.state).toBe('done');
  for (const n of [0, 1, 2]) expect(world.asked()[n]!.messages[0]!.content.at(-1).text).not.toContain('Answer in');
  expect([0, 1, 2].map((n) => /^Answer in \w+\./.exec(first(n))?.[0])).toEqual(['Answer in German.', 'Answer in English.', 'Answer in German.']);
  const [german, english] = world.asked();
  for (const field of ['system', 'tools', 'output_config']) expect(english![field]).toEqual(german![field]);
  expect((await world.sql`select locale from ai_question order by created_at`).map(({ locale }) => locale)).toEqual(['de', 'en', 'de']);
});

test('a number of an earlier question in the other language counts only as this language writes it', async () => {
  const player = await world.player();
  const { id: talk } = await world.ask(player, [say()], { text: 'Schafft das 1.234 DPS mit 850 EHP?' });
  const ask = (text: string, question = 'And now?') => speaking('en', () => world.ask(player, [say({ text }), say({ text })], { text: question, talk }));
  // In English that is a thousandth of it.
  expect((await ask('It reaches 1.234 DPS.')).result).toMatchObject({ note: 'text_dropped', answer: null });
  expect((await ask('It reaches 1,234 DPS with 850 EHP.')).result).toMatchObject({ note: null, answer: { text: 'It reaches 1,234 DPS with 850 EHP.' } });
  expect((await ask('With 1.234 it goes.', 'And with 1.234?')).result.note).toBeNull();
});

test('a tier may be said with another ending than in the question', async () => {
  const player = await world.player();
  const text = `${NOT_PROVEN.en} What speaks for T5 is the tank.`;
  const { result } = await speaking('en', () => world.ask(player, [say({ text })], { text: 'Can I run T5s with this ship?' }));
  expect(result).toMatchObject({ note: null, answer: { text } });
});

test('the Abyss is not promised in English either', async () => {
  const player = await world.player();
  const ask = (text: string, more = {}) => speaking('en', () => world.ask(player, [say({ text }), say({ text })], { text: 'Can I fly a normal T5 with this ship?', ...more }));
  const good = await ask(`${NOT_PROVEN.en} What speaks for it is the tank.`);
  expect(good.result).toMatchObject({ note: null, answer: { text: `${NOT_PROVEN.en} What speaks for it is the tank.` } });
  // The German opening does not count here.
  const { result } = await ask(`${NOT_PROVEN.de} Yes.`);
  expect(result.answer).toMatchObject({ text: NOT_PROVEN.en, unproven: [expect.stringContaining('Fitsune does not know')] });
  // The talk stays about it, whatever the next question says and in whatever language.
  const after = await world.ask(player, [say({ text: 'Ja!' }), say({ text: 'Ja!' })], { text: 'Und mit Drohnen?', talk: good.id });
  expect(after.result.answer!.text).toBe(NOT_PROVEN.de);
  const eve = (await serverSde())!;
  for (const text of ['Can I do a tier five?', 'A gila for T4s', 'T six with a gila?', 'How deep into the abyss?']) expect(isAboutAbyss(text, eve, 'en'), text).toBe(true);
  for (const text of ['T4', 'tier 4', 'Abyss', 'What should I fly in T4?']) expect(isAboutAbyss(text, eve, 'en'), text).toBe(true);
  for (const text of ['What should I fly in level 4?', 'Level 4, which battleship is best?']) expect(isAboutAbyss(text, eve, 'en'), text).toBe(false);
  expect(isAboutAbyss('Was fliege ich in Level 4?', eve, 'de')).toBe(true);
  for (const language of ['de', 'en'] as const) {
    for (const text of ['Kann ich damit in Stufe 5?', 'Schafft meine Gila Stufe 5?', 'Can my Gila run tiers 4 and 5?']) expect(isAboutAbyss(text, eve, language), `${language} ${text}`).toBe(true);
    for (const text of ['Schafft meine Gila Missionen Stufe 4?', 'Schaffe ich Drones Stufe 5?', 'Caldari Cruiser in Stufe 5?']) expect(isAboutAbyss(text, eve, language), `${language} ${text}`).toBe(false);
  }
  for (const text of ["I can't 4 cruisers?", 'A fit for level 4 missions', 'Tier 3 battlecruiser', 'Is Gunnery V enough?', 'A T2 cruiser for five pilots']) expect(isAboutAbyss(text, eve, 'en'), text).toBe(false);
});

test('proposals and everything that was stored read well on the English page', async () => {
  await world.library([{ text: RIFTER }]);
  const player = await world.player(somebody());
  const { id } = await speaking('en', () => world.ask(player, [use(find()), say({ text: 'A fast one.', proposals: propose('F1') })]));
  const page = await html(player.browser, `/berater/${id}`);
  for (const text of ['Answer of the adviser', 'A fast one.', 'Continue with it', 'The cards are calculated today with all skills at V']) expect(page).toContain(text);
  await post(player.browser, `/berater/${id}?/save`, { ref: 'F1' });
  const notes = await world.sql`select note from fit where account_id = ${player.accountId}`;
  expect(notes).toHaveLength(1);
  for (const { note } of notes) expect(note).toMatch(/^Proposal of the AI adviser\./);
});

test('the limits of the page about AI shares hold for numbers written in English', async () => {
  const { browser, accountId } = await world.player(somebody());
  const limit = async () => (await world.sql`select share_nano from ai_key where account_id = ${accountId}`)[0]!.share_nano as string;
  expect(await read(await post(browser, '/konto/ki?/saveKey', { provider: 'anthropic', key: AI_KEYS.anthropic }))).toContain('Your key is saved.');
  const set = async (usd: string, language?: string) => read(await post(browser, '/konto/ki?/limit', { by: 'own', usd }, language));
  expect(await set('12.50')).toContain('The amount is saved.');
  const english = await limit();
  await set('12,50', 'de');
  expect(await limit()).toBe(english);
  expect(await set('0.01')).toContain('Enter at least');
  expect(await set('nothing')).toContain('US dollars. A single question can cost this much');
  const grant = async (perMonth: string) => read(await post(browser, '/konto/ki?/grant', { by: 'own', kind: 'character', id: '90000004', name: 'Dora Testpilot', perMonth }));
  expect(await grant('1,001')).toContain('Enter 1 to 1,000 questions per month');
  expect(await grant('1,000')).toContain('Dora Testpilot may now ask at your expense, 1,000 questions per person per month.');
  expect((await world.sql`select per_month from ai_share where name = 'Dora Testpilot'`)[0]!.per_month).toBe(1000);
  const page = await html(browser, '/konto/ki');
  expect(page).toContain('Used this month: 0.00 US dollars of 12.50 US dollars.');
});

test('no other language is stored', async () => {
  const player = await world.player();
  await world.ask(player, [say()]);
  await expect(world.sql`update ai_question set locale = 'fr'`).rejects.toThrow('locale');
});
