import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Sql } from '../../src/lib/server/db.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { startApp, type App, type Client } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const TOKEN = 'POST /v2/oauth/token';
const LOGIN_BUTTON = '<form method="post" action="/auth/login">';

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let app: App;
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  app = await startApp({ DATABASE_URL: database.url, EVE_SSO_URL: eve.url });
});
afterAll(async () => {
  await app?.stop();
  await database?.drop();
  await eve?.stop();
});
beforeEach(async () => {
  await sql`delete from account`;
  await sql`delete from login_attempt`;
  await sql`delete from security_event`;
  eve.characters.find((c) => c.id === MARA)!.owner = 'owner-mara';
  eve.signWith({});
});

async function counts() {
  const [row] = await sql`select (select count(*) from account)::int as accounts, (select count(*) from character)::int as characters,
    (select count(*) from session)::int as sessions, (select count(*) from login_attempt)::int as attempts`;
  return row;
}
const NOTHING = { accounts: 0, characters: 0, sessions: 0, attempts: 0 };
const accountOf = async (characterId: number) =>
  (await sql`select account_id from character where id = ${characterId}`)[0]?.account_id as string | undefined;
const mainOf = async (accountId: string) =>
  (await sql`select main_character_id from account where id = ${accountId}`)[0]?.main_character_id as number | null | undefined;

/** Adds the character to the account of Mara, as the crew page will. */
async function addAlt(characterId: number, loginAllowed: boolean): Promise<string> {
  const accountId = (await accountOf(MARA))!;
  await sql`insert into character (id, account_id, name, owner_hash, login_allowed)
    values (${characterId}, ${accountId}, 'Alpha Testpilot', 'owner-alpha', ${loginAllowed})`;
  return accountId;
}
async function storeToken(characterId: number): Promise<void> {
  await sql`update character_token set ciphertext = ${Buffer.from('cipher')} where character_id = ${characterId}`;
}
/** A refused callback shows a page with a new login button, sets no session and repeats nothing secret. */
async function expectRefused(browser: Client, callback: string, status: number, message: string): Promise<void> {
  const before = browser.cookies.get('__Host-session');
  const response = await browser.fetch(callback);
  const body = await response.text();
  expect({ status: response.status, message: body }).toEqual({ status, message: expect.stringContaining(message) });
  expect(body).toContain(LOGIN_BUTTON);
  expect(browser.cookies.get('__Host-session')).toBe(before);
  for (const name of ['code', 'state']) {
    const secret = new URL(callback).searchParams.get(name);
    if (secret) expect(body + app.stderr()).not.toContain(secret);
  }
}
const REUSED = 'abgelaufen oder wurde schon benutzt';

test('first login creates an account with this main', async () => {
  const browser = app.client();
  const response = await browser.fetch(await browser.callbackFor(MARA));
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('/');
  expect(await counts()).toEqual({ accounts: 1, characters: 1, sessions: 1, attempts: 0 });
  expect(await mainOf((await accountOf(MARA))!)).toBe(MARA);
  expect(await sql`select name, owner_hash, login_allowed from character`).toEqual([
    { name: 'Mara Testpilot', owner_hash: 'owner-mara', login_allowed: false },
  ]);
  expect(await sql`select account_id, kind from security_event`).toEqual([{ account_id: await accountOf(MARA), kind: 'login' }]);
  expect(browser.cookies.has('__Host-login')).toBe(false);
  expect(await (await browser.fetch('/')).text()).toContain('Mara Testpilot');
});

test('the main logs in to the same account again', async () => {
  await app.loginAs(MARA);
  const accountId = await accountOf(MARA);
  await app.loginAs(MARA);
  expect(await accountOf(MARA)).toBe(accountId);
  expect(await counts()).toEqual({ accounts: 1, characters: 1, sessions: 2, attempts: 0 });
});

test('the state works once', async () => {
  const browser = app.client();
  const callback = await browser.callbackFor(MARA);
  const cookie = browser.cookies.get('__Host-login')!;
  expect((await browser.fetch(callback)).status).toBe(303);
  await expectRefused(browser, callback, 400, REUSED);
  // Also with the old cookie, and without asking EVE.
  const again = app.client();
  again.cookies.set('__Host-login', cookie);
  const requests = eve.requests.length;
  await expectRefused(again, callback, 400, REUSED);
  expect(eve.requests).toHaveLength(requests);
  expect(await counts()).toMatchObject({ sessions: 1 });
});

