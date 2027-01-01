import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { switchGroup } from '../../src/lib/server/auth/characters.ts';
import { getSso } from '../../src/lib/server/auth/sso.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { GROUPS, SCOPES } from '../../src/lib/server/scopes.ts';
import { accessToken, confirmOwner, decryptToken, encryptToken, storeToken, takeToken, type StoredToken } from '../../src/lib/server/tokens.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';
import { within } from '../limit.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const NEULING = 90000003;
const TOKEN = 'POST /v2/oauth/token';
const REVOKE = 'POST /v2/oauth/revoke';
const [SKILLS, IMPLANTS] = GROUPS.skills.scopes;
const [FITS_READ] = GROUPS.fitsRead.scopes;
const K1 = Buffer.alloc(32, 7);

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let app: App;
let env: Record<string, string>;
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  env = {
    DATABASE_URL: database.url,
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${K1.toString('base64')}`,
    EVE_SSO_URL: eve.url,
  };
  // The tests use tokens with the same settings as the app.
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
  await sql`delete from security_event`;
  eve.signWith({});
  eve.requests.length = 0;
  for (const [id, owner] of [[MARA, 'owner-mara'], [ALPHA, 'owner-alpha'], [NEULING, 'owner-neuling']] as const) {
    eve.characters.find((c) => c.id === id)!.owner = owner;
  }
});
afterEach(() => vi.useRealTimers());

const post = (browser: Client, action: string, fields: [string, string][]) =>
  browser.fetch(`/crew?/${action}`, { method: 'POST', body: new URLSearchParams(fields) });
const act = (browser: Client, action: string, characterId: number, fields: Record<string, string> = {}) =>
  post(browser, action, Object.entries({ character: String(characterId), ...fields }));
const crewPage = async (browser: Client) => (await browser.fetch('/crew')).text();

/** Without the tags, because a part of the names is only for screen readers. */
const words = (page: string) => page.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');

/** Presses "Neu freigeben" and picks a character at EVE. Gives the callback address, which is not opened yet. */
async function renewCallback(browser: Client, characterId: number, picked = characterId): Promise<string> {
  const response = await act(browser, 'renew', characterId);
  expect(response.status).toBe(303);
  return answerEve(response.headers.get('location')!, picked);
}
async function renew(browser: Client, characterId: number): Promise<void> {
  const response = await browser.fetch(await renewCallback(browser, characterId));
  expect({ status: response.status, to: response.headers.get('location') }).toEqual({ status: 303, to: '/crew' });
}
async function linkCallback(browser: Client, characterId: number): Promise<string> {
  const start = await post(browser, 'link', []);
  return answerEve(start.headers.get('location')!, characterId);
}
async function link(browser: Client, characterId: number): Promise<void> {
  expect((await browser.fetch(await linkCallback(browser, characterId))).status).toBe(303);
}
const offOf = async (characterId: number) =>
  ((await sql`select groups_off from character where id = ${characterId}`)[0]!.groups_off as string[]).toSorted();

const accountOf = async (characterId: number) =>
  (await sql`select account_id from character where id = ${characterId}`)[0]?.account_id as string;
const scopesOf = async (characterId: number) =>
  (await sql`select scopes from character_token where character_id = ${characterId}`)[0]?.scopes as string[] | undefined;
const rows = () => sql`select *, updated_at::text as version from character_token order by character_id`;
const storedToken = async (characterId: number) => {
  const [row] = await sql<StoredToken[]>`select ciphertext, key_id as "keyId" from character_token where character_id = ${characterId}`;
  return decryptToken(row!, characterId, [{ id: 'k1', key: K1 }]);
};

/** Logs the character in and stores a token of it. Gives the account and the refresh token. */
async function given(characterId: number, scopes: string[] = [SKILLS, IMPLANTS]) {
  await app.loginAs(characterId);
  const callback = await answerEve((await getSso().authorizeUrl('state', scopes)).href, characterId);
  const { refreshToken } = await getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
  expect(await storeToken(sql, characterId, { refreshToken: refreshToken! }, scopes)).toBe(true);
  return { accountId: await accountOf(characterId), refreshToken: refreshToken! };
}
const forms = (route: string) => eve.requests.filter((r) => r.route === route).map((r) => new URLSearchParams(r.body));
const refreshes = () => forms(TOKEN).filter((form) => form.get('grant_type') === 'refresh_token').length;
const revoked = () => forms(REVOKE).map((form) => form.get('token'));
const esiStatus = async (token: string, characterId: number) =>
  (await fetch(`${eve.url}/characters/${characterId}/skills`, { headers: { authorization: `Bearer ${token}` } })).status;
const waiting = (count: number) =>
  vi.waitFor(async () => {
    const found = await sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
    expect(found).toHaveLength(count);
  }, 10_000);
/** After the minute in which EVE is not asked again. Moves only the clock, for the rest of the test. */
const afterRest = () => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
/** Runs `work` with the log lines of this process kept from the output, and gives them. */
async function logged(work: () => Promise<unknown>): Promise<string> {
  const spies = (['info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  try {
    await work();
    return JSON.stringify(spies.map((spy) => spy.mock.calls));
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

/** A refused callback changes no stored token. `ended`: how many grants it ends at EVE. */
async function expectRefused(browser: Client, callback: string, status: number, message: string, ended = 0): Promise<void> {
  const [before, count] = [await rows(), revoked().length];
  const response = await browser.fetch(callback);
  expect({ status: response.status, body: await response.text() }).toEqual({ status, body: expect.stringContaining(message) });
  expect(await rows()).toEqual(before);
  expect(revoked()).toHaveLength(count + ended);
}
/** Whether EVE still takes the stored token. */
const works = async (characterId: number) => {
  await sql`update character_token set updated_at = clock_timestamp() where character_id = ${characterId}`;
  return !!(await accessToken(sql, await accountOf(characterId), characterId, SKILLS));
};

test('a refused login leaves the grant of the account that holds the character alone', async () => {
  const mara = await app.loginAs(MARA);
  await link(mara, ALPHA);
  const thief = app.client();
  await expectRefused(thief, await thief.callbackFor(ALPHA), 403, 'darf sich nicht anmelden');
  const neuling = await app.loginAs(NEULING);
  await expectRefused(neuling, await linkCallback(neuling, ALPHA), 409, 'mit einem anderen Konto verknüpft');
  await expectRefused(neuling, await renewCallback(neuling, NEULING, ALPHA), 409, 'anderen Charakter gewählt');
  expect(await works(ALPHA)).toBe(true);
  // Nobody holds one any more, so what this login has brought would stay at EVE.
  await act(mara, 'endGrant', ALPHA);
  await expectRefused(thief, await thief.callbackFor(ALPHA), 403, 'darf sich nicht anmelden', 1);
  expect(await accountOf(ALPHA)).toBe(await accountOf(MARA));
});

test('"Neu freigeben" with another character is refused, and that one keeps its grant', async () => {
  const browser = await app.loginAs(MARA);
  await link(browser, ALPHA);
  await expectRefused(browser, await renewCallback(browser, MARA, ALPHA), 409, 'anderen Charakter gewählt');
  expect([await works(MARA), await works(ALPHA)]).toEqual([true, true]);
});

test('"Neu freigeben" of a character with another owner is refused', async () => {
  const browser = await app.loginAs(MARA);
  eve.characters.find((c) => c.id === MARA)!.owner = 'owner-buyer';
  // The stored token is one of the former owner, so nobody holds this one.
  await expectRefused(browser, await renewCallback(browser, MARA), 409, 'anderen EVE-Konto', 1);
});

test('"Neu freigeben" that brings no scopes keeps the token there is', async () => {
  const browser = await app.loginAs(MARA);
  const callback = await renewCallback(browser, MARA);
  eve.signWith({ scp: undefined });
  await expectRefused(browser, callback, 400, 'nicht erteilt');
  eve.signWith({});
  expect(await works(MARA)).toBe(true);
});

test('a grant without a refresh token: the login works and stores none, "Neu freigeben" is refused', async () => {
  const strict = await startFakeEve({ refreshTokenWithoutScopes: false });
  const own = await startApp({ ...env, EVE_SSO_URL: strict.url });
  // The fake leaves the refresh token out only when it is asked for no scopes.
  const withoutRefresh = (response: Response) => {
    const target = new URL(response.headers.get('location')!);
    target.searchParams.delete('scope');
    return answerEve(target.href, MARA);
  };
  try {
    strict.signWith({ scp: [SKILLS, IMPLANTS] });
    const browser = own.client();
    const login = await browser.fetch(await withoutRefresh(await browser.fetch('/auth/login', { method: 'POST' })));
    expect(login.status).toBe(303);
    expect(await rows()).toHaveLength(0);
    expect(await crewPage(browser)).toContain('EVE hat für Mara Testpilot nichts freigegeben');
    await expectRefused(browser, await withoutRefresh(await act(browser, 'renew', MARA)), 400, 'nicht erteilt');
  } finally {
    await own.stop();
    await strict.stop();
  }
});

test.each(['session', 'character'])('"Neu freigeben" whose %s goes while EVE answers stores nothing', async (table) => {
  const browser = await app.loginAs(MARA);
  await link(browser, ALPHA);
  const callback = await renewCallback(browser, ALPHA);
  const before = await rows();
  const { answer } = await sql.begin(async (tx) => {
    await tx`select from account where id = ${await accountOf(MARA)} for update`;
    const answer = browser.fetch(callback);
    await waiting(1);
    await tx`delete from ${tx(table)} where ${table === 'session' ? tx`true` : tx`id = ${ALPHA}`}`;
    return { answer };
  });
  expect((await answer).status).toBe(400);
  expect(await rows()).toEqual(before.filter((row) => table === 'session' || row.character_id !== ALPHA));
  // Without the character nobody holds the new one.
  expect(revoked()).toHaveLength(table === 'session' ? 0 : 1);
});

test('"Neu freigeben" needs a session of the account that started it', async () => {
  const browser = await app.loginAs(MARA);
  const other = await app.loginAs(NEULING);
  const callback = await renewCallback(browser, MARA);
  browser.cookies.set('__Host-session', other.cookies.get('__Host-session')!);
  await expectRefused(browser, callback, 400, 'abgelaufen');
});

test('ending the grant ends a "Neu freigeben" that is still open at EVE', async () => {
  const browser = await app.loginAs(MARA);
  const callback = await renewCallback(browser, MARA);
  expect((await act(browser, 'endGrant', MARA)).status).toBe(200);
  await expectRefused(browser, callback, 400, 'abgelaufen');
  expect(await rows()).toHaveLength(0);
  expect(await sql`select 1 from login_attempt`).toHaveLength(0);
});

test('"Neu freigeben" that is being finished loses against ending the grant that commits first', async () => {
  const browser = await app.loginAs(MARA);
  const callback = await renewCallback(browser, MARA);
  const other = await app.loginAs(MARA);
  const { answers } = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${MARA}::bigint)`;
    const ending = act(other, 'endGrant', MARA);
    await waiting(1);
    const renewing = browser.fetch(callback);
    await waiting(2);
    return { answers: Promise.all([ending, renewing]) };
  });
  expect((await answers).map(({ status }) => status)).toEqual([200, 400]);
  expect(await rows()).toHaveLength(0);
  // The old token and the new one.
  expect(new Set(revoked()).size).toBe(2);
});

