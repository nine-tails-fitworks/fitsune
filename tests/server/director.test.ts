import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Sql } from '../../src/lib/server/db.ts';
import { SCOPES } from '../../src/lib/server/scopes.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { contents, testDatabase, type TestDatabase } from './database.ts';
import { answerEve } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const EMIL = 90000005;
const [NIGHT, FOREIGN, NPC] = [98000001, 98000003, 1000001];
const ALLIANCE = 99000001;
const ROLES = 'GET /characters/{id}/roles';
const TOKEN = 'POST /v2/oauth/token';
const HOUR = 3_600_000;

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let known: string;
let lines: string[];
let facts: typeof import('../../src/lib/server/rooms/affiliation.ts');
let director: typeof import('../../src/lib/server/rooms/director.ts');
let tokens: typeof import('../../src/lib/server/tokens.ts');
let crew: typeof import('../../src/lib/server/auth/characters.ts');
let sso: typeof import('../../src/lib/server/auth/sso.ts');
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  known = JSON.stringify([eve.characters, eve.corporations]);
  for (const [name, value] of Object.entries({
    ORIGIN: 'http://127.0.0.1:1',
    DATABASE_URL: database.url,
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    EVE_SSO_URL: eve.url,
    EVE_ESI_URL: eve.url,
  })) vi.stubEnv(name, value);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
  await eve?.stop();
});
beforeEach(async () => {
  await sql`delete from account`;
  await sql`delete from eve_group`;
  for (const [i, list] of [eve.characters, eve.corporations].entries()) list.splice(0, Infinity, ...(JSON.parse(known) as never[][])[i]!);
  for (const name of Object.keys(eve.esiHeaders)) delete eve.esiHeaders[name];
  eve.delayMs = 0;
  // Fresh copies have no pauses and no tokens.
  vi.resetModules();
  facts = await import('../../src/lib/server/rooms/affiliation.ts');
  director = await import('../../src/lib/server/rooms/director.ts');
  tokens = await import('../../src/lib/server/tokens.ts');
  crew = await import('../../src/lib/server/auth/characters.ts');
  sso = await import('../../src/lib/server/auth/sso.ts');
  lines = [];
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
  eve.requests.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** An account of its own for these characters, each with a token. Gives its id. */
async function linked(...ids: number[]): Promise<string> {
  const accountId = (await sql`insert into account default values returning id`)[0]!.id as string;
  for (const id of ids) {
    const { name, owner } = eve.characters.find((one) => one.id === id)!;
    await sql`insert into character (id, account_id, name, owner_hash) values (${id}, ${accountId}, ${name}, ${owner})`;
    const callback = await answerEve((await sso.getSso().authorizeUrl('state', SCOPES)).href, id);
    const { refreshToken } = await sso.getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
    await tokens.storeToken(sql, id, { refreshToken: refreshToken! }, SCOPES);
  }
  eve.requests.length = 0;
  return accountId;
}
/** What EVE says about the role. Never a proof. */
const roleOf = async (id: number): Promise<boolean | undefined> => {
  const [row] = await sql`select data->>'since' as since from character_data where character_id = ${id} and kind = 'director'`;
  return row && row.since !== null;
};
const provenIn = async (id: number) => (await sql`select corporation_id from (${director.provenDirectors(sql)}) proven where character_id = ${id}`)[0]?.corporation_id as number | undefined;
const expire = () => sql`update character_data set expires_at = now() - interval '1 second'`;
/** As if everything had happened earlier. */
const later = async (by = '2 hours') => {
  await sql`update character set affiliation_checked_at = affiliation_checked_at - ${by}::interval, corporation_since = corporation_since - ${by}::interval,
    owner_confirmed_at = owner_confirmed_at - ${by}::interval`;
  await sql`update character_data set expires_at = expires_at - ${by}::interval, fetched_at = fetched_at - ${by}::interval,
    data = case when data->>'since' is null then data else jsonb_build_object('since', (data->>'since')::timestamptz - ${by}::interval) end`;
  await sql`update eve_group set checked_at = checked_at - ${by}::interval`;
};
/** Moves only the clock of this process, so that a call that has failed is sent again. */
const afterRest = () => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
const count = (route: string) => eve.requests.filter((request) => request.route === route).length;
const of = async (id: number) =>
  (await sql<{ corporation: number | null; since: Date | null; at: Date | null; owner: Date | null }[]>`
    select corporation_id as corporation, corporation_since as since, affiliation_checked_at as at, owner_confirmed_at as owner from character where id = ${id}`)[0]!;

test('only the own token proves a director', async () => {
  const [mine, other] = [await linked(EMIL, MARA), await linked(ALPHA)];
  await facts.checkAffiliations(sql, [EMIL, MARA]);
  await director.checkDirector(sql, other, EMIL);
  expect([await roleOf(EMIL), count(ROLES), count(TOKEN)]).toEqual([undefined, 0, 0]);
  await director.checkDirector(sql, mine, EMIL);
  await director.checkDirector(sql, mine, MARA);
  expect([await roleOf(EMIL), await roleOf(MARA)]).toEqual([true, false]);
  // Known for an hour.
  await director.checkDirector(sql, mine, EMIL);
  expect(count(ROLES)).toBe(2);
  // The CEO takes the role away.
  eve.characters.find(({ id }) => id === EMIL)!.director = false;
  await expire();
  await director.checkDirector(sql, mine, EMIL);
  expect(await roleOf(EMIL)).toBe(false);
});

test('without a known corporation there is nothing to be a director of', async () => {
  const accountId = await linked(EMIL);
  await director.checkDirector(sql, accountId, EMIL);
  expect([await roleOf(EMIL), count(ROLES)]).toEqual([undefined, 0]);
});

test('switching off Corporation deletes the fact at once, also while EVE answers', async () => {
  const accountId = await linked(EMIL);
  await facts.checkAffiliations(sql, [EMIL]);
  await director.checkDirector(sql, accountId, EMIL);
  expect(await roleOf(EMIL)).toBe(true);
  await crew.switchGroup(sql, accountId, EMIL, 'corporation', false);
  expect(await roleOf(EMIL)).toBeUndefined();
  await director.checkDirector(sql, accountId, EMIL);
  expect([await roleOf(EMIL), count(ROLES)]).toEqual([undefined, 1]);

  await crew.switchGroup(sql, accountId, EMIL, 'corporation', true);
  eve.delayMs = 300;
  const checking = director.checkDirector(sql, accountId, EMIL);
  await vi.waitFor(() => expect(count(ROLES)).toBe(2));
  await crew.switchGroup(sql, accountId, EMIL, 'corporation', false);
  await checking;
  expect(await roleOf(EMIL)).toBeUndefined();
});

test.each([
  [403, undefined],
  [500, true],
  [420, true],
  [200, true],
])('an answer with status %i leaves the fact %s', async (status, left) => {
  const accountId = await linked(EMIL);
  await facts.checkAffiliations(sql, [EMIL]);
  await director.checkDirector(sql, accountId, EMIL);
  await expire();
  const repair = eve.fail(ROLES, status);
  await director.checkDirector(sql, accountId, EMIL);
  repair();
  expect(await roleOf(EMIL)).toBe(left);
});

test('an answer without any roles in it is none', async () => {
  const accountId = await linked(EMIL);
  await facts.checkAffiliations(sql, [EMIL]);
  await director.checkDirector(sql, accountId, EMIL);
  await expire();
  const { fetch } = globalThis;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => (String(url).endsWith('/roles') ? Response.json({ error: 'x' }) : fetch(url, init)));
  await director.checkDirector(sql, accountId, EMIL);
  expect(await roleOf(EMIL)).toBe(true);
});

test('a grant that EVE has ended ends the fact, an outage of its login does not', async () => {
  const accountId = await linked(EMIL);
  await facts.checkAffiliations(sql, [EMIL]);
  await director.checkDirector(sql, accountId, EMIL);
  await expire();
  // A new row, so that the token in memory is not used.
  await sql`update character_token set updated_at = clock_timestamp()`;
  const repair = eve.fail(TOKEN, 503);
  await director.checkDirector(sql, accountId, EMIL);
  repair();
  expect(await roleOf(EMIL)).toBe(true);
  afterRest();
  const [row] = await sql`select ciphertext, key_id as "keyId" from character_token`;
  await sso.getSso().revoke(tokens.decryptToken(row as never, EMIL, [{ id: 'k1', key: Buffer.alloc(32, 7) }]));
  await director.checkDirector(sql, accountId, EMIL);
  expect(await roleOf(EMIL)).toBeUndefined();
});

test('a role from before the change of corporation does not count in the new one', async () => {
  const accountId = await linked(EMIL);
  await facts.checkAffiliations(sql, [EMIL]);
  await director.checkDirector(sql, accountId, EMIL);
  await later();
  eve.move(EMIL, FOREIGN);
  // ESI still has the roles of 30 minutes ago.
  eve.characters.find(({ id }) => id === EMIL)!.director = true;
  eve.esiHeaders.expires = new Date(Date.now() + HOUR / 2).toUTCString();
  await facts.checkAffiliations(sql, [EMIL]);
  expect(await roleOf(EMIL)).toBeUndefined();
  await director.checkDirector(sql, accountId, EMIL);
  expect(await roleOf(EMIL)).toBe(false);
  // The next answer is newer than the change.
  await expire();
  delete eve.esiHeaders.expires;
  await director.checkDirector(sql, accountId, EMIL);
  expect(await roleOf(EMIL)).toBe(true);
});

test('a change of corporation that is seen while EVE answers about the roles wins', async () => {
  const accountId = await linked(EMIL);
  await facts.checkAffiliations(sql, [EMIL]);
  await sql`update character set corporation_since = now() - interval '2 hours'`;
  // Before the change by more than the second that Expires leaves open.
  eve.esiHeaders.expires = new Date(Date.now() + HOUR - 3000).toUTCString();
  eve.delayMs = 300;
  const checking = director.checkDirector(sql, accountId, EMIL);
  await vi.waitFor(() => expect(count(ROLES)).toBe(1));
  await sql.begin((tx) => facts.applyAffiliation(tx, EMIL, { corporationId: FOREIGN, allianceId: null }));
  await checking;
  expect(await roleOf(EMIL)).toBe(false);
});

test('no other role is stored or logged', async () => {
  const accountId = await linked(EMIL);
  await facts.checkAffiliations(sql, [EMIL]);
  await director.checkDirector(sql, accountId, EMIL);
  await expire();
  const repair = eve.fail(ROLES, 500);
  await director.checkDirector(sql, accountId, EMIL);
  repair();
  expect(await sql`select data, etag from character_data`).toEqual([{ data: { since: expect.any(String) }, etag: null }]);
  expect(JSON.stringify(await contents(sql))).not.toContain('Hangar');
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.join()).not.toMatch(/Hangar|Director|Emil|9000000|9800000/);
});

