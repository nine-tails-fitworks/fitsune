import type { Names, Sde } from '@eveshipfit/sde-loader';
import { texts } from '../i18n.ts';

/** What stands for something the game data do not know. */
export const UNNAMED = texts({
  de: { type: (id: number) => `Typ ${id}`, group: (id: number) => `Gruppe ${id}` },
  en: { type: (id) => `Type ${id}`, group: (id) => `Group ${id}` },
});

/** Finds a type by its name in any language of the game. English comes first: `names` has some of them for an older type of the same name. */
export const typeFinder = (sde: Sde, names: Names | undefined) => (name: string): number | undefined => {
  const type = sde.typeByName(name) ?? sde.type(names?.typeId(name) || -1);
  return type?.published ? type.id : undefined;
};

/** So many pieces of a charge fill a module, by its size alone, as far as the game data say. */
export const magazineOf = (sde: Sde) => (module: number, charge: number): number =>
  Math.max(1, Math.floor((sde.type(module)?.capacity ?? 0) / (sde.type(charge)?.volume || Infinity) + 1e-3));
