import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Column, Filter } from '../../src/lib/library/filter.ts';
import { getConfig } from '../../src/lib/server/config.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { createFit, getFit } from '../../src/lib/server/fits/store.ts';
import { updatePrices } from '../../src/lib/server/library/estimate.ts';
import { libraryFit, SEARCH_LIMITS, searchLibrary, SearchTooSlow, SearchWithoutTurn, visitorsNow } from '../../src/lib/server/library/search.ts';
import { storeDay, type LibraryFit, type Sighting } from '../../src/lib/server/library/store.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { BUILD, gameData, type GameData } from './game-data.ts';
import { startApp, type App } from './harness.ts';
import { within } from '../limit.ts';

// The settings are read once per process. A test can take the contact away.
const settings = vi.hoisted(() => ({ zkill: true, youtube: false, origin: '', owner: 0 }));
vi.mock('../../src/lib/server/config.ts', async (original) => {
  const real = await original<typeof import('../../src/lib/server/config.ts')>();
  return { ...real, getConfig: () => ({ ...real.getConfig(), ...(!settings.zkill && { zkill: null }), ...(settings.youtube && { youtube: { base: new URL('http://127.0.0.1:1'), key: 'x', channels: [] } }), ...(settings.origin && { origin: new URL(settings.origin) }), ...(settings.owner && { ai: { ...real.getConfig().ai, owner: settings.owner } }) }) };
});

const PRICES = 'GET /markets/prices';
const [RIFTER, THORAX, DRAKE] = [587, 627, 24698];
const [FORGE, DEKLEIN] = [10000002, 10000035];
const GURISTAS = 500010;
/** A Serpentis rat. */
const CORE_ADMIRAL = 24169;

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let data: GameData;
let lines: string[];
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  const env = {
    ORIGIN: 'http://127.0.0.1:1',
    DATABASE_URL: database.url,
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'esi-only@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    EVE_SSO_URL: eve.url,
    EVE_ESI_URL: eve.url,
    ZKILL_CONTACT: 'zkill@fitsune.invalid',
    ZKILL_URL: eve.url,
    DATA_DIR: data.dir,
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  getConfig();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
  await data?.remove();
  await eve?.stop();
});
beforeEach(async () => {
  await sql`delete from library_fit`;
  await sql`delete from library_day`;
  await sql`delete from type_price`;
  eve.requests.length = 0;
  lines = [];
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
});
afterEach(() => {
  vi.restoreAllMocks();
  settings.zkill = true;
  settings.origin = '';
  settings.owner = 0;
  settings.youtube = false;
  SEARCH_LIMITS.counted = 10_000;
});

type Lost = Partial<Omit<Sighting, 'fingerprint'>>;
let ref = 0;
/** Puts fits into the library, all on one day: each with its name as fingerprint, its values and how it was lost. */
async function stored(fits: Record<string, [values: Partial<LibraryFit>, ...lost: Lost[]]>, day = '2026-12-24') {
  const rows = Object.entries(fits).map(([fingerprint, [values]]): LibraryFit => ({
    fingerprint, ship_type_id: RIFTER, esf: `%esf/1\nRifter "${fingerprint}"`, parts: [{ type: RIFTER, quantity: 1 }], required: {}, dps: 100, ehp: 5000, repair: 10, speed: 400,
    cap_stable: false, tank: 'shield', fits_all5: true, mutated: false, build: BUILD, ...values,
  }));
  const sightings = Object.entries(fits).flatMap(([fingerprint, [, ...lost]]) =>
    (lost.length ? lost : [{}]).map((one): Sighting => ({ fingerprint, ref: String(++ref), system: 30000142, region: FORGE, activity: 'pvp', faction: null, tier: null, ...one })),
  );
  await storeDay(sql, day, sightings.length, rows, sightings, []);
}
const nameOf = ({ esf }: { esf: string }) => /"(.*)"/.exec(esf)![1]!;
const names = async (filter: Partial<Filter>, options: Partial<Parameters<typeof searchLibrary>[2]> = {}) =>
  (await searchLibrary(sql, { sort: 'seen', ...filter }, { limit: 50, ...options })).hits.map(nameOf);
const logged = (event: string) => lines.map((line) => JSON.parse(line)).filter((entry) => entry.event === event);

const npc: Lost = { activity: 'npc', faction: GURISTAS, region: DEKLEIN };
const abyss = (tier: number | null): Lost => ({ activity: 'abyss', region: null, tier });