test('all facts that are due come at once, and only for characters of the account', async () => {
  const accountId = await linked(EMIL, MARA);
  await linked(ALPHA);
  await facts.refreshFacts(sql, accountId, [EMIL, MARA, ALPHA], 10_000);
  expect(await of(EMIL)).toMatchObject({ corporation: NIGHT, owner: expect.any(Date) });
  expect(await of(ALPHA)).toMatchObject({ corporation: null, owner: null });
  expect([await roleOf(EMIL), await roleOf(MARA)]).toEqual([true, false]);
  expect(await sql`select kind, eve_id from eve_group order by kind`).toEqual([{ kind: 'alliance', eve_id: ALLIANCE }, { kind: 'corporation', eve_id: NIGHT }]);
  // One refresh a character, also for its roles.
  expect(count(TOKEN)).toBe(2);
  const asked = eve.requests.length;
  await facts.refreshFacts(sql, accountId, [EMIL, MARA], 10_000);
  expect(eve.requests).toHaveLength(asked);
});

test('a confirmation from before the change of corporation is not a new one', async () => {
  const accountId = await linked(EMIL);
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  await later();
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  // Two hours old, and the corporation is the same.
  expect(count(TOKEN)).toBe(1);
  await later();
  eve.move(EMIL, FOREIGN);
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  expect(count(TOKEN)).toBe(2);
  const { owner, since } = await of(EMIL);
  expect(owner!.getTime()).toBeGreaterThan(since!.getTime());
  // After a day it is due without a change, too.
  await sql`update character set owner_confirmed_at = now() - interval '25 hours', corporation_since = now() - interval '30 hours'`;
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  expect(count(TOKEN)).toBe(3);
});

