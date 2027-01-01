import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { parseEnv } from 'node:util';
import { readConfig } from '../src/lib/server/config.ts';
import { serverEnv } from '../tools/server.ts';

const read = (path: string) => readFileSync(path, 'utf8');
/** The text of each entry two spaces deep below this heading. */
function sections(text: string, heading: string): Record<string, string> {
  const block = new RegExp(`^${heading}:\\n((?:(?:  .*|\\s*|#.*)\\n)*)`, 'm').exec(text)![1]!;
  const parts = block.split(/^  (?=[\w-]+:)/m).slice(1);
  return Object.fromEntries(parts.map((part) => [part.slice(0, part.indexOf(':')), part]));
}
const local = read('compose.yaml');
const server = read('compose.server.yaml');
// Read by itself with a plain "up", and never beside compose.server.yaml.
const own = read('compose.override.yaml');
const caddy = read('deploy/Caddyfile');

test('only this computer reaches the web server, and on a server only the proxy is open', () => {
  const ports = (text: string) => Object.entries(sections(text, 'services')).flatMap(([name, part]) => [...part.matchAll(/^    ports: (.*)$/gm)].map(([, list]) => [name, JSON.parse(list!)]));
  // Compose adds up the ports of all files, so the one for a server must not have any for the web server.
  expect(ports(local)).toEqual([]);
  expect(ports(own)).toEqual([['web', ['127.0.0.1:5173:3000']]]);
  expect(ports(server)).toEqual([['caddy', ['80:80', '443:443', '443:443/udp']]]);
  expect(local + server).not.toMatch(/network_mode|privileged: true|docker\.sock|pid: host/);
});

test('the database, the migration and the backup have no way in or out', () => {
  expect(sections(local, 'networks').intern).toContain('internal: true');
  const services = sections(local, 'services');
  for (const name of ['db', 'migrate', 'backup']) expect(services[name], name).toContain('networks: [intern]');
  for (const name of ['web', 'worker']) expect(services[name], name).toContain('networks: [intern, aussen]');
  // Not even beside the database.
  expect(sections(server, 'services').caddy).toContain('networks: [vorne]');
});

test('no container has rights it does not need, and the images are pinned', () => {
  const services = { ...sections(local, 'services'), caddy: sections(server, 'services').caddy! };
  const app = /^x-app: &app\n([\s\S]*?)^x-/m.exec(local)![1]!;
  for (const [name, part] of Object.entries(services)) {
    if (name !== 'migrate') expect(part.includes('<<: *app') ? app : part, name).toContain('restart: always');
    const whole = part.includes('<<: *app') ? app + part : part;
    for (const line of ['read_only: true', 'cap_drop: [ALL]', 'no-new-privileges:true', 'mem_limit:', 'max-size:']) {
      expect(whole.replace('logging: *logging', 'max-size:'), `${name}: ${line}`).toContain(line);
    }
  }
  for (const text of [local, server, read('Containerfile')]) {
    for (const [, image] of text.matchAll(/(?:image: |^FROM )(\S+)/gm)) if (!image!.startsWith('${')) expect(image).toMatch(/^docker\.io\/library\/\w+:[\w.-]+@sha256:[0-9a-f]{64}$/);
  }
});

test('what only a few need reaches only those', () => {
  const services = sections(local, 'services');
  for (const name of ['db', 'migrate', 'backup']) expect(services[name], name).not.toMatch(/env_file|TOKEN_KEYS|EVE_|AI_/);
  // Only these own the tables.
  for (const name of ['web', 'worker', 'backup']) expect(services[name], name).toContain('DATABASE_URL: *app-url');
  expect(services.migrate).toContain('DATABASE_URL: *owner-url');
  for (const name of ['web', 'worker']) expect(services[name], name).toContain('POSTGRES_PASSWORD: ""');
  expect(services.web).toContain('daten:/data:ro');
  // Backups still hold accounts that are deleted.
  expect(services.web).not.toMatch(/sicherungen|versiegelt/);
});

