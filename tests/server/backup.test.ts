import { exec, execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import * as fs from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseEnv, promisify } from 'node:util';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { backUp, backUpAndSay, KEPT, loadBackup, OMITTED, readBackup } from '../../src/lib/server/backup.ts';
import { connect, type Sql } from '../../src/lib/server/db.ts';
import { encryptToken } from '../../src/lib/server/tokens.ts';
import { migrate } from '../../src/lib/server/migrate.ts';
import { restore } from '../../tools/backup.ts';
import { backupsBeside, bringUp, startLocalDatabase } from '../../tools/dev.ts';
import { startFakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER } from '../helpers.ts';
import { contents, testDatabase, type TestDatabase } from './database.ts';
import { gameData } from './game-data.ts';
import { freePort, startApp } from './harness.ts';

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof fs>();
  return { ...real, open: vi.fn(real.open), rename: vi.fn(real.rename) };
});

const MIGRATIONS = 'src/lib/server/migrations';
const MARA = 90000001;
// What COPY has to escape, and what a reader of lines may take for the end of one.
const NASTY = 'Ä\t"\\.\\n\n\\.\n\r\u2028\u2029\u0085🦊\\N\'; drop table fit; --';

let dir: string;
let database: TestDatabase;
beforeEach(async () => {
  // Folders of players have spaces and umlauts.
  dir = await mkdtemp(join(tmpdir(), 'Fitsune Müll-'));
  database = await testDatabase();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await database?.drop();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** At least one row in every table that is saved, and in some that are not. */
async function fill(sql: Sql, name = 'Mara') {
  await sql.begin(async (tx) => {
    const [account] = await tx`insert into account (main_character_id, settings) values (1, ${tx.json({ text: NASTY, list: [1, null, { a: 1.5e300 }] })}) returning id`;
    const a = account!.id;
    await tx`insert into character (id, account_id, name, owner_hash, groups_off, affiliation_checked_at) values (1, ${a}, ${name}, 'x', ${['', 'a,"b{}\\', NASTY]}, '-infinity'), (9007199254740991, ${a}, 'Alt', 'y', '{}', null)`;
    await tx`insert into character_token (character_id, ciphertext, key_id, updated_at) values (1, ${Buffer.from(Array.from({ length: 256 }, (_, i) => i))}, 'k1', '2026-12-28 01:02:03.123456+05:30')`;
    await tx`insert into character_data (character_id, kind, data, expires_at) values (1, 'assets', '{}', now()), (1, 'skills', '{}', now())`;
    await tx`insert into asset values (1, 'assets', 587, 'station:1', false, false, true, 1)`;
    await tx`insert into session (token_hash, account_id, character_id) values ('\\x01', ${a}, 1)`;
    await tx`insert into security_event (account_id, kind) values (${a}, 'one'), (null, ''), (${a}, 'three')`;
    // The next number is not the one after the last row.
    await tx`delete from security_event where kind = 'three'`;
    const [fit] = await tx`insert into fit (account_id, name, ship_type_id, note, tags, origin) values (${a}, ${NASTY}, 587, ${NASTY}, ${[NASTY, 'x']}, 'text') returning id`;
    await tx`insert into fit_version (fit_id, number, ship_type_id, esf) values (${fit!.id}, 1, 587, ${NASTY}), (${fit!.id}, 2, 587, '')`;
    await tx`insert into fit_link (account_id, fit_id, token_hash, name, ship_type_id, esf) values (${a}, ${fit!.id}, '\\x00', 'l', 587, 'x')`;
    await tx`insert into market_place (account_id, kind, place_id, position, isk_per_m3) values (${a}, 'structure', 1035466617946, 0, 0.1::float8 + 0.2::float8)`;
    await tx`insert into structure_access (character_id, structure_id, name) values (1, 1035466617946, 'Tatara')`;
    const [list] = await tx`insert into shopping_list (account_id, name) values (${a}, 'Liste') returning id`;
    await tx`insert into shopping_item (list_id, type_id, position, quantity) values (${list!.id}, 587, 0, 9007199254740991)`;
    await tx`insert into ai_consent (account_id, version) values (${a}, 1)`;
    await tx`insert into ai_key (account_id, ciphertext, key_id, last4) values (${a}, '\\xff00', 'k1', 'abcd')`;
    await tx`insert into ai_month (month, spent) values ('2026-12-01', 5)`;
    await tx`insert into ai_used (character_id, owner_hash, month, used) values (1, 'h', '2026-12-01', 3)`;
    await tx`insert into ai_owner values (1, 'x')`;
    const [share] = await tx`insert into ai_share (kind, eve_id, name) values ('alliance', 99000001, ${name}) returning id`;
    await tx`insert into ai_share_log (share_id, kind, per_month, actor_id) values (${share!.id}, 'granted', 10, 1)`;
    await tx`insert into ai_reached (account_id, share_id, giver_name, kind, name, per_month) values (${a}, ${share!.id}, ${NASTY}, 'alliance', ${name}, 10)`;
    await tx`insert into ai_notice (account_id, kind, operator, month) values (${a}, 'used80', true, '2026-12-01')`;
    await tx`insert into ai_refusal (account_id, giver_id, giver_name) values (${a}, null, ${name})`;
    await tx`insert into ai_question (account_id, month, text, pilot_id, fit_id, own, state, reserved, result, ended_at) values (${a}, '2026-12-01', ${NASTY}, 1, ${fit!.id}, false, 'done', 1, ${tx.json({ text: NASTY })}, now())`;
    await tx`insert into access_setting (only_listed) values (false)`;
    await tx`insert into access_entry (list, kind, eve_id, name, note) values ('allowed', 'character', 1, ${name}, ${NASTY})`;
    await tx`insert into eve_group (kind, eve_id, name, ticker, checked_at) values ('corporation', 98, 'Corp', 'C', now())`;
    // A circle points at its member and the member at the circle.
    const [room] = await tx`insert into room (kind, account_id, name) values ('friends', ${a}, 'Kreis') returning id`;
    const r = room!.id;
    await tx`insert into membership (room_id, character_id, share_fly) values (${r}, 1, true)`;
    await tx`update room set lead_character_id = 1, last_lead_id = 1 where id = ${r}`;
    await tx`insert into appointment (room_id, character_id, role) values (${r}, 1, 'fc')`;
    await tx`insert into room_log (room_id, kind, actor_id) values (${r}, 'opened', 1)`;
    await tx`insert into room_ended (character_id, kind, name) values (1, 'friends', 'Alt')`;
    await tx`insert into invitation (room_id, token_hash) values (${r}, '\\x02')`;
    await tx`insert into room_ban (room_id, kind, eve_id, name, by_character_id, by_lead) values (${r}, 'character', 5, ${NASTY}, 1, true)`;
    await tx`insert into room_guest (room_id, kind, eve_id, name) values (${r}, 'corporation', 98, ${name})`;
    await tx`insert into circle_seen (account_id, room_id, hidden) values (${a}, ${r}, true)`;
    await tx`insert into room_declined (character_id, kind, eve_id, what) values (1, 'corporation', 5, 'fly')`;
    const [doctrine] = await tx`insert into doctrine (room_id, created_by) values (${r}, 1) returning id`;
    const [version] = await tx`insert into doctrine_version (doctrine_id, number, published_at, name) values (${doctrine!.id}, 1, now(), 'D') returning id`;
    await tx`insert into doctrine_position values (${version!.id}, 1, 'damage', 1, true)`;
    const [part] = await tx`insert into doctrine_fit (version_id, position, place, key, name, ship_type_id, esf) values (${version!.id}, 1, 1, gen_random_uuid(), 'F', 587, 'x') returning id`;
    await tx`insert into doctrine_refit (fit_id, place, name, esf) values (${part!.id}, 1, ${name}, 'y')`;
    await tx`insert into readiness (room_id, character_id, doctrine_fit_id, build) values (${r}, 1, ${part!.id}, '1')`;
    await tx`insert into readiness_asked values (${r}, 1, ${doctrine!.id}, ${version!.id}, '2026-12-28', 'D', 1)`;
    await tx`insert into library_archive (keeps, wanted_from, wanted_to, wanted_at) values (false, '2026-12-20', '2026-12-27', now())`;
    await tx`insert into library_day (day, count) values ('2026-12-27', 1)`;
  });
}

const saved = async (sql: Sql) => {
  const all = await contents(sql);
  return Object.fromEntries(KEPT.map((name) => [name, all[name]!]));
};
const nextNumbers = (sql: Sql) => sql`select sequencename, last_value from pg_sequences order by 1`;
const files = async (folder = dir) => (await readdir(folder)).sort();

/** A data folder for `restore`, and what is needed to open the database in it. */
async function home() {
  const [port, appPort] = [await freePort(), await freePort()];
  const url = `postgres://fitsune_local:secret@127.0.0.1:${port}/postgres`;
  const dataDir = join(dir, 'data dir');
  await mkdir(dataDir, { recursive: true });
  return {
    dataDir,
    url,
    target: { dataDir, env: { DATABASE_URL: url } as Record<string, string | undefined>, appPort },
    async open<T>(folder: string, run: (sql: Sql) => Promise<T>): Promise<T> {
      const server = await startLocalDatabase(join(dataDir, folder), { port, password: 'secret' });
      const sql = connect(url);
      try {
        return await run(sql);
      } finally {
        await sql.end();
        await server.stop();
      }
    },
  };
}

test('every table is on exactly one list, and nothing that is saved points at something that is not', async () => {
  const { sql } = database;
  const tables = Object.keys(await contents(sql)).filter((name) => name !== 'migration');
  expect([...KEPT, ...OMITTED].sort()).toEqual(tables.sort());
  const pointing = await sql`
    select conrelid::regclass::text as "from", confrelid::regclass::text as "to" from pg_constraint
    where contype = 'f' and conrelid::regclass::text = any(${[...KEPT]}) and confrelid::regclass::text = any(${[...OMITTED]})`;
  expect([...pointing]).toEqual([]);
});

test('fill, back up, remove the folder, restore, start: everything is there and works', { timeout: 300_000 }, async () => {
  const [eve, data, { target, url, dataDir, open }] = await Promise.all([startFakeEve(), gameData(), home()]);
  const start = () => startApp({ DATABASE_URL: url, DATA_DIR: data.dir, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url });
  const paste = async (browser: Awaited<ReturnType<Awaited<ReturnType<typeof startApp>>['loginAs']>>) =>
    (await browser.fetch('/fits?/create', { method: 'POST', body: new URLSearchParams({ text: RIFTER }) })).headers.get('location')!;
  try {
    let path = '';
    const said: string[] = [];
    const before = await open('postgres-attrappe', async (sql) => {
      await migrate(sql);
      const app = await start();
      try {
        path = await paste(await app.loginAs(MARA));
      } finally {
        await app.stop();
      }
      await fill(sql);
      const backup = await backUp(sql, 'hand', [dir]);
      expect(backup!.path).toContain('fitsune-attrappe-');
      return { rows: await saved(sql), next: await nextNumbers(sql), file: backup!.path };
    });
    for (const [name, rows] of Object.entries(before.rows)) expect(rows, name).not.toHaveLength(0);
    await rm(join(dataDir, 'postgres-attrappe'), { recursive: true, maxRetries: 5 });

    await restore(before.file, target, (line) => said.push(line));
    expect(await readdir(dataDir)).toEqual(['postgres-attrappe']);
    await open('postgres-attrappe', async (sql) => {
      expect(await saved(sql)).toEqual(before.rows);
      expect(await nextNumbers(sql)).toEqual(before.next);
      for (const name of OMITTED) expect(await sql`select from ${sql(name)}`, name).toHaveLength(0);
      const app = await start();
      try {
        const browser = await app.loginAs(MARA);
        expect(await (await browser.fetch(path)).text()).toContain('200mm AutoCannon I');
        expect(await paste(browser)).toMatch(/^\/fits\//);
      } finally {
        await app.stop();
      }
      // The references hold again: with the account goes what belongs to it.
      await sql`delete from account where main_character_id = 1`;
      expect(await sql`select from room`).toHaveLength(0);
      await expect(sql`insert into character (id, account_id, name, owner_hash) values (5, gen_random_uuid(), 'x', 'x')`).rejects.toThrow(/foreign key/);
    });

    // Once more, over a database that is there: it is moved aside and not changed.
    await restore(before.file, target, (line) => said.push(line));
    const [now, old] = (await readdir(dataDir)).sort();
    expect([now, old]).toEqual(['postgres-attrappe', expect.stringMatching(/^postgres-attrappe-alt-/)]);
    expect(said.join('\n')).toContain(join(dataDir, old!));
    await open(now!, async (sql) => expect(await saved(sql)).toEqual(before.rows));
    await rename(join(dataDir, now!), join(dataDir, 'aside'));
    await rename(join(dataDir, old!), join(dataDir, now!));
    await open(now!, async (sql) => expect(await sql`select from account`).toHaveLength(1));
  } finally {
    await eve.stop();
    await data.remove();
  }
});

test('a backup from before the newest migrations gets them, one from a newer Fitsune is refused', { timeout: 120_000 }, async () => {
  const [old, { target, dataDir, open }] = await Promise.all([testDatabase('template1'), home()]);
  try {
    const names = (await readdir(MIGRATIONS)).sort();
    const few = join(dir, 'few');
    await mkdir(few);
    for (const name of names.slice(0, 3)) await cp(join(MIGRATIONS, name), join(few, name));
    await migrate(old.sql, few);
    await old.sql`insert into account (language) values ('en')`;
    const { path } = (await backUp(old.sql, 'hand', [dir]))!;
    await restore(path, target, () => {});
    await open('postgres', async (sql) => {
      expect((await sql`select name from migration order by name`).map(({ name }) => name)).toEqual(names);
      expect((await sql`select language from account`)[0]!.language).toBe('en');
    });
    const before = await readdir(dataDir);
    await old.sql`insert into migration (name, sha256) values ('999_later.sql', 'x')`;
    const later = (await backUp(old.sql, 'hand', [dir]))!;
    await expect(restore(later.path, target, () => {})).rejects.toThrow(/neueren Fitsune.*999_later/);
    await old.sql`delete from migration where name like '999%'`;
    await old.sql`update migration set sha256 = 'other' where name like '002%'`;
    const changed = (await backUp(old.sql, 'hand', [dir]))!;
    await expect(restore(changed.path, target, () => {})).rejects.toThrow(/002_fits/);
    expect(await readdir(dataDir)).toEqual(before);
  } finally {
    await old.drop();
  }
});

test('a restore stops while Fitsune or the database runs, and changes nothing', async () => {
  await fill(database.sql);
  const { path } = (await backUp(database.sql, 'hand', [dir]))!;
  const { target, dataDir, url } = await home();
  for (const [port, text] of [[target.appPort, /Fitsune läuft noch.*Strg\+C/s], [Number(new URL(url).port), /Datenbank läuft noch/]] as const) {
    const server = createServer().listen(port, '127.0.0.1');
    await once(server, 'listening');
    await expect(restore(path, target, () => {})).rejects.toThrow(text);
    server.close();
    await once(server, 'close');
  }
  await expect(restore(path, { ...target, env: { DATABASE_URL: 'postgres://me:pw@db.example/x' } }, () => {})).rejects.toThrow(/eigene Datenbank/);
  await expect(restore(join(dir, 'weg'), target, () => {})).rejects.toThrow(/gibt es nicht/);
  expect(await readdir(dataDir)).toEqual([]);
});

test('a file that is cut off, zeroed or changed is refused', async () => {
  await fill(database.sql);
  const { path } = (await backUp(database.sql, 'hand', [dir]))!;
  await expect(readBackup(path)).resolves.toMatchObject({ kind: 'echt', reason: 'hand' });
  const good = await readFile(path);
  const at = good.indexOf('Tatara');
  const broken: Record<string, Buffer> = {
    empty: Buffer.alloc(0),
    zeros: Buffer.alloc(good.length),
    'cut off': good.subarray(0, good.length - 1),
    'cut in half': good.subarray(0, good.length / 2),
    'zeros at the end': Buffer.concat([good.subarray(0, good.length - 4096), Buffer.alloc(4096)]),
    longer: Buffer.concat([good, Buffer.from('x\n')]),
    'one bit': Buffer.concat([good.subarray(0, at), Buffer.from('Uatara'), good.subarray(at + 6)]),
  };
  for (const [what, bytes] of Object.entries(broken)) {
    await writeFile(path, bytes);
    await expect(readBackup(path), what).rejects.toThrow(/beschädigt/);
  }
});

test('a file somebody has made up gives no SQL and no table but the known ones', { timeout: 120_000 }, async () => {
  await fill(database.sql);
  const { path } = (await backUp(database.sql, 'hand', [dir]))!;
  const { target, dataDir } = await home();
  const { createHash } = await import('node:crypto');
  const [head, ...rest] = (await readFile(path, 'utf8')).split('\n');
  const forge = async (change: (head: any) => void) => {
    const made = JSON.parse(head!);
    change(made);
    const body = [JSON.stringify(made), ...rest.slice(0, -2)].join('\n') + '\n';
    await writeFile(path, `${body}sha256 ${createHash('sha256').update(body).digest('hex')}\n`);
  };
  const table = (made: any) => made.tables.find(({ name }: any) => name === 'fit');
  // A table with a strange name is left out, and then others point at nothing.
  const forgeries: ((head: any) => void)[] = [
    (made) => (table(made).name = 'fit"; drop table account; --'),
    (made) => (table(made).name = 'pg_authid'),
    (made) => (table(made).name = 'session'),
    (made) => (table(made).columns[0] = 'id) from program \'calc\' --'),
    (made) => table(made).columns.pop(),
    (made) => (made.kind = '../../weg'),
  ];
  for (const forgery of forgeries) {
    await forge(forgery);
    await expect(restore(path, target, () => {}), String(forgery)).rejects.toThrow(/beschädigt|passt nicht|foreign key/);
    expect(await readdir(dataDir)).toEqual([]);
  }
});

test('what changes meanwhile is in the backup as a whole or not at all', async () => {
  const { sql } = database;
  await fill(sql);
  const stop = { now: false };
  const change = (async () => {
    // Always as many fits as lists, in one step.
    for (let i = 0; !stop.now; i++) {
      await sql.begin(async (tx) => {
        await tx`insert into fit (account_id, name, ship_type_id, origin) select id, ${`f${i}`}, 587, 'text' from account`;
        await tx`insert into shopping_list (account_id, name) select id, ${`l${i}`} from account`;
      });
    }
  })();
  for (let i = 0; i < 3; i++) {
    const { path } = (await backUp(sql, 'hand', [dir]))!;
    const { tables } = await readBackup(path);
    const rows = (name: string) => tables.find((table) => table.name === name)!.rows;
    expect(rows('fit')).toBe(rows('shopping_list'));
  }
  stop.now = true;
  await change;
});

test('two backups at the same time are two whole files', async () => {
  await fill(database.sql);
  const [one, two] = await Promise.all([backUp(database.sql, 'hand', [dir]), backUp(database.sql, 'migration', [dir])]);
  expect(await files()).toHaveLength(2);
  for (const { path } of [one!, two!]) await readBackup(path);
});

test('a disk that is full and a write that is lost leave no file and touch no older one', async () => {
  await fill(database.sql);
  await backUp(database.sql, 'hand', [dir]);
  const before = await files();
  const real = vi.mocked(fs.open).getMockImplementation()!;
  const full = Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  const writing = (write: (data: Buffer | string, call: number) => Buffer | string) =>
    vi.mocked(fs.open).mockImplementationOnce(async (...args) => {
      const file = await real(...args);
      const go = file.writeFile.bind(file);
      let calls = 0;
      file.writeFile = async (data) => go(write(data as Buffer, calls++));
      return file;
    });
  writing((data, call) => {
    if (call === 20) throw full;
    return data;
  });
  await expect(backUp(database.sql, 'hand', [dir])).rejects.toThrow(/ENOSPC/);
  expect(await files()).toEqual(before);
  writing((data, call) => (call === 20 ? Buffer.alloc(data.length) : data));
  await expect(backUp(database.sql, 'hand', [dir])).rejects.toThrow(/beschädigt/);
  expect(await files()).toEqual(before);
  vi.mocked(fs.rename).mockRejectedValueOnce(full);
  await expect(backUp(database.sql, 'hand', [dir])).rejects.toThrow(/ENOSPC/);
  expect(await files()).toEqual(before);
});

test('a folder that is not there right now gives the other one and a hint', async () => {
  await fill(database.sql);
  const [stick, own] = [join(dir, 'stick', 'x'), join(dir, 'own')];
  // A file in its way: a drive that is missing is not the same on every computer.
  await writeFile(join(dir, 'stick'), '');
  const first = (await backUp(database.sql, 'tag', [stick, own]))!;
  expect(first.path.startsWith(own)).toBe(true);
  expect(first.note).toContain(stick);
  expect(await backUp(database.sql, 'tag', [stick, own])).toBeNull();
  await rm(join(dir, 'stick'));
  const second = (await backUp(database.sql, 'tag', [stick, own]))!;
  expect(second.path.startsWith(stick)).toBe(true);
  expect(second.note).toBeNull();
});

test('once a day is enough, unless the file of today is broken, and an empty database is none', async () => {
  expect(await backUp(database.sql, 'tag', [dir])).toBeNull();
  expect(await files()).toEqual([]);
  await fill(database.sql);
  const { path } = (await backUp(database.sql, 'tag', [dir]))!;
  expect(await backUp(database.sql, 'tag', [dir])).toBeNull();
  await writeFile(path, Buffer.alloc(1000));
  expect(await backUp(database.sql, 'tag', [dir])).not.toBeNull();
});

test('only files of its own go, and those of the other EVE stay', async () => {
  await fill(database.sql);
  const strange = [
    'fitsune-attrappe-2020-01-01T00-00-00-000Z-tag.sicherung',
    'fitsune-echt-2020-01-01T00-00-00-000Z-tag - Kopie.sicherung',
    'Fits.txt',
  ];
  const own = ['fitsune-echt-2020-01-01T00-00-00-000Z-tag.sicherung', 'fitsune-echt-2020-01-01T00-00-00-000Z-migration.sicherung.tmp'];
  for (const name of [...strange, ...own]) await writeFile(join(dir, name), '');
  const first = (await backUp(database.sql, 'hand', [dir]))!;
  // A good one from last week, or the old ones would stay.
  const week = old(10);
  await rename(first.path, join(dir, week));
  const { path } = (await backUp(database.sql, 'hand', [dir]))!;
  expect((await files()).map((name) => join(dir, name))).toEqual([...[...strange, week].map((name) => join(dir, name)), path].sort());
});

test('a migration of a filled database waits for a backup, and does not run without one', async () => {
  const { sql } = database;
  const late = join(dir, 'late');
  await mkdir(late);
  await writeFile(join(late, '900_late.sql'), 'create table late (x int)');
  await expect(migrate(sql, late, { before: () => Promise.reject(new Error('no backup')) })).rejects.toThrow('no backup');
  expect(await sql`select from pg_class where relname = 'late'`).toHaveLength(0);
  const before = vi.fn(async () => expect(await sql`select from pg_class where relname = 'late'`).toHaveLength(0));
  await migrate(sql, late, { before });
  await migrate(sql, late, { before });
  expect(before).toHaveBeenCalledTimes(1);
  const empty = await testDatabase('template1');
  try {
    await migrate(empty.sql, late, { before });
    expect(before).toHaveBeenCalledTimes(1);
  } finally {
    await empty.drop();
  }
});

test('a backup that is killed leaves nothing that looks like one', async () => {
  await fill(database.sql);
  await database.sql`insert into fit (account_id, name, ship_type_id, origin, note) select id, 'x', 587, 'text', repeat('x', 5000) from account, generate_series(1, 20000)`;
  const script = `
    const { connect } = await import('./src/lib/server/db.ts');
    const { backUp } = await import('./src/lib/server/backup.ts');
    await backUp(connect(process.env.DATABASE_URL), 'hand', [process.env.DIR]);`;
  const writer = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, DATABASE_URL: database.url, DIR: dir }, stdio: 'ignore' });
  const closed = once(writer, 'close');
  await vi.waitFor(async () => expect(await files()).toHaveLength(1), { timeout: 20_000, interval: 5 });
  writer.kill('SIGKILL');
  await closed;
  expect((await files()).filter((name) => name.endsWith('.sicherung'))).toEqual([]);
  await backUp(database.sql, 'tag', [dir]);
  expect((await files()).filter((name) => name.endsWith('.sicherung'))).toHaveLength(1);
});

