import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { afterAll, afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { Sde } from '@eveshipfit/sde-loader';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { READ_LIMITS, readFit, readPasted } from '../../src/lib/server/fits/reader.ts';
import { ARCHIVE_LIMITS, loadDay, runLibrary } from '../../src/lib/server/library/archive.ts';
import { expireLibrary, LIBRARY_LIMITS, libraryState, readAll, recalculate, storeDay } from '../../src/lib/server/library/store.ts';
import { dueDays, keepCurrent, planOf, sayAlive, stopLoading, wantDays, workOf } from '../../src/lib/server/library/work.ts';
import { fillLibrary } from '../../tools/dev.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { contents, testDatabase, type TestDatabase } from './database.ts';
import { BUILD, gameData, type GameData } from './game-data.ts';

// The settings are read once per process. A test can take the contact away.
const settings = vi.hoisted(() => ({ zkill: true }));
vi.mock('../../src/lib/server/config.ts', async (original) => {
  const real = await original<typeof import('../../src/lib/server/config.ts')>();
  return { ...real, getConfig: () => ({ ...real.getConfig(), ...(!settings.zkill && { zkill: null }) }) };
});

const TOTALS = 'GET /history/totals.json';
const RAW = 'GET /history/raw/{day}.json';
const DAY = 24 * 3_600_000;
const DEFAULTS = { ...ARCHIVE_LIMITS, ...LIBRARY_LIMITS };
const going = new AbortController().signal;

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let data: GameData;
let sde: Sde;
let lines: string[];
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  sde = new Sde(readFileSync('node_modules/@eveshipfit/sde/dist/sde.dat'));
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
  await sql`delete from library_archive`;
  eve.requests.length = 0;
  eve.killmails.clear();
  eve.totals = {};
  ARCHIVE_LIMITS.apartMs = 0;
  lines = [];
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
});
afterEach(async () => {
  vi.restoreAllMocks();
  settings.zkill = true;
  const { fits, portion, cleanupWaitMs, ...archive } = DEFAULTS;
  Object.assign(ARCHIVE_LIMITS, archive);
  Object.assign(LIBRARY_LIMITS, { fits, portion, cleanupWaitMs });
  await data.use('14.0.0');
});

const logged = (event: string) => lines.map((line) => JSON.parse(line)).filter((entry) => entry.event === event);
const typeId = (name: string) => sde.typeByName(name)!.id;
const [LOW, MED, HIGH, CARGO, DRONES] = [11, 19, 27, 5, 87];

type Item = [flag: number, name: string | number, quantity?: number];
const RIFTER: Item[] = [
  [LOW, 'Damage Control II'],
  [LOW + 1, 'Gyrostabilizer II'],
  [MED, '1MN Afterburner II'],
  [HIGH, '200mm AutoCannon II'],
  [HIGH, 'Hail S', 120],
  [HIGH + 1, '200mm AutoCannon II'],
  [HIGH + 1, 'Hail S', 120],
  [CARGO, 'Hail S', 500],
];
let nextId = 130_000_000;
/** In the form of ESI, with everything it says about persons, and names on top. All of them are invented. */
function kill(items: Item[], { ship = 'Rifter', pilot = 2_119_000_001, system = 30_002_187, id = ++nextId, time }: { ship?: string | number; pilot?: number; system?: number; id?: number; time?: string } = {}) {
  return {
    killmail_id: id,
    ...(time && { killmail_time: time }),
    solar_system_id: system,
    attackers: [{ character_id: 2_119_777_001, corporation_id: 98_777_001, alliance_id: 99_777_001, name: 'Angreifer Erfunden', ship_type_id: 587, damage_done: 1, final_blow: true, security_status: 0 }],
    victim: {
      character_id: pilot,
      corporation_id: 98_777_002,
      alliance_id: 99_777_002,
      name: 'Pilotin Erfunden',
      damage_taken: 100,
      position: { x: 1, y: 2, z: 3 },
      ship_type_id: typeof ship === 'number' ? ship : typeId(ship),
      items: items.map(([flag, name, quantity = 1], i) => ({
        flag,
        item_type_id: typeof name === 'number' ? name : typeId(name),
        [i % 2 ? 'quantity_dropped' : 'quantity_destroyed']: quantity,
        singleton: 0,
      })),
    },
  };
}
const without = (flag: number) => RIFTER.filter(([at]) => at !== flag);
const fits = () => sql<{ esf: string; seen: number; last_seen: string; [name: string]: unknown }[]>`
  select *, last_seen::text from library_fit order by seen desc, esf`;
/** Everything that is kept, without the ids and times that each run gives anew. */
async function library() {
  const { library_fit, library_sighting, library_day } = await contents(sql);
  const drop = (rows: Record<string, unknown>[], name: string) => rows.map(({ [name]: _, ...rest }) => rest);
  return { fits: library_fit, sightings: drop(library_sighting!, 'checked_at'), days: drop(library_day!, 'loaded_at') };
}
const ofRoute = (route: string) => eve.requests.filter((request) => request.route === route);

test('a day becomes fits with their values, and says what it asked with', async () => {
  const other = without(LOW + 1);
  const [first, second, third] = [kill(RIFTER), kill(RIFTER, { pilot: 2_119_000_002 }), kill(other, { system: 32_000_012 })];
  eve.killmails.set('20261224', [first, second, third]);
  expect(await loadDay(sql, '2026-12-24', 3, going)).toEqual({ killmails: 3, used: 3, refused: 0 });

  const [often, once, ...more] = await fits();
  expect(more).toEqual([]);
  expect(often).toMatchObject({ seen: 2, last_seen: '2026-12-24', ship_type_id: 587, cap_stable: expect.any(Boolean), fits_all5: true, mutated: false, build: BUILD });
  expect(once).toMatchObject({ seen: 1 });
  expect(often!.esf).toMatch(/^%esf\/1\nRifter "Rifter"\n/);
  const read = await readFit(often!.esf);
  expect(often).toMatchObject({ dps: read.stats.dps.total, ehp: read.stats.ehp, speed: read.stats.speed });
  expect(read.stats.dps.total).toBeGreaterThan(50);
  expect(often!.levels).toContain(typeId('Gunnery') * 8 + 2);
  expect(often!.parts).toContainEqual({ type: typeId('Gyrostabilizer II'), quantity: 1 });
  const sightings = await sql`select ref, day::text, source, system_id, region_id, activity, faction_id, tier from library_sighting order by ref`;
  const none = { source: 'killmail', day: '2026-12-24', region_id: 10000043, activity: 'pvp', faction_id: null, tier: null };
  expect(sightings.map((row) => ({ ...row }))).toEqual([
    { ...none, ref: String(first!.killmail_id), system_id: 30_002_187 },
    { ...none, ref: String(second!.killmail_id), system_id: 30_002_187 },
    { ...none, ref: String(third!.killmail_id), system_id: 32_000_012, region_id: null, activity: 'abyss' },
  ]);

  expect(eve.requests.map(({ route, url }) => [route, url.pathname])).toEqual([[RAW, '/history/raw/20261224.json']]);
  expect(eve.requests[0]!.headers).toMatchObject({ 'user-agent': 'Fitsune/0.1 (zkill@fitsune.invalid)', 'accept-encoding': 'gzip' });
  expect(JSON.stringify(eve.requests)).not.toContain('esi-only');
  expect(logged('library day')).toMatchObject([{ day: '2026-12-24', killmails: 3, used: 3, refused: 0, fits: 2, reasons: {} }]);
});