test('the state belongs to one browser', async () => {
  const [victim, attacker] = [app.client(), app.client()];
  const callback = await attacker.callbackFor(MARA);
  await expectRefused(victim, callback, 400, REUSED);
  await victim.callbackFor(MARA);
  await expectRefused(victim, callback, 400, REUSED);
  expect(await counts()).toMatchObject({ accounts: 0, sessions: 0 });
});

test('a login in a second tab still works after the first one was refused', async () => {
  const browser = app.client();
  const first = await browser.callbackFor(MARA);
  const second = await browser.callbackFor(MARA);
  await expectRefused(browser, first, 400, REUSED);
  expect(browser.cookies.has('__Host-login')).toBe(true);
  expect((await browser.fetch(second)).status).toBe(303);
});

test('an attempt older than 10 minutes is refused', async () => {
  const browser = app.client();
  const age = (interval: string) => sql`update login_attempt set expires_at = expires_at - ${interval}::interval`;
  const late = await browser.callbackFor(MARA);
  await age('10 minutes');
  await expectRefused(browser, late, 400, REUSED);
  expect(await counts()).toEqual(NOTHING);
  expect(browser.cookies.has('__Host-login')).toBe(false);
  const inTime = await browser.callbackFor(MARA);
  await age('9 minutes');
  expect((await browser.fetch(inTime)).status).toBe(303);
});

test('cancelled login shows a message and creates nothing', async () => {
  const browser = app.client();
  const callback = new URL(await browser.callbackFor(MARA));
  callback.searchParams.delete('code');
  callback.searchParams.set('error', 'access_denied');
  callback.searchParams.set('error_description', '<script>alert(1)</script>');
  await expectRefused(browser, callback.href, 400, 'abgebrochen');
  expect(await counts()).toEqual(NOTHING);
  expect(browser.cookies.has('__Host-login')).toBe(false);
});

test('a callback with missing, wrong or oversized values is refused', async () => {
  const browser = app.client();
  const good = await browser.callbackFor(MARA);
  const change = (name: string, value: string | null) => {
    const url = new URL(good);
    if (value === null) url.searchParams.delete(name);
    else url.searchParams.set(name, value);
    return url.href;
  };
  const requests = eve.requests.length;
  for (const callback of [change('state', null), change('code', null), change('code', ''), change('state', 'x'), change('code', 'x'.repeat(3000))]) {
    expect((await browser.fetch(callback)).status).toBe(400);
  }
  expect(eve.requests).toHaveLength(requests);
  // None of them used up the attempt.
  expect((await browser.fetch(good)).status).toBe(303);
});

test.each(['link', 'scopes'])('an attempt to %s is never a login', async (purpose) => {
  const browser = app.client();
  const callback = await browser.callbackFor(MARA);
  await sql`update login_attempt set purpose = ${purpose}`;
  const requests = eve.requests.length;
  await expectRefused(browser, callback, 400, REUSED);
  expect(eve.requests).toHaveLength(requests);
  expect(await counts()).toEqual(NOTHING);
  expect(browser.cookies.has('__Host-login')).toBe(false);
});

test('an SSO outage creates nothing', async () => {
  const browser = app.client();
  const callback = await browser.callbackFor(MARA);
  const repair = eve.fail(TOKEN, 500);
  try {
    await expectRefused(browser, callback, 503, 'nicht erreichbar');
  } finally {
    repair();
  }
  expect(await counts()).toEqual(NOTHING);
  expect(browser.cookies.has('__Host-login')).toBe(false);

  const offline = await startApp({ DATABASE_URL: database.url, EVE_SSO_URL: 'http://127.0.0.1:1' });
  try {
    const response = await offline.client().fetch('/auth/login', { method: 'POST' });
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('nicht erreichbar');
    expect(response.headers.getSetCookie()).toEqual([]);
  } finally {
    await offline.stop();
  }
  expect(await counts()).toEqual(NOTHING);
});

test('a token without owner is refused', async () => {
  const browser = app.client();
  const callback = await browser.callbackFor(MARA);
  eve.signWith({ owner: undefined });
  await expectRefused(browser, callback, 400, 'nicht bestätigt');
  expect(await counts()).toEqual(NOTHING);
});

test('login over an existing session gives a new id and ends the old one', async () => {
  const browser = await app.loginAs(MARA);
  const old = browser.cookies.get('__Host-session')!;
  expect((await browser.fetch(await browser.callbackFor(ALPHA))).status).toBe(303);
  expect(browser.cookies.get('__Host-session')).not.toBe(old);
  expect(await sql`select character_id from session`).toEqual([{ character_id: ALPHA }]);
  const thief = app.client();
  thief.cookies.set('__Host-session', old);
  expect(await (await thief.fetch('/')).text()).toContain(LOGIN_BUTTON);
});