describe('the search', () => {
  beforeEach(async () => {
    await sql`insert into type_price (type_id, price) values (${RIFTER}, 1000000), (${THORAX}, 9000000)`;
    await stored({
      rat: [{ dps: 300, ehp: 8000 }, npc, npc, npc],
      deep: [{ ship_type_id: THORAX, parts: [{ type: THORAX, quantity: 1 }], tank: 'armor', dps: 500, ehp: 20_000, repair: 50, speed: 900, cap_stable: true }, abyss(5), abyss(5)],
      drake: [{ ship_type_id: DRAKE, parts: [{ type: DRAKE, quantity: 1 }], tank: 'hull', dps: 400, ehp: 60_000, speed: 200 }, {}],
    });
  });

  test('without a filter there is everything, the most frequent first', async () => {
    expect(await searchLibrary(sql, { sort: 'seen' }, { limit: 50 })).toMatchObject({ total: 3, atLeast: false, hits: [{ seen: 3 }, { seen: 2 }, { seen: 1 }] });
    expect(await names({})).toEqual(['rat', 'deep', 'drake']);
  });

  test.each<[Partial<Filter>, string[]]>([
    [{ ship: DRAKE }, ['drake']],
    // Frigates
    [{ group: 25 }, ['rat']],
    [{ group: 999_999 }, []],
    [{ activity: 'npc' }, ['rat']],
    [{ activity: 'abyss' }, ['deep']],
    [{ activity: 'pvp' }, ['drake']],
    [{ activity: 'other' }, []],
    [{ region: DEKLEIN }, ['rat']],
    [{ faction: GURISTAS }, ['rat']],
    [{ tier: 5 }, ['deep']],
    [{ tier: 0 }, []],
    [{ tank: 'armor' }, ['deep']],
    [{ dps: 400 }, ['deep', 'drake']],
    [{ ehp: 20_000 }, ['deep', 'drake']],
    [{ repair: 50 }, ['deep']],
    [{ speed: 400 }, ['rat', 'deep']],
    [{ price: 1_000_000 }, ['rat']],
    // Two together
    [{ dps: 400, ehp: 50_000 }, ['drake']],
    [{ activity: 'npc', dps: 400 }, []],
    [{ activity: 'pvp', region: DEKLEIN }, []],
    [{ price: 9_000_000, tank: 'armor' }, ['deep']],
    // From and to
    [{ dpsMax: 400 }, ['rat', 'drake']],
    [{ dps: 350, dpsMax: 450 }, ['drake']],
    [{ ehpMax: 8000 }, ['rat']],
    [{ repairMax: 10 }, ['rat', 'drake']],
    [{ speedMax: 400 }, ['rat', 'drake']],
    [{ priceMin: 1_000_001 }, ['deep']],
    [{ priceMin: 0 }, ['rat', 'deep']],
    [{ seen: 2 }, ['rat', 'deep']],
    [{ seen: 1.5, seenMax: 2 }, ['deep']],
    [{ seenMax: 1 }, ['drake']],
    [{ cap: 'stable' }, ['deep']],
    [{ cap: 'empty' }, ['rat', 'drake']],
    [{ dps: 500, dpsMax: 400 }, []],
  ])('%j', async (filter, wanted) => {
    expect(await names(filter)).toEqual(wanted);
    expect((await searchLibrary(sql, { sort: 'seen', ...filter }, { limit: 1 })).total).toBe(wanted.length);
  });

  test('what is shown as the limit is inside', async () => {
    await sql`update library_fit set dps = 399.6 where fingerprint = 'drake'`;
    await sql`update library_price set price = 9004000 where price is not null`;
    for (const [filter, wanted] of [[{ dps: 400, dpsMax: 400 }, ['drake']], [{ dpsMax: 399 }, ['rat']], [{ dps: 401 }, ['deep']], [{ priceMin: 9_000_000, price: 9_000_000 }, ['rat', 'deep']], [{ priceMin: 9_010_000 }, []]] as const) expect(await names(filter), JSON.stringify(filter)).toEqual(wanted);
  });

  test('sorts by each value, and a fit without a price comes last', async () => {
    expect(await names({ sort: 'dps' })).toEqual(['deep', 'drake', 'rat']);
    expect(await names({ sort: 'ehp' })).toEqual(['drake', 'deep', 'rat']);
    expect(await names({ sort: 'repair' })).toEqual(['deep', 'rat', 'drake']);
    expect(await names({ sort: 'speed' })).toEqual(['deep', 'rat', 'drake']);
    expect(await names({ sort: 'price' })).toEqual(['rat', 'deep', 'drake']);
    expect((await searchLibrary(sql, { sort: 'price' }, { limit: 50 })).hits.map(({ price }) => price)).toEqual([1_000_000, 9_000_000, null]);
  });

  test('sorts each column in both directions, equal ones by how often they were lost, and never puts a fit without a price first', async () => {
    const both = async (sort: Column) => [await names({ sort }), await names({ sort: `-${sort}` })];
    // Drake, Rifter, Thorax
    expect(await both('ship')).toEqual([['drake', 'rat', 'deep'], ['deep', 'rat', 'drake']]);
    expect(await both('dps')).toEqual([['deep', 'drake', 'rat'], ['rat', 'drake', 'deep']]);
    expect(await both('repair')).toEqual([['deep', 'rat', 'drake'], ['rat', 'drake', 'deep']]);
    expect(await both('cap')).toEqual([['deep', 'rat', 'drake'], ['rat', 'drake', 'deep']]);
    expect(await both('price')).toEqual([['rat', 'deep', 'drake'], ['deep', 'rat', 'drake']]);
    expect(await both('seen')).toEqual([['rat', 'deep', 'drake'], ['drake', 'deep', 'rat']]);
    await sql`update library_fit set fits_all5 = fingerprint <> 'rat'`;
    expect(await both('fly')).toEqual([['deep', 'drake', 'rat'], ['rat', 'deep', 'drake']]);
    // What an account has nobody can say here.
    expect(await names({ sort: 'owned' })).toEqual(['rat', 'deep', 'drake']);
    // Over all hits, not only over those that are shown.
    expect((await searchLibrary(sql, { sort: '-seen' }, { limit: 1 })).hits.map(nameOf)).toEqual(['drake']);
    // Also with a period, that has other counts.
    expect(await names({ sort: '-seen', seen: 2 }, { since: '2026-12-24' })).toEqual(['deep', 'rat']);
  });

  test('a price that is older than 7 days is none', async () => {
    await sql`update library_price set priced_at = now() - interval '7 days 1 minute' where fit_id = (select id from library_fit where fingerprint = 'rat')`;
    await sql`update library_price set priced_at = now() - interval '6 days 23 hours' where fit_id = (select id from library_fit where fingerprint = 'deep')`;
    expect(await names({ price: 1e12 })).toEqual(['deep']);
    expect((await searchLibrary(sql, { sort: 'seen' }, { limit: 50 })).hits.map(({ price }) => price)).toEqual([null, 9_000_000, null]);
  });

  test('counts no further than its limit, and says so', async () => {
    SEARCH_LIMITS.counted = 2;
    expect(await searchLibrary(sql, { sort: 'seen' }, { limit: 1 })).toMatchObject({ total: 2, atLeast: true, hits: [{}] });
    SEARCH_LIMITS.counted = 3;
    expect(await searchLibrary(sql, { sort: 'seen' }, { limit: 1 })).toMatchObject({ total: 3, atLeast: false });
  });

  test('has more time for what the account has every part of, and only for that', async () => {
    const before = { ...SEARCH_LIMITS };
    Object.assign(SEARCH_LIMITS, { timeoutMs: 100, stockMs: 1000 });
    const took = async (filter: Partial<Filter>) => {
      const start = performance.now();
      await expect(searchLibrary(sql, { sort: 'seen', ...filter }, { limit: 50, owned: new Map([[RIFTER, 1]]) })).rejects.toThrow(SearchTooSlow);
      return performance.now() - start;
    };
    try {
      await sql.begin(async (tx) => {
        await tx`lock table library_fit in access exclusive mode`;
        expect(await took({ hull: true })).toBeLessThan(900);
        expect(await took({ owned: true })).toBeGreaterThan(900);
      });
    } finally {
      Object.assign(SEARCH_LIMITS, before);
    }
  });

  test('gives up after 2 seconds', async () => {
    let started = 0;
    await sql.begin(async (tx) => {
      await tx`lock table library_fit in access exclusive mode`;
      started = performance.now();
      await expect(searchLibrary(sql, { sort: 'seen' }, { limit: 50 })).rejects.toThrow(SearchTooSlow);
    });
    const took = performance.now() - started;
    expect(took).toBeGreaterThan(1900);
    expect(took).toBeLessThan(4000);
  });
});

