import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Sql } from '../../src/lib/server/db.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const DORA = 90000004;
const GERO = 90000007;
const [NIGHT, EARLY, FOREIGN] = [98000001, 98000002, 98000003];
const ALLIANCE = 99000001;
/** Not known to the fake EVE. */
const GONE = 91999999;
const ROUTE = 'POST /characters/affiliation';
const CORPORATION = 'GET /corporations/{id}';

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let accountId: string;
let lines: string[];
let facts: typeof import('../../src/lib/server/rooms/affiliation.ts');
let known: string;
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  known = JSON.stringify([eve.characters, eve.corporations, eve.alliances]);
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
  for (const [i, list] of [eve.characters, eve.corporations, eve.alliances].entries()) list.splice(0, Infinity, ...(JSON.parse(known) as never[][])[i]!);
  eve.requests.length = 0;
  accountId = (await sql`insert into account default values returning id`)[0]!.id as string;
  // A fresh copy has no pauses.
  vi.resetModules();
  facts = await import('../../src/lib/server/rooms/affiliation.ts');
  lines = [];
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
});
afterEach(() => void vi.restoreAllMocks());

const add = (...ids: number[]) => sql`
  insert into character (id, account_id, name, owner_hash) select id, ${accountId}, 'x', 'o' from unnest(${ids}::bigint[]) id`;
type Facts = { corporation: number | null; alliance: number | null; since: Date | null; at: Date | null };
const of = async (id: number) =>
  (await sql<Facts[]>`select corporation_id as corporation, alliance_id as alliance, corporation_since as since, affiliation_checked_at as at from character where id = ${id}`)[0]!;
/** As if everything had happened two hours earlier. */
const later = async () => {
  await sql`update character set affiliation_checked_at = affiliation_checked_at - interval '2 hours', corporation_since = corporation_since - interval '2 hours',
    owner_confirmed_at = owner_confirmed_at - interval '2 hours'`;
  await sql`update eve_group set checked_at = checked_at - interval '2 hours'`;
};
const asked = (route = ROUTE) => eve.requests.filter((request) => request.route === route);
const giveDirector = (id: number) => sql`insert into character_data (character_id, kind, data, expires_at) values (${id}, 'director', '{"since": "2026-01-01T00:00:00Z"}', now() + interval '1 hour')`;
const directors = async () => (await sql`select character_id from character_data where kind = 'director' order by 1`).map((row) => row.character_id);

test('corporation and alliance come from EVE, and a leaver is seen at the next check', async () => {
  await add(MARA, GERO);
  expect(await facts.checkAffiliations(sql, [MARA, GERO])).toEqual({ checked: 2, ended: 0, failed: 0 });
  expect(await of(MARA)).toMatchObject({ corporation: NIGHT, alliance: ALLIANCE, at: expect.any(Date), since: expect.any(Date) });
  expect(await of(GERO)).toMatchObject({ corporation: FOREIGN, alliance: null });
  expect(asked()[0]!.headers.authorization).toBeUndefined();

  await later();
  await giveDirector(MARA);
  const before = await of(MARA);
  eve.move(MARA, FOREIGN);
  expect(await facts.checkAffiliations(sql, [MARA, GERO])).toEqual({ checked: 2, ended: 1, failed: 0 });
  const now = await of(MARA);
  expect(now).toMatchObject({ corporation: FOREIGN, alliance: null });
  expect(now.since!.getTime()).toBeGreaterThan(before.since!.getTime());
  // The role was one in the old corporation.
  expect(await directors()).toEqual([]);
});

test('coming back counts from the return', async () => {
  await add(MARA);
  await facts.checkAffiliations(sql, [MARA]);
  await later();
  const first = await of(MARA);
  for (const corporation of [FOREIGN, NIGHT]) {
    eve.move(MARA, corporation);
    await sql`update character set affiliation_checked_at = affiliation_checked_at - interval '1 hour'`;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
    await facts.checkAffiliations(sql, [MARA]);
  }
  vi.useRealTimers();
  expect((await of(MARA)).corporation).toBe(NIGHT);
  expect((await of(MARA)).since!.getTime()).toBeGreaterThan(first.since!.getTime());
});