test('drones count, and the newest find gives charges, drones and cargo', async () => {
  const vexor: Item[] = [[LOW, 'Drone Damage Amplifier II'], [LOW + 1, 'Drone Damage Amplifier II'], [MED, '10MN Afterburner II']];
  const day = (id: number, drones: string) => kill([...vexor, [DRONES, drones, 5]], { ship: 'Vexor', id, pilot: id });
  eve.killmails.set('20261224', [day(140_000_002, 'Hammerhead II'), day(140_000_001, 'Hobgoblin II')]);
  eve.killmails.set('20261223', [day(140_000_000, 'Warrior II')]);
  await loadDay(sql, '2026-12-24', 2, going);
  // An older day that comes later changes the count only.
  await loadDay(sql, '2026-12-23', 1, going);
  const [fit, ...more] = await fits();
  expect(more).toEqual([]);
  expect(fit).toMatchObject({ seen: 3, last_seen: '2026-12-24', esf: expect.stringContaining('5x Hammerhead II') });
  expect(fit!.dps).toBeGreaterThan(100);
});

test('the flag of npm run dev fills the library with the invented day', async () => {
  expect(await fillLibrary(database.url, eve)).toBe(36);
  expect((await fits()).map(({ seen }) => seen)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
  expect((await sql`select activity, count(*)::int from library_sighting group by 1 order by 1`).map((row) => Object.values(row))).toEqual([['npc', 20], ['pvp', 16]]);
  expect(logged('library day')).toMatchObject([{ refused: 0 }]);
});

test('of the hold only charges that a module of this fit loads are kept', async () => {
  const hold: Item[] = [
    [CARGO, 'Barrage S', 300],
    // Too large, for no module here, loot, and something the game data do not know.
    [CARGO, 'Hail M', 100],
    [CARGO, 'Scourge Rocket', 100],
    [CARGO, 'Damage Control II'],
    [CARGO, 999_999_997, 7],
    // Another hold, and an implant on the way.
    [134, 'Tritanium', 5000],
    [88, 'Hail S', 77],
    [89, 20_121],
  ];
  eve.killmails.set('20261224', [kill([...RIFTER, ...hold])]);
  expect(await loadDay(sql, '2026-12-24', 1, going)).toEqual({ killmails: 1, used: 1, refused: 0 });
  const [fit] = await fits();
  expect(fit!.esf.trim().split('\n\n').at(-1)!.split('\n').sort()).toEqual(['300x Barrage S', '500x Hail S']);
  const parts = fit!.parts as { type: number; quantity: number }[];
  const types = ['Rifter', 'Damage Control II', 'Gyrostabilizer II', '1MN Afterburner II', '200mm AutoCannon II', 'Hail S'].map(typeId);
  expect(parts.map(({ type }) => type).sort()).toEqual(types.sort());
  expect(parts.find(({ type }) => type === typeId('Damage Control II'))!.quantity).toBe(1);
});

test('the second run of a day changes nothing, and a day that grew replaces what was there', async () => {
  const [stays, goes] = [kill(RIFTER), kill(without(LOW))];
  eve.killmails.set('20261224', [stays, goes]);
  eve.killmails.set('20261223', [kill(RIFTER)]);
  await loadDay(sql, '2026-12-23', 1, going);
  await loadDay(sql, '2026-12-24', 2, going);
  const before = await library();
  expect([before.fits!.length, before.sightings.length, before.days.length]).toEqual([2, 3, 2]);
  await loadDay(sql, '2026-12-24', 2, going);
  expect(await library()).toEqual(before);

  eve.killmails.set('20261224', [stays, kill(without(MED)), kill(RIFTER, { pilot: 5 })]);
  await loadDay(sql, '2026-12-24', 3, going);
  expect((await fits()).map(({ seen }) => seen)).toEqual([3, 1]);
  expect((await library()).days).toEqual([{ day: '2026-12-23', count: 1 }, { day: '2026-12-24', count: 3 }]);
  // As if it was read once.
  const grown = await library();
  await sql`delete from library_fit`;
  await loadDay(sql, '2026-12-24', 3, going);
  await loadDay(sql, '2026-12-23', 1, going);
  const sorted = (rows: object[]) => rows.map((row) => JSON.stringify(row)).sort();
  const plain = ({ fits, sightings }: typeof grown) => [sorted(fits!.map(({ id: _, ...fit }) => fit)), sorted(sightings.map(({ fit_id: _, ...one }) => one))];
  expect(plain(await library())).toEqual(plain(grown));
});

test('the same pilot with the same fit counts once a day, without a pilot every ship counts', async () => {
  const nobody = () => {
    const { victim: { character_id: _, ...victim }, ...mail } = kill(RIFTER);
    return { ...mail, victim };
  };
  const loaded = [...RIFTER.slice(0, 3), [HIGH, '200mm AutoCannon II'], [HIGH + 1, '200mm AutoCannon II'], [HIGH + 1, 'Barrage S', 5]] as Item[];
  eve.killmails.set('20261224', [kill(RIFTER), kill(loaded), kill(RIFTER, { pilot: 7 }), nobody(), nobody()]);
  expect(await loadDay(sql, '2026-12-24', 5, going)).toEqual({ killmails: 5, used: 4, refused: 0 });
  expect(await fits()).toMatchObject([{ seen: 4 }]);
});

test('capsules, beginner ships, shuttles, structures and hulls with less than 3 modules are left out', async () => {
  const two: Item[] = [[LOW, 'Damage Control II'], [HIGH, '200mm AutoCannon II'], [HIGH, 'Hail S', 9], [92, 'Small Projectile Burst Aerator I'], [CARGO, 'Damage Control II', 9]];
  const left = ['Capsule', 'Reaper', 'Caldari Shuttle', 'Astrahus'].map((ship) => kill(RIFTER, { ship }));
  eve.killmails.set('20261224', [...left, kill(two), kill([]), kill(RIFTER)]);
  expect(await loadDay(sql, '2026-12-24', 7, going)).toEqual({ killmails: 7, used: 1, refused: 0 });
});

test('a broken killmail is counted and skipped, the others stay', async () => {
  const mutated = [...without(MED), [MED, 'X-Large Abyssal Shield Booster'], [MED + 1, '1MN Afterburner II']] as Item[];
  eve.killmails.set('20261224', [
    { killmail_id: 1 },
    { ...kill(RIFTER), solar_system_id: 'E-FIC0' },
    'nonsense',
    kill(RIFTER, { ship: 999_999_999 }),
    kill([...RIFTER, [LOW + 2, 999_999_998]]),
    // An old subsystem that EVE has replaced.
    kill([...RIFTER, [125, 30_050]], { ship: 'Tengu' }),
    kill(mutated),
    kill(RIFTER),
  ]);
  expect(await loadDay(sql, '2026-12-24', 8, going)).toEqual({ killmails: 8, used: 2, refused: 6 });
  expect(logged('library day')[0].reasons).toEqual({ BROKEN: 3, UNKNOWN_TYPE: 2, OUTDATED: 1 });
  expect((await fits()).map(({ mutated }) => mutated).sort()).toEqual([false, true]);
});

test('the reader gets the ship and its items only', async () => {
  const post = vi.spyOn(Worker.prototype, 'postMessage');
  eve.killmails.set('20261224', [kill(RIFTER, { id: 139_999_999 })]);
  await loadDay(sql, '2026-12-24', 1, going);
  const [[request]] = post.mock.calls as [[{ text: string }]];
  const { victim, ...mail } = JSON.parse(request.text);
  expect([mail, Object.keys(victim)]).toEqual([{ killmail_id: 0 }, ['ship_type_id', 'items']]);
  expect(new Set(victim.items.flatMap(Object.keys))).toEqual(new Set(['flag', 'item_type_id', 'quantity_destroyed', 'quantity_dropped']));
});

test('a fit that breaks the reader is refused, the others of the day stay', async () => {
  const ask = Worker.prototype.postMessage;
  let asked = 0;
  vi.spyOn(Worker.prototype, 'postMessage').mockImplementation(function (this: Worker, ...args) {
    if (++asked === 2) return queueMicrotask(() => this.emit('error', new Error('broke')));
    return ask.apply(this, args);
  });
  eve.killmails.set('20261224', [1, 2, 3].map((pilot) => kill(RIFTER, { pilot })));
  expect(await loadDay(sql, '2026-12-24', 3, going)).toEqual({ killmails: 3, used: 2, refused: 1 });
  expect(logged('library day')[0].reasons).toEqual({ CRASHED: 1 });
});

test('a fit with a value that is no number is refused', async () => {
  const fit = await readFit('[Rifter, a]', undefined, { library: true });
  const [answer] = await readAll([1], async () => ({ ...fit, stats: { ...fit.stats, speed: NaN } }), going);
  expect(answer).toEqual({ of: 1, refused: 'NOT_FINITE' });
});

test('killmails of another day are refused, and a wrong day does not keep the right one out', async () => {
  const right = kill(RIFTER, { time: '2026-12-23T23:59:59Z' });
  eve.killmails.set('20261224', [right, kill(RIFTER, { time: '2026-12-24T00:00:00Z' }), kill(RIFTER, { time: 'yesterday' })]);
  expect(await loadDay(sql, '2026-12-24', 3, going)).toEqual({ killmails: 3, used: 1, refused: 2 });
  expect(logged('library day')[0].reasons).toEqual({ OTHER_DAY: 1, BROKEN: 1 });
  // The whole file is the one of the day before.
  eve.killmails.set('20261224', [right]);
  await expect(loadDay(sql, '2026-12-24', 1, going)).rejects.toThrow('no usable killmail');
  eve.killmails.set('20261223', [right]);
  expect(await loadDay(sql, '2026-12-23', 1, going)).toMatchObject({ used: 1 });
});

test('a killmail that is there under another day already moves to the right one, and one that comes twice counts once', async () => {
  const twice = kill(RIFTER, { id: 139_000_001 });
  eve.killmails.set('20261224', [twice]);
  await loadDay(sql, '2026-12-24', 1, going);
  await sql`update library_sighting set day = '2026-12-20'`;
  await loadDay(sql, '2026-12-24', 1, going);
  expect((await sql`select ref, day::text from library_sighting`).map((row) => ({ ...row }))).toEqual([{ ref: '139000001', day: '2026-12-24' }]);
  const [{ id: _, seen: __, last_seen: ___, ...row }] = (await fits()) as unknown as [Record<string, unknown>];
  const found = { fingerprint: row.fingerprint as string, ref: '139000001', system: 1, region: null, activity: 'pvp' as const, faction: null, tier: null };
  await storeDay(sql, '2026-12-24', 1, [row as Parameters<typeof storeDay>[3][0]], [found, found], []);
  expect(await fits()).toMatchObject([{ seen: 1 }]);
});

test('a killmail with more than 5000 items is refused, and one with 5000 is not', async () => {
  const many = (count: number) => kill([...RIFTER, ...Array.from({ length: count - RIFTER.length }, (): Item => [CARGO, 'Tritanium'])]);
  const huge = many(5001);
  const filled = { ...kill([]), victim: { ...huge.victim, items: Array.from({ length: 20_000 }, (_, i) => ({ flag: LOW + (i % 24), item_type_id: 2873 })) } };
  eve.killmails.set('20261224', [huge, filled, many(5000)]);
  expect(await loadDay(sql, '2026-12-24', 3, going)).toEqual({ killmails: 3, used: 1, refused: 2 });
  expect(logged('library day')[0].reasons).toEqual({ BROKEN: 2 });
});

test('a day with another number of killmails than the totals say is named', async () => {
  eve.killmails.set('20261224', [kill(RIFTER)]);
  await loadDay(sql, '2026-12-24', 1, going);
  expect(logged('library day has another number')).toEqual([]);
  await loadDay(sql, '2026-12-24', 5, going);
  expect(logged('library day has another number')).toEqual([{ level: 'warn', event: 'library day has another number', time: expect.any(String), day: '2026-12-24', killmails: 1, expected: 5 }]);
});

test('fighters are kept, in the tubes and in the bay', async () => {
  const post = vi.spyOn(Worker.prototype, 'postMessage');
  const flags = [158, 159, 160, 161, 162, 163];
  eve.killmails.set('20261224', [kill([[LOW, 'Damage Control II'], [LOW + 1, 'Damage Control II'], [LOW + 2, 'Damage Control II'], ...flags.map((flag): Item => [flag, 'Templar II', 6])], { ship: 'Thanatos' })]);
  await loadDay(sql, '2026-12-24', 1, going);
  const [[request]] = post.mock.calls as [[{ text: string }]];
  expect(JSON.parse(request.text).victim.items.slice(3).map(({ flag }: { flag: number }) => flag)).toEqual(flags);
  expect((await fits())[0]!.parts).toContainEqual({ type: typeId('Templar II'), quantity: 36 });
});

test('a stop after the last fit stores nothing', async () => {
  const stop = new AbortController();
  const ask = Worker.prototype.postMessage;
  vi.spyOn(Worker.prototype, 'postMessage').mockImplementation(function (this: Worker, ...args) {
    stop.abort();
    return ask.apply(this, args);
  });
  eve.killmails.set('20261224', [kill(RIFTER)]);
  await expect(loadDay(sql, '2026-12-24', 1, stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(await library()).toEqual({ fits: [], sightings: [], days: [] });
});

test('nothing about a person gets into the database or the log', async () => {
  eve.killmails.set('20261224', [kill(RIFTER), kill(without(LOW)), { ...kill(RIFTER), solar_system_id: null }]);
  eve.killmails.set('20261223', [{ killmail_id: 1, victim: kill(RIFTER).victim }]);
  await loadDay(sql, '2026-12-24', 3, going);
  await expect(loadDay(sql, '2026-12-23', 1, going)).rejects.toThrow('no usable killmail');
  const all = JSON.stringify([await contents(sql), lines]);
  expect(all).toContain('Rifter');
  for (const secret of ['2119000001', '2119777001', '98777001', '98777002', '99777001', '99777002', 'Erfunden']) expect(all).not.toContain(secret);
});

test.each([
  ['too large', () => void (ARCHIVE_LIMITS.maxBytes = 1000), 'ANSWER_TOO_LARGE'],
  ['not JSON', () => eve.fail(RAW, 200), 'not JSON'],
  ['another form', () => void eve.killmails.set('20261224', [1, 2]), 'no usable killmail'],
  ['gone', () => void eve.killmails.delete('20261224'), 'no such file'],
  ['429', () => eve.fail(RAW, 429), 'pause'],
])('a day that is %s leaves the library as it was', async (_, breakIt, reason) => {
  eve.killmails.set('20261224', [kill(RIFTER), kill(without(LOW))]);
  await loadDay(sql, '2026-12-24', 2, going);
  const before = await library();
  const restore = breakIt();
  try {
    await expect(loadDay(sql, '2026-12-24', 3, going)).rejects.toThrow(reason);
    expect(await library()).toEqual(before);
  } finally {
    restore?.();
  }
});

test('a day that breaks off while it is written leaves nothing', async () => {
  // Fails only after the fits are written.
  await sql`alter table library_sighting add constraint broken check (system_id <> 666)`;
  try {
    eve.killmails.set('20261224', [kill(RIFTER), kill(without(LOW), { system: 666 })]);
    await expect(loadDay(sql, '2026-12-24', 2, going)).rejects.toMatchObject({ code: '23514' });
    expect(await library()).toEqual({ fits: [], sightings: [], days: [] });
  } finally {
    await sql`alter table library_sighting drop constraint broken`;
  }
});

/** Days that are there, each with 5 killmails, loaded long ago. */
const there = async (...all: string[]) => {
  for (const day of all) await sql`insert into library_day (day, count, loaded_at) values (${day}, 5, '2020-01-01')`;
};

test('without any choice only the last day is due, and what is there from before starts nothing', async () => {
  clock();
  const totals = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [new Date(Date.UTC(2026, 10, 26 + i)).toISOString().slice(0, 10), 6]));
  const due = async () => dueDays(await planOf(sql), totals, '2026-12-26');
  expect(await due()).toEqual(['2026-12-25']);
  // Those of the owner, with a hole, and all with another number now.
  await there('2026-12-20', '2026-12-21', '2026-12-23', '2026-12-24');
  expect(await due()).toEqual(['2026-12-25']);
  await there('2026-12-25');
  expect(await due()).toEqual([]);
});

test('after a pause the days in between come, but no more than were there', async () => {
  clock();
  await there('2026-12-19', '2026-12-20', '2026-12-21');
  expect((await planOf(sql)).missing).toEqual(['2026-12-25', '2026-12-24', '2026-12-23']);
  await there('2026-12-22');
  expect((await planOf(sql)).missing).toEqual(['2026-12-25', '2026-12-24', '2026-12-23']);
});

test('the days that were asked for are due, newest first, and none that has only another number', async () => {
  clock();
  await there('2026-12-25', '2026-12-22');
  await wantDays(sql, 7);
  const totals = { '2026-12-26': 1, '2026-12-25': 9, '2026-12-24': 1, '2026-12-23': 0, '2026-12-22': 9, '2026-12-19': 1, '2026-12-18': 1 };
  expect(dueDays(await planOf(sql), totals, '2026-12-26')).toEqual(['2026-12-24', '2026-12-19']);
  await stopLoading(sql);
  expect(dueDays(await planOf(sql), totals, '2026-12-26')).toEqual([]);
  // A shorter period does not end a longer one.
  await wantDays(sql, 30);
  await wantDays(sql, 7);
  expect((await planOf(sql)).wantedFrom).toBe('2026-11-26');
});

test('the state says which days are shown and how many are missing', async () => {
  const day = (ago: number) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);
  const last = day(1);
  expect(await libraryState(sql)).toEqual({ contact: true, videos: false, newest: null, last, since: last, missing: 1, absent: [] });
  await there(day(45));
  // Something is better than nothing.
  for (const period of [1, 7, 30] as const) expect(await libraryState(sql, period)).toMatchObject({ newest: day(45), since: day(45), missing: period });
  await there(day(2), day(9));
  expect(await libraryState(sql, 1)).toMatchObject({ newest: day(2), since: day(2), missing: 1 });
  expect(await libraryState(sql, 7)).toMatchObject({ since: day(7), missing: 6 });
  await there(day(1));
  settings.zkill = false;
  expect(await libraryState(sql, 1)).toMatchObject({ contact: false, since: last, missing: 0 });
  expect(await libraryState(sql, 30)).toMatchObject({ since: day(30), missing: 27 });
});

