import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { expect, test } from 'vitest';
import { appEnv, completeEnv, DATABASE_FOLDERS, eveMode, localDatabase, portInUse, readEnvText, startLocalDatabase, withoutQuery, writeEnv } from '../tools/dev.ts';
import { connect } from '../src/lib/server/db.ts';
import { readConfig } from '../src/lib/server/config.ts';
import { installSde, readSdeState } from '../src/worker/sde-update.ts';

const NEEDED = ['ORIGIN', 'DATABASE_URL', 'EVE_CLIENT_ID', 'EVE_CLIENT_SECRET', 'ESI_CONTACT', 'TOKEN_KEYS'];

test('a new .env has every name, random secrets and empty lines for what the player fills in', () => {
  const [one, two] = [completeEnv('', []), completeEnv('', [])];
  const env = parseEnv(one);
  expect(Object.keys(env).sort()).toEqual([...NEEDED].sort());
  expect([env.EVE_CLIENT_ID, env.EVE_CLIENT_SECRET, env.ESI_CONTACT]).toEqual(['', '', '']);
  expect(localDatabase(env.DATABASE_URL!)!.password).toHaveLength(48);
  expect(parseEnv(two).TOKEN_KEYS).not.toBe(env.TOKEN_KEYS);
  expect(parseEnv(two).DATABASE_URL).not.toBe(env.DATABASE_URL);
  const real = { ...env, EVE_CLIENT_ID: 'id', EVE_CLIENT_SECRET: 'x'.repeat(20), ESI_CONTACT: 'me@fitsune.invalid' };
  expect(() => readConfig(real)).not.toThrow();
});

test('existing lines stay as they are and only missing names are appended', () => {
  const given = '\uFEFF# mine\r\nEVE_CLIENT_ID=\r\nDATABASE_URL=postgres://me:pw@db.example/x\r\nESI_CONTACT=me@fitsune.invalid';
  const result = completeEnv(given, []);
  expect(result.startsWith(`${given}\n`)).toBe(true);
  const added = result.slice(given.length).trim().split('\n').map((line) => line.split('=')[0]);
  expect(added).toEqual(['ORIGIN', 'EVE_CLIENT_SECRET', 'TOKEN_KEYS']);
  // A second run changes nothing.
  expect(completeEnv(result, [])).toBe(result);
});

test('an empty TOKEN_KEYS or DATABASE_URL, as copied from .env.example, is filled in its line', () => {
  const given = readFileSync('.env.example', 'utf8');
  const result = completeEnv(given, []);
  const env = parseEnv(result);
  expect(env.TOKEN_KEYS).toMatch(/^k1:/);
  expect(localDatabase(env.DATABASE_URL!)).not.toBeNull();
  expect(result.match(/^TOKEN_KEYS=/gm)).toHaveLength(1);
  expect(result.match(/^DATABASE_URL=/gm)).toHaveLength(1);
});

test('the real and the fake EVE have a database folder each', () => {
  expect(DATABASE_FOLDERS).toEqual({ real: 'postgres', fake: 'postgres-attrappe' });
});

test('a database folder without its password stops the start and names every folder it belongs to', () => {
  for (const given of ['', 'DATABASE_URL=\n']) {
    expect(() => completeEnv(given, ['postgres'])).toThrow(/data\/postgres .*DATABASE_URL.*umbenennen/s);
    expect(() => completeEnv(given, ['postgres'])).not.toThrow(/attrappe/);
    // Also the folder that this start would not use: both share the password.
    expect(() => completeEnv(given, ['postgres-attrappe'])).toThrow(/data\/postgres-attrappe .*umbenennen/s);
    expect(() => completeEnv(given, ['postgres', 'postgres-attrappe'])).toThrow(/data\/postgres und data\/postgres-attrappe /);
  }
  expect(() => completeEnv('DATABASE_URL=postgres://me:pw@db.example/x\n', ['postgres'])).not.toThrow();
});

