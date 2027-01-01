import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test, vi } from 'vitest';
import { checkInOwnProcess, readSdeState, rollbackSde, updateSde } from '../src/worker/sde-update.ts';
import { dripServer, pack, within5s } from './helpers.ts';

// Both pass through unless a test says otherwise.
const broken = vi.hoisted(() => ({ rm: '', tarKilled: false }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return {
    ...fs,
    rm: (path: string, options: object) =>
      broken.rm && String(path).endsWith(broken.rm) ? Promise.reject(new Error('EBUSY')) : fs.rm(path, options),
  };
});
vi.mock('node:child_process', async (original) => {
  const process = await original<typeof import('node:child_process')>();
  const spawnSync = ((command: string, args: string[], options: object) =>
    broken.tarKilled && args[0] === '-xOf'
      ? { status: null, signal: 'SIGKILL', stdout: Buffer.alloc(0) }
      : process.spawnSync(command, args, options)) as typeof process.spawnSync;
  return { ...process, spawnSync };
});

let dataDir: string;
// Concurrent tests share `dataDir`, so each one removes the folder it got itself.
beforeEach(() => {
  const dir = (dataDir = mkdtempSync(join(tmpdir(), 'fitsune-sde-')));
  return () => rmSync(dir, { recursive: true, force: true });
});

const goodPack = (version: string) => pack({ 'sde.dat': `sde ${version}`.padEnd(100), 'names.dat': `names ${version}` });
const tarballUrl = (version: string) => `https://registry.npmjs.org/@eveshipfit/sde/-/sde-${version}.tgz`;