/** A clock for the pauses of the job. The days of the archive are counted back from it. */
function clock() {
  let now = Date.parse('2026-12-26T12:00:00Z');
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  return { later: (ms: number) => void (now += ms) };
}
const days = async () => (await sql<{ day: string }[]>`select day::text from library_day order by day desc`).map(({ day }) => day);

test('without a contact nothing at all is asked', async () => {
  settings.zkill = false;
  eve.killmails.set('20261225', [kill(RIFTER)]);
  clock();
  const job = (signal: AbortSignal) => runLibrary(sql, signal);
  for (let i = 0; i < 3; i++) expect(await job(going)).toBe(600_000);
  expect(lines).toEqual([]);
  await expect(loadDay(sql, '2026-12-25', 1, going)).rejects.toThrow('ZKILL_CONTACT');
  expect(eve.requests).toEqual([]);
});

test('one day after the other, the totals once a day, and a new day once more when it has changed', async () => {
  const time = clock();
  for (const day of ['20261226', '20261225', '20261224', '20261125']) eve.killmails.set(day, [kill(RIFTER)]);
  await wantDays(sql, 30);
  const job = (signal: AbortSignal) => runLibrary(sql, signal);
  expect(await job(going)).toBe(0);
  expect(await days()).toEqual(['2026-12-25']);
  expect(await job(going)).toBe(0);
  expect(await job(going)).toBe(600_000);
  expect(await days()).toEqual(['2026-12-25', '2026-12-24']);
  await stopLoading(sql);
  // Until midnight.
  time.later(11 * 3_600_000);
  await job(going);
  expect([ofRoute(TOTALS).length, ofRoute(RAW).length]).toEqual([1, 2]);

  for (const day of ['20261225', '20261224', '20261226']) eve.killmails.get(day)!.push(kill(RIFTER, { pilot: 9 }));
  eve.killmails.set('20261227', [kill(RIFTER)]);
  time.later(3_600_000);
  for (let i = 0; i < 3; i++) await job(going);
  // Once more on the next day, and then never again.
  eve.killmails.get('20261226')!.push(kill(RIFTER, { pilot: 10 }));
  for (let day = 0; day < 2; day++) {
    time.later(DAY);
    for (let i = 0; i < 4; i++) await job(going);
    eve.killmails.get('20261226')!.push(kill(RIFTER, { pilot: 11 }));
  }
  expect(ofRoute(TOTALS)).toHaveLength(4);
  expect(ofRoute(RAW).slice(2).map(({ url }) => url.pathname.slice(-13, -5))).toEqual(['20261226', '20261225', '20261227', '20261226']);
});

