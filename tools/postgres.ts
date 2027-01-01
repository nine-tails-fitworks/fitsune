// The local PostgreSQL of embedded-postgres, for tools/dev.ts and the tests.
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import EmbeddedPostgres from 'embedded-postgres';

/**
 * A server on 127.0.0.1, not yet started. `stop` always works, also after a failed start. Without `persistent` it
 * deletes the folder.
 */
export function localPostgres(options: { databaseDir: string; user: string; password: string; port: number; persistent: boolean }) {
  const { databaseDir, persistent } = options;
  let output = '';
  const server = new EmbeddedPostgres({
    ...options,
    // npm runs no install scripts here (.npmrc), and on Linux and macOS one of them makes these links.
    autoRehydrateSymlinks: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    // The default "localhost" would also listen on ::1. Without io workers there are fewer processes that postgres
    // starts again when somebody kills the whole process tree.
    // A database that is thrown away needs no fsync, and without it the tests do not stall each other on the disk.
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1', '-c', 'io_method=sync', ...(persistent ? [] : ['-c', 'fsync=off'])],
    onLog: (message) => void (output = (output + message).slice(-5_000)),
    onError: () => {},
  });
  const libraryStop = server.stop.bind(server);
  /** Never started or already gone otherwise, and the library would wait for an exit that has happened. */
  const running = () => {
    const child = server['process'];
    return child && child.exitCode === null && child.signalCode === null ? child : null;
  };
  let stopping: Promise<void> | undefined;
  const stop = () =>
    (stopping ??= (async () => {
      if (process.platform !== 'win32') {
        if (running()) await libraryStop();
      } else {
        await stopWithPgCtl(databaseDir).catch(async (error) => {
          // Ctrl+C reaches postgres too, and then it is already shutting down.
          const child = running();
          if (child) await Promise.race([once(child, 'exit'), sleep(3_000)]);
          if (!running()) return;
          console.error(`pg_ctl did not stop the database, using the stop of the library: ${error.message}`);
          await libraryStop();
        });
      }
      if (!persistent) await rm(databaseDir, { recursive: true, force: true, maxRetries: 5 });
    })());
  // The library also stops from its own exit hook, and has to do it the same way.
  server.stop = stop;
  return {
    stop,
    /** Creates the folder on the first start. */
    async start(): Promise<void> {
      try {
        if (!existsSync(join(databaseDir, 'PG_VERSION'))) await server.initialise();
        await server.start();
      } catch (error) {
        await stop();
        throw new Error(`The database did not start:\n${output}`, { cause: error });
      }
    },
  };
}

/**
 * Stops the server of this folder, on Windows only. There embedded-postgres runs `taskkill /f /t`, which kills the
 * workers first, postgres starts new ones while it still lives, and these stay behind without a parent. pg_ctl shuts
 * down in order.
 */
export async function stopWithPgCtl(databaseDir: string): Promise<void> {
  const binaries = dirname(createRequire(import.meta.url).resolve('@embedded-postgres/windows-x64'));
  const args = ['stop', '-D', databaseDir, '-m', 'fast', '-w'];
  await promisify(execFile)(join(binaries, '..', 'native', 'bin', 'pg_ctl.exe'), args);
}
