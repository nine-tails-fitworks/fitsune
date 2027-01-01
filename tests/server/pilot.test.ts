import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { getSso } from '../../src/lib/server/auth/sso.ts';
import { endGrant, switchGroup, unlinkCharacter } from '../../src/lib/server/auth/characters.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { loadPilot } from '../../src/lib/server/pilot.ts';
import { GROUPS } from '../../src/lib/server/scopes.ts';
import { storeToken } from '../../src/lib/server/tokens.ts';
import { importFit } from '../../src/lib/sim/engine.ts';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { computeStats } from '../../src/lib/sim/stats.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER } from '../helpers.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const NEULING = 90000003;
const SKILLS_ROUTE = 'GET /characters/{id}/skills';
const IMPLANTS_ROUTE = 'GET /characters/{id}/implants';
const [SKILLS, IMPLANTS] = GROUPS.skills.scopes;
const HIM = [3300, 3327];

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
  Object.assign(eve.characters.find((c) => c.id === MARA)!, { implants: [9899, 9941] });
});

const esiCalls = () => eve.requests.filter((r) => r.route === SKILLS_ROUTE || r.route === IMPLANTS_ROUTE).length;
const accountOf = async (characterId: number) =>
  (await sql`select account_id from character where id = ${characterId}`)[0]?.account_id as string;
const expire = () => sql`update character_data set expires_at = now() - interval '1 second', fetched_at = fetched_at - interval '1 hour'`;
const data = () => sql`select * from character_data order by character_id, kind`;
const esiDown = () => {
  const repairs = [eve.fail(SKILLS_ROUTE, 503), eve.fail(IMPLANTS_ROUTE, 503)];
  return () => repairs.forEach((repair) => repair());
};

/** Logs the character in and stores a token of it. Gives the browser and the account. */
async function given(characterId: number, scopes: string[] = [SKILLS, IMPLANTS]) {
  const browser = await app.loginAs(characterId);
  const callback = await answerEve((await getSso().authorizeUrl('state', scopes)).href, characterId);
  const { refreshToken } = await getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
  expect(await storeToken(sql, characterId, { refreshToken: refreshToken! }, scopes)).toBe(true);
  return { browser, accountId: await accountOf(characterId) };
}

/** The button of pages without JavaScript. */
const refresh = (browser: Client) => browser.fetch('/crew?/refresh', { method: 'POST', body: new URLSearchParams() });
const crewPage = async (browser: Client) => (await browser.fetch('/crew')).text();

test('loads skills and implants', async () => {
  const { accountId } = await given(MARA);
  const pilot = await loadPilot(sql, accountId, MARA);
  expect(pilot).toMatchObject({ characterId: MARA, name: 'Mara Testpilot', implants: [9899, 9941], stale: false });
  expect(pilot!.skills).toEqual({ 3300: 5, 3327: 5, 3413: 5, 3426: 5 });
  expect(Date.now() - pilot!.fetchedAt.getTime()).toBeLessThan(10_000);
});

test('uses active, not trained levels', async () => {
  const { accountId } = await given(ALPHA);
  expect((await loadPilot(sql, accountId, ALPHA))!.skills).toEqual({ 3300: 3, 3327: 3 });
});

test('a skill missing in the answer counts as 0 in the calculation', async () => {
  const { sde } = initEngineFromFiles();
  const all5 = allSkills(sde, 5);
  const { accountId } = await given(ALPHA);
  const { skills } = (await loadPilot(sql, accountId, ALPHA))!;
  expect(Object.keys(skills).map(Number)).toEqual(HIM);
  const dps = (pilot: Record<number, number>) => computeStats(importFit(RIFTER, all5, pilot).fit).dps.total;
  expect(dps(skills)).toBe(dps({ ...allSkills(sde, 0), ...skills }));
  expect(dps(skills)).toBeLessThan(dps(all5));
});

test('asks again only after Expires', async () => {
  const { accountId } = await given(MARA);
  const first = await loadPilot(sql, accountId, MARA);
  expect(esiCalls()).toBe(2);
  expect(await loadPilot(sql, accountId, MARA)).toEqual(first);
  expect(await loadPilot(sql, accountId, MARA, true)).toEqual(first);
  expect(esiCalls()).toBe(2);

  await expire();
  const again = await loadPilot(sql, accountId, MARA);
  expect(esiCalls()).toBe(4);
  // 304: the data stays and counts as fetched now.
  expect(again!.skills).toEqual(first!.skills);
  expect(again!.implants).toEqual(first!.implants);
  expect(again!.fetchedAt.getTime()).toBeGreaterThanOrEqual(first!.fetchedAt.getTime());
  expect(eve.requests.filter((r) => r.route === SKILLS_ROUTE).at(-1)!.headers['if-none-match']).toBeDefined();

  await expire();
  eve.characters.find((c) => c.id === MARA)!.implants = [9899];
  expect((await loadPilot(sql, accountId, MARA))!.implants).toEqual([9899]);
});