test('only the database that dev.ts set up counts as local', () => {
  expect(localDatabase('postgres://fitsune_local:abc@127.0.0.1:54320/postgres')).toEqual({ password: 'abc', port: 54320 });
  for (const own of ['postgres://postgres:abc@127.0.0.1:5432/fitsune', 'postgres://fitsune_local:abc@db.example:5432/x']) {
    expect(localDatabase(own)).toBeNull();
  }
});

test('the fake EVE only without any real credential, and missing ones are named', () => {
  expect(eveMode({})).toBe('fake');
  expect(eveMode({ EVE_CLIENT_ID: '', EVE_CLIENT_SECRET: '  ', ESI_CONTACT: 'me@fitsune.invalid' })).toBe('fake');
  expect(eveMode({ EVE_CLIENT_ID: 'id', EVE_CLIENT_SECRET: 's', ESI_CONTACT: 'me' })).toBe('real');
  expect(() => eveMode({ EVE_CLIENT_ID: 'real-id-123' })).toThrow(/EVE_CLIENT_SECRET, ESI_CONTACT/);
  expect(() => eveMode({ EVE_CLIENT_SECRET: 'real-secret-456' })).toThrow(/EVE_CLIENT_ID/);
  expect(() => eveMode({ EVE_CLIENT_SECRET: 'real-secret-456' })).not.toThrow(/real-secret-456/);
});

test('the fake EVE never runs with a database of the player, where its characters could meet real ones', () => {
  const own = 'postgres://me:pw@db.example/x';
  expect(() => eveMode({ DATABASE_URL: own })).toThrow(/Attrappe.*DATABASE_URL/s);
  expect(eveMode({ DATABASE_URL: 'postgres://fitsune_local:a@127.0.0.1:54320/postgres' })).toBe('fake');
  expect(eveMode({ DATABASE_URL: own, EVE_CLIENT_ID: 'id', EVE_CLIENT_SECRET: 's', ESI_CONTACT: 'me' })).toBe('real');
});

test('the values of the fake EVE go to this process only, and real credentials go to CCP only', () => {
  const given = { EVE_CLIENT_ID: '', EVE_SSO_URL: 'http://127.0.0.1:1', EVE_ESI_URL: 'http://127.0.0.1:1', OTHER: 'kept' };
  const fake = appEnv(given, 'http://127.0.0.1:2', null);
  expect(fake).toMatchObject({ EVE_SSO_URL: 'http://127.0.0.1:2', EVE_ESI_URL: 'http://127.0.0.1:2', EVE_CLIENT_ID: 'fake-client', OTHER: 'kept' });
  expect(fake.EVE_CLIENT_SECRET!.length).toBeGreaterThanOrEqual(20);
  expect(appEnv({ ...given, EVE_CLIENT_ID: 'real' }, null, null)).toEqual({ EVE_CLIENT_ID: 'real', OTHER: 'kept', ORIGIN: 'http://localhost:5173' });
  // The real contact stays away from the fake, and the address of a fake away from the real one.
  const youtube = { YOUTUBE_API_KEY: 'real-key', YOUTUBE_URL: 'http://127.0.0.1:1', YOUTUBE_CHANNELS: 'mine' };
  expect(appEnv(youtube, 'http://127.0.0.1:2', null)).toMatchObject({ YOUTUBE_API_KEY: 'fake-key', YOUTUBE_URL: 'http://127.0.0.1:2', YOUTUBE_CHANNELS: '' });
  expect(appEnv(youtube, null, null)).toEqual({ YOUTUBE_API_KEY: 'real-key', YOUTUBE_CHANNELS: 'mine', ORIGIN: 'http://localhost:5173' });
  const zkill = { ZKILL_CONTACT: 'me@fitsune.invalid', ZKILL_URL: 'http://127.0.0.1:1' };
  expect(appEnv(zkill, 'http://127.0.0.1:2', null)).toMatchObject({ ZKILL_CONTACT: 'dev@fitsune.invalid', ZKILL_URL: 'http://127.0.0.1:2' });
  expect(appEnv(zkill, null, null)).toEqual({ ZKILL_CONTACT: 'me@fitsune.invalid', ORIGIN: 'http://localhost:5173' });
  expect(given.EVE_SSO_URL).toBe('http://127.0.0.1:1');
});