test('a sold character leaves the account when its facts are asked for', async () => {
  const accountId = await linked(EMIL, MARA);
  await facts.refreshFacts(sql, accountId, [EMIL, MARA], 10_000);
  await later();
  eve.sell(EMIL, 'owner-buyer');
  await facts.refreshFacts(sql, accountId, [EMIL, MARA], 10_000);
  expect(await sql`select id from character`).toEqual([{ id: MARA }]);
  expect(eve.characters.find(({ id }) => id === EMIL)!.corporation).toBe(NPC);
});

test('while EVE is down or hangs the facts stay, and nobody waits longer than asked', async () => {
  const accountId = await linked(EMIL);
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  await later();
  await sql`update character set owner_confirmed_at = now() - interval '25 hours'`;
  // When the last call about it alone failed is no fact.
  const stored = async () => (await sql`update character set affiliation_failed_at = null, affiliation_failures = 0`, contents(sql));
  const before = await stored();
  const routes = ['POST /characters/affiliation', 'GET /corporations/{id}', 'GET /alliances/{id}', ROLES, TOKEN];
  for (const status of [500, 0]) {
    afterRest();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(800));
    const repairs = routes.map((route) => eve.fail(route, status));
    const start = performance.now();
    await facts.refreshFacts(sql, accountId, [EMIL], 300);
    expect(performance.now() - start).toBeLessThan(700);
    // Until the work behind it has ended.
    await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
    repairs.forEach((repair) => repair());
    expect(await stored()).toEqual(before);
  }
});

