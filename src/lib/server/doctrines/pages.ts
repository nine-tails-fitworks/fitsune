// What the pages about doctrines share.
import { error, fail, type RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { DOCTRINE_TEXTS, type DoctrineFit } from '../../doctrine/types.ts';
import { texts } from '../../i18n.ts';
import type { Part } from '../../market/parts.ts';
import { ROOM_TEXTS } from '../../rooms/texts.ts';
import { listCharacters } from '../auth/characters.ts';
import { getDb } from '../db.ts';
import { gameDataDir, readFit, type ReadFit } from '../fits/reader.ts';
import { explain, reading } from '../fits/requests.ts';
import { FitRefused } from '../fits/store.ts';
import type { Rule } from '../limits.ts';
import { refreshFacts } from '../rooms/affiliation.ts';
import { joinFirst } from '../rooms/rooms.ts';
import { getDoctrine, type Refusal, type SeenDoctrine } from './store.ts';

const TEXTS = texts({
  de: { forbidden: 'Dafür reicht dein Recht in dieser Gruppe nicht.', unreadable: (name: string, why: string) => `„${name}“ lässt sich nicht lesen. ${why}` },
  en: { forbidden: 'Your rights in this group are not enough for that.', unreadable: (name, why) => `“${name}” cannot be read. ${why}` },
});

export const CHANGES: Rule = { name: 'doctrines', max: 120, windowMs: 600_000 };
const numberSchema = z.string().regex(/^[1-9]\d{0,8}$/).transform(Number);

/** Malformed, unknown and foreign ids are all the same. */
export function doctrineIdOf({ params }: Pick<RequestEvent, 'params'>): string {
  const id = z.uuid().safeParse(params.id);
  return id.success ? id.data.toLowerCase() : unknownDoctrine();
}
export const unknownDoctrine = (): never => error(404, DOCTRINE_TEXTS.unknown);

/** After EVE was asked where all characters of the account belong, which takes as long for a doctrine that is not there. */
export async function doctrineFor(accountId: string, id: string, version?: string | null): Promise<SeenDoctrine> {
  const number = version ? numberSchema.safeParse(version) : null;
  if (number && !number.success) unknownDoctrine();
  await refreshRooms(accountId);
  return (await getDoctrine(getDb(), accountId, id, number?.data)) ?? unknownDoctrine();
}
export async function refreshRooms(accountId: string): Promise<void> {
  await refreshFacts(getDb(), accountId, (await listCharacters(getDb(), accountId)).map(({ id }) => id));
  await joinFirst(getDb(), accountId);
}

export function refuse(reason: Refusal, more: object = {}) {
  if (reason === 'NOT_FOUND') return unknownDoctrine();
  if (reason === 'FORBIDDEN') return fail(403, { message: TEXTS.forbidden, ...more });
  return fail(409, { message: ROOM_TEXTS.stale, ...more });
}

type Written = Pick<ReadFit, 'eft' | 'eftRolled'> & { parts: Part[] };
const MAX_KEPT = 1000;
// shortcut: kept per process, and only after somebody has read it once. Store it with the version when that takes too long
const kept = new Map<string, Written>();

/** What the engine says about these fits, by id. Throws FitRefused with the name of the one that cannot be read. */
export async function readAll(accountId: string, fits: Pick<DoctrineFit, 'id' | 'name' | 'esf'>[]): Promise<Map<string, Written>> {
  const dir = await gameDataDir();
  const all = new Map<string, Written>();
  for (const { id, name, esf } of fits) {
    const key = `${dir}\n${esf}`;
    let written = kept.get(key);
    if (!written) {
      try {
        const { eft, eftRolled, parts } = await reading(accountId, () => readFit(esf));
        written = { eft, eftRolled, parts };
      } catch (problem) {
        const { status, message } = explain(problem);
        // The others would be a doctrine that lacks something without a word.
        throw status === 400 ? new FitRefused(409, TEXTS.unreadable(name, message)) : problem;
      }
      kept.set(key, written);
      if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
    }
    all.set(id, written);
  }
  return all;
}