const lockWaiters = async () => (await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n;
/** Runs `then` while no search gets an answer. */
const hanging = (then: () => Promise<void>) =>
  sql.begin(async (tx) => {
    await tx`lock table library_fit in access exclusive mode`;
    await then();
  });
const search = (who?: string, left?: AbortSignal) => searchLibrary(sql, { sort: 'seen' }, { limit: 50, ...(who && { who }), ...(left && { left }) });
const slow = (searching: Promise<unknown>) =>
  searching.then(() => 'found', (error: unknown) => (error instanceof SearchTooSlow ? 'slow' : error instanceof SearchWithoutTurn ? 'no turn' : error));

describe('many searches at once', () => {
  test('60 of them leave room for everybody else, and nobody waits for long', async () => {
    await hanging(async () => {
      const start = performance.now();
      const all = Array.from({ length: 60 }, (_, i) => slow(search(`visitor ${i}`)));
      await expect.poll(lockWaiters).toBeGreaterThanOrEqual(2);
      const asked = performance.now();
      await sql`select 1`;
      expect(performance.now() - asked).toBeLessThan(within(300));
      expect(await lockWaiters()).toBe(2);
      expect(new Set(await Promise.all(all.slice(2)))).toEqual(new Set(['no turn']));
      expect(performance.now() - start).toBeLessThan(1800);
      await Promise.all(all);
    });
    // All places are free again.
    await stored({ a: [{}] });
    expect((await Promise.all([search('a'), search('b'), search('c'), search()])).map(({ total }) => total)).toEqual([1, 1, 1, 1]);
  });

  test('a visitor has one that runs and one that waits, and a newer one takes the place of that', async () => {
    await hanging(async () => {
      const first = slow(search('one'));
      await expect.poll(lockWaiters).toBe(1);
      const second = slow(search('one'));
      const start = performance.now();
      const third = slow(search('one'));
      expect(await second).toBe('no turn');
      expect(performance.now() - start).toBeLessThan(within(200));
      expect(await lockWaiters()).toBe(1);
      expect(await Promise.all([first, third])).toEqual(['slow', 'no turn']);
    });
    await stored({ a: [{}] });
    const last = await Promise.all([slow(search('one')), slow(search('one')), slow(search('one')), slow(search('one'))]);
    expect(last.at(-1)).toBe('found');
    // Nobody is remembered who does not search.
    expect(visitorsNow()).toBe(0);
  });

  test('somebody who has left waits no longer', async () => {
    await hanging(async () => {
      const first = slow(search('one'));
      await expect.poll(lockWaiters).toBe(1);
      const leaving = new AbortController();
      const start = performance.now();
      const second = slow(search('one', leaving.signal));
      leaving.abort();
      expect(await second).toBe('no turn');
      expect(await slow(search('two', leaving.signal))).toBe('no turn');
      expect(performance.now() - start).toBeLessThan(within(200));
      expect(await lockWaiters()).toBe(1);
      await first;
    });
    expect(visitorsNow()).toBe(0);
  });

  test('an error gives the place back, and only the time limit is called slow', async () => {
    for (let i = 0; i < 4; i++) await expect(searchLibrary(sql, { sort: 'nothing' as 'dps' }, { limit: 50, who: 'one' })).rejects.toMatchObject({ code: '42703' });
  });
});

test('the same value: the more frequent one first, then always the same order', async () => {
  await stored({ a: [{}], b: [{}], c: [{}], d: [{}], often: [{}, {}, {}, {}], twice: [{}, {}, {}] });
  const once = (await sql<{ fingerprint: string }[]>`select fingerprint from library_fit where seen = 1 order by id`).map(({ fingerprint }) => fingerprint);
  for (const sort of ['seen', 'dps', 'price'] as const) expect(await names({ sort }), sort).toEqual(['often', 'twice', ...once]);
});

test('a hit says what the fit is and does', async () => {
  await sql`insert into type_price (type_id, price) values (${RIFTER}, 1000000)`;
  await stored({ rat: [{ cap_stable: true, mutated: true, fits_all5: false, tank: 'hull' }, { ...npc, ref: '99' }, { ...npc, ref: '100' }] });
  const { hits } = await searchLibrary(sql, { sort: 'seen' }, { limit: 50 });
  expect(hits).toEqual([
    {
      id: expect.stringMatching(/^[0-9a-f-]{36}$/), ship: RIFTER, esf: '%esf/1\nRifter "rat"', parts: [{ type: RIFTER, quantity: 1 }],
      stats: { dps: 100, ehp: 5000, repair: 10, speed: 400, capStable: true }, tank: 'hull', price: 1_000_000,
      seen: 2, lastSeen: '2026-12-24', activity: 'npc', isMostly: true, region: DEKLEIN, tier: null, mutated: true, fitsAll5: false, outdated: false,
      source: { kind: 'killmail', ref: '100' }, video: null,
    },
  ]);
  expect(await libraryFit(sql, hits[0]!.id)).toEqual(hits[0]);
  expect(await libraryFit(sql, '00000000-0000-4000-8000-000000000000')).toBeNull();
});

test('a video says nothing about what a fit is lost to', async () => {
  await stored({ a: [{}, { ...npc, ref: '5' }] });
  await sql`insert into library_sighting (fit_id, source, ref, day) select id, 'video', 'abcdefghijk', '2026-12-20' from library_fit`;
  expect((await searchLibrary(sql, { sort: 'seen' }, { limit: 50 })).hits).toMatchObject([{ activity: 'npc', isMostly: true }]);
});

test('a killmail that comes again on another day is one loss, by what was said last', async () => {
  await stored({ a: [{}, { ref: '5' }] });
  await stored({ a: [{}, { ...npc, ref: '5' }] }, '2026-12-25');
  expect(await sql`select ref, day::text, region_id, activity, faction_id from library_sighting`).toEqual([
    { ref: '5', day: '2026-12-25', region_id: DEKLEIN, activity: 'npc', faction_id: GURISTAS },
  ]);
});

test('values from older game data are marked', async () => {
  await stored({ old: [{ build: BUILD - 1 }] });
  expect((await searchLibrary(sql, { sort: 'seen' }, { limit: 1 })).hits[0]).toMatchObject({ outdated: true });
});

test('activity is the most frequent one, and a place only what more than half of its losses have', async () => {
  await stored({
    half: [{}, npc, npc, npc, { ...npc, region: FORGE }, {}, {}],
    tie: [{}, npc, { ...npc, region: FORGE }],
    even: [{}, {}, npc],
    tiers: [{}, abyss(5), abyss(5), abyss(null)],
    unclear: [{}, abyss(5), abyss(null)],
  });
  const all = Object.fromEntries((await searchLibrary(sql, { sort: 'seen' }, { limit: 50 })).hits.map((hit) => [nameOf(hit), hit]));
  expect(all.half).toMatchObject({ activity: 'npc', region: DEKLEIN, seen: 6 });
  expect(all.tie).toMatchObject({ activity: 'npc', isMostly: true, region: null });
  expect(all.even).toMatchObject({ activity: 'npc', isMostly: false, seen: 2 });
  expect(all.tiers).toMatchObject({ activity: 'abyss', tier: 5, region: null });
  expect(all.unclear).toMatchObject({ activity: 'abyss', tier: null });
});

test('in a search for a place only the losses there count', async () => {
  await stored({ a: [{}, {}, {}, {}, { ...npc, ref: '7' }], b: [{}, npc, npc] });
  expect(await names({})).toEqual(['a', 'b']);
  const { hits } = await searchLibrary(sql, { sort: 'seen', activity: 'npc' }, { limit: 50 });
  expect(hits.map((hit) => [nameOf(hit), hit.seen, hit.activity, hit.region])).toEqual([['b', 2, 'npc', DEKLEIN], ['a', 1, 'npc', DEKLEIN]]);
  expect(hits[1]!.source.ref).toBe('7');
  // One loss has to be all of it.
  expect(await names({ activity: 'pvp', region: DEKLEIN })).toEqual([]);
});

describe('since a day', () => {
  const since = '2026-12-24';
  const seen = async (filter: Partial<Filter> = {}, from: string | null = since) =>
    (await searchLibrary(sql, { sort: 'seen', ...filter }, { limit: 50, ...(from && { since: from }) })).hits.map((hit) => [nameOf(hit), hit.seen]);
  beforeEach(async () => {
    await stored({ old: [{ dps: 900 }, {}, {}, {}], both: [{}, npc, npc, npc, { ref: '900' }] }, '2026-12-23');
    await stored({ both: [{ dps: 200 }, { ref: '901' }], fresh: [{ dps: 300 }, npc, npc] });
  });

  test('only what was lost since then is there, and only that counts', async () => {
    expect(await seen({}, null)).toEqual([['both', 5], ['old', 3], ['fresh', 2]]);
    expect(await seen({}, '2026-12-23')).toEqual([['both', 5], ['old', 3], ['fresh', 2]]);
    expect(await seen()).toEqual([['fresh', 2], ['both', 1]]);
    expect(await seen({}, '2026-12-25')).toEqual([]);
    const { total, hits } = await searchLibrary(sql, { sort: 'seen' }, { limit: 1, since });
    expect([total, hits.length]).toEqual([2, 1]);
  });

  test('activity, place and the killmail are those of the days', async () => {
    const { hits } = await searchLibrary(sql, { sort: 'seen' }, { limit: 50, since });
    expect(hits[1]).toMatchObject({ activity: 'pvp', isMostly: true, region: FORGE, lastSeen: since, source: { kind: 'killmail', ref: '901' } });
    expect(await seen({ activity: 'npc' })).toEqual([['fresh', 2]]);
    expect(await seen({ activity: 'npc' }, '2026-12-23')).toEqual([['both', 3], ['fresh', 2]]);
    expect(await seen({ region: FORGE })).toEqual([['both', 1]]);
    expect(await seen({ activity: 'pvp', region: DEKLEIN })).toEqual([]);
  });

  test('a fit from a video has no day and stays, with what was lost in the days', async () => {
    await sql`insert into library_sighting (fit_id, source, ref, day) select id, 'video', 'abcdefghijk', '2026-10-01' from library_fit where fingerprint in ('old', 'both')`;
    expect(await seen()).toEqual([['fresh', 2], ['both', 1]]);
    settings.youtube = true;
    expect(await seen()).toEqual([['fresh', 2], ['both', 1], ['old', 0]]);
    expect((await searchLibrary(sql, { sort: 'seen' }, { limit: 50, since })).hits[2]).toMatchObject({ source: { kind: 'video' }, video: 'abcdefghijk' });
    // Nobody knows where it was used.
    expect(await seen({ activity: 'pvp' })).toEqual([['both', 1]]);
  });

  test('every order and the other filters work with it', async () => {
    for (const sort of ['dps', 'ehp', 'repair', 'speed', 'price'] as const) expect((await seen({ sort })).map(([name]) => name), sort).toEqual(['fresh', 'both']);
    expect(await seen({ dps: 250 })).toEqual([['fresh', 2]]);
    expect(await seen({ price: 1 })).toEqual([]);
    expect(await names({}, { since, skills: {} })).toEqual(['fresh', 'both']);
  });
});

test('after each day a search needs none of the large rows', async () => {
  await stored({ a: [{}], b: [{}] });
  const [row] = await sql`select bool_and(relallvisible = relpages and relpages > 0) as ready from pg_class where relname in ('library_fit', 'library_sighting')`;
  expect(row).toEqual({ ready: true });
});

test('with skills a fit whose module needs more is left out', async () => {
  await stored({ easy: [{ required: { 3300: 1 } }], hard: [{ required: { 3300: 5, 3301: 1 } }], none: [{}] });
  expect((await names({}, { skills: { 3300: 5, 3301: 1 } })).sort()).toEqual(['easy', 'hard', 'none']);
  expect((await names({}, { skills: { 3300: 4, 3301: 5 } })).sort()).toEqual(['easy', 'none']);
  expect((await names({}, { skills: { 3300: 5 } })).sort()).toEqual(['easy', 'none']);
  expect(await names({}, { skills: {} })).toEqual(['none']);
  expect((await searchLibrary(sql, { sort: 'seen' }, { limit: 1, skills: {} })).total).toBe(1);
});

describe('prices', () => {
  const total = async (fingerprint: string) => (await sql<{ price: number }[]>`select price from library_price join library_fit on id = fit_id where fingerprint = ${fingerprint}`)[0]?.price ?? null;

  test('are asked for once a day, and value every fit whose parts all have one', async () => {
    eve.prices = [{ type_id: RIFTER, average_price: 100, adjusted_price: 5 }, { type_id: 2, adjusted_price: 7 }, { type_id: 3 }, { type_id: 4, average_price: 0, adjusted_price: 0 }];
    await stored({
      whole: [{ parts: [{ type: RIFTER, quantity: 1 }, { type: 2, quantity: 3 }, { type: 3, quantity: 1, worn: true }] }],
      unpriced: [{ parts: [{ type: RIFTER, quantity: 1 }, { type: 3, quantity: 1 }] }],
      free: [{ parts: [{ type: RIFTER, quantity: 1 }, { type: 4, quantity: 1 }] }],
      mutated: [{ parts: [{ type: RIFTER, quantity: 1 }, { type: 2, quantity: 1, unbuyable: 'mutated' }] }],
    });
    expect(await updatePrices(sql)).toBe(24 * 3_600_000);
    expect([await total('whole'), await total('unpriced'), await total('free'), await total('mutated')]).toEqual([121, null, null, null]);
    expect(logged('prices updated')).toMatchObject([{ types: 2, fits: 1 }]);
    const pause = await updatePrices(sql);
    expect(pause).toBeGreaterThan(23 * 3_600_000);
    expect(pause).toBeLessThanOrEqual(24 * 3_600_000);
    expect(eve.requests.filter(({ route }) => route === PRICES)).toHaveLength(1);

    await sql`update type_price set updated_at = now() - interval '25 hours'`;
    eve.prices = [{ type_id: RIFTER, average_price: 200 }];
    await updatePrices(sql);
    expect(await total('whole')).toBe(221);
    // As old as its oldest part.
    const [row] = await sql<{ hours: number }[]>`select extract(epoch from now() - priced_at)::int / 3600 as hours from library_price`;
    expect(row!.hours).toBe(25);
  });

  test('a new day is valued at once, and a fit that has other parts now anew', async () => {
    await sql`insert into type_price (type_id, price) values (${RIFTER}, 10), (2, 1)`;
    await stored({ a: [{}] });
    expect(await total('a')).toBe(10);
    await stored({ a: [{ parts: [{ type: RIFTER, quantity: 1 }, { type: 2, quantity: 5 }] }] }, '2026-12-25');
    expect(await total('a')).toBe(15);
    await stored({ a: [{ parts: [{ type: 3, quantity: 1 }] }] }, '2026-12-26');
    expect(await total('a')).toBeNull();
  });

  test('are not asked for without ZKILL_CONTACT', async () => {
    settings.zkill = false;
    await updatePrices(sql);
    expect(eve.requests).toEqual([]);
  });

  test('up to 10 MB are read, and no answer changes nothing', async () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => ({ type_id: i + 1, average_price: 123_456.78, adjusted_price: 123_456.78 }));
    eve.prices = many(100_000);
    expect(JSON.stringify(eve.prices).length).toBeGreaterThan(5 * 1024 * 1024);
    await updatePrices(sql);
    expect((await sql`select count(*)::int as n from type_price`)[0]!.n).toBe(100_000);
    await sql`update type_price set updated_at = now() - interval '25 hours'`;
    eve.prices = many(160_000);
    expect(JSON.stringify(eve.prices).length).toBeGreaterThan(10 * 1024 * 1024);
    await expect(updatePrices(sql)).rejects.toThrow('UNAVAILABLE');
    expect((await sql`select count(*)::int as n from type_price`)[0]!.n).toBe(100_000);
  });
});