test('a corporation leaving its alliance changes the alliance only', async () => {
  await add(DORA, MARA);
  await facts.checkAffiliations(sql, [DORA, MARA]);
  await later();
  await giveDirector(DORA);
  const before = await of(DORA);
  delete eve.corporations.find(({ id }) => id === EARLY)!.alliance;
  expect(await facts.checkAffiliations(sql, [DORA, MARA])).toEqual({ checked: 2, ended: 1, failed: 0 });
  expect(await of(DORA)).toMatchObject({ corporation: EARLY, alliance: null, since: before.since });
  expect(await of(MARA)).toMatchObject({ alliance: ALLIANCE });
  expect(await directors()).toEqual([DORA]);
});

let clock = Date.now();
/** As the worker does it, some minutes apart, until nobody is left. Gives the report of each run. */
async function runs(ids: number[], most = 100): Promise<Awaited<ReturnType<typeof facts.checkAffiliations>>[]> {
  const reports = [];
  do {
    // Only the clock of this process, for the minute in which a failed call is not sent again.
    vi.useFakeTimers({ toFake: ['Date'], now: (clock += 300_000) });
    await sql`update character set affiliation_failed_at = affiliation_failed_at - interval '5 minutes'`;
    const before = asked().length;
    const refused = lines.length;
    reports.push(await facts.checkAffiliations(sql, ids));
    expect(lines.slice(refused).filter((line) => line.includes('affiliations not checked')).length).toBeLessThanOrEqual(11);
    expect(asked().length - before).toBeLessThan(100);
  } while (reports.at(-1)!.failed > 0 && reports.length < most);
  vi.useRealTimers();
  return reports;
}
/** Two hours ago they were in NIGHT. */
const wereIn = (ids: number[]) => sql`
  update character set corporation_id = ${NIGHT}, corporation_since = now() - interval '3 days', affiliation_checked_at = now() - interval '2 hours' where id = any(${ids})`;
/** Answers of EVE about where characters belong. */
function answering(answer: (ids: number[], real: () => Promise<Response>) => Response | Promise<Response>) {
  const { fetch } = globalThis;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) =>
    String(url).endsWith('/affiliation') ? answer(JSON.parse(String(init!.body)), () => fetch(url, init)) : fetch(url, init));
}
const refusing = () => new Response('{}', { status: 400 });

test('one unknown id does not stop the other 999', async () => {
  const ids = Array.from({ length: 999 }, (_, i) => 92000000 + i);
  eve.characters.push(...ids.map((id) => ({ ...eve.characters[0]!, id })));
  ids.splice(700, 0, GONE);
  await add(...ids);
  await wereIn(ids);
  await giveDirector(GONE);
  // The first run stores the others, and the second one asks about it with an answer for somebody else before and after.
  expect(await runs(ids)).toEqual([{ checked: 999, ended: 999, failed: 1 }, { checked: 1, ended: 1, failed: 0 }]);
  expect(await of(GONE)).toMatchObject({ corporation: null, alliance: null, since: null, at: expect.any(Date) });
  expect(await directors()).toEqual([]);
  expect((await sql`select count(*)::int as n from character where corporation_id = ${NIGHT} and alliance_id = ${ALLIANCE}`)[0]!.n).toBe(999);
  // Once found, it does not have the others asked for in halves again, and is asked for more rarely.
  await later();
  eve.requests.length = 0;
  expect(await runs(ids)).toEqual([{ checked: 999, ended: 0, failed: 0 }]);
  expect(asked().map(({ body }) => JSON.parse(body).length)).toEqual([500, 499]);
  // A verdict is not for ever.
  await sql`update character set affiliation_checked_at = now() - interval '6 hours 1 minute' where id = ${GONE}`;
  eve.characters.push({ ...eve.characters[0]!, id: GONE });
  expect(await runs(ids)).toEqual([{ checked: 1, ended: 0, failed: 0 }]);
  expect(await of(GONE)).toMatchObject({ corporation: NIGHT });
});

