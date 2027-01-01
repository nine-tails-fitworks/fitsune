import { AsyncLocalStorage } from 'node:async_hooks';
import postgres from 'postgres';

export type Sql = postgres.Sql<{ bigint: number }>;
/** For queries that run alone or as part of a transaction. */
export type Query = postgres.ISql<{ bigint: number }>;
/** A part of a query, for another one. */
export type Piece = postgres.PendingQuery<postgres.Row[]>;

const CONNECTIONS = 10;
/** Changes wait for locks, and refreshes of tokens for EVE, with a connection in the hand. These are never theirs. */
const FOR_READING = 4;

export function connect(url: string, max = CONNECTIONS): Sql {
  return postgres(url, {
    max,
    connect_timeout: 5,
    // No request waits longer for a lock while it holds one of the few connections, for example while EVE hangs.
    connection: { lock_timeout: 5000 },
    // Notices would go to stdout, past the log.
    onnotice: () => {},
    // EVE ids fit into a number. Anything that does not must not be rounded.
    types: { bigint: { to: 20, from: [20], serialize: String, parse: toSafeInteger } },
  });
}

/**
 * Runs `run` while holding the lock of this name, or gives 'busy' at once. The lock lives in a transaction of its own
 * connection, so it ends with the process. When that connection is lost, `lost` aborts and the call fails, but only
 * after `run` has stopped.
 */
export async function withLock<T>(sql: Sql, name: string, run: (lost: AbortSignal) => Promise<T>): Promise<T | 'busy'> {
  const lost = new AbortController();
  let running: Promise<T> | undefined;
  try {
    return (await sql.begin(async (tx) => {
      // The form with two numbers, so that it never meets the locks on character ids.
      const [row] = await tx<{ free: boolean }[]>`select pg_try_advisory_xact_lock(hashtext('fitsune'), hashtext(${name})) as free`;
      if (!row!.free) return 'busy';
      running = run(lost.signal);
      return running;
    })) as T | 'busy';
  } catch (error) {
    lost.abort(error);
    await running?.catch(() => {});
    throw error;
  }
}

/** PostgreSQL gave up waiting for a lock, or two waited for each other and it ended this one. Nothing was written, and later it works. */
export const isLockTimeout = (error: unknown) => ['55P03', '40P01'].includes((error as { code?: string } | null)?.code ?? '');

let pools: { reading: Sql; changing: Sql } | undefined;
const changing = new AsyncLocalStorage<true>();

/** The connections of this process. Inside `asChange` those for changes, otherwise those for reading. */
export function getDb(): Sql {
  const url = process.env.DATABASE_URL!;
  pools ??= { reading: connect(url, FOR_READING), changing: connect(url, CONNECTIONS - FOR_READING) };
  return changing.getStore() ? pools.changing : pools.reading;
}

/** Ends the connections of this process for good. Open ones would keep it alive. */
export async function closeDb(): Promise<void> {
  await Promise.all([pools?.reading.end({ timeout: 5 }), pools?.changing.end({ timeout: 5 })]);
}

/** Runs a request that changes something. */
export const asChange = <T>(run: () => T): T => changing.run(true, run);

/** For work that goes on after the request that changes something, and mostly reads. */
export const asReading = <T>(run: () => T): T => changing.exit(run);

/** For what can wait with a connection in the hand although the request only reads, such as a refresh of a token. */
export const forChanges = (sql: Sql): Sql => (sql === pools?.reading ? pools.changing : sql);

function toSafeInteger(text: string): number {
  const value = Number(text);
  if (!Number.isSafeInteger(value)) throw new RangeError('A bigint from the database is not a safe integer');
  return value;
}