test('a fit from the library or the adviser is kept with its origin and a note', async () => {
  const [account] = await sql<{ id: string }[]>`insert into account default values returning id`;
  const fit = { esf: '{}', name: 'x', shipTypeId: RIFTER };
  for (const origin of ['library', 'advisor'] as const) {
    const { fitId } = await createFit(sql, account!.id, fit, origin === 'advisor' ? { origin, originHash: 'x:F1', note: 'Woher' } : { origin, note: 'Woher' });
    expect(await getFit(sql, account!.id, fitId)).toMatchObject({ origin, note: 'Woher' });
  }
  const { fitId } = await createFit(sql, account!.id, fit, { origin: 'library' });
  expect(await getFit(sql, account!.id, fitId)).toMatchObject({ note: '' });
});

describe('the page', () => {
  let app: App;
  const start = (env: Record<string, string | undefined> = {}) => startApp({ DATABASE_URL: database.url, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, DATA_DIR: data.dir, ZKILL_CONTACT: undefined, ZKILL_URL: eve.url, ...env });
  beforeAll(async () => {
    app = await start({ ZKILL_CONTACT: 'zkill@fitsune.invalid' });
  });
  afterAll(() => app?.stop());
  const text = async (path = '/bibliothek', from = app, address?: string) => {
    const response = await from.client(address).fetch(path);
    return { status: response.status, location: response.headers.get('location'), html: (await response.text()).replaceAll('<!---->', '').replaceAll(/<!--[^>]*-->/g, '') };
  };

  test('without ZKILL_CONTACT it says what is missing and that nobody is asked', async () => {
    const bare = await start();
    try {
      const { status, html } = await text('/bibliothek', bare);
      expect(status).toBe(200);
      expect(html).toContain('Die Bibliothek ist nicht eingerichtet: es fehlt ZKILL_CONTACT');
      expect(html).toContain('Bis dahin fragt Fitsune nirgends nach Fits.');
      expect(html).not.toContain('<form method="get" action="/bibliothek"');
      expect(html).not.toContain('Fehlende Tage laden');
      // What came before stays, with its date.
      await stored({ a: [{}] }, '2026-10-30');
      const old = (await text('/bibliothek', bare)).html;
      expect(old).toContain('30.10.2026');
      expect(old).toContain('es fehlt ZKILL_CONTACT');
      expect(old).toContain('Rifter');
      expect(eve.requests).toEqual([]);
    } finally {
      await bare.stop();
    }
  });

  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const shown = (of: string) => of.split('-').reverse().join('.');
  const plain = (html: string) => html.replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ');

  test('it shows the last day, and on demand 7 or 30, and says which days those are and how many are missing', async () => {
    expect(plain((await text()).html)).toContain(`Noch ist kein Tag geladen. Der ${shown(day(1))} fehlt noch. Angemeldet kannst du sie laden.`);
    for (const ago of [1, 2, 10]) await stored({ [`fit ${ago}`]: [{ dps: ago }] }, day(ago));
    const hits = async (path: string) => plain((await text(path)).html);
    expect(await hits('/bibliothek')).toMatch(new RegExp(`${shown(day(1))} .*1 Fit\\.`));
    expect(await hits('/bibliothek')).not.toContain('fehlt noch');
    const week = await hits('/bibliothek?tage=7');
    expect(week).toContain(`${shown(day(7)).slice(0, -4)} bis ${shown(day(1))}`);
    expect(week).toMatch(/5 von 7 Tagen fehlen\. .*2 Fits\./);
    expect(await hits('/bibliothek?tage=30')).toMatch(/27 von 30 Tagen fehlen\. .*3 Fits\./);
    expect(await text('/bibliothek?tage=1')).toMatchObject({ status: 307, location: '/bibliothek' });
    expect(await text('/bibliothek?tage=8')).toMatchObject({ status: 307, location: '/bibliothek' });
    // The other choices keep it.
    const { html } = await text('/bibliothek?tage=7&schiff=587');
    expect(html).toContain('href="/bibliothek?tage=30&amp;schiff=587"');
    expect(html).toContain('<input type="hidden" form="search" name="tage" value="7"');
    expect(await hits('/bibliothek?dps=5000')).toContain('Kein Fit passt zu allen Filtern.');
  });

  test('what the rats do is from the chosen days only', async () => {
    await stored({ a: [{}, npc] }, day(1));
    for (const [ago, kills] of [[1, 5], [3, 30]] as const) {
      const one = { day: day(ago), region_id: DEKLEIN, kills };
      await sql`insert into npc_seen ${sql([{ ...one, faction_id: null, type_id: null }, { ...one, faction_id: 500020, type_id: null }, { ...one, faction_id: 500020, type_id: CORE_ADMIRAL }])}`;
    }
    expect(plain((await text(`/bibliothek?region=${DEKLEIN}`)).html)).toContain('noch zu wenig Killmails');
    expect(plain((await text(`/bibliothek?tage=7&region=${DEKLEIN}`)).html)).toContain('aus 35 Killmails');
    await sql`delete from npc_seen`;
  });

  test('days that zKillboard does not have are named and are not missing', async () => {
    for (const ago of [1, 2, 3, 5, 6, 7]) await stored({ [`fit ${ago}`]: [{ dps: ago }] }, day(ago));
    await sql`delete from library_archive`;
    await sql`insert into library_archive (totals, totals_at) values (${sql.json({ [day(1)]: 1 })}, now())`;
    const page = plain((await text('/bibliothek?tage=7')).html);
    expect(page).toContain(`zKillboard hat keine Verluste vom ${shown(day(4)).slice(0, -4)}`);
    expect(page).not.toContain('fehlt');
    await sql`delete from library_archive`;
  });

  test('a search without hits offers longer periods, too', async () => {
    await stored({ a: [{}] }, day(1));
    const { html } = await text('/bibliothek?dps=5000');
    expect(html).toMatch(/Oder such länger zurück:.*tage=7&amp;dps=5000/s);
    expect((await text('/bibliothek?tage=30&dps=5000')).html).not.toContain('Oder such länger zurück');
  });

  describe('who may say what is loaded', () => {
    const row = async () => (await sql`select keeps, wanted_from::text as wanted from library_archive`)[0];
    const post = (client: ReturnType<App['client']>, action: string, fields: Record<string, string> = {}, query = '') =>
      client.fetch(`/bibliothek?/${action}${query}`, { method: 'POST', body: new URLSearchParams(fields), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    beforeEach(() => sql`delete from library_archive`);

    test('whoever is logged in on the own computer loads, stops and keeps it current', async () => {
      const mara = await app.loginAs(90000001);
      const page = async () => plain((await (await mara.fetch('/bibliothek?tage=7')).text()).replaceAll(/<!--[^>]*-->/g, ''));
      // Nobody is there to load anything.
      expect(await page()).toMatch(/7 von 7 Tagen fehlen\. Es lädt nichts: Der Worker läuft nicht\. .* Fehlende Tage laden Laufend aktuell halten/);
      const answer = await post(mara, 'load', { days: '7' }, '&tage=7&schiff=587');
      expect([answer.status, answer.headers.get('location')]).toEqual([303, '/bibliothek?tage=7&schiff=587']);
      expect(await row()).toEqual({ keeps: true, wanted: day(7) });
      await sql`update library_archive set alive_at = now()`;
      expect(await page()).toMatch(/0 von 7 Tagen geladen \. Gleich geht es los\. Anhalten Laufend/);
      expect(await (await mara.fetch('/bibliothek/stand')).json()).toMatchObject({ keeps: true, alive: true, loading: { asked: true, done: 0, left: 7 } });
      await post(mara, 'stop');
      await post(mara, 'keep');
      expect(await row()).toEqual({ keeps: false, wanted: null });
      await post(mara, 'keep', { on: 'ja' });
      expect(await row()).toEqual({ keeps: true, wanted: null });
      for (const days of ['', '2', '365', '7 or true']) expect((await post(mara, 'load', { days })).status, days).toBe(400);
      expect((await post(mara, 'keep', { on: 'x' })).status).toBe(400);
      expect(await row()).toEqual({ keeps: true, wanted: null });
    });

    test('30 changes a minute are enough', async () => {
      const otto = await app.loginAs(90000002);
      for (let i = 0; i < 30; i++) expect((await post(otto, 'stop')).status).toBe(303);
      expect((await post(otto, 'load', { days: '7' })).status).toBe(429);
      expect((await row())?.wanted ?? null).toBeNull();
    });

    test('a guest sees no button and changes nothing', async () => {
      const { html } = await text();
      for (const word of ['Fehlende Tage laden', 'Laufend aktuell halten', 'npm run worker']) expect(html).not.toContain(word);
      for (const action of ['load', 'stop', 'keep']) expect((await post(app.client(), action, { days: '7' })).headers.get('location')).toBe('/');
      expect(await row()).toBeUndefined();
    });

    test('at a public address nobody does, also with a login', async () => {
      const { load, actions } = await import('../../src/routes/bibliothek/+page.server.ts');
      const { GET } = await import('../../src/routes/bibliothek/stand/+server.ts');
      settings.origin = 'https://fitsune.example';
      const event = () => ({
        depends() {}, setHeaders() {}, locals: { session: { accountId: '00000000-0000-4000-8000-000000000000', characterId: 1 } }, url: new URL('https://fitsune.example/bibliothek?pilot=all5'),
        getClientAddress: () => '203.0.113.93', request: new Request('https://fitsune.example/', { method: 'POST', body: new URLSearchParams({ days: '7' }) }),
      }) as never;
      for (const change of [...Object.values(actions), GET]) await expect((async () => change(event()))()).rejects.toMatchObject({ status: 403 });
      const guest = { ...(event() as object), locals: { session: null }, url: new URL('https://fitsune.example/bibliothek') } as never;
      expect(await load(guest)).toMatchObject({ work: null, signIn: false });
      expect(await row()).toBeUndefined();
    });

    test('at a public address the operator does, and only as long as the character is the one that was pinned', async () => {
      const { actions } = await import('../../src/routes/bibliothek/+page.server.ts');
      const { GET } = await import('../../src/routes/bibliothek/stand/+server.ts');
      const [mine, other] = await sql<{ id: string }[]>`insert into account (language) values ('de'), ('de') returning id`;
      await sql`insert into character (id, account_id, name, owner_hash) values (95000001, ${mine!.id}, 'Chef', 'mine')`;
      settings.origin = 'https://fitsune.example';
      settings.owner = 95000001;
      const event = (accountId: string) => ({
        setHeaders() {}, locals: { session: { accountId, characterId: 95000001 } }, url: new URL('https://fitsune.example/bibliothek'),
        request: new Request('https://fitsune.example/', { method: 'POST', body: new URLSearchParams({ days: '7' }) }),
      }) as never;
      try {
        await expect(actions.load(event(mine!.id))).rejects.toMatchObject({ status: 303 });
        expect(await row()).toMatchObject({ wanted: day(7) });
        expect((await GET(event(mine!.id))).status).toBe(200);
        await expect(actions.stop(event(other!.id))).rejects.toMatchObject({ status: 403 });
        // Sold: the character is there, but it is not the operator any more.
        await sql`insert into ai_owner values (95000001, 'somebody before')`;
        await expect(actions.stop(event(mine!.id))).rejects.toMatchObject({ status: 403 });
      } finally {
        await sql`delete from ai_owner`;
        await sql`delete from account where id in (${mine!.id}, ${other!.id})`;
      }
    });
  });

  test('the address loses what says nothing', async () => {
    await stored({ a: [{}] });
    expect(await text('/bibliothek?schiff=587&gruppe=&dps=&sort=seen&wer=1')).toMatchObject({ status: 307, location: '/bibliothek?schiff=587' });
    expect(await text('/bibliothek?schiff=x')).toMatchObject({ status: 307, location: '/bibliothek' });
    // What an English form sends gets the address everybody has.
    expect(await text('/bibliothek?preis=1,234.5&zahlen=en')).toMatchObject({ status: 307, location: '/bibliothek?preis=1234%2C5' });
    // A price in millions with a comma stays as it is.
    expect((await text('/bibliothek?preis=1,5')).status).toBe(200);
  });

  test('a search that takes too long asks to narrow it', async () => {
    await stored({ a: [{}] });
    await sql.begin(async (tx) => {
      await tx`lock table library_fit in access exclusive mode`;
      expect((await text()).html).toContain('Grenze die Suche ein');
    });
  });

  test('whoever has left the page is not searched for', async () => {
    await stored({ a: [{}] });
    const { load } = await import('../../src/routes/bibliothek/+page.server.ts');
    const visit = (signal: AbortSignal) =>
      load({ depends() {}, setHeaders() {}, locals: { session: null }, url: new URL('http://127.0.0.1/bibliothek'), getClientAddress: () => '203.0.113.92', request: { signal } } as never) as Promise<{ found: unknown }>;
    expect(await visit(new AbortController().signal)).toMatchObject({ found: { total: 1 } });
    expect((await visit(AbortSignal.abort())).found).not.toHaveProperty('total');
  });

  test('many searches of one visitor leave the turn to others, and the page says that there is none', async () => {
    await stored({ a: [{}] });
    await hanging(async () => {
      const mine = Array.from({ length: 4 }, () => text('/bibliothek', app, '203.0.113.90'));
      await expect.poll(lockWaiters).toBe(1);
      const other = text('/bibliothek', app, '203.0.113.91');
      // One of each.
      await expect.poll(lockWaiters).toBe(2);
      expect((await Promise.all(mine)).filter(({ html }) => html.includes('Gerade wird viel gesucht. Versuch es gleich noch einmal.'))).toHaveLength(3);
      await other;
    });
  });

  test('60 searches a minute and address', async () => {
    await stored({ a: [{}] });
    const address = '203.0.113.77';
    for (let i = 0; i < 60; i++) expect((await text('/bibliothek', app, address)).status).toBe(200);
    expect((await text('/bibliothek', app, address)).status).toBe(429);
    expect((await text('/bibliothek', app, '203.0.113.78')).status).toBe(200);
  });

  test('the workbench gets the fit with a line about its origin, and an unknown one is 404', async () => {
    await stored({ a: [{}, npc, npc] });
    const [row] = await sql<{ id: string }[]>`select id from library_fit`;
    const { status, html } = await text(`/werkbank?bibliothek=${row!.id}`);
    expect(status).toBe(200);
    expect(html).toContain('2-mal verloren, zuletzt am 24.12.2026, meist gegen NPCs in Deklein.');
    for (const id of ['', 'x', '00000000-0000-4000-8000-000000000000']) expect((await text(`/werkbank?bibliothek=${id}`)).status, id).toBe(404);
  });
});