test('of two "Neu freigeben" only the newer one counts, and its callback only once', async () => {
  const [one, two] = [await app.loginAs(MARA), await app.loginAs(MARA)];
  const old = await renewCallback(one, MARA);
  const callback = await renewCallback(two, MARA);
  await expectRefused(one, old, 400, 'abgelaufen');
  const statuses = (await Promise.all([two.fetch(callback), two.fetch(callback)])).map(({ status }) => status);
  expect(statuses.toSorted()).toEqual([303, 400]);
  expect(await sql`select 1 from login_attempt`).toHaveLength(0);
  expect(await works(MARA)).toBe(true);
});

test('what is switched off stays so after a login, "Neu freigeben" and linking again', async () => {
  const browser = await app.loginAs(MARA);
  await link(browser, ALPHA);
  const accountId = await accountOf(MARA);
  const off = ['fitsWrite', 'skills'] as const;
  for (const id of [MARA, ALPHA]) for (const group of off) await switchGroup(sql, accountId, id, group, false);
  await app.loginAs(MARA);
  await renew(browser, MARA);
  await link(browser, ALPHA);
  expect([await offOf(MARA), await offOf(ALPHA)]).toEqual([off, off]);
  // It has moved to another EVE account of the same player, which makes a new row.
  eve.characters.find((c) => c.id === ALPHA)!.owner = 'owner-alpha-moved';
  await link(browser, ALPHA);
  expect(await offOf(ALPHA)).toEqual(off);
  expect(await scopesOf(ALPHA)).toHaveLength(SCOPES.length);
  await expect(accessToken(sql, accountId, ALPHA, SKILLS)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  // Another account starts without it.
  eve.characters.find((c) => c.id === ALPHA)!.owner = 'owner-buyer';
  await app.loginAs(ALPHA);
  expect(await offOf(ALPHA)).toEqual([]);
});

test('ten parallel calls refresh once', async () => {
  const { accountId } = await given(MARA);
  const tokens = await Promise.all(Array.from({ length: 10 }, () => accessToken(sql, accountId, MARA, SKILLS)));
  expect(new Set(tokens).size).toBe(1);
  expect(refreshes()).toBe(1);
  expect(await accessToken(sql, accountId, MARA, IMPLANTS)).toBe(tokens[0]);
  expect(refreshes()).toBe(1);
  expect(await esiStatus(tokens[0]!, MARA)).toBe(200);
});

test('two processes that refresh together lose no token', async () => {
  const { accountId } = await given(MARA);
  vi.resetModules();
  // A second copy of the module has its own memory, like another process.
  const other = await import('../../src/lib/server/tokens.ts');
  expect(other.accessToken).not.toBe(accessToken);
  const tokens = await Promise.all([accessToken(sql, accountId, MARA, SKILLS), other.accessToken(sql, accountId, MARA, SKILLS)]);
  for (const token of tokens) expect(await esiStatus(token, MARA)).toBe(200);
  await getSso().refresh(await storedToken(MARA), async () => {});
});

test('an access token is refreshed 60 seconds before it ends', async () => {
  const { accountId } = await given(MARA);
  eve.signWith({ expiresIn: 50 });
  await accessToken(sql, accountId, MARA, SKILLS);
  eve.signWith({ expiresIn: 90 });
  await accessToken(sql, accountId, MARA, SKILLS);
  expect(refreshes()).toBe(2);
  await accessToken(sql, accountId, MARA, SKILLS);
  expect(refreshes()).toBe(2);
});

test('a rotated refresh token is stored before the access token is used', async () => {
  const { accountId, refreshToken } = await given(MARA);
  await accessToken(sql, accountId, MARA, SKILLS);
  const next = await storedToken(MARA);
  expect(next).not.toBe(refreshToken);
  expect(await scopesOf(MARA)).toEqual([SKILLS, IMPLANTS]);
  await getSso().refresh(next, async () => {});
});

test('a rotated refresh token is kept when the answer fails the check', async () => {
  const { accountId, refreshToken } = await given(MARA);
  eve.signWith({ key: 'foreign' });
  const output = await logged(() => expect(accessToken(sql, accountId, MARA, SKILLS)).rejects.toMatchObject({ code: 'UNAVAILABLE' }));
  const next = await storedToken(MARA);
  expect(next).not.toBe(refreshToken);
  for (const token of [refreshToken, next]) expect(output).not.toContain(token);
  eve.signWith({});
  afterRest();
  expect(await esiStatus(await accessToken(sql, accountId, MARA, SKILLS), MARA)).toBe(200);
});

test('invalid_grant deletes the token and shows it on the crew page', async () => {
  const { accountId, refreshToken } = await given(MARA);
  const browser = await app.loginAs(MARA);
  const HINT = 'EVE hat die Freigaben von Mara Testpilot beendet';
  expect(await crewPage(browser)).not.toContain(HINT);
  await getSso().revoke(refreshToken);
  await expect(accessToken(sql, accountId, MARA, SKILLS)).rejects.toMatchObject({ name: 'TokenError', code: 'REVOKED' });
  expect(await rows()).toHaveLength(0);
  expect(await crewPage(browser)).toContain(HINT);
  expect(words(await crewPage(browser))).toContain('Neu freigeben: Mara Testpilot');
  await expect(accessToken(sql, accountId, MARA, SKILLS)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  await renew(browser, MARA);
  expect(await crewPage(browser)).not.toContain(HINT);
});

test.each(['a rotated token', 'invalid_grant'])('ending the grant during a refresh with %s waits for it', async (answer) => {
  const browser = await app.loginAs(MARA);
  const { accountId, refreshToken } = await given(MARA);
  if (answer === 'invalid_grant') await getSso().revoke(refreshToken);
  eve.requests.length = 0;
  const { refreshing, off } = await sql.begin(async (tx) => {
    // Stops the refresh when it has locked the character, but not the token yet.
    await tx`select 1 from character_token for update`;
    const refreshing = accessToken(sql, accountId, MARA, SKILLS);
    refreshing.catch(() => {});
    await waiting(1);
    const off = act(browser, 'endGrant', MARA);
    await waiting(2);
    return { refreshing, off };
  });
  expect((await off).status).toBe(200);
  expect(await rows()).toHaveLength(0);
  if (answer === 'invalid_grant') return expect(refreshing).rejects.toMatchObject({ code: 'REVOKED' });
  // It looks at the grant once more at its end, and by then the grant can be gone.
  await refreshing.catch((error: unknown) => expect(error).toMatchObject({ code: 'NOT_GRANTED' }));
  expect(revoked()).toHaveLength(1);
  await expect(getSso().refresh(revoked()[0]!, async () => {})).rejects.toMatchObject({ code: 'INVALID_GRANT' });
  expect(revoked()).not.toContain(refreshToken);
});

/** Fails instead of waiting forever, so that the lock of the test is freed again. */
const inTime = <T>(work: Promise<T>) =>
  Promise.race([work, sleep(8_000, undefined, { ref: false }).then((): never => expect.fail('still waiting for the lock'))]);

test('a lock that is not free after 5 seconds answers 503 and changes nothing', async () => {
  const browser = await app.loginAs(MARA);
  const before = await rows();
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${MARA}::bigint)`;
    const response = await inTime(act(browser, 'endGrant', MARA));
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('Versuche es gleich noch einmal');
  });
  expect(await rows()).toEqual(before);
});

test('a lock timeout inside a refresh is UNAVAILABLE', async () => {
  const { accountId } = await given(MARA);
  const before = await rows();
  await sql.begin(async (tx) => {
    await tx`select 1 from character_token for update`;
    await logged(() => expect(inTime(accessToken(sql, accountId, MARA, SKILLS))).rejects.toMatchObject({ name: 'TokenError', code: 'UNAVAILABLE' }));
  });
  expect(await rows()).toEqual(before);
  expect(refreshes()).toBe(0);
});

test('an outage keeps the token', async () => {
  const { accountId } = await given(MARA);
  const before = await rows();
  // The real limit is 10 seconds.
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(1_500));
  try {
    for (const status of [503, 500, 401, 200, 0]) {
      const repair = eve.fail(TOKEN, status);
      const seen = eve.requests.length;
      await logged(async () => {
        const calls = Promise.allSettled(Array.from({ length: 10 }, () => accessToken(sql, accountId, MARA, SKILLS)));
        if (status === 0) {
          await vi.waitFor(() => expect(eve.requests.length).toBeGreaterThan(seen), 1_000);
          // A slow EVE holds one connection per character, not one per call.
          const open = await sql`select 1 from pg_stat_activity where datname = current_database()
            and (state = 'idle in transaction' or wait_event_type = 'Lock')`;
          expect(open).toHaveLength(1);
        }
        for (const result of await calls) expect(result).toMatchObject({ status: 'rejected', reason: { code: 'UNAVAILABLE' } });
      });
      repair();
      expect(await rows()).toEqual(before);
      afterRest();
    }
  } finally {
    spy.mockRestore();
  }
  expect(await esiStatus(await accessToken(sql, accountId, MARA, SKILLS), MARA)).toBe(200);
});

test('after a failed refresh EVE is not asked again for a minute, unless the token is new', async () => {
  const { accountId } = await given(MARA);
  const ask = () => accessToken(sql, accountId, MARA, SKILLS);
  const repair = eve.fail(TOKEN, 503);
  eve.requests.length = 0;
  try {
    await logged(async () => {
      for (let i = 0; i < 20; i++) await expect(ask()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    });
    expect(refreshes()).toBe(1);
  } finally {
    repair();
  }
  await expect(ask()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  afterRest();
  await ask();

  await given(MARA);
  const again = eve.fail(TOKEN, 503);
  await logged(() => expect(ask()).rejects.toMatchObject({ code: 'UNAVAILABLE' }));
  again();
  await given(MARA);
  await ask();
});

test('a refresh whose answer fails the check rests too, although its token was replaced', async () => {
  const { accountId } = await given(MARA);
  eve.signWith({ key: 'foreign' });
  eve.requests.length = 0;
  try {
    await logged(async () => {
      for (let i = 0; i < 5; i++) await expect(accessToken(sql, accountId, MARA, SKILLS)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    });
  } finally {
    eve.signWith({});
  }
  expect(refreshes()).toBe(1);
});

test('a hanging EVE leaves connections for everybody else', async () => {
  // Two accounts, because one alone gets only 2 of the 4 places.
  const accounts = [(await given(MARA)).accountId, (await sql`insert into account default values returning id`)[0]!.id as string];
  const ids = Array.from({ length: 12 }, (_, i) => 91000000 + i);
  const accountOf = (id: number) => accounts[id % 2]!;
  for (const id of ids) {
    await sql`insert into character (id, account_id, name, owner_hash) values (${id}, ${accountOf(id)}, 'Alt', 'o')`;
    await storeToken(sql, id, { refreshToken: `unknown-${id}` }, [SKILLS]);
  }
  const before = await rows();
  const all = () => Promise.allSettled(ids.map((id) => accessToken(sql, accountOf(id), id, SKILLS)));
  // Both limits are 10 seconds. Here those that wait for a place give up while the other 4 still hang.
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(new Error().stack!.includes('takePlace') ? 800 : 2_000));
  const repair = eve.fail(TOKEN, 0);
  eve.requests.length = 0;
  try {
    await logged(async () => {
      const calls = all();
      await vi.waitFor(() => expect(refreshes()).toBe(4), 1_000);
      const start = Date.now();
      await sql`select 1`;
      expect(Date.now() - start).toBeLessThan(within(500));
      for (const result of await calls) expect(result).toMatchObject({ status: 'rejected', reason: { code: 'UNAVAILABLE' } });
    });
  } finally {
    repair();
    spy.mockRestore();
  }
  expect(refreshes()).toBe(4);
  expect(await rows()).toEqual(before);
  afterRest();
  // The places are free again, and those who wait get one: the fake does not know these tokens.
  for (const result of await all()) expect(result).toMatchObject({ status: 'rejected', reason: { code: 'REVOKED' } });
});

test('keys that do not load hold no connection', async () => {
  const { accountId } = await given(MARA);
  const before = await rows();
  vi.resetModules();
  // A fresh copy has loaded neither metadata nor keys.
  const other = await import('../../src/lib/server/tokens.ts');
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(1_000));
  const repair = eve.fail('GET /oauth/jwks', 0);
  eve.requests.length = 0;
  try {
    await logged(async () => {
      const call = expect(other.accessToken(sql, accountId, MARA, SKILLS)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
      await vi.waitFor(() => expect(eve.requests.map((r) => r.route)).toContain('GET /oauth/jwks'), 900);
      expect(await sql`select 1 from pg_stat_activity where datname = current_database() and state = 'idle in transaction'`).toHaveLength(0);
      await call;
    });
  } finally {
    repair();
    spy.mockRestore();
  }
  expect(refreshes()).toBe(0);
  expect(await rows()).toEqual(before);
});

test('a token that cannot be decrypted is kept', async () => {
  const { accountId } = await given(MARA);
  await sql`update character_token set key_id = 'lost'`;
  const before = await rows();
  const output = await logged(() => expect(accessToken(sql, accountId, MARA, SKILLS)).rejects.toMatchObject({ code: 'UNAVAILABLE' }));
  expect(output).toContain('lost');
  expect(await rows()).toEqual(before);
});

test('a refresh that shows another owner removes the link', async () => {
  const browser = await app.loginAs(MARA);
  await link(browser, ALPHA);
  await sql`update character set login_allowed = true where id = ${ALPHA}`;
  await app.loginAs(ALPHA);
  await sql`insert into character_data (character_id, kind, data, expires_at) values (${ALPHA}, 'skills', '{}', now())`;
  const accountId = await accountOf(ALPHA);
  eve.characters.find((c) => c.id === ALPHA)!.owner = 'owner-buyer';
  await expect(accessToken(sql, accountId, ALPHA, SKILLS)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  expect(await sql`select id from character`).toEqual([{ id: MARA }]);
  expect(await scopesOf(ALPHA)).toBeUndefined();
  expect(await sql`select 1 from character_data`).toHaveLength(0);
  expect(await sql`select character_id from session`).toEqual([{ character_id: MARA }]);
  expect(await sql`select account_id from security_event where kind = 'owner_changed'`).toEqual([{ account_id: accountId }]);
});

test('a character linked anew in the meantime stays when an old refresh shows its new owner', async () => {
  const { accountId } = await given(ALPHA);
  eve.characters.find((c) => c.id === ALPHA)!.owner = 'owner-buyer';
  const { result } = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${ALPHA}::bigint)`;
    const result = accessToken(sql, accountId, ALPHA, SKILLS);
    result.catch(() => {});
    await waiting(1);
    await tx`update character set owner_hash = 'owner-buyer' where id = ${ALPHA}`;
    return { result };
  });
  await expect(result).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  expect(await accountOf(ALPHA)).toBe(accountId);
  expect(await sql`select 1 from security_event where kind = 'owner_changed'`).toHaveLength(0);
});