const makeDirector = (id: number, director = true) => void (eve.characters.find((one) => one.id === id)!.director = director);

test('who leaves and founds a corporation of his own is never a director of the one he left', async () => {
  const accountId = await linked(ALPHA);
  await facts.refreshFacts(sql, accountId, [ALPHA], 10_000);
  await later('59 minutes');
  // What EVE says about his roles is about the new corporation, and the stored one is still the old one.
  eve.move(ALPHA, FOREIGN);
  makeDirector(ALPHA);
  await sql`delete from character_data where kind = 'director'`;
  await facts.refreshFacts(sql, accountId, [ALPHA], 10_000);
  expect([(await of(ALPHA)).corporation, await roleOf(ALPHA), await provenIn(ALPHA)]).toEqual([NIGHT, true, undefined]);
  expect((await facts.belongings(sql, accountId))[0]!.director).toBe('waiting');

  // The next answer about where he belongs can be an hour old as well.
  const { fetch } = globalThis;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) =>
    String(url).endsWith('/affiliation') ? Response.json([{ character_id: ALPHA, corporation_id: NIGHT, alliance_id: ALLIANCE }]) : fetch(url, init));
  await later('58 minutes');
  await facts.refreshFacts(sql, accountId, [ALPHA], 10_000);
  expect([(await of(ALPHA)).corporation, await provenIn(ALPHA)]).toEqual([NIGHT, undefined]);
  spy.mockRestore();

  await later('5 minutes');
  await facts.refreshFacts(sql, accountId, [ALPHA], 10_000);
  expect([(await of(ALPHA)).corporation, await provenIn(ALPHA)]).toEqual([FOREIGN, undefined]);
  await expire();
  await facts.refreshFacts(sql, accountId, [ALPHA], 10_000);
  await later('61 minutes');
  await facts.refreshFacts(sql, accountId, [ALPHA], 10_000);
  expect(await provenIn(ALPHA)).toBe(FOREIGN);
});