const old = (daysAgo: number, reason = 'tag') =>
  `fitsune-echt-${new Date(Date.now() - daysAgo * 86_400_000).toISOString().replaceAll(/[:.]/g, '-')}-${reason}.sicherung`;

test('the first backups of a new database leave the old ones alone', async () => {
  const { sql } = database;
  await fill(sql);
  const { path } = (await backUp(sql, 'hand', [dir]))!;
  const names = [30, 35, 40, 45].map((ago) => old(ago));
  for (const name of names) await cp(path, join(dir, name));
  await rm(path);
  const fresh = await testDatabase();
  try {
    await fresh.sql`insert into account default values`;
    for (const reason of ['tag', 'hand', 'migration'] as const) await backUp(fresh.sql, reason, [dir]);
    expect(await files()).toEqual(expect.arrayContaining(names));
    // A file without any account is not a good one, however old it is.
    await fresh.sql`delete from account`;
    const empty = (await backUp(fresh.sql, 'hand', [dir]))!;
    await rename(empty.path, join(dir, old(10)));
    await backUp(fresh.sql, 'hand', [dir]);
    expect(await files()).toEqual(expect.arrayContaining(names));
  } finally {
    await fresh.drop();
  }
  // The one of last week may lie in the other folder.
  const other = join(dir, 'other');
  await mkdir(other);
  await cp(join(dir, names[0]!), join(other, old(8)));
  await backUp(sql, 'hand', [other, dir]);
  for (const name of names) expect(await files()).not.toContain(name);
});

