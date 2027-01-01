// Starts everything for development on this computer: npm run dev
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile, rename, rm } from 'node:fs/promises';
import { connect as openSocket, type AddressInfo } from 'node:net';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { backupDirs, backupsIn, backUpBeforeMigration, backUpDaily } from '../src/lib/server/backup.ts';
import { readConfig } from '../src/lib/server/config.ts';
import { connect } from '../src/lib/server/db.ts';
import { loadDay } from '../src/lib/server/library/archive.ts';
import { updatePrices } from '../src/lib/server/library/estimate.ts';
import { migrate } from '../src/lib/server/migrate.ts';
import { installSde } from '../src/worker/sde-update.ts';
import { backupCommand, DevError, fillEnv, parseEnvText, readEnvText, writeEnv } from './env.ts';
import { ASKS, EARLIER, rework, startFakeAi } from './fake-ai/server.ts';
import { exampleKillmails } from './fake-eve/killmails.ts';
import { startFakeEve, type FakeEve } from './fake-eve/server.ts';
import { localPostgres, stopWithPgCtl } from './postgres.ts';

// Fixed, because the callback address registered at EVE names it.
export const APP_PORT = 5173;
const APP_ORIGIN = `http://localhost:${APP_PORT}`;
// The user name marks a DATABASE_URL that was written here. Any other one is the player's own.
const DATABASE_USER = 'fitsune_local';
const DATABASE_PORT = 54320;
/** What the real EVE needs in .env. */
export const EVE_SETTINGS = ['EVE_CLIENT_ID', 'EVE_CLIENT_SECRET', 'ESI_CONTACT'];
// Two databases with one password and port, so that real tokens never meet the fake EVE.
export const DATABASE_FOLDERS = { real: 'postgres', fake: 'postgres-attrappe' };

export { readEnvText, writeEnv };

type Env = Record<string, string | undefined>;

/**
 * The content of .env with everything added that is missing. Existing lines stay; only an empty TOKEN_KEYS or
 * DATABASE_URL is filled, because nobody types those by hand. `folders` are the local databases there are.
 */
export function completeEnv(text: string, folders: string[]): string {
  const present = parseEnvText(text);
  if (folders.length > 0 && !present.DATABASE_URL) {
    const names = folders.map((folder) => `data/${folder}`).join(' und ');
    throw new DevError(
      `Zu ${names} gehört ein Datenbankpasswort, das nicht mehr in .env steht.\n` +
        'Trage die alte Zeile DATABASE_URL wieder in .env ein. Oder du brauchst die lokalen Daten nicht mehr: ' +
        `Dann ${names} umbenennen und neu starten.`,
    );
  }
  const password = randomBytes(24).toString('hex');
  const wanted: Record<string, string> = {
    ORIGIN: APP_ORIGIN,
    DATABASE_URL: `postgres://${DATABASE_USER}:${password}@127.0.0.1:${DATABASE_PORT}/postgres`,
    EVE_CLIENT_ID: '',
    EVE_CLIENT_SECRET: '',
    ESI_CONTACT: '',
    TOKEN_KEYS: `k1:${randomBytes(32).toString('base64')}`,
  };
  return fillEnv(text, wanted, ['DATABASE_URL', 'TOKEN_KEYS']);
}

/** The port and password of the local databases, null for any other one. */
export function localDatabase(url: string): { port: number; password: string } | null {
  const parsed = URL.canParse(url) ? new URL(url) : null;
  if (parsed?.username !== DATABASE_USER || parsed.hostname !== '127.0.0.1' || !parsed.port) return null;
  return { port: Number(parsed.port), password: decodeURIComponent(parsed.password) };
}

/** The real EVE as soon as there is a real credential, and then it has to be complete. */
export function eveMode(env: Env): 'real' | 'fake' {
  const set = (name: string) => Boolean(env[name]?.trim());
  if (!set('EVE_CLIENT_ID') && !set('EVE_CLIENT_SECRET')) {
    if (!env.DATABASE_URL || localDatabase(env.DATABASE_URL)) return 'fake';
    throw new DevError(
      'Die EVE-Attrappe läuft nur mit der eigenen lokalen Datenbank: Ihre erfundenen Charaktere könnten in deiner auf ' +
        'echte treffen. Leere in .env die Zeile DATABASE_URL= oder trage die echten EVE-Angaben ein.',
    );
  }
  const missing = EVE_SETTINGS.filter((name) => !set(name));
  if (missing.length === 0) return 'real';
  throw new DevError(`Für das echte EVE fehlt in .env: ${missing.join(', ')}. Siehe docs/eve-app-einrichten.md.`);
}