test('the fake AI gets a key of its own, and a real key goes to Anthropic only', () => {
  const given = { ANTHROPIC_API_KEY: '', AI_MONTHLY_USD: '', AI_URL: 'http://127.0.0.1:1' };
  const fake = appEnv(given, null, 'http://127.0.0.1:3');
  expect(fake).toMatchObject({ ANTHROPIC_API_KEY: 'fake-key', AI_URL: 'http://127.0.0.1:3', AI_MONTHLY_USD: '20', OWNER_CHARACTER_ID: '90000001' });
  expect(appEnv({ ...given, OWNER_CHARACTER_ID: '7' }, null, 'http://127.0.0.1:3')).toMatchObject({ OWNER_CHARACTER_ID: '7' });
  // Without a fake its address stays out, so that a real key is never sent there. The limit stays what the owner has set.
  expect(appEnv({ ANTHROPIC_API_KEY: 'real', AI_URL: 'http://127.0.0.1:1', AI_MONTHLY_USD: '5' }, 'http://127.0.0.1:2', null)).toMatchObject({ ANTHROPIC_API_KEY: 'real', AI_MONTHLY_USD: '5' });
  expect(appEnv({ AI_API_KEY: 'real', AI_URL: 'http://127.0.0.1:1' }, null, null)).toEqual({ AI_API_KEY: 'real', ORIGIN: 'http://localhost:5173' });
  expect(appEnv({ ANTHROPIC_API_KEY: 'real', AI_URL: 'http://127.0.0.1:1' }, null, null)).toEqual({ ANTHROPIC_API_KEY: 'real', ORIGIN: 'http://localhost:5173' });
});

test('a .env that is not UTF-8 is refused and stays as it is', () => {
  expect(readEnvText(Buffer.from('\uFEFFESI_CONTACT=ä\n'))).toBe('\uFEFFESI_CONTACT=ä\n');
  for (const bytes of [Buffer.from('\uFEFFA=1\n', 'utf16le'), Buffer.from('A=1\n', 'utf16le'), Buffer.from('# Schlüssel\n', 'latin1')]) {
    expect(() => readEnvText(bytes)).toThrow(/\.env.*UTF-8/s);
  }
});

