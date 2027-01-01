import { readFile, rename, rm } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import * as zlib from 'node:zlib';
import type { RequestEvent } from '@sveltejs/kit';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { GET } from '../../src/routes/daten/[version]/[file]/+server.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { ADDRESS_HEADER, startApp, type App } from './harness.ts';

// Counts how often this process compresses. The app is another process.
vi.mock('node:zlib', async (original) => {
  const real = await original<typeof zlib>();
  return { ...real, gzip: vi.fn(real.gzip), brotliCompress: vi.fn(real.brotliCompress) };
});
const gzip = vi.mocked(zlib.gzip);
const brotli = vi.mocked(zlib.brotliCompress);

const MARA = 90000001;
const version = '14.0.0';
const GOOD = 'public, max-age=31536000, immutable';

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let app: App;
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  await Promise.all(['14.0.1', '14.0.2', '14.0.3'].map((name, i) => data.add(name, 1000 + i)));
  const settings = { DATABASE_URL: database.url, EVE_SSO_URL: eve.url, DATA_DIR: data.dir };
  app = await startApp(settings);
  const own = {
    ...settings,
    ORIGIN: 'http://127.0.0.1:1',
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
  };
  for (const [name, value] of Object.entries(own)) vi.stubEnv(name, value);
});
afterEach(() => data.use(version));
afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.stop();
  await Promise.all([database?.drop(), eve?.stop(), data?.remove()]);
});

const stored = (name: string, of = version) => readFile(join(data.dir, 'sde', of, name));
/** From an address of its own, so that the tests do not share one limit. */
const ask = (path: string, headers: HeadersInit = {}) => app.client().fetch(path, { headers });
const bytes = async (response: Response) => Buffer.from(await response.arrayBuffer());