test('npm run db:migrate writes a backup before it changes a database that is in use', async () => {
  const one = await testDatabase('template1');
  try {
    const names = (await readdir(MIGRATIONS)).sort();
    await migrate(one.sql, undefined, { only: names.slice(0, -1) });
    await one.sql`insert into account default values`;
    const { stdout } = await promisify(execFile)(process.execPath, ['src/lib/server/migrate.ts'], { env: { ...process.env, DATABASE_URL: one.url, BACKUP_DIR: dir } });
    expect(stdout).toContain(`applied ${names.at(-1)}`);
    expect(await files()).toEqual([expect.stringMatching(/-migration\.sicherung$/)]);
    const { migrations } = await readBackup(join(dir, (await files())[0]!));
    expect(migrations.map(({ name }) => name)).toEqual(names.slice(0, -1));
  } finally {
    await one.drop();
  }
});

test('the start of Fitsune writes a backup before a migration and then the one of the day', async () => {
  const one = await testDatabase('template1');
  const ending = new AbortController();
  vi.stubEnv('BACKUP_DIR', dir);
  vi.stubEnv('DATA_DIR', join(dir, 'data'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const names = (await readdir(MIGRATIONS)).sort();
    await migrate(one.sql, undefined, { only: names.slice(0, -1) });
    await one.sql`insert into account default values`;
    await bringUp(one.url, ending.signal);
    expect((await one.sql`select name from migration order by name`).map(({ name }) => name)).toEqual(names);
    await vi.waitFor(async () => expect((await files()).map((name) => /-(\w+)\.sicherung$/.exec(name)?.[1]).sort()).toEqual(['migration', 'tag']), { timeout: 15_000 });
  } finally {
    ending.abort();
    await one.drop();
  }
});

test('a table this Fitsune does not know is saved with a note, and a restore leaves it out and says so', { timeout: 120_000 }, async () => {
  const { sql } = database;
  await fill(sql);
  await sql`create table mine (x int)`;
  await sql`insert into mine values (1), (2)`;
  const { path, note } = (await backUp(sql, 'hand', [dir]))!;
  expect(note).toMatch(/mine/);
  expect((await readBackup(path)).tables.find(({ name }) => name === 'mine')?.rows).toBe(2);
  const { target, open } = await home();
  const said: string[] = [];
  await restore(path, target, (line) => said.push(line));
  expect(said.join('\n')).toMatch(/mine.*2 Zeilen/);
  const before = await saved(sql);
  await open('postgres', async (restored) => {
    expect(await saved(restored)).toEqual(before);
    expect((await restored`select to_regclass('mine') as found`)[0]!.found).toBeNull();
  });
});

test('back from a newer version: it does not start and changes nothing, a backup still works, and the newer one gets its rows back', async () => {
  const names = (await readdir(MIGRATIONS)).sort();
  // The newer version is one migration ahead, and this one has one that the database has not seen.
  const newer = join(dir, 'newer');
  await cp(MIGRATIONS, newer, { recursive: true });
  await rm(join(newer, names.at(-1)!));
  await writeFile(join(newer, '990_newer.sql'), 'create table newer_notes (id bigint generated always as identity, note text)');
  const [one, again] = [await testDatabase('template1'), await testDatabase('template1')];
  const kept = KEPT as string[];
  const ending = new AbortController();
  vi.stubEnv('BACKUP_DIR', dir);
  vi.stubEnv('DATA_DIR', join(dir, 'data'));
  const print = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await migrate(one.sql, newer);
    await one.sql`insert into account default values`;
    await one.sql`insert into newer_notes (note) values ('mine')`;
    await expect(bringUp(one.url, ending.signal)).rejects.toThrow('990_newer.sql fehlt hier');
    expect((await one.sql`select from migration where name = ${names.at(-1)!}`)).toHaveLength(0);
    await backUpAndSay(one.sql, 'hand');
    expect(print.mock.calls.flat().join('\n')).toContain('newer_notes');

    kept.push('newer_notes');
    const file = join(dir, (await files()).find((name) => name.endsWith('-hand.sicherung'))!);
    await migrate(again.sql, newer, { only: (await readBackup(file)).migrations.map(({ name }) => name) });
    await loadBackup(again.sql, file);
    expect((await again.sql`select id, note from newer_notes`)[0]).toEqual({ id: 1, note: 'mine' });
  } finally {
    if (kept.at(-1) === 'newer_notes') kept.pop();
    ending.abort();
    await one.drop();
    await again.drop();
  }
});

