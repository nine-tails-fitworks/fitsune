// A copy of what nobody can load again, in one file. Without pg_dump, which embedded-postgres does not have.
// The file: a line of JSON (Head), for each table its rows as COPY writes them and a line with \., then the checksum.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { connect, type Query, type Sql } from './db.ts';
import { errorCode } from './log.ts';
import { seal } from './seal.ts';

/**
 * What a backup has. Nothing ever leaves this list, not even a table that a migration drops: older files still have it. A
 * table on neither list, perhaps of a newer Fitsune, is saved too, but only one that has it here can restore it. A test
 * fails until a new table is on one of them.
 */
export const KEPT: readonly string[] = [
  'account', 'character', 'character_token', 'security_event',
  'access_setting', 'access_entry',
  'fit', 'fit_version', 'fit_link', 'shopping_list', 'shopping_item',
  // Which structures a player has chosen and may trade in.
  'market_place', 'structure_access',
  'ai_consent', 'ai_key', 'ai_month', 'ai_notice', 'ai_owner', 'ai_question', 'ai_reached', 'ai_refusal', 'ai_share', 'ai_share_log', 'ai_used',
  'eve_group', 'room', 'membership', 'appointment', 'room_log', 'room_ended', 'invitation', 'room_ban', 'room_guest', 'circle_seen', 'room_declined',
  'doctrine', 'doctrine_version', 'doctrine_position', 'doctrine_fit', 'doctrine_refit', 'readiness_asked',
  // Has the switch "Laufend aktuell halten". Its days are missing afterwards and load again as after a pause.
  'library_archive',
];

/** What comes again from EVE, zKillboard or YouTube, what follows from that, and logins. */
export const OMITTED: readonly string[] = [
  'session', 'login_attempt',
  // Skills, implants, clones, assets and what hangs on them. They go together: a row of the first without its assets would
  // say that somebody owns nothing.
  'character_data', 'asset', 'built_ship', 'own_ship', 'place_name', 'readiness',
  'market_orders', 'structure_market', 'structure_order', 'packaged_volume', 'type_price',
  // Also which videos and days were read: with these alone the finds in them would never come back.
  'library_fit', 'library_sighting', 'library_price', 'library_day', 'npc_seen', 'library_video', 'library_youtube',
];

const Head = z.strictObject({
  fitsune: z.literal(1),
  // Which EVE: tokens of the real one never meet the fake one.
  kind: z.enum(['echt', 'attrappe']),
  reason: z.enum(['tag', 'hand', 'migration']),
  made: z.iso.datetime(),
  migrations: z.array(z.strictObject({ name: z.string(), sha256: z.string() })),
  tables: z.array(
    z.strictObject({
      name: z.string(),
      columns: z.array(z.string()).min(1),
      rows: z.int().min(0),
      /** The sequence behind a column that counts by itself. */
      sequence: z.strictObject({ column: z.string(), last: z.string().regex(/^\d+$/), called: z.boolean() }).nullable(),
    }),
  ),
});
export type Head = z.infer<typeof Head>;
type Table = Head['tables'][number];

const TABLE_END = '\\.\n';
const DAY = 86_400_000;
const NAME = /^fitsune-(echt|attrappe)-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z-(tag|hand|migration)\.sicherung(\.tmp)?$/;

export type BackupFile = { name: string; path: string; kind: Head['kind']; reason: Head['reason']; made: Date; partial: boolean };

/** Where backups go, the wanted folder first. */
export const backupDirs = (env: Record<string, string | undefined> = process.env): string[] => [
  ...(env.BACKUP_DIR?.trim() ? [env.BACKUP_DIR.trim()] : []),
  join(env.DATA_DIR || 'data', 'sicherung'),
];

/** What the name of a backup says, or nothing when it is not one of ours. */
function parseName(name: string): Omit<BackupFile, 'path'> | undefined {
  const [, kind, day, h, m, s, ms, reason, partial] = NAME.exec(name) ?? [];
  const made = new Date(`${day}T${h}:${m}:${s}.${ms}Z`);
  if (Number.isNaN(made.getTime())) return undefined;
  return { name, kind: kind as Head['kind'], reason: reason as Head['reason'], made, partial: partial !== undefined };
}