// Stands in for the key of the npm registry.
const newKey = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const registryKey = newKey();
const keys = { 'SHA256:test': registryKey.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
const signature = (version: string, integrity: string, key = registryKey.privateKey) =>
  sign('sha256', Buffer.from(`@eveshipfit/sde@${version}:${integrity}`), key).toString('base64');

type Signature = { keyid: string; sig: string };
type Release = {
  version: string;
  tarball?: Buffer;
  integrity?: string;
  url?: string;
  signatures?: (integrity: string) => Signature[] | undefined;
  /** Since when it is in the registry. Long ago, unless a test says otherwise. Null: the registry does not say. */
  time?: string | null;
};

function registry(...releases: Release[]) {
  const tarballs = new Map(releases.map((r) => [r.version, r.tarball ?? goodPack(r.version)]));
  return vi.fn(async (url: string | URL | Request) => {
    const address = String(url);
    if (address === 'https://registry.npmjs.org/@eveshipfit/sde') {
      const versions = Object.fromEntries(
        releases.map((r) => {
          const integrity = r.integrity ?? 'sha512-' + createHash('sha512').update(tarballs.get(r.version)!).digest('base64');
          const signatures = r.signatures
            ? r.signatures(integrity)
            : [{ keyid: 'SHA256:test', sig: signature(r.version, integrity) }];
          return [r.version, { dist: { tarball: r.url ?? tarballUrl(r.version), integrity, signatures } }];
        }),
      );
      const time = Object.fromEntries(releases.flatMap((r) => (r.time === null ? [] : [[r.version, r.time ?? '2026-01-01T00:00:00.000Z']])));
      return Response.json({ versions, time });
    }
    const release = releases.find((r) => tarballUrl(r.version) === address);
    if (!release) throw new Error(`unexpected request: ${address}`);
    return new Response(new Uint8Array(tarballs.get(release.version)!));
  });
}
const pass = async () => null;
const update = (fetch: ReturnType<typeof registry>, check: (dir: string) => Promise<string | null> = pass) =>
  updateSde({ dataDir, major: 14, fetch: fetch as typeof globalThis.fetch, check, keys });
const stateFile = () => readFileSync(join(dataDir, 'sde/state.json'), 'utf8');
const folders = () => readdirSync(join(dataDir, 'sde')).filter((name) => name !== 'state.json').sort();

test('installs a new version and keeps the old one', async () => {
  expect(await update(registry({ version: '14.1.0' }))).toEqual({ status: 'updated', version: '14.1.0' });
  expect((await update(registry({ version: '14.1.0' }, { version: '14.2.0' }))).status).toBe('updated');
  expect(await readSdeState(dataDir)).toEqual({ current: '14.2.0', previous: ['14.1.0'], skip: null });
  expect(readFileSync(join(dataDir, 'sde/14.2.0/names.dat'), 'utf8')).toBe('names 14.2.0');
  expect(folders()).toEqual(['14.1.0', '14.2.0']);
});

test('compares versions as numbers', async () => {
  const result = await update(registry({ version: '14.9.0' }, { version: '14.10.1' }, { version: '14.10.0' }));
  expect(result.version).toBe('14.10.1');
});

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
test.each([
  ['6 days old', daysAgo(6)],
  ['from the future', daysAgo(-400)],
  ['without a date', null],
])('a version that is %s waits, and the newest one that is old enough comes', async (_, time) => {
  const young = { version: '14.3.0', time };
  expect(await update(registry(young))).toEqual({ status: 'unchanged', version: 'none' });
  const old = { version: '14.1.0', time: daysAgo(8) };
  expect(await update(registry(old, young))).toEqual({ status: 'updated', version: '14.1.0' });
  expect(await update(registry(old, young))).toEqual({ status: 'unchanged', version: '14.1.0' });
  expect(await update(registry(old, { version: '14.2.0' }, young))).toEqual({ status: 'updated', version: '14.2.0' });
  expect(await update(registry({ ...young, time: daysAgo(7) }))).toEqual({ status: 'updated', version: '14.3.0' });
});

test('an answer without any dates installs nothing', async () => {
  const answer = (await (await registry({ version: '14.1.0' })('https://registry.npmjs.org/@eveshipfit/sde')).json()) as { versions: object };
  const fetch = async () => Response.json({ versions: answer.versions });
  expect(await updateSde({ dataDir, major: 14, fetch, check: pass, keys })).toEqual({ status: 'unchanged', version: 'none' });
});

test('missing data of the current version comes back however young it is', async () => {
  await update(registry({ version: '14.1.0' }));
  rmSync(join(dataDir, 'sde/14.1.0'), { recursive: true });
  expect(await update(registry({ version: '14.1.0', time: daysAgo(1) }))).toEqual({ status: 'updated', version: '14.1.0' });
});

test('does nothing when current', async () => {
  await update(registry({ version: '14.1.0' }));
  const fetch = registry({ version: '14.1.0' });
  expect((await update(fetch)).status).toBe('unchanged');
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('never goes back to an older version by itself', async () => {
  await update(registry({ version: '14.2.0' }));
  expect((await update(registry({ version: '14.1.0' }))).status).toBe('unchanged');
});

test.each<[string, Release, RegExp]>([
  ['a wrong checksum', { version: '14.2.0', integrity: 'sha512-AAAA' }, /checksum/i],
  ['a missing checksum', { version: '14.2.0', integrity: '' }, /checksum/i],
  ['a weaker checksum', { version: '14.2.0', integrity: 'sha1-AAAA' }, /checksum/i],
  ['a tarball on another host', { version: '14.2.0', url: 'https://example.com/sde.tgz' }, /host/i],
  ['a tarball without encryption', { version: '14.2.0', url: 'http://registry.npmjs.org/sde.tgz' }, /host/i],
  ['a package without data', { version: '14.2.0', tarball: pack({ 'sde.dat': 'x'.repeat(100) }) }, /names\.dat/],
  ['much smaller data', { version: '14.2.0', tarball: pack({ 'sde.dat': 'x', 'names.dat': 'x' }) }, /smaller/i],
  ['something that is no archive', { version: '14.2.0', tarball: Buffer.from('hello') }, /./],
])('rejects %s and keeps the old state', async (_, release, reason) => {
  await update(registry({ version: '14.1.0' }));
  const before = stateFile();
  const result = await update(registry(release));
  expect(result).toMatchObject({ status: 'rejected', version: '14.2.0', final: true });
  expect(result.reason).toMatch(reason);
  expect(stateFile()).toBe(before);
  expect(folders()).toEqual(['14.1.0']);
});

test('does not even ask another host for a tarball', async () => {
  const fetch = registry({ version: '14.2.0', url: 'https://example.com/sde.tgz' });
  await update(fetch);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('rejects when the check fails and keeps the old state', async () => {
  await update(registry({ version: '14.1.0' }));
  const before = stateFile();
  const result = await update(registry({ version: '14.2.0' }), async () => 'broken');
  expect(result).toEqual({ status: 'rejected', version: '14.2.0', reason: 'broken', final: true });
  expect(stateFile()).toBe(before);
  expect(folders()).toEqual(['14.1.0']);
});

test('a download that dies halfway leaves the old state usable', async () => {
  await update(registry({ version: '14.1.0' }));
  const before = stateFile();
  const good = registry({ version: '14.2.0' });
  const dying = vi.fn(async (url: string | URL | Request) => {
    if (!String(url).endsWith('.tgz')) return good(url);
    let sent = false;
    return new Response(
      new ReadableStream({
        pull(controller) {
          if (sent) return controller.error(new Error('connection lost'));
          sent = true;
          controller.enqueue(new Uint8Array(10));
        },
      }),
    );
  });
  const result = await update(dying);
  expect(result).toMatchObject({ status: 'rejected', reason: expect.stringContaining('connection lost') });
  expect(stateFile()).toBe(before);
  expect(folders()).toEqual(['14.1.0']);
});

test('cleans up what a killed update left behind', async () => {
  mkdirSync(join(dataDir, 'sde/.tmp-dead'), { recursive: true });
  await update(registry({ version: '14.1.0' }));
  expect(folders()).toEqual(['14.1.0']);
});

test('reports a new major version without installing it', async () => {
  await update(registry({ version: '14.1.0' }));
  expect(await update(registry({ version: '14.1.0' }, { version: '15.0.0' }))).toEqual({
    status: 'major_available',
    version: '15.0.0',
  });
  expect((await readSdeState(dataDir))!.current).toBe('14.1.0');
});

test('ignores prereleases', async () => {
  await update(registry({ version: '14.1.0' }));
  expect((await update(registry({ version: '14.1.0' }, { version: '14.2.0-singularity.1' }))).status).toBe('unchanged');
});

test('rollback switches to the previous version and stays there until a newer one appears', async () => {
  await update(registry({ version: '14.1.0' }));
  await update(registry({ version: '14.2.0' }));
  expect(await rollbackSde(dataDir)).toEqual({ current: '14.1.0', previous: [], skip: '14.2.0' });
  expect((await update(registry({ version: '14.1.0' }, { version: '14.2.0' }))).status).toBe('unchanged');
  expect((await update(registry({ version: '14.2.0' }, { version: '14.3.0' }))).version).toBe('14.3.0');
});

test('rollback without an older version says so and changes nothing', async () => {
  await update(registry({ version: '14.1.0' }));
  const before = stateFile();
  await expect(rollbackSde(dataDir)).rejects.toThrow(/no older/i);
  expect(stateFile()).toBe(before);
});

test('keeps at most three versions', async () => {
  for (const version of ['14.1.0', '14.2.0', '14.3.0', '14.4.0']) await update(registry({ version }));
  expect(folders()).toEqual(['14.2.0', '14.3.0', '14.4.0']);
});

test('there is no state before the first update', async () => expect(await readSdeState(dataDir)).toBeNull());

test('the real check accepts the bundled data and refuses a truncated file', async () => {
  const bundled = 'node_modules/@eveshipfit/sde/dist';
  const broken = join(dataDir, 'broken');
  mkdirSync(broken);
  copyFileSync(join(bundled, 'names.dat'), join(broken, 'names.dat'));
  const sde = readFileSync(join(bundled, 'sde.dat'));
  writeFileSync(join(broken, 'sde.dat'), sde.subarray(0, sde.length / 2));
  expect(existsSync(broken)).toBe(true);
  const [good, bad] = await Promise.all([checkInOwnProcess(bundled), checkInOwnProcess(broken)]);
  expect(good).toBeNull();
  expect(bad).toEqual(expect.any(String));
});

test('two rollbacks do not bring the first rejected version back', async () => {
  for (const version of ['14.1.0', '14.2.0', '14.3.0']) await update(registry({ version }));
  await rollbackSde(dataDir);
  expect(await rollbackSde(dataDir)).toEqual({ current: '14.1.0', previous: [], skip: '14.3.0' });
  expect((await update(registry({ version: '14.2.0' }, { version: '14.3.0' }))).status).toBe('unchanged');
});

test('after a rollback no version older than the rejected one is installed', async () => {
  await update(registry({ version: '14.1.0' }));
  await update(registry({ version: '14.3.0' }));
  await rollbackSde(dataDir);
  expect((await update(registry({ version: '14.2.0' }, { version: '14.3.0' }))).status).toBe('unchanged');
  expect((await update(registry({ version: '14.4.0' }))).status).toBe('updated');
  expect((await readSdeState(dataDir))!.skip).toBeNull();
});

test.each<[string, () => Promise<Response>]>([
  ['is offline', async () => Promise.reject(new Error('offline'))],
  ['answers with an error', async () => new Response('no', { status: 503 })],
  ['sends no JSON', async () => new Response('<html>')],
  ['sends a release without download', async () => Response.json({ versions: { '14.2.0': {} } })],
])('gives a reason when the registry %s', async (_, fetch) => {
  await update(registry({ version: '14.1.0' }));
  const before = stateFile();
  expect(await updateSde({ dataDir, major: 14, fetch, check: pass })).toMatchObject({
    status: 'rejected',
    version: '14.1.0',
    reason: expect.any(String),
  });
  expect(stateFile()).toBe(before);
});

test.each(['14.1.0', '14.2.0'])('repairs missing data of the current version with %s', async (version) => {
  await update(registry({ version: '14.1.0' }));
  rmSync(join(dataDir, 'sde/14.1.0'), { recursive: true });
  expect(await update(registry({ version }))).toEqual({ status: 'updated', version });
  expect(await readSdeState(dataDir)).toEqual({ current: version, previous: [], skip: null });
  expect(folders()).toEqual([version]);
});

test('rollback never switches to data that is gone', async () => {
  await update(registry({ version: '14.1.0' }));
  await update(registry({ version: '14.2.0' }));
  rmSync(join(dataDir, 'sde/14.1.0/names.dat'));
  const before = stateFile();
  await expect(rollbackSde(dataDir)).rejects.toThrow(/no older/i);
  expect(stateFile()).toBe(before);
});

test('an unreadable state is reported and no data is deleted', async () => {
  await update(registry({ version: '14.1.0' }));
  writeFileSync(join(dataDir, 'sde/state.json'), '');
  const result = await update(registry({ version: '14.2.0' }));
  expect(result).toMatchObject({ status: 'rejected', reason: expect.stringContaining('state.json') });
  expect(folders()).toEqual(['14.1.0']);
});

test('a lost state deletes no data before new data is ready', async () => {
  await update(registry({ version: '14.1.0' }));
  rmSync(join(dataDir, 'sde/state.json'));
  expect((await update(registry({ version: '14.2.0', integrity: '' }))).status).toBe('rejected');
  expect(folders()).toEqual(['14.1.0']);
});

// Renumbering an attribute in the data has the same effect as an attribute that EVE or the engine dropped.
test.concurrent.each([
  ['armor repair rate', -45],
  ['armor EHP', -28],
  ['armor EM resistance', 267],
  ['missile explosion velocity', 653],
])('the real check refuses data without %s', async (_, id) => {
  const bundled = 'node_modules/@eveshipfit/sde/dist';
  const dir = mkdtempSync(join(tmpdir(), 'fitsune-check-'));
  try {
    const sde = readFileSync(join(bundled, 'sde.dat'));
    const words = new Int32Array(sde.buffer.slice(sde.byteOffset, sde.byteOffset + (sde.length & ~3)));
    words.forEach((word, i) => word === id && sde.writeInt32LE(99_999, i * 4));
    writeFileSync(join(dir, 'sde.dat'), sde);
    copyFileSync(join(bundled, 'names.dat'), join(dir, 'names.dat'));
    expect(await checkInOwnProcess(dir)).toMatch(/Error: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Data 15 does that, and the engine only knows the attributes with the rolled values. The module that stands in brings them, see sim/abyss.ts.
test('data that give a mutated module without rolled values the effects of its base do not break its sums', async () => {
  const bundled = 'node_modules/@eveshipfit/sde/dist';
  const sde = readFileSync(join(bundled, 'sde.dat'));
  // The effects of the Medium Abyssal Armor Repairer: the length, then pairs of the ID and whether it is the default.
  const words = new Int32Array(sde.buffer.slice(sde.byteOffset, sde.byteOffset + (sde.length & ~3)));
  const own = [11, 16, 27, 3200, -17, -54];
  const at = words.findIndex((word, i) => word === own.length && own.every((id, n) => words[i + 1 + 2 * n] === id));
  expect(at).toBeGreaterThan(0);
  // One that its base has too. It divides by the duration, which the mutated type lacks.
  sde.writeInt32LE(-12, (at + 1 + 2 * own.indexOf(-17)) * 4);
  writeFileSync(join(dataDir, 'sde.dat'), sde);
  copyFileSync(join(bundled, 'names.dat'), join(dataDir, 'names.dat'));
  expect(await checkInOwnProcess(dataDir)).toBeNull();
});

// All numbers stay finite then, but a mutated module counts for little or nothing.
test('the real check refuses data without mutaplasmids', async () => {
  const bundled = 'node_modules/@eveshipfit/sde/dist';
  const sde = readFileSync(join(bundled, 'sde.dat'));
  const words = new Int32Array(sde.buffer.slice(sde.byteOffset, sde.byteOffset + (sde.length & ~3)));
  // The list of what is in their group: the length, then the lowest ID.
  const at = words.findIndex((word, i) => word === 441 && words[i + 1] === 47_297);
  expect(at).toBeGreaterThan(0);
  sde.writeInt32LE(0, at * 4);
  writeFileSync(join(dataDir, 'sde.dat'), sde);
  copyFileSync(join(bundled, 'names.dat'), join(dataDir, 'names.dat'));
  expect(await checkInOwnProcess(dataDir)).toMatch(/Error: \d+ mutated types, \d+ of them without a base/);
});

test('the command line reports a failed rollback in one line', () => {
  // Without a database, so the command runs without a lock.
  const env = { ...process.env, DATABASE_URL: '' };
  const { status, stderr } = spawnSync(process.execPath, ['src/worker/sde-update.ts', 'rollback', dataDir], { env, encoding: 'utf8' });
  expect(status).toBe(1);
  expect(stderr.trim()).toBe('There is no older version to go back to');
});

const good = (version: string, integrity: string): Signature => ({ keyid: 'SHA256:test', sig: signature(version, integrity) });
test.each<[string, NonNullable<Release['signatures']>]>([
  ['a foreign key', (i) => [{ keyid: 'SHA256:test', sig: signature('14.2.0', i, newKey().privateKey) }]],
  ['a key id that is not pinned', (i) => [{ ...good('14.2.0', i), keyid: 'SHA256:other' }]],
  ['a changed signature', (i) => [{ keyid: 'SHA256:test', sig: good('14.2.0', i).sig.replace(/.{8}=*$/, 'AAAAAAAA') }]],
  ['the signature of another version', (i) => [good('14.1.0', i)]],
  ['the signature of another checksum', () => [good('14.2.0', 'sha512-AAAA')]],
  ['no signature', () => []],
  ['no list of signatures', () => undefined],
])('refuses a package without a valid registry signature: %s', async (_, signatures) => {
  await update(registry({ version: '14.1.0' }));
  const before = stateFile();
  const fetch = registry({ version: '14.2.0', signatures });
  const result = await update(fetch);
  expect(result).toMatchObject({ status: 'rejected', version: '14.2.0', reason: expect.stringMatching(/signature/i), final: true });
  // Not even downloaded.
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(stateFile()).toBe(before);
  expect(folders()).toEqual(['14.1.0']);
});

// Copied from https://registry.npmjs.org/@eveshipfit/sde, so this fails if the pinned key is not the one of npm.
test('the pinned key accepts a real signature of the npm registry', async () => {
  const integrity = 'sha512-4TJlgqcIaqw/ZEh72SeA4kunttES3/hAmjMfy4k2iOG8ppnpxf4O7FTp5Z/ABC8cdv8FIDZWvXPf7C6jWme97A==';
  const real = {
    keyid: 'SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U',
    sig: 'MEUCIA51A5FuEJS/BiBhUZsowjFJ/+Ce83eSmO7z1N60TTfAAiEA1EWWejhaaFDaIbJg3sEFIGoVUO9IIOHAA5604E3qe/8=',
  };
  const fetch = registry({ version: '14.3857798.0', integrity, signatures: () => [real] });
  const result = await updateSde({ dataDir, major: 14, fetch: fetch as typeof globalThis.fetch, check: pass });
  // The signature passed, only the made-up download does not match it.
  expect(result).toMatchObject({ status: 'rejected', reason: expect.stringMatching(/checksum/i) });
});

test('the check process sees no secrets', async () => {
  const script = join(dataDir, 'probe.mjs');
  writeFileSync(script, "console.error('Error: ' + JSON.stringify(process.env)); process.exit(1);");
  for (const name of ['EVE_CLIENT_SECRET', 'DATABASE_URL', 'TOKEN_KEYS']) vi.stubEnv(name, `secret-${name}`);
  try {
    const answer = await checkInOwnProcess(dataDir, { script });
    expect(answer).toMatch(/^Error: \{/);
    expect(answer).not.toMatch(/EVE_CLIENT_SECRET|DATABASE_URL|TOKEN_KEYS|secret-/);
  } finally {
    vi.unstubAllEnvs();
  }
});

test('a stop during the check switches nothing over', async () => {
  await update(registry({ version: '14.1.0' }));
  const before = stateFile();
  const stop = new AbortController();
  const fetch = registry({ version: '14.2.0' }) as typeof globalThis.fetch;
  const check = async () => (stop.abort(new Error('stopped')), null);
  const result = await updateSde({ dataDir, major: 14, fetch, check, keys, signal: stop.signal });
  expect(result).toMatchObject({ status: 'rejected', reason: 'stopped' });
  expect(stateFile()).toBe(before);
  expect(folders()).toEqual(['14.1.0']);
});

test('a failed data check is a verdict about the package', async () => {
  await update(registry({ version: '14.1.0' }));
  expect(await update(registry({ version: '14.2.0' }), async () => 'broken')).toMatchObject({ reason: 'broken', final: true });
});

test('a download that is too large is a verdict about the package', async () => {
  const answers = registry({ version: '14.2.0' });
  const fetch = async (url: string | URL | Request) =>
    String(url).endsWith('.tgz') ? new Response(new Uint8Array(101 * 1024 * 1024)) : answers(url);
  const result = await updateSde({ dataDir, major: 14, fetch, check: pass, keys });
  expect(result).toMatchObject({ reason: expect.stringMatching(/larger/), final: true });
});

test.each<[string, (url: string) => Promise<Response> | null]>([
  ['the registry cannot be reached', async () => Promise.reject(new TypeError('fetch failed'))],
  ['the registry is out', async () => new Response('no', { status: 503 })],
  ['the download breaks off', (url) => (url.endsWith('.tgz') ? Promise.reject(new TypeError('terminated')) : null)],
])('a network failure is no verdict: %s', async (_, failing) => {
  await update(registry({ version: '14.1.0' }));
  const answers = registry({ version: '14.2.0' });
  const fetch = async (url: string | URL | Request) => failing(String(url)) ?? answers(url);
  const result = await updateSde({ dataDir, major: 14, fetch, check: pass, keys });
  expect(result.status).toBe('rejected');
  expect(result).not.toHaveProperty('final');
});

test('a check process that cannot start or runs out of time is no verdict', async () => {
  const script = join(dataDir, 'hang.mjs');
  writeFileSync(script, 'setInterval(() => {}, 1000);');
  await expect(checkInOwnProcess(dataDir, { script, timeoutMs: 500 })).rejects.toThrow(/did not finish/);
  const node = process.execPath;
  process.execPath = join(dataDir, 'no-node');
  try {
    const result = await update(registry({ version: '14.1.0' }), (dir) => checkInOwnProcess(dir));
    expect(result).toMatchObject({ status: 'rejected', reason: expect.stringContaining('ENOENT') });
    expect(result).not.toHaveProperty('final');
  } finally {
    process.execPath = node;
  }
});

test('the time limit of the download holds while it is read', async () => {
  const server = await dripServer();
  const limit = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => limit(1_000));
  try {
    const answers = registry({ version: '14.2.0' });
    // Not a mock: that would keep the signal it was called with.
    const fetch = (url: string | URL | Request, init?: RequestInit) =>
      String(url).endsWith('.tgz') ? globalThis.fetch(server.url, init) : answers(url);
    const result = await within5s(updateSde({ dataDir, major: 14, fetch: fetch as typeof globalThis.fetch, check: pass, keys }));
    expect(result).toMatchObject({ status: 'rejected', reason: expect.stringMatching(/timeout/i) });
    await vi.waitFor(() => expect(server.state.closed).toBe(true));
  } finally {
    vi.restoreAllMocks();
    server.stop();
  }
});

test('the switch is reported at once, and an old folder that cannot be deleted does not change the result', async () => {
  for (const version of ['14.1.0', '14.2.0', '14.3.0']) await update(registry({ version }));
  const seen: unknown[] = [];
  broken.rm = '14.1.0';
  try {
    const result = await updateSde({
      dataDir, major: 14, fetch: registry({ version: '14.4.0' }) as typeof globalThis.fetch, check: pass, keys,
      // Before the old folders are touched.
      onSwitch: (version) => void seen.push(version, existsSync(join(dataDir, 'sde/14.1.0'))),
    });
    expect(result).toEqual({ status: 'updated', version: '14.4.0' });
  } finally {
    broken.rm = '';
  }
  expect(seen).toEqual(['14.4.0', true]);
  expect((await readSdeState(dataDir))!.current).toBe('14.4.0');
});

test('a tar that the system killed says nothing about the package', async () => {
  broken.tarKilled = true;
  try {
    const result = await update(registry({ version: '14.1.0' }));
    expect(result).toEqual({ status: 'rejected', version: '14.1.0', reason: expect.stringMatching(/tar.*SIGKILL/) });
  } finally {
    broken.tarKilled = false;
  }
});
