import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, vi } from 'vitest';
import { portInUse } from '../../tools/dev.ts';
import { RIFTER } from '../helpers.ts';
import { testDatabase } from './database.ts';
import { gameData } from './game-data.ts';
import { freePort } from './harness.ts';

// Windows has no signals between processes: a line on stdin stands for one there. Nothing here ever reaches the network.
const SIGNAL = `
  process.stdin.once('data', () => process.emit('SIGTERM', 'SIGTERM'));
  process.stdin.unref();
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (!String(url).startsWith('http://localhost')) throw new Error('no network'); return real(url, init); };`;
const module = (path: string) => JSON.stringify(pathToFileURL(resolve(path)).href);

function run(script: string, options: { cwd?: string; env: Record<string, string | undefined> }) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', SIGNAL + script], options);
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk));
  const closed = once(child, 'close') as Promise<[number | null, string | null]>;
  return {
    child,
    closed,
    output: () => output,
    printed: (text: string) =>
      vi.waitFor(() => {
        if (child.exitCode !== null) throw new Error(`It has ended: ${output}`);
        expect(output).toContain(text);
      }, { timeout: 90_000, interval: 100 }),
    async stop(): Promise<number | null> {
      if (process.platform === 'win32') child.stdin.write('\n');
      else child.kill('SIGTERM');
      return (await closed)[0];
    },
  };
}

/** Nothing of the settings of whoever runs the tests. */
const clean = () => {
  const { DATABASE_URL: _, ORIGIN: __, DATA_DIR: ___, BACKUP_DIR: ____, NODE_ENV: _____, AI_API_KEY: ______, ANTHROPIC_API_KEY: _______, ...env } = process.env;
  return env;
};

const kill = async (child: ChildProcess, closed: Promise<unknown>) => {
  if (child.exitCode === null && child.signalCode === null) child.kill();
  await closed;
};

test('the web server ends by itself within seconds after SIGTERM, with connections and the reader of fits in use', { timeout: 60_000 }, async () => {
  const [database, data, port] = [await testDatabase(), await gameData(), await freePort()];
  const url = `http://localhost:${port}`;
  const app = run(`await import(${module('build/index.js')});`, {
    env: {
      ...clean(), NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), ORIGIN: 'https://fits.example.org', DATABASE_URL: database.url, DATA_DIR: data.dir,
      EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid', TOKEN_KEYS: `k1:${Buffer.alloc(32, 1).toString('base64')}`,
    },
  });
  try {
    await app.printed('Listening on');
    const health = await fetch(`${url}/health`);
    expect(health.status).toBe(200);
    // Nobody has started one here.
    expect(await health.json()).toEqual({ status: 'ok', worker: 'missing' });
    expect(app.output()).toContain('OPERATOR_NAME and OPERATOR_CONTACT are missing');
    expect((await fetch(`${url}/werkbank`)).status).toBe(200);
    const since = Date.now();
    expect(await app.stop()).toBe(0);
    expect(Date.now() - since).toBeLessThan(8_000);
  } finally {
    await kill(app.child, app.closed);
    await database.drop();
  }
});

test('no page that stops waiting for EVE keeps the web server from ending', async () => {
  // Without ref: false the timer that lost the race holds the process for up to 10 seconds more.
  const files = (await readdir('src', { recursive: true })).filter((name) => name.endsWith('.ts'));
  const holding = [];
  for (const name of files) for (const line of (await readFile(join('src', name), 'utf8')).split('\n')) if (/Promise\.race\(.*sleep\(/.test(line) && !line.includes('ref: false')) holding.push(`${name}: ${line.trim()}`);
  expect(holding).toEqual([]);
});

test('npm start brings up web, worker, database and backup, keeps a second one out, and ends all of it', { timeout: 240_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'Fitsune Start ü-'));
  const [port, databasePort] = [await freePort(), await freePort()];
  const origin = `http://localhost:${port}`;
  // A folder of its own: its .env, its data, and links to the code. Without vite.config.ts it counts as built.
  for (const name of ['src', 'build', 'node_modules']) await symlink(resolve(name), join(dir, name), 'junction');
  const script = `const { start } = await import(${module('tools/start.ts')}); await start(${port});`;
  const begin = () => run(script, { cwd: dir, env: clean() });
  let app = begin();
  try {
    // Without an application at EVE it says so, keeps what it has made and starts nothing.
    expect((await app.closed)[0]).toBe(1);
    expect(app.output()).toMatch(/EVE_CLIENT_ID, EVE_CLIENT_SECRET und ESI_CONTACT.*docs\/betrieb\/a-eigener-rechner\.md/);
    expect(existsSync(join(dir, 'data'))).toBe(false);

    const secrets = (await readFile(join(dir, '.env'), 'utf8')).split('\n').filter((line) => /^(TOKEN_KEYS|DATABASE_URL)=/.test(line)).join('\n').replace(':54320/', `:${databasePort}/`);
    await writeFile(join(dir, '.env'), `${secrets}\nORIGIN=${origin}\nEVE_CLIENT_ID=test-client\nEVE_CLIENT_SECRET=test-client-secret-0001\nESI_CONTACT=test@fitsune.invalid\n`);
    app = begin();
    await app.printed('Fitsune läuft auf');
    expect(await (await fetch(`${origin}/health`)).json()).toMatchObject({ status: 'ok' });
    await vi.waitFor(async () => expect(await (await fetch(`${origin}/health`)).json()).toEqual({ status: 'ok', worker: 'ok' }), { timeout: 20_000, interval: 250 });
    expect(await (await fetch(`${origin}/`, { headers: { 'accept-language': 'de' } })).text()).toContain('Mit EVE anmelden');
    const refused = await fetch(`${origin}/fits?/create`, { method: 'POST', headers: { origin, accept: 'text/html' }, body: new URLSearchParams({ text: RIFTER }), redirect: 'manual' });
    expect(refused.status).toBe(303);

    const second = begin();
    expect((await second.closed)[0]).toBe(1);
    expect(second.output()).toContain(`Der Port ${port} ist belegt`);
    expect((await fetch(`${origin}/health`)).status).toBe(200);

    expect(await app.stop()).toBe(0);
    expect(await portInUse(databasePort)).toBe(false);
    expect(app.output()).not.toMatch(/NOTICE|Error:|test-client-secret/);
    expect(await readdir(join(dir, 'data'))).toEqual(expect.arrayContaining(['postgres', 'sde']));
    expect(existsSync(join(dir, 'data', 'postgres', 'postmaster.pid'))).toBe(false);

    // Everything is there the second time.
    app = begin();
    await app.printed('Fitsune läuft auf');
    expect(app.output()).not.toContain('Lege eine neue');
    expect(await app.stop()).toBe(0);
  } finally {
    await kill(app.child, app.closed);
    await rm(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});
