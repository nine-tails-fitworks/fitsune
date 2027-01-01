// Unpacks the package in dist/ and starts it as a player would, without the Node of this computer: node tools/try-package.ts
// After "npm run package". It needs port 5173, so stop Fitsune before. It logs in nobody, the EVE application is invented.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, openSync, readdirSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ORIGIN = 'http://localhost:5173';
const isWindows = process.platform === 'win32';
const windows = process.env.SystemRoot ?? 'C:\\Windows';
const archive = readdirSync('dist').find((name) => /^fitsune-.*\.(zip|tar\.gz)$/.test(name));
if (!archive) throw new Error('There is no package in dist. Run "npm run package" first.');

// The real path: the short name of Windows (RUNNER~1) is not what a process says about itself.
const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'fitsune-paket-')));
execFileSync(isWindows ? join(windows, 'System32', 'tar.exe') : 'tar', ['-xf', resolve('dist', archive), '-C', home], { stdio: 'inherit' });
const folder = join(home, archive.replace(/\.(zip|tar\.gz)$/, ''));

// Nothing of this computer that could hide a part that is missing.
const { PATH: _, Path: __, CI: ___, ...rest } = process.env;
const env = { ...rest, PATH: isWindows ? `${windows}\\System32;${windows}` : '/usr/bin:/bin' };
const output = join(home, 'said.txt');
const over = join(home, 'over.txt');
const said = () => (existsSync(output) ? readFileSync(output, 'utf8') : '');
/** What the starter ended with, or null while it runs. */
const ended = () => (existsSync(over) && /\d/.test(readFileSync(over, 'utf8')) ? Number(readFileSync(over, 'utf8')) : null);

/** Starts the starter. Its output goes into a file, because Windows gives a program with fewer rights a window of its own. */
function begin(): ChildProcess | undefined {
  rmSync(over, { force: true });
  if (!isWindows) {
    const child = spawn('./fitsune.sh', { cwd: folder, env, stdio: ['ignore', openSync(output, 'w'), openSync(output, 'a')] });
    child.once('exit', (code) => writeFileSync(over, String(code ?? 1)));
    return child;
  }
  // PostgreSQL does not run with the rights of an administrator, which everything at GitHub has. So they are taken away.
  const script = join(home, 'start.cmd');
  writeFileSync(script, ['@echo off', `set "PATH=${env.PATH}"`, `cd /d "${folder}"`, `call "Fitsune starten.cmd" > "${output}" 2>&1 < nul`, `(echo %errorlevel%)> "${over}"`, ''].join('\r\n'));
  execFileSync(join(windows, 'System32', 'runas.exe'), ['/trustlevel:0x20000', `cmd.exe /d /c ${script}`], { env, stdio: 'inherit' });
  return undefined;
}
async function until(done: () => boolean | Promise<boolean>, seconds: number): Promise<void> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end && !(await done()); ) await sleep(1000);
}
function check(good: boolean, what: string): void {
  if (!good) throw new Error(`Not so: ${what}`);
  console.log(`ok  ${what}`);
}

let running: ChildProcess | undefined;
try {
  begin();
  await until(() => ended() !== null, 60);
  check(said().includes('EVE_CLIENT_ID') && existsSync(join(folder, '.env')), 'the first start makes .env and names what is missing');

  const settings: Record<string, string> = { EVE_CLIENT_ID: '0'.repeat(32), EVE_CLIENT_SECRET: '0'.repeat(40), ESI_CONTACT: 'https://github.com/nine-tails-fitworks/fitsune' };
  const lines = readFileSync(join(folder, '.env'), 'utf8').split(/\r?\n/).filter((line) => !(line.split('=', 1)[0]! in settings));
  writeFileSync(join(folder, '.env'), [...lines, ...Object.entries(settings).map(([name, value]) => `${name}=${value}`), ''].join('\n'));

  running = begin();
  let health = '';
  await until(async () => {
    health = await fetch(`${ORIGIN}/health`).then((answer) => answer.text(), () => '');
    return health.includes('"worker":"ok"') || ended() !== null;
  }, 240);
  check(health === '{"status":"ok","worker":"ok"}', 'the second start brings up the app, the database and the worker');
  for (const path of ['/', '/werkbank', '/bibliothek', '/flotte', '/ueber', '/datenschutz']) check((await fetch(ORIGIN + path)).status === 200, `${path} answers`);
  const login = await fetch(`${ORIGIN}/auth/login`, { method: 'POST', headers: { origin: ORIGIN }, redirect: 'manual' });
  check(login.headers.get('location')?.startsWith('https://login.eveonline.com/') === true, 'the login leads to EVE');

  if (running) {
    running.kill('SIGTERM');
    await until(() => ended() !== null, 30);
    check(ended() === 0, 'it ends by itself');
  }
} finally {
  console.log(said());
  // Nobody can press Ctrl+C in that window, so this is the hard way. It ends only what runs from this folder.
  if (isWindows) {
    execFileSync(join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-Command', 'Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($env:PAKET) } | Stop-Process -Force'], { env: { ...env, PAKET: folder } });
  } else if (ended() === null) running?.kill('SIGKILL');
  await sleep(2000);
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
process.exit(0);