/**
 * The environment of the app. With `eveUrl` it talks to the fake EVE there, with values that exist in this process only.
 * Without it, real credentials go to CCP and nowhere else.
 */
export function appEnv(env: Env, eveUrl: string | null, aiUrl: string | null): Env {
  const { EVE_SSO_URL: _, EVE_ESI_URL: __, ZKILL_URL: ___, YOUTUBE_URL: ____, AI_URL: _____, ...rest } = env;
  const own = { ...rest, ORIGIN: APP_ORIGIN, ...(aiUrl && { ANTHROPIC_API_KEY: 'fake-key', AI_MONTHLY_USD: '20', AI_URL: aiUrl, OWNER_CHARACTER_ID: env.OWNER_CHARACTER_ID?.trim() || '90000001' }) };
  if (eveUrl === null) return own;
  return {
    ...own,
    EVE_CLIENT_ID: 'fake-client',
    EVE_CLIENT_SECRET: randomBytes(24).toString('hex'),
    ESI_CONTACT: 'dev@fitsune.invalid',
    EVE_SSO_URL: eveUrl,
    EVE_ESI_URL: eveUrl,
    ZKILL_CONTACT: 'dev@fitsune.invalid',
    ZKILL_URL: eveUrl,
    YOUTUBE_API_KEY: 'fake-key',
    YOUTUBE_CHANNELS: '',
    YOUTUBE_URL: eveUrl,
  };
}

/** Whether something answers there. Windows would let us listen on 127.0.0.1 beside a server on all addresses. */
export async function portInUse(port: number, hosts = ['127.0.0.1', '::1']): Promise<boolean> {
  const answers = hosts.map(async (host) => {
    const socket = openSocket({ host, port });
    try {
      await once(socket, 'connect', { signal: AbortSignal.timeout(1_000) });
      return true;
    } catch {
      return false;
    } finally {
      socket.destroy();
    }
  });
  return (await Promise.all(answers)).includes(true);
}

/**
 * Ends a restore (tools/backup.ts) that was cut off between its last two steps, when the old folder was already moved
 * aside. One cut off before that has changed nothing and has to be started again.
 */
export async function finishRestore(databaseDir: string): Promise<void> {
  const ready = `${databaseDir}-fertig`;
  if (!existsSync(ready)) return;
  if (existsSync(databaseDir)) {
    // Otherwise it would come back some day when the player removes the folder for a new start.
    await rm(ready, { recursive: true, force: true, maxRetries: 5 });
    console.log('Das Zurückspielen einer Sicherung wurde unterbrochen, geändert ist nichts. Starte es noch einmal.');
    return;
  }
  await rename(ready, databaseDir);
  console.log('Das Zurückspielen der Sicherung wurde unterbrochen und ist jetzt abgeschlossen.');
}

