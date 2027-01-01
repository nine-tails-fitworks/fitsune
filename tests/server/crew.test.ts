import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { setLoginAllowed, setMain } from '../../src/lib/server/auth/characters.ts';
import { getSso } from '../../src/lib/server/auth/sso.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { revokeTaken, storeToken, takeToken } from '../../src/lib/server/tokens.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const NEULING = 90000003;
const EMIL = 90000005;
const REVOKE = 'POST /v2/oauth/revoke';
const SCOPES = ['esi-skills.read_skills.v1'];

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let app: App;
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  const env = {
    DATABASE_URL: database.url,
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    EVE_SSO_URL: eve.url,
    EVE_ESI_URL: eve.url,
  };
  // The tests store tokens with the same settings as the app.
  for (const [name, value] of Object.entries({ ...env, ORIGIN: 'http://127.0.0.1:1' })) vi.stubEnv(name, value);
  app = await startApp(env);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.stop();
  await database?.drop();
  await eve?.stop();
});
beforeEach(async () => {
  await sql`delete from account`;
  await sql`delete from login_attempt`;
  await sql`delete from security_event`;
  for (const [id, owner] of [[MARA, 'owner-mara'], [ALPHA, 'owner-alpha'], [NEULING, 'owner-neuling']] as const) {
    eve.characters.find((c) => c.id === id)!.owner = owner;
  }
});

const post = (browser: Client, action: string, fields: Record<string, string> = {}) =>
  browser.fetch(`/crew?/${action}`, { method: 'POST', body: new URLSearchParams(fields) });
const act = (browser: Client, action: string, characterId: number, fields: Record<string, string> = {}) =>
  post(browser, action, { character: String(characterId), ...fields });

/** Presses "link" and picks the character at EVE. Gives the callback address, which is not opened yet. */
async function linkCallback(browser: Client, characterId: number): Promise<string> {
  const response = await post(browser, 'link');
  expect(response.status).toBe(303);
  return answerEve(response.headers.get('location')!, characterId);
}
async function link(browser: Client, characterId: number): Promise<void> {
  const response = await browser.fetch(await linkCallback(browser, characterId));
  expect({ status: response.status, to: response.headers.get('location') }).toEqual({ status: 303, to: '/crew' });
}
/** Mara as main with Alpha as alt. */
async function crew(loginAllowed = false): Promise<Client> {
  const browser = await app.loginAs(MARA);
  await link(browser, ALPHA);
  if (loginAllowed) expect((await act(browser, 'loginRight', ALPHA, { allowed: 'true' })).status).toBe(200);
  return browser;
}
const isLoggedIn = async (browser: Client) => (await browser.fetch('/')).text().then((body) => body.includes('Angemeldet als'));
const loginStatus = async (characterId: number) => {
  const browser = app.client();
  return (await browser.fetch(await browser.callbackFor(characterId))).status;
};
const accountOf = async (characterId: number) =>
  (await sql`select account_id from character where id = ${characterId}`)[0]?.account_id as string;
const mainOf = async (accountId: string) =>
  (await sql`select main_character_id from account where id = ${accountId}`)[0]?.main_character_id as number | null;
const tokensOf = (characterId: number) => sql`select 1 from character_token where character_id = ${characterId}`;
const characters = () => sql`select * from character order by id`;
const events = async (kind: string) => (await sql`select account_id from security_event where kind = ${kind}`).map((row) => row.account_id);

/** A refresh token that EVE knows. */
async function grant(characterId: number) {
  const callback = await answerEve((await getSso().authorizeUrl('state', SCOPES)).href, characterId);
  const { refreshToken } = await getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
  return { refreshToken: refreshToken! };
}
const revoked = () => eve.requests.filter((r) => r.route === REVOKE).map((r) => new URLSearchParams(r.body).get('token'));
/** Waits until this many queries wait for a lock. */
const waiting = (count: number) => vi.waitFor(() => expectWaiting(count), 10_000);
async function expectWaiting(count: number): Promise<void> {
  const rows = await sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
  expect(rows).toHaveLength(count);
}

