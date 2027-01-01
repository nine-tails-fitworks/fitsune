// Brings the sealed backups of a server to this computer: node tools/fetch-backups.ts <folder> [--melden] -- <command>
// The command prints the folder of the server as a tar archive, for example ssh with a key that can do only this.
// This computer asks and the server never gets in here, so whoever breaks into the server cannot delete these copies.
//   --melden   shows a window on Windows when the newest copy here is more than three days old or something is wrong with one
import { execFile, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { SEALED, sealedMade } from '../src/lib/server/backup.ts';
import { isSealed } from '../src/lib/server/seal.ts';

const DAY = 86_400_000;
/** The one of Windows: that of Git takes the C: of a path for a computer. */
export const TAR = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

/** Something the player has to look at, however new the other copies are. */
class Suspicious extends Error {}

async function download(command: string[], to: string): Promise<void> {
  const child = spawn(command[0]!, command.slice(1), { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true, timeout: 300_000 });
  const ended = new Promise<number | null>((resolve, reject) => child.on('error', reject).on('close', resolve));
  try {
    const [code] = await Promise.all([ended, pipeline(child.stdout, createWriteStream(to))]);
    if (code !== 0) throw new Error(`Code ${code}`);
  } catch (cause) {
    throw new Error(`Der Server ist nicht erreichbar oder gibt nichts heraus: ${(cause as Error).message}`, { cause });
  }
}

/** On the disk and read again before it gets its name. */
async function keep(bytes: Buffer, path: string): Promise<void> {
  const temporary = `${path}.tmp`;
  const file = await open(temporary, 'w', 0o600);
  try {
    await file.writeFile(bytes);
    await file.sync();
  } finally {
    await file.close();
  }
  if (!(await readFile(temporary)).equals(bytes)) throw new Error(`${path} ließ sich nicht richtig schreiben.`);
  await rename(temporary, path);
}

const copiesIn = async (dir: string) => (await readdir(dir)).filter((name) => sealedMade(name)).sort();
/** No backup is made tomorrow. Counted as the newest one, such a file would hide for years that no others come. */
const isFuture = (name: string, now: number) => sealedMade(name)!.getTime() > now + DAY;
const newestIn = async (dir: string, now: number) => Math.max(0, ...(await copiesIn(dir)).filter((name) => !isFuture(name, now)).map((name) => sealedMade(name)!.getTime()));

export async function fetchBackups(dir: string, command: string[], now = new Date()): Promise<{ fetched: string[]; deleted: string[] }> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const work = await mkdtemp(join(dir, '.holen-'));
  const fetched: string[] = [];
  const wrong: string[] = [];
  try {
    const [archive, out] = [join(work, 'archiv.tar'), join(work, 'neu')];
    await mkdir(out);
    await download(command, archive);
    await promisify(execFile)(TAR, ['-xf', archive, '-C', out], { windowsHide: true });
    for (const name of await copiesIn(out)) {
      if (isFuture(name, now.getTime())) {
        wrong.push(`${name} hat auf dem Server ein Datum in der Zukunft und wird nicht geholt.`);
        continue;
      }
      const there = join(out, name);
      const bytes = (await lstat(there)).isFile() ? await readFile(there) : Buffer.alloc(0);
      if (!isSealed(bytes)) {
        wrong.push(`${name} ist auf dem Server keine versiegelte Sicherung.`);
        continue;
      }
      const own = await readFile(join(dir, name)).catch(() => null);
      if (own?.equals(bytes)) continue;
      // After a crash of the computer a file can be full of zeros.
      if (own && isSealed(own)) {
        wrong.push(`${name} ist auf dem Server jetzt anders als hier. Die Kopie hier bleibt, wie sie ist.`);
        continue;
      }
      await keep(bytes, join(dir, name));
      fetched.push(name);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  if (wrong.length > 0) throw new Suspicious(wrong.join('\n'));
  if (now.getTime() - (await newestIn(dir, now.getTime())) > 2 * DAY) throw new Error(`Seit zwei Tagen gibt es keine neue ${SEALED.slice(1)}e Sicherung.`);
  // The privacy page promises that a deleted account is gone from here as well.
  const deleted = (await copiesIn(dir)).filter((name) => now.getTime() - sealedMade(name)!.getTime() >= 28 * DAY);
  for (const name of deleted) await rm(join(dir, name));
  return { fetched, deleted };
}

if (import.meta.main) {
  const split = process.argv.indexOf('--');
  const [dir, ...flags] = process.argv.slice(2, split < 0 ? undefined : split);
  const command = split < 0 ? [] : process.argv.slice(split + 1);
  try {
    if (!dir || command.length === 0) throw new Error('Wohin und womit? node tools/fetch-backups.ts <Ordner> [--melden] -- <Befehl>');
    const { fetched, deleted } = await fetchBackups(dir, command);
    console.log(`Geholt: ${fetched.length}, gelöscht nach vier Wochen: ${deleted.length}. Alle liegen in ${dir}.`);
  } catch (error) {
    const text = (error as Error).message;
    console.error(text);
    process.exitCode = 1;
    const isOld = dir && Date.now() - (await newestIn(dir, Date.now()).catch(() => 0)) > 3 * DAY;
    if (flags.includes('--melden') && process.platform === 'win32' && (isOld || error instanceof Suspicious)) {
      const show = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'msg.exe');
      await promisify(execFile)(show, [process.env.USERNAME ?? '*', '/TIME:86400', `Fitsune: Die Server-Backups kommen nicht richtig auf diesen PC. ${text}`]).catch(() => {});
    }
  }
}
