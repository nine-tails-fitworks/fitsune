import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { endGrant, switchGroup, unlinkCharacter } from '../../src/lib/server/auth/characters.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { expedite, pilotState, syncAccount } from '../../src/lib/server/sync.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const NEULING = 90000003;
const SKILLS_ROUTE = 'GET /characters/{id}/skills';
const IMPLANTS_ROUTE = 'GET /characters/{id}/implants';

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
  eve.requests.length = 0;
  for (const [id, owner] of [[MARA, 'owner-mara'], [ALPHA, 'owner-alpha'], [NEULING, 'owner-neuling']] as const) {
    eve.characters.find((c) => c.id === id)!.owner = owner;
    // What this process remembers of an earlier test. In the app a login does this.
    expedite(id);
  }
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const accountOf = async (characterId: number) =>
  (await sql`select account_id from character where id = ${characterId}`)[0]?.account_id as string;
async function link(browser: Client, characterId: number): Promise<void> {
  const start = await browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() });
  expect((await browser.fetch(await answerEve(start.headers.get('location')!, characterId))).status).toBe(303);
}
/** Mara as main with Alpha and Neuling. */
async function crew() {
  const browser = await app.loginAs(MARA);
  await link(browser, ALPHA);
  await link(browser, NEULING);
  return { browser, accountId: await accountOf(MARA) };
}
const asked = () => eve.requests.filter(({ route }) => route === SKILLS_ROUTE || route === IMPLANTS_ROUTE);
const stored = async () => (await sql`select distinct character_id as id from character_data order by id`).map(({ id }) => id as number);
const expire = () => sql`update character_data set expires_at = now(), fetched_at = fetched_at - interval '1 hour'`;
const later = (ms: number) => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms });
const post = (browser: Client) => browser.fetch('/sync', { method: 'POST' });

test('the browser gets every character up to date with one request, and opening a page asks EVE for nothing', async () => {
  const { browser } = await crew();
  eve.requests.length = 0;
  for (const path of ['/', '/crew', '/werkbank']) expect((await browser.fetch(path)).status).toBe(200);
  expect(eve.requests).toEqual([]);

  const response = await post(browser);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  const answer = await response.json();
  expect(answer).toEqual({ stamp: expect.any(String), at: expect.any(String), failed: false, more: false, behind: false });
  expect(JSON.stringify(answer)).not.toMatch(/Testpilot|9000000|esi-/);
  expect(await stored()).toEqual([MARA, ALPHA, NEULING]);
  expect(asked()).toHaveLength(6);
  // Nothing is due.
  expect(await (await post(browser)).json()).toEqual(answer);
  expect(asked()).toHaveLength(6);
});

test('a guest and another page get nothing', async () => {
  expect((await post(app.client())).status).toBe(303);
  const browser = await app.loginAs(MARA);
  const foreign = await browser.fetch('/sync', { method: 'POST', headers: { origin: 'https://evil.invalid' } });
  expect(foreign.status).toBe(403);
  expect((await browser.fetch('/sync')).status).toBe(405);
  expect(asked()).toEqual([]);
});

test('only the own characters are fetched', async () => {
  await app.loginAs(MARA);
  await app.loginAs(ALPHA);
  await syncAccount(sql, await accountOf(MARA));
  expect(await stored()).toEqual([MARA]);
});

/** Runs `work` and gives the characters whose skills were asked for, in order, and how many of them at most at once. */
async function watched(work: () => Promise<unknown>) {
  const order: number[] = [];
  let [running, most] = [0, 0];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const id = Number(/characters\/(\d+)\/skills/.exec(String(input))?.[1]);
    if (id) {
      order.push(id);
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    try {
      return await real(input, init);
    } finally {
      if (id) running--;
    }
  });
  await work();
  return { order, most };
}

test('the main comes first', async () => {
  const { accountId } = await crew();
  const { order } = await watched(() => syncAccount(sql, accountId));
  expect(order).toHaveLength(3);
  expect(order[0]).toBe(MARA);
});