test('an answer for another character is refused and never stored', async () => {
  const { accountId } = await given(MARA);
  const before = await rows();
  eve.signWith({ sub: `CHARACTER:EVE:${NEULING}` });
  await logged(() => expect(accessToken(sql, accountId, MARA, SKILLS)).rejects.toMatchObject({ code: 'UNAVAILABLE' }));
  expect(await rows()).toEqual(before);
  expect(await accountOf(MARA)).toBe(accountId);
});

test('scopes that a refresh no longer brings are gone here too', async () => {
  const { accountId } = await given(MARA);
  eve.signWith({ scp: IMPLANTS });
  await expect(accessToken(sql, accountId, MARA, SKILLS)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  expect(await scopesOf(MARA)).toEqual([IMPLANTS]);
});

test('a refresh that brings no scope at all counts as withdrawn', async () => {
  const { accountId, refreshToken } = await given(MARA);
  const browser = await app.loginAs(MARA);
  eve.signWith({ scp: undefined });
  await expect(accessToken(sql, accountId, MARA, SKILLS)).rejects.toMatchObject({ code: 'REVOKED' });
  expect(await rows()).toHaveLength(0);
  expect(await crewPage(browser)).toContain('EVE hat die Freigaben von Mara Testpilot beendet');
  // The new token, which nobody would hold.
  expect(revoked()).toHaveLength(1);
  expect(revoked()).not.toContain(refreshToken);
});

test('ending a grant says what is known about EVE, also when it is pressed again', async () => {
  const browser = await app.loginAs(MARA);
  const page = async () => words(await (await act(browser, 'endGrant', MARA)).text());
  const repair = eve.fail(REVOKE, 500);
  try {
    expect(await page()).toContain('EVE hat den Widerruf der Freigaben aber nicht bestätigt');
  } finally {
    repair();
  }
  // Nothing is left here that could be ended, and EVE may still have it.
  const again = await page();
  expect(again).not.toContain('bei EVE beendet');
  expect(again).toContain('Hier ist keine Freigabe mehr gespeichert');
  await renew(browser, MARA);
  const done = await page();
  expect(done).toContain('Alle Freigaben sind bei EVE beendet');
  expect(done).toContain('Meldest du diesen Charakter wieder an, gibst du bei EVE wieder alles frei. Was hier aus ist, bleibt aus.');
});

test('account B gets NOT_GRANTED for a character of account A', async () => {
  const { accountId } = await given(MARA);
  const other = await given(ALPHA);
  // Also when the token is in memory.
  await accessToken(sql, accountId, MARA, SKILLS);
  const count = eve.requests.length;
  await expect(accessToken(sql, other.accountId, MARA, SKILLS)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  await expect(accessToken(sql, accountId, MARA, FITS_READ)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  expect(eve.requests).toHaveLength(count);
});

test('a revoked or replaced token ends the one in memory at once', async () => {
  const { accountId } = await given(MARA);
  const first = await accessToken(sql, accountId, MARA, SKILLS);
  await given(MARA);
  expect(await accessToken(sql, accountId, MARA, SKILLS)).not.toBe(first);
  await sql.begin((tx) => takeToken(tx, MARA));
  await expect(accessToken(sql, accountId, MARA, SKILLS)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
});

const confirmedAt = async (characterId: number) =>
  (await sql<{ at: Date | null }[]>`select owner_confirmed_at as at from character where id = ${characterId}`)[0]?.at?.getTime() ?? null;
/** As if EVE had confirmed the owner a day ago. */
const ageOwner = () => sql`update character set owner_confirmed_at = now() - interval '25 hours'`;
const recently = async (characterId: number) => (await confirmedAt(characterId))! > Date.now() - 60_000;

test('every login, linking, renewal and refresh with the same owner confirms it', async () => {
  const browser = await app.loginAs(MARA);
  expect(await recently(MARA)).toBe(true);
  await link(browser, ALPHA);
  expect(await recently(ALPHA)).toBe(true);
  await ageOwner();
  await link(browser, ALPHA);
  expect([await recently(ALPHA), await recently(MARA)]).toEqual([true, false]);
  await renew(browser, MARA);
  expect(await recently(MARA)).toBe(true);
  await ageOwner();
  await app.loginAs(MARA);
  expect(await recently(MARA)).toBe(true);
  await ageOwner();
  const accountId = await accountOf(MARA);
  await accessToken(sql, accountId, MARA, SKILLS);
  expect(await recently(MARA)).toBe(true);
  // One from memory says nothing about now.
  await ageOwner();
  await accessToken(sql, accountId, MARA, SKILLS);
  expect(await recently(MARA)).toBe(false);
});

test('a login that is refused confirms nobody', async () => {
  const browser = await app.loginAs(MARA);
  await link(browser, ALPHA);
  await ageOwner();
  const thief = app.client();
  expect((await thief.fetch(await thief.callbackFor(ALPHA))).status).toBe(403);
  expect(await recently(ALPHA)).toBe(false);
});

test('the owner is confirmed without any permission group, and although a token is in memory', async () => {
  const { accountId } = await given(MARA, SCOPES);
  await accessToken(sql, accountId, MARA, SKILLS);
  await sql`update character set groups_off = ${Object.keys(GROUPS)}`;
  await ageOwner();
  const count = refreshes();
  expect(await Promise.all([confirmOwner(sql, accountId, MARA), confirmOwner(sql, accountId, MARA)])).toEqual([true, true]);
  expect(refreshes()).toBe(count + 1);
  expect(await recently(MARA)).toBe(true);
  // The new refresh token was kept.
  await getSso().refresh(await storedToken(MARA), async () => {});
});

test('another owner removes the character, and an account confirms only its own', async () => {
  const { accountId } = await given(MARA);
  const other = await given(ALPHA);
  await ageOwner();
  const count = refreshes();
  expect(await confirmOwner(sql, other.accountId, MARA)).toBe(false);
  expect(refreshes()).toBe(count);
  eve.sell(MARA, 'owner-buyer');
  expect(await confirmOwner(sql, accountId, MARA)).toBe(false);
  expect(await sql`select id from character`).toEqual([{ id: ALPHA }]);
  expect(await confirmOwner(sql, accountId, MARA)).toBe(false);
});

test('EVE being down leaves the old time, and it is not asked again for a minute', async () => {
  const { accountId } = await given(MARA);
  await ageOwner();
  const before = await confirmedAt(MARA);
  const repair = eve.fail(TOKEN, 503);
  const count = refreshes();
  try {
    await logged(async () => {
      for (let i = 0; i < 3; i++) expect(await confirmOwner(sql, accountId, MARA)).toBe(false);
    });
  } finally {
    repair();
  }
  expect(refreshes()).toBe(count + 1);
  expect(await confirmedAt(MARA)).toBe(before);
  // A character without a token has nothing to ask with.
  await sql.begin((tx) => takeToken(tx, MARA));
  expect(await confirmOwner(sql, accountId, MARA)).toBe(false);
  expect(await confirmedAt(MARA)).toBe(before);
});

test('the time of a confirmation is from before EVE was asked, and never goes back', async () => {
  eve.delayMs = 400;
  try {
    const login = app.loginAs(MARA);
    await vi.waitFor(() => expect(forms(TOKEN)).toHaveLength(1), { timeout: 10_000 });
    const loginAsked = Date.now();
    await login;
    expect(await confirmedAt(MARA)).toBeLessThanOrEqual(loginAsked);

    await ageOwner();
    const confirming = confirmOwner(sql, await accountOf(MARA), MARA);
    await vi.waitFor(() => expect(refreshes()).toBe(1));
    const asked = Date.now();
    expect(await confirming).toBe(true);
    expect(await recently(MARA)).toBe(true);
    expect(await confirmedAt(MARA)).toBeLessThanOrEqual(asked);
  } finally {
    eve.delayMs = 0;
  }
  await sql`update character set owner_confirmed_at = now() + interval '1 minute' where id = ${MARA}`;
  const newer = await confirmedAt(MARA);
  await confirmOwner(sql, await accountOf(MARA), MARA);
  expect(await confirmedAt(MARA)).toBe(newer);
});

test('a confirmation that cannot be stored does not cost the player the token', async () => {
  const { accountId } = await given(MARA);
  await ageOwner();
  await sql.begin(async (tx) => {
    // Lets the refresh pass, but no change of the character.
    await tx`select from character where id = ${MARA} for share`;
    expect(await accessToken(sql, accountId, MARA, SKILLS)).toEqual(expect.any(String));
    expect(await confirmOwner(sql, accountId, MARA)).toBe(false);
  });
  expect(await recently(MARA)).toBe(false);
  expect(await confirmOwner(sql, accountId, MARA)).toBe(true);
}, 30_000);

test('an answer about the old owner does not confirm the new one', async () => {
  const { accountId } = await given(MARA);
  await ageOwner();
  const before = await confirmedAt(MARA);
  eve.delayMs = 500;
  try {
    const confirming = confirmOwner(sql, accountId, MARA);
    await vi.waitFor(() => expect(refreshes()).toBe(1));
    await sql`update character set owner_hash = 'owner-buyer' where id = ${MARA}`;
    await confirming;
  } finally {
    eve.delayMs = 0;
  }
  expect(await confirmedAt(MARA)).toBe(before);
});

/** Runs the tool like an operator does. */
async function rotate(keys: { id: string; key: Buffer }[]): Promise<{ code: number; output: string }> {
  const child = spawn(process.execPath, ['tools/rotate-token-key.ts'], {
    env: { ...process.env, TOKEN_KEYS: keys.map(({ id, key }) => `${id}:${key.toString('base64')}`).join(',') },
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk));
  const [code] = await once(child, 'close');
  return { code, output };
}

test('after rotation old and new rows decrypt, and the old key can go', async () => {
  const [k1, k2] = [{ id: 'k1', key: K1 }, { id: 'k2', key: randomBytes(32) }];
  const { accountId } = await given(MARA);
  await given(ALPHA);
  await given(NEULING);
  const inMemory = await accessToken(sql, accountId, MARA, SKILLS);
  const plain = new Map<number, string>();
  for (const id of [MARA, ALPHA, NEULING]) plain.set(id, await storedToken(id));
  const fresh = encryptToken(plain.get(NEULING)!, NEULING, [k2, k1]);
  await sql`update character_token set ciphertext = ${fresh.ciphertext}, key_id = 'k2' where character_id = ${NEULING}`;
  const before = await rows();

  const { code, output } = await rotate([k2, k1]);
  expect({ code, output }).toEqual({ code: 0, output: 'active key: k2, re-encrypted: 2, still on another key: 0\n' });
  for (const secret of [...plain.values(), k2.key.toString('base64')]) expect(output).not.toContain(secret);
  const after = await rows();
  for (const [i, row] of after.entries()) {
    const id = row.character_id as number;
    expect(decryptToken({ ciphertext: row.ciphertext, keyId: row.key_id }, id, [k2])).toBe(plain.get(id));
    expect({ version: row.version, scopes: row.scopes }).toEqual({ version: before[i]!.version, scopes: before[i]!.scopes });
  }
  // The row that was new already was left alone.
  expect(after[2]).toEqual(before[2]);
  // The token is the same, so running servers go on without a refresh.
  expect(await accessToken(sql, accountId, MARA, SKILLS)).toBe(inMemory);
});

test('the rotation finishes the other rows and fails when one cannot be decrypted', async () => {
  const [k1, k2] = [{ id: 'k1', key: K1 }, { id: 'k2', key: randomBytes(32) }];
  await given(MARA);
  await given(ALPHA);
  await sql`update character_token set key_id = 'lost' where character_id = ${MARA}`;
  const [broken] = await rows();
  const { code, output } = await rotate([k2, k1]);
  expect({ code, output }).toEqual({ code: 1, output: 'active key: k2, re-encrypted: 1, still on another key: 1\n' });
  const [first, second] = await rows();
  expect(first).toEqual(broken);
  expect(second!.key_id).toBe('k2');
});

test('no page, log line or data dump contains a token', async () => {
  const browser = await app.loginAs(MARA);
  await link(browser, ALPHA);
  let pages = '';
  const tokens: string[] = [];
  const output = await logged(async () => {
    const accountId = await accountOf(MARA);
    tokens.push(await storedToken(MARA), await storedToken(ALPHA));
    for (const id of [MARA, ALPHA]) tokens.push(await accessToken(sql, accountId, id, SKILLS), await storedToken(id));
    pages += await crewPage(browser);

    let dump = '';
    for (const { name } of await sql`select tablename as name from pg_tables where schemaname = 'public'`) {
      for (const { line } of await sql`select t::text as line from ${sql(name)} t`) dump += `${line}\n`;
    }
    expect(dump).toContain('Mara Testpilot');

    // The broken answers of the fake repeat what was sent.
    const repairs = [eve.fail(REVOKE, 500), eve.fail(TOKEN, 500)];
    pages += await (await act(browser, 'endGrant', MARA)).text();
    pages += await (await post(browser, 'unlink', [['character', String(ALPHA)]])).text();
    pages += await (await browser.fetch(await renewCallback(browser, MARA))).text();
    for (const repair of repairs) repair();
    expect(revoked()).toHaveLength(2);

    expect(new Set(tokens).size).toBe(6);
    for (const token of tokens) {
      for (const text of [pages, dump, app.stderr(), app.stdout()]) {
        expect(text).not.toContain(token);
        expect(text).not.toContain(Buffer.from(token).toString('hex'));
      }
    }
  });
  for (const token of tokens) expect(output).not.toContain(token);
});