test.each(['at the front', 'spread', 'new ones'])('40 dead characters %s among 1000 keep nobody waiting for a day', async (where) => {
  const ids = Array.from({ length: 1000 }, (_, i) => 92000000 + i);
  const dead = new Set(ids.filter((_, i) => (where === 'spread' ? i % 25 === 7 : i < 40)));
  eve.characters.push(...ids.filter((id) => !dead.has(id)).map((id) => ({ ...eve.characters[0]!, id })));
  await add(...ids);
  await wereIn(where === 'new ones' ? ids.filter((id) => !dead.has(id)) : ids);
  if (where === 'new ones') {
    // Whoever is known comes first.
    await facts.checkAffiliations(sql, ids);
    expect((await sql`select count(*)::int as n from character where alliance_id is null and corporation_id is not null`)[0]!.n).toBeLessThan(40);
  }
  // 5 minutes each.
  expect((await runs(ids)).length).toBeLessThan(60);
  expect((await sql`select count(*)::int as n from character where alliance_id = ${ALLIANCE}`)[0]!.n).toBe(960);
  expect((await sql`select count(*)::int as n from character where corporation_id is null and affiliation_checked_at is not null`)[0]!.n).toBe(40);
}, 60_000);

test.each([
  ['corporation 0', { corporation_id: 0 }],
  ['no corporation', {}],
  ['alliance 0', { corporation_id: FOREIGN, alliance_id: 0 }],
  ['status 502', 502],
  ['no JSON', null],
])('an answer with %s for one character is none for it and keeps nobody else waiting', async (_, row) => {
  const ids = Array.from({ length: 200 }, (_, i) => 92000000 + i);
  const odd = ids[150]!;
  await add(...ids);
  await wereIn(ids);
  const before = await of(odd);
  answering((about) => {
    if (about.includes(odd) && row === 502) return new Response('{}', { status: 502 });
    if (about.includes(odd) && row === null) return new Response('<html>');
    return Response.json(about.map((character_id) => ({ character_id, ...(character_id === odd ? (row as object) : { corporation_id: FOREIGN }) })));
  });
  if (typeof row === 'object' && row) {
    expect(await facts.checkAffiliations(sql, ids)).toEqual({ checked: 199, ended: 199, failed: 1 });
    // The call itself was good.
    expect(lines).toEqual([]);
  }
  const reports = await runs(ids, 3);
  expect(reports.map(({ failed }) => failed)).toEqual([1, 1, 1]);
  expect(await of(odd)).toEqual(before);
  expect((await sql`select count(*)::int as n from character where corporation_id = ${FOREIGN}`)[0]!.n).toBe(199);
});

test('unknown is only who is refused between two answers about somebody else', async () => {
  await add(MARA, GONE);
  await wereIn([MARA, GONE]);
  const before = await of(GONE);
  // Nobody else to ask about.
  expect((await runs([GONE], 3)).map(({ checked }) => checked)).toEqual([0, 0, 0]);
  expect(await of(GONE)).toEqual(before);

  // EVE begins to refuse everything, or to say nothing, in the middle of it.
  for (const broken of [refusing, () => Response.json([])]) {
    let calls = 0;
    const spy = answering((ids, real) => (ids[0] === MARA && ++calls % 2 === 1 ? real() : ids[0] === GONE ? refusing() : broken()));
    await facts.checkAffiliations(sql, [MARA]);
    await sql`update character set affiliation_failures = 1 where id = ${GONE}`;
    calls = 0;
    await runs([MARA, GONE], 2);
    expect(calls).toBeGreaterThan(1);
    expect(await of(GONE)).toEqual(before);
    spy.mockRestore();
  }
  // Only the answer before is missing.
  let calls = 0;
  const spy = answering((ids, real) => {
    if (ids[0] === MARA && ++calls === 2) return real();
    // The answer after it is asked for although the one before has failed: more than a minute later.
    vi.setSystemTime(Date.now() + 61_000);
    return refusing();
  });
  await sql`update character set affiliation_failures = 1 where id = ${GONE}`;
  await runs([MARA, GONE], 1);
  expect(await of(GONE)).toEqual(before);
  spy.mockRestore();

  await sql`update character set affiliation_failures = 1 where id = ${GONE}`;
  expect(await runs([MARA, GONE])).toEqual([{ checked: 1, ended: 1, failed: 0 }]);
  expect(await of(GONE)).toMatchObject({ corporation: null, since: null });
});

