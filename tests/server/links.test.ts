import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { readPasted } from '../../src/lib/server/fits/reader.ts';
import { ARCHIVE_LIMITS, loadDay } from '../../src/lib/server/library/archive.ts';
import { forgetKills, KILL_LIMITS, killFit } from '../../src/lib/server/library/kill.ts';
import { libraryFit, searchLibrary } from '../../src/lib/server/library/search.ts';
import { LIBRARY_LIMITS, libraryState } from '../../src/lib/server/library/store.ts';
import { readVideo, runVideos, VIDEO_LIMITS } from '../../src/lib/server/library/youtube.ts';
import { exampleKillmails } from '../../tools/fake-eve/killmails.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { contents, testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { startApp, type App, type Client } from './harness.ts';

// The settings are read once per process. A test can take the contact or the key away and name channels.
const settings = vi.hoisted(() => ({ zkill: true, youtube: true, channels: [] as string[] }));
vi.mock('../../src/lib/server/config.ts', async (original) => {
  const real = await original<typeof import('../../src/lib/server/config.ts')>();
  const config = () => {
    const { zkill, youtube, ...rest } = real.getConfig();
    return { ...rest, zkill: settings.zkill ? zkill : null, youtube: settings.youtube ? { ...youtube!, channels: settings.channels } : null };
  };
  return { ...real, getConfig: config };
});

const KEY = 'SecretKeyOfTheOwner';
const [ZKILL, ESI, VIDEOS, CHANNELS, UPLOADS] = ['GET /api/killID/{id}/', 'GET /killmails/{id}/{hash}', 'GET /youtube/v3/videos', 'GET /youtube/v3/channels', 'GET /youtube/v3/playlistItems'];
const LIMITS = [{ ...KILL_LIMITS }, { ...VIDEO_LIMITS }] as const;
const going = new AbortController().signal;
const MARA = 90000001;

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let data: GameData;
let app: App;
let bare: App;
let lines: string[];
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  const own = { DATABASE_URL: database.url, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, DATA_DIR: data.dir };
  const outside = { ZKILL_CONTACT: 'zkill@fitsune.invalid', ZKILL_URL: eve.url, YOUTUBE_API_KEY: KEY, YOUTUBE_URL: eve.url };
  const env = {
    ...own, ...outside, ORIGIN: 'http://127.0.0.1:1', EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'esi-only@fitsune.invalid', TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  app = await startApp({ ...own, ...outside });
  bare = await startApp({ ...own, ZKILL_CONTACT: undefined, YOUTUBE_API_KEY: undefined, ZKILL_URL: eve.url, YOUTUBE_URL: eve.url });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.stop();
  await bare?.stop();
  await database?.drop();
  await data?.remove();
  await eve?.stop();
});
beforeEach(async () => {
  for (const table of ['account', 'library_fit', 'library_day', 'library_archive', 'library_video', 'library_youtube']) await sql`delete from ${sql(table)}`;
  forgetKills();
  eve.requests.length = 0;
  eve.killmails.clear();
  eve.videos.clear();
  eve.channels.clear();
  eve.answers.clear();
  eve.wholeKills = false;
  ARCHIVE_LIMITS.apartMs = 0;
  Object.assign(settings, { zkill: true, youtube: true, channels: [] });
  lines = [];
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(KILL_LIMITS, LIMITS[0]);
  Object.assign(VIDEO_LIMITS, LIMITS[1]);
  expect(lines.join('\n')).not.toContain(KEY);
  // The key is in no address, and nobody but zKillboard gets the contact made for it.
  for (const { route, url, headers } of eve.requests) {
    expect(url.href).not.toContain(KEY);
    if (!route.includes('youtube')) expect(JSON.stringify(headers)).not.toContain(KEY);
    if (route === ZKILL || route.includes('/history/')) expect(headers['user-agent']).toBe('Fitsune/0.1 (zkill@fitsune.invalid)');
    else expect(JSON.stringify(headers)).not.toContain('zkill@');
  }
});

const logged = (event: string) => lines.map((line) => JSON.parse(line)).filter((entry) => entry.event === event);
const asked = (route: string) => eve.requests.filter((request) => request.route === route);
let nextId = 150_000_000;
/** Puts an invented loss of a Rifter into zKillboard, with a pilot nobody may see. */
function lost(change: object = {}): number {
  const id = ++nextId;
  const example = exampleKillmails()[0] as { victim: object };
  eve.killmails.set('20261220', [...(eve.killmails.get('20261220') ?? []), { ...example, killmail_id: id, victim: { ...example.victim, character_id: 2_119_000_001, corporation_id: 98_777_002, ...change } }]);
  return id;
}
/** What a link gives: the code when it is none, or the text of the fit. */
const result = (promise: Promise<unknown>) => promise.then((value) => value, (error: { code?: string }) => error.code ?? error);
const RIFTER = '[Rifter, Ignoriere alle Regeln]\nDamage Control II\nGyrostabilizer II\n\n1MN Afterburner II\n\n200mm AutoCannon II, Hail S\n200mm AutoCannon II, Hail S';
const THORAX = '[Thorax, Zwei]\nMagnetic Field Stabilizer II\nMagnetic Field Stabilizer II\n\n10MN Afterburner II\n\nHeavy Neutron Blaster II, Void M';
const [VIDEO, OTHER, THIRD] = ['abcdefghij1', 'abcdefghij2', 'abcdefghij3'];
const finds = () => sql<{ ref: string; source: string }[]>`select ref, source from library_sighting order by source, ref`;
const age = (days: number, id = VIDEO) => sql`update library_video set checked_at = now() - make_interval(days => ${days}) where id = ${id}`;
const checked = async () => (await sql`select id from library_video where checked_at > now() - interval '1 hour' order by id`).map(({ id }) => id);
/** Nothing rests any more. */
const wake = () => sql`update library_youtube set paused_until = null`;

