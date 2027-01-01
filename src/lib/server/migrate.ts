// Brings the database schema up to date: node src/lib/server/migrate.ts
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { backUpBeforeMigration } from './backup.ts';
import { connect, type Query, type Sql } from './db.ts';

// Relative to the project folder: the built server does not contain the files.
const MIGRATIONS = 'src/lib/server/migrations';
// Any fixed number, the same in every process of this app.
const LOCK = 4_815_162;

/** The .sql files in name order. */
export async function readMigrations(dir = MIGRATIONS) {
  const names = (await readdir(dir)).filter((file) => file.endsWith('.sql')).sort();
  return Promise.all(
    names.map(async (name) => {
      const text = await readFile(join(dir, name), 'utf8');
      return { name, text, sha256: createHash('sha256').update(text).digest('hex') };
    }),
  );
}

/** Throws when a backup with these migrations is of a newer or a changed Fitsune. */
export async function refuseStrange(migrations: { name: string; sha256: string }[]): Promise<void> {
  const ours = new Map((await readMigrations()).map(({ name, sha256 }) => [name, sha256]));
  for (const { name, sha256 } of migrations) {
    if (!ours.has(name)) throw new Error(`Die Sicherung ist von einem neueren Fitsune (${name} fehlt hier). Hole zuerst die neueste Fassung.`);
    if (ours.get(name) !== sha256) throw new Error(`Die Sicherung passt nicht zu diesem Fitsune: ${name} ist hier anders.`);
  }
}

export class NewerDatabase extends Error {}

/** Throws when this database has a migration that is not here: older code would write into tables it does not know. */
export async function refuseNewer(sql: Query): Promise<void> {
  const ours = new Set((await readdir(MIGRATIONS)).filter((file) => file.endsWith('.sql')));
  const strange = (await sql<{ name: string }[]>`select name from migration order by name`).find(({ name }) => !ours.has(name));
  if (!strange) return;
  throw new NewerDatabase(
    `Diese Datenbank ist von einem neueren Fitsune (${strange.name} fehlt hier). Geändert ist nichts. Nimm wieder die neuere Fassung, ` +
      'oder spiele die Sicherung mit „migration“ im Namen zurück, die vor dem Umbau entstanden ist: siehe docs/betrieb/README.md.',
  );
}

/**
 * Applies the pending .sql files in name order, each in its own transaction. Returns their names. `before` runs before the
 * first one that changes a database that is in use, and when it fails, nothing is changed. `only` leaves out all others.
 */
export async function migrate(sql: Sql, dir = MIGRATIONS, { before, only }: { before?: () => Promise<void>; only?: string[] } = {}): Promise<string[]> {
  const db = await sql.reserve();
  try {
    // Waiting for another migration is wanted here, however long it takes.
    await db`set lock_timeout = 0`;
    await db`select pg_advisory_lock(${LOCK})`;
    try {
      await db`create table if not exists migration (
        name text primary key, sha256 text not null, applied_at timestamptz not null default now())`;
      // Another folder is only given in tests, and holds only some.
      if (dir === MIGRATIONS) await refuseNewer(db);
      const done = new Map((await db`select name, sha256 from migration`).map((row) => [row.name, row.sha256]));
      const applied: string[] = [];
      for (const { name, text, sha256 } of await readMigrations(dir)) {
        if (only && !only.includes(name)) continue;
        if (done.has(name)) {
          if (done.get(name) !== sha256) throw new Error(`The migration ${name} was changed after it ran`);
          continue;
        }
        if (done.size > 0 && applied.length === 0) await before?.();
        await db`begin`;
        try {
          await db.unsafe(text);
          await db`insert into migration (name, sha256) values (${name}, ${sha256})`;
          await db`commit`;
        } catch (cause) {
          // A broken connection cannot roll back, and its error would hide the one of the migration.
          await db`rollback`.catch(() => {});
          throw new Error(`The migration ${name} failed: ${(cause as Error).message}`, { cause });
        }
        applied.push(name);
      }
      return applied;
    } finally {
      // Fails only with the connection, and then the lock is gone with it.
      await db`select pg_advisory_unlock(${LOCK})`.catch(() => {});
    }
  } finally {
    await db`reset lock_timeout`.catch(() => {});
    db.release();
  }
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  // Without it postgres.js would silently use a local default database.
  if (!url) throw new Error('Missing setting: DATABASE_URL');
  const sql = connect(url);
  try {
    const applied = await migrate(sql, undefined, { before: () => backUpBeforeMigration(sql) });
    console.log(applied.length ? `applied ${applied.join(', ')}` : 'nothing to apply');
  } finally {
    await sql.end();
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    // The message only: the error object can carry the connection string.
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