test('all accounts together leave places for refreshing tokens to everybody else', async () => {
  const accounts: string[] = [];
  for (const id of [MARA, ALPHA, NEULING]) {
    await app.loginAs(id);
    accounts.push(await accountOf(id));
  }
  const { order, most } = await watched(() => Promise.all(accounts.map((accountId) => syncAccount(sql, accountId))));
  expect(order).toHaveLength(3);
  expect(most).toBeLessThanOrEqual(2);
});

test('the time shown is that of the oldest skills, and nothing is called up to date while something is due', async () => {
  const { browser, accountId } = await crew();
  await syncAccount(sql, accountId);
  const [old] = await sql`update character_data set fetched_at = now() - interval '3 hours' where character_id = ${ALPHA} and kind = 'skills' returning fetched_at`;
  expect(await (await post(browser)).json()).toMatchObject({ at: (old!.fetched_at as Date).toISOString(), failed: false, more: false });
  // EVE has ended the grant, so these stay old.
  await sql`delete from character_token where character_id = ${ALPHA}`;
  expect(await (await post(browser)).json()).toMatchObject({ failed: true, more: false });
});

test('two tabs at once share the work', async () => {
  const { accountId } = await crew();
  const [one, two] = await Promise.all([syncAccount(sql, accountId), syncAccount(sql, accountId)]);
  expect(one).toEqual(two);
  expect(asked()).toHaveLength(6);
});

test('one that fails does not stop the others and rests for a minute', async () => {
  const { accountId } = await crew();
  await sql`update character_token set key_id = 'lost' where character_id = ${MARA}`;
  expect(await syncAccount(sql, accountId)).toMatchObject({ failed: ['Mara Testpilot'], more: false });
  expect(await stored()).toEqual([ALPHA, NEULING]);
  await sql`update character_token set key_id = 'k1' where character_id = ${MARA}`;
  // Still named, but not tried.
  expect(await syncAccount(sql, accountId)).toMatchObject({ failed: ['Mara Testpilot'] });
  expect(await stored()).toEqual([ALPHA, NEULING]);
  later(61_000);
  expect(await syncAccount(sql, accountId)).toMatchObject({ failed: [] });
  expect(await stored()).toEqual([MARA, ALPHA, NEULING]);
});

test('without EVE the last state stays with its time, and nobody asks again at once', async () => {
  const { accountId } = await crew();
  await syncAccount(sql, accountId);
  await expire();
  const before = await pilotState(sql, accountId);
  later(61_000);
  const repairs = [SKILLS_ROUTE, IMPLANTS_ROUTE, 'GET /characters/{id}/clones'].map((route) => eve.fail(route, 503));
  try {
    eve.requests.length = 0;
    const result = await syncAccount(sql, accountId);
    expect(result).toMatchObject({ ...before, more: false });
    expect(result.failed).toHaveLength(3);
    const count = eve.requests.length;
    await syncAccount(sql, accountId);
    expect(eve.requests).toHaveLength(count);
  } finally {
    repairs.forEach((repair) => repair());
  }
});

test.each(['never fetched', 'expired'])('an account with many characters gets them in turns: %s', async (state) => {
  const browser = await app.loginAs(MARA);
  // Others each time, because this process remembers the last try.
  const from = state === 'expired' ? 93000000 : 92000000;
  const accountId = await accountOf(MARA);
  // Eleven more whose token cannot be read, so none of them reaches EVE.
  await sql`insert into character (id, account_id, name, owner_hash) select ${from} + n, ${accountId}, 'Alt', 'o' from generate_series(1, 11) n`;
  await sql`insert into character_token (character_id, ciphertext, key_id, scopes)
    select character.id, 'x', 'lost', scopes from character, character_token where character.id > ${from}`;
  if (state === 'expired') {
    await sql`insert into character_data (character_id, kind, data, expires_at)
      select id, kind, '{}', now() from character, unnest(array['skills', 'implants']) kind where id > ${from}`;
  }
  const first = await syncAccount(sql, accountId);
  expect([first.failed.length, first.more, first.behind]).toEqual([9, state === 'never fetched', true]);
  later(61_000);
  expect(await syncAccount(sql, accountId)).toMatchObject({ more: false, behind: false });
  expect((await post(browser)).status).toBe(200);
});