test('visitors are sent to the start page', async () => {
  const browser = app.client();
  for (const response of [await browser.fetch('/crew'), await post(browser, 'link'), await act(browser, 'unlink', MARA)]) {
    expect({ status: response.status, to: response.headers.get('location') }).toEqual({ status: 303, to: '/' });
  }
  expect(await sql`select 1 from login_attempt`).toHaveLength(0);
});

test('links an alt to the open account', async () => {
  const browser = await app.loginAs(MARA);
  const cookie = browser.cookies.get('__Host-session');
  const start = await post(browser, 'link');
  const target = new URL(start.headers.get('location')!);
  expect(target.origin).toBe(eve.url);
  const response = await browser.fetch(await answerEve(target.href, ALPHA));
  expect({ status: response.status, to: response.headers.get('location') }).toEqual({ status: 303, to: '/crew' });

  const accountId = await accountOf(MARA);
  expect(await accountOf(ALPHA)).toBe(accountId);
  expect(await mainOf(accountId)).toBe(MARA);
  expect(browser.cookies.get('__Host-session')).toBe(cookie);
  expect(browser.cookies.has('__Host-login')).toBe(false);
  expect(await sql`select character_id from session`).toEqual([{ character_id: MARA }]);
  expect(await events('linked')).toEqual([accountId]);
  const body = await (await browser.fetch('/crew')).text();
  expect(body).toContain('Alpha Testpilot');
  expect(body).toContain('Mara Testpilot');
});

test('a character of another account is refused and stays there', async () => {
  // Its only character, so nothing else would hold that account.
  await app.loginAs(ALPHA);
  const other = await accountOf(ALPHA);
  const browser = await app.loginAs(MARA);
  const response = await browser.fetch(await linkCallback(browser, ALPHA));
  expect(response.status).toBe(409);
  const body = await response.text();
  expect(body).toContain('schon mit einem anderen Konto verknüpft');
  expect(body).toContain('Ist er dort der Main');
  expect(body).toContain('href="/crew"');
  expect(body).not.toMatch(/Testpilot|9000000/);
  expect(body).not.toContain(other);
  expect(await accountOf(ALPHA)).toBe(other);
  expect(await mainOf(other)).toBe(ALPHA);
  expect(await isLoggedIn(browser)).toBe(true);
  expect(browser.cookies.has('__Host-login')).toBe(false);
});

test('linking the same alt twice changes nothing', async () => {
  const browser = await crew(true);
  // But EVE has confirmed the owner once more.
  const confirmed = (rows: Awaited<ReturnType<typeof characters>>) => rows.map((row) => ({ ...row, owner_confirmed_at: expect.any(Date) }));
  const before = await characters();
  await link(browser, ALPHA);
  await link(browser, MARA);
  expect(await characters()).toEqual(confirmed(before));
  expect(await events('linked')).toHaveLength(1);
});

test('a sold alt can be linked after the old link is removed', async () => {
  await crew(true);
  const seller = await accountOf(MARA);
  const alt = await app.loginAs(ALPHA);
  await storeToken(sql, ALPHA, await grant(ALPHA), SCOPES);
  eve.characters.find((c) => c.id === ALPHA)!.owner = 'owner-buyer';
  const buyer = await app.loginAs(NEULING);
  await link(buyer, ALPHA);

  expect(await accountOf(ALPHA)).toBe(await accountOf(NEULING));
  expect(await sql`select owner_hash, login_allowed from character where id = ${ALPHA}`).toEqual([
    { owner_hash: 'owner-buyer', login_allowed: false },
  ]);
  expect(await isLoggedIn(alt)).toBe(false);
  expect(await events('owner_changed')).toEqual([seller]);
  expect(await mainOf(seller)).toBe(MARA);
});

test('a main that moved to another EVE account stays main when its own account links it again', async () => {
  await crew(true);
  const accountId = await accountOf(MARA);
  const alt = await app.loginAs(ALPHA);
  eve.characters.find((c) => c.id === MARA)!.owner = 'owner-mara-2';
  await link(alt, MARA);
  expect(await accountOf(MARA)).toBe(accountId);
  expect(await mainOf(accountId)).toBe(MARA);
  expect(await loginStatus(MARA)).toBe(303);
  expect(await accountOf(MARA)).toBe(accountId);
});

