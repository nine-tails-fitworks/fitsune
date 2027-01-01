// What the pages about rooms share.
import { error, fail, type RequestEvent } from '@sveltejs/kit';
import { ROOM_TEXTS } from '../../rooms/texts.ts';
import { oneLine } from '../../sim/engine.ts';
import { listCharacters } from '../auth/characters.ts';
import { getDb } from '../db.ts';
import { requireTake } from '../limits.ts';
import { joinRoom } from './rooms.ts';

/** Each adds a line to the log of a room. */
export const JOINS = { name: 'room joins', max: 30, windowMs: 3_600_000 };

export async function join(event: RequestEvent, accountId: string, roomId: string, characterId: number) {
  requireTake(JOINS, accountId, event, ROOM_TEXTS.joins);
  const result = await joinRoom(getDb(), accountId, roomId, characterId);
  if (result === true) return { message: ROOM_TEXTS.takesPart };
  // Joining is refused to nobody for a right, only to who is banned.
  if (result === 'BANNED') {
    const own = (await listCharacters(getDb(), accountId)).find(({ id }) => id === characterId);
    return fail(403, { message: ROOM_TEXTS.banned(oneLine(own?.name ?? '')) });
  }
  if (result === 'FULL') return fail(409, { message: ROOM_TEXTS.circleFull });
  return result === 'NOT_FOUND' ? error(404, ROOM_TEXTS.unknownRoom) : fail(409, { message: ROOM_TEXTS.stale });
}
