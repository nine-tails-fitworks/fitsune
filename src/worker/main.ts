// Keeps the game data current, fills the library of fits and deletes old data: node src/worker/main.ts
import { setTimeout as sleep } from 'node:timers/promises';
import { endRefused } from '../lib/server/access.ts';
import { alert, watchErrors } from '../lib/server/alert.ts';
import { isBackupOverdue } from '../lib/server/backup.ts';
import { cleanUp } from '../lib/server/cleanup.ts';
import { getConfig } from '../lib/server/config.ts';
import { connect, withLock } from '../lib/server/db.ts';
import { runLibrary, untilWish } from '../lib/server/library/archive.ts';
import { updatePrices } from '../lib/server/library/estimate.ts';
import { ALIVE_EVERY_MS, lastWish, sayAlive } from '../lib/server/library/work.ts';
import { runVideos } from '../lib/server/library/youtube.ts';
import { errorCode, log } from '../lib/server/log.ts';
import { NewerDatabase, refuseNewer } from '../lib/server/migrate.ts';
import { checkMembers, members } from '../lib/server/rooms/affiliation.ts';
import { joinSome } from '../lib/server/rooms/rooms.ts';
import { SDE_LOCK, updateSde, type UpdateResult } from './sde-update.ts';

const HOUR = 3_600_000;
const UPDATE_PAUSE = 6 * HOUR;
const RETRY_PAUSE = 10 * 60_000;
/** Each run of the affiliation finds at least one character that EVE does not know. With 40 among 1000 that is under 4 hours. */
const CHECK_PAUSE = 5 * 60_000;
/** So long it takes on average until a further character of a player takes part in the group of its corporation. */
const JOIN_MS = 2 * HOUR;

type Options = { signal: AbortSignal } & Pick<Parameters<typeof updateSde>[0], 'fetch' | 'check' | 'keys'>;

/** An update without a result is tried again soon. A verdict on a package counts as a finished run. */
export const pauseAfter = (result: UpdateResult | 'busy') =>
  result === 'busy' || (result.status === 'rejected' && !result.final) ? RETRY_PAUSE : UPDATE_PAUSE;

/** A check that did not reach everybody goes on soon. */
export const pauseAfterCheck = (report: { failed: number } | 'busy') => (report === 'busy' || report.failed ? CHECK_PAUSE : HOUR);