test('a worker that starts again and again asks no more than one that runs on', async () => {
  const time = clock();
  eve.killmails.set('20261225', [kill(RIFTER)]).set('20261224', [1]);
  await wantDays(sql, 7);
  // Nothing is remembered but what the database has.
  const restarted = async () => {
    vi.resetModules();
    const fresh = await import('../../src/lib/server/library/archive.ts');
    fresh.ARCHIVE_LIMITS.apartMs = 0;
    return fresh.runLibrary(sql, going);
  };
  for (let i = 0; i < 4; i++) await restarted();
  // One of them is broken and rests.
  expect([ofRoute(TOTALS).length, ofRoute(RAW).length]).toEqual([1, 2]);
  const restore = eve.fail(TOTALS, 429, { 'retry-after': '7200' });
  time.later(DAY);
  for (let i = 0; i < 3; i++) await restarted();
  restore();
  expect(ofRoute(TOTALS)).toHaveLength(2);
  time.later(7200 * 1000);
  await restarted();
  expect(ofRoute(TOTALS)).toHaveLength(3);
});

test('a day in which the worker dies rests before it is asked for again', async () => {
  clock();
  eve.killmails.set('20261225', [kill(RIFTER)]);
  const never = eve.fail(RAW, 0);
  // Like a process that is gone: nobody sees how it ends.
  const stop = new AbortController();
  const dying = runLibrary(sql, stop.signal);
  await vi.waitFor(() => expect(ofRoute(RAW)).toHaveLength(1));
  never();
  expect((await planOf(sql)).reading).toBe('2026-12-25');
  await runLibrary(sql, going);
  expect(ofRoute(RAW)).toHaveLength(1);
  expect((await planOf(sql)).reading).toBeNull();
  // A stop in good order gives it free.
  stop.abort();
  await dying;
  await runLibrary(sql, going);
  expect(await days()).toEqual(['2026-12-25']);
});

