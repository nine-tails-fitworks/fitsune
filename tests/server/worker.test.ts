import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { getSso } from '../../src/lib/server/auth/sso.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import { withLock, type Sql } from '../../src/lib/server/db.ts';
import { ARCHIVE_LIMITS } from '../../src/lib/server/library/archive.ts';
import { wantDays, workOf } from '../../src/lib/server/library/work.ts';
import { SCOPES } from '../../src/lib/server/scopes.ts';
import { storeToken } from '../../src/lib/server/tokens.ts';
import { checkMembers, members } from '../../src/lib/server/rooms/affiliation.ts';
import { pauseAfter, pauseAfterCheck, repeat, runWorker } from '../../src/worker/main.ts';
import { checkInOwnProcess, installSde } from '../../src/worker/sde-update.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { dripServer, pack, within5s } from '../helpers.ts';
import { contents, testDatabase, type TestDatabase } from './database.ts';
import { answerEve, asApp } from './harness.ts';
import { within } from '../limit.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const NEULING = 90000003;
const REVOKE = 'POST /v2/oauth/revoke';
// Far from the clock of the database, so that a boundary taken from there shows. 2028 has a leap day.
const NOW = new Date('2028-06-15T12:00:00Z');

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let dataDir: string;
let env: Record<string, string>;
let lines: string[];
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  dataDir = mkdtempSync(join(tmpdir(), 'fitsune-worker-'));
  env = {
    ORIGIN: 'http://127.0.0.1:1',
    DATABASE_URL: database.url,
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    EVE_SSO_URL: eve.url,
    EVE_ESI_URL: eve.url,
    ZKILL_CONTACT: 'zkill@fitsune.invalid',
    ZKILL_URL: eve.url,
    DATA_DIR: dataDir,
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
  await eve?.stop();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await sql`delete from account`;
  await sql`delete from login_attempt`;
  await sql`delete from security_event`;
  eve.requests.length = 0;
  rmSync(join(dataDir, 'sde'), { recursive: true, force: true });
  lines = [];
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
  }
});
afterEach(() => void vi.restoreAllMocks());