test('a director is proven an hour after the first answer, and new answers do not restart the wait', async () => {
  const accountId = await linked(EMIL);
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  await later('40 minutes');
  await expire();
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  expect(await provenIn(EMIL)).toBeUndefined();
  // Asked again right after the first hour, but a bit before the hour of the role: then once more.
  await later('20 minutes');
  await sql`update character_data set data = jsonb_build_object('since', now() - interval '59 minutes 59.5 seconds')`;
  await sql`update character set affiliation_checked_at = now() - interval '1 hour'`;
  await facts.checkAffiliations(sql, [EMIL]);
  expect(await provenIn(EMIL)).toBeUndefined();
  await later('1 second');
  // Both answers have to be from after the wait. The one about the role would be good for longer.
  await sql`update character_data set expires_at = now() + interval '30 minutes', fetched_at = now() - interval '30 minutes'`;
  await facts.checkAffiliations(sql, [EMIL]);
  expect(await provenIn(EMIL)).toBeUndefined();
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  expect(await provenIn(EMIL)).toBe(NIGHT);
  expect((await facts.belongings(sql, accountId))[0]!.director).toBe('proven');
  const asked = eve.requests.length;
  await facts.checkAffiliations(sql, [EMIL]);
  expect(eve.requests).toHaveLength(asked);

  // An answer without the role ends it, and the next one with it waits again.
  for (const is of [false, true]) {
    makeDirector(EMIL, is);
    await expire();
    await director.checkDirector(sql, accountId, EMIL);
    expect([await roleOf(EMIL), await provenIn(EMIL)]).toEqual([is, undefined]);
  }
});

test('the head of a corporation needs no wait, but an answer from after joining it', async () => {
  const accountId = await linked(MARA);
  await facts.checkGroup(sql, 'corporation', NIGHT);
  await facts.checkAffiliations(sql, [MARA]);
  expect(await provenIn(MARA)).toBeUndefined();
  // Not known for an hour in this case.
  await facts.refreshFacts(sql, accountId, [MARA], 10_000);
  expect([await roleOf(MARA), await provenIn(MARA)]).toEqual([false, NIGHT]);
  await later();
  eve.move(MARA, FOREIGN);
  await facts.checkAffiliations(sql, [MARA]);
  expect(await provenIn(MARA)).toBeUndefined();
});

test('an Expires in the far future does not make an old answer a new one', async () => {
  const accountId = await linked(EMIL);
  await facts.checkAffiliations(sql, [EMIL]);
  eve.esiHeaders.expires = new Date(Date.now() + 3 * HOUR).toUTCString();
  await sql`update character set corporation_since = now() + interval '30 minutes'`;
  await director.checkDirector(sql, accountId, EMIL);
  expect(await roleOf(EMIL)).toBe(false);
  expect((await sql`select expires_at <= now() + interval '61 minutes' as soon from character_data`)[0]!.soon).toBe(true);
});

test('an older answer about the role that arrives late does not replace a newer one', async () => {
  const accountId = await linked(EMIL);
  await facts.checkAffiliations(sql, [EMIL]);
  await sql`update character set corporation_since = now() - interval '1 day'`;
  makeDirector(EMIL, false);
  await director.checkDirector(sql, accountId, EMIL);
  makeDirector(EMIL);
  // Another process still sees the row as due.
  eve.esiHeaders.expires = new Date(Date.now() + HOUR / 2).toUTCString();
  await sql`update character_data set expires_at = now() - interval '1 second'`;
  eve.delayMs = 300;
  const late = director.checkDirector(sql, accountId, EMIL);
  await vi.waitFor(() => expect(count(ROLES)).toBe(2));
  await sql`update character_data set expires_at = now() + interval '1 hour'`;
  await late;
  expect(await roleOf(EMIL)).toBe(false);
});

