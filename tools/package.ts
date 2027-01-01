// Makes the finished package of the system it runs on, for players without Node: npm run package
//
// For a CI job, once on each system (windows x64, linux x64 and arm64, macos arm64 and x64), after a checkout:
//   npm ci && npm run build && npm run package
// It writes one file into dist/ and prints its path as the last line:
//   fitsune-<version>-windows-x64.zip   or   fitsune-<version>-<linux|macos>-<arch>.tar.gz
// and beside it <the same name>.sha256. Inside is one folder with the app, what it needs, this very Node and the starters.
// Take the official Node of nodejs.org (as actions/setup-node does): one from a package manager needs files that are not in it.
// It gets the packages for running with npm ci into a folder of its own, so node_modules of the checkout stays as it is.
// NPM_CONFIG_OFFLINE=true takes them from the cache of npm. Needs tar, which all three systems have.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { chmod, copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const SYSTEMS: Partial<Record<NodeJS.Platform, string>> = { win32: 'windows', linux: 'linux', darwin: 'macos' };
/** Everything of the project that runs or explains. Never .env and never data. */
const FILES = ['build', 'src/lib', 'src/worker', 'tools', 'docs/betrieb', 'docs/eve-app-einrichten.md', 'docs/ki-einrichten.md', 'docs/ki-einrichten.en.md', 'docs/zugang.md', 'docs/zugang.en.md', 'docs/bilder', 'static/favicon.svg', 'package.json', 'package-lock.json', '.npmrc', '.env.example', 'README.md', 'README.de.md', 'CHANGELOG.md', 'SECURITY.md', 'LICENSE', 'Fitsune starten.cmd', 'fitsune.sh'];

async function main(): Promise<void> {
  process.chdir(fileURLToPath(new URL('..', import.meta.url)));
  const system = SYSTEMS[process.platform];
  if (!system) throw new Error(`There is no package for ${process.platform}.`);
  if (!existsSync('build/index.js')) throw new Error('Run "npm run build" first.');
  const { version } = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };
  const name = `fitsune-${version}-${system}-${process.arch}`;
  const folder = join('dist', name);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  for (const path of FILES) if (existsSync(path)) await cp(path, join(folder, path), { recursive: true });

  const isWindows = process.platform === 'win32';
  // npm is a .cmd there, which only a shell starts. Nothing in this line comes from outside.
  execFileSync('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', { cwd: folder, stdio: 'inherit', shell: true });

  await mkdir(join(folder, 'node'));
  const node = join(folder, 'node', isWindows ? 'node.exe' : 'node');
  await copyFile(process.execPath, node);
  await chmod(node, 0o755);
  await chmod(join(folder, 'fitsune.sh'), 0o755);
  // Beside node on Windows, one above bin elsewhere.
  const license = [dirname(process.execPath), dirname(dirname(process.execPath))].map((dir) => join(dir, 'LICENSE')).find((path) => existsSync(path));
  if (license) await copyFile(license, join(folder, 'node', 'LICENSE'));
  // Nobody may pass on Node without it. Only a trial at home goes on.
  else if (process.env.CI) throw new Error('The licence of Node is not beside it. Take the official Node of nodejs.org.');
  else console.warn('The licence of Node is not beside it and is missing in the package.');
  // It has to run on its own.
  execFileSync(resolve(node), ['--check', join('tools', 'start.ts')], { cwd: folder, stdio: 'inherit' });

  const archive = `${name}.${isWindows ? 'zip' : 'tar.gz'}`;
  await rm(join('dist', archive), { force: true });
  // The tar of Windows writes ZIP files. Another one, as of Git, may come first in the PATH and does not.
  const tar = isWindows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, [...(isWindows ? ['-a', '-cf'] : ['-czf']), archive, name], { cwd: 'dist', stdio: 'inherit' });
  const hash = createHash('sha256');
  await pipeline(createReadStream(join('dist', archive)), hash);
  await writeFile(join('dist', `${archive}.sha256`), `${hash.digest('hex')}  ${basename(archive)}\n`);
  await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  console.log(resolve('dist', archive));
}

await main();