/** Both characters move to another EVE account, which changes their owner values. */
function moveBoth(): void {
  for (const id of [MARA, ALPHA]) eve.characters.find((c) => c.id === id)!.owner += '-moved';
}

test('the last character of an account without main still opens it after it is linked again', async () => {
  await crew(true);
  const accountId = await accountOf(MARA);
  const alt = await app.loginAs(ALPHA);
  moveBoth();
  await app.loginAs(MARA);
  expect(await accountOf(MARA)).not.toBe(accountId);
  expect(await mainOf(accountId)).toBeNull();

  await link(alt, ALPHA);
  await app.loginAs(ALPHA);
  expect(await accountOf(ALPHA)).toBe(accountId);
  expect(await mainOf(accountId)).toBe(ALPHA);
});

test('an alt without login right does not become main by being linked again, even when the main is gone', async () => {
  const browser = await crew();
  await link(browser, NEULING);
  await act(browser, 'loginRight', NEULING, { allowed: 'true' });
  const accountId = await accountOf(MARA);
  const beta = await app.loginAs(NEULING);
  await sql`delete from character where id = ${MARA}`;
  // Alpha is shared with others, who must not get into the account.
  eve.characters.find((c) => c.id === ALPHA)!.owner = 'owner-alpha-2';

  await link(beta, ALPHA);
  expect(await mainOf(accountId)).toBeNull();
  expect(await sql`select owner_hash, login_allowed from character where id = ${ALPHA}`).toEqual([
    { owner_hash: 'owner-alpha-2', login_allowed: false },
  ]);
  expect(await loginStatus(ALPHA)).toBe(403);
  expect(await isLoggedIn(beta)).toBe(true);
});

test('an alt linked again by its own account keeps its login right, because the main may be gone unnoticed', async () => {
  await crew(true);
  const accountId = await accountOf(MARA);
  const alt = await app.loginAs(ALPHA);
  moveBoth();
  // The other way round: the account still has a main here, but Mara cannot open it any more.
  await link(alt, ALPHA);
  await app.loginAs(MARA);
  expect(await mainOf(accountId)).toBeNull();
  await app.loginAs(ALPHA);
  expect(await accountOf(ALPHA)).toBe(accountId);
  expect(await mainOf(accountId)).toBe(ALPHA);
});

test('an alt without login right gets none by being linked again', async () => {
  const browser = await crew();
  eve.characters.find((c) => c.id === ALPHA)!.owner = 'owner-alpha-2';
  await link(browser, ALPHA);
  expect(await sql`select owner_hash, login_allowed from character where id = ${ALPHA}`).toEqual([
    { owner_hash: 'owner-alpha-2', login_allowed: false },
  ]);
  expect(await mainOf(await accountOf(ALPHA))).toBe(MARA);
});

test('linking needs the session that started it', async () => {
  const browser = await app.loginAs(MARA);
  const refused = async (callback: string) => {
    const requests = eve.requests.length;
    const response = await browser.fetch(callback);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('abgelaufen oder wurde schon benutzt');
    expect(eve.requests).toHaveLength(requests);
    expect(browser.cookies.has('__Host-login')).toBe(false);
    expect(await accountOf(ALPHA)).toBeUndefined();
  };
  const loggedOut = await linkCallback(browser, ALPHA);
  await browser.fetch('/auth/logout', { method: 'POST' });
  await refused(loggedOut);

  // Nor does the session of another account do.
  const own = await app.loginAs(MARA);
  const other = await app.loginAs(NEULING);
  const callback = await linkCallback(own, ALPHA);
  browser.cookies.set('__Host-login', own.cookies.get('__Host-login')!);
  browser.cookies.set('__Host-session', other.cookies.get('__Host-session')!);
  await refused(callback);
});

test('a session that ends while EVE answers links nothing', async () => {
  const browser = await app.loginAs(MARA);
  const callback = await linkCallback(browser, ALPHA);
  const { answer } = await sql.begin(async (tx) => {
    await tx`select from account where id = ${await accountOf(MARA)} for update`;
    const answer = browser.fetch(callback);
    await waiting(1);
    await tx`delete from session`;
    return { answer };
  });
  expect((await answer).status).toBe(400);
  expect(await accountOf(ALPHA)).toBeUndefined();
});