test.each(['sde.dat', 'names.dat'])('serves %s of the active game data for good', async (name) => {
  const response = await ask(`/daten/${version}/${name}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe(GOOD);
  expect(response.headers.get('content-encoding')).toBe('gzip');
  expect(response.headers.get('vary')).toBe('accept-encoding');
  expect(response.headers.get('content-type')).toBe('application/octet-stream');
  expect((await bytes(response)).equals(await stored(name))).toBe(true);
});

test.each([
  '../../.env/sde.dat',
  '%2e%2e%2f%2e%2e%2f.env/sde.dat',
  '%2e%2e/sde.dat',
  `${version}/state.json`,
  `${version}/..%2Fstate.json`,
  `${version}/..%2F${version}%2Fsde.dat`,
  `${version}/texts.dat`,
  '0.0.0/sde.dat',
  // On the disk, but state.json does not name it.
  '14.0.1/sde.dat',
])('%s is no game file, and nobody keeps that answer', async (path) => {
  const response = await ask(`/daten/${path}`);
  expect(response.status).toBe(404);
  expect(response.headers.get('cache-control') ?? '').not.toMatch(/public|max-age|immutable/);
});

test('a missing version may come later, so its answer is not stored', async () => {
  const path = '/daten/14.0.1/sde.dat';
  expect((await ask(path)).headers.get('cache-control')).toBe('no-store');
  await data.use('14.0.1');
  expect((await ask(path)).status).toBe(200);
});

/** With node's own client, because fetch unpacks the answer. */
const raw = (path: string, accepted: string) =>
  new Promise<{ headers: IncomingMessage['headers']; body: Buffer }>((resolve, reject) => {
    const headers = { 'accept-encoding': accepted, [ADDRESS_HEADER]: '192.0.2.4' };
    httpRequest(`${app.url}${path}`, { headers }, (response) => {
      response.toArray().then((parts) => resolve({ headers: response.headers, body: Buffer.concat(parts) }), reject);
    }).on('error', reject).end();
  });

test.each([
  ['br, gzip', 'br'],
  ['gzip, deflate, br, zstd', 'br'],
  ['gzip;q=1.0, BR;q=0.5', 'br'],
  ['br', 'br'],
  ['gzip', 'gzip'],
  ['br;q=0, gzip', 'gzip'],
  ['gzip, br; q=0.000', 'gzip'],
  ['brx, gzip', 'gzip'],
])('a client that accepts %s gets %s', async (accepted, encoding) => {
  const { headers, body } = await raw(`/daten/${version}/sde.dat`, accepted);
  expect(headers).toMatchObject({
    'content-encoding': encoding,
    'content-length': String(body.length),
    'content-type': 'application/octet-stream',
    'cache-control': GOOD,
    vary: 'accept-encoding',
  });
  const plain = encoding === 'br' ? zlib.brotliDecompressSync(body) : zlib.gunzipSync(body);
  expect(plain.equals(await stored('sde.dat'))).toBe(true);
});

test.each(['identity', 'gzip;q=0', 'br;q=0', 'br;q=0, gzip; q=0.0', 'x-gzip2'])('a client that accepts %s gets the plain file', async (accepted) => {
  await data.use('14.0.1', [version]);
  for (const name of [version, '14.0.1']) {
    const response = await ask(`/daten/${name}/sde.dat`, { 'accept-encoding': accepted });
    expect(response.headers.has('content-encoding')).toBe(false);
    expect(response.headers.get('vary')).toBe('accept-encoding');
    expect(response.headers.get('cache-control')).toBe(GOOD);
    expect((await bytes(response)).equals(await stored('sde.dat', name))).toBe(true);
  }
});

test('all versions of the state are served, the replaced ones too', async () => {
  await data.use('14.0.2', ['14.0.1', version]);
  for (const name of ['14.0.2', '14.0.1', version]) {
    const response = await ask(`/daten/${name}/sde.dat`);
    expect(response.headers.get('cache-control')).toBe(GOOD);
    expect((await bytes(response)).equals(await stored('sde.dat', name)), name).toBe(true);
  }
});

test('a session changes nothing here, and other routes stay private', async () => {
  const browser = await app.loginAs(MARA);
  const file = await browser.fetch(`/daten/${version}/sde.dat`);
  expect(file.headers.get('cache-control')).toBe(GOOD);
  expect(file.headers.get('content-encoding')).toBe('gzip');
  expect(file.headers.has('set-cookie')).toBe(false);
  await file.body?.cancel();
  expect((await browser.fetch('/daten/0.0.0/sde.dat')).headers.get('cache-control')).toBe('no-store');
  for (const path of ['/', '/werkbank', '/fits', '/konto/export', '/health', '/daten']) {
    expect((await browser.fetch(path)).headers.get('cache-control'), path).toBe('private, no-store');
  }
});

test('the session is not even read, so game data needs no database', async () => {
  const offline = await startApp({ DATA_DIR: data.dir });
  try {
    const browser = offline.client();
    browser.cookies.set('__Host-session', 'a'.repeat(43));
    const response = await browser.fetch(`/daten/${version}/names.dat`);
    expect(response.status).toBe(200);
    expect((await bytes(response)).equals(await stored('names.dat'))).toBe(true);
  } finally {
    await offline.stop();
  }
});

test('the line below every page names the build, not the version of the package it came in', async () => {
  await data.add('14.3857798.0', 3857798);
  await data.use('14.3857798.0');
  expect(await (await ask('/')).text()).toContain('>EVE-Build 3857798<');
});

test('a page works and says so when there is no game data', async () => {
  const state = join(data.dir, 'sde', 'state.json');
  await rename(state, `${state}.away`);
  try {
    const page = await ask('/werkbank');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Spieldaten fehlen');
    expect((await ask(`/daten/${version}/sde.dat`)).status).toBe(404);
  } finally {
    await rename(`${state}.away`, state);
  }
});

test('compresses each file once, for the two newest versions only', async () => {
  const get = async (of: string, name = 'sde.dat', accepted = 'gzip') => {
    const request = new Request('http://x', { headers: { 'accept-encoding': accepted } });
    const event = { params: { version: of, file: name }, request, getClientAddress: () => '192.0.2.1' };
    const response = await GET(event as unknown as RequestEvent);
    const body = await bytes(response);
    const encoding = response.headers.get('content-encoding');
    const plain = encoding === 'br' ? zlib.brotliDecompressSync(body) : encoding ? zlib.gunzipSync(body) : body;
    expect(plain.equals(await stored(name, of))).toBe(true);
  };
  const compressed = async (work: () => Promise<unknown>) => {
    gzip.mockClear();
    brotli.mockClear();
    await work();
    return gzip.mock.calls.length + brotli.mock.calls.length;
  };

  // A failure is not kept.
  gzip.mockImplementationOnce(((_: unknown, done: (error: Error) => void) => done(new Error('no memory'))) as typeof zlib.gzip);
  await expect(get(version)).rejects.toThrow('no memory');
  expect(await compressed(() => Promise.all([get(version), get(version)]))).toBe(1);
  expect(await compressed(() => get(version))).toBe(0);
  expect(await compressed(() => get(version, 'names.dat'))).toBe(1);

  await data.use('14.0.1', [version]);
  expect(await compressed(() => Promise.all([get('14.0.1'), get(version)]))).toBe(1);

  // The oldest one is still served, but not from memory.
  await data.use('14.0.2', ['14.0.1', version]);
  expect(await compressed(() => Promise.all([get('14.0.2'), get('14.0.1'), get(version)]))).toBe(1);
  await data.use('14.0.1', [version]);
  expect(await compressed(() => get(version))).toBe(1);
  expect(await compressed(() => get('14.0.1'))).toBe(0);

  // Each encoding by itself, and both go with their version.
  const packed = (of: string) => get(of, 'sde.dat', 'br, gzip');
  expect(await compressed(() => Promise.all([packed('14.0.1'), packed('14.0.1'), get('14.0.1')]))).toBe(1);
  expect(brotli).toHaveBeenCalledTimes(1);
  await data.use('14.0.3', ['14.0.2', '14.0.1']);
  expect(await compressed(() => packed('14.0.1'))).toBe(0);
  await data.use('14.0.1');
  expect(await compressed(() => Promise.all([packed('14.0.1'), get('14.0.1')]))).toBe(2);
});

test('a file that is gone from the disk is an error nobody keeps', async () => {
  await data.use('14.0.3');
  await rm(join(data.dir, 'sde', '14.0.3', 'names.dat'));
  for (const accepted of ['br', 'gzip', 'identity']) {
    const response = await ask('/daten/14.0.3/names.dat', { 'accept-encoding': accepted });
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control') ?? '').not.toMatch(/public|max-age/);
  }
});

test('answers nobody reads share one compressed file', async () => {
  // The most memory the process ever had. Unlike the present use it does not depend on when garbage is collected.
  const report = "setInterval(() => console.log('peak ' + process.resourceUsage().maxRSS * 1024), 100).unref()";
  const watched = await startApp({ DATA_DIR: data.dir, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(report)}` });
  const open = (method = 'GET') =>
    new Promise<IncomingMessage>((resolve, reject) => {
      const headers = { 'accept-encoding': 'gzip', [ADDRESS_HEADER]: '192.0.2.2' };
      httpRequest(`${watched.url}/daten/${version}/names.dat`, { method, headers, agent: false }, resolve).on('error', reject).end();
    });
  const read = async (response: IncomingMessage) => Buffer.concat(await response.toArray());
  const peak = async () => {
    const values = () => [...watched.stdout().matchAll(/^peak (\d+)$/gm)].map(([, value]) => Number(value));
    const start = values().length;
    // The first one after the call may be older than the call.
    await vi.waitFor(() => expect(values().length).toBeGreaterThan(start + 1), 10_000);
    return values().at(-1)!;
  };
  let waiting: IncomingMessage[] = [];
  try {
    const whole = await read(await open());
    expect(zlib.gunzipSync(whole).equals(await stored('names.dat'))).toBe(true);
    const before = await peak();
    waiting = await Promise.all(Array.from({ length: 40 }, () => open()));
    // A copy for each would be 40 files.
    expect(((await peak()) - before) / whole.length).toBeLessThan(10);

    const slow = waiting.pop()!;
    const head = await open('HEAD');
    for (const { headers } of [slow, head]) {
      expect(headers).toMatchObject({ 'content-length': String(whole.length), 'content-encoding': 'gzip', 'cache-control': GOOD });
    }
    expect((await read(head)).length).toBe(0);
    expect((await read(slow)).equals(whole)).toBe(true);

    const errors = watched.stderr();
    for (const response of waiting) response.destroy();
    expect((await read(await open())).equals(whole)).toBe(true);
    expect(watched.stderr()).toBe(errors);
  } finally {
    for (const response of waiting) response.destroy();
    await watched.stop();
  }
});