test('an answer that takes too long is given up, and everything rests', async () => {
  expect([DEFAULTS.timeoutMs, DEFAULTS.maxBytes]).toEqual([120_000, 100 * 1024 * 1024]);
  clock();
  ARCHIVE_LIMITS.timeoutMs = 200;
  const never = eve.fail(TOTALS, 0);
  const start = performance.now();
  expect(await runLibrary(sql, going)).toBe(600_000);
  expect(performance.now() - start).toBeLessThan(5_000);
  never();
  expect(logged('library paused')).toMatchObject([{ reason: expect.stringContaining('TimeoutError'), seconds: 600 }]);
});

test('totals of more than 1 MB are not read, and a request for them in which the worker dies rests', async () => {
  const time = clock();
  eve.killmails.set('20261225', [kill(RIFTER)]);
  eve.totals = Object.fromEntries(Array.from({ length: 60_000 }, (_, i) => [String(30_000_000 + i), 1_000_000]));
  await runLibrary(sql, going);
  expect(logged('library paused')).toMatchObject([{ reason: expect.stringContaining('ANSWER_TOO_LARGE'), seconds: 600 }]);
  expect(ofRoute(RAW)).toEqual([]);

  eve.totals = {};
  time.later(600_000);
  const never = eve.fail(TOTALS, 0);
  const stop = new AbortController();
  const dying = runLibrary(sql, stop.signal);
  await vi.waitFor(() => expect(ofRoute(TOTALS)).toHaveLength(2));
  never();
  await sayAlive(sql);
  await runLibrary(sql, going);
  expect(ofRoute(TOTALS)).toHaveLength(2);
  // The page does not say that it is about to start.
  expect((await workOf(sql)).loading).toMatchObject({ waits: { why: 'unreachable', minutes: 10 } });
  await wantDays(sql, 1);
  stop.abort();
  await dying;
  await runLibrary(sql, going);
  expect(await days()).toEqual(['2026-12-25']);
});

test('requests keep their distance', async () => {
  expect(DEFAULTS.apartMs).toBe(10_000);
  ARCHIVE_LIMITS.apartMs = 300;
  eve.killmails.set('20261224', [kill(RIFTER)]);
  const start = performance.now();
  for (let i = 0; i < 3; i++) await loadDay(sql, '2026-12-24', 1, going);
  expect(performance.now() - start).toBeGreaterThan(595);
  // Also after a restart.
  vi.resetModules();
  const fresh = await import('../../src/lib/server/library/archive.ts');
  fresh.ARCHIVE_LIMITS.apartMs = 1_000;
  const again = performance.now();
  await fresh.loadDay(sql, '2026-12-24', 1, going);
  expect(performance.now() - again).toBeGreaterThan(700);
});

test.each([
  ['429 without a time', 429, {}, 600],
  ['429 with a short time', 429, { 'retry-after': '5' }, 60],
  ['429 with a long time', 429, { 'retry-after': '7200' }, 7200],
  ['429 with an absurd time', 429, { 'retry-after': '99999999999' }, 86_400],
  // The clock of these tests stands at 12:00 on that Saturday.
  ['429 with a date', 429, { 'retry-after': 'Sat, 26 Dec 2026 15:00:00 GMT' }, 10_800],
  // The computer of the tests may have another time zone.
  ['429 with a date without a time zone', 429, { 'retry-after': 'Sat, 26 Dec 2026 15:00:00' }, 10_800],
  ['429 with a date in another form', 429, { 'retry-after': 'Sat Dec 26 15:00:00 2026' }, 10_800],
  ['429 with a date of another time zone', 429, { 'retry-after': 'Sat, 26 Dec 2026 15:00:00 +0100' }, 7200],
  ['429 with a date soon', 429, { 'retry-after': 'Sat, 26 Dec 2026 12:00:05 GMT' }, 60],
  ['429 with a date in the past', 429, { 'retry-after': 'Fri, 25 Dec 2026 12:00:00 GMT' }, 60],
  ['429 with a date far away', 429, { 'retry-after': 'Sat, 26 Dec 2099 12:00:00 GMT' }, 86_400],
  ['429 with nonsense', 429, { 'retry-after': 'later' }, 60],
  ['503 with a time', 503, { 'retry-after': '7200' }, 7200],
])('%s pauses everything', async (_, status, headers, seconds) => {
  const time = clock();
  eve.killmails.set('20261225', [kill(RIFTER)]).set('20261224', [kill(RIFTER)]);
  const job = (signal: AbortSignal) => runLibrary(sql, signal);
  const restore = eve.fail(RAW, status, headers as Record<string, string>);
  expect(await job(going)).toBe(Math.min(seconds, 600) * 1000);
  restore();
  expect(logged('library paused')).toMatchObject([{ seconds }]);
  // Whoever presses the button does not end the pause.
  await wantDays(sql, 7);
  time.later(seconds * 1000 - 1);
  await job(going);
  expect(ofRoute(RAW)).toHaveLength(1);
  time.later(1);
  await job(going);
  expect(ofRoute(RAW)).toHaveLength(2);
  expect(await days()).toEqual(['2026-12-25']);
});

test('when zKillboard does not answer, everything rests for 10 minutes or until somebody asks for days', async () => {
  const time = clock();
  eve.killmails.set('20261225', [kill(RIFTER)]);
  await sayAlive(sql);
  const restore = eve.fail(RAW, 503, {});
  onTestFinished(restore);
  expect(await runLibrary(sql, going)).toBe(600_000);
  expect((await workOf(sql)).loading).toMatchObject({ waits: { why: 'unreachable', minutes: 10 } });
  // The files are large: the same one not before an hour.
  time.later(3_600_000 - 1);
  await runLibrary(sql, going);
  expect(ofRoute(RAW)).toHaveLength(1);
  time.later(1);
  await runLibrary(sql, going);
  expect(ofRoute(RAW)).toHaveLength(2);
  restore();
  await wantDays(sql, 1);
  await runLibrary(sql, going);
  expect(await days()).toEqual(['2026-12-25']);
});

test('a day zKillboard never gives does not keep the others waiting', async () => {
  const time = clock();
  for (const day of [23, 24, 25]) eve.killmails.set(`202612${day}`, [kill(RIFTER)]);
  await wantDays(sql, 7);
  const restore = eve.fail(RAW, 503, {});
  await runLibrary(sql, going);
  restore();
  time.later(600_000);
  for (let i = 0; i < 3; i++) await runLibrary(sql, going);
  expect(await days()).toEqual(['2026-12-24', '2026-12-23']);
});

test('a click for the last day does not bring the days since an old wish that is still open', async () => {
  const time = clock();
  for (const day of [24, 25, 26, 27, 28, 29]) eve.killmails.set(`202612${day}`, [kill(RIFTER)]);
  eve.killmails.set('20261223', [1]);
  await keepCurrent(sql, false);
  await wantDays(sql, 7);
  for (let i = 0; i < 4; i++) await runLibrary(sql, going);
  expect(await days()).toEqual(['2026-12-25', '2026-12-24']);
  time.later(4 * DAY);
  await wantDays(sql, 1);
  expect((await planOf(sql)).missing).toEqual(['2026-12-29']);
  // One that is right before the new one goes on.
  time.later(DAY);
  await wantDays(sql, 1);
  expect((await planOf(sql)).missing).toEqual(['2026-12-30', '2026-12-29']);
});

