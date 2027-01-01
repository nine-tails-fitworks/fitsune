import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Names, Sde } from '@eveshipfit/sde-loader';
import { categoryOf, UNKNOWN_CLASS } from '../../hangar/categories.ts';
import { locale, texts } from '../../i18n.ts';
import { typeFinder } from '../../market/type-names.ts';
import { log } from '../log.ts';
import { gameDataDir, ReaderError } from './reader.ts';

const TEXTS = texts({ de: { unnamed: (id: number) => `Schiffstyp ${id}` }, en: { unnamed: (id) => `Ship type ${id}` } });

let loaded: { dir: string; sde: Sde } | undefined;
let names: { sde: Sde; names: Names } | undefined;

/** The current game data, undefined without any. */
export async function serverSde(): Promise<Sde | undefined> {
  try {
    const dir = await gameDataDir();
    if (loaded?.dir !== dir) loaded = { dir, sde: new Sde(await readFile(join(dir, 'sde.dat'))) };
    return loaded.sde;
  } catch (error) {
    // Pages also work without them. A ReaderError is either normal before the first download or logged already.
    if (!(error instanceof ReaderError)) log('error', 'game data not readable', { error });
    return undefined;
  }
}

/** Gives the name of a ship from the current game data. Without the data it only says the number. */
export async function shipNames(): Promise<(typeId: number) => string> {
  const sde = await serverSde();
  return (typeId) => sde?.type(typeId)?.name ?? TEXTS.unnamed(typeId);
}

/** The name, class and category of a hull. */
export async function hulls() {
  const [sde, nameOf] = [await serverSde(), await shipNames()];
  return (typeId: number) => {
    const known = sde?.type(typeId);
    return { ship: nameOf(typeId), group: (known && sde?.group(known.groupId)?.name) ?? UNKNOWN_CLASS[locale()], category: categoryOf(known, sde) };
  };
}

/** Finds a type by its name in any language of the game. Undefined without game data. */
export async function serverTypes(): Promise<{ sde: Sde; find: ReturnType<typeof typeFinder> } | undefined> {
  const sde = await serverSde();
  if (!sde) return undefined;
  // Only for those who paste a list, because it takes as much memory again.
  if (names?.sde !== sde) names = { sde, names: new Names(await readFile(join(loaded!.dir, 'names.dat'))) };
  return { sde, find: typeFinder(sde, names.names) };
}