test('a new, empty database says that there are backups of the same EVE', async () => {
  expect(await backupsBeside('real', [dir, join(dir, 'weg')])).toBeNull();
  await writeFile(join(dir, old(5).replace('echt', 'attrappe')), '');
  expect(await backupsBeside('real', [dir])).toBeNull();
  await writeFile(join(dir, old(5)), '');
  expect(await backupsBeside('real', [join(dir, 'weg'), dir])).toMatch(/npm run backup:list.*mindestens eine Woche/s);
});

test('when no folder works, the message names each with its reason and what to do', async () => {
  await fill(database.sql);
  await writeFile(join(dir, 'one'), '');
  await writeFile(join(dir, 'two'), '');
  const [one, two] = [join(dir, 'one', 'x'), join(dir, 'two', 'x')];
  const error: Error = await backUp(database.sql, 'hand', [one, two]).then(() => { throw new Error('worked'); }, (reason) => reason);
  for (const text of [one, two, 'Platz']) expect(error.message).toContain(text);
});

test('a backup of the real EVE without the old .env: before and after it says what is missing', { timeout: 120_000 }, async () => {
  const { sql } = database;
  await fill(sql);
  const keys = (byte: number) => `k1:${Buffer.alloc(32, byte).toString('base64')}`;
  const { ciphertext } = encryptToken('refresh', 1, [{ id: 'k1', key: Buffer.alloc(32, 1) }]);
  await sql`update character_token set ciphertext = ${ciphertext}`;
  const { path } = (await backUp(sql, 'hand', [dir]))!;
  const { target } = await home();
  const run = async (env: Record<string, string>) => {
    const said: string[] = [];
    await restore(path, { ...target, env: { ...target.env, ...env } }, (line) => said.push(line));
    const at = said.findIndex((line) => line.startsWith('Spiele die Sicherung'));
    return { before: said.slice(0, at).join('\n'), after: said.slice(at).join('\n') };
  };
  const eve = { EVE_CLIENT_ID: 'id', EVE_CLIENT_SECRET: 'x'.repeat(20), ESI_CONTACT: 'me@fitsune.invalid' };
  const without = await run({ TOKEN_KEYS: keys(2), ESI_CONTACT: 'me' });
  for (const text of [without.before, without.after]) {
    expect(text).toMatch(/EVE_CLIENT_ID.*EVE_CLIENT_SECRET.*eve-app-einrichten/s);
    expect(text).not.toContain('ESI_CONTACT');
    expect(text).toMatch(/alte \.env/);
    expect(text).toMatch(/neu anmelden/);
  }
  const complete = await run({ TOKEN_KEYS: keys(1), ...eve });
  expect(complete.before).toBe('');
  expect(complete.after).not.toMatch(/EVE_CLIENT_ID|alte \.env|neu anmelden bei EVE/);
  // What the AI has cost since then is not in the file.
  expect(complete.after).toMatch(/Berater.*AI_MONTHLY_USD.*KI-Freigaben.*gelten wieder/s);
});