/** The files in there that have a name of ours, newest first. */
export async function backupsIn(dir: string): Promise<BackupFile[]> {
  const names = await readdir(dir).catch(() => []);
  return names
    .flatMap((name) => {
      const parsed = parseName(name);
      return parsed ? [{ ...parsed, path: join(dir, name) }] : [];
    })
    .sort((a, b) => b.made.getTime() - a.made.getTime());
}

/** `good`: whole, and with an account in it. `state`: the migrations it has. */
type Checked = BackupFile & { good: boolean; state: string };

/**
 * Of the files of one EVE in one folder the ones to delete: they stay 7 days, then one for each week until 4 weeks are over,
 * and the ones from before the last 3 migrations. `all` are those of all folders: older ones go only when a good one has
 * been there for a week. A new database must not push out the only files that have something in them.
 */
export function outdated<T extends Checked>(files: T[], now: Date, all: Checked[] = files): T[] {
  const age = ({ made }: BackupFile) => now.getTime() - made.getTime();
  const isReplaced = all.some((file) => file.good && age(file) >= 7 * DAY && age(file) < 28 * DAY);
  const weeks = new Set<number>();
  const states = new Set<string>();
  return files
    .toSorted((a, b) => b.made.getTime() - a.made.getTime())
    .filter((file) => {
      if (file.partial) return age(file) > DAY;
      // Longer than that nobody who has deleted the account should stay in here.
      if (age(file) >= 28 * DAY) return isReplaced;
      // It must not count for a good one.
      if (!file.good) return false;
      if (file.reason === 'migration') {
        // Every try of one that fails has written a file of the same state.
        if (states.has(file.state) || states.size === 3) return true;
        states.add(file.state);
        return false;
      }
      if (age(file) < 7 * DAY) return false;
      const week = Math.floor(file.made.getTime() / (7 * DAY));
      if (weeks.has(week)) return true;
      weeks.add(week);
      return false;
    });
}

const isWhole = (path: string) => readBackup(path).then(() => true, () => false);

async function checked(dir: string, kind: Head['kind']): Promise<Checked[]> {
  const files = [];
  for (const file of await backupsIn(dir)) {
    if (file.kind !== kind) continue;
    const head = file.partial ? null : await readBackup(file.path).catch(() => null);
    const accounts = head?.tables.find(({ name }) => name === 'account')?.rows ?? 0;
    files.push({ ...file, good: accounts > 0, state: `${head?.migrations.map(({ name }) => name)}` });
  }
  return files;
}

/**
 * Writes a backup into the first of these folders that works, then deletes old ones. `note` says what the player should
 * know about it. The one of the day ('tag') is written once a day and not of a database without an account: null then.
 */
export async function backUp(sql: Sql, reason: Head['reason'], dirs = backupDirs()): Promise<{ path: string; note: string | null } | null> {
  const [folder] = await sql<{ data_directory: string }[]>`show data_directory`.catch(() => []);
  const kind = folder && basename(folder.data_directory) === 'postgres-attrappe' ? 'attrappe' : 'echt';
  // After a reset or a lost folder empty ones would push out those with something in them.
  if (reason === 'tag' && (await sql`select from account limit 1`).length === 0) return null;
  const strange = (await tablesOf(sql)).filter((name) => !KEPT.includes(name));
  const notes = strange.map((name) => `Die Tabelle ${name} kennt dieses Fitsune nicht, vielleicht ist sie von einer neueren Fassung. Sie ist mit gesichert, aber zurückspielen kann sie nur eine Fassung, die sie kennt.`);
  const failed: string[] = [];
  for (const [i, dir] of dirs.entries()) {
    let path: string;
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      if (reason === 'tag' && (await hasToday(dir, kind))) return null;
      path = await write(sql, dir, { kind, reason });
    } catch (error) {
      failed.push(`${dir}: ${(error as Error).message}`);
      if (i === dirs.length - 1) {
        throw new Error(`Die Sicherung ließ sich nicht schreiben.\n${failed.join('\n')}\nSieh nach, ob es den Ordner gibt und dort noch Platz ist, und versuche es noch einmal.`, { cause: error });
      }
      notes.push(`In ${dir} (BACKUP_DIR) ging es gerade nicht: ${errorCode(error)}. Die Sicherung liegt deshalb im Datenordner.`);
      continue;
    }
    try {
      const files = await Promise.all(dirs.map((each) => checked(each, kind)));
      for (const some of files) for (const old of outdated(some, new Date(), files.flat())) await rm(old.path, { force: true });
    } catch (error) {
      notes.push(`Alte Sicherungen ließen sich nicht löschen: ${errorCode(error)}.`);
    }
    return { path, note: notes.join('\n') || null };
  }
  throw new Error('No folder for backups');
}

