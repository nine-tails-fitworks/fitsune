import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { CONSENT, CONSENT_VERSION, KEEPS } from '../../src/lib/advisor/consent.ts';
import { exportAccount } from '../../src/lib/server/account.ts';
import { finish, reserve } from '../../src/lib/server/advisor/budget.ts';
import { consentsOf, giveConsent } from '../../src/lib/server/advisor/consent.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { OWNER, shareOperator } from './ai-payers.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { startApp, type App, type Client } from './harness.ts';

const MARA = 90000001;
let [eve, database, data, sql, app] = [] as unknown as [FakeEve, TestDatabase, GameData, Sql, App];
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  const env = {
    DATABASE_URL: database.url, EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, DATA_DIR: data.dir, AI_URL: 'http://127.0.0.1:1', ANTHROPIC_API_KEY: 'sk-ant-operator', AI_MONTHLY_USD: '20', OWNER_CHARACTER_ID: String(OWNER),
  };
  for (const [name, value] of Object.entries({ ...env, ORIGIN: 'http://127.0.0.1:1' })) vi.stubEnv(name, value);
  app = await startApp(env);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.stop();
  await database?.drop();
  await Promise.all([eve?.stop(), data?.remove()]);
});
beforeEach(async () => {
  await sql`delete from account`;
  await sql`delete from ai_used`;
  await shareOperator(sql, MARA);
});

const post = (browser: Client, action: string, fields: Record<string, string> = {}) =>
  browser.fetch(`/konto?/${action}`, { method: 'POST', body: new URLSearchParams(fields) });
const page = async (browser: Client) => (await browser.fetch('/konto')).text();
const accountOf = async (characterId: number) => (await sql`select account_id from character where id = ${characterId}`)[0]!.account_id as string;
const agree = { version: String(CONSENT_VERSION), provider: 'anthropic', adult: 'yes' };
const ask = (accountId: string) => reserve(sql, { accountId, characterId: MARA, text: 'SecretQuestion', pilotId: null, fitId: null });

test('the page says what goes to the AI, what never does, and that an AI answers', async () => {
  const html = await page(await app.loginAs(MARA));
  for (const points of [CONSENT.goes, CONSENT.never, CONSENT.there, KEEPS.anthropic]) {
    expect(points.length).toBeGreaterThan(1);
    for (const point of points) expect(html).toContain(point);
  }
  expect(html).toContain('eine KI antwortet');
  expect(html).toContain('Ich bin mindestens 18');
  // Section 9 of the spec, in its words.
  const list = [...CONSENT.goes, ...CONSENT.never, ...CONSENT.there, ...KEEPS.anthropic].join(' ');
  for (const word of ['Frage', 'Teile und Werte', 'Skills', 'Preise', 'System oder', 'Name', 'Corporation', 'Skill-Liste', 'Besitzliste', 'Strukturen', 'IP-Adresse', 'die Implantate, mit denen gerechnet wird', 'Jump Clones', 'den Fit von der Werkbank', '90 Tage', '30 Tagen', '2 Jahre', 'Training']) expect(list, word).toContain(word);
});

test('the text cannot change without a new version', () => {
  // Somebody who changes the lists raises CONSENT_VERSION, so that every player is asked again, and then writes the new hash here.
  expect([CONSENT_VERSION, createHash('sha256').update(JSON.stringify([CONSENT, KEEPS])).digest('hex').slice(0, 16)]).toEqual([4, 'cd8cf914bb54386a']);
});

test('only a click with the box for the age opens the adviser', async () => {
  const browser = await app.loginAs(MARA);
  const account = await accountOf(MARA);
  for (const fields of [{ ...agree, adult: '' }, { version: agree.version, provider: 'anthropic' }, { provider: 'anthropic', adult: 'yes' }, { version: agree.version, adult: 'yes' }, { ...agree, provider: 'copilot' }]) {
    const response = await post(browser, 'consent', fields as Record<string, string>);
    expect(response.status).toBe(400);
    expect(await consentsOf(sql, account)).toEqual([]);
  }
  const response = await post(browser, 'consent', agree);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('Du hast dem KI-Berater zugestimmt');
  expect(await consentsOf(sql, account)).toEqual(['anthropic']);
});

