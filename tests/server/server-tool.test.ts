import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, inject, test, vi } from 'vitest';
import { backUpAndSay, isBackupOverdue, sealBackups } from '../../src/lib/server/backup.ts';
import { connect } from '../../src/lib/server/db.ts';
import { newKeys, unseal } from '../../src/lib/server/seal.ts';
import { restore } from '../../tools/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { APP_ROLE } from './harness.ts';

const DAY = 86_400_000;
let dir: string;
let database: TestDatabase;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fitsune-server-'));
  database = await testDatabase();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('DATA_DIR', dir);
  vi.stubEnv('BACKUP_DIR', '');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await database.drop();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

const plain = () => join(dir, 'sicherung');
const sealed = () => join(dir, 'versiegelt');

test('a server is backed up, the copy is sealed, opened elsewhere and put back in the place of the database', { timeout: 120_000 }, async () => {
  const { publicKey, privateKey } = newKeys();
  vi.stubEnv('BACKUP_PUBLIC_KEY', publicKey);
  const { sql, url } = database;
  const note = `Notiz ${randomBytes(8).toString('hex')}`;
  const [account] = await sql`insert into account (settings) values (${sql.json({ note })}) returning id`;
  await backUpAndSay(sql, 'tag');
  const [name] = await readdir(sealed());
  expect(name).toMatch(/^fitsune-echt-.*-tag\.sicherung\.versiegelt$/);
  expect((await readFile(join(sealed(), name!))).includes(note)).toBe(false);
  // Once a day, and the copy is there already.
  await backUpAndSay(sql, 'tag');
  expect(await readdir(sealed())).toEqual([name]);

  const opened = join(dir, name!.replace('.versiegelt', ''));
  await unseal(join(sealed(), name!), opened, privateKey);
  expect(await readFile(opened, 'utf8')).toBe(await readFile(join(plain(), name!.replace('.versiegelt', '')), 'utf8'));

  await sql`update account set settings = '{}'`;
  const said: string[] = [];
  const say = (line: string) => void said.push(line);
  await expect(restore(url, opened, { say, replace: true })).rejects.toThrow('wird noch benutzt');
  // Its connections come back by themselves afterwards.
  await sql.end();
  // A practice that has hit the real one by mistake.
  await expect(restore(url, opened, { say })).rejects.toThrow(/schon 1 Konto.*--ersetzen/s);
  expect(said).toEqual([]);
  await restore(url, opened, { say, replace: true });
  const again = connect(url);
  const old = /heißt jetzt (\S+)\./.exec(said.join('\n'))![1]!;
  const before = connect(url.replace(/[^/]+$/, old));
  const admin = connect(inject('databaseUrl'));
  try {
    expect([...(await again`select id, settings from account`)]).toEqual([{ id: account!.id, settings: { note } }]);
    expect([...(await before`select settings from account`)]).toEqual([{ settings: {} }]);
    // As compose.yaml and the guide without containers make it, whatever the cluster has.
    expect([...(await again`select pg_encoding_to_char(encoding) as encoding, datcollate, datctype from pg_database where datname = current_database()`)]).toEqual([{ encoding: 'UTF8', datcollate: 'C', datctype: 'C' }]);
    expect((await admin`select from pg_database where datname like '%_neu'`).length).toBe(0);
  } finally {
    await again.end();
    await before.end();
    await admin`drop database ${admin(old)}`;
    await admin.end();
  }
});

