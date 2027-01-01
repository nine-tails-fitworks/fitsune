import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sdePackage from '@eveshipfit/sde/package.json' with { type: 'json' };

const PACKAGE = 'node_modules/@eveshipfit/sde/dist';
/** The version of the package is major.build.patch. */
export const BUILD = Number(sdePackage.version.split('.')[1]);
/** Where each file keeps its build number. */
const FILES = { 'sde.dat': 104, 'names.dat': 36 };

export type GameData = {
  dir: string;
  /** Adds a version. Another `build` than that of the package is written into the files. */
  add(version: string, build?: number): Promise<void>;
  /** Points state.json to a version, as an update does. */
  use(version: string, previous?: string[]): Promise<void>;
  remove(): Promise<void>;
};

/** A data directory with the game data of the installed package as version 14.0.0. */
export async function gameData(): Promise<GameData> {
  const dir = await mkdtemp(join(tmpdir(), 'fitsune-data-'));
  const data: GameData = {
    dir,
    async add(version, build = BUILD) {
      const target = join(dir, 'sde', version);
      await mkdir(target, { recursive: true });
      for (const [name, offset] of Object.entries(FILES)) {
        if (build === BUILD) {
          await copyFile(join(PACKAGE, name), join(target, name));
          continue;
        }
        const bytes = await readFile(join(PACKAGE, name));
        if (bytes.readInt32LE(offset) !== BUILD) throw new Error(`${name} has its build number somewhere else now`);
        bytes.writeInt32LE(build, offset);
        await writeFile(join(target, name), bytes);
      }
    },
    use: (version, previous = []) =>
      writeFile(join(dir, 'sde', 'state.json'), JSON.stringify({ current: version, previous, skip: null })),
    remove: () => rm(dir, { recursive: true, force: true, maxRetries: 5 }),
  };
  await data.add('14.0.0');
  await data.use('14.0.0');
  return data;
}