test('a refusal that is only remembered is no verdict', async () => {
  await add(MARA, GONE);
  await wereIn([GONE]);
  const before = await of(GONE);
  answering((ids, real) => (ids.includes(GONE) ? refusing() : real()));
  await facts.checkAffiliations(sql, [GONE]);
  await facts.checkAffiliations(sql, [MARA]);
  // Within the minute in which the call about it is not sent again.
  await facts.checkAffiliations(sql, [MARA, GONE]);
  expect(await of(GONE)).toEqual(before);
});

test('who never gets an answer is asked for more and more rarely, with one line a day in the log', async () => {
  await add(MARA, ALPHA);
  await wereIn([MARA, ALPHA]);
  answering((ids, real) => (ids.includes(ALPHA) ? new Response('{}', { status: 500 }) : real()));
  const alone: number[] = [];
  const day = 24 * 60;
  for (let minute = 0; minute < 3 * day; ) {
    vi.useFakeTimers({ toFake: ['Date'], now: clock });
    const before = asked().length;
    const lined = lines.length;
    const calls = vi.mocked(globalThis.fetch).mock.calls.length;
    // The pauses of the worker.
    const pause = (await facts.checkAffiliations(sql, [MARA, ALPHA])).failed ? 5 : 60;
    if (vi.mocked(globalThis.fetch).mock.calls.slice(calls).some(([, init]) => init!.body === `[${ALPHA}]`)) alone.push(minute);
    expect(asked().length - before).toBeLessThanOrEqual(2);
    if (minute < day) lines.splice(lined);
    minute += pause;
    clock += pause * 60_000;
    await sql`update character set affiliation_checked_at = affiliation_checked_at - ${pause} * interval '1 minute', affiliation_failed_at = affiliation_failed_at - ${pause} * interval '1 minute'`;
  }
  vi.useRealTimers();
  expect(alone.length).toBeGreaterThan(60);
  expect(alone.length).toBeLessThan(80);
  // Never longer than an hour and one pause.
  expect(Math.max(...alone.slice(1).map((minute, i) => minute - alone[i]!))).toBeLessThanOrEqual(65);
  // Of two days.
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.length).toBeLessThanOrEqual(2);
  // An answer ends that.
  vi.restoreAllMocks();
  await sql`update character set affiliation_failed_at = now() - interval '61 minutes' where id = ${ALPHA}`;
  vi.useFakeTimers({ toFake: ['Date'], now: (clock += 61_000) });
  await facts.checkAffiliations(sql, [ALPHA]);
  vi.useRealTimers();
  expect(await sql`select affiliation_failures as n, affiliation_failed_at as at from character where id = ${ALPHA}`).toEqual([{ n: 0, at: null }]);
});

test('a run stops at once when ESI pauses', async () => {
  await add(MARA, ALPHA, GERO, DORA);
  const repair = eve.fail(ROUTE, 420);
  expect(await facts.checkAffiliations(sql, [MARA, ALPHA, GERO, DORA])).toEqual({ checked: 0, ended: 0, failed: 4 });
  repair();
  expect(asked()).toHaveLength(1);
  expect(lines).toHaveLength(1);
});

test('dead characters of one account pause nobody else', async () => {
  const dead = Array.from({ length: 12 }, (_, i) => 91000000 + i);
  await add(...dead);
  for (let i = 0; i < 4; i++) {
    const other = (await sql`insert into account default values returning id`)[0]!.id as string;
    // The same account again, and others who do the same.
    await facts.checkAffiliations(sql, dead, { visitor: accountId });
    await facts.checkAffiliations(sql, dead.slice(i), { visitor: other });
  }
  // The worker has a budget of its own.
  await facts.checkAffiliations(sql, dead.slice(5));
  expect(asked().length).toBeLessThan(20);
  await add(MARA);
  expect(await facts.checkAffiliations(sql, [MARA])).toMatchObject({ checked: 1 });
});