/** The same with a line in the terminal, and with the sealed copies for another computer. */
export async function backUpAndSay(sql: Sql, reason: Head['reason']): Promise<void> {
  const done = await backUp(sql, reason);
  if (done) console.log(`Sicherung geschrieben: ${done.path}${done.note ? `\nHinweis: ${done.note}` : ''}`);
  // Also when nothing was written, for one that failed last time.
  await sealBackups();
}

export const SEALED = '.versiegelt';
/** When the backup in a sealed copy was made, or nothing for a name that is not one of ours. */
export const sealedMade = (name: string): Date | undefined => (name.endsWith(SEALED) ? parseName(name.slice(0, -SEALED.length))?.made : undefined);
const sealedDir = (env: Record<string, string | undefined>) => env.BACKUP_SEALED_DIR?.trim() || join(env.DATA_DIR || 'data', 'versiegelt');

/**
 * With BACKUP_PUBLIC_KEY every backup gets a copy that only the private key opens. Those may go to another computer. A copy
 * outlives its backup when that is lost, but goes after 4 weeks under the same condition as the backups, see `outdated`.
 */
export async function sealBackups(env: Record<string, string | undefined> = process.env): Promise<void> {
  const key = env.BACKUP_PUBLIC_KEY?.trim();
  if (!key) return;
  const dir = sealedDir(env);
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const there = new Set(await readdir(dir));
    const files = (await Promise.all(backupDirs(env).map(backupsIn))).flat().filter(({ partial }) => !partial);
    for (const { name, path } of files) if (!there.has(name + SEALED)) await seal(path, join(dir, name + SEALED), key);
    const age = (made: Date) => Date.now() - made.getTime();
    if (!files.some(({ made }) => age(made) >= 7 * DAY && age(made) < 28 * DAY)) return;
    for (const name of there) {
      const day = name.endsWith(SEALED) ? NAME.exec(name.slice(0, -SEALED.length))?.[2] : undefined;
      if (day && age(new Date(day)) >= 28 * DAY && !files.some((file) => file.name + SEALED === name)) await rm(join(dir, name), { force: true });
    }
  } catch (cause) {
    throw new Error(`Die versiegelte Kopie der Sicherung ließ sich nicht schreiben: ${(cause as Error).message}`, { cause });
  }
}

const OVERDUE_MS = 26 * 3_600_000;

/** Whether the backup of the day has failed to come, or its sealed copy. Without an account there is none. */
export async function isBackupOverdue(sql: Query, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  const [row] = await sql<{ since: Date | null }[]>`select min(created_at) as since from account`;
  if (!row?.since || Date.now() - row.since.getTime() < OVERDUE_MS) return false;
  const isRecent = (made: Date) => Date.now() - made.getTime() < OVERDUE_MS;
  const files = (await Promise.all(backupDirs(env).map(backupsIn))).flat();
  if (!files.some(({ partial, made }) => !partial && isRecent(made))) return true;
  if (!env.BACKUP_PUBLIC_KEY?.trim()) return false;
  const copies = await readdir(sealedDir(env)).catch((): string[] => []);
  return !files.some(({ name, made }) => isRecent(made) && copies.includes(name + SEALED));
}

/** One backup for each day this runs. Looks every hour, so that a day that begins meanwhile and one that failed get theirs. */
export async function backUpDaily(url: string, signal: AbortSignal): Promise<void> {
  while (!signal.aborted) {
    const sql = connect(url);
    try {
      await backUpAndSay(sql, 'tag');
    } catch (error) {
      // Ending Fitsune also ends the database under it.
      if (!signal.aborted) console.error(`\nACHTUNG: Die tägliche Sicherung ist fehlgeschlagen: ${(error as Error).message}\nFitsune läuft weiter und versucht es in einer Stunde noch einmal.\n`);
    } finally {
      await sql.end({ timeout: 1 });
    }
    // Rejects only for the signal.
    await sleep(3_600_000, undefined, { signal }).catch(() => {});
  }
}