test('the migration of a server backs up before the first change, and refuses a newer database', { timeout: 60_000 }, async () => {
  const { sql, url } = database;
  const tool = (...args: string[]) => promisify(execFile)(process.execPath, ['tools/server.ts', ...args], { env: { ...process.env, DATABASE_URL: url, DATA_DIR: dir, BACKUP_DIR: '', BACKUP_PUBLIC_KEY: '', DATABASE_APP_ROLE: APP_ROLE } });
  await sql`insert into account default values`;
  // Undone, it is due again.
  await sql`alter table fit drop origin_listed`;
  await sql`delete from migration where name = '032_listed_fits.sql'`;
  await sql`revoke all on fit from ${sql(APP_ROLE)}`;
  expect((await tool('migrate')).stdout).toContain('umgebaut: 032_listed_fits.sql');
  expect([...(await sql`select has_table_privilege(${APP_ROLE}, 'fit', 'update') as may`)]).toEqual([{ may: true }]);
  expect((await readdir(plain())).filter((name) => name.endsWith('-migration.sicherung'))).toHaveLength(1);
  await sql`insert into migration (name, sha256) values ('999_future.sql', 'x')`;
  await expect(tool('migrate')).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('neueren Fitsune') });
});

test('a backup that cannot be read changes nothing', async () => {
  const { sql, url } = database;
  await sql`insert into account default values`;
  await backUpAndSay(sql, 'hand');
  const path = join(plain(), (await readdir(plain()))[0]!);
  await writeFile(path, (await readFile(path, 'utf8')).slice(0, -20));
  await expect(restore(url, path, { say: () => {}, replace: true })).rejects.toThrow('beschädigt');
  expect((await sql`select from account`).length).toBe(1);
});

test('a sealed copy outlives a lost backup, and goes after 4 weeks once there is a newer one', async () => {
  const env = { DATA_DIR: dir, BACKUP_PUBLIC_KEY: newKeys().publicKey };
  await mkdir(plain());
  const name = (days: number) => `fitsune-echt-${new Date(Date.now() - days * DAY).toISOString().replaceAll(/[:.]/g, '-')}-tag.sicherung`;
  const [old, new_] = [name(30), name(8)];
  await writeFile(join(plain(), old), 'x');
  await sealBackups(env);
  await rename(join(plain(), old), join(dir, 'lost'));
  await sealBackups(env);
  expect(await readdir(sealed())).toEqual([`${old}.versiegelt`]);
  await writeFile(join(plain(), new_), 'x');
  await writeFile(join(sealed(), 'eigene-datei.txt'), 'x');
  await sealBackups(env);
  expect((await readdir(sealed())).sort()).toEqual(['eigene-datei.txt', `${new_}.versiegelt`]);
});

test('without a key nothing is sealed, and a wrong one is said aloud', async () => {
  await sealBackups({ DATA_DIR: dir });
  expect(await readdir(dir)).toEqual([]);
  await mkdir(plain());
  await writeFile(join(plain(), `fitsune-echt-${new Date().toISOString().replaceAll(/[:.]/g, '-')}-tag.sicherung`), 'x');
  await expect(sealBackups({ DATA_DIR: dir, BACKUP_PUBLIC_KEY: 'nonsense' })).rejects.toThrow('BACKUP_PUBLIC_KEY');
});

test('a backup is overdue after 26 hours, also when only its sealed copy is missing', async () => {
  const { sql } = database;
  const plainEnv = { DATA_DIR: dir };
  const env = { ...plainEnv, BACKUP_PUBLIC_KEY: newKeys().publicKey };
  expect(await isBackupOverdue(sql, plainEnv)).toBe(false);
  await sql`insert into account default values`;
  expect(await isBackupOverdue(sql, plainEnv)).toBe(false);
  await sql`update account set created_at = now() - interval '2 days'`;
  expect(await isBackupOverdue(sql, plainEnv)).toBe(true);
  const write = async (hours: number) => writeFile(join(plain(), `fitsune-echt-${new Date(Date.now() - hours * 3_600_000).toISOString().replaceAll(/[:.]/g, '-')}-tag.sicherung`), 'x');
  await mkdir(plain());
  await write(27);
  expect(await isBackupOverdue(sql, plainEnv)).toBe(true);
  await write(25);
  expect(await isBackupOverdue(sql, plainEnv)).toBe(false);
  expect(await isBackupOverdue(sql, env)).toBe(true);
  await sealBackups(env);
  expect(await isBackupOverdue(sql, env)).toBe(false);
});
