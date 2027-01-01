import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { startFakeEve, type FakeEve } from '../tools/fake-eve/server.ts';
import { fetchUniverse, write } from '../tools/universe.ts';

const SYSTEM = 'GET /universe/systems/{id}';
let eve: FakeEve;
let dir: string;
let cache: string;
beforeEach(async () => {
  eve = await startFakeEve();
  dir = mkdtempSync(join(tmpdir(), 'fitsune-universe-'));
  cache = join(dir, 'deeper', 'cache.jsonl');
});
afterEach(async () => {
  await eve.stop();
  rmSync(dir, { recursive: true, force: true });
});
const run = (apartMs = 0) => fetchUniverse({ base: new URL(eve.url), cache, apartMs });

test('the places without the Abyss, the factions and the pirates by name, all sorted', async () => {
  expect(await run()).toEqual({
    systems: [
      [30000142, 'Jita', 10000002, 0.9],
      [30000144, 'Perimeter', 10000002, 0.9],
      [30002187, 'Amarr', 10000043, 1],
      [30009999, 'E-FIC0', 10000035, -0.7],
    ],
    regions: [[10000002, 'The Forge'], [10000035, 'Deklein'], [10000043, 'Domain']],
    factions: [
      [500001, 'Caldari State'],
      [500006, 'CONCORD Assembly'],
      [500010, 'Guristas Pirates'],
      [500011, 'Angel Cartel'],
      [500012, 'Blood Raider Covenant'],
      [500019, "Sansha's Nation"],
      [500020, 'Serpentis'],
      [500021, 'Unknown'],
      [500025, 'Rogue Drones'],
    ],
    pirates: [500010, 500011, 500012, 500019, 500020, 500025],
    pirateCorporations: [
      [1000127, 500010],
      [1000134, 500012],
      [1000135, 500020],
      [1000138, 500011],
      [1000162, 500019],
      [1000287, 500025],
      [1000436, 500011],
      [1000437, 500010],
    ],
  });
  expect(eve.requests.some(({ url }) => url.pathname.endsWith('/32000001'))).toBe(false);
});

test('a system that is just above 0.0 counts as 0.1, as in the game', async () => {
  eve.universe.systems[0]!.security_status = 0.02;
  eve.universe.systems[1]!.security_status = -0.02;
  expect((await run()).systems.slice(0, 2).map((system) => system[3])).toEqual([0.1, 0]);
});

test('a pirate faction that is not there or twice is an error', async () => {
  const all = eve.universe.factions;
  eve.universe.factions = all.filter(({ name }) => name !== 'Serpentis');
  await expect(run()).rejects.toThrow('Serpentis');
  rmSync(cache);
  eve.universe.factions = [...all, { faction_id: 500099, name: 'Serpentis Two' }];
  await expect(run()).rejects.toThrow('Serpentis');
});

test('one request after the other, 5 a second at most, and no contact in them', async () => {
  const start = performance.now();
  await run(20);
  expect(performance.now() - start).toBeGreaterThan((eve.requests.length - 1) * 20 * 0.9);
  for (const { headers } of eve.requests) {
    expect(headers['user-agent']).toBe('universe-list/1.0');
    expect(headers.authorization).toBeUndefined();
    // The last version with these addresses.
    expect(headers['x-compatibility-date']).toBe('2026-08-18');
  }
  expect(readFileSync('tools/universe.ts', 'utf8')).toContain('apartMs = 200');
});

test.each([420, 429])('a pause that EVE asks for with %i ends the run, and the next one goes on from there', async (status) => {
  const restore = eve.fail(SYSTEM, status);
  await expect(run()).rejects.toThrow(String(status));
  expect(eve.requests.filter(({ route }) => route === SYSTEM)).toHaveLength(1);
  restore();
  // As after a crash of the computer.
  appendFileSync(cache, `\n["${eve.url}/universe/reg`);
  const answered = eve.requests.slice(0, -1).map(({ url }) => url.pathname);
  expect(answered).toEqual(['/universe/factions', '/universe/constellations', '/universe/constellations/20009991']);
  eve.requests.length = 0;
  expect((await run()).systems).toHaveLength(4);
  expect(eve.requests.filter(({ url }) => answered.includes(url.pathname))).toEqual([]);
  eve.requests.length = 0;
  await run();
  expect(eve.requests).toEqual([]);
});

test('one failed request is repeated, and 20 end the run', async () => {
  const restore = eve.fail(SYSTEM, 502);
  const running = run(5);
  await expect.poll(() => eve.requests.filter(({ route }) => route === SYSTEM).length).toBeGreaterThan(1);
  restore();
  expect((await running).systems).toHaveLength(4);

  rmSync(cache);
  eve.requests.length = 0;
  // No JSON.
  eve.fail(SYSTEM, 200);
  await expect(run()).rejects.toThrow('20 errors');
  expect(eve.requests.filter(({ route }) => route === SYSTEM)).toHaveLength(20);
});

test('what a fake has answered does not count for another host', async () => {
  await run();
  const other = await startFakeEve();
  try {
    await fetchUniverse({ base: new URL(other.url), cache, apartMs: 0 });
    expect(other.requests).toHaveLength(eve.requests.length);
  } finally {
    await other.stop();
  }
});

test('the file has one line per place, and the cache goes only when it is written', async () => {
  const file = join(dir, 'universe.json');
  const universe = await run();
  expect(existsSync(cache)).toBe(true);
  write(universe, file, cache);
  expect(existsSync(cache)).toBe(false);
  const text = readFileSync(file, 'utf8');
  expect(JSON.parse(text)).toEqual(universe);
  expect(text.split('\n')).toContain('[30009999,"E-FIC0",10000035,-0.7]');
});
