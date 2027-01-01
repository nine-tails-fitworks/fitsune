// What the operator of a server does, with PostgreSQL as a service of its own: node tools/server.ts <command>
// Runs in the image as well, so nothing here needs embedded-postgres.
//   setup [https://address] [--zeigen]   makes .env or adds what is missing; --zeigen prints a new one and writes nothing
//   migrate                              backs up, brings the database up to date and puts the game data there; with
//                                        DATABASE_APP_ROLE it gives that login of the running app its rights
//   backup | backup-daily | backups      one now | one each day until it is stopped | shows them
//   restore <file> [--ersetzen]          puts a backup in the place of the database; one with accounts only with --ersetzen
//   keys <file>                          makes the keys for sealed backups: on your own computer, never on the server
//   unseal <file> <private key file>     opens a sealed backup, on your own computer
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { backupDirs, backupsIn, backUpAndSay, backUpBeforeMigration, backUpDaily, loadBackup, readBackup } from '../src/lib/server/backup.ts';
import { isLocal } from '../src/lib/server/config.ts';
import { connect, type Sql } from '../src/lib/server/db.ts';
import { errorCode } from '../src/lib/server/log.ts';
import { migrate, refuseStrange } from '../src/lib/server/migrate.ts';
import { giveRights } from '../src/lib/server/rights.ts';
import { newKeys, unseal } from '../src/lib/server/seal.ts';
import { installSde } from '../src/worker/sde-update.ts';
import { fillEnv, parseEnvText, readEnvText, writeEnv } from './env.ts';

const REASONS = { tag: 'täglich', hand: 'von Hand', migration: 'vor einem Umbau der Datenbank' };
export const when = (date: Date) => date.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

/** The .env of a server or of containers on one computer. `address` is where players find it. */
export function serverEnv(text: string, address = 'http://localhost:5173'): string {
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url || url.href !== `${url.origin}/` || !(url.protocol === 'https:' || (url.protocol === 'http:' && isLocal(url)))) {
    throw new Error('Die Adresse muss mit https:// anfangen und darf nichts hinter dem Namen haben, zum Beispiel https://fits.example.org');
  }
  const before = parseEnvText(text).ORIGIN;
  if (before && before.replace(/\/$/, '') !== url.origin) throw new Error(`In .env steht schon ORIGIN=${before}. Ändere die Zeile von Hand, wenn ${url.origin} gelten soll.`);
  return fillEnv(text, {
    ORIGIN: url.origin,
    ...(url.protocol === 'https:' && { DOMAIN: url.host }),
    POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
    POSTGRES_APP_PASSWORD: randomBytes(24).toString('hex'),
    TOKEN_KEYS: `k1:${randomBytes(32).toString('base64')}`,
    EVE_CLIENT_ID: '', EVE_CLIENT_SECRET: '', ESI_CONTACT: '', ZKILL_CONTACT: '',
    OWNER_CHARACTER_ID: '', OPERATOR_NAME: '', OPERATOR_CONTACT: '', BACKUP_PUBLIC_KEY: '', ALERT_DISCORD_WEBHOOK: '',
  }, ['ORIGIN', 'DOMAIN', 'POSTGRES_PASSWORD', 'POSTGRES_APP_PASSWORD', 'TOKEN_KEYS']);
}

async function setup(args: string[]): Promise<void> {
  const address = args.find((arg) => !arg.startsWith('--'));
  if (args.includes('--zeigen')) return void process.stdout.write(serverEnv('', address));
  const before = existsSync('.env') ? readEnvText(await readFile('.env')) : '';
  await writeEnv('.env', serverEnv(before, address));
  console.log('.env ist angelegt oder ergänzt, vorhandene Angaben bleiben. Trage jetzt EVE_CLIENT_ID, EVE_CLIENT_SECRET und ESI_CONTACT ein.\nHebe eine Kopie an einem sicheren Ort auf: Ohne TOKEN_KEYS öffnet niemand mehr die gespeicherten Anmeldungen.');
}