/** Reads .env, adds what is missing, and looks which local databases there are. */
export async function prepareEnv() {
  const before = await readFile('.env').then(readEnvText, (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  // As with node --env-file: what is already set wins.
  const merged = (text: string): Env => ({ ...parseEnvText(text), ...process.env });
  const dataDir = merged(before).DATA_DIR || 'data';
  for (const folder of Object.values(DATABASE_FOLDERS)) await finishRestore(join(dataDir, folder));
  const exists = (folder: string) => existsSync(join(dataDir, folder, 'PG_VERSION'));
  const after = completeEnv(before, Object.values(DATABASE_FOLDERS).filter(exists));
  if (after !== before) {
    await writeEnv('.env', after);
    console.log('.env ergänzt (vorhandene Angaben bleiben).');
  }
  return { env: merged(after), dataDir, exists };
}

/** Starts the database of this folder, also when the one of a crashed run still lives. */
export async function startLocalDatabase(databaseDir: string, { port, password }: { port: number; password: string }) {
  // The one of the other EVE uses the same port.
  for (const folder of Object.values(DATABASE_FOLDERS)) {
    const dir = join(dirname(databaseDir), folder);
    if (!existsSync(join(dir, 'postmaster.pid'))) continue;
    // Elsewhere only while something answers there: the number in the file could belong to another program by now.
    if (process.platform !== 'win32' && !(await portInUse(port))) continue;
    // Fails when nothing runs any more; postgres then deals with the file itself.
    await (process.platform === 'win32' ? stopWithPgCtl(dir) : stopWithSignal(dir, port)).then(
      () => console.log('Die Datenbank vom letzten Mal lief noch und wurde beendet.'),
      () => {},
    );
  }
  if (await portInUse(port)) {
    throw new DevError(`Der Port ${port} für die lokale Datenbank ist belegt. Ändere in .env den Port in DATABASE_URL.`);
  }
  const name = `data/${basename(databaseDir)}`;
  const database = localPostgres({ databaseDir, user: DATABASE_USER, password, port, persistent: true });
  try {
    await database.start();
    const sql = connect(`postgres://${DATABASE_USER}:${password}@127.0.0.1:${port}/postgres`);
    try {
      await sql`select 1`;
    } finally {
      await sql.end();
    }
  } catch (error) {
    await database.stop();
    if ((error as { code?: string }).code === '28P01') {
      throw new DevError(
        `Das Passwort in DATABASE_URL passt nicht zum Ordner ${name}.\n` +
          `Trage die alte Zeile wieder in .env ein, oder benenne ${name} um (dann ist diese lokale Datenbank neu und leer).`,
      );
    }
    // PostgreSQL refuses both. fitsune.sh asks before, npm start does not.
    if ((error as Error).message.includes('administrative permissions') || process.getuid?.() === 0) {
      throw new DevError('Starte Fitsune nicht als Administrator oder root: Die Datenbank weigert sich dann. Unter Windows genügt ein normaler Doppelklick, unter Linux nimm einen normalen Benutzer.');
    }
    throw new DevError(
      `Die lokale Datenbank ist nicht gestartet. Lösche nichts. Das hilft meistens:\n` +
        '1. Den Rechner neu starten und es noch einmal versuchen.\n' +
        '2. Hast du .env ausgetauscht? Dann passt ihr Passwort nicht zu dieser Datenbank: Nimm die vorige .env wieder.\n' +
        `3. Sonst ${name} umbenennen und eine Sicherung zurückspielen: "${backupCommand('list')}" zeigt sie.\n${(error as Error).message}`,
    );
  }
  return database;
}

async function stopWithSignal(databaseDir: string, port: number): Promise<void> {
  process.kill(Number((await readFile(join(databaseDir, 'postmaster.pid'), 'utf8')).split('\n')[0]), 'SIGINT');
  for (let tries = 0; tries < 40 && (await portInUse(port)); tries++) await sleep(250);
}

export const portTaken = (port = APP_PORT) =>
  new DevError(`Der Port ${port} ist belegt. Beende das andere Programm, zum Beispiel ein zweites Fitsune ("npm start" oder "npm run dev").`);

// A colour code, as SvelteKit and vite put them inside a line.
const STYLE = String.raw`\x1b\[[\d;]*m`;
const PATH = String.raw`(?:${STYLE}|[^\s?\x1b'"\x60])*`;
// "GET /path?query" of a request log, whatever the path looks like.
const REQUEST = new RegExp(String.raw`(\b[A-Z]{3,}(?:\s|${STYLE})+\/${PATH})\?[^\s\x1b]+`, 'g');
// An address anywhere else. Not the suffixes vite puts on module names.
const ADDRESS = new RegExp(
  String.raw`(?<=^|[\s'"\x60(=,:]|${STYLE})((?:https?:\/\/|\/)${PATH})\?(?!(?:svelte|sveltekit|v=|t=|import|raw|url|inline|worker)\b)[^\s\x1b]+`,
  'g',
);

/** Cuts the query of addresses: it can carry a login code, and the player passes lines of this window on. */
export const withoutQuery = (text: string) => text.replace(REQUEST, '$1').replace(ADDRESS, '$1');

export const STARTING = (reload: string) => `<!doctype html><html lang="de"><meta charset="utf-8">
<meta http-equiv="refresh" content="${reload}"><title>Fitsune startet noch</title>
<p>Fitsune startet noch. Diese Seite lädt sich gleich neu.</p></html>`;

/**
 * The vite server of the app, not yet listening. Until `ready` is called every request gets a page that says so.
 * `stop` runs when vite closes the server.
 */
export async function devServer(port: number, stop: () => Promise<void>) {
  const { createLogger, createServer } = await import('vite');
  // SvelteKit logs each request with its full address through this logger.
  const logger = createLogger();
  for (const level of ['info', 'warn', 'warnOnce', 'error'] as const) {
    const print = logger[level];
    logger[level] = (message, options) => print(withoutQuery(message), options);
  }
  let isReady = false;
  const server = await createServer({
    customLogger: logger,
    server: { host: 'localhost', port, strictPort: true, watch: { ignored: ['**/data/**', '**/.superpowers/**'] } },
    plugins: [
      {
        name: 'fitsune-dev',
        configureServer({ middlewares }) {
          middlewares.use((request, response, next) => {
            if (isReady) return next();
            // A plain reload would send a form again.
            const reload = request.method === 'GET' || request.method === 'HEAD' ? '2' : '2; url=/';
            response.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
            response.end(STARTING(reload));
          });
        },
        // Vite also ends the process on its own, and waits for this first.
        closeServer: async ({ reason }) => void (reason !== 'restart' && (await stop())),
      },
    ],
  });
  return { server, ready: () => void (isReady = true) };
}

/**
 * Ends the process although vite and the fake EVE still listen. Through the hook of embedded-postgres, which complains
 * in English about a plain process.exit().
 */
export function quit(code: number): void {
  process.exitCode = code;
  process.emit('beforeExit', code);
  setTimeout(() => process.exit(), 6_000).unref();
}

/** Reads one invented day from the fake zKillboard, so that the library is not empty. The worker would find no fake. */
export async function fillLibrary(url: string, eve: Pick<FakeEve, 'killmails'>): Promise<number> {
  const day = new Date(Date.now() - 24 * 3_600_000).toISOString().slice(0, 10);
  const lost = exampleKillmails();
  eve.killmails.set(day.replaceAll('-', ''), lost);
  const sql = connect(url);
  try {
    await updatePrices(sql);
    return (await loadDay(sql, day, lost.length, new AbortController().signal)).used;
  } finally {
    await sql.end();
  }
}

/** What to say when the fake EVE opens its own database while the one of the real EVE lies beside it. Otherwise all seems lost. */
export function realBeside(mode: 'real' | 'fake', exists: (folder: string) => boolean): string | null {
  if (mode === 'real' || !exists(DATABASE_FOLDERS.real)) return null;
  return (
    `\nACHTUNG: Du siehst jetzt nur die EVE-Attrappe. Deine echten Charaktere und Fits sind nicht weg, sie liegen in data/${DATABASE_FOLDERS.real}.\n` +
    `Fitsune öffnet sie erst wieder, wenn in .env diese Zeilen ausgefüllt sind: ${EVE_SETTINGS.join(', ')}. Wie das geht, steht in docs/eve-app-einrichten.md.\n`
  );
}

/** What to say beside a new, empty database when there are backups of the same EVE. */
export async function backupsBeside(mode: 'real' | 'fake', dirs = backupDirs()): Promise<string | null> {
  const files = (await Promise.all(dirs.map(backupsIn))).flat();
  if (!files.some(({ kind, partial }) => !partial && kind === (mode === 'real' ? 'echt' : 'attrappe'))) return null;
  return (
    `Es gibt aber Sicherungen von früher. Willst du sie zurück: Beende Fitsune mit Strg+C, "${backupCommand('list')}" zeigt sie, ` +
    `"${backupCommand('restore')} <Datei>" spielt eine zurück. Sie bleiben noch mindestens eine Woche liegen.`
  );
}

/** Brings the open database up to date and begins with the backups of each day. The only way the start of Fitsune does either. */
export async function bringUp(url: string, signal: AbortSignal): Promise<void> {
  const sql = connect(url);
  try {
    await migrate(sql, undefined, { before: () => backUpBeforeMigration(sql) });
  } finally {
    await sql.end();
  }
  void backUpDaily(url, signal);
}

/** Starts the database of this EVE, unless DATABASE_URL names another one. */
export async function openDatabase(mode: 'real' | 'fake', { dataDir, exists }: Pick<Awaited<ReturnType<typeof prepareEnv>>, 'dataDir' | 'exists'>) {
  const local = localDatabase(process.env.DATABASE_URL!);
  if (!local) return { backups: null };
  const folder = DATABASE_FOLDERS[mode];
  let backups: string | null = null;
  if (!exists(folder)) {
    console.log(`Lege eine neue, leere Datenbank in data/${folder} an.`);
    backups = await backupsBeside(mode);
    if (backups) console.log(backups);
  }
  return { database: await startLocalDatabase(join(dataDir, folder), local), backups };
}

/** Everything that has to be in the open database and in the data folder before the first page. */
export async function fillDatabase(dataDir: string, signal: AbortSignal): Promise<void> {
  const url = process.env.DATABASE_URL!;
  await bringUp(url, signal).catch((error: Error) => {
    if (localDatabase(url)) throw error;
    throw new DevError(`Die Datenbank aus DATABASE_URL geht nicht: ${error.message}`);
  });
  const installed = await installSde(dataDir);
  if (installed) console.log(`Spieldaten ${installed} aus dem installierten Paket übernommen.`);
}

async function main(): Promise<void> {
  let database: Awaited<ReturnType<typeof startLocalDatabase>> | undefined;
  const ending = new AbortController();
  const stop = async () => {
    ending.abort();
    await database?.stop();
  };
  // SIGHUP: the terminal was closed.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) {
    process.on(signal, () => void stop().finally(() => quit(0)));
  }
  try {
    // First of all: a restore holds this port while it moves the folders of the databases.
    if (await portInUse(APP_PORT)) throw portTaken();
    const { env, dataDir, exists } = await prepareEnv();
    const mode = eveMode(env);
    const fake = mode === 'fake';
    if (env.ORIGIN && env.ORIGIN.replace(/\/$/, '') !== APP_ORIGIN) {
      throw new DevError(`Für "npm run dev" muss in .env ORIGIN=${APP_ORIGIN} stehen.`);
    }

    const eve = fake ? await startFakeEve() : null;
    const eveUrl = eve?.url ?? null;
    // The real AI only with a key of the owner, whatever EVE is.
    const ai = env.ANTHROPIC_API_KEY?.trim() || env.AI_API_KEY?.trim() ? null : await startFakeAi();
    // It says when it has got a talk, so that a follow-up can be seen working.
    const answer = (body: string) => `Das ist die KI-Attrappe.${body.includes(EARLIER) ? ' Sie hat mitbekommen, was davor in diesem Gespräch steht.' : ''}`;
    for (const route of ASKS) ai?.answers.set(route, (body) => rework(body) ?? ({ content: [{ type: 'text', text: JSON.stringify({ text: answer(body), pro: [], contra: [], unproven: [], proposals: [] }) }] }));
    // Assigning alone would keep what appEnv has dropped.
    delete process.env.EVE_SSO_URL;
    delete process.env.EVE_ESI_URL;
    delete process.env.ZKILL_URL;
    delete process.env.YOUTUBE_URL;
    delete process.env.AI_URL;
    Object.assign(process.env, appEnv(env, eveUrl, ai?.url ?? null));
    try {
      readConfig(process.env);
    } catch (error) {
      throw new DevError(`Prüfe .env: ${(error as Error).message.replace('Missing or invalid settings', 'fehlt oder ist ungültig')}`);
    }

    // Listens before the database starts, so that a second run finds the port taken and leaves the database alone.
    const { server, ready } = await devServer(APP_PORT, stop);
    await server.listen().catch((error: Error) => {
      throw /already in use/.test(error.message) ? portTaken() : error;
    });
    // "npm start" holds 127.0.0.1, and localhost can be the other one here: started together, both would get this far.
    const { address } = server.httpServer!.address() as AddressInfo;
    if (await portInUse(APP_PORT, [address === '::1' ? '127.0.0.1' : '::1'])) throw portTaken();

    const opened = await openDatabase(mode, { dataDir, exists });
    database = opened.database;
    const { backups } = opened;
    const beside = realBeside(mode, exists);
    if (beside) console.log(beside);
    await fillDatabase(dataDir, ending.signal);
    if (process.argv.includes('--bibliothek')) {
      if (eve) console.log(`Bibliothek mit ${await fillLibrary(process.env.DATABASE_URL!, eve)} erfundenen Funden gefüllt.`);
      else console.log('--bibliothek gibt es nur mit der EVE-Attrappe.');
    }
    ready();

    console.log(`\nFitsune läuft auf ${APP_ORIGIN}. Beenden mit Strg+C.`);
    console.log(
      fake
        ? 'EVE-Attrappe: Anmeldung und Charaktere sind erfunden. Für das echte EVE siehe docs/eve-app-einrichten.md.'
        : 'Angemeldet wird beim echten EVE.',
    );
    console.log(ai ? 'KI-Attrappe: Der Berater antwortet mit festen Sätzen und kostet nichts.' : 'Der Berater fragt mit deinem Schlüssel die echte KI. Das kostet höchstens AI_MONTHLY_USD im Monat.');
    // Once more at the end, where it is seen.
    if (beside) console.log(beside);
    if (backups) console.log(`\nDiese Datenbank ist neu und leer. ${backups}\n`);
  } catch (error) {
    await stop();
    // No stack trace, and the message only: an error object can carry the connection string.
    console.error(error instanceof Error ? error.message : String(error));
    quit(1);
  }
}

if (import.meta.main) await main();
