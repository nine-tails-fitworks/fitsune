import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { deleteAccount } from '../../src/lib/server/account.ts';
import { dropKey, keyFor, keyState, saveKey, takeKey } from '../../src/lib/server/advisor/key.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import { getConfig } from '../../src/lib/server/config.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { startFakeAi, type FakeAi } from '../../tools/fake-ai/server.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { contents, testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { startApp, type App, type Client } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const KEY = 'sk-ant-api03-mara-0123456789abcdefghijklmnop-WXYZ';
const OPERATOR = 'sk-ant-api03-operator-0123456789abcdefghij';
const MODELS = 'GET /v1/models';
const K1 = Buffer.alloc(32, 7);

let [eve, ai, database, data, sql, app] = [] as unknown as [FakeEve, FakeAi, TestDatabase, GameData, Sql, App];
beforeAll(async () => {
  [eve, ai, database, data] = await Promise.all([startFakeEve(), startFakeAi(), testDatabase(), gameData()]);
  sql = database.sql;
  const env = {
    DATABASE_URL: database.url, EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${K1.toString('base64')}`, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, DATA_DIR: data.dir, AI_URL: ai.url, ANTHROPIC_API_KEY: OPERATOR, AI_MONTHLY_USD: '20',
  };
  for (const [name, value] of Object.entries({ ...env, ORIGIN: 'http://127.0.0.1:1' })) vi.stubEnv(name, value);
  app = await startApp(env);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.stop();
  await database?.drop();
  await Promise.all([eve?.stop(), ai?.stop(), data?.remove()]);
});
beforeEach(async () => {
  await sql`delete from account`;
  ai.requests.length = 0;
  ai.answers.clear();
  ai.rejected.clear();
});

const post = (browser: Client, action: string, fields: Record<string, string> = {}) =>
  browser.fetch(`/konto/ki?/${action}`, { method: 'POST', body: new URLSearchParams(fields) });
const accountOf = async (characterId: number) => (await sql`select account_id from character where id = ${characterId}`)[0]!.account_id as string;
const account = async () => (await sql`insert into account default values returning id`)[0]!.id as string;
const routes = () => ai.requests.map(({ route }) => route);

test('a player types a key, sees its last 4 characters and nothing more of it', async () => {
  const browser = await app.loginAs(MARA);
  const form = await (await browser.fetch('/konto/ki')).text();
  const field = /<input[^>]*name="key"[^>]*>/.exec(form)![0];
  expect(field).toContain('type="password"');
  expect(field).toContain('autocomplete="off"');
  // Not the real AI: every page about it says so.
  expect(form).toContain('KI-Attrappe');
  const response = await post(browser, 'saveKey', { provider: 'anthropic', key: `  ${KEY}\n` });
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('Dein Schlüssel ist gespeichert');
  // Saving asks for the list of models, which is free, and for nothing else.
  expect(routes()).toEqual([MODELS]);
  expect(ai.requests[0]!.headers['x-api-key']).toBe(KEY);
  const page = await (await browser.fetch('/konto/ki')).text();
  expect(page).toContain('WXYZ');
  expect(page).not.toContain('sk-ant-api03-mara');
  expect(await takeKey(sql, await accountOf(MARA))).toBe(KEY);
  expect(await keyState(sql, await accountOf(MARA))).toEqual({ last4: 'WXYZ', provider: 'anthropic' });
});

test('the key is in no log, page, error, export and not readable in the database', async () => {
  const browser = await app.loginAs(MARA);
  let seen = '';
  const keep = async (response: Response) => void (seen += `${JSON.stringify([...response.headers])}${await response.text()}`);
  await keep(await post(browser, 'saveKey', { provider: 'anthropic', key: KEY }));
  // Every way in which it can fail. The fake repeats the key in its answers.
  for (const answer of [{ status: 401 }, { status: 403 }, { status: 429 }, { status: 500 }, { status: 302, headers: { location: 'http://127.0.0.1:1/' } }, { body: KEY }]) {
    ai.answers.set(MODELS, answer);
    const response = await post(browser, 'saveKey', { provider: 'anthropic', key: KEY });
    expect(response.status, JSON.stringify(answer)).toBe(400);
    await keep(response);
  }
  for (const path of ['/konto', '/konto/ki', '/konto/export', '/konto/ki/__data.json', '/']) await keep(await browser.fetch(path));
  expect(JSON.parse(await (await browser.fetch('/konto/export')).text()).aiKey).toEqual({ storedAt: expect.any(String), provider: 'anthropic', shareNano: null });
  const dump = JSON.stringify(await contents(sql));
  const [row] = await sql`select ciphertext, key_id, last4 from ai_key`;
  expect(row).toMatchObject({ key_id: 'k1', last4: 'WXYZ' });
  const hidden = [KEY, KEY.slice(7, 30), Buffer.from(KEY).toString('hex'), Buffer.from(KEY).toString('base64').slice(0, 40)];
  for (const secret of hidden) {
    expect(seen).not.toContain(secret);
    expect(dump).not.toContain(secret);
    expect(app.stdout() + app.stderr()).not.toContain(secret);
  }
  expect(seen).not.toContain((row!.ciphertext as Buffer).toString('hex'));
  expect(ai.requests.every(({ headers }) => headers['x-api-key'] === KEY)).toBe(true);
});

test('a rejected key says so, is not stored, and the one of the operator is never used instead', async () => {
  const browser = await app.loginAs(MARA);
  ai.rejected.add(KEY);
  const response = await post(browser, 'saveKey', { provider: 'anthropic', key: KEY });
  expect(response.status).toBe(400);
  expect(await response.text()).toContain('Anthropic lehnt diesen Schlüssel ab');
  expect(await sql`select from ai_key`).toHaveLength(0);
  expect(ai.requests.map(({ headers }) => headers['x-api-key'])).toEqual([KEY]);
  // One that was there stays.
  const other = KEY.replace('WXYZ', '1234');
  expect((await post(browser, 'saveKey', { provider: 'anthropic', key: other })).status).toBe(200);
  expect((await post(browser, 'saveKey', { provider: 'anthropic', key: KEY })).status).toBe(400);
  expect(await keyState(sql, await accountOf(MARA))).toEqual({ last4: '1234', provider: 'anthropic' });
});

test('while Anthropic does not answer nothing is stored, and the page says it is not the key', async () => {
  const browser = await app.loginAs(MARA);
  for (const status of [429, 500, 529]) {
    ai.answers.set(MODELS, { status });
    const text = await (await post(browser, 'saveKey', { provider: 'anthropic', key: KEY })).text();
    expect(text).toContain('Anthropic antwortet gerade nicht');
    expect(text).not.toContain('lehnt diesen Schlüssel ab');
  }
  expect(await sql`select from ai_key`).toHaveLength(0);
});

test('what cannot be a key is sent nowhere', async () => {
  const browser = await app.loginAs(MARA);
  for (const key of ['', 'my password', 'ghp_0123456789abcdefghijklmnop', 'eur_mgmt_0123456789.abcdefghij', 'sk-ant-short', 'sk-ant-admin01-0123456789abcdefghijklmnop', `sk-ant-${'x'.repeat(300)}`, `${KEY}\r\nX-Evil: 1`, `${KEY}ä`]) {
    const response = await post(browser, 'saveKey', { provider: 'anthropic', key });
    expect(response.status, key).toBe(400);
    const text = await response.text();
    expect(text).toContain('Das ist kein Schlüssel, den Fitsune kennt');
    if (key) expect(text).not.toContain(key);
  }
  expect(ai.requests).toHaveLength(0);
});

test('an account tries at most 10 keys in an hour, so that nobody tests stolen ones here', async () => {
  const [browser, other] = [await app.loginAs(MARA), await app.loginAs(ALPHA)];
  await sql`select 1`;
  ai.rejected.add(KEY);
  let status = 0;
  for (let n = 0; n < 11; n++) ({ status } = await post(browser, 'saveKey', { provider: 'anthropic', key: KEY }));
  expect(status).toBe(429);
  expect(ai.requests.length).toBeLessThanOrEqual(10);
  ai.rejected.clear();
  expect((await post(other, 'saveKey', { provider: 'anthropic', key: KEY })).status).toBe(200);
});

test('a key opens for its own account only', async () => {
  const [mine, theirs] = [await account(), await account()];
  await saveKey(sql, mine, KEY);
  expect(await takeKey(sql, theirs)).toBeNull();
  expect(await keyState(sql, theirs)).toBeNull();
  await dropKey(sql, theirs);
  expect(await takeKey(sql, mine)).toBe(KEY);
  // Somebody who can write into the database moves the row.
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await sql`update ai_key set account_id = ${theirs}`;
    expect(await takeKey(sql, theirs)).toBeNull();
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls[0]![0])).toContain('own key unreadable');
  } finally {
    log.mockRestore();
  }
});

test('a question of an own key gets that key or none, never the one of the operator', async () => {
  const [mine, without] = [await account(), await account()];
  await saveKey(sql, mine, KEY);
  expect(await keyFor(sql, mine)).toEqual({ key: KEY, provider: 'anthropic' });
  expect(await keyFor(sql, null)).toEqual({ key: OPERATOR, provider: 'anthropic' });
  // Deleted between the start of the question and its first round.
  expect(await keyFor(sql, without)).toBeNull();
  getConfig().ai.key = null;
  expect(await keyFor(sql, null)).toBeNull();
  getConfig().ai.key = OPERATOR;
});

test('a new key takes the place of the old one', async () => {
  const mine = await account();
  await saveKey(sql, mine, KEY);
  await saveKey(sql, mine, KEY.replace('WXYZ', '9876'));
  expect(await takeKey(sql, mine)).toBe(KEY.replace('WXYZ', '9876'));
  expect(await sql`select last4 from ai_key`).toEqual([{ last4: '9876' }]);
});

test('the key is gone after a click, with the account, and after 90 days without a visit', async () => {
  const browser = await app.loginAs(MARA);
  await post(browser, 'saveKey', { provider: 'anthropic', key: KEY });
  const asks = await (await post(browser, 'dropKey')).text();
  expect(await sql`select from ai_key`).toHaveLength(1);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const response = await post(browser, 'dropKey', { sure: /name="sure" value="(\d+)"/.exec(asks)![1]! });
  expect(await response.text()).toContain('Dein Schlüssel ist gelöscht');
  expect(await sql`select from ai_key`).toHaveLength(0);

  await post(browser, 'saveKey', { provider: 'anthropic', key: KEY });
  await deleteAccount(sql, await accountOf(MARA));
  expect(await sql`select from ai_key`).toHaveLength(0);

  const [away, back] = [await account(), await account()];
  for (const id of [away, back]) await saveKey(sql, id, KEY);
  await sql`update account set last_visit_at = now() - interval '91 days' where id = ${away}`;
  await sql`update account set last_visit_at = now() - interval '89 days' where id = ${back}`;
  expect(await cleanUp(sql, new Date(), { skipAccounts: true })).toMatchObject({ ownKeys: 0 });
  expect(await cleanUp(sql)).toMatchObject({ ownKeys: 1, failed: 0 });
  expect(await takeKey(sql, away)).toBeNull();
  expect(await takeKey(sql, back)).toBe(KEY);
});

test('tokens:rotate moves the keys to the active key, and one it cannot open is reported', async () => {
  const k2 = { id: 'k2', key: randomBytes(32) };
  const rotate = async () => {
    const child = spawn(process.execPath, ['tools/rotate-token-key.ts'], { env: { ...process.env, TOKEN_KEYS: `k2:${k2.key.toString('base64')},k1:${K1.toString('base64')}` } });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk));
    const [code] = (await once(child, 'close')) as [number];
    return { code, output };
  };
  const [mine, broken] = [await account(), await account()];
  await saveKey(sql, mine, KEY);
  const { code, output } = await rotate();
  expect({ code, output }).toEqual({ code: 0, output: expect.stringMatching(/1.*0/) });
  expect(output).not.toContain(KEY);
  expect(await sql`select key_id, last4 from ai_key`).toEqual([{ key_id: 'k2', last4: 'WXYZ' }]);
  const before = getConfig().tokenKeys;
  try {
    // The old key can go.
    getConfig().tokenKeys = [k2];
    expect(await takeKey(sql, mine)).toBe(KEY);
  } finally {
    getConfig().tokenKeys = before;
  }
  await saveKey(sql, broken, KEY);
  await sql`update ai_key set ciphertext = '\\x00' where account_id = ${broken}`;
  expect(await rotate()).toEqual({ code: 1, output: expect.stringMatching(/0.*1/) });
});