test('npm run backup:restore works with an empty DATABASE_URL and without any .env', { timeout: 180_000 }, async () => {
  await fill(database.sql);
  const { path } = (await backUp(database.sql, 'hand', [dir]))!;
  // The project in a folder of its own, because the command reads and writes .env where it stands.
  const project = join(dir, 'my project');
  await mkdir(project);
  const links = ['src', 'node_modules'];
  for (const name of links) await symlink(resolve(name), join(project, name), 'junction');
  try {
    await cp('package.json', join(project, 'package.json'));
    await cp('tools', join(project, 'tools'), { recursive: true });
    const [app, port] = [await freePort(), await freePort()];
    // The real ports may belong to a Fitsune that runs.
    const dev = await readFile('tools/dev.ts', 'utf8');
    const own = dev.replace('APP_PORT = 5173', `APP_PORT = ${app}`).replace('DATABASE_PORT = 54320', `DATABASE_PORT = ${port}`);
    expect(own).not.toMatch(/PORT = (5173|54320);/);
    await writeFile(join(project, 'tools/dev.ts'), own);
    const { DATABASE_URL: _, TOKEN_KEYS: __, DATA_DIR: ___, BACKUP_DIR: ____, ...env } = process.env;
    for (const text of ['DATABASE_URL=\nTOKEN_KEYS=\n', null]) {
      if (text === null) {
        await rm(join(project, '.env'));
        // As on a new computer.
        await rm(join(project, 'data'), { recursive: true, maxRetries: 5 });
      } else await writeFile(join(project, '.env'), text);
      const { stdout } = await promisify(exec)(`npm run backup:restore -- "${path}"`, { cwd: project, env });
      expect(stdout).toContain('Fertig');
      expect(stdout).toMatch(/EVE_CLIENT_ID/);
      expect(await readdir(join(project, 'data'))).toEqual(['postgres']);
      expect(parseEnv(await readFile(join(project, '.env'), 'utf8')).DATABASE_URL).toContain(`:${port}/`);
    }
  } finally {
    // Only the links, never what they lead to.
    for (const name of links) await unlink(join(project, name));
  }
});
