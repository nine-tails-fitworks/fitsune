import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import postgres from 'postgres';
import { backUp } from '../../src/lib/server/backup.ts';
import { connect, type Sql } from '../../src/lib/server/db.ts';
import { giveRights } from '../../src/lib/server/rights.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testDatabase, type TestDatabase } from './database.ts';
import { APP_ROLE, asApp } from './harness.ts';

let database: TestDatabase;
let app: Sql;
const made = [`r_${randomBytes(4).toString('hex')}`, `s_${randomBytes(4).toString('hex')}`] as const;
beforeAll(async () => {
  database = await testDatabase();
  app = connect(asApp(database.url), 2);
});
afterAll(async () => {
  await app.end();
  const { sql } = database;
  for (const role of made) {
    if ((await sql`select from pg_roles where rolname = ${role}`).length === 0) continue;
    await sql`drop owned by ${sql(role)}`;
    await sql`drop role ${sql(role)}`;
  }
  await database.drop();
});

test('the login of the app changes rows and no table', async () => {
  const [account] = await app`insert into account default values returning id`;
  await app`update account set settings = '{"a":1}' where id = ${account!.id}`;
  for (const command of [
    'drop table fit cascade', 'truncate fit cascade', 'alter table fit add x int', 'create table x (a int)', 'create index on fit (id)',
    'create function x() returns int language sql as $$ select 1 $$', 'create database x', 'create role x', 'alter table account disable trigger all',
    `insert into migration (name, sha256) values ('x', 'x')`, 'delete from migration', `copy account to program 'true'`, 'set role postgres',
    `select pg_read_file('postgresql.conf')`,
  ]) {
    await expect(app.unsafe(command), command).rejects.toMatchObject({ code: '42501' });
  }
  expect((await app`delete from account where id = ${account!.id}`).count).toBe(1);
});

test('it reaches every table and counter, can back up, and tidies the library', async () => {
  const tables = await database.sql<{ name: string }[]>`select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v')`;
  expect(tables.length).toBeGreaterThan(50);
  for (const { name } of tables) await app`select from ${app(name)} limit 1`;
  for (const { name } of await database.sql<{ name: string }[]>`select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind = 'S'`) {
    await app`select nextval(${name}::regclass)`;
  }
  const dir = await mkdtemp(join(tmpdir(), 'fitsune-rights-'));
  try {
    expect((await backUp(app, 'hand', [dir]))!.note).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  // PostgreSQL only gives a notice when it skips a table.
  const notices: string[] = [];
  const loud = postgres(asApp(database.url), { max: 1, onnotice: ({ message }) => void notices.push(message!) });
  await loud`vacuum (analyze) library_fit, library_sighting`;
  await loud`vacuum (analyze) fit`;
  await loud.end();
  expect(notices).toEqual([expect.stringContaining('"fit"')]);
});

test('new tables are open to it after the next time, and rights it got by hand are gone', async () => {
  const { sql } = database;
  await sql`create table later (id bigserial)`;
  await sql`grant truncate on fit to ${sql(APP_ROLE)}`;
  await sql`revoke connect on database ${sql(new URL(database.url).pathname.slice(1))} from public`;
  const again = async () => {
    const own = connect(asApp(database.url), 1);
    await own`select 1`.finally(() => own.end());
  };
  await expect(again()).rejects.toMatchObject({ code: '42501' });
  await expect(app`select from later`).rejects.toMatchObject({ code: '42501' });
  await giveRights(sql, APP_ROLE);
  await again();
  await app`insert into later default values`;
  await expect(app`truncate fit cascade`).rejects.toMatchObject({ code: '42501' });
  await sql`drop table later`;
});

test('with a password the role is made and gets a new one, and a strong one is refused', async () => {
  const { sql, url } = database;
  const [role, strong] = made;
  const login = async (password: string) => {
    const target = new URL(url);
    Object.assign(target, { username: role, password: encodeURIComponent(password) });
    const own = connect(target.href, 1);
    try {
      return (await own`select current_user as who`)[0]!.who;
    } finally {
      await own.end();
    }
  };
  await expect(giveRights(sql, role)).rejects.toThrow('DATABASE_APP_ROLE gibt es nicht');
  await giveRights(sql, role, `it's "1"`);
  expect(await login(`it's "1"`)).toBe(role);
  await giveRights(sql, role, 'second');
  expect(await login('second')).toBe(role);
  await expect(login(`it's "1"`)).rejects.toMatchObject({ code: '28P01' });
  await sql`create role ${sql(strong)} createdb`;
  await expect(giveRights(sql, strong)).rejects.toThrow('darf zu viel');
  await expect(giveRights(sql, 'postgres')).rejects.toThrow('darf zu viel');
});
