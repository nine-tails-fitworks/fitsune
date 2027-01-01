import { z } from 'zod';
import type { Clone } from '../bench/pilot.ts';
import type { Query } from './db.ts';
import { strangeName } from './market/structures.ts';
import { placeNames } from './where.ts';

export type StoredClone = Omit<Clone, 'name'> & { /** Empty when the player has given none. */ name: string; place: string };

/** Where the home station is does not matter here. */
export const clonesSchema = z
  .object({
    jump_clones: z
      .array(
        z.object({
          jump_clone_id: z.int().positive(),
          name: strangeName.nullish(),
          location_id: z.int().positive(),
          location_type: z.enum(['station', 'structure']),
          implants: z.array(z.int().positive()).max(100),
        }),
      )
      .max(100),
  })
  .transform(({ jump_clones }): StoredClone[] =>
    jump_clones.map((clone) => ({ id: clone.jump_clone_id, name: clone.name ?? '', place: `${clone.location_type}:${clone.location_id}`, implants: clone.implants })),
  );

/** One without a name of its own is called like its place. */
export async function shownClones(sql: Query, accountId: string, characterId: number, stored: StoredClone[]): Promise<Clone[]> {
  if (stored.length === 0) return [];
  const nameOf = await placeNames(sql, accountId, 'clones', characterId);
  return stored.map(({ id, name, place, implants }) => ({ id, name: name || nameOf(place), implants }));
}