test('new alts have no login right', async () => {
  await crew();
  expect(await sql`select login_allowed from character where id = ${ALPHA}`).toEqual([{ login_allowed: false }]);
  expect(await loginStatus(ALPHA)).toBe(403);
});

test('taking the login right away ends the sessions of that alt', async () => {
  const main = await crew(true);
  const alt = await app.loginAs(ALPHA);
  const response = await act(main, 'loginRight', ALPHA, { allowed: 'false' });
  expect(response.status).toBe(200);
  expect(await isLoggedIn(alt)).toBe(false);
  expect(await isLoggedIn(main)).toBe(true);
  expect(await loginStatus(ALPHA)).toBe(403);
  expect(await events('login_right_changed')).toHaveLength(2);
});

test('an alt that takes its own login right away is logged out and told so', async () => {
  await crew(true);
  const alt = await app.loginAs(ALPHA);
  const response = await act(alt, 'loginRight', ALPHA, { allowed: 'false' });
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toContain('Du bist jetzt abgemeldet');
  expect(body).toContain('Mit EVE anmelden');
  expect(body).not.toContain('Mara Testpilot');
  expect(alt.cookies.has('__Host-session')).toBe(false);
});

test.each([
  ['an alt', ALPHA, MARA, (accountId: string) => setLoginAllowed(sql, accountId, ALPHA, false)],
  // Here only the row of the account is locked by both sides.
  ['the old main', MARA, ALPHA, (accountId: string) => setMain(sql, accountId, ALPHA, false, MARA)],
])('a login of %s never survives the removal of its right at the same moment', async (_, loser, other, remove) => {
  await crew(true);
  const browser = app.client();
  const callback = await browser.callbackFor(loser);
  await sql`delete from session`;
  const bystander = await app.loginAs(other);
  // Stops the login right before its session is written, after it has read the login right.
  await sql`create function pause() returns trigger language plpgsql as 'begin perform pg_advisory_xact_lock(42); return new; end'`;
  await sql`create trigger pause before insert on session for each row execute function pause()`;
  try {
    const { login, removal } = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(42)`;
      const login = browser.fetch(callback);
      await waiting(1);
      let done = false;
      const removal = remove(await accountOf(loser)).finally(() => (done = true));
      // It waits for the login. Without the locks it would be done before the session is there.
      await vi.waitFor(async () => void (done || (await expectWaiting(2))), 10_000);
      return { login, removal };
    });
    await login;
    expect(await removal).toBe(true);
  } finally {
    await sql`drop trigger pause on session`;
    await sql`drop function pause`;
  }
  expect(await sql`select character_id from session`).toEqual([{ character_id: other }]);
  expect(await isLoggedIn(browser)).toBe(false);
  expect(await isLoggedIn(bystander)).toBe(true);
});

test.each([true, false])('the new main can log in, the old one keeps a login right only if chosen: %s', async (keep) => {
  const browser = await crew();
  const elsewhere = await app.loginAs(MARA);
  expect(await (await browser.fetch('/crew')).text()).toContain('auch hier in diesem Browser');
  const response = await act(browser, 'main', ALPHA, { shownMain: String(MARA), ...(keep && { keepLogin: 'on' }) });
  expect(response.status).toBe(200);
  const accountId = await accountOf(ALPHA);
  expect(await mainOf(accountId)).toBe(ALPHA);
  expect(await sql`select id, login_allowed from character order by id`).toEqual([
    { id: MARA, login_allowed: keep },
    { id: ALPHA, login_allowed: false },
  ]);
  for (const old of [browser, elsewhere]) expect(await isLoggedIn(old)).toBe(keep);
  expect(browser.cookies.has('__Host-session')).toBe(keep);
  expect((await response.text()).includes('Du bist jetzt abgemeldet')).toBe(!keep);
  expect(await loginStatus(MARA)).toBe(keep ? 303 : 403);
  expect(await loginStatus(ALPHA)).toBe(303);
  expect(await mainOf(accountId)).toBe(ALPHA);
  expect(await events('main_changed')).toEqual([accountId]);
});

test('choosing the main again changes nothing', async () => {
  const browser = await crew();
  expect((await act(browser, 'main', MARA, { shownMain: String(MARA) })).status).toBe(200);
  expect(await mainOf(await accountOf(MARA))).toBe(MARA);
  expect(await isLoggedIn(browser)).toBe(true);
  expect(await events('main_changed')).toEqual([]);
});

test('a main form acts only on the main its page showed', async () => {
  const browser = await crew(true);
  await link(browser, NEULING);
  const accountId = await accountOf(MARA);
  expect(await (await browser.fetch('/crew')).text()).toMatch(new RegExp(`name="shownMain" value="${MARA}"`));
  // Another tab makes Alpha the main.
  expect(await setMain(sql, accountId, ALPHA, true, MARA)).toBe(true);
  const before = await characters();
  for (const shownMain of [String(MARA), '']) {
    const response = await act(browser, 'main', NEULING, { shownMain });
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('Dein Main hat sich inzwischen geändert');
  }
  expect(await mainOf(accountId)).toBe(ALPHA);
  expect(await characters()).toEqual(before);

  await sql`delete from character where id = ${ALPHA}`;
  expect(await (await browser.fetch('/crew')).text()).toMatch(/name="shownMain" value(=""|(?=[ >\/]))/);
  expect((await act(browser, 'main', NEULING, { shownMain: String(ALPHA) })).status).toBe(409);
  expect((await act(browser, 'main', NEULING, { shownMain: '' })).status).toBe(200);
  expect(await mainOf(accountId)).toBe(NEULING);
});

test('the login right of the main cannot be changed', async () => {
  const browser = await crew();
  for (const allowed of ['true', 'false']) {
    const response = await act(browser, 'loginRight', MARA, { allowed });
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('Der Main darf sich immer anmelden');
  }
  expect(await isLoggedIn(browser)).toBe(true);
  expect(await loginStatus(MARA)).toBe(303);
});

test('the main cannot be unlinked', async () => {
  const browser = await crew();
  const response = await act(browser, 'unlink', MARA);
  expect(response.status).toBe(409);
  expect(await response.text()).toMatch(/zuerst einen anderen Main[\s\S]*lösche dein Konto/);
  expect(await accountOf(MARA)).toBeDefined();
});

test('without a main the last way into the account cannot be removed', async () => {
  await crew(true);
  const alt = await app.loginAs(ALPHA);
  await sql`delete from character where id = ${MARA}`;
  for (const response of [await act(alt, 'loginRight', ALPHA, { allowed: 'false' }), await act(alt, 'unlink', ALPHA)]) {
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('Wähle zuerst einen neuen Main');
  }
  expect((await act(alt, 'main', ALPHA, { shownMain: '' })).status).toBe(200);
  expect(await mainOf(await accountOf(ALPHA))).toBe(ALPHA);
  expect(await isLoggedIn(alt)).toBe(true);
});

test('unlinking revokes the token at EVE and deletes token, skills and implants', async () => {
  const browser = await crew(true);
  const alt = await app.loginAs(ALPHA);
  const tokens = await grant(ALPHA);
  await storeToken(sql, ALPHA, tokens, SCOPES);
  for (const kind of ['skills', 'implants']) {
    await sql`insert into character_data (character_id, kind, data, expires_at) values (${ALPHA}, ${kind}, '{}', now())`;
  }
  const response = await act(browser, 'unlink', ALPHA);
  expect(response.status).toBe(200);
  expect(await response.text()).not.toContain('Third-Party Applications');
  expect(revoked()).toContain(tokens.refreshToken);
  expect(await accountOf(ALPHA)).toBeUndefined();
  expect(await tokensOf(ALPHA)).toHaveLength(0);
  expect(await sql`select 1 from character_data`).toHaveLength(0);
  expect(await isLoggedIn(alt)).toBe(false);
  expect(await events('unlinked')).toEqual([await accountOf(MARA)]);
});

test('unlinking works while EVE is down', async () => {
  // As the alt itself, so its session ends and the message still has to arrive.
  await crew(true);
  const alt = await app.loginAs(ALPHA);
  const tokens = await grant(ALPHA);
  await storeToken(sql, ALPHA, tokens, SCOPES);
  const repair = eve.fail(REVOKE, 500);
  try {
    const response = await act(alt, 'unlink', ALPHA);
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain('Third-Party Applications');
    expect(body).toContain('Du bist jetzt abgemeldet');
    expect(body + app.stderr()).not.toContain(tokens.refreshToken);
  } finally {
    repair();
  }
  expect(await accountOf(ALPHA)).toBeUndefined();
  expect(await tokensOf(ALPHA)).toHaveLength(0);
});

test('an unreadable token does not block unlinking', async () => {
  const browser = await crew();
  await storeToken(sql, ALPHA, await grant(ALPHA), SCOPES);
  await sql`update character_token set key_id = 'lost' where character_id = ${ALPHA}`;
  const response = await act(browser, 'unlink', ALPHA);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('Third-Party Applications');
  expect(await accountOf(ALPHA)).toBeUndefined();
});

test.each([
  ['the first token', false],
  ['a newer token', true],
])('%s stored while unlinking is revoked too', async (_, replaces) => {
  const browser = await crew();
  await sql`delete from character_token`;
  if (replaces) await storeToken(sql, ALPHA, await grant(ALPHA), SCOPES);
  const tokens = await grant(ALPHA);
  const { unlinking } = await sql.begin(async (tx) => {
    expect(await storeToken(tx, ALPHA, tokens, SCOPES)).toBe(true);
    const unlinking = act(browser, 'unlink', ALPHA);
    await waiting(1);
    return { unlinking };
  });
  expect((await unlinking).status).toBe(200);
  expect(revoked()).toContain(tokens.refreshToken);
  // From now on there is no place for one, and the caller learns it.
  expect(await storeToken(sql, ALPHA, tokens, SCOPES)).toBe(false);
});

test('a token that arrives while its character is being removed is handed back', async () => {
  await crew();
  const tokens = await grant(ALPHA);
  const { storing } = await sql.begin(async (tx) => {
    await takeToken(tx, ALPHA);
    await tx`delete from character where id = ${ALPHA}`;
    const storing = storeToken(sql, ALPHA, tokens, SCOPES);
    await waiting(1);
    return { storing };
  });
  expect(await storing).toBe(false);
});

const revokeStored = async (characterId: number) => revokeTaken(await sql.begin((tx) => takeToken(tx, characterId)), characterId);

test('storing replaces the token, revoking removes it and says whether EVE confirmed', async () => {
  await crew();
  await sql`delete from character_token`;
  expect(await revokeStored(ALPHA)).toBe(true);
  const [first, second] = [await grant(ALPHA), await grant(ALPHA)];
  await storeToken(sql, ALPHA, first, SCOPES);
  await storeToken(sql, ALPHA, second, []);
  expect(await sql`select key_id, scopes from character_token`).toEqual([{ key_id: 'k1', scopes: [] }]);
  expect(await revokeStored(ALPHA)).toBe(true);
  expect(revoked().at(-1)).toBe(second.refreshToken);
  expect(await sql`select 1 from character_token`).toHaveLength(0);

  await storeToken(sql, ALPHA, first, SCOPES);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const repair = eve.fail(REVOKE, 503);
  try {
    expect(await revokeStored(ALPHA)).toBe(false);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(first.refreshToken);
  } finally {
    repair();
    warn.mockRestore();
  }
  expect(await sql`select 1 from character_token`).toHaveLength(0);
});

test('the page recommends a second login while only the main can log in', async () => {
  const browser = await app.loginAs(MARA);
  const page = async () => (await browser.fetch('/crew')).text();
  const HINT = 'Richte einen zweiten Login ein';
  expect(await page()).toContain(HINT);
  await link(browser, ALPHA);
  expect(await page()).toContain(HINT);
  await act(browser, 'loginRight', ALPHA, { allowed: 'true' });
  expect(await page()).not.toContain(HINT);
});

test('every action answers 404 for a character of account B', async () => {
  const browser = await app.loginAs(MARA);
  const other = await app.loginAs(ALPHA);
  await link(other, NEULING);
  const before = [await characters(), await sql`select id, main_character_id from account order by id`];
  const unknown = 95000000;
  for (const id of [ALPHA, NEULING, unknown]) {
    for (const [action, fields] of [['loginRight', { allowed: 'true' }], ['loginRight', { allowed: 'false' }], ['main', { shownMain: String(MARA) }], ['unlink', {}]] as const) {
      expect((await act(browser, action, id, fields)).status).toBe(404);
    }
  }
  expect([await characters(), await sql`select id, main_character_id from account order by id`]).toEqual(before);
  expect(await isLoggedIn(other)).toBe(true);
  expect(await (await browser.fetch('/crew')).text()).not.toMatch(/Alpha|Neuling/);
});

test('malformed form values are refused', async () => {
  const browser = await crew();
  const before = await characters();
  for (const character of ['', 'x', '-1', '1e3', '9'.repeat(30)]) {
    expect((await post(browser, 'unlink', { character })).status).toBe(404);
  }
  expect((await post(browser, 'unlink')).status).toBe(404);
  for (const fields of [{}, { allowed: 'yes' }]) {
    expect((await act(browser, 'loginRight', ALPHA, fields as Record<string, string>)).status).toBe(400);
  }
  for (const fields of [{}, { shownMain: 'x' }, { shownMain: String(MARA), keepLogin: 'maybe' }]) {
    expect((await act(browser, 'main', ALPHA, fields as Record<string, string>)).status).toBe(400);
  }
  expect(await characters()).toEqual(before);
  expect(await mainOf(await accountOf(MARA))).toBe(MARA);
});

test('the page shows corporation, alliance, the time of the check and a proven director', async () => {
  const words = async (page: Response) => (await page.text()).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
  const browser = await app.loginAs(EMIL);
  await link(browser, NEULING);
  const before = await words(await browser.fetch('/crew'));
  expect(before.match(/Corporation noch nicht geprüft\./g)).toHaveLength(2);
  // Opening the page asks nobody.
  expect(eve.requests.filter(({ route }) => route.endsWith('/affiliation'))).toHaveLength(0);

  const other = await app.loginAs(MARA);
  const page = await words(await post(browser, 'affiliation'));
  expect(page).toContain('Corp und Allianz sind geprüft.');
  expect(page).toMatch(/Corporation: Attrappe Nachtschicht \[NACHT\]\. Allianz: Attrappe Bündnis \[BUND\]\. Geprüft: .* UTC\./);
  expect(page.match(/Ob der Charakter Direktor ist, wird noch geprüft: Drücke in 1 bis 2 Stunden noch einmal/g)).toHaveLength(1);
  expect(page).toMatch(/Corporation: Attrappe Flugschule \[SCHUL\]\. Geprüft: .* UTC\./);
  expect(page).not.toContain(', Direktor');
  // Nobody else is asked about.
  expect((await sql`select id from character where affiliation_checked_at is not null order by id`).map(({ id }) => id)).toEqual([NEULING, EMIL]);
  expect((await post(browser, 'affiliation')).status).toBe(429);
  expect(await words(await other.fetch('/crew'))).not.toMatch(/Emil|Direktor\./);

  // An hour later the corporation is still the same.
  await sql`update character_data set data = jsonb_build_object('since', now() - interval '61 minutes') where kind = 'director' and data->>'since' is not null`;
  const proven = await words(await browser.fetch('/crew'));
  expect(proven).toContain('Corporation: Attrappe Nachtschicht [NACHT], Direktor. Allianz');
  expect(proven.match(/, Direktor/g)).toHaveLength(1);
  await act(browser, 'switch', EMIL, { group: 'corporation', on: 'false' });
  expect(await words(await browser.fetch('/crew'))).not.toContain(', Direktor');
  // A character EVE does not know any more, and a corporation whose name has not come yet.
  await sql`update character set corporation_id = null, alliance_id = null, corporation_since = null where id = ${EMIL}`;
  await sql`delete from eve_group`;
  const later = await words(await browser.fetch('/crew'));
  expect(later).toContain('EVE kennt diesen Charakter nicht mehr. Geprüft:');
  expect(later).toContain('Corporation: Name noch nicht geladen. Geprüft:');
});

test('with more than 10 characters the page says that the rest needs another click', async () => {
  const browser = await app.loginAs(MARA);
  expect(await (await post(browser, 'affiliation')).text()).not.toContain('höchstens 10 Charaktere');
  const other = await app.loginAs(ALPHA);
  await sql`insert into character (id, account_id, name, owner_hash) select 91000000 + n, ${await accountOf(ALPHA)}, 'Alt', 'o' from generate_series(1, 10) n`;
  expect(await (await post(other, 'affiliation')).text()).toContain('höchstens 10 Charaktere');
});

test('while EVE is down the page says that the check has not finished', async () => {
  const browser = await app.loginAs(MARA);
  const repair = eve.fail('POST /characters/affiliation', 503);
  try {
    expect(await (await post(browser, 'affiliation')).text()).toContain('EVE hat noch nicht für alle Charaktere geantwortet.');
  } finally {
    repair();
  }
});

test('at most 50 characters per account', async () => {
  const browsers = [await app.loginAs(MARA), await app.loginAs(MARA)];
  const accountId = await accountOf(MARA);
  await sql`insert into character (id, account_id, name, owner_hash)
    select 91000000 + n, ${accountId}, 'Alt', 'o' from generate_series(1, 48) n`;
  const callbacks = [await linkCallback(browsers[0]!, ALPHA), await linkCallback(browsers[1]!, NEULING)];
  // Both at once: only one place is left.
  const { answers } = await sql.begin(async (tx) => {
    await tx`select from account for update`;
    const answers = Promise.all(browsers.map((browser, i) => browser.fetch(callbacks[i]!)));
    await waiting(2);
    return { answers };
  });
  const [refused] = (await answers).filter((response) => response.status !== 303);
  expect(refused!.status).toBe(409);
  expect(await refused!.text()).toContain('höchstens 50 Charaktere');
  expect(await sql`select count(*)::int as count from character where account_id = ${accountId}`).toEqual([{ count: 50 }]);
});

test('50 alts can be linked in a row', async () => {
  const browser = await app.loginAs(MARA);
  for (let i = 0; i < 50; i++) await link(browser, ALPHA);
});

test('an EVE outage starts no link', async () => {
  const offline = await startApp({ DATABASE_URL: database.url, EVE_SSO_URL: 'http://127.0.0.1:1' });
  try {
    const browser = offline.client();
    browser.cookies.set('__Host-session', (await app.loginAs(MARA)).cookies.get('__Host-session')!);
    const response = await post(browser, 'link');
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('nicht erreichbar');
  } finally {
    await offline.stop();
  }
  expect(await sql`select 1 from login_attempt`).toHaveLength(0);
});

test('more than 1200 changes of the crew in an hour are refused, for this account only, and leave no event', async () => {
  const browser = await crew();
  // A character that is not there is enough to count. In groups, because only a few wait at once.
  for (let i = 0; i < 1200; i += 20) {
    const answers = await Promise.all(Array.from({ length: 20 }, () => act(browser, 'unlink', NEULING)));
    expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([404]));
  }
  const before = await sql`select id from security_event`;
  expect((await act(browser, 'switch', ALPHA, { group: 'skills', on: 'false' })).status).toBe(429);
  const tries: [string, Record<string, string>][] = [['loginRight', { allowed: 'true' }], ['main', { shownMain: String(MARA) }], ['switch', { group: 'skills', on: 'true' }], ['endGrant', {}], ['renew', {}], ['unlink', {}]];
  for (const [action, fields] of tries) {
    const refused = await act(browser, action, ALPHA, fields);
    expect([refused.status, refused.headers.get('retry-after')], action).toEqual([429, '3600']);
    expect(await refused.text()).toContain('Zu viele Änderungen. Warte 60 Minuten');
  }
  expect(await sql`select id from security_event`).toEqual(before);
  const other = await app.loginAs(NEULING);
  expect((await act(other, 'switch', NEULING, { group: 'skills', on: 'false' })).status).toBe(200);
});