test('an image takes in only what is named, and never a secret or data', () => {
  const lines = read('.dockerignore').split('\n').filter((line) => line && !line.startsWith('#'));
  expect(lines[0]).toBe('*');
  expect(lines.filter((line) => line.startsWith('!')).toSorted()).toEqual(['!.npmrc', '!LICENSE', '!package-lock.json', '!package.json', '!src', '!static', '!tools', '!tsconfig.json', '!vite.config.ts']);
  expect(lines.indexOf('**/.env*')).toBeGreaterThan(lines.lastIndexOf('!tools'));
  const file = read('Containerfile');
  expect(file).toMatch(/\nUSER 10001:10001\n/);
  // Every file that is copied one by one is there.
  for (const [path] of file.matchAll(/(?<=\/app\/)tools\/[\w-]+\.ts/g)) expect(existsSync(path), path).toBe(true);
});

test('nothing the image runs needs the database for a single computer', () => {
  const seen = new Set<string>();
  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    const text = read(path);
    expect(text, path).not.toMatch(/from '(embedded-postgres|vite)'/);
    for (const [, next] of text.matchAll(/^(?:import|export)[^;]*?from '(\.[^']+)'/gm)) visit(new URL(next!, `file:///${path}`).pathname.slice(1));
  };
  for (const path of ['tools/server.ts', 'tools/confirm-owner.ts', 'tools/access.ts', 'tools/rotate-token-key.ts', 'src/worker/main.ts', 'src/lib/server/fits/reader-thread.ts']) visit(path);
  expect(seen.size).toBeGreaterThan(20);
  for (const path of seen) expect(path).toMatch(/^(src\/(lib|worker)|tools)\//);
});