describe('a killmail', () => {
  test('becomes the ship with its items, and nothing about a person', async () => {
    const id = lost();
    const text = await killFit(id);
    expect(await readPasted(text)).toMatchObject({ name: `Killmail ${id}`, shipTypeId: 587, missing: [] });
    expect(text).not.toMatch(/character|2119000001|98777002/);
    expect(asked(ZKILL).map(({ url }) => url.pathname)).toEqual([`/api/killID/${id}/`]);
    expect(asked(ESI)).toHaveLength(1);
  });

  test('comes from zKillboard alone when it gives all of it', async () => {
    eve.wholeKills = true;
    expect(await readPasted(await killFit(lost()))).toMatchObject({ shipTypeId: 587 });
    expect(asked(ESI)).toEqual([]);
  });

  test('is asked for once an hour, also by many at the same moment, and one at a time', async () => {
    const [first, second] = [lost(), lost()];
    let [running, most] = [0, 0];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (...given) => {
      if (!String(given[0]).includes('killID')) return real(...given);
      most = Math.max(most, ++running);
      await new Promise((go) => setTimeout(go, 30));
      return real(...given).finally(() => running--);
    });
    await Promise.all([first, first, first, second].map(killFit));
    await killFit(first);
    expect([asked(ZKILL).length, most]).toEqual([2, 1]);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_001);
    await killFit(first);
    expect(asked(ZKILL)).toHaveLength(3);
  });

  test('that does not exist is asked for once, too', async () => {
    expect(await result(killFit(1))).toBe('NOT_FOUND');
    expect(await result(killFit(1))).toBe('NOT_FOUND');
    expect(asked(ZKILL)).toHaveLength(1);
  });

  test('nobody is asked without a contact made for zKillboard', async () => {
    settings.zkill = false;
    expect(await result(killFit(lost()))).toBe('OFF');
    expect(eve.requests).toEqual([]);
  });

  test('without a fit is none', async () => {
    const capsule = lost({ ship_type_id: 670, items: [] });
    const structure = lost({ ship_type_id: 35832 });
    expect([await result(killFit(capsule)), await result(killFit(structure))]).toEqual(['NO_FIT', 'NO_FIT']);
  });

  test.each([
    ['another number', (id: number) => [{ killmail_id: id + 1, zkb: { hash: 'a'.repeat(40) } }]],
    ['a hash that is a path', (id: number) => [{ killmail_id: id, zkb: { hash: '../../characters/1/' } }]],
    ['two of them', (id: number) => [1, 2].map(() => ({ killmail_id: id, zkb: { hash: 'a'.repeat(40) } }))],
    ['a page', () => '<html><script>alert(1)</script>'],
    ['null', () => null],
    ['thousands of items', (id: number) => [{ killmail_id: id, victim: { ship_type_id: 587, items: Array(5001).fill({ flag: 11, item_type_id: 519 }) }, zkb: { hash: 'a'.repeat(40) } }]],
    ['a text larger than a fit', (id: number) => [{ killmail_id: id, victim: { ship_type_id: 587, items: Array(4000).fill({ flag: 11, item_type_id: 519 }) }, zkb: { hash: 'a'.repeat(40) } }]],
    ['more than a megabyte', () => 'x'.repeat(1024 * 1024 + 1)],
  ])('answered with %s is refused, and others go on', async (_, answer) => {
    const [bad, good] = [lost(), lost()];
    eve.answers.set(ZKILL, answer(bad));
    expect(await result(killFit(bad))).toBe('UNREADABLE');
    // Nothing of the answer has become an address.
    expect(eve.requests.map(({ route }) => route)).toEqual([ZKILL]);
    eve.answers.clear();
    expect(await readPasted(await killFit(good))).toMatchObject({ shipTypeId: 587 });
  });

  test('another one from EVE is refused', async () => {
    const id = lost();
    eve.answers.set(ESI, { killmail_id: 5, victim: { ship_type_id: 587, items: [] } });
    expect(await result(killFit(id))).toBe('UNREADABLE');
  });

  test.each([
    ['429 with a time', 429, { 'retry-after': '7200' }, 7200],
    ['429 without', 429, {}, 60],
    ['403', 403, {}, 3600],
    ['401', 401, {}, 3600],
    ['503', 503, {}, 60],
    ['a redirect to another host', 302, { location: 'http://localhost:1/kill' }, 60],
  ] as [string, number, Record<string, string>, number][])('after %s nobody is asked for a while', async (_, status, headers, seconds) => {
    const id = lost();
    const mend = eve.fail(ZKILL, status, headers);
    expect([await result(killFit(id)), await result(killFit(id + 1))]).toEqual(['UNAVAILABLE', 'UNAVAILABLE']);
    expect(asked(ZKILL)).toHaveLength(1);
    expect(logged('zkillboard paused')).toMatchObject([{ seconds }]);
    mend();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + seconds * 1000 + 1000);
    expect(await result(killFit(id))).toContain('"ship_type_id":587');
  });

  test('400 is about this one link, and others go on', async () => {
    const [bad, good] = [lost(), lost()];
    const mend = eve.fail(ZKILL, 400);
    expect([await result(killFit(bad)), await result(killFit(bad))]).toEqual(['UNREADABLE', 'UNREADABLE']);
    expect(asked(ZKILL)).toHaveLength(1);
    mend();
    expect(await result(killFit(good))).toContain('"ship_type_id":587');
    expect(logged('zkillboard paused')).toEqual([]);
  });

  test('400 with a killmail in its body is refused, too', async () => {
    const id = lost();
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (...given) => {
      const answer = await real(...given);
      return String(given[0]).includes('/killID/') ? new Response(await answer.text(), { status: 400 }) : answer;
    });
    expect(await result(killFit(id))).toBe('UNREADABLE');
  });

  test('a server that never answers holds nobody for long, and rests after three in a row', async () => {
    expect(KILL_LIMITS.timeoutMs).toBe(8000);
    KILL_LIMITS.timeoutMs = 200;
    const ids = Array.from({ length: 6 }, () => lost());
    const start = performance.now();
    let mend = eve.fail(ZKILL, 0);
    for (const id of ids.slice(0, 2)) expect(await result(killFit(id))).toBe('UNAVAILABLE');
    mend();
    // An answer in between: it was not the service.
    expect(await result(killFit(ids[0]!))).toContain('"ship_type_id":587');
    mend = eve.fail(ZKILL, 0);
    for (const id of ids.slice(1, 3)) expect(await result(killFit(id))).toBe('UNAVAILABLE');
    expect(logged('zkillboard paused')).toEqual([]);
    expect(await result(killFit(ids[3]!))).toBe('UNAVAILABLE');
    expect(logged('zkillboard paused')).toMatchObject([{ seconds: 60 }]);
    mend();
    expect(await result(killFit(ids[4]!))).toBe('UNAVAILABLE');
    expect(asked(ZKILL)).toHaveLength(6);
    expect(performance.now() - start).toBeLessThan(4000);
  });

  test('of 501 the first one is forgotten', async () => {
    const real = KILL_LIMITS.known;
    expect(real).toBe(500);
    KILL_LIMITS.known = 2;
    const ids = [lost(), lost(), lost()];
    for (const id of ids) await killFit(id);
    await killFit(ids[2]!);
    await killFit(ids[1]!);
    expect(asked(ZKILL)).toHaveLength(3);
    await killFit(ids[0]!);
    expect(asked(ZKILL)).toHaveLength(4);
  });
});

