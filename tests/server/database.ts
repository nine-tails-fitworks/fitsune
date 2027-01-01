import { randomBytes } from 'node:crypto';
import { inject } from 'vitest';
import { connect, type Sql } from '../../src/lib/server/db.ts';

export type TestDatabase = { url: string; sql: Sql; drop(): Promise<void> };

/** The full contents of all tables, every row as JSON, in a fixed order. */
export async function contents(sql: Sql): Promise<Record<string, Record<string, unknown>[]>> {
  const tables = await sql<{ name: string }[]>`
    select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`;
  return Object.fromEntries(
    await Promise.all(
      tables.map(async ({ name }) => {
        const rows = await sql<{ row: Record<string, unknown> }[]>`select to_jsonb(t) as row from ${sql(name)} t order by t::text`;
        return [name, rows.map(({ row }) => row)] as const;
      }),
    ),
  );
}

/** A database of its own, migrated unless another template is named (template1 is empty). */
export async function testDatabase(template = 'fitsune_template'): Promise<TestDatabase> {
  const name = `t_${randomBytes(8).toString('hex')}`;
  const url = new URL(inject('databaseUrl'));
  const admin = async (query: (sql: Sql) => PromiseLike<unknown>) => {
    const sql = connect(inject('databaseUrl'));
    try {
      await query(sql);
    } finally {
      await sql.end();
    }
  };
  await admin((sql) => sql`create database ${sql(name)} template ${sql(template)}`);
  url.pathname = `/${name}`;
  const sql = connect(url.href);
  return {
    url: url.href,
    sql,
    async drop() {
      await sql.end();
      await admin((sql) => sql`drop database ${sql(name)} with (force)`);
    },
  };
}