test('another account cannot delete the fact', async () => {
  const [accountId, other] = [await linked(EMIL), await linked(ALPHA)];
  await facts.checkAffiliations(sql, [EMIL]);
  await director.checkDirector(sql, accountId, EMIL);
  await expire();
  // The character moves to the other account while EVE answers with a refusal.
  eve.delayMs = 300;
  const repair = eve.fail(ROLES, 403);
  const checking = director.checkDirector(sql, accountId, EMIL);
  await vi.waitFor(() => expect(count(ROLES)).toBe(2));
  await sql`update character set account_id = ${other} where id = ${EMIL}`;
  await checking;
  repair();
  expect(await roleOf(EMIL)).toBe(true);
});

test('one click asks for the roles of at most 10 characters, and the next one goes on', async () => {
  const ids = Array.from({ length: 12 }, (_, i) => 92000000 + i);
  eve.characters.push(...ids.map((id) => ({ ...eve.characters[0]!, id, name: `P${id}`, owner: `o${id}` })));
  const accountId = await linked(...ids);
  await facts.refreshFacts(sql, accountId, ids, 20_000);
  expect(count(ROLES)).toBe(10);
  await facts.refreshFacts(sql, accountId, ids, 20_000);
  expect(count(ROLES)).toBe(12);
}, 30_000);

test('two calls at once share the work, and only one character at a time needs a place for its token', async () => {
  const accountId = await linked(EMIL, MARA);
  const other = await linked(ALPHA);
  eve.delayMs = 100;
  let [now, most] = [0, 0];
  const { fetch } = globalThis;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (!String(url).endsWith('/token')) return fetch(url, init);
    most = Math.max(most, ++now);
    try {
      return await fetch(url, init);
    } finally {
      now--;
    }
  });
  await Promise.all([
    facts.refreshFacts(sql, accountId, [EMIL, MARA], 10_000),
    facts.refreshFacts(sql, accountId, [MARA, EMIL], 10_000),
    facts.refreshFacts(sql, other, [ALPHA], 10_000),
  ]);
  expect([count(TOKEN), count('POST /characters/affiliation'), most]).toEqual([3, 2, 1]);
});

test('what an account asks for counts as its own', async () => {
  const limits = await import('../../src/lib/server/limits.ts');
  const accountId = await linked(EMIL);
  // All calls without a token this account has.
  for (let i = 0; i < 500; i++) limits.take({ name: 'esi calls of a visitor', max: 500, windowMs: 900_000 }, accountId);
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  expect((await of(EMIL)).corporation).toBeNull();
  await facts.checkMembers(sql, [EMIL], new AbortController().signal);
  expect((await of(EMIL)).corporation).toBe(NIGHT);
});

const checkedAt = async (id: number) => (await sql`select checked_at from (${director.provenDirectors(sql)}) proven where character_id = ${id}`)[0]?.checked_at as Date | undefined;
/** Leaves NIGHT, has his roles asked as the head of his own corporation while NIGHT is still stored, and comes back an hour later. */
async function returned(accountId: string, gap: string): Promise<void> {
  await later('1 minute');
  eve.move(ALPHA, FOREIGN);
  makeDirector(ALPHA);
  await crew.switchGroup(sql, accountId, ALPHA, 'corporation', false);
  await crew.switchGroup(sql, accountId, ALPHA, 'corporation', true);
  await facts.refreshFacts(sql, accountId, [ALPHA], 10_000);
  expect([(await of(ALPHA)).corporation, await roleOf(ALPHA)]).toEqual([NIGHT, true]);
  await later(gap);
  eve.move(ALPHA, NIGHT);
  makeDirector(ALPHA, false);
}