test('hands the compressed file over in small parts, each only when it is asked for', async () => {
  const request = new Request('http://x', { headers: { 'accept-encoding': 'gzip' } });
  const event = { params: { version, file: 'names.dat' }, request, getClientAddress: () => '192.0.2.3' };
  const reader = (await GET(event as unknown as RequestEvent)).body!.getReader();
  const first = (await reader.read()).value!;
  expect(first.byteLength).toBeLessThanOrEqual(65_536);
  const second = (await reader.read()).value!;
  // Parts of the same memory.
  expect(second.buffer).toBe(first.buffer);
  expect(second.byteOffset).toBe(first.byteOffset + first.byteLength);
  await reader.cancel();
});

test('the 121st request from one address within 10 minutes gets 429 with Retry-After', async () => {
  const from = (address: string, path = `/daten/${version}/sde.dat`) => app.client(address).fetch(path);
  for (let i = 0; i < 119; i++) expect((await from('192.0.2.7', '/daten/0.0.0/sde.dat')).status).toBe(404);
  const last = await from('192.0.2.7');
  expect(last.status).toBe(200);
  expect(last.headers.get('cache-control')).toBe(GOOD);
  await last.body?.cancel();
  const refused = await from('192.0.2.7');
  expect(refused.status).toBe(429);
  expect(refused.headers.get('retry-after')).toBe('600');
  expect(refused.headers.get('cache-control')).toBe('no-store');
  const other = await from('192.0.2.8');
  expect(other.status).toBe(200);
  await other.body?.cancel();
});
