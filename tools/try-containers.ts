// Builds the image and tries the containers of compose.yaml and compose.server.yaml as in docs/betrieb, with the fake EVE:
//   node tools/try-containers.ts docker        node tools/try-containers.ts podman
// Works in a folder and with volumes of its own ("fitsune-probe"), and removes them at the end. It needs the ports 80, 443 and
// 5173, so stop Fitsune before. Podman without root needs: sudo sysctl net.ipv4.ip_unprivileged_port_start=80
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { newKeys, unseal } from '../src/lib/server/seal.ts';
import { fillEnv, parseEnvText } from './env.ts';

const IMAGE = 'localhost/fitsune:probe';
const ORIGIN = 'https://localhost';
const EVE = 'http://127.0.0.1:5990';
const MARA = '90000001';
const SERVER = ['compose.yaml', 'compose.server.yaml', 'probe.yaml'];
const LOCAL = ['compose.yaml', 'compose.override.yaml', 'probe.yaml'];

// The settings allow a fake EVE only at localhost, so it runs in the network of the web server.
const FAKE_EVE = (tools: string) => `services:
  eve:
    image: ${IMAGE}
    command: [node, -e, "import('/app/tools/fake-eve/server.ts').then((fake) => fake.startFakeEve({ port: 5990 }))"]
    network_mode: service:web
    volumes: [${JSON.stringify(`${tools}:/app/tools:ro`)}]
    healthcheck: { disable: true }
    stop_signal: SIGKILL
`;

/** Runs inside a container of the image: presses the button of a character, prints where EVE sends the browser. */
const PRESS = `fetch(process.argv[1], { method: 'POST', body: new URLSearchParams({ character: process.argv[2] }), redirect: 'manual' }).then((answer) => console.log(answer.headers.get('location')))`;
/** Ends as soon as the fake EVE answers, whatever it says. It starts last, and /health does not know it. */
const EVE_ANSWERS = `(async () => { for (let i = 0; i < 60; i++) { try { return void (await fetch('http://127.0.0.1:5990/')); } catch { await new Promise((done) => setTimeout(done, 1000)); } } process.exit(1); })()`;
/** Starts a login from inside the network of the proxy, as another visitor than this computer. */
const OTHER_VISITOR = `const { request } = require('node:https'); request({ host: 'caddy', family: 4, servername: 'localhost', rejectUnauthorized: false, method: 'POST', path: '/auth/login', headers: { host: 'localhost', origin: '${ORIGIN}' } }, (answer) => { console.log(answer.statusCode); process.exit(); }).end()`;

/** Starts logins past the proxy, one for each address as the proxy would name it. Prints the last status. */
const PAST_THE_PROXY = `(async () => { let last; for (const address of process.argv.slice(1)) last = (await fetch('http://127.0.0.1:3000/auth/login', { method: 'POST', redirect: 'manual', headers: { origin: '${ORIGIN}', 'x-real-ip': address } })).status; console.log(last); })()`;

/** Tries to drop a table with the login of this container. Prints who it is and the code of the refusal. */
const DROPS = `import('postgres').then(async ({ default: postgres }) => { const sql = postgres(process.env.DATABASE_URL); const [row] = await sql\`select current_user as who\`; console.log(row.who, await sql\`drop table fit cascade\`.then(() => 'dropped', (error) => error.code)); await sql.end(); })`;

const engine = process.argv[2] ?? '';
if (!['docker', 'podman'].includes(engine)) {
  console.error('node tools/try-containers.ts docker | podman');
  process.exit(1);
}
const root = resolve(import.meta.dirname, '..');
const folder = mkdtempSync(join(tmpdir(), 'fitsune-probe-'));