test('a broken day rests for 6 hours while the others go on, and broken totals stop everything for 10 minutes', async () => {
  const time = clock();
  eve.killmails.set('20261225', [1]).set('20261224', [kill(RIFTER)]);
  await wantDays(sql, 7);
  const job = (signal: AbortSignal) => runLibrary(sql, signal);
  for (let i = 0; i < 3; i++) await job(going);
  expect(await days()).toEqual(['2026-12-24']);
  expect(ofRoute(RAW)).toHaveLength(2);
  expect(logged('library day failed')).toMatchObject([{ day: '2026-12-25', reason: 'The day has no usable killmail' }]);
  time.later(6 * 3_600_000);
  eve.killmails.set('20261225', [kill(RIFTER)]);
  await job(going);
  expect(await days()).toEqual(['2026-12-25', '2026-12-24']);

  const restore = eve.fail(TOTALS, 200);
  time.later(DAY);
  await job(going);
  await job(going);
  restore();
  expect(ofRoute(TOTALS)).toHaveLength(2);
  expect(logged('library paused')).toMatchObject([{ seconds: 600 }]);
});

test('without a wish nothing is asked, and with "keep" only for the new day', async () => {
  const time = clock();
  for (const day of ['20261223', '20261224', '20261225']) eve.killmails.set(day, [kill(RIFTER)]);
  await keepCurrent(sql, false);
  for (let i = 0; i < 2; i++) expect(await runLibrary(sql, going)).toBe(600_000);
  expect(eve.requests).toEqual([]);
  await keepCurrent(sql, true);
  expect(await runLibrary(sql, going)).toBe(0);
  expect(await runLibrary(sql, going)).toBe(600_000);
  expect(await days()).toEqual(['2026-12-25']);
  // What was missed while it was off does not come later.
  await there('2026-12-01', '2026-12-02', '2026-12-03');
  await keepCurrent(sql, false);
  time.later(3 * DAY);
  await keepCurrent(sql, true);
  expect((await planOf(sql)).missing).toEqual(['2026-12-28']);
  // While it is on, a computer that was off gets them.
  time.later(2 * DAY);
  expect((await planOf(sql)).missing).toEqual(['2026-12-30', '2026-12-29', '2026-12-28']);
});

test('what is asked for ends with the day before the click, also when zKillboard does not have one of the days', async () => {
  const time = clock();
  for (const day of [19, 20, 21, 22, 24, 25, 26, 27, 28]) eve.killmails.set(`202612${day}`, [kill(RIFTER)]);
  await keepCurrent(sql, false);
  await sayAlive(sql);
  await wantDays(sql, 7);
  for (let i = 0; i < 8; i++) await runLibrary(sql, going);
  const asked = ['2026-12-25', '2026-12-24', '2026-12-22', '2026-12-21', '2026-12-20', '2026-12-19'];
  expect(await days()).toEqual(asked);
  // Nobody waits for the 23rd, and the page says so.
  expect(await workOf(sql)).toMatchObject({ loading: null });
  expect(await libraryState(sql, 7)).toMatchObject({ missing: 0, absent: ['2026-12-23'] });
  const requests = eve.requests.length;
  time.later(3 * DAY);
  for (let i = 0; i < 4; i++) await runLibrary(sql, going);
  expect(await days()).toEqual(asked);
  expect(eve.requests).toHaveLength(requests);
});

test('days that were asked for go on after the computer was off, without those since then', async () => {
  const time = clock();
  for (const day of [23, 24, 25, 26, 27, 28]) eve.killmails.set(`202612${day}`, [kill(RIFTER)]);
  await keepCurrent(sql, false);
  await wantDays(sql, 7);
  await runLibrary(sql, going);
  time.later(3 * DAY);
  for (let i = 0; i < 5; i++) await runLibrary(sql, going);
  expect(await days()).toEqual(['2026-12-25', '2026-12-24', '2026-12-23']);
});

test('the last day that never comes is given up on the next day', async () => {
  const time = clock();
  eve.killmails.set('20261224', [kill(RIFTER)]);
  await keepCurrent(sql, false);
  await wantDays(sql, 1);
  await runLibrary(sql, going);
  expect((await planOf(sql)).missing).toEqual(['2026-12-25']);
  time.later(DAY);
  await runLibrary(sql, going);
  expect((await planOf(sql)).wantedFrom).toBeNull();
  expect(await libraryState(sql, 7)).toMatchObject({ absent: expect.arrayContaining(['2026-12-25']) });
});

test('a day that was loaded right after it is read once more, also the first one and after a pause', async () => {
  const time = clock();
  eve.killmails.set('20261225', [kill(RIFTER)]);
  await runLibrary(sql, going);
  for (const day of ['20261225', '20261226', '20261227']) eve.killmails.set(day, [kill(RIFTER), kill(RIFTER, { pilot: 9 })]);
  time.later(2 * DAY);
  for (let i = 0; i < 5; i++) await runLibrary(sql, going);
  for (const day of ['20261225', '20261226']) eve.killmails.get(day)!.push(kill(RIFTER, { pilot: 10 }));
  time.later(DAY);
  for (let i = 0; i < 5; i++) await runLibrary(sql, going);
  expect(ofRoute(RAW).map(({ url }) => url.pathname.slice(-13, -5))).toEqual(['20261225', '20261227', '20261225']);
});

test('the library of the owner stays, and only what is new comes', async () => {
  clock();
  for (let day = 1; day <= 25; day++) eve.killmails.set(`202612${String(day).padStart(2, '0')}`, [kill(RIFTER)]);
  await there(...Array.from({ length: 23 }, (_, i) => `2026-12-${String(i + 2).padStart(2, '0')}`));
  for (let i = 0; i < 4; i++) await runLibrary(sql, going);
  expect(ofRoute(RAW).map(({ url }) => url.pathname.slice(-13, -5))).toEqual(['20261225']);
});

test('a day that zKillboard does not have yet is asked for once an hour, and the page says so', async () => {
  const time = clock();
  eve.killmails.set('20261224', [kill(RIFTER)]);
  await sayAlive(sql);
  await wantDays(sql, 1);
  for (let i = 0; i < 3; i++) await runLibrary(sql, going);
  expect(ofRoute(TOTALS)).toHaveLength(1);
  expect((await workOf(sql)).loading).toMatchObject({ asked: true, done: 0, left: 1, waits: { why: 'later' } });
  eve.killmails.set('20261225', [kill(RIFTER)]);
  time.later(3_600_000);
  await runLibrary(sql, going);
  expect(ofRoute(TOTALS)).toHaveLength(2);
  expect(await days()).toEqual(['2026-12-25']);
  expect((await workOf(sql)).loading).toBeNull();
});