test('calls under way at the same time fail no more often than allowed', async () => {
  const dead = Array.from({ length: 30 }, (_, i) => 91000000 + i);
  await add(...dead);
  eve.delayMs = 50;
  await Promise.all(dead.map((id) => facts.checkAffiliations(sql, [id], { visitor: accountId })));
  expect(asked().length).toBe(7);
  // Of all accounts together 8, so one is left.
  await Promise.all(dead.slice(7).map((id) => facts.checkAffiliations(sql, [id], { visitor: `visitor ${id}` })));
  eve.delayMs = 0;
  expect(asked().length).toBe(8);
});

test('calls with an answer use up nothing', async () => {
  await add(MARA);
  for (let i = 0; i < 12; i++) {
    await sql`update character set affiliation_checked_at = now() - interval '2 days'`;
    expect(await facts.checkAffiliations(sql, [MARA], { visitor: accountId })).toMatchObject({ checked: 1 });
  }
});

test('an account finds one dead character among 50 with one click', async () => {
  const ids = Array.from({ length: 50 }, (_, i) => 92000000 + i);
  eve.characters.push(...ids.slice(1).map((id) => ({ ...eve.characters[0]!, id })));
  await add(...ids);
  await facts.checkAffiliations(sql, ids, { visitor: accountId });
  expect((await sql`select id from character where affiliation_failed_at is not null`).map(({ id }) => id)).toEqual([ids[0]]);
});

test('a character somebody holds is left for the next run, the others are stored', async () => {
  await add(MARA, ALPHA, GERO);
  await sql.begin(async (tx) => {
    await tx`select from character where id = ${MARA} for update`;
    expect(await facts.checkAffiliations(sql, [MARA, ALPHA, GERO])).toEqual({ checked: 2, ended: 0, failed: 1 });
  });
  expect(await of(MARA)).toMatchObject({ corporation: null, at: null });
  expect(await of(GERO)).toMatchObject({ corporation: FOREIGN });
}, 20_000);

test('a fact has the time from before EVE was asked', async () => {
  await add(MARA);
  let answered!: Date;
  answering(async (_, real) => {
    const answer = await real();
    answered = (await sql<{ at: Date }[]>`select clock_timestamp() as at`)[0]!.at;
    await sleep(20);
    return answer;
  });
  await facts.checkAffiliations(sql, [MARA]);
  const { at, since } = await of(MARA);
  expect(at!.getTime()).toBeLessThanOrEqual(answered.getTime());
  expect(since).toEqual(at);
});

test('two answers at once about one character are stored one after the other', async () => {
  await add(MARA);
  const [old] = await sql<{ at: Date }[]>`select now() as at`;
  await sleep(5);
  let late!: Promise<boolean>;
  await sql.begin(async (tx) => {
    await facts.applyAffiliation(tx, MARA, { corporationId: FOREIGN, allianceId: null });
    late = sql.begin((other) => facts.applyAffiliation(other, MARA, { corporationId: NIGHT, allianceId: ALLIANCE }, old!.at));
    await sleep(200);
  });
  expect(await late).toBe(false);
  expect(await of(MARA)).toMatchObject({ corporation: FOREIGN });
});

test('an older answer about a corporation does not replace a newer one', async () => {
  const { fetch } = globalThis;
  let first = true;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const answer = await fetch(url, init);
    if (first) {
      first = false;
      await sleep(300);
    }
    return answer;
  });
  const slow = facts.checkGroup(sql, 'corporation', NIGHT);
  await vi.waitFor(() => expect(asked(CORPORATION)).toHaveLength(1));
  await sleep(50);
  eve.corporations[0]!.ceo = ALPHA;
  await facts.checkGroup(sql, 'corporation', NIGHT);
  await slow;
  expect(await sql`select ceo_id from eve_group`).toEqual([{ ceo_id: ALPHA }]);
});