test.each(['61 minutes', '170 minutes'])('who comes back after %s and uses up his calls is asked about the role all the same', async (gap) => {
  const { take } = await import('../../src/lib/server/limits.ts');
  const accountId = await linked(ALPHA);
  await facts.refreshFacts(sql, accountId, [ALPHA], 10_000);
  await returned(accountId, gap);
  while (take({ name: 'esi calls', max: 30, windowMs: 60_000 }, accountId));
  expect(await facts.renewDirector(sql, accountId, ALPHA)).toBe(true);
  expect([(await of(ALPHA)).corporation, await roleOf(ALPHA), await provenIn(ALPHA)]).toEqual([NIGHT, false, undefined]);
});

test('with 12 characters the click may not reach the one that came back, but asking for it alone does', async () => {
  const more = Array.from({ length: 11 }, (_, i) => 92000000 + i);
  eve.characters.push(...more.map((id) => ({ ...eve.characters[0]!, id, name: `P${id}`, owner: `o${id}` })));
  const accountId = await linked(ALPHA, ...more);
  for (let i = 0; i < 2; i++) await facts.refreshFacts(sql, accountId, [ALPHA, ...more], 20_000);
  await returned(accountId, '61 minutes');
  await sql`update character set owner_confirmed_at = now() where id = ${ALPHA}`;
  await facts.refreshFacts(sql, accountId, [ALPHA, ...more], 20_000);
  expect([await roleOf(ALPHA), await provenIn(ALPHA)]).toEqual([true, undefined]);
  expect(await facts.renewDirector(sql, accountId, ALPHA)).toBe(true);
  expect([await roleOf(ALPHA), await provenIn(ALPHA)]).toEqual([false, undefined]);
}, 30_000);

test('a second yes proves nothing while EVE says nothing about the corporation', async () => {
  const accountId = await linked(EMIL);
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  await later('61 minutes');
  const repair = eve.fail('POST /characters/affiliation', 503);
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  repair();
  expect([count(ROLES), await roleOf(EMIL), await provenIn(EMIL)]).toEqual([2, true, undefined]);
});

test('the proof is as old as the older one of its two answers', async () => {
  const accountId = await linked(EMIL);
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  await later('61 minutes');
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  expect(await provenIn(EMIL)).toBe(NIGHT);
  // He goes, and EVE says nothing about that, or his own dead characters have used up what he may ask.
  eve.move(EMIL, FOREIGN);
  makeDirector(EMIL);
  const repair = eve.fail('POST /characters/affiliation', 503);
  await later('5 hours');
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  repair();
  expect(await roleOf(EMIL)).toBe(true);
  expect(await checkedAt(EMIL)).toEqual((await of(EMIL)).at);
  expect(await facts.renewDirector(sql, accountId, EMIL)).toBe(false);
  // The other way round.
  await sql`update character set affiliation_checked_at = now()`;
  await sql`update character_data set fetched_at = now() - interval '10 minutes', data = jsonb_build_object('since', now() - interval '3 hours')`;
  expect(Date.now() - (await checkedAt(EMIL))!.getTime()).toBeGreaterThan(590_000);
});

test('the proof of a head is as old as the older one of its two answers', async () => {
  const accountId = await linked(MARA);
  expect(await facts.renewDirector(sql, accountId, MARA)).toBe(true);
  await sql`update eve_group set checked_at = now()`;
  await sql`update character set corporation_since = now() - interval '9 hours', affiliation_checked_at = now() - interval '5 hours'`;
  expect(await checkedAt(MARA)).toEqual((await of(MARA)).at);
  await sql`update character set affiliation_checked_at = now()`;
  await sql`update eve_group set checked_at = now() - interval '5 hours'`;
  expect(Date.now() - (await checkedAt(MARA))!.getTime()).toBeGreaterThan(4 * HOUR);
  const repair = eve.fail('GET /corporations/{id}', 503);
  await sql`delete from character_data`;
  await crew.switchGroup(sql, accountId, MARA, 'corporation', false);
  expect(await facts.renewDirector(sql, accountId, MARA)).toBe(false);
  repair();
});