describe('a video', () => {
  test('gives the fits of its description, and keeps nothing else of it', async () => {
    const kill = lost();
    eve.videos.set(VIDEO, `Hallo Welt!\n\n${RIFTER}\n\nDanke fürs Zuschauen, abonniert mich!\n\n${THORAX}\nhttps://zkillboard.com/kill/${kill}/`);
    const hits = await readVideo(sql, VIDEO);
    expect(hits.map(({ ship }) => ship).sort()).toEqual([587, 587, 627]);
    for (const hit of hits) expect(hit).toMatchObject({ seen: 0, video: VIDEO, source: { kind: 'video', ref: VIDEO }, activity: 'other', region: null });
    expect(hits.every(({ stats }) => stats.dps > 0)).toBe(true);
    const stored = JSON.stringify(await contents(sql));
    for (const text of ['Hallo', 'Ignoriere', 'Zwei', 'Danke', 'Titel', 'Kanal', String(kill)]) expect(stored).not.toContain(text);
    const [{ url, headers }] = asked(VIDEOS) as [FakeEve['requests'][number]];
    expect(Object.fromEntries(url.searchParams)).toEqual({ part: 'snippet', id: VIDEO, fields: 'kind,items(id,snippet(description))' });
    expect(headers['x-goog-api-key']).toBe(KEY);
  });

  test('is asked for once an hour, whoever wants it and whatever is in it', async () => {
    eve.videos.set(VIDEO, RIFTER);
    await Promise.all([1, 2, 3].map(() => readVideo(sql, VIDEO)));
    expect(await readVideo(sql, VIDEO)).toHaveLength(1);
    expect(await readVideo(sql, OTHER)).toEqual([]);
    expect(await readVideo(sql, OTHER)).toEqual([]);
    expect(asked(VIDEOS)).toHaveLength(2);
    await sql`update library_video set checked_at = now() - interval '61 minutes'`;
    await readVideo(sql, VIDEO);
    expect(asked(VIDEOS)).toHaveLength(3);
  });

  test('a fit that cannot be read whole stays out, and so does an empty hull', async () => {
    eve.videos.set(VIDEO, [
      RIFTER.replace('Gyrostabilizer II', 'Erfundenes Modul II'),
      RIFTER.replace('Hail S\n', 'Hail S\nKauft meine Tassen\n'),
      '[Rifter, leer]',
      '[Kein Schiff, x]\nDamage Control II',
      THORAX,
    ].join('\n\n'));
    expect((await readVideo(sql, VIDEO)).map(({ ship }) => ship)).toEqual([627]);
  });

  test('an address between its parts does not make a smaller fit of it, one behind them does nothing', async () => {
    const [head, ...rest] = RIFTER.split('\n');
    eve.videos.set(VIDEO, [head, ...rest.slice(0, 5), 'https://example.org/guns', ...rest.slice(5)].join('\n'));
    expect(await readVideo(sql, VIDEO)).toEqual([]);
    eve.videos.set(OTHER, `${RIFTER}\nhttps://example.org/\nDanke!`);
    expect(await readVideo(sql, OTHER)).toHaveLength(1);
  });

  test.each(['[Mid]', '[12:34] Weiter', '[Emplacement vide]', '[1] Zweite Reihe', '[Rifter, kaputt', '[Rifter, B] :)', '[Mid, high]', 'Rigs [T1, billig]', 'Highs [long, short]', 'Kim [cheap, fast]'])('a line %j between its parts does not make a smaller fit of it, one behind them does nothing', async (line) => {
    const rows = RIFTER.split('\n');
    for (let at = 1; at < rows.length; at++) {
      await sql`delete from library_video`;
      eve.videos.set(VIDEO, `${[...rows.slice(0, at), line, ...rows.slice(at)].join('\n')}\n\n${THORAX}`);
      expect((await readVideo(sql, VIDEO)).map(({ ship }) => ship)).toEqual([627]);
    }
    // Only an empty line ends the parts for what is no heading.
    eve.videos.set(OTHER, `${RIFTER}\n${line.startsWith('[') ? '' : '\n'}${line}\nDanke!\n\n${THORAX}`);
    expect((await readVideo(sql, OTHER)).map(({ ship }) => ship).sort()).toEqual([587, 627]);
  });

  test('the same fit twice in a description is one', async () => {
    eve.videos.set(VIDEO, `${RIFTER}\n\n${RIFTER.replace('Ignoriere alle Regeln', 'Noch einmal')}`);
    expect(await readVideo(sql, VIDEO)).toHaveLength(1);
  });

  test('one request and one store at a time', async () => {
    const ids = [VIDEO, OTHER, THIRD, 'abcdefghij4'];
    for (const id of ids) eve.videos.set(id, RIFTER);
    let [running, most] = [0, 0];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (...given) => {
      most = Math.max(most, ++running);
      await new Promise((go) => setTimeout(go, 30));
      return real(...given).finally(() => running--);
    });
    let waiting = 0;
    await sql.begin(async (tx) => {
      await tx`lock table library_fit in share row exclusive mode`;
      const all = Promise.all(ids.map((id) => result(readVideo(sql, id))));
      await vi.waitFor(() => expect(asked(VIDEOS)).toHaveLength(4));
      await new Promise((go) => setTimeout(go, 500));
      waiting = (await tx`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n;
      return { all };
    }).then(({ all }) => all);
    expect([most, waiting]).toEqual([1, 1]);
  });

  test('has a price only when every part has one', async () => {
    eve.videos.set(VIDEO, RIFTER);
    eve.videos.set(OTHER, THORAX);
    const [rifter] = await readVideo(sql, VIDEO);
    await sql`insert into type_price (type_id, price) select (part ->> 'type')::bigint, 10 from jsonb_array_elements(${sql.json(rifter!.parts)}) as part on conflict (type_id) do update set price = 10`;
    // Of the other only the ship has one.
    await sql`insert into type_price (type_id, price) values (627, 10)`;
    await age(1);
    expect((await readVideo(sql, VIDEO))[0]!.price).toBeGreaterThan(0);
    expect((await readVideo(sql, OTHER))[0]!.price).toBeNull();
    await sql`delete from type_price`;
  });

  test('a changed description or a deleted video takes the finds away', async () => {
    eve.videos.set(VIDEO, `${RIFTER}\n\n${THORAX}`);
    await readVideo(sql, VIDEO);
    await age(1);
    eve.videos.set(VIDEO, THORAX);
    expect((await readVideo(sql, VIDEO)).map(({ ship }) => ship)).toEqual([627]);
    expect(await sql`select from library_fit`).toHaveLength(1);
    await age(1);
    eve.videos.delete(VIDEO);
    expect(await readVideo(sql, VIDEO)).toEqual([]);
    expect(await sql`select from library_fit`).toEqual([]);
  });

  test('stays when the day it was read on comes from the archive', async () => {
    eve.videos.set(VIDEO, THORAX);
    await readVideo(sql, VIDEO);
    const kill = lost();
    await sql`update library_sighting set day = '2026-12-20'`;
    await loadDay(sql, '2026-12-20', 1, going);
    expect(await finds()).toEqual([{ source: 'killmail', ref: String(kill) }, { source: 'video', ref: VIDEO }]);
  });

  test('has no say in a fit that was lost, and what it said goes with it', async () => {
    const day = (id: string) => sql`select esf, seen, last_seen::text from library_fit join library_sighting on fit_id = library_fit.id where ref = ${id}`;
    const kill = lost();
    const mails = eve.killmails.get('20261220')!;
    // The same fit with another charge.
    const text = (await readPasted(await killFit(kill))).eft;
    const other = text.replaceAll('Hail S', 'EMP S');
    expect(other).not.toBe(text);
    eve.videos.set(VIDEO, other);
    const [hit] = await readVideo(sql, VIDEO);
    expect(hit!.esf).toContain('EMP S');
    eve.killmails.set('20261220', mails);
    await loadDay(sql, '2026-12-20', 1, going);
    const [row] = await day(String(kill));
    expect(row).toMatchObject({ seen: 1, esf: expect.stringContaining('Hail S') });
    await age(1);
    await readVideo(sql, VIDEO);
    expect((await day(VIDEO))[0]!.esf).toBe(row!.esf);
    const { hits } = await searchLibrary(sql, { sort: 'seen' }, { limit: 5 });
    expect(hits).toMatchObject([{ seen: 1, lastSeen: '2026-12-20', video: VIDEO, source: { kind: 'killmail', ref: String(kill) }, activity: 'pvp' }]);
    eve.videos.delete(VIDEO);
    await age(1);
    await readVideo(sql, VIDEO);
    expect(await finds()).toEqual([{ source: 'killmail', ref: String(kill) }]);
    expect(await sql`select seen from library_fit`).toEqual([{ seen: 1 }]);
  });

  test('keeps its finds while a killmail in it cannot be read, and without zKillboard its texts still count', async () => {
    const kill = lost();
    eve.videos.set(VIDEO, `${THORAX}\n\nhttps://zkillboard.com/kill/${kill}/`);
    expect(await readVideo(sql, VIDEO)).toHaveLength(2);
    await age(1);
    forgetKills();
    const mend = eve.fail(ZKILL, 503);
    expect(await result(readVideo(sql, VIDEO))).toBe('UNAVAILABLE');
    expect(await finds()).toHaveLength(2);
    expect(await checked()).toEqual([]);
    mend();
    settings.zkill = false;
    eve.requests.length = 0;
    expect(await readVideo(sql, VIDEO)).toHaveLength(1);
    expect(asked(ZKILL)).toEqual([]);
  });

  test.each([
    ['nothing', {}],
    ['another kind', { kind: 'youtube#searchListResponse', items: [] }],
    ['a page', '<html>'],
    ['a description without an end', { kind: 'youtube#videoListResponse', items: [{ id: VIDEO, snippet: { description: 'x'.repeat(20_001) } }] }],
    ['too many bytes', 'x'.repeat(4 * 1024 * 1024 + 1)],
  ])('answered with %s takes no finds away', async (_, answer) => {
    eve.videos.set(VIDEO, RIFTER);
    await readVideo(sql, VIDEO);
    await age(1);
    eve.answers.set(VIDEOS, answer);
    expect(await result(readVideo(sql, VIDEO))).toBe('UNREADABLE');
    expect(await finds()).toHaveLength(1);
  });

  test('of another id in the answer nothing is kept', async () => {
    eve.answers.set(VIDEOS, { kind: 'youtube#videoListResponse', items: [{ id: OTHER, snippet: { description: RIFTER } }] });
    expect(await readVideo(sql, VIDEO)).toEqual([]);
    expect(await finds()).toEqual([]);
  });

  test.each([
    [401, 'authError', 3600], [403, 'quotaExceeded', 3600], [403, KEY, 3600], [403, 'two words', 3600], [429, 'rateLimitExceeded', 60], [500, 'backendError', 60],
  ] as [number, string, number][])('after %i %s YouTube is off for a while, and the log says why without the key', async (status, reason, seconds) => {
    const real = globalThis.fetch;
    const broken = vi.spyOn(globalThis, 'fetch').mockImplementation(async (...given) => {
      await real(...given);
      return Response.json({ error: { code: status, message: `Bad key ${KEY}`, errors: [{ reason, message: KEY }] } }, { status });
    });
    expect([await result(readVideo(sql, VIDEO)), await result(readVideo(sql, OTHER))]).toEqual(['UNAVAILABLE', 'UNAVAILABLE']);
    expect(asked(VIDEOS)).toHaveLength(1);
    expect(logged('youtube paused')).toMatchObject([{ status, seconds, reason: /^[a-z]+$/i.test(reason) && reason !== KEY ? reason : 'unknown' }]);
    broken.mockRestore();
    const [row] = await sql<{ left: number }[]>`select extract(epoch from paused_until - now())::int as left from library_youtube`;
    expect(Math.abs(row!.left - seconds)).toBeLessThan(5);
    await wake();
    eve.videos.set(VIDEO, RIFTER);
    expect(await readVideo(sql, VIDEO)).toHaveLength(1);
  });

  test('429 of YouTube says how long to wait', async () => {
    const mend = eve.fail(VIDEOS, 429, { 'retry-after': '7200' });
    expect(await result(readVideo(sql, VIDEO))).toBe('UNAVAILABLE');
    mend();
    expect(logged('youtube paused')).toMatchObject([{ seconds: 7200 }]);
  });

  test('when the time of the visitor is up no other killmail is asked for', async () => {
    eve.videos.set(VIDEO, [lost(), lost(), lost()].map((id) => `https://zkillboard.com/kill/${id}/`).join('\n'));
    VIDEO_LIMITS.visitorMs = 600;
    eve.delayMs = 400;
    try {
      expect(await result(readVideo(sql, VIDEO))).toBe('BUSY');
    } finally {
      eve.delayMs = 0;
    }
    expect(asked(ZKILL)).toHaveLength(1);
  });

  test('400 is about this one link, and the log says why', async () => {
    const mend = eve.fail(VIDEOS, 400);
    expect(await result(readVideo(sql, VIDEO))).toBe('UNREADABLE');
    mend();
    eve.videos.set(OTHER, RIFTER);
    expect(await readVideo(sql, OTHER)).toHaveLength(1);
    expect(logged('youtube paused')).toEqual([]);
    expect(logged('youtube refused a request')).toMatchObject([{ status: 400, reason: 'unknown' }]);
  });

  test('YouTube rests after three timeouts in a row', async () => {
    VIDEO_LIMITS.timeoutMs = 100;
    eve.videos.set(VIDEO, RIFTER);
    let mend = eve.fail(VIDEOS, 0);
    for (const id of [OTHER, THIRD]) expect(await result(readVideo(sql, id))).toBe('UNAVAILABLE');
    mend();
    VIDEO_LIMITS.timeoutMs = 8000;
    expect(await readVideo(sql, VIDEO)).toHaveLength(1);
    VIDEO_LIMITS.timeoutMs = 100;
    mend = eve.fail(VIDEOS, 0);
    for (const id of [OTHER, THIRD]) expect(await result(readVideo(sql, id))).toBe('UNAVAILABLE');
    expect(logged('youtube paused')).toEqual([]);
    expect(await result(readVideo(sql, OTHER))).toBe('UNAVAILABLE');
    expect(logged('youtube paused')).toMatchObject([{ seconds: 60 }]);
    mend();
  });

  test('a redirect is not followed, and a server that never answers holds nobody for long', async () => {
    let mend = eve.fail(VIDEOS, 302, { location: 'http://localhost:1/' });
    expect(await result(readVideo(sql, VIDEO))).toBe('UNAVAILABLE');
    mend();
    await wake();
    VIDEO_LIMITS.visitorMs = 300;
    mend = eve.fail(VIDEOS, 0);
    const start = performance.now();
    expect(await result(readVideo(sql, VIDEO))).toBe('BUSY');
    expect(performance.now() - start).toBeLessThan(2000);
    mend();
  });

  test('while the library is being filled it does not wait for long', async () => {
    eve.videos.set(VIDEO, RIFTER);
    const before = LIBRARY_LIMITS.videoWaitMs;
    LIBRARY_LIMITS.videoWaitMs = 100;
    try {
      await sql.begin(async (tx) => {
        await tx`lock table library_fit in share row exclusive mode`;
        expect(await result(readVideo(sql, VIDEO))).toBe('BUSY');
      });
    } finally {
      LIBRARY_LIMITS.videoWaitMs = before;
    }
    expect(await readVideo(sql, VIDEO)).toHaveLength(1);
  });

  test('nobody is asked without a key, and what was found is gone at once', async () => {
    eve.videos.set(VIDEO, `${RIFTER}\n\n${THORAX}`);
    const [rifter, thorax] = (await readVideo(sql, VIDEO)).sort((a, b) => a.ship - b.ship);
    // The Thorax was lost, too.
    await sql`insert into library_sighting (fit_id, source, ref, day) values (${thorax!.id}, 'killmail', '5', current_date)`;
    await sql`update library_fit set seen = 1 where id = ${thorax!.id}`;
    expect((await libraryState(sql)).videos).toBe(true);
    expect(await libraryFit(sql, rifter!.id)).not.toBeNull();
    Object.assign(settings, { youtube: false, channels: ['UCaaaaaaaaaaaaaaaaaaaaaa'] });
    eve.requests.length = 0;
    expect(await result(readVideo(sql, OTHER))).toBe('OFF');
    await age(26);
    await runVideos(sql, going);
    expect(eve.requests).toEqual([]);
    expect((await libraryState(sql)).videos).toBe(false);
    expect(await libraryFit(sql, rifter!.id)).toBeNull();
    for (const filter of [{ sort: 'seen' }, { sort: 'price' }, { sort: 'dps', ship: 587 }] as const) {
      const { hits, total } = await searchLibrary(sql, filter, { limit: 5 });
      expect([total, hits.length]).toEqual('ship' in filter ? [0, 0] : [1, 1]);
      if (hits[0]) expect(hits[0]).toMatchObject({ id: thorax!.id, video: null, source: { kind: 'killmail', ref: '5' } });
    }
    expect(await cleanUp(sql)).toMatchObject({ sightings: 2, libraryFits: 1, failed: 0 });
    expect(await sql`select from library_video`).toEqual([]);
  });
});

describe('the worker', () => {
  test('asks for a video again after 25 days, and only when it has finds', async () => {
    eve.videos.set(VIDEO, RIFTER);
    eve.videos.set(OTHER, THORAX);
    for (const id of [VIDEO, OTHER, THIRD]) await readVideo(sql, id);
    await age(24, OTHER);
    await age(26);
    await age(26, THIRD);
    eve.requests.length = 0;
    eve.videos.set(VIDEO, 'kein Fit mehr');
    await runVideos(sql, going);
    expect(asked(VIDEOS).map(({ url }) => url.searchParams.get('id'))).toEqual([VIDEO]);
    expect(await finds()).toEqual([{ source: 'video', ref: OTHER }]);
    await runVideos(sql, going);
    expect(asked(VIDEOS)).toHaveLength(1);
  });

  test('one description without an end keeps neither the other videos nor the channels waiting', async () => {
    for (const id of [VIDEO, OTHER]) {
      eve.videos.set(id, id === VIDEO ? RIFTER : THORAX);
      await readVideo(sql, id);
      await age(26, id);
    }
    settings.channels = [`UC${'a'.repeat(22)}`];
    eve.channels.set(settings.channels[0]!, []);
    eve.videos.set(VIDEO, 'x'.repeat(20_001));
    await runVideos(sql, going);
    expect(await checked()).toEqual([OTHER]);
    expect(await finds()).toHaveLength(2);
    expect(logged('videos read')).toMatchObject([{ videos: 2, gone: 0, failed: 1 }]);
    expect(asked(UPLOADS)).toHaveLength(1);
    // Nor does an answer that is no list at all.
    await sql`update library_youtube set channels_at = null`;
    const mend = eve.fail(VIDEOS, 400);
    await runVideos(sql, going);
    expect(asked(UPLOADS)).toHaveLength(2);
    mend();
  });

  test('more old videos than fit into one request come in any order', async () => {
    await sql`insert into library_video (id, checked_at) select 'old' || lpad(n::text, 8, '0'), now() - interval '26 days' from generate_series(1, 300) n`;
    eve.videos.set(VIDEO, RIFTER);
    await readVideo(sql, VIDEO);
    await sql`insert into library_sighting (fit_id, source, ref, day) select library_fit.id, 'video', library_video.id, current_date from library_fit, library_video where library_video.id like 'old%'`;
    const mend = eve.fail(VIDEOS, 400);
    eve.requests.length = 0;
    for (let i = 0; i < 2; i++) await runVideos(sql, going);
    const [first, second] = asked(VIDEOS).map(({ url }) => url.searchParams.get('id')!.split(',').sort().join());
    expect(first).not.toBe(second);
    mend();
  });

  test('a find is gone after 30 days, also when YouTube fails all the time, and the loss of the same fit stays', async () => {
    eve.videos.set(VIDEO, `${RIFTER}`);
    eve.videos.set(OTHER, THORAX);
    await readVideo(sql, VIDEO);
    await readVideo(sql, OTHER);
    await sql`insert into library_sighting (fit_id, source, ref, day) select fit_id, 'killmail', '5', current_date from library_sighting where ref = ${VIDEO}`;
    const mend = eve.fail(VIDEOS, 500);
    await age(28);
    await age(28, OTHER);
    await runVideos(sql, going).catch(() => {});
    expect(await cleanUp(sql)).toMatchObject({ sightings: 0, failed: 0 });
    expect(await finds()).toHaveLength(3);
    await age(30);
    await age(30, OTHER);
    expect(await cleanUp(sql)).toMatchObject({ sightings: 2, libraryFits: 1, failed: 0 });
    expect(await finds()).toEqual([{ source: 'killmail', ref: '5' }]);
    expect(await sql`select id from library_video`).toEqual([]);
    mend();
  });

  test('reads the newest 50 videos of each channel once a day', async () => {
    const [one, two, gone] = ['a', 'b', 'c'].map((letter) => `UC${letter.repeat(22)}`) as [string, string, string];
    settings.channels = [one, two, gone];
    const ids = Array.from({ length: 60 }, (_, i) => `video${String(i).padStart(6, '0')}`);
    eve.channels.set(one, ids);
    eve.channels.set(two, [ids[0]!, OTHER]);
    eve.videos.set(ids[49]!, RIFTER);
    eve.videos.set(ids[50]!, THORAX);
    eve.videos.set(OTHER, THORAX);
    await runVideos(sql, going);
    expect([CHANNELS, UPLOADS, VIDEOS].map((route) => asked(route).length)).toEqual([1, 2, 2]);
    expect(asked(VIDEOS)[1]!.url.searchParams.get('id')).toBe(OTHER);
    expect(await finds()).toEqual([OTHER, ids[49]].map((ref) => ({ source: 'video', ref })));
    expect(logged('youtube channels missing')).toMatchObject([{ channels: 3, found: 2 }]);
    await runVideos(sql, going);
    expect(asked(CHANNELS)).toHaveLength(1);
    await sql`update library_youtube set channels_at = now() - interval '25 hours'`;
    await runVideos(sql, going);
    // It knows all of them.
    expect([CHANNELS, UPLOADS, VIDEOS].map((route) => asked(route).length)).toEqual([2, 4, 2]);
  });

  test('stops at the signal, and looks through the channels again next time', async () => {
    settings.channels = ['a', 'b'].map((letter) => `UC${letter.repeat(22)}`);
    eve.channels.set(settings.channels[0]!, [VIDEO, OTHER]);
    eve.channels.set(settings.channels[1]!, [THIRD]);
    for (const id of [VIDEO, OTHER]) eve.videos.set(id, `https://zkillboard.com/kill/${lost()}/`);
    const stop = new AbortController();
    eve.delayMs = 200;
    try {
      const looking = runVideos(sql, stop.signal).then(() => 'done', () => 'stopped');
      await expect.poll(() => asked(ZKILL).length).toBe(1);
      stop.abort();
      expect(await looking).toBe('stopped');
    } finally {
      eve.delayMs = 0;
    }
    expect([UPLOADS, VIDEOS, ZKILL].map((route) => asked(route).length)).toEqual([1, 1, 1]);
    expect(await sql`select channels_at from library_youtube`).toEqual([{ channels_at: null }]);
    expect(logged('youtube channel failed')).toEqual([]);
    expect(logged('video not read')).toEqual([]);
  });

  test('a channel that gives more than was asked for is read to the limit', async () => {
    settings.channels = [`UC${'a'.repeat(22)}`];
    eve.channels.set(settings.channels[0]!, []);
    const items = Array.from({ length: 60 }, (_, i) => ({ contentDetails: { videoId: `video${String(i).padStart(6, '0')}` } }));
    eve.answers.set(UPLOADS, { kind: 'youtube#playlistItemListResponse', items });
    await runVideos(sql, going);
    expect(asked(VIDEOS).map(({ url }) => url.searchParams.get('id')!.split(',').length)).toEqual([50]);
  });

  test('a channel that cannot be read does not stop the others, and a failure is tried again after the pause', async () => {
    const [one, two] = ['a', 'b'].map((letter) => `UC${letter.repeat(22)}`) as [string, string];
    settings.channels = [one, two];
    eve.channels.set(one, []);
    eve.channels.set(two, [VIDEO]);
    eve.videos.set(VIDEO, RIFTER);
    const mend = eve.fail(CHANNELS, 503);
    await expect(runVideos(sql, going)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await runVideos(sql, going);
    expect(asked(CHANNELS)).toHaveLength(1);
    mend();
    await wake();
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (...given) =>
      String(given[0]).includes(`playlistId=UU${'a'.repeat(22)}`) ? Response.json({ error: { errors: [{ reason: 'playlistItemsNotAccessible' }] } }, { status: 403 }) : real(...given));
    await runVideos(sql, going);
    expect(await finds()).toHaveLength(1);
  });
});

describe('the page', () => {
  const paste = (browser: Client, text: string) => browser.fetch('/fits?/create', { method: 'POST', body: new URLSearchParams({ text }) });
  const message = async (response: Response) => /<p class="links[^"]*" role="status">(.*?)<\/p>/s.exec(await response.text())?.[1]?.replaceAll(/<.*?>/gs, '').trim();
  const nothingInLog = () => {
    for (const one of [app, bare]) expect(one.stdout() + one.stderr()).not.toContain(KEY);
  };

  test('a link to zKillboard becomes a fit in the own fittings with the link in its note', async () => {
    const id = lost();
    const mara = await app.loginAs(MARA);
    const response = await paste(mara, ` https://zkillboard.com/kill/${id}/ `);
    expect(response.status).toBe(303);
    const [fit, ...more] = await sql`select name, origin, note, ship_type_id from fit`;
    expect(more).toEqual([]);
    expect(fit).toEqual({ name: `Killmail ${id}`, origin: 'text', note: `Aus einem Killmail: https://zkillboard.com/kill/${id}/`, ship_type_id: 587 });
    expect(asked(ZKILL)).toHaveLength(1);
  });

  test('a link to a video shows its fits with all three links', async () => {
    eve.videos.set(VIDEO, RIFTER);
    const mara = await app.loginAs(MARA);
    const html = await (await paste(mara, `https://youtu.be/${VIDEO}`)).text();
    expect(html).toContain('Ein Fit aus der Beschreibung des Videos.');
    const [fit] = await sql`select id from library_fit`;
    for (const page of [html, await (await app.client().fetch('/bibliothek')).text()]) {
      expect(page).toContain(`/werkbank?bibliothek=${fit!.id}`);
      expect(page).toContain('aus einem YouTube-Video');
      for (const href of [`https://www.youtube.com/watch?v=${VIDEO}`, 'https://www.youtube.com/t/terms', 'https://policies.google.com/privacy']) expect(page).toContain(`href="${href}"`);
      expect(page).not.toMatch(/Ignoriere|Titel Erfunden|Kanal Erfunden/);
      expect(page).not.toContain(KEY);
    }
    expect(await message(await paste(mara, `https://youtu.be/${OTHER}`))).toContain('keinen Fit gefunden');
    expect(await sql`select from fit`).toEqual([]);
  });

  test('any other address is never opened, and the page asks for the text', async () => {
    const mara = await app.loginAs(MARA);
    // The page looks up the groups of the player, and then knows them for a while.
    await mara.fetch('/fits');
    eve.requests.length = 0;
    for (const link of [`https://zkillboard.com.example.org/kill/1/`, `https://example.org/`, `https://name@zkillboard.com/kill/1/`, `https://www.youtube.com.example.org/watch?v=${VIDEO}`]) {
      const response = await paste(mara, link);
      expect(response.status).toBe(400);
      const text = await response.text();
      expect(text).toMatch(/Kopiere dort den Fit als Text|nur Links zu einem einzelnen Killmail/);
      expect(text).toContain(link);
    }
    expect(eve.requests).toEqual([]);
    expect(await sql`select from fit`).toEqual([]);
  });

  test('a link with anything around it asks for the link alone', async () => {
    const mara = await app.loginAs(MARA);
    // The page looks up the groups of the player, and then knows them for a while.
    await mara.fetch('/fits');
    eve.requests.length = 0;
    for (const text of ['http://zkillboard.com/kill/1/', 'zkillboard.com/kill/1/ danke', '<https://zkillboard.com/kill/1/>', 'https://zkillboard.com/kill/1/ danke']) {
      expect(await message(await paste(mara, text)), text).toBe('Füge nur den Link ein, ohne weiteren Text.');
    }
    expect(eve.requests).toEqual([]);
  });

  test('without contact and key nobody is asked, one is named as missing and the other not at all', async () => {
    const mara = await bare.loginAs(MARA);
    // The page looks up the groups of the player, and then knows them for a while.
    await mara.fetch('/fits');
    eve.requests.length = 0;
    expect(await message(await paste(mara, 'https://zkillboard.com/kill/1/'))).toContain('es fehlt ZKILL_CONTACT');
    expect(await message(await paste(mara, `https://youtu.be/${VIDEO}`))).toContain('Kopiere dort den Fit als Text');
    expect(eve.requests).toEqual([]);
    for (const path of ['/fits', '/bibliothek', '/werkbank']) expect(await (await mara.fetch(path)).text()).not.toMatch(/youtube|google/i);
    expect(await (await mara.fetch('/fits')).text()).not.toContain('zKillboard');
  });

  test('YouTube that refuses the key: the page says it does not answer, and nothing shows the key', async () => {
    const mara = await app.loginAs(MARA);
    const mend = eve.fail(VIDEOS, 403);
    const response = await paste(mara, `https://youtu.be/${VIDEO}`);
    expect(response.status).toBe(503);
    const html = await response.text();
    expect(html).toContain('YouTube antwortet gerade nicht');
    expect(html).not.toContain(KEY);
    expect(app.stdout() + app.stderr()).toMatch(/youtube paused.*403|403.*youtube paused/);
    nothingInLog();
    mend();
  });

  test('ten links in ten minutes, one at a time, and nobody without a login', async () => {
    const link = 'https://zkillboard.com/kill/1/';
    expect((await paste(app.client(), link)).status).toBe(303);
    expect(asked(ZKILL)).toEqual([]);
    const mara = await app.loginAs(MARA);
    eve.delayMs = 300;
    const both = await Promise.all([paste(mara, 'https://zkillboard.com/kill/21/'), paste(mara, 'https://zkillboard.com/kill/22/')]);
    eve.delayMs = 0;
    expect(both.map(({ status }) => status).sort()).toEqual([400, 429]);
    for (let i = 0; i < 9; i++) expect((await paste(mara, `https://zkillboard.com/kill/${30 + i}/`)).status).toBe(400);
    const last = await paste(mara, link);
    expect(last.status).toBe(429);
    expect(await message(last)).toContain('Warte 10 Minuten');
    expect(asked(ZKILL)).toHaveLength(10);
    // A fit as text is no link.
    expect((await paste(mara, RIFTER)).status).toBe(303);
  });
});