test('a failed login keeps the open session', async () => {
  const browser = await app.loginAs(MARA);
  await addAlt(ALPHA, false);
  await expectRefused(browser, await browser.callbackFor(ALPHA), 403, 'Dieser Charakter darf sich nicht anmelden.');
  expect(await (await browser.fetch('/')).text()).toContain('Mara Testpilot');
});

test('an alt without login right cannot log in, and the answer does not name the main', async () => {
  await app.loginAs(MARA);
  const accountId = await addAlt(ALPHA, false);
  const browser = app.client();
  const response = await browser.fetch(await browser.callbackFor(ALPHA));
  expect(response.status).toBe(403);
  const body = await response.text();
  expect(body).toContain('Dieser Charakter darf sich nicht anmelden.');
  expect(body).not.toMatch(/Mara|90000001/);
  expect(await sql`select character_id from session`).toEqual([{ character_id: MARA }]);

  // Nor when the main is gone. Then nobody gets in any more, so the data can be deleted from outside.
  await sql`delete from character where id = ${MARA}`;
  const turned = await browser.fetch(await browser.callbackFor(ALPHA));
  expect([turned.status, turned.headers.get('location')]).toEqual([303, '/auth/abgelehnt']);
  expect(await mainOf(accountId)).toBeNull();
  expect(browser.cookies.has('__Host-session')).toBe(false);
  const page = await (await browser.fetch('/auth/abgelehnt')).text();
  expect(page).toContain('Der Main dieses Kontos ist nicht mehr da');
  expect(page).toContain('Meine Daten löschen');
  const remove = () => browser.fetch('/auth/abgelehnt?/delete', { method: 'POST', body: new URLSearchParams({ name: 'Alpha Testpilot' }) });
  // Not as long as another character may open the account.
  await sql`insert into character (id, account_id, name, owner_hash, login_allowed) values (90000003, ${accountId}, 'Neuling', 'owner-neuling', true)`;
  expect((await remove()).status).toBe(409);
  expect((await browser.fetch(await browser.callbackFor(ALPHA))).status).toBe(403);
  await sql`delete from character where id = 90000003`;
  await browser.fetch(await browser.callbackFor(ALPHA));
  expect((await remove()).status).toBe(200);
  expect(await sql`select from account`).toHaveLength(0);
});

test('an alt with login right logs in and becomes main only when the main is gone', async () => {
  await app.loginAs(MARA);
  const accountId = await addAlt(ALPHA, true);
  await app.loginAs(ALPHA);
  expect(await mainOf(accountId)).toBe(MARA);
  await sql`delete from character where id = ${MARA}`;
  await app.loginAs(ALPHA);
  expect(await mainOf(accountId)).toBe(ALPHA);
  expect(await counts()).toMatchObject({ accounts: 1, sessions: 2 });
});

test('a sold character opens a new account and leaves the old one without it', async () => {
  const seller = await app.loginAs(MARA);
  const accountId = await addAlt(ALPHA, true);
  const other = await app.loginAs(ALPHA);
  await storeToken(MARA);
  await sql`insert into character_data (character_id, kind, data, expires_at) values (${MARA}, 'skills', '{}', now())`;
  eve.characters.find((c) => c.id === MARA)!.owner = 'owner-buyer';

  await app.loginAs(MARA);

  const bought = (await accountOf(MARA))!;
  expect(bought).not.toBe(accountId);
  expect(await mainOf(bought)).toBe(MARA);
  expect(await mainOf(accountId)).toBeNull();
  expect(await sql`select owner_hash from character where id = ${MARA}`).toEqual([{ owner_hash: 'owner-buyer' }]);
  // The one of the buyer.
  expect(await sql`select key_id from character_token where character_id = ${MARA}`).toEqual([{ key_id: 'k1' }]);
  expect(await sql`select ciphertext from character_token where ciphertext = ${Buffer.from('cipher')}`).toHaveLength(0);
  expect(await sql`select 1 from character_data`).toHaveLength(0);
  expect(await sql`select kind from security_event where account_id = ${accountId} and kind = 'owner_changed'`).toHaveLength(1);
  // The seller is out, the session of the other character stays.
  expect(await (await seller.fetch('/')).text()).toContain(LOGIN_BUTTON);
  expect(await (await other.fetch('/')).text()).toContain('Alpha Testpilot');
});