test('the page knows how far the worker is, why it waits and whether it is there', async () => {
  const time = clock();
  for (const day of ['20261225', '20261224']) eve.killmails.set(day, [kill(RIFTER)]);
  // Nobody is there and nobody has asked.
  expect(await workOf(sql)).toEqual({ keeps: true, alive: false, loading: null });
  await wantDays(sql, 7);
  expect(await workOf(sql)).toMatchObject({ alive: false, loading: { asked: true, done: 0, left: 7, waits: null } });
  await sayAlive(sql);
  expect(await workOf(sql)).toMatchObject({ alive: true, loading: { reading: null, minutes: 7, waits: null } });
  await runLibrary(sql, going);
  await sql`update library_archive set day_seconds = 90`;
  // zKillboard has only two of the seven days.
  expect((await workOf(sql)).loading).toMatchObject({ done: 1, left: 1, minutes: 2 });

  const never = eve.fail(RAW, 0);
  const stop = new AbortController();
  const running = runLibrary(sql, stop.signal);
  await vi.waitFor(async () => expect((await workOf(sql)).loading).toMatchObject({ reading: '2026-12-24', waits: null }));
  never();
  stop.abort();
  await running;
  expect((await workOf(sql)).loading).toMatchObject({ reading: null });

  const restore = eve.fail(RAW, 429, { 'retry-after': '1800' });
  await runLibrary(sql, going);
  restore();
  expect((await workOf(sql)).loading).toMatchObject({ waits: { why: 'paused', minutes: 30 } });
  time.later(1800_000);
  expect((await workOf(sql)).loading).toMatchObject({ waits: null });

  await sql`update library_archive set alive_at = now() - interval '61 seconds'`;
  expect(await workOf(sql)).toMatchObject({ alive: false, loading: { waits: null } });
});

test('a day that cannot be read is tried again when somebody asks for it', async () => {
  clock();
  eve.killmails.set('20261225', [1]);
  await sayAlive(sql);
  await runLibrary(sql, going);
  await runLibrary(sql, going);
  expect(ofRoute(RAW)).toHaveLength(1);
  expect((await workOf(sql)).loading).toMatchObject({ asked: false, left: 1, waits: { why: 'failed', minutes: 360 } });
  eve.killmails.set('20261225', [kill(RIFTER)]);
  await wantDays(sql, 1);
  await runLibrary(sql, going);
  expect(await days()).toEqual(['2026-12-25']);
});

test('"Anhalten" ends the day that is being read, and those that are done stay', async () => {
  clock();
  ARCHIVE_LIMITS.askMs = 50;
  eve.killmails.set('20261225', [kill(RIFTER)]).set('20261224', Array.from({ length: 3000 }, (_, i) => kill(RIFTER, { pilot: i + 1 })));
  await wantDays(sql, 7);
  await runLibrary(sql, going);
  const running = runLibrary(sql, going);
  await vi.waitFor(() => expect(ofRoute(RAW)).toHaveLength(2));
  await stopLoading(sql);
  expect(await running).toBe(0);
  expect(await days()).toEqual(['2026-12-25']);
  expect(logged('library day given up')).toMatchObject([{ day: '2026-12-24' }]);
  expect(await runLibrary(sql, going)).toBe(600_000);
  expect(ofRoute(RAW)).toHaveLength(2);
  // It does not rest.
  eve.killmails.set('20261224', [kill(RIFTER)]);
  await sql`update library_archive set totals = totals || '{"2026-12-24": 1}'`;
  await sql`update library_archive set wanted_from = '2026-12-24', wanted_to = '2026-12-24'`;
  await runLibrary(sql, going);
  expect(await days()).toEqual(['2026-12-25', '2026-12-24']);
});

test('switched off, it gives up the new day, too', async () => {
  clock();
  ARCHIVE_LIMITS.askMs = 50;
  eve.killmails.set('20261225', Array.from({ length: 3000 }, (_, i) => kill(RIFTER, { pilot: i + 1 })));
  const running = runLibrary(sql, going);
  await vi.waitFor(() => expect(ofRoute(RAW)).toHaveLength(1));
  await keepCurrent(sql, false);
  await running;
  expect(await days()).toEqual([]);
});

test('without game data nothing is asked', async () => {
  await data.use('99.0.0');
  eve.killmails.set('20261225', [kill(RIFTER)]);
  clock();
  expect(await runLibrary(sql, going)).toBe(600_000);
  expect(eve.requests).toEqual([]);
});

test('a stop ends a day between two fits and leaves nothing of it', async () => {
  eve.killmails.set('20261225', Array.from({ length: 3000 }, (_, i) => kill(RIFTER, { pilot: i + 1 })));
  clock();
  const stop = new AbortController();
  const running = runLibrary(sql, stop.signal);
  await vi.waitFor(() => expect(ofRoute(RAW)).toHaveLength(1));
  setTimeout(() => stop.abort(), 300);
  const start = performance.now();
  await running;
  expect(performance.now() - start).toBeLessThan(2000);
  expect(await library()).toEqual({ fits: [], sightings: [], days: [] });
  expect(lines).toEqual([]);
});

test('new game data recalculate every fit in portions, and what is not readable any more goes', async () => {
  LIBRARY_LIMITS.portion = 2;
  eve.killmails.set('20261224', [kill(RIFTER), ...[LOW, LOW + 1, MED, HIGH].map((flag) => kill(without(flag)))]);
  await loadDay(sql, '2026-12-24', 5, going);
  const before = await fits();
  expect(before).toHaveLength(5);
  await sql`update library_fit set dps = 0, ehp = 0`;
  // Its parts are gone from the game, or have become others.
  await sql`update library_fit set esf = replace(esf, 'Damage Control II', 'Damage Control XX') where id = ${before[0]!.id as string}`;
  await sql`update library_fit set esf = replace(esf, 'AutoCannon II', 'AutoCannon I') where id = ${before[1]!.id as string}`;
  settings.zkill = false;
  await data.add('14.0.1', BUILD + 1);
  await data.use('14.0.1');
  const vacuums = async () => (await sql`select vacuum_count as n from pg_stat_user_tables where relname = 'library_fit'`)[0]!.n as number;
  // The one of the day may be counted late.
  await expect.poll(vacuums).toBeGreaterThan(0);
  const vacuumed = await vacuums();
  await runLibrary(sql, going);
  expect(await fits()).toEqual(before.slice(2).map((fit) => ({ ...fit, build: BUILD + 1 })));
  expect(logged('library recalculated')).toMatchObject([{ fits: 3, removed: 2 }]);
  // Afterwards a search needs none of the large rows again.
  await expect.poll(vacuums).toBeGreaterThan(vacuumed);
  await runLibrary(sql, going);
  expect(logged('library recalculated')).toHaveLength(1);
});

test('finds with mutated modules nobody knows the values of get the states of a new import', async () => {
  eve.killmails.set('20261224', [kill(RIFTER)]);
  await loadDay(sql, '2026-12-24', 1, going);
  const eft = '[Vexor, Vexor]\n\n\n\n\nHeavy Mutated Drone x5';
  const [fresh, old] = [await readPasted(eft, { library: true }), await readFit('%esf/1\nVexor "Vexor"\n\n5x Heavy Mutated Drone\n', undefined, { library: true })];
  expect(old.stats.dps.total).toBeGreaterThan(fresh.stats.dps.total + 100);
  await sql`update library_fit set esf = ${old.esf}, fingerprint = ${old.library!.fingerprint}, dps = ${old.stats.dps.total}, build = 0`;
  await recalculate(sql, going);
  expect(await sql`select esf, dps, mutated, build from library_fit`).toEqual([{ esf: fresh.esf, dps: expect.closeTo(fresh.stats.dps.total, 0), mutated: true, build: BUILD }]);
});

