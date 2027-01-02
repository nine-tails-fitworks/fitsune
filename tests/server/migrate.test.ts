import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { connect, type Sql } from '../../src/lib/server/db.ts';
import { planOf } from '../../src/lib/server/library/work.ts';
import { migrate, NewerDatabase, refuseNewer } from '../../src/lib/server/migrate.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { startApp } from './harness.ts';

const FILES = ['001_accounts.sql', '002_fits.sql', '003_groups.sql', '004_market.sql', '005_structures.sql', '006_lists.sql', '007_stock.sql', '008_library.sql', '009_library_places.sql', '010_type_price.sql', '011_rats_by_faction.sql', '012_library_video.sql', '013_advisor.sql', '014_free_questions.sql', '020_affiliation.sql', '021_rooms.sql', '022_circles.sql', '023_doctrines.sql', '024_readiness.sql', '025_fit_links.sql', '026_readiness_more.sql', '027_library_days.sql', '028_ai_shares.sql', '029_ai_talks.sql', '030_ai_workbench.sql', '031_own_ships.sql', '032_listed_fits.sql', '033_abyss_bases.sql', '040_access.sql', '041_ai_language.sql', '042_room_bans.sql', '043_corporation_members.sql', '044_refits.sql', '045_ai_refusals.sql', '046_doctrine_refits.sql'];