test('.env is replaced as a whole, and no copy stays when that fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fitsune-env-'));
  try {
    const file = join(dir, '.env');
    writeFileSync(`${file}.tmp`, 'left over');
    await writeEnv(file, 'A=1\n');
    expect(readFileSync(file, 'utf8')).toBe('A=1\n');
    expect(readdirSync(dir)).toEqual(['.env']);
    const blocked = join(dir, 'blocked');
    mkdirSync(join(blocked, 'in-the-way'), { recursive: true });
    await expect(writeEnv(blocked, 'SECRET=1\n')).rejects.toThrow();
    expect(readdirSync(dir).sort()).toEqual(['.env', 'blocked']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([
  ['a path', '303 GET /auth/callback?code=SECRET&state=SECRET2', '303 GET /auth/callback'],
  ['a full address', 'no page at http://localhost:5173/auth/callback?code=SECRET&state=SECRET2', 'no page at http://localhost:5173/auth/callback'],
  ['a path in a message', 'Not found: /auth/callback?code=SECRET', 'Not found: /auth/callback'],
  ['special characters', `404 GET /x?a='SECRET'&b=(SECRET)\`;|^{}[]%22?/SECRET`, '404 GET /x'],
  ['a form action', '403 POST /fits?/SECRET', '403 POST /fits'],
  ['a styled log line', '200 GET /fits\x1b[2m/__data.json?SECRET=1\x1b[22m', '200 GET /fits\x1b[2m/__data.json\x1b[22m'],
  ['a styled address', '\x1b[31m/auth/callback?code=SECRET\x1b[39m', '\x1b[31m/auth/callback\x1b[39m'],
  ['a file that is asked for', '404 GET /x.ts?v=SECRET', '404 GET /x.ts'],
])('no query of a request gets into the output: %s', (_, line, shown) => {
  expect(withoutQuery(line)).toBe(shown);
});

test('code and module names in messages of vite stay whole', () => {
  for (const text of [
    '12 |  const x = a?.b ?? c;\n13 |  return ok ?(a/b)?.c :d',
    "import('./x')?.then(load) // why?",
    'Pre-transform error: /src/routes/+page.svelte?svelte&type=style&lang.css',
    'at /node_modules/.vite/deps/zod.js?v=1a2b3c',
    'Failed to resolve ./icon.svg?raw from src/app.ts',
  ]) {
    expect(withoutQuery(text)).toBe(text);
  }
});

test('a port somebody listens on is in use', async () => {
  for (const host of ['127.0.0.1', '0.0.0.0']) {
    const server = createServer().listen(0, host);
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    expect(await portInUse(port), host).toBe(true);
    server.close();
    await once(server, 'close');
    expect(await portInUse(port), host).toBe(false);
  }
});

test('game data comes from the installed package when there is none, and never over existing data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fitsune-dev-data-'));
  try {
    const version = await installSde(dir);
    expect(version).toBe(JSON.parse(readFileSync('node_modules/@eveshipfit/sde/package.json', 'utf8')).version);
    expect(await readSdeState(dir)).toEqual({ current: version, previous: [], skip: null });
    expect(existsSync(join(dir, 'sde', version!, 'sde.dat'))).toBe(true);
    expect(existsSync(join(dir, 'sde', version!, 'names.dat'))).toBe(true);
    rmSync(join(dir, 'sde', version!), { recursive: true });
    expect(await installSde(dir)).toBeNull();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('each local database keeps its own data, takes over a left one and leaves nothing running', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fitsune-dev-pg-'));
  const databaseDir = join(dir, 'postgres');
  const otherDir = join(dir, 'postgres-attrappe');
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  const settings = { port, password: 'first' };
  const url = `postgres://fitsune_local:first@127.0.0.1:${port}/postgres`;
  const query = async (text: 'create' | 'count') => {
    const sql = connect(url);
    try {
      return text === 'create' ? await sql`create table kept (x int)` : await sql`select count(*) from kept`;
    } finally {
      await sql.end();
    }
  };
  const handles: { stop(): Promise<void> }[] = [];
  try {
    handles.push(await startLocalDatabase(databaseDir, settings));
    await query('create');
    // As after a crash: the old server still runs while the next start comes.
    handles.push(await startLocalDatabase(databaseDir, settings));
    await query('count');
    // The other EVE after a crash: same port and password, but nothing of this database.
    handles.push(await startLocalDatabase(otherDir, settings));
    await expect(query('count')).rejects.toThrow(/kept/);
    expect(existsSync(join(databaseDir, 'postmaster.pid'))).toBe(false);
    handles.push(await startLocalDatabase(databaseDir, settings));
    await query('count');
    await handles.at(-1)!.stop();
    expect(await portInUse(port)).toBe(false);
    expect(existsSync(join(databaseDir, 'postmaster.pid'))).toBe(false);
    await expect(startLocalDatabase(databaseDir, { port, password: 'other' })).rejects.toThrow(/Passwort.*data\/postgres\./s);
    await expect(startLocalDatabase(otherDir, { port, password: 'other' })).rejects.toThrow(/Passwort.*data\/postgres-attrappe\./s);
    expect(await portInUse(port)).toBe(false);
  } finally {
    for (const handle of handles.reverse()) await handle.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
