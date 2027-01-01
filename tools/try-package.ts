// Unpacks the package in dist/ and starts it as a player would, without the Node of this computer: node tools/try-package.ts
// After "npm run package". It needs port 5173, so stop Fitsune before. It logs in nobody, the EVE application is invented.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ORIGIN = 'http://localhost:5173';
const isWindows = process.platform === 'win32';
const windows = process.env.SystemRoot ?? 'C:\\Windows';
const archive = readdirSync('dist').find((name) => /^fitsune-.*\.(zip|tar\.gz)$/.test(name));
if (!archive) throw new Error('There is no package in dist. Run "npm run package" first.');

const home = mkdtempSync(join(tmpdir(), 'fitsune-paket-'));
execFileSync(isWindows ? join(windows, 'System32', 'tar.exe') : 'tar', ['-xf', resolve('dist', archive), '-C', home], { stdio: 'inherit' });
const folder = join(home, archive.replace(/\.(zip|tar\.gz)$/, ''));

let said = '';
let running: ChildProcess | undefined;
function begin(): ChildProcess {
  said = '';
  // Nothing of this computer that could hide a part that is missing.
  const { PATH: _, Path: __, ...rest } = process.env;
  const env = { ...rest, PATH: isWindows ? `${windows}\\System32;${windows}` : '/usr/bin:/bin', CI: '' };
  const child = isWindows
    ? spawn(join(windows, 'System32', 'cmd.exe'), ['/d', '/c', 'Fitsune starten.cmd'], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn('./fitsune.sh', { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [child.stdout!, child.stderr!]) stream.on('data', (part: Buffer) => { said += part; process.stdout.write(part); });
  return child;
}
const ended = (child: ChildProcess) => new Promise<number | null>((done) => (child.exitCode === null ? child.once('exit', done) : done(child.exitCode)));
function check(good: boolean, what: string): void {
  if (!good) throw new Error(`Not so: ${what}`);
  console.log(`ok  ${what}`);
}

try {
  running = begin();
  await ended(running);
  check(said.includes('EVE_CLIENT_ID') && existsSync(join(folder, '.env')), 'the first start makes .env and names what is missing');

  const settings: Record<string, string> = { EVE_CLIENT_ID: '0'.repeat(32), EVE_CLIENT_SECRET: '0'.repeat(40), ESI_CONTACT: 'https://github.com/nine-tails-fitworks/fitsune' };
  const lines = readFileSync(join(folder, '.env'), 'utf8').split(/\r?\n/).filter((line) => !(line.split('=', 1)[0]! in settings));
  writeFileSync(join(folder, '.env'), [...lines, ...Object.entries(settings).map(([name, value]) => `${name}=${value}`), ''].join('\n'));

  running = begin();
  const until = Date.now() + 240_000;
  let health = '';
  while (!health.includes('"worker":"ok"') && Date.now() < until && running.exitCode === null) {
    await sleep(1000);
    health = await fetch(`${ORIGIN}/health`).then((answer) => answer.text(), () => '');
  }
  check(health === '{"status":"ok","worker":"ok"}', 'the second start brings up the app, the database and the worker');
  for (const path of ['/', '/werkbank', '/bibliothek', '/flotte', '/ueber', '/datenschutz']) check((await fetch(ORIGIN + path)).status === 200, `${path} answers`);
  const login = await fetch(`${ORIGIN}/auth/login`, { method: 'POST', headers: { origin: ORIGIN }, redirect: 'manual' });
  check(login.headers.get('location')?.startsWith('https://login.eveonline.com/') === true, 'the login leads to EVE');

  if (isWindows) {
    // Nobody can press Ctrl+C here, so this is the hard way.
    execFileSync(join(windows, 'System32', 'taskkill.exe'), ['/pid', String(running.pid), '/t', '/f'], { stdio: 'ignore' });
  } else {
    running.kill('SIGTERM');
    check((await ended(running)) === 0, 'it ends by itself');
  }
} finally {
  if (running?.exitCode === null && !isWindows) running.kill('SIGKILL');
  await sleep(2000);
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
process.exit(0);