/** For `migrate`: an error says that the migration has not run. */
export const backUpBeforeMigration = (sql: Sql) =>
  backUpAndSay(sql, 'migration').catch((cause: Error) => {
    throw new Error(`Die Sicherung vor der Änderung der Datenbank ist fehlgeschlagen, deshalb wurde nichts geändert: ${cause.message}`, { cause });
  });

async function hasToday(dir: string, kind: Head['kind']): Promise<boolean> {
  const today = new Date().toDateString();
  for (const file of await backupsIn(dir)) {
    if (file.kind !== kind || file.partial || file.reason === 'migration' || file.made.toDateString() !== today) continue;
    if (await isWhole(file.path)) return true;
  }
  return false;
}

const tablesOf = async (sql: Query) =>
  (await sql<{ name: string }[]>`
    select relname as name from pg_class where relkind = 'r' and relnamespace = current_schema()::regnamespace
      and relname <> 'migration' and relname <> all(${[...OMITTED]}) order by relname`).map(({ name }) => name);

const columnsOf = (sql: Query, table: string) =>
  sql<{ name: string; sequence: string | null }[]>`
    select attname as name, pg_get_serial_sequence(quote_ident(${table}), attname) as sequence from pg_attribute
    where attrelid = to_regclass(quote_ident(${table})) and attnum > 0 and not attisdropped and attgenerated = '' order by attnum`;

/** So that text means the same when it is written and when it is read, whatever the server is set to. */
const plainText = (tx: Query) => tx`select set_config('datestyle', 'ISO, YMD', true), set_config('timezone', 'UTC', true), set_config('extra_float_digits', '1', true)`;

