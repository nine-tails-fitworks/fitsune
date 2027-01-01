import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { backupDirs, outdated, type BackupFile } from '../src/lib/server/backup.ts';
import { completeEnv, finishRestore, realBeside } from '../tools/dev.ts';

const DAY = 86_400_000;
const NOW = new Date('2026-12-28T12:00:00Z');
const file = (daysAgo: number, more: Partial<BackupFile & { good: boolean; state: string }> = {}) => ({
  path: `${daysAgo}`, name: `${daysAgo}`, kind: 'echt' as const, reason: 'tag' as const, made: new Date(NOW.getTime() - daysAgo * DAY), partial: false, good: true, state: `${daysAgo}`, ...more,
});
const kept = (files: ReturnType<typeof file>[]) => {
  const gone = new Set(outdated(files, NOW));
  return files.filter((one) => !gone.has(one)).map(({ path }) => path);
};

test('seven days stay, then one for each week, and nothing for longer than four weeks', () => {
  const files = Array.from({ length: 40 }, (_, i) => file(i));
  // Weeks begin on a Thursday here, as the count of days since 1970 does.
  expect(kept(files)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '12', '19', '26']);
  // Day after day the ones that are left still cover four weeks.
  let left = files;
  for (let day = 1; day <= 40; day++) {
    const now = new Date(NOW.getTime() + day * DAY);
    left = [{ ...file(-day) }, ...left];
    const gone = new Set(outdated(left, now));
    left = left.filter((one) => !gone.has(one));
    const ages = left.map(({ made }) => (now.getTime() - made.getTime()) / DAY);
    expect(ages.filter((age) => age < 7)).toHaveLength(7);
    for (const from of [7, 14, 21]) expect(ages.some((age) => age >= from - 1 && age < from + 7), `${day}: ${ages}`).toBe(true);
    expect(Math.max(...ages)).toBeLessThan(28);
  }
});

test('the last three before migrations stay beside the others, also not for longer than four weeks', () => {
  const migration = (daysAgo: number, more = {}) => file(daysAgo, { reason: 'migration', path: `m${daysAgo}`, ...more });
  expect(kept([file(1), migration(1), migration(2), migration(3), migration(4)])).toEqual(['1', 'm1', 'm2', 'm3']);
  expect(kept([migration(20), migration(27), migration(29)])).toEqual(['m20', 'm27']);
});

test('a broken file never takes the place of a good one', () => {
  expect(kept([file(12, { good: false }), file(13)])).toEqual(['12', '13']);
  const broken = [1, 2, 3].map((ago) => file(ago, { reason: 'migration', good: false }));
  expect(kept([...broken, file(4, { reason: 'migration' })])).toHaveLength(4);
  expect(kept([file(8), file(29, { good: false })])).toEqual(['8']);
});

test('what is older than four weeks stays until a good file has been there for a week', () => {
  const old = [file(30), file(35), file(45)];
  for (const young of [[], [file(0)], [file(0), file(6)], [file(0), file(10, { good: false })], [file(-400)]]) {
    expect(kept([...young, ...old]), `${young.map(({ path }) => path)}`).toEqual([...young, ...old].map(({ path }) => path));
  }
  expect(kept([file(0), file(7), ...old])).toEqual(['0', '7']);
  // The good one may lie in the other folder.
  expect(outdated(old, NOW, [...old, file(7)])).toHaveLength(3);
});

test('tries of the same migration count once', () => {
  const tries = [0.1, 0.2, 0.3, 0.4].map((ago) => file(ago, { reason: 'migration', state: 'same' }));
  expect(kept([...tries, file(3, { reason: 'migration' }), file(9, { reason: 'migration' }), file(10, { reason: 'migration' })])).toEqual(['0.1', '3', '9']);
});

test('nobody is told to delete a database, and a real one beside the fake one is named', () => {
  let said = '';
  try {
    completeEnv('', ['postgres']);
  } catch (error) {
    said = (error as Error).message;
  }
  expect(said).toContain('umbenennen');
  expect(said).not.toContain('löschen');
  expect(realBeside('fake', () => true)).toMatch(/nicht weg.*data\/postgres\..*EVE_CLIENT_ID.*eve-app-einrichten/s);
  expect(realBeside('fake', (folder) => folder !== 'postgres')).toBeNull();
  expect(realBeside('real', () => true)).toBeNull();
});

test('a half-written file goes after a day, when nobody can still be writing it', () => {
  expect(kept([file(0.5, { partial: true, good: false }), file(1.5, { partial: true, good: false })])).toEqual(['0.5']);
});

test('BACKUP_DIR comes first and the data folder is what is left without it', () => {
  expect(backupDirs({})).toEqual([join('data', 'sicherung')]);
  expect(backupDirs({ BACKUP_DIR: ' ', DATA_DIR: 'x' })).toEqual([join('x', 'sicherung')]);
  expect(backupDirs({ BACKUP_DIR: 'E:\\Fitsune' })).toEqual(['E:\\Fitsune', join('data', 'sicherung')]);
});

test('a restore that was cut off while it switched is finished, and one cut off before that changes nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fitsune-switch-'));
  const [folder, ready] = [join(dir, 'postgres'), join(dir, 'postgres-fertig')];
  const make = (path: string, version: string) => (mkdirSync(path), writeFileSync(join(path, 'PG_VERSION'), version));
  try {
    await finishRestore(folder);
    expect(existsSync(folder)).toBe(false);
    make(ready, 'new');
    await finishRestore(folder);
    expect([existsSync(folder), existsSync(ready)]).toEqual([true, false]);
    make(ready, 'newer');
    await finishRestore(folder);
    expect([existsSync(folder), existsSync(ready)]).toEqual([true, false]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
