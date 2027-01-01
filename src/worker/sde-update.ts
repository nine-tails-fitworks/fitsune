// Keeps the game data current: node sde-update.ts <update|rollback|status> [data dir]
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { access, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { connect, withLock } from '../lib/server/db.ts';
import { readBody } from '../lib/server/http.ts';

/** `skip` is the newest version a rollback moved away from. Updates only install versions newer than that. */
export type SdeState = { current: string; previous: string[]; skip: string | null };
export type UpdateResult = {
  status: 'updated' | 'unchanged' | 'rejected' | 'major_available';
  version: string;
  reason?: string;
  /** A verdict on the package itself, so asking again soon would not help. */
  final?: true;
};
type Check = (dir: string, signal?: AbortSignal) => Promise<string | null>;
type Signature = { keyid: string; sig: string };
type Release = { version: string; isOld: boolean; tarball: string; integrity: string; signatures: Signature[] };
/** Public keys of the registry by key id, as base64 of their DER form. */
type Keys = Record<string, string>;

const REGISTRY_HOST = 'registry.npmjs.org';
const PACKAGE = '@eveshipfit/sde';
const PACKAGE_URL = `https://${REGISTRY_HOST}/${PACKAGE}`;
// From https://registry.npmjs.org/-/npm/v1/keys. Pinned and never downloaded: whoever can change the package in the
// registry could change that answer too. After a key change of npm, updates stop until it is entered here.
const NPM_KEYS: Keys = {
  'SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U':
    'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEY6Ya7W++7aUPzvMTrezH6Ycx3c+HOKYCcNGybJZSCJq/fd7Qa8uuAKtdIkUQtQiEKERhAmE5lMMJhP8OkDOa2g==',
};
/** The name of the lock of everything that changes the data. */
export const SDE_LOCK = 'sde';
const FILES = ['sde.dat', 'names.dat'] as const;
const KEEP_PREVIOUS = 2;
/** A new version waits so long, so that a bad one is found before it gets here. */
const WAIT_MS = 7 * 86_400_000;
const MB = 1024 * 1024;

/** The caller has to make sure that only one update runs at a time. `signal` stops it before anything is switched. */
export async function updateSde(opts: {
  dataDir: string;
  major: 14;
  fetch?: typeof fetch;
  check?: Check;
  keys?: Keys;
  signal?: AbortSignal;
  /** Called as soon as the new version is live, whatever happens afterwards. */
  onSwitch?: (version: string) => void;
}): Promise<UpdateResult> {
  const { fetch = globalThis.fetch, check = (dir, signal) => checkInOwnProcess(dir, { signal }), keys = NPM_KEYS, signal } = opts;
  const root = join(opts.dataDir, 'sde');
  const temporary = join(root, `.tmp-${randomUUID()}`);
  let version = 'none';
  try {
    await mkdir(root, { recursive: true });
    const state = await readSdeState(opts.dataDir);
    version = state?.current ?? version;
    await removeLeftovers(root, state);

    const usable = state !== null && (await hasFiles(root, state.current));
    const newerThan = state && [state.current, state.skip ?? state.current].sort(compareVersions)[1]!;
    const releases = await fetchReleases(fetch, signal);
    const candidate = releases.findLast(
      (r) =>
        majorOf(r.version) === opts.major &&
        ((r.isOld && (!newerThan || compareVersions(r.version, newerThan) > 0)) || (!usable && r.version === state?.current)),
    );
    if (!candidate) {
      const newest = releases.at(-1);
      if (state && !usable) throw new Error(`The data of version ${version} is gone and the registry has no replacement`);
      if (newest && majorOf(newest.version) > opts.major) return { status: 'major_available', version: newest.version };
      return { status: 'unchanged', version };
    }

    version = candidate.version;
    verifySignature(candidate, keys);
    const files = unpack(await download(fetch, candidate, signal));
    if (usable) {
      const { size } = await stat(join(root, state.current, 'sde.dat'));
      if (files['sde.dat'].length < size * 0.8) throw new Refused('The new data is more than 20 % smaller than the current data');
    }
    await mkdir(temporary);
    for (const name of FILES) await writeFile(join(temporary, name), files[name], { flush: true });
    const problem = await check(temporary, signal);
    signal?.throwIfAborted();
    if (problem !== null) throw new Refused(problem);

    await rm(join(root, version), { recursive: true, force: true });
    await rename(temporary, join(root, version));
    const previous = state ? [...(usable ? [state.current] : []), ...state.previous].slice(0, KEEP_PREVIOUS) : [];
    const next = { current: version, previous, skip: null };
    await writeState(root, next);
    opts.onSwitch?.(version);
    await removeLeftovers(root, next);
    return { status: 'updated', version };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { status: 'rejected', version, reason, ...(error instanceof Refused && { final: true }) };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/**
 * Takes the data of the installed package when there is none yet, without a download. Gives the version, or null when
 * there was nothing to do.
 */
export async function installSde(dataDir: string): Promise<string | null> {
  if (await readSdeState(dataDir)) return null;
  const manifest = fileURLToPath(import.meta.resolve(`${PACKAGE}/package.json`));
  const { version } = JSON.parse(await readFile(manifest, 'utf8')) as { version: string };
  const root = join(dataDir, 'sde');
  const temporary = join(root, `.tmp-${randomUUID()}`);
  await mkdir(temporary, { recursive: true });
  for (const name of FILES) await copyFile(join(manifest, '..', 'dist', name), join(temporary, name));
  await rm(join(root, version), { recursive: true, force: true });
  await rename(temporary, join(root, version));
  await writeState(root, { current: version, previous: [], skip: null });
  return version;
}

export async function rollbackSde(dataDir: string, signal?: AbortSignal): Promise<SdeState> {
  const state = await readSdeState(dataDir);
  const root = join(dataDir, 'sde');
  const previous = [...(state?.previous ?? [])];
  let target = previous.shift();
  while (target !== undefined && !(await hasFiles(root, target))) target = previous.shift();
  if (!state || target === undefined) throw new Error('There is no older version to go back to');
  const skip = [state.current, state.skip ?? state.current].sort(compareVersions)[1]!;
  const next = { current: target, previous, skip };
  signal?.throwIfAborted();
  await writeState(root, next);
  return next;
}

export async function readSdeState(dataDir: string): Promise<SdeState | null> {
  const file = join(dataDir, 'sde', 'state.json');
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  try {
    return JSON.parse(text) as SdeState;
  } catch (cause) {
    throw new Error(`${file} is damaged. Delete it and run the update again.`, { cause });
  }
}

/**
 * Runs sde-check.ts on a directory. Returns null when the data is usable, otherwise the reason. Rejects when there is no
 * verdict: the process did not start, or it was stopped or ran out of time.
 */
export function checkInOwnProcess(
  dir: string,
  {
    signal,
    script = fileURLToPath(new URL('./sde-check.ts', import.meta.url)),
    timeoutMs = 60_000,
  }: { signal?: AbortSignal; script?: string; timeoutMs?: number } = {},
): Promise<string | null> {
  return new Promise((resolve, reject) => {
    // The process reads downloaded data, so it gets no secrets. Windows needs SystemRoot.
    const { SystemRoot } = process.env;
    const child = spawn(process.execPath, [script, dir], {
      env: SystemRoot ? { SystemRoot } : {},
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: timeoutMs,
      signal,
      killSignal: 'SIGKILL',
    });
    let errors = '';
    child.stderr.setEncoding('utf8').on('data', (text: string) => void (errors = (errors + text).slice(0, 10_000)));
    // After a stop 'close' still follows, and only then are the files free.
    child.on('error', (error) => void (child.pid === undefined && reject(error)));
    child.on('close', (code, killedBy) => {
      // The stop and the time limit kill like this. A crash on broken data ends differently and is a verdict.
      if (killedBy === 'SIGKILL') return reject(new Error('The check did not finish'));
      if (code === 0) return resolve(null);
      resolve(errors.match(/^\S*Error: .*/m)?.[0] ?? `The check ended with code ${code}`);
    });
  });
}

async function writeState(root: string, state: SdeState): Promise<void> {
  const temporary = join(root, 'state.json.tmp');
  await writeFile(temporary, JSON.stringify(state, null, 2) + '\n', { flush: true });
  await rename(temporary, join(root, 'state.json'));
}

/**
 * Deletes aborted updates and versions the state does not name. Without a state it keeps every version. A folder that
 * cannot be deleted now is left for the next run: it must not decide about an update.
 */
async function removeLeftovers(root: string, state: SdeState | null): Promise<void> {
  const keep = state && new Set([state.current, ...state.previous]);
  for (const name of await readdir(root)) {
    if (name.startsWith('.tmp-') || (keep && /^\d+\.\d+\.\d+$/.test(name) && !keep.has(name))) {
      await rm(join(root, name), { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function hasFiles(root: string, version: string): Promise<boolean> {
  const files = await Promise.allSettled(FILES.map((name) => access(join(root, version, name))));
  return files.every((file) => file.status === 'fulfilled');
}

/** All stable releases, oldest first. */
async function fetchReleases(fetch: typeof globalThis.fetch, stop?: AbortSignal): Promise<Release[]> {
  const body = await load(fetch, PACKAGE_URL, 30_000, 20 * MB, stop);
  const { versions, time } = JSON.parse(body.toString('utf8')) as {
    versions: Record<string, { dist: { tarball: string; integrity?: string; signatures?: Signature[] } }>;
    time?: Record<string, string>;
  };
  return Object.entries(versions)
    .filter(([version]) => /^\d+\.\d+\.\d+$/.test(version))
    .map(([version, { dist }]) => ({
      version,
      // Without a date this is NaN, and the version counts as too young.
      isOld: Date.now() - Date.parse(time?.[version] ?? '') >= WAIT_MS,
      tarball: dist.tarball,
      integrity: dist.integrity ?? '',
      signatures: dist.signatures ?? [],
    }))
    .sort((a, b) => compareVersions(a.version, b.version));
}

class Refused extends Error {}

/** The registry signs name, version and checksum, so a checksum of somebody else does not get this far. */
function verifySignature({ version, integrity, signatures }: Release, keys: Keys): void {
  const known = signatures.filter(({ keyid }) => Object.hasOwn(keys, keyid));
  if (known.length === 0) {
    throw new Refused('No signature of a known key of the npm registry. If npm has a new key, Fitsune needs an update.');
  }
  const message = Buffer.from(`${PACKAGE}@${version}:${integrity}`);
  const valid = known.some(({ keyid, sig }) => {
    const key = createPublicKey({ key: Buffer.from(keys[keyid]!, 'base64'), format: 'der', type: 'spki' });
    return verify('sha256', message, key, Buffer.from(sig, 'base64'));
  });
  if (!valid) throw new Refused('The signature of the npm registry is wrong');
}

async function download(fetch: typeof globalThis.fetch, release: Release, stop?: AbortSignal): Promise<Buffer> {
  const url = new URL(release.tarball);
  if (url.protocol !== 'https:' || url.host !== REGISTRY_HOST) throw new Refused(`Refused download from another host: ${url.host}`);
  const body = await load(fetch, url, 300_000, 100 * MB, stop).catch((error: Error) => {
    const tooLarge = (error.cause as { code?: string } | undefined)?.code === 'ANSWER_TOO_LARGE';
    throw tooLarge ? new Refused(error.message) : error;
  });
  const actual = 'sha512-' + createHash('sha512').update(body).digest('base64');
  if (release.integrity !== actual) throw new Refused('The checksum of the download is wrong');
  return body;
}

/** Asks the registry. The time limit and `stop` hold until the last byte. */
async function load(fetch: typeof globalThis.fetch, url: string | URL, ms: number, maxBytes: number, stop?: AbortSignal) {
  const timeout = AbortSignal.timeout(ms);
  const signal = stop ? AbortSignal.any([stop, timeout]) : timeout;
  const response = await fetch(url, { redirect: 'error', signal });
  if (!response.ok || !response.body) throw new Error(`The registry answered with status ${response.status}`);
  return readBody(response.body, maxBytes, signal);
}

/** Takes only the data files out of the package. They come through a pipe, so no path in the archive touches the disk. */
function unpack(tarball: Buffer): Record<(typeof FILES)[number], Buffer> {
  let archive: Buffer;
  try {
    archive = gunzipSync(tarball, { maxOutputLength: 200 * MB });
  } catch (error) {
    throw new Refused((error as Error).message);
  }
  const extract = (name: string) => {
    const result = spawnSync('tar', ['-xOf', '-', `package/dist/${name}`], { input: archive, maxBuffer: 200 * MB });
    if (result.error) throw result.error;
    // Killed by the system: no verdict about the package.
    if (result.status === null) throw new Error(`tar was stopped (${result.signal})`);
    if (result.status !== 0 || result.stdout.length === 0) throw new Refused(`The package has no ${name}`);
    return result.stdout;
  };
  return { 'sde.dat': extract('sde.dat'), 'names.dat': extract('names.dat') };
}

const majorOf = (version: string) => Number(version.split('.')[0]);

function compareVersions(a: string, b: string): number {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number)) as [number[], number[]];
  const index = left.findIndex((part, i) => part !== right[i]);
  return index === -1 ? 0 : left[index]! - right[index]!;
}

/** Keeps the worker and other commands out. Without a database there is none that could run. */
async function locked<T>(run: (lost?: AbortSignal) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) return run();
  const sql = connect(url);
  try {
    const result = await withLock(sql, SDE_LOCK, run);
    if (result === 'busy') throw new Error('busy: another update or rollback is running, try again later');
    return result;
  } finally {
    await sql.end();
  }
}

async function main(): Promise<void> {
  const [command, dataDir = process.env.DATA_DIR || 'data'] = process.argv.slice(2);
  if (command === 'update') {
    const { status, version, reason } = await locked((signal) => updateSde({ dataDir, major: 14, signal }));
    if (status === 'rejected') throw new Error(`rejected ${version}: ${reason}`);
    console.log(`${status} ${version}`);
  } else if (command === 'rollback') {
    console.log(`now at ${(await locked((signal) => rollbackSde(dataDir, signal))).current}`);
  } else if (command === 'status') {
    console.log(JSON.stringify(await readSdeState(dataDir)));
  } else {
    throw new Error('usage: sde-update.ts <update|rollback|status> [data dir]');
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