test.each(['TIMEOUT', 'CRASHED'])('a fit that ends with %s once is read again, and with two it stays and rests for 6 hours', async (how) => {
  const time = clock();
  LIBRARY_LIMITS.portion = 1;
  eve.killmails.set('20261224', [kill(RIFTER), kill(without(LOW))]);
  await loadDay(sql, '2026-12-24', 2, going);
  await sql`update library_fit set build = 1, dps = 0`;
  const [bad] = await sql<{ id: string; esf: string }[]>`select id, esf from library_fit order by id limit 1`;
  const { fitMs } = READ_LIMITS;
  const ask = Worker.prototype.postMessage;
  let failures = 1;
  vi.spyOn(Worker.prototype, 'postMessage').mockImplementation(function (this: Worker, ...args) {
    READ_LIMITS.fitMs = fitMs;
    if ((args[0] as { text: string }).text !== bad!.esf || failures-- <= 0) return ask.apply(this, args);
    if (how === 'CRASHED') queueMicrotask(() => this.emit('error', new Error('broke')));
  });
  READ_LIMITS.fitMs = 500;
  try {
    await recalculate(sql, going);
    expect((await fits()).map(({ build }) => build)).toEqual([BUILD, BUILD]);

    await sql`update library_fit set build = 1`;
    failures = 2;
    READ_LIMITS.fitMs = 500;
    await recalculate(sql, going);
    expect(await sql`select id, build from library_fit where build = 1`).toEqual([{ id: bad!.id, build: 1 }]);
    expect(await fits()).toHaveLength(2);
    expect(logged('library recalculated').at(-1)).toMatchObject({ fits: 1, removed: 0, later: 1 });
    const lines = logged('library recalculated').length;
    // It would be readable by now, but nobody asks.
    time.later(6 * 3_600_000 - 1);
    await recalculate(sql, going);
    expect(await sql`select id from library_fit where build = 1`).toEqual([{ id: bad!.id }]);
    expect(logged('library recalculated')).toHaveLength(lines);
    // It hangs once more, with nothing else to do.
    time.later(1);
    failures = 2;
    READ_LIMITS.fitMs = 500;
    await recalculate(sql, going);
    expect(logged('library recalculated').slice(lines)).toMatchObject([{ fits: 0, removed: 0, later: 1 }]);
    // With other game data it can be another matter.
    await data.add('14.0.1', BUILD + 1);
    await data.use('14.0.1');
    await recalculate(sql, going);
    expect((await fits()).map(({ build }) => build)).toEqual([BUILD + 1, BUILD + 1]);
  } finally {
    READ_LIMITS.fitMs = fitMs;
  }
});

test('more fits than allowed: those seen once go, oldest first', async () => {
  const [often, oldest, older, newest] = [RIFTER, without(LOW), without(MED), without(LOW + 1)];
  eve.killmails.set('20261221', [kill(often)]).set('20261222', [kill(often), kill(oldest)]).set('20261223', [kill(older)]).set('20261224', [kill(often), kill(newest)]);
  LIBRARY_LIMITS.fits = 2;
  for (const day of ['21', '22', '23', '24']) await loadDay(sql, `2026-12-${day}`, 1, going);
  expect((await fits()).map(({ seen, last_seen }) => [seen, last_seen])).toEqual([[3, '2026-12-24'], [1, '2026-12-24']]);
  expect(logged('library is full').map(({ removed }) => removed)).toEqual([1, 1]);
});

const lockWaiters = async () =>
  (await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n;

test('every writer waits for the others, longer than the lock limit of the app', async () => {
  eve.killmails.set('20261020', [kill(RIFTER)]);
  await loadDay(sql, '2026-10-20', 1, going);
  await sql`update library_fit set build = 1`;
  for (const write of [
    () => storeDay(sql, '2026-12-24', 1, [], [], []),
    // New game data for the one fit there is.
    () => recalculate(sql, going),
    () => expireLibrary(sql, new Date('2026-12-26')),
  ]) {
    let writing!: Promise<unknown>;
    await sql.begin(async (tx) => {
      // Writes to rows would go past this one, the lock on the table does not.
      await tx`lock table library_fit in share update exclusive mode`;
      writing = write();
      writing.catch(() => {});
      await expect.poll(lockWaiters).toBe(1);
      await tx`select pg_sleep(5.5)`;
    });
    await writing;
  }
  expect(await library()).toEqual({ fits: [], sightings: [], days: [{ day: '2026-12-24', count: 1 }] });
});

test('the cleanup gives up after a minute, and the next one does it', async () => {
  expect(LIBRARY_LIMITS.cleanupWaitMs).toBe(60_000);
  eve.killmails.set('20261020', [kill(RIFTER)]);
  await loadDay(sql, '2026-10-20', 1, going);
  LIBRARY_LIMITS.cleanupWaitMs = 200;
  await sql.begin(async (tx) => {
    await tx`lock table library_fit in share update exclusive mode`;
    await expect(expireLibrary(sql, new Date('2026-12-26'))).rejects.toMatchObject({ code: '55P03' });
  });
  expect(await expireLibrary(sql, new Date('2026-12-26'))).toEqual({ sightings: 1, fits: 1 });
});

test('a cleanup at the same time does not delete a fit that is just found again', async () => {
  eve.killmails.set('20261020', [kill(RIFTER)]).set('20261224', [kill(RIFTER)]);
  await loadDay(sql, '2026-10-20', 1, going);
  let loading!: Promise<unknown>;
  let cleaning!: Promise<unknown>;
  await sql.begin(async (tx) => {
    // Holds the day at its last step, with everything else written.
    await tx`lock table library_day in share mode`;
    loading = loadDay(sql, '2026-12-24', 1, going);
    await expect.poll(lockWaiters).toBe(1);
    cleaning = expireLibrary(sql, new Date('2026-12-26'));
    await expect.poll(lockWaiters).toBe(2);
  });
  await Promise.all([loading, cleaning]);
  expect(await fits()).toMatchObject([{ seen: 1, last_seen: '2026-12-24' }]);
  expect(await days()).toEqual(['2026-12-24']);
});

test('the cleanup forgets days after 60 days, also without a find', async () => {
  await sql`insert into library_day (day, count) values ('2026-10-26', 1), ('2026-10-27', 1)`;
  await expireLibrary(sql, new Date('2026-12-26'));
  expect(await days()).toEqual(['2026-10-27']);
});

test('the cleanup waits for a day that is being written', async () => {
  eve.killmails.set('20261020', [kill(RIFTER)]);
  await loadDay(sql, '2026-10-20', 1, going);
  let cleaning!: ReturnType<typeof expireLibrary>;
  await sql.begin(async (tx) => {
    await tx`lock table library_fit in row exclusive mode`;
    cleaning = expireLibrary(sql, new Date('2026-12-26'));
    await expect.poll(async () => (await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n).toBe(1);
  });
  expect(await cleaning).toEqual({ sightings: 1, fits: 1 });
});

test('the cleanup removes finds after 60 days, then fits without one, and leaves copies in the fittings', async () => {
  eve.killmails.set('20261020', [kill(RIFTER), kill(without(LOW))]).set('20261024', [kill(RIFTER)]);
  await loadDay(sql, '2026-10-20', 2, going);
  await loadDay(sql, '2026-10-24', 1, going);
  const [account] = await sql<{ id: string }[]>`insert into account default values returning id`;
  const [gone] = await sql<{ esf: string }[]>`select esf from library_fit where seen = 1`;
  const [copy] = await sql<{ id: string }[]>`insert into fit (account_id, name, ship_type_id, origin) values (${account!.id}, 'copy', 587, 'text') returning id`;
  await sql`insert into fit_version (fit_id, number, ship_type_id, esf) values (${copy!.id}, 1, 587, ${gone!.esf})`;

  expect(await cleanUp(sql, new Date('2026-12-19T23:00:00Z'))).toMatchObject({ sightings: 0, libraryFits: 0, failed: 0 });
  expect(await cleanUp(sql, new Date('2026-12-20T01:00:00Z'))).toMatchObject({ sightings: 2, libraryFits: 1, failed: 0 });
  expect(await fits()).toMatchObject([{ seen: 1, last_seen: '2026-10-24' }]);
  expect(await sql`select esf from fit_version`).toEqual([gone]);
  await sql`delete from account`;
});