test('one acting character is renewed only for its own account, and only when something is due', async () => {
  const [accountId, other] = [await linked(EMIL), await linked(ALPHA)];
  expect(await facts.renewDirector(sql, accountId, EMIL)).toBe(true);
  expect(await provenIn(EMIL)).toBeUndefined();
  const asked = eve.requests.length;
  expect(await facts.renewDirector(sql, other, EMIL)).toBe(false);
  expect(await facts.renewDirector(sql, accountId, EMIL)).toBe(true);
  expect(eve.requests).toHaveLength(asked);
  // However often there was no answer about him before.
  await later();
  await sql`update character set affiliation_failed_at = now(), affiliation_failures = 9 where id = ${EMIL}`;
  expect(await facts.renewDirector(sql, accountId, EMIL)).toBe(true);
  expect(await provenIn(EMIL)).toBe(NIGHT);
  // Too slow is not renewed.
  await later();
  eve.delayMs = 500;
  expect(await facts.renewDirector(sql, accountId, EMIL, 100)).toBe(false);
  await facts.renewDirector(sql, accountId, EMIL);
});

test('50 dead characters renewed at once keep nobody else from being renewed', async () => {
  const [accountId, other] = [await linked(EMIL), await linked(ALPHA)];
  const dead = Array.from({ length: 50 }, (_, i) => 91000000 + i);
  await sql`insert into character (id, account_id, name, owner_hash) select id, ${accountId}, 'x', 'o' from unnest(${dead}::bigint[]) id`;
  eve.delayMs = 50;
  expect(new Set(await Promise.all(dead.map((id) => facts.renewDirector(sql, accountId, id))))).toEqual(new Set([false]));
  eve.delayMs = 0;
  // One at a time.
  expect(count('POST /characters/affiliation')).toBe(1);
  // And one after the other no more than the account may.
  for (const id of dead) await facts.renewDirector(sql, accountId, id);
  expect(count('POST /characters/affiliation')).toBe(7);
  expect(await facts.renewDirector(sql, other, ALPHA)).toBe(true);
});

test('an account renews one character at a time, also when nobody waits any more', async () => {
  const [accountId, other] = [await linked(EMIL, MARA), await linked(ALPHA)];
  eve.delayMs = 300;
  const renew = (account: string, id: number, waitMs?: number) => facts.renewDirector(sql, account, id, waitMs);
  // The same one shares the work, and others are not held up.
  expect(await Promise.all([renew(accountId, EMIL), renew(accountId, EMIL), renew(accountId, MARA), renew(other, ALPHA)])).toEqual([true, true, false, true]);
  expect(count('POST /characters/affiliation')).toBe(2);
  await later();
  expect(await renew(accountId, EMIL, 50)).toBe(false);
  const asked = eve.requests.length;
  expect(await renew(accountId, MARA)).toBe(false);
  expect(eve.requests.length - asked).toBeLessThanOrEqual(1);
  expect(await renew(accountId, EMIL)).toBe(true);
  expect(await renew(accountId, MARA)).toBe(true);
}, 20_000);

test('what a clock that was ahead has stored is asked again, and is right afterwards', async () => {
  const accountId = await linked(EMIL);
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  await later();
  await sql`update character_data set expires_at = now() - interval '1 second'`;
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  expect(await provenIn(EMIL)).toBe(NIGHT);
  await later('-30 days');
  eve.requests.length = 0;
  await facts.refreshFacts(sql, accountId, [EMIL], 10_000);
  expect([count('POST /characters/affiliation'), count('GET /corporations/{id}'), count(ROLES)]).toEqual([1, 1, 1]);
  const ahead = await sql`select from character left join character_data on character_id = id left join eve_group on eve_id = corporation_id
    where greatest(affiliation_checked_at, corporation_since, owner_confirmed_at, fetched_at, expires_at - interval '1 hour', (data->>'since')::timestamptz, checked_at) > now() + interval '1 minute'`;
  expect(ahead).toHaveLength(0);
  expect(await roleOf(EMIL)).toBe(true);
  expect(await sql`select from standing where character_id = ${EMIL}`).not.toHaveLength(0);
});