test('the proxy replaces the address, logs no query and no header, and has the headers of the app on its own pages', () => {
  expect(caddy).toContain('header_up X-Real-IP {remote_host}');
  expect(sections(server, 'services').web).toContain('ADDRESS_HEADER: x-real-ip');
  expect(caddy).toContain('request>uri regexp \\?.* ""');
  for (const line of ['request>headers delete', 'resp_headers delete', 'max_size 1MB', 'admin off']) expect(caddy).toContain(line);
  expect(caddy).not.toContain('trusted_proxies');
  const headers = /const HEADERS = \{([\s\S]*?)\n\};/.exec(read('src/hooks.server.ts'))![1]!;
  for (const [, name, value] of headers.matchAll(/^  '([\w-]+)': '([^\n]*)',$/gm)) expect(caddy).toContain(`${name} "${value}"`);
  expect(headers.match(/^  '/gm)!.length).toBeGreaterThan(4);
});

test('the services of systemd run as a user without rights and only on this computer', () => {
  const files = readdirSync('deploy/systemd');
  expect(files.sort()).toEqual(['fitsune-sicherung.service', 'fitsune-umbau.service', 'fitsune-web.service', 'fitsune-worker.service']);
  for (const name of files) for (const line of ['User=fitsune', 'NoNewPrivileges=yes', 'ProtectSystem=strict', 'CapabilityBoundingSet=\n']) expect(read(`deploy/systemd/${name}`), name).toContain(line);
  const web = read('deploy/systemd/fitsune-web.service');
  expect(web).toContain('HOST=127.0.0.1');
  // As in compose.yaml: the web server reads the game data and sees no backup.
  for (const line of ['TemporaryFileSystem=/var/lib/fitsune:ro', 'BindReadOnlyPaths=/var/lib/fitsune/sde']) expect(web).toContain(line);
  expect(web).not.toContain('StateDirectory');
  expect(files.filter((name) => read(`deploy/systemd/${name}`).includes('/etc/fitsune/umbau'))).toEqual(['fitsune-umbau.service']);
});

test.skipIf(spawnSync('sh', ['-c', 'true']).status !== 0)('the sealed copies leave the server, without one half written, and a stopped service sends nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fitsune-hinaus-'));
  try {
    for (const name of ['deploy', 'volume', 'bin']) mkdirSync(join(dir, name));
    writeFileSync(join(dir, 'deploy/hinaus.sh'), read('deploy/sicherung-hinaus.sh'));
    // Stand in for compose, rsync and rclone. No network.
    writeFileSync(join(dir, 'bin/compose'), '#!/bin/sh\n[ -e running ] || exit 1\nshift 6\nexec tar -C volume "$@"\n');
    for (const name of ['rsync', 'rclone']) writeFileSync(join(dir, 'bin', name), `#!/bin/sh\necho ${name} "$@" >> sent\n`);
    const [fresh, old] = ['fitsune-echt-neu.sicherung.versiegelt', 'fitsune-echt-alt.sicherung.versiegelt'];
    for (const name of [fresh, old, `${fresh}.tmp`]) writeFileSync(join(dir, 'volume', name), 'x');
    const before = new Date(Date.now() - 40 * 86_400_000);
    utimesSync(join(dir, 'volume', old), before, before);
    const run = (target: string, more = '') => spawnSync('sh', ['-c', `chmod +x bin/*; PATH="$PWD/bin:$PATH" COMPOSE=compose ${more} sh deploy/hinaus.sh "$1"`, 'sh', target], { cwd: dir, encoding: 'utf8' });
    expect(run('ssh://u1@box.example:23/./fitsune').status).not.toBe(0);
    expect(existsSync(join(dir, 'sent'))).toBe(false);
    writeFileSync(join(dir, 'running'), '');
    expect(run('ssh://u1@box.example:23/./fitsune')).toMatchObject({ status: 0, stderr: '' });
    expect(readdirSync(join(dir, 'versiegelt'))).toEqual([fresh]);
    expect(readFileSync(join(dir, 'sent'), 'utf8')).toMatch(/^rsync .*--max-delete=5 .*ssh -p 23 .*versiegelt\/ u1@box\.example:\.\/fitsune\/\n$/);
    expect(run('speicher:fitsune', 'FROM=volume')).toMatchObject({ status: 0, stderr: '' });
    expect(readFileSync(join(dir, 'sent'), 'utf8')).toMatch(/rclone copy .*volume speicher:fitsune\nrclone delete --min-age 28d .*speicher:fitsune\n$/);
    // The folder of the service itself is only read.
    expect(readdirSync(join(dir, 'volume'))).toContain(old);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('setup makes a .env that lacks only what comes from EVE, and never changes what is there', () => {
  const text = serverEnv('', 'https://fits.example.org/');
  const env = parseEnv(text);
  expect(env).toMatchObject({ ORIGIN: 'https://fits.example.org', DOMAIN: 'fits.example.org' });
  expect(env.POSTGRES_PASSWORD).toMatch(/^[0-9a-f]{48}$/);
  expect(env.POSTGRES_APP_PASSWORD).toMatch(/^[0-9a-f]{48}$/);
  expect(env.POSTGRES_APP_PASSWORD).not.toBe(env.POSTGRES_PASSWORD);
  const url = `postgres://fitsune_app:${env.POSTGRES_APP_PASSWORD}@db:5432/fitsune`;
  expect(() => readConfig({ ...env, DATABASE_URL: url, EVE_CLIENT_ID: 'x', EVE_CLIENT_SECRET: 'x'.repeat(20), ESI_CONTACT: 'me@fitsune.invalid' })).not.toThrow();
  expect(serverEnv(text, 'https://fits.example.org')).toBe(text);
  expect(parseEnv(serverEnv('')).ORIGIN).toBe('http://localhost:5173');
  expect(() => serverEnv(text, 'https://other.example.org')).toThrow('ORIGIN');
  for (const wrong of ['http://fits.example.org', 'fits.example.org', 'https://fits.example.org/x', 'ftp://x']) expect(() => serverEnv('', wrong), wrong).toThrow('https://');
});