test('corporations and alliances take turns by age, and a stopped run asks for none', async () => {
  await add(MARA, GERO);
  const { signal } = new AbortController();
  await facts.checkMembers(sql, [MARA, GERO], signal);
  await later();
  await sql`update eve_group set checked_at = checked_at - interval '1 hour' where eve_id = ${FOREIGN}`;
  await sql`update eve_group set checked_at = checked_at - interval '30 minutes' where eve_id = ${ALLIANCE}`;
  eve.requests.length = 0;
  await facts.checkMembers(sql, [MARA, GERO], signal);
  expect(eve.requests.slice(1).map(({ url }) => Number(url.pathname.split('/').at(-1)))).toEqual([FOREIGN, ALLIANCE, NIGHT]);
  await sql`delete from eve_group`;
  eve.requests.length = 0;
  await facts.checkMembers(sql, [MARA, GERO], AbortSignal.abort());
  expect(eve.requests).toHaveLength(0);
});

test.each(['', '\u200b\u2060', '\u3164', '\u202e'])('a name nobody could see (%j) is the id', async (name) => {
  Object.assign(eve.corporations[0]!, { name, ticker: name });
  await facts.checkGroup(sql, 'corporation', NIGHT);
  expect(await sql`select name, ticker from eve_group`).toEqual([{ name: String(NIGHT), ticker: String(NIGHT) }]);
});

test.each([500, 420, 403, 404, 0, 200])('an answer with status %i changes no fact and no time', async (status) => {
  await add(MARA, ALPHA);
  await facts.checkAffiliations(sql, [MARA, ALPHA]);
  await later();
  await giveDirector(MARA);
  const before = [await of(MARA), await of(ALPHA)];
  eve.move(MARA, FOREIGN);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(500));
  const repair = eve.fail(ROUTE, status);
  try {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
    expect(await facts.checkAffiliations(sql, [MARA, ALPHA])).toEqual({ checked: 0, ended: 0, failed: 2 });
  } finally {
    vi.useRealTimers();
    repair();
  }
  expect([await of(MARA), await of(ALPHA)]).toEqual(before);
  expect(await directors()).toEqual([MARA]);
});

test('an answer without a character that was asked for changes nothing for it, and one too many is left alone', async () => {
  await add(MARA, ALPHA, GERO);
  await facts.checkAffiliations(sql, [MARA, ALPHA, GERO]);
  await later();
  const [mara, gero] = [await of(MARA), await of(GERO)];
  // The answer is about Alpha and Gero.
  const { fetch } = globalThis;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) =>
    String(url).endsWith('/affiliation')
      ? Response.json([ALPHA, GERO].map((character_id) => ({ character_id, corporation_id: EARLY, alliance_id: ALLIANCE })))
      : fetch(url, init),
  );
  expect(await facts.checkAffiliations(sql, [MARA, ALPHA])).toEqual({ checked: 1, ended: 1, failed: 1 });
  expect(await of(MARA)).toEqual(mara);
  expect(await of(GERO)).toEqual(gero);
  expect(await of(ALPHA)).toMatchObject({ corporation: EARLY });
});

test('facts younger than an hour are not asked for again', async () => {
  await add(MARA);
  await facts.checkAffiliations(sql, [MARA]);
  eve.move(MARA, FOREIGN);
  expect(await facts.checkAffiliations(sql, [MARA])).toEqual({ checked: 0, ended: 0, failed: 0 });
  await sql`update character set affiliation_checked_at = now() - interval '59 minutes'`;
  await facts.checkAffiliations(sql, [MARA]);
  expect(asked()).toHaveLength(1);
  expect(await of(MARA)).toMatchObject({ corporation: NIGHT });
});

test('an older answer that arrives late does not bring back an old corporation', async () => {
  await add(MARA);
  const [old] = await sql<{ at: Date }[]>`select now() as at`;
  await sleep(5);
  await sql.begin((tx) => facts.applyAffiliation(tx, MARA, { corporationId: FOREIGN, allianceId: null }));
  const before = await of(MARA);
  expect(await sql.begin((tx) => facts.applyAffiliation(tx, MARA, { corporationId: NIGHT, allianceId: ALLIANCE }, old!.at))).toBe(false);
  expect(await of(MARA)).toEqual(before);
});