test('without refresh only stored data is read', async () => {
  const { accountId } = await given(MARA);
  expect(await loadPilot(sql, accountId, MARA, false)).toBeNull();
  expect(eve.requests.filter((r) => r.route === 'POST /v2/oauth/token' && r.body.includes('refresh_token'))).toHaveLength(0);
  await loadPilot(sql, accountId, MARA);
  await expire();
  eve.requests.length = 0;
  expect(await loadPilot(sql, accountId, MARA, false)).toMatchObject({ stale: false });
  expect(eve.requests).toHaveLength(0);
});

test('an outage gives the last data marked as stale', async () => {
  const { accountId } = await given(MARA);
  const first = (await loadPilot(sql, accountId, MARA))!;
  await expire();
  const before = await data();
  const repair = esiDown();
  try {
    const pilot = await loadPilot(sql, accountId, MARA);
    expect(pilot).toMatchObject({ skills: first.skills, implants: first.implants, stale: true });
    expect(pilot!.fetchedAt.getTime()).toBeLessThan(first.fetchedAt.getTime());
  } finally {
    repair();
  }
  expect(await data()).toEqual(before);
});

test('one failing half marks the whole pilot as stale, with the older time', async () => {
  const { accountId } = await given(MARA);
  await loadPilot(sql, accountId, MARA);
  await expire();
  const repair = eve.fail(IMPLANTS_ROUTE, 503);
  try {
    const pilot = (await loadPilot(sql, accountId, MARA))!;
    expect(pilot.stale).toBe(true);
    expect(Date.now() - pilot.fetchedAt.getTime()).toBeGreaterThan(3_000_000);
  } finally {
    repair();
  }
});

test('nothing stored and EVE not reachable is an error, also with only one half', async () => {
  const { accountId } = await given(MARA);
  let repair = eve.fail(IMPLANTS_ROUTE, 503);
  await expect(loadPilot(sql, accountId, MARA)).rejects.toMatchObject({ name: 'EsiError', code: 'UNAVAILABLE' });
  expect(await loadPilot(sql, accountId, MARA, false)).toBeNull();
  repair();
  await sql`delete from character_data`;
  await sql`update character_token set updated_at = now()`;
  repair = eve.fail('POST /v2/oauth/token', 503);
  try {
    await expect(loadPilot(sql, accountId, MARA)).rejects.toMatchObject({ name: 'TokenError', code: 'UNAVAILABLE' });
  } finally {
    repair();
  }
});

test('an answer that does not match the schema is refused and the old data stays', async () => {
  const { accountId } = await given(MARA);
  const first = (await loadPilot(sql, accountId, MARA))!;
  await expire();
  const before = await data();
  eve.characters.find((c) => c.id === MARA)!.implants = ['no id' as unknown as number];
  const repair = eve.fail(SKILLS_ROUTE, 503);
  try {
    expect(await loadPilot(sql, accountId, MARA)).toMatchObject({ implants: first.implants, stale: true });
  } finally {
    repair();
  }
  expect(await data()).toEqual(before);
});

test('without permission there is no pilot data', async () => {
  await app.loginAs(MARA);
  await sql`delete from character_token`;
  expect(await loadPilot(sql, await accountOf(MARA), MARA)).toBeNull();
  const { accountId } = await given(ALPHA, [...GROUPS.fitsRead.scopes]);
  expect(await loadPilot(sql, accountId, ALPHA)).toBeNull();
  expect(esiCalls()).toBe(0);
});

test('a grant that ended leaves the stored data as stale', async () => {
  const { accountId } = await given(MARA);
  const first = (await loadPilot(sql, accountId, MARA))!;
  await sql`delete from character_token`;
  eve.requests.length = 0;
  for (const refreshing of [true, false]) {
    expect(await loadPilot(sql, accountId, MARA, refreshing)).toMatchObject({ skills: first.skills, stale: true });
  }
  expect(eve.requests).toHaveLength(0);
});

test('account B gets nothing for a character of account A', async () => {
  const { accountId } = await given(MARA);
  await loadPilot(sql, accountId, MARA);
  const { accountId: other } = await given(NEULING);
  eve.requests.length = 0;
  for (const refreshing of [true, false]) expect(await loadPilot(sql, other, MARA, refreshing)).toBeNull();
  expect(eve.requests).toHaveLength(0);
});

/** Runs `change` while the skills answer of EVE is on its way. */
async function during(change: () => Promise<unknown>, load: () => Promise<unknown>): Promise<unknown> {
  const real = globalThis.fetch;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = await real(input, init);
    if (String(input).endsWith('/skills')) await change();
    return response;
  });
  try {
    return await load();
  } finally {
    spy.mockRestore();
  }
}