/** `ago` is an interval of PostgreSQL before `now`. */
async function account(ago: string, characterId?: number, now = NOW): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into account (last_visit_at) values (${now}::timestamptz - ${ago}::interval) returning id`;
  if (characterId) {
    await sql`insert into character (id, account_id, name, owner_hash) values
      (${characterId}, ${row!.id}, ${`Secret Name ${characterId}`}, 'owner')`;
  }
  return row!.id;
}
async function giveToken(characterId: number): Promise<string> {
  const callback = await answerEve((await getSso().authorizeUrl('state', SCOPES)).href, characterId);
  const { refreshToken } = await getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
  expect(await storeToken(sql, characterId, { refreshToken: refreshToken! }, SCOPES)).toBe(true);
  return refreshToken!;
}
/** An account with everything that hangs on it. */
async function full(ago: string, characterId: number, now = NOW) {
  const id = await account(ago, characterId, now);
  const token = await giveToken(characterId);
  await sql`insert into character_data (character_id, kind, data, expires_at) values (${characterId}, 'skills', '{}', now()), (${characterId}, 'assets', '{}', now())`;
  await sql`insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity) values (${characterId}, 587, 'station:60000001', false, false, false, 1)`;
  await sql`insert into place_name (character_id, kind, place, name) values (${characterId}, 'assets', 'station:60000001', 'Depot')`;
  await sql`insert into structure_access (character_id, structure_id, name) values (${characterId}, ${characterId}, 'Hof')`;
  await sql`insert into market_place (account_id, kind, place_id, position) values (${id}, 'structure', ${characterId}, 0)`;
  const [fit] = await sql`insert into fit (account_id, name, ship_type_id, origin) values (${id}, 'f', 587, 'text') returning id`;
  await sql`insert into fit_version (fit_id, number, ship_type_id, esf) values (${fit!.id}, 1, 587, '{}')`;
  return { id, token };
}
const revoked = () =>
  eve.requests.filter((request) => request.route === REVOKE).map((request) => new URLSearchParams(request.body).get('token'));
const count = async (table: string) => (await sql`select count(*)::int as n from ${sql(table)}`)[0]!.n as number;
const ids = async () => (await sql<{ id: string }[]>`select id from account`).map(({ id }) => id).sort();
const lockWaiters = async () =>
  (await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n;
const nothing = { expiredLogins: 0, loginAttempts: 0, events: 0, orders: 0, sightings: 0, libraryFits: 0, questions: 0, ownKeys: 0, roomLog: 0, doctrines: 0, rooms: 0, inactive: 0, accounts: 0, notRevoked: 0, failed: 0 };
function noSecrets(text: string, ...more: string[]) {
  for (const secret of ['Secret Name', String(MARA), String(ALPHA), ...more]) expect(text).not.toContain(secret);
}

test('removes expired sessions, login attempts and events older than 90 days', async () => {
  const id = await account('1 minute', MARA);
  const session = (name: string, created: string, seen: string) => sql`
    insert into session (token_hash, account_id, character_id, device, created_at, last_seen_at)
    values (${Buffer.from(name)}, ${id}, ${MARA}, ${name}, ${NOW}::timestamptz - ${created}::interval,
      ${NOW}::timestamptz - ${seen}::interval)`;
  await session('idle', '20 days', '14 days');
  await session('nearly idle', '20 days', '13 days 23 hours');
  await session('old', '90 days', '1 minute');
  await session('nearly old', '89 days 23 hours', '1 minute');
  for (const [name, left] of [['expired', '-1 second'], ['open', '1 second']] as const) {
    await sql`insert into login_attempt (state_hash, browser_hash, purpose, expires_at)
      values (${Buffer.from(name)}, 'b', 'login', ${NOW}::timestamptz + ${left}::interval)`;
  }
  await sql`insert into security_event (kind, at) values
    ('login', ${NOW}::timestamptz - interval '90 days 1 minute'), ('linked', ${NOW}::timestamptz - interval '89 days 23 hours')`;

  expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, expiredLogins: 2, loginAttempts: 1, events: 1 });
  expect((await sql`select device from session order by device`).map((r) => r.device)).toEqual(['nearly idle', 'nearly old']);
  expect((await sql`select state_hash from login_attempt`).map((r) => String(r.state_hash))).toEqual(['open']);
  expect((await sql`select kind from security_event`).map((r) => r.kind)).toEqual(['linked']);
});

test('removes prices that ended more than a day ago', async () => {
  for (const [type, ago] of [[1, '1 day 1 minute'], [2, '23 hours'], [3, '-5 minutes']] as const) {
    await sql`insert into market_orders (station_id, type_id, orders, expires_at) values (60003760, ${type}, '[]', ${NOW}::timestamptz - ${ago}::interval)`;
  }
  expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, orders: 1 });
  expect((await sql`select type_id from market_orders order by type_id`).map((r) => r.type_id)).toEqual([2, 3]);
  await sql`delete from market_orders`;
});

test('removes the market of a structure a day after its end, or when nobody has access any more', async () => {
  await account('1 minute', MARA);
  for (const [id, ago, access] of [[1, '1 day 1 minute', true], [2, '23 hours', true], [3, '-5 minutes', false]] as const) {
    await sql`insert into structure_market (structure_id, expires_at) values (${id}, ${NOW}::timestamptz - ${ago}::interval)`;
    await sql`insert into structure_order (structure_id, type_id, orders) values (${id}, 587, '[]')`;
    if (access) await sql`insert into structure_access (character_id, structure_id, name) values (${MARA}, ${id}, 'Hof')`;
  }
  expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, orders: 2 });
  expect((await sql`select structure_id from structure_order`).map((r) => r.structure_id)).toEqual([2]);
  await sql`delete from structure_market`;
});

test('after 90 days without a visit tokens are revoked and character data goes, fits stay', async () => {
  const gone = await full('90 days 1 minute', MARA);
  const kept = await full('89 days 23 hours', ALPHA);
  expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, inactive: 1 });
  expect(revoked()).toEqual([gone.token]);
  expect((await sql`select character_id from character_token`).map((r) => r.character_id)).toEqual([ALPHA]);
  for (const table of ['character_data', 'asset', 'place_name']) {
    expect((await sql`select distinct character_id from ${sql(table)}`).map((r) => r.character_id), table).toEqual([ALPHA]);
  }
  expect((await sql`select character_id from structure_access`).map((r) => r.character_id)).toEqual([ALPHA]);
  expect((await sql`select account_id from market_place`).map((r) => r.account_id)).toEqual([kept.id]);
  expect(await ids()).toEqual([gone.id, kept.id].sort());
  expect([await count('character'), await count('fit'), await count('fit_version')]).toEqual([2, 2, 2]);
  // Nothing is left to do for it.
  expect(await cleanUp(sql, NOW)).toEqual(nothing);
});

test('after 24 months the account goes', async () => {
  const gone = await full('24 months 1 minute', MARA);
  // 24 calendar months before this NOW are 731 days, so counting 730 days would take this one too.
  const kept = await account('730 days 12 hours', NEULING);
  expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, accounts: 1 });
  expect(await ids()).toEqual([kept]);
  expect(revoked()).toEqual([gone.token]);
  expect([await count('character'), await count('fit'), await count('character_token')]).toEqual([1, 0, 0]);
  expect((await sql`select account_id, kind from security_event`).map((r) => ({ ...r }))).toEqual([
    { account_id: null, kind: 'account_deleted' },
  ]);
});

test('an active account is never touched', async () => {
  const now = new Date();
  const { id } = await full('1 day', MARA, now);
  await sql`insert into session (token_hash, account_id, character_id) values ('s', ${id}, ${MARA})`;
  await sql`insert into login_attempt (state_hash, browser_hash, purpose, expires_at) values ('a', 'b', 'login', now() + interval '5 minutes')`;
  await sql`insert into security_event (account_id, kind) values (${id}, 'login')`;
  const before = await contents(sql);
  expect(await cleanUp(sql, now)).toEqual(nothing);
  expect(await contents(sql)).toEqual(before);
  expect(revoked()).toEqual([]);
});

test.each(['25 months', '100 days'])('a visit during the cleanup of an account inactive for %s wins', async (ago) => {
  const { id } = await full(ago, MARA);
  const before = await contents(sql);
  let cleaning!: Promise<unknown>;
  await sql.begin(async (tx) => {
    await tx`update account set last_visit_at = ${NOW} where id = ${id}`;
    cleaning = cleanUp(sql, NOW);
    await expect.poll(lockWaiters).toBe(1);
  });
  expect(await cleaning).toEqual(nothing);
  expect(revoked()).toEqual([]);
  const after = await contents(sql);
  expect({ ...after, account: [] }).toEqual({ ...before, account: [] });
});

test.each([
  ['25 months', { accounts: 1 }],
  ['100 days', { inactive: 1 }],
])('the cleanup of an account inactive for %s waits for its lock', async (ago, done) => {
  const { id, token } = await full(ago, MARA);
  let cleaning!: Promise<unknown>;
  await sql.begin(async (tx) => {
    await tx`select from account where id = ${id} for update`;
    cleaning = cleanUp(sql, NOW);
    await expect.poll(lockWaiters).toBe(1);
    expect(revoked()).toEqual([]);
  });
  expect(await cleaning).toEqual({ ...nothing, ...done });
  expect(revoked()).toEqual([token]);
});

test('one failing account does not stop the others', async () => {
  const stuck = await full('25 months', MARA);
  await full('25 months', ALPHA);
  const report = await sql.begin(async (tx) => {
    await tx`select from account where id = ${stuck.id} for update`;
    // Longer than the lock timeout.
    return cleanUp(sql, NOW);
  });
  // The one that is stuck fails in both steps.
  expect(report).toEqual({ ...nothing, accounts: 1, failed: 2 });
  expect(await ids()).toEqual([stuck.id]);
  expect(lines.join()).toContain('cleanup failed');
  noSecrets(lines.join(), stuck.id, stuck.token);
});

test('one failing revocation does not stop the rest', async () => {
  const broken = await full('100 days', MARA);
  const other = await full('100 days', ALPHA);
  const third = await full('25 months', NEULING);
  await sql`update character_token set ciphertext = 'broken' where character_id = ${MARA}`;
  expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, inactive: 2, accounts: 1, notRevoked: 1 });
  expect(revoked().sort()).toEqual([other.token, third.token].sort());
  expect(await count('character_token')).toBe(0);
  expect(lines.join()).toContain('revocation failed');
  noSecrets(lines.join(), broken.id, broken.token, String(NEULING));
});

test('a token of an unknown key is left alone and logged, a damaged one goes', async () => {
  const left = await full('100 days', MARA);
  await full('100 days', ALPHA);
  // As after a key change that this worker has not heard of.
  await sql`update character_token set key_id = 'k2' where character_id = ${MARA}`;
  await sql`update character_token set ciphertext = 'broken' where character_id = ${ALPHA}`;
  const before = await sql`select * from character_token where character_id = ${MARA}`;
  expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, inactive: 2, notRevoked: 1 });
  expect(await sql`select * from character_token`).toEqual(before);
  // Deleting the character data needs no key.
  expect(await count('character_data')).toBe(0);
  expect(logged('tokens left alone')).toMatchObject([{ level: 'error', count: 1, keyIds: ['k2'] }]);
  noSecrets(lines.join(), left.id, left.token);

  // Said again, but the account does not count again.
  expect(await cleanUp(sql, NOW)).toEqual(nothing);
  expect(logged('tokens left alone')).toHaveLength(2);

  // With the key back, the token is ended like any other.
  await sql`update character_token set key_id = 'k1'`;
  expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, inactive: 1 });
  expect(revoked()).toEqual([left.token]);
});

test('after 24 months the account goes even with a token of an unknown key', async () => {
  await full('25 months', MARA);
  await sql`update character_token set key_id = 'lost'`;
  expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, accounts: 1, notRevoked: 1 });
  expect(await count('account')).toBe(0);
  expect(lines.join()).toContain('lost');
});

test('one run takes only so many accounts, and a stopped one none', async () => {
  await account('25 months', MARA);
  await account('25 months', ALPHA);
  expect(await cleanUp(sql, NOW, { signal: AbortSignal.abort() })).toEqual(nothing);
  expect(await cleanUp(sql, NOW, { limit: 1 })).toEqual({ ...nothing, accounts: 1 });
  expect(await count('account')).toBe(1);
});

test('a lock is held by one run at a time', async () => {
  const result = await withLock(sql, 'a', async () => [
    await withLock(sql, 'a', async () => 'ran'),
    await withLock(sql, 'b', async () => 'ran'),
  ]);
  expect(result).toEqual(['busy', 'ran']);
  await expect(withLock(sql, 'a', async () => Promise.reject(new Error('broke')))).rejects.toThrow('broke');
  expect(await withLock(sql, 'a', async () => 'ran')).toBe('ran');
});

test('a run whose lock connection is lost is told and fails', async () => {
  let told = false;
  const running = withLock(sql, 'a', async (lost) => {
    // Before the connection goes: the signal can be here before the answer of the query.
    const aborted = once(lost, 'abort');
    await sql`select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and database =
      (select oid from pg_database where datname = current_database())`;
    await aborted;
    told = true;
    return 'ran';
  });
  await expect(running).rejects.toThrow();
  expect(told).toBe(true);
});

test('update and rollback never run at the same time', async () => {
  // No network for the command, whatever it does.
  const offline = 'data:text/javascript,globalThis.fetch = async () => { throw new Error("offline") }';
  await withLock(sql, 'sde', async () => {
    for (const command of ['update', 'rollback']) {
      const { status, stderr } = spawnSync(process.execPath, ['--import', offline, 'src/worker/sde-update.ts', command, dataDir], {
        env: { ...process.env, ...env },
        encoding: 'utf8',
        timeout: 20_000,
      });
      expect(status).toBe(1);
      expect(stderr.trim()).toBe('busy: another update or rollback is running, try again later');
    }
  });
});

const registryKey = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const keys = { test: registryKey.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
/** A registry with one release whose download gives `body`. */
function registry(body: (signal: AbortSignal) => Response | Promise<Response>, integrity = 'sha512-AAAA') {
  const sig = sign('sha256', Buffer.from(`@eveshipfit/sde@14.1.0:${integrity}`), registryKey.privateKey).toString('base64');
  const tarball = 'https://registry.npmjs.org/@eveshipfit/sde/-/sde-14.1.0.tgz';
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) === tarball) return body(init!.signal!);
    return Response.json({ versions: { '14.1.0': { dist: { tarball, integrity, signatures: [{ keyid: 'test', sig }] } } }, time: { '14.1.0': '2026-01-01T00:00:00.000Z' } });
  });
}
/** Starts the worker, waits for `reached` and measures how long the stop takes. */
async function stopWhen(reached: () => unknown, options: Partial<Parameters<typeof runWorker>[0]>): Promise<number> {
  const stop = new AbortController();
  const worker = runWorker({ ...options, signal: stop.signal });
  let start: number;
  try {
    await vi.waitFor(reached, { timeout: 10_000, interval: 20 });
  } finally {
    // Also after a failure, so that no worker keeps running.
    start = Date.now();
    stop.abort();
    await worker;
  }
  return Date.now() - start;
}
const logged = (event: string) => lines.map((line) => JSON.parse(line)).filter((entry) => entry.event === event);
const sdeFolders = () => (existsSync(join(dataDir, 'sde')) ? readdirSync(join(dataDir, 'sde')) : []);

test('a stop signal ends the worker within 10 seconds', async () => {
  // A download that never ends.
  let downloading = false;
  const fetch = registry((signal) => {
    downloading = true;
    return new Response(new ReadableStream({ start: (c) => signal.addEventListener('abort', () => c.error(signal.reason)) }));
  });
  const took = await stopWhen(() => expect(downloading).toBe(true), { fetch: fetch as typeof globalThis.fetch, keys });
  expect(took).toBeLessThan(10_000);
  expect(sdeFolders()).toEqual([]);
});

test('a stop signal ends a hanging check process', async () => {
  const script = join(dataDir, 'hang.mjs');
  const pidFile = join(dataDir, 'pid');
  writeFileSync(script, `import { writeFileSync } from 'node:fs';
    writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`);
  const dir = join(dataDir, 'check');
  mkdirSync(dir);
  const stop = new AbortController();
  const checking = checkInOwnProcess(dir, { script, signal: stop.signal });
  await vi.waitFor(() => expect(readFileSync(pidFile, 'utf8')).not.toBe(''), { timeout: 10_000 });
  stop.abort();
  await expect(checking).rejects.toThrow(/did not finish/);
  // Gone when the check answers, so that its folder can be removed.
  expect(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0)).toThrow();
});

test('the worker runs its jobs at once and stops while it waits', async () => {
  await account('25 months', MARA, new Date());
  const fetch = vi.fn(async () => Response.json({ versions: { '15.0.0': { dist: { tarball: 'x' } } } }));
  const took = await stopWhen(
    () => expect([logged('sde update').length, logged('cleanup').length]).toEqual([1, 1]),
    { fetch: fetch as typeof globalThis.fetch },
  );
  expect(took).toBeLessThan(10_000);
  // The count is readable and not hidden as a secret.
  expect(logged('cleanup')[0]).toMatchObject({ level: 'info', accounts: 1, expiredLogins: 0 });
  expect(logged('sde update')[0]).toMatchObject({ level: 'warn', status: 'major_available', version: '15.0.0' });
});

test('a day of the library does not delay the other jobs, and a stop ends it at once', async () => {
  await installSde(dataDir);
  await sql`delete from library_archive`;
  // 125mm Gatling AutoCannon II in three slots of a Rifter.
  const items = [27, 28, 29].map((flag) => ({ flag, item_type_id: 2873, quantity_destroyed: 1 }));
  const day = new Date(Date.now() - 24 * HOUR).toISOString().slice(0, 10).replaceAll('-', '');
  eve.killmails.set(day, Array.from({ length: 5000 }, (_, i) => ({ killmail_id: i + 1, solar_system_id: 1, victim: { ship_type_id: 587, items } })));
  const fetch = vi.fn(async () => Response.json({ versions: {} }));
  const pauses = ARCHIVE_LIMITS.apartMs;
  ARCHIVE_LIMITS.apartMs = 0;
  try {
    const took = await stopWhen(() => {
      expect(eve.requests.map(({ route }) => route)).toContain('GET /history/raw/{day}.json');
      expect([logged('sde update').length, logged('cleanup').length]).toEqual([1, 1]);
    }, { fetch: fetch as typeof globalThis.fetch });
    expect(took).toBeLessThan(2_000);
    expect(logged('library day')).toEqual([]);
    expect([await count('library_fit'), await count('library_sighting'), await count('library_day')]).toEqual([0, 0, 0]);
    expect(logged('job failed')).toEqual([]);
  } finally {
    ARCHIVE_LIMITS.apartMs = pauses;
    eve.killmails.clear();
  }
});

test('a worker says that it is there, and somebody who asks for days does not wait for its next look', async () => {
  await installSde(dataDir);
  await sql`delete from library_archive`;
  const items = [27, 28, 29].map((flag) => ({ flag, item_type_id: 2873, quantity_destroyed: 1 }));
  const day = (ago: number) => new Date(Date.now() - ago * 24 * HOUR).toISOString().slice(0, 10);
  for (const ago of [1, 2, 3]) eve.killmails.set(day(ago).replaceAll('-', ''), [{ killmail_id: ago, solar_system_id: 1, victim: { ship_type_id: 587, items } }]);
  const fetch = vi.fn(async () => Response.json({ versions: {} })) as typeof globalThis.fetch;
  const pauses = { ...ARCHIVE_LIMITS };
  Object.assign(ARCHIVE_LIMITS, { apartMs: 0, askMs: 50 });
  const days = async () => (await sql`select day::text from library_day order by day desc`).map((row) => row.day);
  const stop = new AbortController();
  const worker = runWorker({ signal: stop.signal, fetch });
  try {
    await vi.waitFor(async () => expect(await days()).toEqual([day(1)]), { timeout: 20_000 });
    expect(await workOf(sql)).toMatchObject({ alive: true, loading: null });
    // Now it would sleep for 10 minutes.
    await new Promise((go) => setTimeout(go, 500));
    expect(await days()).toEqual([day(1)]);
    await wantDays(sql, 7);
    await vi.waitFor(async () => expect(await days()).toEqual([day(1), day(2), day(3)]), { timeout: 20_000 });
  } finally {
    stop.abort();
    await worker;
    Object.assign(ARCHIVE_LIMITS, pauses);
    eve.killmails.clear();
    await sql`delete from library_day`;
    await sql`delete from library_fit`;
  }
}, 60_000);

test('two workers at once ask zKillboard like one', async () => {
  await installSde(dataDir);
  const items = [27, 28, 29].map((flag) => ({ flag, item_type_id: 2873, quantity_destroyed: 1 }));
  const day = new Date(Date.now() - 24 * HOUR).toISOString().slice(0, 10).replaceAll('-', '');
  eve.killmails.set(day, Array.from({ length: 5000 }, (_, i) => ({ killmail_id: i + 1, solar_system_id: 1, victim: { ship_type_id: 587, items } })));
  await sql`delete from library_archive`;
  const fetch = vi.fn(async () => Response.json({ versions: {} })) as typeof globalThis.fetch;
  const pauses = ARCHIVE_LIMITS.apartMs;
  ARCHIVE_LIMITS.apartMs = 0;
  const other = new AbortController();
  const second = runWorker({ signal: other.signal, fetch });
  try {
    await stopWhen(() => {
      expect(logged('job skipped').map(({ job }) => job)).toContain('library');
      expect(eve.requests.map(({ route }) => route)).toContain('GET /history/raw/{day}.json');
    }, { fetch });
  } finally {
    other.abort();
    await second;
    ARCHIVE_LIMITS.apartMs = pauses;
    eve.killmails.clear();
  }
  expect(eve.requests.filter(({ route }) => route.startsWith('GET /history')).map(({ route }) => route)).toEqual(['GET /history/totals.json', 'GET /history/raw/{day}.json']);
});

test('a job of the library or of the rooms that fails stops no other one', async () => {
  const fetch = vi.fn(async () => Response.json({ versions: {} }));
  const broken = ['type_price', 'membership'];
  for (const table of broken) await sql`alter table ${sql(table)} rename to ${sql(`${table}_away`)}`;
  try {
    await stopWhen(() => {
      expect(logged('job failed').map(({ job }) => job).sort()).toEqual(['affiliation', 'prices']);
      expect([logged('sde update').length, logged('cleanup').length]).toEqual([1, 1]);
    }, { fetch: fetch as typeof globalThis.fetch });
  } finally {
    for (const table of broken) await sql`alter table ${sql(`${table}_away`)} rename to ${sql(table)}`;
  }
  // The same holds for its steps, also those that come after the rooms.
  await account('25 months', MARA, new Date());
  await sql`alter table room_ended rename to room_ended_away`;
  try {
    const report = await cleanUp(sql, new Date());
    expect(report).toMatchObject({ failed: 1, accounts: 1 });
  } finally {
    await sql`alter table room_ended_away rename to room_ended`;
  }
});

test('a check that has not reached everybody goes on after some minutes', () => {
  expect(pauseAfterCheck({ failed: 0 })).toBe(3_600_000);
  expect([pauseAfterCheck({ failed: 1 }), pauseAfterCheck('busy')]).toEqual([300_000, 300_000]);
});

test('the worker asks where the members of rooms belong, and never about anybody else', async () => {
  // The library asks for other things meanwhile.
  const asked = () => eve.requests.filter(({ route }) => /characters|corporations|alliances/.test(route));
  await account('1 minute', MARA, new Date());
  const fetch = vi.fn(async () => Response.json({ versions: {} }));
  await stopWhen(() => expect(logged('affiliation')).toHaveLength(1), { fetch: fetch as typeof globalThis.fetch });
  // Nobody has joined a room.
  expect(logged('affiliation')).toMatchObject([{ level: 'info', checked: 0, ended: 0, failed: 0 }]);
  expect(asked()).toHaveLength(0);

  await account('1 minute', ALPHA, new Date());
  await checkMembers(sql, [ALPHA], new AbortController().signal);
  expect(asked().map(({ route, body }) => [route, body])).toEqual([
    ['POST /characters/affiliation', `[${ALPHA}]`],
    expect.arrayContaining([expect.stringMatching(/^GET \/(corporations|alliances)\/\{id\}$/)]),
    expect.arrayContaining([expect.stringMatching(/^GET \/(corporations|alliances)\/\{id\}$/)]),
  ]);
  expect(await sql`select id from character where affiliation_checked_at is not null`).toEqual([{ id: ALPHA }]);
  expect(await count('eve_group')).toBe(2);
  await sql`delete from eve_group`;

  // Among friends the corporation does not matter, so nobody asks for it.
  await sql`insert into room (kind, account_id, name) select 'friends', account_id, 'Kreis' from character where id = ${MARA}`;
  await sql`insert into room (kind, eve_id, name) values ('corporation', 98000001, 'Corp')`;
  await sql`insert into membership (room_id, character_id) select id, case kind when 'friends' then ${MARA}::bigint else ${ALPHA}::bigint end from room`;
  expect(await members(sql)).toEqual([ALPHA]);
  await sql`delete from room`;
});

test('the worker does not update while somebody else does', async () => {
  const fetch = vi.fn(async () => Response.json({ versions: {} }));
  await withLock(sql, 'sde', () =>
    stopWhen(() => expect(logged('job skipped')).toHaveLength(1), { fetch: fetch as typeof globalThis.fetch }),
  );
  expect(fetch).not.toHaveBeenCalled();
});

test('a job never overlaps itself and a failing one is tried again', async () => {
  const stop = new AbortController();
  let [running, most, runs] = [0, 0, 0];
  const started: number[] = [];
  await repeat('test', 5, stop.signal, async () => {
    started.push(Date.now());
    most = Math.max(most, ++running);
    await sleep(20);
    running--;
    if (++runs === 3) stop.abort();
    if (runs === 1) throw new Error('broke');
    return 300;
  });
  expect([most, runs]).toEqual([1, 3]);
  expect(logged('job failed')).toHaveLength(1);
  // The short pause after a failure, then the one the run asked for.
  expect(started[1]! - started[0]!).toBeLessThan(within(200));
  expect(started[2]! - started[1]!).toBeGreaterThan(250);
});

test('runs with plain Node and ends on SIGTERM', async () => {
  const offline = `data:text/javascript,globalThis.fetch = async () => { throw new Error("offline") };
    setInterval(() => process.emit("SIGTERM"), 3000).unref()`;
  const child = spawn(process.execPath, ['--import', offline, 'src/worker/main.ts'], {
    env: { ...process.env, ...env, DATABASE_URL: asApp(database.url) },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 20_000,
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk));
  const [code] = await once(child, 'close');
  expect(output).toContain('"event":"sde update"');
  expect(output).toContain('"event":"cleanup"');
  expect(code).toBe(0);
});

test('a stop signal ends a download that drips', async () => {
  const server = await dripServer();
  try {
    const answers = registry(() => new Response());
    // Not a mock: that would keep the signal it was called with.
    const fetch = (url: string | URL | Request, init?: RequestInit) =>
      String(url).endsWith('.tgz') ? globalThis.fetch(server.url, init) : answers(url);
    const took = await within5s(
      stopWhen(async () => {
        expect(server.state.requested).toBe(true);
        // Some collections have to happen first.
        await sleep(500);
      }, { fetch: fetch as typeof globalThis.fetch, keys }),
    );
    expect(took).toEqual(expect.any(Number));
    await vi.waitFor(() => expect(server.state.closed).toBe(true));
  } finally {
    server.stop();
  }
});

const HOUR = 3_600_000;
test('a failed update is tried again after 10 minutes, a refused package after 6 hours', () => {
  expect(pauseAfter('busy')).toBe(HOUR / 6);
  const version = '14.1.0';
  expect(pauseAfter({ status: 'rejected', version, reason: 'offline' })).toBe(HOUR / 6);
  expect(pauseAfter({ status: 'rejected', version, reason: 'signature', final: true })).toBe(6 * HOUR);
  for (const status of ['updated', 'unchanged', 'major_available'] as const) {
    expect(pauseAfter({ status, version })).toBe(6 * HOUR);
  }
});

test('a finished switch is logged even when the stop came meanwhile', async () => {
  const tarball = pack({ 'sde.dat': 'sde', 'names.dat': 'names' });
  const integrity = 'sha512-' + createHash('sha512').update(tarball).digest('base64');
  const fetch = registry(() => new Response(new Uint8Array(tarball)), integrity);
  const stop = new AbortController();
  // After the last look at the signal, while the files are moved.
  const check = async () => (setImmediate(() => stop.abort()), null);
  await runWorker({ signal: stop.signal, fetch: fetch as typeof globalThis.fetch, keys, check });
  expect(stop.signal.aborted).toBe(true);
  expect(logged('sde update')).toMatchObject([{ status: 'updated', version: '14.1.0' }]);
});

test.each([-2, 2])('clocks that differ by %i days leave all accounts alone', async (days) => {
  const now = new Date();
  await full('25 months', MARA, now);
  await full('100 days', ALPHA, now);
  await sql`insert into security_event (kind, at) values ('login', now() - interval '100 days')`;
  const clock = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => clock() + days * 24 * HOUR);
  const fetch = vi.fn(async () => Response.json({ versions: {} }));
  await stopWhen(() => expect(logged('cleanup')).toHaveLength(1), { fetch: fetch as typeof globalThis.fetch });
  expect([await count('account'), await count('character_token'), await count('character_data')]).toEqual([2, 2, 4]);
  expect(await count('security_event')).toBe(0);
  expect(logged('account steps skipped')).toMatchObject([{ level: 'error' }]);
});

/** Accounts with a token each, inactive for this long. */
async function withTokens(ago: string, ...characterIds: number[]) {
  for (const characterId of characterIds) {
    await account(ago, characterId);
    await storeToken(sql, characterId, { refreshToken: `token-${characterId}` }, SCOPES);
  }
}

test.each([
  // The second run also drops the five events of the first one, which carry the real date.
  ['old', '25 months', { accounts: 5 }, { accounts: 1, inactive: 2, events: 5 }],
  ['inactive', '100 days', { inactive: 5 }, { inactive: 3 }],
])('5 failed revocations in a row end the %s account steps of a run', async (_, ago, first, second) => {
  await withTokens(ago, 1, 2, 3, 4, 5, 6);
  await withTokens('100 days', 7, 8);
  const restore = eve.fail(REVOKE, 500);
  try {
    expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, ...first, notRevoked: 5 });
    expect(await count('character_token')).toBe(3);
    expect(logged('account steps ended')).toHaveLength(1);
  } finally {
    restore();
  }
  // The next run goes on.
  expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, ...second });
});

test('a confirmed revocation ends the row of failures', async () => {
  // One account with four unreadable tokens and a good one, which EVE confirms last.
  const id = await account('25 months', 1);
  for (const characterId of [2, 3, 4, MARA]) {
    await sql`insert into character (id, account_id, name, owner_hash) values (${characterId}, ${id}, 'alt', 'owner')`;
  }
  await giveToken(MARA);
  for (const characterId of [1, 2, 3, 4]) await storeToken(sql, characterId, { refreshToken: 't' }, SCOPES);
  await withTokens('100 days', 5, 6);
  await sql`update character_token set ciphertext = 'broken' where character_id < 10`;
  expect(await cleanUp(sql, NOW)).toEqual({ ...nothing, accounts: 1, inactive: 2, notRevoked: 6 });
});

test('a stop during revocations does not say that revocations fail', async () => {
  const id = await account('25 months');
  for (let index = 1; index <= 6; index++) {
    await sql`insert into character (id, account_id, name, owner_hash) values (${index}, ${id}, 'n', 'o')`;
    await storeToken(sql, index, { refreshToken: `token-${index}` }, SCOPES);
  }
  const answer = eve.fail(REVOKE, 0);
  const stop = new AbortController();
  try {
    const cleaning = cleanUp(sql, NOW, { signal: stop.signal });
    await vi.waitFor(() => expect(revoked()).toHaveLength(6));
    stop.abort();
    expect(await cleaning).toMatchObject({ accounts: 1, notRevoked: 6 });
  } finally {
    answer();
  }
  expect(lines.join()).not.toContain('revocations fail');
});

test('the worker leaves a database of a newer Fitsune alone', async () => {
  await sql`insert into migration (name, sha256) values ('999_future.sql', 'x')`;
  try {
    await expect(runWorker({ signal: new AbortController().signal })).rejects.toThrow('neueren Fitsune');
    expect(eve.requests).toEqual([]);
  } finally {
    await sql`delete from migration where name = '999_future.sql'`;
  }
});