test('an open tab comes to rest when every character was loaded once, however soon that is old', async () => {
  const from = 96000000;
  const known = eve.characters.length;
  try {
    for (let n = 0; n < 32; n++) eve.characters.push({ ...eve.characters[0]!, id: from + n, name: `Alt ${n}`, owner: `owner-many-${n}` });
    const browser = await app.loginAs(from);
    for (let n = 1; n < 32; n++) await link(browser, from + n);
    const accountId = await accountOf(from);
    // In the past, so that for the database everything is old as soon as it has come: worse than the 2 minutes EVE names.
    later(-20 * 60_000);
    let rounds = 0;
    let result;
    do {
      result = await syncAccount(sql, accountId);
      expect(result.failed).toEqual([]);
      later(61_000);
    } while (++rounds < 8 && result.more);
    expect([rounds, result.more, result.behind]).toEqual([4, false, true]);
    expect(await stored()).toHaveLength(32);

    // Without scripts the page may not call that up to date either.
    const html = await (await browser.fetch('/crew?/refresh', { method: 'POST', body: new URLSearchParams() })).text();
    expect(html).not.toContain('so aktuell, wie EVE sie herausgibt');
    expect(html).toContain('Noch nicht alle Charaktere waren an der Reihe. Versuche es in 1 Minute noch einmal.');
  } finally {
    eve.characters.length = known;
  }
}, 60_000);

test('a group that is switched off is not asked for, and comes back at once when it is switched on', async () => {
  const { accountId } = await crew();
  await switchGroup(sql, accountId, MARA, 'skills', false);
  const { stamp } = await syncAccount(sql, accountId);
  expect(await stored()).toEqual([ALPHA, NEULING]);
  await switchGroup(sql, accountId, ALPHA, 'skills', false);
  expect(await stored()).toEqual([NEULING]);
  await switchGroup(sql, accountId, ALPHA, 'skills', true);
  await switchGroup(sql, accountId, MARA, 'skills', true);
  expect((await syncAccount(sql, accountId)).stamp).not.toBe(stamp);
  expect(await stored()).toEqual([MARA, ALPHA, NEULING]);
});

test.each([
  ['switching off', (accountId: string) => switchGroup(sql, accountId, ALPHA, 'skills', false)],
  ['ending the grant', (accountId: string) => endGrant(sql, accountId, ALPHA)],
  ['unlinking', (accountId: string) => unlinkCharacter(sql, accountId, ALPHA)],
])('%s during a sync wins, and the others get their data', async (_, change) => {
  const { accountId } = await crew();
  const real = globalThis.fetch;
  let changed = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = await real(input, init);
    if (String(input).endsWith(`/${ALPHA}/skills`)) changed = !!(await change(accountId));
    return response;
  });
  await syncAccount(sql, accountId);
  expect(changed).toBe(true);
  expect(await stored()).toEqual([MARA, NEULING]);
});

test('a sold character leaves the account during a sync, and the others get their data', async () => {
  const { accountId } = await crew();
  eve.characters.find((c) => c.id === ALPHA)!.owner = 'owner-buyer';
  await syncAccount(sql, accountId);
  expect(await stored()).toEqual([MARA, NEULING]);
  expect(await accountOf(ALPHA)).toBeUndefined();
});

test('the fittings get the fits of an own character only', async () => {
  const mara = await app.loginAs(MARA);
  const alpha = await app.loginAs(ALPHA);
  const get = (browser: Client, id: string | number) => browser.fetch(`/pilot/${id}/fits`, { headers: { accept: 'application/json' } });
  expect(await (await get(mara, MARA)).json()).toEqual({ characterId: MARA, name: 'Mara Testpilot', fits: [], message: null });
  const answers = await Promise.all([MARA, 90999999, 'x'].map(async (id) => {
    const response = await get(alpha, id);
    return [response.status, await response.text()];
  }));
  expect(new Set(answers.map(String)).size).toBe(1);
  expect(answers[0]![0]).toBe(404);
  expect((await get(app.client(), MARA)).status).toBe(303);

  await switchGroup(sql, await accountOf(MARA), MARA, 'fitsRead', false);
  eve.requests.length = 0;
  expect(await (await get(mara, MARA)).json()).toMatchObject({ fits: [], message: expect.stringContaining('ausgeschaltet') });
  expect(eve.requests).toEqual([]);
});