test.each(['switching off', 'ending the grant', 'unlinking'])('%s while the answer is on its way brings no data back', async (how) => {
  const { browser, accountId } = await given(MARA);
  // Unlinking needs a character that is not the main.
  const start = await browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() });
  await browser.fetch(await answerEve(start.headers.get('location')!, ALPHA));
  const callback = await answerEve((await getSso().authorizeUrl('state', [SKILLS, IMPLANTS])).href, ALPHA);
  const { refreshToken } = await getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
  await storeToken(sql, ALPHA, { refreshToken: refreshToken! }, [SKILLS, IMPLANTS]);

  let done = false;
  const change = async () => {
    done = !!(how === 'unlinking'
      ? await unlinkCharacter(sql, accountId, ALPHA)
      : how === 'switching off'
        ? await switchGroup(sql, accountId, ALPHA, 'skills', false)
        : await endGrant(sql, accountId, ALPHA));
  };
  expect(await during(change, () => loadPilot(sql, accountId, ALPHA))).toBeNull();
  expect(done).toBe(true);
  expect(await data()).toHaveLength(0);
});

test('the crew page shows the skills with time and age, and reads only what is stored', async () => {
  const { browser, accountId } = await given(MARA);
  const empty = await crewPage(browser);
  expect(empty).toContain('Noch kein Skillstand geladen');
  expect(empty).toContain('Skills laden');
  expect(esiCalls()).toBe(0);

  const response = await refresh(browser);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('so aktuell, wie EVE sie herausgibt');
  expect(esiCalls()).toBe(2);
  await sql`update character_data set fetched_at = '2026-03-01T13:05:00Z', expires_at = now()`;
  const page = await crewPage(browser);
  expect(page).toContain('4 Skills, 2 Implantate');
  expect(page).toContain('01.03.2026, 13:05 UTC');
  expect(page).toMatch(/vor \d+ Tagen/);
  expect(page).not.toContain('veraltet');
  expect(esiCalls()).toBe(2);

  await sql`delete from character_token`;
  expect(await crewPage(browser)).toContain('veraltet');
  expect(await loadPilot(sql, accountId, MARA, false)).toMatchObject({ stale: true });
});

test('a failed refresh names the character and shows the last state', async () => {
  const { browser } = await given(MARA);
  await refresh(browser);
  await expire();
  // With a new token and a new login, because a try rests for a minute.
  await given(MARA);
  const repair = esiDown();
  try {
    const body = await (await refresh(browser)).text();
    expect(body).toContain('Nicht aktualisiert: Mara Testpilot.');
    expect(body).toContain('4 Skills, 2 Implantate');
  } finally {
    repair();
  }
});

test('the refresh button is limited to 10 clicks a minute per account', async () => {
  const { browser } = await given(MARA);
  for (let i = 0; i < 10; i++) expect((await refresh(browser)).status).toBe(200);
  const response = await refresh(browser);
  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBe('60');
  // Ten clicks, one request each for skills and implants.
  expect(esiCalls()).toBe(2);
  const { browser: other } = await given(ALPHA);
  expect((await refresh(other)).status).toBe(200);
});

test('the page gets the stored skills and implants of an own character, and EVE is not asked', async () => {
  const mara = await app.loginAs(MARA);
  await sql`delete from character_token`;
  const missing = await mara.fetch(`/pilot/${MARA}`, { headers: { accept: 'application/json' } });
  expect(missing.status).toBe(404);
  await sql`insert into character_data (character_id, kind, data, fetched_at, expires_at) values
    (${MARA}, 'skills', '{"3300": 5}', '2026-01-02T03:04:05Z', now()), (${MARA}, 'implants', '[20121]', now(), now())`;
  const response = await mara.fetch(`/pilot/${MARA}`);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  // Without a grant nothing newer can come.
  expect(await response.json()).toEqual({
    name: 'Mara Testpilot', skills: { 3300: 5 }, implants: [20121], clones: [], fetchedAt: '2026-01-02T03:04:05.000Z', stale: true,
  });
  expect(esiCalls()).toBe(0);

  const alpha = await app.loginAs(ALPHA);
  const answers = await Promise.all(
    [String(MARA), '90999999', 'x', '-1'].map(async (id) => {
      const answer = await alpha.fetch(`/pilot/${id}`, { headers: { accept: 'application/json' } });
      return [answer.status, await answer.text()];
    }),
  );
  expect(new Set(answers.map(String)).size).toBe(1);
  expect(answers[0]).toEqual([404, await missing.text()]);
  expect((await app.client().fetch(`/pilot/${MARA}`)).status).toBe(303);
});
