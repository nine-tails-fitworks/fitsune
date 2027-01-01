import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { createSession, endAllSessions, endSession, readSession, requireSession } from '../../src/lib/server/auth/sessions.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { startApp, type App } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let app: App;
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  // A session also depends on who the operator is.
  for (const [name, value] of Object.entries({
    ORIGIN: 'http://127.0.0.1:1', DATABASE_URL: database.url, EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 1).toString('base64')}`,
  })) vi.stubEnv(name, value);
  app = await startApp({ DATABASE_URL: database.url, EVE_SSO_URL: eve.url });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.stop();
  await database?.drop();
  await eve?.stop();
});
beforeEach(async () => {
  await sql`delete from account`;
});

async function account(characterId = MARA): Promise<string> {
  return sql.begin(async (tx) => {
    const [row] = await tx`insert into account (main_character_id) values (${characterId}) returning id`;
    await tx`insert into character (id, account_id, name, owner_hash) values (${characterId}, ${row!.id}, 'Pilot', 'o')`;
    return row!.id as string;
  });
}

test('the cookie is locked down', async () => {
  const browser = app.client();
  const start = await browser.fetch('/auth/login', { method: 'POST' });
  expect(start.headers.getSetCookie()).toHaveLength(1);
  const attributes = (cookie: string) => cookie.split('; ').slice(1).sort();
  expect(start.headers.getSetCookie()[0]).toMatch(/^__Host-login=[\w-]{43};/);
  expect(attributes(start.headers.getSetCookie()[0]!)).toEqual(['HttpOnly', 'Max-Age=600', 'Path=/', 'SameSite=Lax', 'Secure']);

  const end = await browser.fetch(await browser.callbackFor(MARA));
  const session = end.headers.getSetCookie().find((cookie) => cookie.startsWith('__Host-session='))!;
  expect(session).toMatch(/^__Host-session=[\w-]{43};/);
  expect(attributes(session)).toEqual(['HttpOnly', `Max-Age=${90 * 86_400}`, 'Path=/', 'SameSite=Lax', 'Secure']);
  // Browsers ignore the removal of a __Host- cookie that is not Secure.
  const removed = end.headers.getSetCookie().find((cookie) => cookie.startsWith('__Host-login='))!;
  expect(attributes(removed)).toEqual(['HttpOnly', 'Max-Age=0', 'Path=/', 'SameSite=Lax', 'Secure']);
});

test('the database holds only the hash', async () => {
  const browser = await app.loginAs(MARA);
  const token = browser.cookies.get('__Host-session')!;
  const [row] = await sql`select token_hash, session::text as everything from session`;
  expect(row!.token_hash).toEqual(createHash('sha256').update(token).digest());
  expect(row!.everything).not.toContain(token);
  expect(row!.everything).not.toContain(Buffer.from(token).toString('hex'));
});

test('a session ends after 14 idle days, and after 90 days even when used', async () => {
  const accountId = await account();
  const token = await createSession(sql, accountId, MARA, null);
  const age = (column: 'last_seen_at' | 'created_at', interval: string) =>
    sql`update session set ${sql(column)} = now() - ${interval}::interval`;

  await age('last_seen_at', '13 days 23 hours');
  expect(await readSession(sql, token)).toMatchObject({ accountId, characterId: MARA });
  await age('last_seen_at', '14 days 1 second');
  expect(await readSession(sql, token)).toBeNull();

  await age('last_seen_at', '0');
  await age('created_at', '89 days 23 hours');
  expect(await readSession(sql, token)).not.toBeNull();
  await age('created_at', '90 days 1 second');
  expect(await readSession(sql, token)).toBeNull();
});

test('a visit is written at most every 5 minutes', async () => {
  const token = await createSession(sql, await account(), MARA, null);
  const ages = async () => {
    const [row] = await sql`
      select extract(epoch from now() - last_seen_at)::float as seen, extract(epoch from now() - last_visit_at)::float as visit
      from session join account on account.id = session.account_id`;
    return row as unknown as { seen: number; visit: number };
  };
  await sql`update session set last_seen_at = now() - interval '4 minutes'`;
  await sql`update account set last_visit_at = now() - interval '80 days'`;
  await readSession(sql, token);
  expect((await ages()).seen).toBeGreaterThan(200);
  await sql`update session set last_seen_at = now() - interval '6 minutes'`;
  await readSession(sql, token);
  const { seen, visit } = await ages();
  expect(seen).toBeLessThan(60);
  // The account counts as inactive by this date and would be cleaned up.
  expect(visit).toBeLessThan(60);
});

test('an unknown or malformed token is no session', async () => {
  await createSession(sql, await account(), MARA, null);
  for (const token of ['', 'x', randomBytes(32).toString('base64url'), 'a'.repeat(100_000), "' or 1=1 --"]) {
    expect(await readSession(sql, token)).toBeNull();
  }
  const browser = app.client();
  browser.cookies.set('__Host-session', 'nonsense');
  const response = await browser.fetch('/');
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('Mit EVE anmelden');
});

test('a session can only be ended from its own account', async () => {
  const [own, other] = [await account(MARA), await account(ALPHA)];
  const token = await createSession(sql, own, MARA, null);
  const { id } = (await readSession(sql, token))!;
  await endSession(sql, other, id);
  await endAllSessions(sql, other);
  expect(await readSession(sql, token)).not.toBeNull();
  await endSession(sql, own, id);
  expect(await readSession(sql, token)).toBeNull();
});

test('all sessions of an account end together', async () => {
  const [own, other] = [await account(MARA), await account(ALPHA)];
  const tokens = [await createSession(sql, own, MARA, null), await createSession(sql, own, MARA, null)];
  const foreign = await createSession(sql, other, ALPHA, null);
  await endAllSessions(sql, own);
  for (const token of tokens) expect(await readSession(sql, token)).toBeNull();
  expect(await readSession(sql, foreign)).not.toBeNull();
});

test.each([
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Firefox, Windows'],
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0', 'Edge, Windows'],
  ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 'Chrome, Android'],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 'Safari, iOS'],
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'Safari, macOS'],
  ['curl/8.0', null],
  [null, null],
])('the device of %s is %s', async (userAgent, device) => {
  await createSession(sql, await account(), MARA, userAgent);
  expect(await sql`select device from session`).toEqual([{ device }]);
});

test('requireSession sends visitors to the start page', () => {
  const session = { id: 'i', accountId: 'a', characterId: MARA };
  expect(requireSession({ locals: { session } })).toBe(session);
  expect(() => requireSession({ locals: { session: null } })).toThrow(expect.objectContaining({ status: 303, location: '/' }));
});

test('logout ends the session on the server', async () => {
  const browser = await app.loginAs(MARA);
  const token = browser.cookies.get('__Host-session')!;
  expect(await (await browser.fetch('/')).text()).toContain('Mara Testpilot');

  const response = await browser.fetch('/auth/logout', { method: 'POST' });
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('/');
  expect(browser.cookies.has('__Host-session')).toBe(false);
  expect(await sql`select 1 from session`).toHaveLength(0);

  const thief = app.client();
  thief.cookies.set('__Host-session', token);
  expect(await (await thief.fetch('/')).text()).not.toContain('Mara Testpilot');
});

test('logout needs a POST', async () => {
  const browser = await app.loginAs(MARA);
  expect((await browser.fetch('/auth/logout')).status).toBe(405);
  expect(await sql`select 1 from session`).toHaveLength(1);
});

test('no page is cached: one without a session would come back after a login and drop the drafts of the account', async () => {
  const browser = app.client();
  const login = await browser.fetch(await browser.callbackFor(MARA));
  expect(login.headers.get('cache-control')).toBe('private, no-store');
  for (const path of ['/', '/nowhere', '/konto/__data.json']) {
    expect((await browser.fetch(path)).headers.get('cache-control')).toBe('private, no-store');
  }
  for (const path of ['/', '/werkbank']) expect((await app.client().fetch(path)).headers.get('cache-control')).toBe('private, no-store');
});
