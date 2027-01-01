import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { newKeys, seal } from '../src/lib/server/seal.ts';
import { fetchBackups, TAR } from '../tools/fetch-backups.ts';

const DAY = 86_400_000;
const NOW = new Date('2027-01-20T12:00:00.000Z');
const nameOf = (daysAgo: number) =>
  `fitsune-echt-${new Date(NOW.getTime() - daysAgo * DAY).toISOString().replaceAll(':', '-').replace('.', '-')}-tag.sicherung.versiegelt`;
const { publicKey } = newKeys();
let root: string, server: string, here: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fitsune-holen-'));
  [server, here] = [join(root, 'server'), join(root, 'hier')];
  await mkdir(server);
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function sealed(dir: string, name: string, text = name): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(root, 'offen'), text);
  await seal(join(root, 'offen'), join(dir, name), publicKey);
}
const run = () => fetchBackups(here, [TAR, '-C', server, '-cf', '-', '.'], NOW);

test('brings what is missing, once, and nothing with another name', async () => {
  await sealed(server, nameOf(0));
  await sealed(server, nameOf(1));
  await writeFile(join(server, 'fremd.exe'), 'x');
  expect((await run()).fetched).toHaveLength(2);
  expect((await readdir(here)).sort()).toEqual([nameOf(0), nameOf(1)].sort());
  expect(await readFile(join(here, nameOf(0)))).toEqual(await readFile(join(server, nameOf(0))));
  expect((await run()).fetched).toEqual([]);
});

test('a copy that a crash has filled with zeros comes again', async () => {
  await sealed(server, nameOf(0));
  await run();
  await writeFile(join(here, nameOf(0)), Buffer.alloc(200));
  expect((await run()).fetched).toEqual([nameOf(0)]);
});

test('the server cannot replace a copy that is here, and it is said', async () => {
  await sealed(server, nameOf(0));
  await run();
  const before = await readFile(join(here, nameOf(0)));
  await sealed(server, nameOf(0), 'something else');
  await expect(run()).rejects.toThrow('anders');
  expect(await readFile(join(here, nameOf(0)))).toEqual(before);
});

test('what the server has lost stays here, and goes after four weeks', async () => {
  await sealed(here, nameOf(5));
  await sealed(here, nameOf(29));
  await sealed(server, nameOf(0));
  expect((await run()).deleted).toEqual([nameOf(29)]);
  expect((await readdir(here)).sort()).toEqual([nameOf(0), nameOf(5)].sort());
});

test('without a new backup it fails and deletes nothing', async () => {
  await sealed(here, nameOf(29));
  await sealed(server, nameOf(3));
  await expect(run()).rejects.toThrow('zwei Tagen');
  expect(await readdir(here)).toContain(nameOf(29));
});

test('a copy with a date in the future is refused, and one that is here already does not count as new', async () => {
  const [future, late] = [nameOf(-365), nameOf(29)];
  await sealed(here, late);
  await sealed(server, future);
  await sealed(server, nameOf(0));
  await expect(run()).rejects.toThrow('Zukunft');
  expect((await readdir(here)).sort()).toEqual([nameOf(0), late].sort());
  await rm(join(here, nameOf(0)));
  await rm(server, { recursive: true });
  await sealed(here, future);
  await sealed(server, nameOf(3));
  await expect(run()).rejects.toThrow('zwei Tagen');
  expect(await readdir(here)).toContain(late);
});

test('a file that is no sealed backup is refused, and a command that fails is an error', async () => {
  await writeFile(join(server, nameOf(0)), 'not sealed');
  await expect(run()).rejects.toThrow('keine versiegelte');
  await expect(fetchBackups(here, [process.execPath, '-e', 'process.exit(3)'], NOW)).rejects.toThrow('nicht erreichbar');
  expect(await readdir(here)).toEqual([]);
});

test('from the command line a failure is an exit code', () => {
  expect(() => execFileSync(process.execPath, ['tools/fetch-backups.ts', here], { stdio: 'pipe' })).toThrow('Wohin');
});