/** `restore` is the command that puts one of them back. */
export async function list(restore: string): Promise<void> {
  let found = 0;
  for (const dir of backupDirs()) {
    for (const { name, path, made, kind, reason, partial } of await backupsIn(dir)) {
      if (partial) continue;
      if (found++ === 0) console.log(`Neueste zuerst. Zurückspielen: ${restore} <Datei>\n`);
      const state = await readBackup(path).then(
        ({ tables }) => `Fits: ${tables.find((table) => table.name === 'fit')?.rows ?? 0}`,
        () => 'BESCHÄDIGT',
      );
      const size = Math.ceil((await stat(path)).size / 1024);
      console.log(`${when(made)}, ${kind === 'echt' ? 'echtes EVE' : 'EVE-Attrappe'}, ${REASONS[reason]}, ${size} KB, ${state}\n  ${join(resolve(dir), name)}`);
    }
  }
  if (found === 0) console.log(`Noch keine Sicherung in ${backupDirs().map((dir) => resolve(dir)).join(' oder ')}.`);
}

/** Right after its container the database takes no connections yet. */
async function databaseUp(sql: Sql): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      return void (await sql`select 1`);
    } catch (error) {
      if (tries === 60 || !['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', '57P03'].includes(errorCode(error))) throw error;
      await sleep(1_000);
    }
  }
}

async function accountsIn(url: string): Promise<number> {
  const sql = connect(url, 1);
  try {
    return (await sql<{ count: number }[]>`select count(*)::int as count from account`)[0]!.count;
  } catch (error) {
    // A new, empty database has no tables.
    if (errorCode(error) === '42P01') return 0;
    throw error;
  } finally {
    await sql.end();
  }
}

/**
 * Fills a new database beside the one there is, and only when it is complete they swap names. The old one stays under
 * another name. Nobody else may use it meanwhile. `replace`: also when there are accounts in it. Whoever only practises and
 * has hit the real database by mistake is stopped there.
 */
export async function restore(url: string, path: string, { replace = false, say = console.log }: { replace?: boolean; say?: (line: string) => void } = {}): Promise<void> {
  if (!existsSync(path)) throw new Error(`Die Datei ${path} gibt es nicht. "backups" zeigt alle Sicherungen.`);
  const head = await readBackup(path);
  if (head.kind !== 'echt') throw new Error('Das ist eine Sicherung der EVE-Attrappe. Sie gehört nicht auf einen Server.');
  await refuseStrange(head.migrations);
  const target = new URL(url);
  const name = decodeURIComponent(target.pathname.slice(1));
  if (!name || name === 'postgres') throw new Error('In DATABASE_URL muss eine eigene Datenbank stehen, nicht "postgres".');
  target.pathname = '/postgres';
  const admin = connect(target.href, 1);
  const fresh = `${name}_neu`;
  try {
    const inUse = async () => {
      if ((await admin`select from pg_stat_activity where datname = ${name}`).length > 0) throw new Error('Die Datenbank wird noch benutzt. Beende zuerst Web, Worker und die tägliche Sicherung.');
    };
    await databaseUp(admin);
    await inUse();
    const hadOne = (await admin`select from pg_database where datname = ${name}`).length > 0;
    const accounts = hadOne && !replace ? await accountsIn(url) : 0;
    if (accounts > 0) {
      throw new Error(
        `In dieser Datenbank liegen schon ${accounts} ${accounts === 1 ? 'Konto' : 'Konten'}. Geändert ist nichts. Willst du nur üben, brauchst du eine eigene Datenbank, siehe docs/betrieb/sicherung.md. ` +
          'Soll die Sicherung an die Stelle dieser Datenbank, starte den Befehl noch einmal mit --ersetzen dahinter. Die alte bleibt unter einem anderen Namen liegen.',
      );
    }
    // Left by a restore that was cut off. The backup it came from is still there.
    await admin`drop database if exists ${admin(fresh)}`;
    await admin`create database ${admin(fresh)} encoding 'UTF8' locale 'C' template template0`;
    const own = new URL(url);
    own.pathname = `/${encodeURIComponent(fresh)}`;
    const sql = connect(own.href);
    let skipped;
    try {
      await migrate(sql, undefined, { only: head.migrations.map((one) => one.name) });
      skipped = await loadBackup(sql, path);
      await migrate(sql);
    } catch (error) {
      await sql.end();
      await admin`drop database if exists ${admin(fresh)}`;
      throw error;
    } finally {
      await sql.end();
    }
    await inUse();
    const old = `${name}_alt_${new Date().toISOString().slice(0, 19).replaceAll(/\D/g, '')}`;
    await admin.begin(async (tx) => {
      if (hadOne) await tx`alter database ${tx(name)} rename to ${tx(old)}`;
      await tx`alter database ${tx(fresh)} rename to ${tx(name)}`;
    });
    for (const { name: table, rows } of skipped) say(`Nicht zurückgespielt: die Tabelle ${table} mit ${rows} Zeilen. Dieses Fitsune kennt sie nicht.`);
    say(`Fertig: ${basename(path)} ist zurück.${hadOne ? ` Die alte Datenbank heißt jetzt ${old}. Wenn alles stimmt, kannst du sie löschen.` : ''}`);
    say('Gelöschte Konten und beendete KI-Freigaben von danach sind wieder da. Steht in .env ein anderes TOKEN_KEYS als damals, meldet sich jeder neu an.');
  } finally {
    await admin.end();
  }
}

