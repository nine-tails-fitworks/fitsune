// Fitsune for one person on this computer, built and with the real EVE: npm start
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { createServer, type RequestListener } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConfig } from '../src/lib/server/config.ts';
import { runWorker } from '../src/worker/main.ts';
import { APP_PORT, appEnv, eveMode, fillDatabase, openDatabase, portInUse, portTaken, prepareEnv, quit, STARTING } from './dev.ts';
import { DevError } from './env.ts';

const HELP = 'docs/betrieb/a-eigener-rechner.md';

/** Builds the app when it is not there or older than its sources. A package comes built and without vite.config.ts. */
async function build(): Promise<void> {
  if (!existsSync('vite.config.ts')) return;
  const built = await stat('build/index.js').then(({ mtimeMs }) => mtimeMs, () => 0);
  const folders = await Promise.all(['src', 'static'].map((dir) => readdir(dir, { recursive: true }).then((names) => names.map((name) => join(dir, name)))));
  const times = await Promise.all(['vite.config.ts', 'package-lock.json', ...folders.flat()].map((path) => stat(path).then(({ mtimeMs }) => mtimeMs)));
  if (times.every((time) => time < built)) return;
  console.log('Fitsune wird gebaut. Das dauert beim ersten Mal und nach jeder Aktualisierung etwa eine Minute.');
  await buildApp();
}

/** The same as "vite build": its function `build` leaves out the steps of SvelteKit 3. The tests build with this, too. */
export async function buildApp(): Promise<void> {
  const { createBuilder } = await import('vite');
  // Otherwise vite makes a build for development of whatever is set here.
  process.env.NODE_ENV = 'production';
  await (await createBuilder({ logLevel: 'error' })).buildApp();
}

/** `port` is another one than that of the app only in tests. */
export async function start(port = APP_PORT): Promise<void> {
  const origin = `http://localhost:${port}`;
  const ending = new AbortController();
  let app: RequestListener | undefined;
  // Holds the port from the first moment, so that a second start leaves the database alone.
  const server = createServer((request, response) => {
    if (app) return app(request, response);
    const reload = request.method === 'GET' ? '2' : '2; url=/';
    response.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(STARTING(reload));
  });
  let database: Awaited<ReturnType<typeof openDatabase>>['database'];
  let worker: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;
  /** First those who use the database, then the database. */
  const stop = () =>
    (stopping ??= (async () => {
      ending.abort();
      if (server.listening) {
        const closed = once(server, 'close');
        server.close();
        server.closeIdleConnections();
        setTimeout(() => server.closeAllConnections(), 3_000).unref();
        await closed;
      }
      if (app) process.emit('sveltekit:shutdown' as 'SIGTERM', 'SIGTERM');
      await Promise.race([worker, new Promise((resolve) => setTimeout(resolve, 9_000).unref())]);
      await database?.stop();
    })());
  // SIGHUP: the window was closed. The database would otherwise end at once, through a hook of embedded-postgres.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) {
    process.removeAllListeners(signal);
    process.on(signal, () => {
      if (!stopping) console.log('\nFitsune wird beendet.');
      void stop().finally(() => quit(0));
    });
  }
  try {
    // Listening alone is not enough, see portInUse.
    if (await portInUse(port)) throw portTaken(port);
    server.listen(port, '127.0.0.1');
    await once(server, 'listening').catch(() => Promise.reject(portTaken(port)));
    const { env, dataDir, exists } = await prepareEnv();
    if (eveMode(env) === 'fake') {
      throw new DevError(`In .env fehlt deine eigene EVE-Anwendung: EVE_CLIENT_ID, EVE_CLIENT_SECRET und ESI_CONTACT. Wie du sie anlegst, steht in ${HELP}.`);
    }
    if (env.ORIGIN && env.ORIGIN.replace(/\/$/, '') !== origin) throw new DevError(`Für "npm start" muss in .env ORIGIN=${origin} stehen. Für einen Server siehe docs/betrieb/README.md.`);
    const own: Record<string, string | undefined> = { ...appEnv(env, null, null), ORIGIN: origin };
    // Assigning alone would keep what appEnv has dropped.
    for (const name of ['EVE_SSO_URL', 'EVE_ESI_URL', 'ZKILL_URL', 'YOUTUBE_URL', 'AI_URL']) delete process.env[name];
    // Without a proxy whoever sends this header would choose the address.
    delete process.env.ADDRESS_HEADER;
    delete own.ADDRESS_HEADER;
    Object.assign(process.env, own);
    try {
      readConfig(process.env);
    } catch (error) {
      throw new DevError(`Prüfe .env: ${(error as Error).message.replace('Missing or invalid settings', 'fehlt oder ist ungültig')}`);
    }
    await build();
    if (ending.signal.aborted) return;
    // "npm run dev" may have begun meanwhile, see there.
    if (await portInUse(port, ['::1'])) throw portTaken(port);
    const opened = await openDatabase('real', { dataDir, exists });
    database = opened.database;
    await fillDatabase(dataDir, ending.signal);
    // Reads the settings while it is loaded.
    const built = new URL('../build/handler.js', import.meta.url).href;
    const { handler } = (await import(built)) as { handler: RequestListener };
    if (ending.signal.aborted) return;
    app = handler;
    worker = runWorker({ signal: ending.signal }).catch((error: Error) => console.error(`Der Hintergrunddienst ist ausgefallen: ${error.message}`));
    console.log(`\nFitsune läuft auf ${origin}. Beenden mit Strg+C.`);
    if (opened.backups) console.log(`\nDiese Datenbank ist neu und leer. ${opened.backups}\n`);
  } catch (error) {
    // The message only: an error object can carry the connection string.
    if (!stopping) console.error(error instanceof Error ? error.message : String(error));
    await stop();
    quit(1);
  }
}

// Older ones do not know import.meta.main: they would end here without a word.
if (import.meta.main === undefined && process.argv[1] === fileURLToPath(import.meta.url)) {
  console.error(`Fitsune braucht Node.js 24.2 oder neuer, hier ist ${process.version}. / Fitsune needs Node.js 24.2 or newer: https://nodejs.org`);
  process.exitCode = 1;
}
if (import.meta.main) {
  process.chdir(fileURLToPath(new URL('..', import.meta.url)));
  await start();
}
