// npm run backup, npm run backup:list and npm run backup:restore -- <file>
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { rename, rm, stat } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { basename, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { backupDirs, backupsIn, backUpAndSay, loadBackup, readBackup } from '../src/lib/server/backup.ts';
import { readConfig } from '../src/lib/server/config.ts';
import { connect } from '../src/lib/server/db.ts';
import { migrate, refuseStrange } from '../src/lib/server/migrate.ts';
import { decryptToken } from '../src/lib/server/tokens.ts';
import { APP_PORT, appEnv, DATABASE_FOLDERS, EVE_SETTINGS, localDatabase, portInUse, prepareEnv } from './dev.ts';
import { backupCommand } from './env.ts';
import { localPostgres, stopWithPgCtl } from './postgres.ts';
import { list, when } from './server.ts';

type Env = Record<string, string | undefined>;

const running = () => new Error('Fitsune läuft noch. Beende es mit Strg+C und versuche es dann noch einmal.');

/** Virus scanners hold files of a folder for a moment after the database has ended. */
async function move(from: string, to: string): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      return await rename(from, to);
    } catch (error) {
      if (tries === 20) throw error;
      await sleep(500);
    }
  }
}

/** Whether TOKEN_KEYS is the one this row of character_token was encrypted with. */
function opens(row: string, columns: string[], env: Env): boolean {
  const cell = (name: string) => row.trimEnd().split('\t')[columns.indexOf(name)]!;
  try {
    const { tokenKeys } = readConfig(appEnv(env, 'http://127.0.0.1:1', null));
    // COPY writes bytes as \\x and hex digits.
    decryptToken({ ciphertext: Buffer.from(cell('ciphertext').slice(3), 'hex'), keyId: cell('key_id') }, Number(cell('character_id')), tokenKeys);
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds a new database from this file beside the one there is, and only when it is complete puts it in its place. The
 * old folder is moved aside. `appPort` is the port of the app: taken, it runs, and held here, it cannot start meanwhile.
 */
export async function restore(
  path: string,
  { dataDir, env, appPort }: { dataDir: string; env: Env; appPort: number },
  say: (line: string) => void = console.log,
): Promise<void> {
  if (!existsSync(path)) throw new Error(`Die Datei ${path} gibt es nicht. "${backupCommand('list')}" zeigt alle Sicherungen.`);
  const url = env.DATABASE_URL ?? '';
  const local = localDatabase(url);
  if (!local) {
    throw new Error('In DATABASE_URL steht eine eigene Datenbank. Zurückspielen geht nur in die von Fitsune: Leere die Zeile DATABASE_URL= in .env.');
  }
  let keysFit = true;
  const head = await readBackup(path, async ({ name, columns }, rows) => {
    let first = true;
    for await (const row of rows) {
      if (first && name === 'character_token') keysFit = opens(row.toString(), columns, env);
      first = false;
    }
  });
  await refuseStrange(head.migrations);

  if (await portInUse(appPort)) throw running();
  const guard = createServer((socket) => socket.destroy()).listen(appPort, '127.0.0.1');
  await once(guard, 'listening').catch(() => Promise.reject(running()));
  try {
    if (await portInUse(local.port)) {
      throw new Error('Die Datenbank läuft noch, vielleicht nach einem Absturz. Starte Fitsune einmal, beende es mit Strg+C und versuche es dann noch einmal.');
    }
    const folder = join(dataDir, DATABASE_FOLDERS[head.kind === 'echt' ? 'real' : 'fake']);
    const [unfinished, ready] = [`${folder}-neu`, `${folder}-fertig`];
    // Left by a restore that was cut off. The backup it came from is still there.
    if (existsSync(unfinished)) await stopWithPgCtl(unfinished).catch(() => {});
    for (const left of [unfinished, ready]) await rm(left, { recursive: true, force: true, maxRetries: 5 });

    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address() as AddressInfo;
    probe.close();
    await once(probe, 'close');
    const lacks = head.kind === 'echt' ? lacking(env, keysFit) : [];
    if (lacks.length > 0) say(['Deine Fits kommen gleich zurück. Es fehlt aber etwas in .env:', ...lacks].join('\n'));
    say(`Spiele die Sicherung vom ${when(new Date(head.made))} in eine neue Datenbank ein.`);
    const user = new URL(url).username;
    let skipped: Awaited<ReturnType<typeof loadBackup>> = [];
    const server = localPostgres({ databaseDir: unfinished, user, password: local.password, port, persistent: true });
    try {
      await server.start();
      const sql = connect(`postgres://${user}:${local.password}@127.0.0.1:${port}/postgres`);
      try {
        await migrate(sql, undefined, { only: head.migrations.map(({ name }) => name) });
        skipped = await loadBackup(sql, path);
        const newer = await migrate(sql);
        if (newer.length > 0) say(`Auf den neuesten Stand gebracht: ${newer.join(', ')}.`);
      } finally {
        await sql.end();
      }
    } catch (error) {
      await server.stop();
      await rm(unfinished, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
      throw error;
    }
    await server.stop();

    // From here on `finishRestore` ends what is cut off.
    await move(unfinished, ready);
    const old = `${folder}-alt-${new Date().toISOString().replaceAll(/[:.]/g, '-')}`;
    const hadOne = existsSync(folder);
    if (hadOne) await move(folder, old);
    await move(ready, folder);
    const total = (tables: { rows: number }[]) => tables.reduce((sum, { rows }) => sum + rows, 0);
    say(`Fertig: ${total(head.tables) - total(skipped)} Zeilen aus ${head.tables.length - skipped.length} Tabellen sind zurück.`);
    for (const { name, rows } of skipped) say(`Nicht zurückgespielt: die Tabelle ${name} mit ${rows} Zeilen. Dieses Fitsune kennt sie nicht. In der Datei bleibt sie.`);
    if (hadOne) say(`Die alte Datenbank liegt unverändert in ${resolve(old)}. Wenn alles stimmt, kannst du diesen Ordner löschen.`);
    if (head.tables.some(({ name, rows }) => ['ai_month', 'ai_share'].includes(name) && rows > 0)) {
      say('Was der Berater seit dieser Sicherung gekostet hat, kennt Fitsune nicht mehr. Es kann AI_MONTHLY_USD und die Beträge, die Spieler für ihre Freigaben gesetzt haben, in diesem Monat um so viel überschreiten.');
      say('KI-Freigaben, die nach dieser Sicherung beendet wurden, gelten wieder. Sieh deine durch und sag den Spielern, dass sie es auch tun.');
    }
    if (lacks.length > 0) say(['Bevor du Fitsune startest, fehlt noch etwas in .env:', ...lacks].join('\n'));
    else if (head.kind === 'attrappe' && EVE_SETTINGS.some((name) => env[name]?.trim())) {
      say('Das war eine Sicherung der EVE-Attrappe. In .env steht aber das echte EVE, deshalb öffnet Fitsune die andere Datenbank.');
    } else say('Starte jetzt Fitsune.');
  } finally {
    guard.close();
  }
}

/** What is missing in .env for a backup of the real EVE, and what to do. */
function lacking(env: Env, keysFit: boolean): string[] {
  const settings = EVE_SETTINGS.filter((name) => !env[name]?.trim());
  if (settings.length === 0 && keysFit) return [];
  return [
    'Am einfachsten: Hast du die alte .env noch, lege sie in den Ordner von Fitsune und spiele diese Sicherung danach noch einmal zurück. Dann fehlt nichts.',
    'Ohne die alte .env:',
    ...(settings.length > 0
      ? [`- Fülle in .env diese Zeilen aus: ${settings.join(', ')}. Wie das geht, steht in docs/eve-app-einrichten.md. Vorher zeigt Fitsune nur die EVE-Attrappe und nicht deine Fits.`]
      : []),
    ...(keysFit ? [] : ['- Du musst jeden Charakter bei EVE neu anmelden und einen eigenen Schlüssel für den Berater neu eintragen. Die Fits bleiben.']),
  ];
}

async function main([command, file]: string[]): Promise<void> {
  if (command === 'list') return list(backupCommand('restore'));
  if (command === 'restore') {
    if (!file) throw new Error(`Welche Sicherung? ${backupCommand('restore')} <Datei>. "${backupCommand('list')}" zeigt alle.`);
    // Also another restore holds it, and nobody else may touch the folders then.
    if (await portInUse(APP_PORT)) throw running();
    const { env, dataDir } = await prepareEnv();
    // A name from the list is enough.
    const path = [file, ...backupDirs(env).map((dir) => join(dir, basename(file)))].find((one) => existsSync(one)) ?? file;
    return restore(path, { dataDir, env, appPort: APP_PORT });
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('In .env fehlt DATABASE_URL. Starte zuerst Fitsune.');
  const sql = connect(url);
  try {
    await backUpAndSay(sql, 'hand');
  } catch (error) {
    throw (error as { code?: string }).code === 'ECONNREFUSED' ? new Error('Die Datenbank läuft nicht. Starte zuerst Fitsune und lass es offen.') : error;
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