async function write(sql: Sql, dir: string, { kind, reason }: Pick<Head, 'kind' | 'reason'>): Promise<string> {
  const made = new Date().toISOString();
  const path = join(dir, `fitsune-${kind}-${made.replaceAll(/[:.]/g, '-')}-${reason}.sicherung`);
  const temporary = `${path}.tmp`;
  const names = await tablesOf(sql);
  // On Windows the mode says nothing, and the file has the rights of its folder.
  const file = await open(temporary, 'wx', 0o600);
  try {
    try {
      const hash = createHash('sha256');
      const put = async (data: Buffer | string) => {
        hash.update(data);
        await file.writeFile(data);
      };
      await sql.begin('isolation level repeatable read read only', async (tx) => {
        // Before the first query, which takes the snapshot: afterwards no migration can change these tables any more.
        for (const name of names) await tx`lock table ${tx(name)} in access share mode`;
        await plainText(tx);
        const migrations = await tx<Head['migrations']>`select name, sha256 from migration order by name`;
        if (`${await tablesOf(tx)}` !== `${names}`) throw new Error('Die Datenbank wurde gerade umgebaut. Versuche es noch einmal.');
        const tables: Table[] = [];
        for (const name of names) {
          const columns = await columnsOf(tx, name);
          const [count] = await tx<{ rows: number }[]>`select count(*) as rows from ${tx(name)}`;
          const counting = columns.find(({ sequence }) => sequence !== null);
          let sequence: Table['sequence'] = null;
          if (counting) {
            // The name comes quoted from the catalogue.
            const [row] = await tx<{ last: string; called: boolean }[]>`select last_value::text as last, is_called as called from ${tx.unsafe(counting.sequence!)}`;
            sequence = { column: counting.name, ...row! };
          }
          tables.push({ name, columns: columns.map((column) => column.name), rows: count!.rows, sequence });
        }
        await put(`${JSON.stringify({ fitsune: 1, kind, reason, made, migrations: [...migrations], tables } satisfies Head)}\n`);
        for (const { name, columns } of tables) {
          for await (const row of await tx`copy ${tx(name)} (${tx(columns)}) to stdout`.readable()) await put(row);
          await put(TABLE_END);
        }
      });
      await file.writeFile(`sha256 ${hash.digest('hex')}\n`);
      // This computer has left files full of zeros behind: the name comes only when the content is on the disk.
      await file.sync();
    } finally {
      await file.close();
    }
    await readBackup(temporary);
    await rename(temporary, path);
    return path;
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

/** By the byte: readline would also cut at characters that COPY leaves as they are. */
async function* linesOf(path: string): AsyncGenerator<Buffer, undefined> {
  let parts: Buffer[] = [];
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    let start = 0;
    for (let end; (end = chunk.indexOf(10, start)) !== -1; start = end + 1) {
      yield Buffer.concat([...parts, chunk.subarray(start, end + 1)]);
      parts = [];
    }
    parts.push(chunk.subarray(start));
  }
  const rest = Buffer.concat(parts);
  if (rest.length > 0) yield rest;
}

/**
 * Reads the whole file and gives its head. Throws when anything in it is not as it was written, and that is only known at
 * the end: what `take` does with the rows has to be undone then.
 */
export async function readBackup(path: string, take?: (table: Table, rows: AsyncIterable<Buffer>) => Promise<void>): Promise<Head> {
  const broken = () => new Error(`Die Sicherung ${path} ist beschädigt oder nicht von Fitsune. Nimm eine andere.`);
  const lines = linesOf(path);
  const hash = createHash('sha256');
  const next = async () => {
    const { value } = await lines.next();
    if (!value) throw broken();
    return value;
  };
  try {
    const first = await next();
    hash.update(first);
    let head: Head;
    try {
      head = Head.parse(JSON.parse(first.toString()));
    } catch {
      throw broken();
    }
    for (const table of head.tables) {
      let count = 0;
      async function* rows() {
        for (;;) {
          const line = await next();
          hash.update(line);
          if (line.equals(Buffer.from(TABLE_END))) return;
          count++;
          yield line;
        }
      }
      if (take) await take(table, rows());
      else for await (const _ of rows());
      if (count !== table.rows) throw broken();
    }
    if ((await next()).toString() !== `sha256 ${hash.digest('hex')}\n` || !(await lines.next()).done) throw broken();
    return head;
  } finally {
    // Closes the file, also after an error.
    await lines.return(undefined);
  }
}

/**
 * Puts the rows of a backup into a database that has exactly the migrations of the backup. All of them or none. Gives the
 * tables it has left out, because this version does not know them.
 */
export async function loadBackup(sql: Sql, path: string): Promise<Table[]> {
  return sql.begin(async (tx) => {
    const skipped: Table[] = [];
    await plainText(tx);
    // Tables point at each other in circles. Added again afterwards, the references are checked for every row.
    const references = await tx<{ table: string; name: string; rule: string }[]>`
      select relname as "table", conname as name, pg_get_constraintdef(pg_constraint.oid) as rule from pg_constraint
      join pg_class on pg_class.oid = conrelid where contype = 'f' and connamespace = current_schema()::regnamespace order by pg_constraint.oid`;
    for (const { table, name } of references) await tx`alter table ${tx(table)} drop constraint ${tx(name)}`;
    const { tables } = await readBackup(path, async (table, rows) => {
      const { name, columns, sequence } = table;
      const known = KEPT.includes(name) ? (await columnsOf(tx, name)).map((column) => column.name) : [];
      if (known.length === 0) {
        skipped.push(table);
        for await (const _ of rows);
        return;
      }
      if (`${known.toSorted()}` !== `${columns.toSorted()}` || (sequence && !known.includes(sequence.column))) {
        throw new Error(`Die Tabelle ${name} in der Sicherung passt nicht zu diesem Fitsune.`);
      }
      // A migration may have put rows of its own there.
      await tx`truncate ${tx(name)}`;
      await pipeline(Readable.from(rows), await tx`copy ${tx(name)} (${tx(columns)}) from stdin`.writable());
      if (sequence) await tx`select setval(pg_get_serial_sequence(quote_ident(${name}), ${sequence.column}), ${sequence.last}::bigint, ${sequence.called})`;
    });
    for (const { table, name, rule } of references) await tx`alter table ${tx(table)} add constraint ${tx(name)} ${tx.unsafe(rule)}`;
    for (const { name, rows } of tables.filter((table) => !skipped.some((one) => one.name === table.name))) {
      const [count] = await tx<{ rows: number }[]>`select count(*) as rows from ${tx(name)}`;
      if (count!.rows !== rows) throw new Error(`Von der Tabelle ${name} kamen ${count!.rows} statt ${rows} Zeilen an.`);
    }
    return skipped;
  });
}