function run(args: string[], options: { cwd?: string; input?: Buffer; show?: boolean } = {}): Buffer {
  const { cwd = folder, input, show = false } = options;
  const { status, stdout, stderr, error } = spawnSync(engine, args, { cwd, input, stdio: show ? 'inherit' : 'pipe', maxBuffer: 256 * 1024 * 1024 });
  if (error) throw error;
  if (status !== 0) throw new Error(`${engine} ${args.join(' ')} ended with ${status}\n${stdout ?? ''}${stderr ?? ''}`);
  return stdout;
}
const compose = (files: string[], args: string[], input?: Buffer) => run(['compose', '-p', 'fitsune-probe', ...files.flatMap((file) => ['-f', file]), ...args], input ? { input } : {});
const inside = (service: string, command: string[], input?: Buffer) => compose(SERVER, ['exec', '-T', service, ...command], input);
const psql = (query: string) =>
  inside('db', ['sh', '-c', 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -h 127.0.0.1 -U fitsune -d fitsune -v ON_ERROR_STOP=1 -qtAc "$0"', query]).toString().trim();

function check(isTrue: boolean, what: string): void {
  if (!isTrue) throw new Error(`Not so: ${what}`);
  console.log(`  ok  ${what}`);
}

/** Who listens where the proxy has to, on Linux. */
const holders = () => (spawnSync('sudo', ['-n', 'ss', '-Hanpt', 'sport = :80 or sport = :443']).stdout ?? '').toString().trim();

/** Runs this once, and it has to fail with these words. */
function refuses(service: string, command: string[], words: string, what: string): void {
  let said = '';
  try {
    compose(SERVER, ['run', '--rm', '--no-deps', '-T', service, ...command]);
  } catch (error) {
    said = String(error);
  }
  check(said.includes(words), what);
}

type Answer = { status: number; location: string; cookies: string[]; body: string };
let authority = '';
/** Asks the proxy. Its certificate has to be the one of its own authority. */
const ask = (path: string, method = 'GET', headers: Record<string, string> = {}) =>
  new Promise<Answer>((done, fail) => {
    const sent = request({ host: '127.0.0.1', servername: 'localhost', ca: authority, method, path, headers: { host: 'localhost', origin: ORIGIN, accept: 'text/html', ...headers }, timeout: 10_000 }, (answer) => {
      let body = '';
      answer.on('data', (part) => (body += part)).on('error', fail);
      answer.on('end', () => done({ status: answer.statusCode!, location: answer.headers.location ?? '', cookies: (answer.headers['set-cookie'] ?? []).map((one) => one.split(';')[0]!), body }));
    });
    sent.on('error', fail).on('timeout', () => sent.destroy(new Error('no answer in 10 seconds'))).end();
  });
/** Without a proxy, at the port that only this computer reaches. */
const askWeb = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:5173${path}`, { redirect: 'manual', ...init });

/** The worker says once in a while that it lives, so that takes a moment longer. */
async function healthy(read: () => Promise<string>): Promise<void> {
  let last = '';
  for (const deadline = Date.now() + 180_000; Date.now() < deadline; await sleep(1000)) {
    try {
      last = await read();
      if (last === '{"status":"ok","worker":"ok"}') return check(true, `/health: ${last}`);
    } catch (error) {
      last = String(error);
    }
  }
  throw new Error(`/health did not get well: ${last}`);
}
async function healthyProxy(): Promise<void> {
  await healthy(async () => {
    authority = inside('caddy', ['cat', '/data/caddy/pki/authorities/local/root.crt']).toString();
    return (await ask('/health')).body;
  });
}

async function main(): Promise<void> {
  console.log(`Image (${engine})`);
  run(['build', '-f', 'Containerfile', '-t', IMAGE, '.'], { cwd: root, show: true });

  console.log('Settings');
  const keys = newKeys();
  const made = run(['run', '--rm', IMAGE, 'node', 'tools/server.ts', 'setup', ORIGIN, '--zeigen']).toString();
  const own = { EVE_CLIENT_ID: 'probe-client', EVE_CLIENT_SECRET: randomBytes(16).toString('hex'), ESI_CONTACT: 'probe@fitsune.invalid', BACKUP_PUBLIC_KEY: keys.publicKey, EVE_SSO_URL: EVE, EVE_ESI_URL: EVE, FITSUNE_IMAGE: IMAGE };
  const env = fillEnv(made, own, Object.keys(own));
  writeFileSync(join(folder, '.env'), env, { mode: 0o600 });
  for (const file of ['compose.yaml', 'compose.server.yaml', 'compose.override.yaml']) cpSync(join(root, file), join(folder, file));
  // The computers of GitHub have a proxy of their own at 127.0.0.2:443, so this one takes 127.0.0.1 only.
  const ports = '["80:80", "443:443", "443:443/udp"]';
  const server = readFileSync(join(folder, 'compose.server.yaml'), 'utf8');
  if (!server.includes(ports)) throw new Error(`compose.server.yaml has no ${ports}`);
  writeFileSync(join(folder, 'compose.server.yaml'), server.replace(ports, ports.replace(/"(?=\d)/g, '"127.0.0.1:')));
  mkdirSync(join(folder, 'deploy'));
  cpSync(join(root, 'deploy', 'Caddyfile'), join(folder, 'deploy', 'Caddyfile'));
  writeFileSync(join(folder, 'probe.yaml'), FAKE_EVE(join(root, 'tools')));
  for (const files of [LOCAL, SERVER]) {
    compose(files, ['config', '--quiet']);
    check(true, `${files.join(' + ')} can be read`);
  }
  compose(SERVER, ['run', '--rm', '--no-deps', '-T', 'caddy', 'caddy', 'validate', '--config', '/etc/caddy/Caddyfile']);
  check(true, 'the Caddyfile is valid');

  console.log('On a server');
  // Nothing of this trial has a port yet.
  console.log(`  ports before the start: ${holders() || 'free'}`);
  compose(SERVER, ['up', '-d']);
  await healthyProxy();
  inside('eve', ['node', '-e', EVE_ANSWERS]);

  const start = await ask('/auth/login', 'POST');
  check(start.status === 303 && start.location.startsWith(`${EVE}/`), 'a login goes to EVE');
  const back = new URL(inside('eve', ['node', '-e', PRESS, start.location, MARA]).toString().trim());
  const login = await ask(back.pathname + back.search, 'GET', { cookie: start.cookies.join('; ') });
  const session = login.cookies.find((one) => one.startsWith('__Host-session='))?.split('=')[1] ?? '';
  check(login.status === 303 && session !== '', 'and comes back with a session');

  // 20 logins may start in 10 minutes from one address.
  const forged: number[] = [];
  for (let i = 1; i <= 22; i++) {
    const address = `203.0.113.${i}`;
    forged.push((await ask('/auth/login', 'POST', { 'x-real-ip': address, 'x-forwarded-for': address, forwarded: `for=${address}` })).status);
  }
  check(forged[0] === 303 && forged.at(-1) === 429, 'a visitor cannot take another address through the proxy');
  check(inside('eve', ['node', '-e', OTHER_VISITOR]).toString().trim() === '303', 'and another visitor is not locked out with this one');
  // Without this the two above would also pass if nobody read the header at all.
  const pastTheProxy = (...addresses: string[]) => inside('eve', ['node', '-e', PAST_THE_PROXY, ...addresses]).toString().trim();
  check(pastTheProxy(...Array(21).fill('198.51.100.1')) === '429' && pastTheProxy('198.51.100.2') === '303', 'the web server goes by the address the proxy names');
  // One line for each container. An arrow stands for a port of the host.
  const open = run(['ps', '--filter', 'label=com.docker.compose.project=fitsune-probe', '--format', '{{.Names}} {{.Ports}}']).toString().split('\n').filter((line) => line.includes('->'));
  check(open.length === 1 && open[0]!.includes('caddy'), 'only the proxy has ports of the host');
  check(await askWeb('/health').then(() => false, () => true), 'and nobody reaches the web server past it');

  const logs = compose(SERVER, ['logs', '--no-color']).toString();
  check(logs.includes('"uri":"/auth/callback"'), 'the proxy logs the way back from EVE');
  const { EVE_CLIENT_SECRET, POSTGRES_PASSWORD, POSTGRES_APP_PASSWORD, TOKEN_KEYS } = parseEnvText(env);
  const secrets = [back.searchParams.get('code'), back.searchParams.get('state'), session, ...start.cookies.map((one) => one.split('=')[1]), EVE_CLIENT_SECRET, POSTGRES_PASSWORD, POSTGRES_APP_PASSWORD, TOKEN_KEYS];
  // Never which one, only that it is there.
  check(secrets.every((secret) => Boolean(secret) && !logs.includes(secret!)), 'no log has the code, the session or a secret of .env');

  console.log('Rights in the database');
  for (const service of ['web', 'worker', 'backup']) {
    check(inside(service, ['node', '-e', DROPS]).toString().trim() === 'fitsune_app 42501', `${service} cannot drop a table`);
    check(!inside(service, ['node', '-p', 'JSON.stringify(process.env)']).toString().includes(POSTGRES_PASSWORD!), `and ${service} does not know the password of the owner`);
  }

  console.log('Backup');
  const mark = randomBytes(12).toString('hex');
  psql(`update account set settings = '{"probe":"${mark}"}'`);
  inside('backup', ['node', 'tools/server.ts', 'backup']);
  check(inside('web', ['ls', '-A', '/data/sicherung']).toString().trim() === '', 'the web server sees no backup');
  const sealed = inside('backup', ['ls', '/versiegelt']).toString().split('\n').filter((name) => name.endsWith('-hand.sicherung.versiegelt'));
  check(sealed.length === 1, 'there is one sealed copy');
  const name = sealed[0]!.replace('.versiegelt', '');
  const content = inside('backup', ['cat', `/versiegelt/${sealed[0]}`]);
  check(!content.includes(mark), 'nobody can read it');
  writeFileSync(join(folder, sealed[0]!), content);
  await unseal(join(folder, sealed[0]!), join(folder, name), keys.privateKey);
  const opened = readFileSync(join(folder, name));
  check(opened.includes(mark), 'the private key opens it');
  psql(`update account set settings = '{}'`);
  // From here on there is only what came out of the sealed copy.
  inside('backup', ['rm', `/data/sicherung/${name}`]);

  console.log('End');
  const before = Date.now();
  compose(SERVER, ['stop', 'web', 'worker', 'backup']);
  const seconds = (Date.now() - before) / 1000;
  const codes = ['web', 'worker', 'backup'].map((service) => run(['inspect', '--format', '{{.State.ExitCode}}', compose(SERVER, ['ps', '-aq', service]).toString().trim()]).toString().trim());
  // After 20 seconds they would be killed, and the code would be 137.
  check(codes.every((code) => code === '0'), `web, worker and backup end by themselves, after ${seconds.toFixed(1)} s, with ${codes.join(', ')}`);

  console.log('Restore');
  compose(SERVER, ['down']);
  compose(SERVER, ['up', '-d', '--wait', 'db']);
  compose(SERVER, ['run', '--rm', '--no-deps', '-T', 'backup', 'dd', `of=/data/sicherung/${name}`], opened);
  refuses('migrate', ['node', 'tools/server.ts', 'restore', name], '--ersetzen', 'a database with accounts is not replaced without being told to');
  compose(SERVER, ['run', '--rm', '--no-deps', '-T', 'migrate', 'node', 'tools/server.ts', 'restore', name, '--ersetzen']);
  compose(SERVER, ['up', '-d']);
  await healthyProxy();
  check(psql('select settings from account').includes(mark), 'what was lost is back');

  psql(`insert into migration (name, sha256) values ('9999_newer.sql', '')`);
  for (const [service, command] of [['migrate', ['node', 'tools/server.ts', 'migrate']], ['web', ['node', 'build']], ['worker', ['node', 'src/worker/main.ts']]] as const) {
    refuses(service, ['timeout', '60', ...command], 'von einem neueren Fitsune', `${service} refuses the database of a newer Fitsune`);
  }
  psql(`delete from migration where name = '9999_newer.sql'`);

  console.log('On a computer');
  compose(SERVER, ['down']);
  compose(LOCAL, ['up', '-d']);
  await healthy(async () => (await askWeb('/health')).text());
  // The stand-in for EVE may take a moment longer than the web server.
  let status = 0;
  for (let tries = 0; status !== 303 && tries < 15; tries++) {
    if (tries > 0) await sleep(1000);
    status = (await askWeb('/auth/login', { method: 'POST', headers: { origin: ORIGIN } })).status;
  }
  check(status === 303, `a login starts without a proxy: ${status}`);
}

try {
  await main();
  console.log(`\nAll of it works with ${engine}.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(`Who holds the ports: ${holders() || 'nobody'}`);
  // Everything in here is made up for this run.
  for (const args of [['ps', '-a'], ['logs', '--no-color', '--tail', '80']]) {
    try {
      console.error(compose(SERVER, args).toString());
    } catch (failure) {
      console.error(String(failure));
    }
  }
  process.exitCode = 1;
} finally {
  try {
    compose(SERVER, ['down', '-v', '--remove-orphans']);
  } catch {
    // Said above, or there was nothing yet.
  }
  rmSync(folder, { recursive: true, force: true });
}