/** Runs all jobs at once and then on their schedule, until the signal. */
export async function runWorker({ signal, ...update }: Options): Promise<void> {
  const { databaseUrl, dataDir } = getConfig();
  const sql = connect(databaseUrl);
  watchErrors();
  try {
    // Any other problem of the database is up to the jobs, which try again.
    await refuseNewer(sql).catch((error: unknown) => {
      if (error instanceof NewerDatabase) throw error;
    });
    await Promise.all([
      repeat('sde update', RETRY_PAUSE, signal, async () => {
        const result = await withLock(sql, SDE_LOCK, (lost) =>
          updateSde({
            ...update,
            dataDir,
            major: 14,
            signal: AbortSignal.any([signal, lost]),
            // At once: the job can still fail after this, for example when the lock connection dies.
            onSwitch: (version) => log('info', 'sde update', { status: 'updated', version }),
          }),
        );
        if (result === 'busy') {
          log('info', 'job skipped', { job: 'sde update' });
          return pauseAfter(result);
        }
        // A stop explains a rejection. A switch is logged above.
        if (!signal.aborted && result.status !== 'updated') {
          const level = result.status === 'rejected' ? 'error' : result.status === 'major_available' ? 'warn' : 'info';
          log(level, 'sde update', result);
          if (result.status === 'rejected' && result.final) await alert('game data');
        }
        return pauseAfter(result);
      }),
      // The page of the library says when nobody is there to load days.
      repeat('sign of life', 4 * ALIVE_EVERY_MS, signal, async () => {
        await sayAlive(sql);
        return ALIVE_EVERY_MS;
      }),
      repeat('library', RETRY_PAUSE, signal, async () => {
        const wish = await lastWish(sql);
        const pause = await withLock(sql, 'library', (lost) => runLibrary(sql, AbortSignal.any([signal, lost])));
        if (pause === 'busy') log('info', 'job skipped', { job: 'library' });
        // Whoever presses the button waits for it.
        await untilWish(sql, wish, pause === 'busy' ? RETRY_PAUSE : pause, signal);
        return 0;
      }),
      repeat('videos', RETRY_PAUSE, signal, async () => {
        const pause = await withLock(sql, 'videos', (lost) => runVideos(sql, AbortSignal.any([signal, lost])));
        if (pause !== 'busy') return pause;
        log('info', 'job skipped', { job: 'videos' });
        return RETRY_PAUSE;
      }),
      repeat('prices', HOUR, signal, async () => {
        const pause = await withLock(sql, 'prices', () => updatePrices(sql));
        if (pause !== 'busy') return pause;
        log('info', 'job skipped', { job: 'prices' });
        return HOUR;
      }),
      repeat('cleanup', HOUR, signal, async () => {
        const report = await withLock(sql, 'cleanup', async (lost) => {
          // The clock that wrote the times: a wrong clock on this host must not delete accounts.
          const [row] = await sql<{ now: Date }[]>`select now() as now`;
          // A database clock that is far off would make every account look inactive.
          const skipAccounts = Math.abs(row!.now.getTime() - Date.now()) > 24 * HOUR;
          if (skipAccounts) log('error', 'account steps skipped', { reason: 'database and host clock differ by more than a day' });
          return cleanUp(sql, row!.now, { signal: AbortSignal.any([signal, lost]), skipAccounts });
        });
        if (report === 'busy') log('info', 'job skipped', { job: 'cleanup' });
        else log(report.failed || report.notRevoked ? 'warn' : 'info', 'cleanup', report);
        return HOUR;
      }),
      repeat('backup check', HOUR, signal, async () => {
        // Not before the one of today had time to be written.
        await sleep(HOUR, undefined, { signal }).catch(() => {});
        if (!signal.aborted && (await isBackupOverdue(sql))) {
          log('warn', 'backup overdue');
          await alert('backup');
        }
        return 0;
      }),
      repeat('affiliation', CHECK_PAUSE, signal, async () => {
        const report = await withLock(sql, 'affiliation', async (lost) => {
          const checked = await checkMembers(sql, await members(sql), AbortSignal.any([signal, lost]));
          // Whoever has left a corporation of the list, or whose facts are too old by now. Until here only their requests were refused.
          await endRefused(sql);
          await joinSome(sql, CHECK_PAUSE / JOIN_MS, AbortSignal.any([signal, lost]));
          return checked;
        });
        if (report === 'busy') log('info', 'job skipped', { job: 'affiliation' });
        else log(report.failed ? 'warn' : 'info', 'affiliation', report);
        return pauseAfterCheck(report);
      }),
    ]);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

/**
 * A run gives the pause until the next one, a thrown error means `failedPauseMs`. The pause starts when a run ends, so a
 * job never overlaps itself.
 */
export async function repeat(job: string, failedPauseMs: number, signal: AbortSignal, run: () => Promise<number>): Promise<void> {
  while (!signal.aborted) {
    let pauseMs = failedPauseMs;
    try {
      pauseMs = await run();
    } catch (error) {
      log('error', 'job failed', { job, reason: errorCode(error) });
    }
    // Rejects only for the signal.
    await sleep(pauseMs, undefined, { signal }).catch(() => {});
  }
}

if (import.meta.main) {
  const stop = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM'] as const) {
    process.on(name, () => {
      stop.abort();
      // Also when something hangs that takes no signal, such as a database that does not answer.
      setTimeout(() => process.exit(1), 9_000).unref();
    });
  }
  try {
    await runWorker({ signal: stop.signal });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
  // A request to EVE that nobody waits for any more must not keep the process.
  process.exit();
}