test('a stopped run asks nothing', async () => {
  await add(MARA);
  expect(await facts.checkAffiliations(sql, [MARA], { signal: AbortSignal.abort() })).toEqual({ checked: 0, ended: 0, failed: 1 });
  expect(eve.requests).toHaveLength(0);
});

test('names, leaders and their changes come once an hour, and an outage keeps what is known', async () => {
  const groups = () => sql`select kind, eve_id, name, ticker, ceo_id, executor_id from eve_group order by kind`;
  eve.corporations[0]!.name = 'Nacht\n\u202eschicht';
  for (let i = 0; i < 2; i++) {
    await facts.checkGroup(sql, 'corporation', NIGHT);
    await facts.checkGroup(sql, 'alliance', ALLIANCE);
  }
  expect(eve.requests).toHaveLength(2);
  const first = [
    { kind: 'alliance', eve_id: ALLIANCE, name: 'Attrappe Bündnis', ticker: 'BUND', ceo_id: null, executor_id: NIGHT },
    { kind: 'corporation', eve_id: NIGHT, name: 'Nacht schicht', ticker: 'NACHT', ceo_id: MARA, executor_id: null },
  ];
  expect(await groups()).toEqual(first);
  await later();
  eve.corporations[0]!.ceo = ALPHA;
  delete eve.alliances[0]!.executor;
  const repair = eve.fail(CORPORATION, 500);
  const [old] = await sql`select checked_at from eve_group where kind = 'corporation'`;
  await facts.checkGroup(sql, 'corporation', NIGHT);
  repair();
  expect(await sql`select checked_at from eve_group where kind = 'corporation'`).toEqual([old]);
  // EVE names no executor any more: that is an answer.
  await facts.checkGroup(sql, 'alliance', ALLIANCE);
  expect(await groups()).toEqual([{ ...first[0], executor_id: null }, first[1]]);
  // After the minute in which a failed call is not sent again.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
  await facts.checkGroup(sql, 'corporation', NIGHT);
  vi.useRealTimers();
  expect((await groups())[1]).toMatchObject({ ceo_id: ALPHA });
});

test('the fake EVE of npm run dev has eight pilots in four corporations', () => {
  const [characters] = JSON.parse(known) as [FakeEve['characters']];
  expect(characters.slice(0, 3).map(({ id, name }) => [id, name])).toEqual([[MARA, 'Mara Testpilot'], [ALPHA, 'Alpha Testpilot'], [90000003, 'Neuling Testpilot']]);
  expect(characters).toHaveLength(8);
  // Two of the alliance, one foreign and the one of EVE.
  expect(eve.corporations.map(({ alliance }) => alliance)).toEqual([ALLIANCE, ALLIANCE, undefined, undefined]);
  expect(new Set(characters.map(({ corporation }) => corporation))).toEqual(new Set(eve.corporations.map(({ id }) => id)));
});

test('an account sees where its own characters belong and nobody else', async () => {
  await add(MARA, ALPHA);
  const other = (await sql`insert into account default values returning id`)[0]!.id as string;
  await facts.checkAffiliations(sql, [MARA]);
  await facts.checkGroup(sql, 'corporation', NIGHT);
  expect(await facts.belongings(sql, accountId)).toEqual([
    { id: MARA, checkedAt: expect.any(Date), director: 'proven', corporation: { name: 'Attrappe Nachtschicht', ticker: 'NACHT' }, alliance: { name: null, ticker: null } },
  ]);
  expect(await facts.belongings(sql, other)).toEqual([]);
});

test('the log has no name and no id', async () => {
  await add(MARA, GONE);
  await facts.checkAffiliations(sql, [MARA, GONE]);
  await facts.checkGroup(sql, 'corporation', 98009999);
  const repair = eve.fail(CORPORATION, 500);
  await facts.checkGroup(sql, 'corporation', NIGHT);
  repair();
  expect(lines.length).toBeGreaterThan(0);
  for (const secret of [MARA, GONE, NIGHT, 98009999, 'Attrappe', 'NACHT', accountId]) expect(lines.join()).not.toContain(String(secret));
});