test('a sold alt without login right opens a new account too', async () => {
  await app.loginAs(MARA);
  const accountId = await addAlt(ALPHA, false);
  await sql`update character set owner_hash = 'someone before' where id = ${ALPHA}`;
  await app.loginAs(ALPHA);
  expect(await accountOf(ALPHA)).not.toBe(accountId);
  expect(await mainOf(accountId)).toBe(MARA);
});

test.each([
  ['two first logins at once create one account', false],
  ['two logins at once after a sale create one account', true],
])('%s', async (_, sold) => {
  if (sold) {
    await app.loginAs(MARA);
    eve.characters.find((c) => c.id === MARA)!.owner = 'owner-buyer';
  }
  const browsers = Array.from({ length: 8 }, () => app.client());
  const callbacks = await Promise.all(browsers.map((browser) => browser.callbackFor(MARA)));
  // New accounts have to wait until as many logins are under way as may be, so that they really overlap.
  const { fetching } = await sql.begin(async (tx) => {
    await tx`lock table account in share row exclusive mode`;
    const fetching = Promise.all(browsers.map((browser, i) => browser.fetch(callbacks[i]!)));
    await vi.waitFor(async () => {
      const waiting = await sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
      expect(waiting).toHaveLength(6);
    }, 10_000);
    return { fetching };
  });
  const statuses = (await fetching).map((answer) => answer.status);
  expect(statuses).toEqual(Array(8).fill(303));
  expect(await counts()).toEqual({ accounts: sold ? 2 : 1, characters: 1, sessions: 8, attempts: 0 });
});

test('a login starts only with a POST', async () => {
  const browser = app.client();
  expect((await browser.fetch('/auth/login')).status).toBe(405);
  const response = await browser.fetch('/auth/login', { method: 'POST' });
  const target = new URL(response.headers.get('location')!);
  expect(target.origin).toBe(eve.url);
});

test('the database holds neither state nor browser token of an attempt', async () => {
  const browser = app.client();
  const state = new URL(await browser.callbackFor(MARA)).searchParams.get('state')!;
  const [row] = await sql`select login_attempt::text as everything, account_id from login_attempt`;
  for (const secret of [state, browser.cookies.get('__Host-login')!]) {
    expect(row!.everything).not.toContain(secret);
    expect(row!.everything).not.toContain(Buffer.from(secret).toString('hex'));
  }
  expect(row).toMatchObject({ account_id: null });
});

test('the 21st login start from one address within 10 minutes gets 429 with Retry-After', async () => {
  const start = (address: string) => app.client(address).fetch('/auth/login', { method: 'POST' });
  for (let i = 0; i < 20; i++) expect((await start('192.0.2.7')).status).toBe(303);
  const refused = await start('192.0.2.7');
  expect(refused.status).toBe(429);
  expect(refused.headers.get('retry-after')).toBe('600');
  expect(refused.headers.getSetCookie()).toEqual([]);
  expect((await start('192.0.2.8')).status).toBe(303);
});

test('one household with many IPv6 networks gets 200 login starts within 10 minutes', async () => {
  const start = async (network: number) => (await app.client(`2001:db8:77:${network.toString(16)}::1`).fetch('/auth/login', { method: 'POST' })).status;
  for (let i = 0; i < 200; i++) expect(await start(i)).toBe(303);
  expect(await start(200)).toBe(429);
  expect((await app.client('2001:db8:78::1').fetch('/auth/login', { method: 'POST' })).status).toBe(303);
});

test('the 101st callback from one address within 10 minutes gets 429 with Retry-After', async () => {
  const browser = app.client('192.0.2.9');
  const callback = await browser.callbackFor(MARA);
  for (let i = 0; i < 100; i++) expect((await browser.fetch('/auth/callback')).status).toBe(400);
  const refused = await browser.fetch(callback);
  expect(refused.status).toBe(429);
  expect(refused.headers.get('retry-after')).toBe('600');
  // The attempt is not used up.
  expect(await counts()).toMatchObject({ sessions: 0, attempts: 1 });
  expect(browser.cookies.has('__Host-login')).toBe(true);
});

test('the 301st login of one account within an hour gets 429, from whatever address, and leaves no trace', async () => {
  for (let i = 0; i < 300; i += 10) await Promise.all(Array.from({ length: 10 }, () => app.loginAs(MARA)));
  const before = [await counts(), await sql`select id from security_event`];
  const browser = app.client();
  await expectRefused(browser, await browser.callbackFor(MARA), 429, 'sehr oft angemeldet');
  expect([await counts(), await sql`select id from security_event`]).toEqual(before);
  await app.loginAs(ALPHA);
});