test('a page with an old text agrees to nothing, and a new version asks again', async () => {
  const browser = await app.loginAs(MARA);
  const account = await accountOf(MARA);
  expect((await post(browser, 'consent', { ...agree, version: String(CONSENT_VERSION - 1) })).status).toBe(400);
  expect(await consentsOf(sql, account)).toEqual([]);
  await giveConsent(sql, account, 'anthropic');
  await sql`update ai_consent set version = version - 1`;
  expect(await consentsOf(sql, account)).toEqual([]);
  expect(await ask(account)).toEqual({ refused: 'CONSENT', until: null });
  expect(await page(browser)).toContain('Ich bin mindestens 18');
  await post(browser, 'consent', agree);
  expect(await consentsOf(sql, account)).toEqual(['anthropic']);
});

test('withdrawing stops new questions', async () => {
  const browser = await app.loginAs(MARA);
  const account = await accountOf(MARA);
  await post(browser, 'consent', agree);
  const { id } = (await ask(account)) as { id: string };
  await finish(sql, id, { state: 'done', counts: true, result: null });
  const response = await post(browser, 'withdraw');
  expect(await response.text()).toContain('Deine Zustimmung ist zurückgenommen');
  expect(await ask(account)).toEqual({ refused: 'CONSENT', until: null });
  expect(await sql`select from ai_consent`).toHaveLength(0);
});

test('the consent of one account is none of another', async () => {
  const browser = await app.loginAs(MARA);
  const other = (await sql`insert into account default values returning id`)[0]!.id as string;
  await post(browser, 'consent', agree);
  expect(await consentsOf(sql, other)).toEqual([]);
  await giveConsent(sql, other, 'anthropic');
  await post(browser, 'withdraw');
  expect(await consentsOf(sql, other)).toEqual(['anthropic']);
});

test('the export has the consent and every question of the account, more than one page of them', async () => {
  const browser = await app.loginAs(MARA);
  const account = await accountOf(MARA);
  expect(JSON.parse(await (await browser.fetch('/konto/export')).text())).toMatchObject({ aiConsent: [], aiKey: null, questions: [] });
  await giveConsent(sql, account, 'anthropic');
  const other = (await sql`insert into account default values returning id`)[0]!.id as string;
  await giveConsent(sql, other, 'anthropic');
  await sql`insert into ai_month (month) values ('2026-01-01') on conflict do nothing`;
  await sql`insert into ai_question (account_id, month, text, own, state, reserved, result, ended_at, created_at)
    select ${account}, '2026-01-01', 'Question ' || n, false, 'done', 1, '{"text":"Answer"}', now(), now() - n * interval '1 minute' from generate_series(1, 7) n`;
  await sql`insert into ai_question (account_id, month, text, own, state, reserved, ended_at) values (${other}, '2026-01-01', 'SecretQuestion', false, 'done', 1, now())`;
  const text = await new Response(await exportAccount(sql, account)).text();
  const exported = JSON.parse(text);
  expect(exported.aiConsent).toEqual([{ provider: 'anthropic', version: CONSENT_VERSION, agreedAt: expect.any(String) }]);
  expect(exported.questions.map((question: { text: string }) => question.text)).toEqual([7, 6, 5, 4, 3, 2, 1].map((n) => `Question ${n}`));
  expect(exported.questions[0]).toMatchObject({ state: 'done', result: { text: 'Answer' } });
  expect(text).not.toContain('SecretQuestion');
});

test('the page says what is left, and how it goes on when the operator pays nothing', async () => {
  const browser = await app.loginAs(MARA);
  const account = await accountOf(MARA);
  await giveConsent(sql, account, 'anthropic');
  await finish(sql, ((await ask(account)) as { id: string }).id, { state: 'done', counts: true, result: null });
  expect(await page(browser)).toContain('noch 9 von 10 Fragen');
  expect(app.stdout() + app.stderr()).not.toContain('SecretQuestion');
});