async function main([command, ...args]: string[]): Promise<void> {
  const [file, second] = args;
  if (command === 'setup') return setup(args);
  if (command === 'backups') return list('node tools/server.ts restore');
  if (command === 'keys') {
    if (!file) throw new Error('Wohin mit dem privaten Schlüssel? node tools/server.ts keys <Datei>');
    const { publicKey, privateKey } = newKeys();
    // Never over one that is there: it is the only one that opens its backups.
    await writeFile(file, privateKey, { mode: 0o600, flag: 'wx' });
    console.log(`Der private Schlüssel liegt in ${resolve(file)}. Heb ihn zweimal auf und nie auf dem Server: Ohne ihn öffnet niemand die versiegelten Sicherungen.\nIn die .env des Servers gehört diese Zeile:\nBACKUP_PUBLIC_KEY=${publicKey}`);
    return;
  }
  if (command === 'unseal') {
    if (!file || !second) throw new Error('node tools/server.ts unseal <Datei.versiegelt> <Datei mit dem privaten Schlüssel>');
    const to = file.replace(/\.versiegelt$/, '');
    if (to === file || existsSync(to)) throw new Error(`Die Datei muss auf .versiegelt enden, und ${to} darf es noch nicht geben.`);
    await unseal(file, to, await readFile(second, 'utf8'));
    console.log(`Geöffnet: ${to}`);
    return;
  }
  const url = process.env.DATABASE_URL;
  // Without it postgres.js would silently use a local default database.
  if (!url) throw new Error('DATABASE_URL fehlt.');
  if (command === 'backup-daily') {
    const ending = new AbortController();
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => ending.abort());
    return backUpDaily(url, ending.signal);
  }
  if (command === 'restore') {
    const wanted = args.find((arg) => !arg.startsWith('--'));
    if (!wanted) throw new Error('Welche Sicherung? node tools/server.ts restore <Datei>. "backups" zeigt alle.');
    // A name from the list is enough.
    return restore(url, [wanted, ...backupDirs().map((dir) => join(dir, basename(wanted)))].find((one) => existsSync(one)) ?? wanted, { replace: args.includes('--ersetzen') });
  }
  if (command !== 'migrate' && command !== 'backup') throw new Error('setup, migrate, backup, backup-daily, backups, restore, keys oder unseal, siehe den Anfang von tools/server.ts');
  const sql = connect(url);
  try {
    if (command === 'backup') return await backUpAndSay(sql, 'hand');
    const applied = await migrate(sql, undefined, { before: () => backUpBeforeMigration(sql) });
    console.log(applied.length > 0 ? `Datenbank umgebaut: ${applied.join(', ')}` : 'Die Datenbank ist auf dem neuesten Stand.');
    const role = process.env.DATABASE_APP_ROLE;
    if (role) await giveRights(sql, role, process.env.DATABASE_APP_PASSWORD);
    else console.warn('Hinweis: DATABASE_APP_ROLE fehlt. Fitsune läuft dann mit dem Datenbankbenutzer, der auch Tabellen löschen darf.');
    const installed = await installSde(process.env.DATA_DIR || 'data');
    if (installed) console.log(`Spieldaten ${installed} aus dem installierten Paket übernommen.`);
  } finally {
    await sql.end();
  }
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    // The message only: the error object can carry the connection string.
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