describe('migrate', () => {
  let database: TestDatabase;
  let dir: string;
  beforeEach(async () => {
    database = await testDatabase('template1');
    dir = await mkdtemp(join(tmpdir(), 'fitsune-migrations-'));
  });
  afterEach(async () => {
    await database?.drop();
    await rm(dir, { recursive: true, force: true });
  });

  test('a database of a newer Fitsune is refused and stays as it is', async () => {
    const { sql } = database;
    await migrate(sql);
    await refuseNewer(sql);
    await sql`insert into migration (name, sha256) values ('999_future.sql', 'x')`;
    const before = vi.fn();
    await expect(migrate(sql, undefined, { before })).rejects.toThrow(/neueren Fitsune \(999_future\.sql/);
    await expect(refuseNewer(sql)).rejects.toThrow(NewerDatabase);
    expect(before).not.toHaveBeenCalled();
    expect(await sql`select from migration`).toHaveLength(FILES.length + 1);
  });

  test('applies every migration once', async () => {
    expect(await migrate(database.sql)).toEqual(FILES);
    expect(await migrate(database.sql)).toEqual([]);
  });

  test('the days that the library knew are read again for their places', async () => {
    const before = '008_library.sql';
    await cp(join('src/lib/server/migrations', before), join(dir, before));
    await migrate(database.sql, dir);
    await database.sql`insert into library_day (day, count) values ('2026-12-24', 1)`;
    await migrate(database.sql);
    expect(await database.sql`select from library_day`).toHaveLength(0);
  });

  test('a library that is filled stays as it is, and its worker asks for nothing but new days', async () => {
    const { sql } = database;
    for (const name of FILES.filter((one) => one < '027')) await cp(join('src/lib/server/migrations', name), join(dir, name));
    await migrate(sql, dir);
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    const [fit] = await sql`insert into library_fit (fingerprint, ship_type_id, esf, parts, levels, dps, ehp, repair, speed, cap_stable, tank, fits_all5, mutated, build, seen, last_seen)
      values ('a', 587, '%esf/1', '[]', '{}', 1, 1, 1, 1, true, 'armor', true, false, 1, 23, ${day(2)}) returning id`;
    for (let ago = 2; ago <= 24; ago++) {
      await sql`insert into library_day (day, count) values (${day(ago)}, 5)`;
      await sql`insert into library_sighting (fit_id, source, ref, day, activity) values (${fit!.id}, 'killmail', ${String(ago)}, ${day(ago)}, 'pvp')`;
    }
    await sql`insert into library_archive (asked_at, totals, totals_at, resting) values (now(), ${sql.json({ [day(2)]: 6 })}, now(), ${sql.json({ [day(26)]: 1 })})`;
    const all = () => Promise.all([sql`select * from library_fit`, sql`select * from library_sighting order by ref`, sql`select * from library_day order by day`, sql`select asked_at, paused_until, totals, totals_at, resting from library_archive`]);
    const before = await all();
    expect(await migrate(sql)).toEqual(['027_library_days.sql', '028_ai_shares.sql', '029_ai_talks.sql', '030_ai_workbench.sql', '031_own_ships.sql', '032_listed_fits.sql', '033_abyss_bases.sql', '040_access.sql', '041_ai_language.sql', '042_room_bans.sql', '043_corporation_members.sql', '044_refits.sql', '045_ai_refusals.sql', '046_doctrine_refits.sql']);
    expect(await all()).toEqual(before);
    expect(await planOf(sql)).toMatchObject({ keeps: true, alive: false, wantedFrom: null, keptFrom: day(1), missing: [day(1)] });
  });

  test('what the operator and the players have paid so far keeps its payer', async () => {
    const { sql } = database;
    for (const name of FILES.filter((one) => one < '028')) await cp(join('src/lib/server/migrations', name), join(dir, name));
    await migrate(sql, dir);
    const [account] = await sql`insert into account default values returning id`;
    const accountId = account!.id as string;
    await sql`insert into ai_key (account_id, ciphertext, key_id, last4) values (${accountId}, 'x', 'k1', 'WXYZ')`;
    await sql`insert into ai_consent (account_id, version) values (${accountId}, 2)`;
    await sql`insert into ai_month (month, spent, reserved) values ('2026-12-01', 5, 7)`;
    await sql`insert into ai_used (character_id, month, used) values (1, '2026-12-01', 3)`;
    await sql`insert into ai_question (account_id, month, text, own, reserved, state, ended_at) values (${accountId}, '2026-12-01', 'own', true, 1, 'done', now()), (${accountId}, '2026-12-01', 'free', false, 1, 'running', null)`;
    await migrate(sql);
    expect(await sql`select month::text, payer_id, spent, reserved from ai_month`).toEqual([{ month: '2026-12-01', payer_id: null, spent: 5, reserved: 7 }]);
    expect(await sql`select character_id, owner_hash, payer_id, used, spent from ai_used`).toEqual([{ character_id: 1, owner_hash: '', payer_id: null, used: 3, spent: 0 }]);
    expect(await sql`select text, payer_id, share_id from ai_question order by text`).toEqual([{ text: 'free', payer_id: null, share_id: null }, { text: 'own', payer_id: accountId, share_id: null }]);
    expect(await sql`select provider, share_nano, last4 from ai_key`).toEqual([{ provider: 'anthropic', share_nano: null, last4: 'WXYZ' }]);
    expect(await sql`select provider, version from ai_consent`).toEqual([{ provider: 'anthropic', version: 2 }]);
    // One row for each payer and month, also for the operator.
    await expect(sql`insert into ai_month (month) values ('2026-12-01')`).rejects.toThrow('ai_month_payer');
    await expect(sql`insert into ai_month (month) values (null)`).rejects.toThrow('null');
    await expect(sql`insert into ai_question (account_id, month, own, reserved) values (${accountId}, '2026-12-01', true, 1)`).rejects.toThrow('check constraint');
  });

  test('each old question is a talk of its own, also one that was deleted', async () => {
    const { sql } = database;
    for (const name of FILES.filter((one) => one < '029')) await cp(join('src/lib/server/migrations', name), join(dir, name));
    await migrate(sql, dir);
    const [account] = await sql`insert into account default values returning id`;
    await sql`insert into ai_question (account_id, month, text, own, reserved, state, ended_at) select ${account!.id}, '2026-12-01', text, false, 1, 'done', now() from unnest(${['first', 'second', null]}::text[]) text`;
    expect(await migrate(sql)).toEqual(['029_ai_talks.sql', '030_ai_workbench.sql', '031_own_ships.sql', '032_listed_fits.sql', '033_abyss_bases.sql', '040_access.sql', '041_ai_language.sql', '042_room_bans.sql', '043_corporation_members.sql', '044_refits.sql', '045_ai_refusals.sql', '046_doctrine_refits.sql']);
    const rows = await sql`select id, talk_id, esf from ai_question`;
    expect(rows).toHaveLength(3);
    for (const { id, talk_id, esf } of rows) expect([talk_id, esf]).toEqual([id, null]);
    await expect(sql`update ai_question set esf = 'x' where text is null`).rejects.toThrow('check constraint');
  });

  test('two processes migrating together apply each file once', async () => {
    const other = connect(database.url);
    try {
      const applied = await Promise.all([migrate(database.sql), migrate(other)]);
      expect(applied.flat().sort()).toEqual(FILES);
    } finally {
      await other.end();
    }
  });

  test('waits for another migration longer than the lock limit of the app', async () => {
    const other = connect(database.url);
    try {
      let running!: Promise<string[]>;
      await other.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(4815162)`;
        running = migrate(database.sql);
        running.catch(() => {});
        await tx`select pg_sleep(6)`;
      });
      expect(await running).toEqual(FILES);
      // The connection goes back with the limit of the app.
      expect((await database.sql`show lock_timeout`)[0]!.lock_timeout).toBe('5s');
    } finally {
      await other.end();
    }
  });

  test('a lost connection gives the error of the migration and frees the connection', async () => {
    await writeFile(join(dir, '001_lost.sql'), 'select pg_terminate_backend(pg_backend_pid());\n');
    const pool = connect(database.url);
    try {
      await expect(migrate(pool, dir)).rejects.toThrow(/001_lost\.sql failed: .*terminat/);
      await writeFile(join(dir, '001_lost.sql'), 'create table found (id int);\n');
      expect(await migrate(pool, dir)).toEqual(['001_lost.sql']);
    } finally {
      await pool.end({ timeout: 2 });
    }
  });

  test('a failing migration leaves nothing behind', async () => {
    await writeFile(join(dir, '001_bad.sql'), 'create table half (id int);\nselect * from missing;\n');
    await expect(migrate(database.sql, dir)).rejects.toThrow(/001_bad\.sql.*missing/);
    const [row] = await database.sql`select to_regclass('half') as half, count(*) as applied from migration`;
    expect(row).toEqual({ half: null, applied: 0 });
    // The lock is free again and the fixed file runs.
    await writeFile(join(dir, '001_bad.sql'), 'create table half (id int);\n');
    expect(await migrate(database.sql, dir)).toEqual(['001_bad.sql']);
  });

  test('a migration that arrives later with a lower number still runs', async () => {
    await writeFile(join(dir, '008_later.sql'), 'create table later (id int);\n');
    await migrate(database.sql, dir);
    await writeFile(join(dir, '005_earlier.sql'), 'create table earlier (id int);\n');
    expect(await migrate(database.sql, dir)).toEqual(['005_earlier.sql']);
    expect(await migrate(database.sql, dir)).toEqual([]);
  });

  test('the affiliation keeps the kinds of data that other migrations have added, and runs when they come later', async () => {
    const source = 'src/lib/server/migrations';
    const late = FILES.filter((name) => name > '020');
    for (const name of FILES.filter((one) => !late.includes(one))) await cp(join(source, name), join(dir, name));
    const add = (kind: string) => `alter table character_data drop constraint character_data_kind_check,
      add constraint character_data_kind_check check (kind in ('skills', 'implants', ${kind}));\n`;
    await writeFile(join(dir, '009_first.sql'), add(`'first'`));
    await migrate(database.sql, dir);
    for (const name of late) await cp(join(source, name), join(dir, name));
    await writeFile(join(dir, '010_late.sql'), 'create table late (id int);\n');
    expect(await migrate(database.sql, dir)).toEqual(['010_late.sql', ...late]);
    const [account] = await database.sql`insert into account default values returning id`;
    await database.sql`insert into character (id, account_id, name, owner_hash) values (1, ${account!.id}, 'x', 'o')`;
    const insert = (kind: string) => database.sql`insert into character_data (character_id, kind, data, expires_at) values (1, ${kind}, 'true', now())`;
    for (const kind of ['skills', 'implants', 'first', 'director']) await insert(kind);
    await expect(insert('roles')).rejects.toThrow(/character_data_kind_check/);
  });

  test.each(['an empty database', 'one that stands at 007 with data'])('the migrations of both parts run on %s, and a fit may come from everywhere', async (which) => {
    const { sql } = database;
    const add = (names: string[]) => Promise.all(names.map((name) => cp(join('src/lib/server/migrations', name), join(dir, name))));
    const known = which === 'an empty database' ? [] : FILES.filter((name) => name < '008');
    await add(known);
    expect(await migrate(sql, dir)).toEqual(known);
    const insert = (origin: string) => sql`insert into fit (account_id, name, ship_type_id, origin) select id, ${origin}, 587, ${origin} from account`;
    if (known.length > 0) {
      const [row] = await sql`insert into account default values returning id`;
      await sql`insert into character (id, account_id, name, owner_hash) values (1, ${row!.id}, 'Pilot', 'o')`;
      await sql`insert into character_data (character_id, kind, data, expires_at) values (1, 'assets', '{}', now())`;
      for (const origin of ['editor', 'text', 'game']) await insert(origin);
    }
    await add(FILES);
    expect(await migrate(sql, dir)).toEqual(FILES.slice(known.length));
    if (known.length === 0) await sql`insert into account default values`;
    else expect([await sql`select from fit`, await sql`select from character_data`, await sql`select from character`].map(({ length }) => length)).toEqual([3, 1, 1]);
    for (const origin of ['editor', 'text', 'game', 'library', 'advisor', 'doctrine']) await insert(origin);
    await expect(insert('other')).rejects.toMatchObject({ code: '23514' });
  });

  test.each([['before', '020_affiliation.sql', '007_stock.sql'], ['after', '007_stock.sql', '020_affiliation.sql']])('the kinds of another migration stay when that ran %s the stock', async (_, first, second) => {
    const { sql } = database;
    const add = (name: string) => cp(`src/lib/server/migrations/${name}`, join(dir, name));
    for (const name of FILES.filter((name) => name < '007')) await add(name);
    await add(first);
    await migrate(sql, dir);
    const [row] = await sql`insert into account default values returning id`;
    await sql`insert into character (id, account_id, name, owner_hash) values (1, ${row!.id}, 'Pilot', 'o')`;
    const store = (kind: string) => sql`insert into character_data (character_id, kind, data, expires_at) values (1, ${kind}, '{}', now())`;
    const [early, late] = first === '020_affiliation.sql' ? [['director'], ['assets', 'clones']] : [['assets', 'clones'], ['director']];
    for (const kind of early) await store(kind);
    await add(second);
    expect(await migrate(sql, dir)).toEqual([second]);
    for (const kind of [...late, 'skills', 'implants']) await store(kind);
    expect(await sql`select from character_data`).toHaveLength(5);
    await expect(store('other')).rejects.toMatchObject({ code: '23514' });
  });

  test('refuses a changed migration that already ran', async () => {
    await writeFile(join(dir, '001_first.sql'), 'create table a (id int);\n');
    await migrate(database.sql, dir);
    await writeFile(join(dir, '001_first.sql'), 'create table a (id bigint);\n');
    await writeFile(join(dir, '002_next.sql'), 'create table b (id int);\n');
    await expect(migrate(database.sql, dir)).rejects.toThrow('001_first.sql');
    const [row] = await database.sql`select to_regclass('b') as b`;
    expect(row).toEqual({ b: null });
  });
});

describe('schema', () => {
  let database: TestDatabase;
  let sql: Sql;
  beforeAll(async () => {
    database = await testDatabase();
    sql = database.sql;
  });
  afterAll(() => database?.drop());

  let nextCharacter = 90_000_000;
  async function account() {
    const main = ++nextCharacter;
    const alt = ++nextCharacter;
    // Account and main character point at each other, so both go into one transaction.
    const id = await sql.begin(async (tx) => {
      const [row] = await tx`insert into account (main_character_id) values (${main}) returning id`;
      for (const character of [main, alt]) {
        await tx`insert into character (id, account_id, name, owner_hash) values (${character}, ${row!.id}, 'Pilot', 'o')`;
      }
      return row!.id as string;
    });
    return { id, main, alt };
  }
  async function fit(accountId: string) {
    const [row] = await sql`
      insert into fit (account_id, name, ship_type_id, origin) values (${accountId}, 'Fit', 587, 'editor') returning id`;
    return row!.id as string;
  }

  test('deleting an account removes its characters and everything below it', async () => {
    const { id, main, alt } = await account();
    const fitId = await fit(id);
    await sql`insert into fit_version (fit_id, number, ship_type_id, esf) values (${fitId}, 1, 587, '{}')`;
    await sql`insert into character_token (character_id, ciphertext, key_id) values (${main}, ${Buffer.from('x')}, 'k1')`;
    await sql`insert into character_data (character_id, kind, data, expires_at) values (${alt}, 'skills', '{}', now())`;
    await sql`insert into session (token_hash, account_id, character_id) values (${Buffer.from(id)}, ${id}, ${alt})`;
    await sql`insert into security_event (account_id, kind) values (${id}, 'login')`;
    // One attempt tied to the account only, one to a character only: each key has to cascade on its own.
    await sql`insert into login_attempt (state_hash, browser_hash, purpose, account_id, expires_at)
      values (${Buffer.from('a')}, ${Buffer.from('b')}, 'link', ${id}, now())`;
    await sql`insert into login_attempt (state_hash, browser_hash, purpose, character_id, expires_at)
      values (${Buffer.from('c')}, ${Buffer.from('b')}, 'scopes', ${alt}, now())`;

    await sql`delete from account where id = ${id}`;

    const [left] = await sql`select
      (select count(*) from character where id in (${main}, ${alt}))
      + (select count(*) from character_token where character_id = ${main})
      + (select count(*) from character_data where character_id = ${alt})
      + (select count(*) from session where account_id = ${id})
      + (select count(*) from login_attempt where state_hash in (${Buffer.from('a')}, ${Buffer.from('c')}))
      + (select count(*) from fit where account_id = ${id})
      + (select count(*) from fit_version where fit_id = ${fitId}) as rows`;
    expect(Number(left!.rows)).toBe(0);
    // Security events outlive the account, without the reference to it.
    const events = await sql`select account_id from security_event where kind = 'login'`;
    expect(events).toEqual([{ account_id: null }]);
  });

  test('refuses a main character of another account at commit', async () => {
    const own = await account();
    const other = await account();
    let updated = false;
    await expect(
      sql.begin(async (tx) => {
        await tx`update account set main_character_id = ${other.alt} where id = ${own.id}`;
        updated = true;
      }),
    ).rejects.toMatchObject({ code: '23503' });
    // The key is deferred, so the statement passes and only the commit fails.
    expect(updated).toBe(true);
  });

  test.each([
    ['a session', (a: Account, character: number) => sql`
      insert into session (token_hash, account_id, character_id)
      values (${Buffer.from(`${a.id} ${character}`)}, ${a.id}, ${character})`],
    ['a login attempt', (a: Account, character: number) => sql`
      insert into login_attempt (state_hash, browser_hash, purpose, account_id, character_id, expires_at)
      values (${Buffer.from(`${a.id} ${character}`)}, ${Buffer.from('b')}, 'scopes', ${a.id}, ${character}, now())`],
  ])('refuses %s with a character of another account', async (_, add) => {
    const own = await account();
    const other = await account();
    await expect(add(own, own.alt)).resolves.toMatchObject({ count: 1 });
    await expect(add(own, other.alt)).rejects.toMatchObject({ code: '23503' });
  });

  test.each([
    ['the main reference', async (a: Account) => a.main],
    ['a session', async (a: Account) => {
      await sql`insert into session (token_hash, account_id, character_id) values (${Buffer.from(a.id)}, ${a.id}, ${a.alt})`;
      return a.alt;
    }],
    ['a login attempt', async (a: Account) => {
      await sql`insert into login_attempt (state_hash, browser_hash, purpose, account_id, character_id, expires_at)
        values (${Buffer.from(a.id)}, ${Buffer.from('b')}, 'scopes', ${a.id}, ${a.alt}, now())`;
      return a.alt;
    }],
  ])('refuses to move a character that %s still points to', async (_, point) => {
    const own = await account();
    const other = await account();
    const character = await point(own);
    await expect(sql`update character set account_id = ${other.id} where id = ${character}`)
      .rejects.toMatchObject({ code: '23503' });
  });

  test('deleting the main character leaves the account without a main', async () => {
    const { id, main, alt } = await account();
    await sql`delete from character where id = ${main}`;
    const [row] = await sql`select main_character_id from account where id = ${id}`;
    expect(row).toEqual({ main_character_id: null });
    expect(await sql`select id from character where account_id = ${id}`).toEqual([{ id: alt }]);
  });

  test.each([
    ['a character name of 201 characters', (n: number, a: Account) => sql`update character set name = ${'ä'.repeat(n)} where id = ${a.main}`, 200],
    ['a fit name of 201 characters', (n: number, a: Account) => sql`update fit set name = ${'ä'.repeat(n)} where account_id = ${a.id}`, 200],
    ['a note of 10001 characters', (n: number, a: Account) => sql`update fit set note = ${'ä'.repeat(n)} where account_id = ${a.id}`, 10_000],
    ['21 tags', (n: number, a: Account) => sql`update fit set tags = ${Array<string>(n).fill('t')} where account_id = ${a.id}`, 20],
    [
      'an esf of 65537 bytes',
      // Two-byte letters, so that counting characters instead of bytes would accept it.
      (n: number, a: Account) => sql`
        insert into fit_version (fit_id, number, ship_type_id, esf)
        select id, ${n}, 587, ${'ä'.repeat(Math.floor(n / 2)) + 'x'.repeat(n % 2)} from fit where account_id = ${a.id}`,
      65_536,
    ],
  ])('rejects %s', async (_, write, limit) => {
    const own = await account();
    await fit(own.id);
    await expect(write(limit, own)).resolves.toMatchObject({ count: 1 });
    await expect(write(limit + 1, own)).rejects.toMatchObject({ code: '23514' });
  });

  test('a fit from the game exists once per account and origin', async () => {
    const { id } = await account();
    const add = (origin: string) => sql`
      insert into fit (account_id, name, ship_type_id, origin, origin_hash) values (${id}, 'Fit', 587, ${origin}, 'h')`;
    await add('game');
    await add('text');
    await add('text');
    await expect(add('game')).rejects.toMatchObject({ code: '23505' });
  });

  test('reads bigint as a number and refuses to lose precision', async () => {
    const [row] = await sql`select 9007199254740991::bigint as id`;
    expect(row).toEqual({ id: Number.MAX_SAFE_INTEGER });
    await expect(sql`select 9007199254740993::bigint as id`).rejects.toThrow(/safe integer/);
  });

  test('the test database listens on 127.0.0.1 only', async () => {
    expect(await sql`show listen_addresses`).toEqual([{ listen_addresses: '127.0.0.1' }]);
  });
});

type Account = { id: string; main: number; alt: number };

test('health is 503 without a database and says nothing else', async () => {
  const app = await startApp({ DATABASE_URL: 'postgres://fitsune:hunter2@127.0.0.1:1/test' });
  try {
    const response = await fetch(app.url + '/health');
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('{"status":"unavailable"}');
    expect(app.stderr()).toContain('database unreachable');
    expect(app.stderr()).not.toMatch(/hunter2|postgres:\/\//);
  } finally {
    await app.stop();
  }
});
