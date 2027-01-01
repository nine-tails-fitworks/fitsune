import type { Role } from '../../rooms/texts.ts';
import type { Query, Sql } from '../db.ts';
import { oneLine } from '../../sim/engine.ts';

export type LogKind =
  | 'opened' | 'joined' | 'left' | 'ended' | 'appointed' | 'dismissed'
  | 'published' | 'visibility' | 'archived' | 'deleted' | 'restored' | 'handed_over' | 'banned' | 'unbanned' | 'invited' | 'uninvited';

/** `actor` is null when nobody did it: EVE said so, or nobody has led a circle before. `name` is what EVE calls somebody or a corporation that was banned or invited, whether or not Fitsune knows it. There is no free text, so nothing private can get in here. */
export async function writeLog(
  tx: Query,
  roomId: string,
  { kind, actor, subject = null, role = null, doctrineId = null, name = null }: { kind: LogKind; actor: number | null; subject?: number | null; role?: Role | null; doctrineId?: string | null; name?: string | null },
): Promise<void> {
  await tx`insert into room_log (room_id, kind, actor_id, subject_id, role, doctrine_id, name)
    values (${roomId}, ${kind}, ${actor}, ${subject}, ${role}, ${doctrineId}, ${name})`;
}

/** Names are null for a character that is gone. */
export type Act = { kind: LogKind; at: Date; actor: string | null; subject: string | null; hasSubject: boolean; role: Role | null };
/** `day` is a UTC date such as 2026-12-26. */
export type Move = { kind: LogKind; day: string; name: string | null };
export const LOG_ROWS = 200;

/**
 * The last LOG_ROWS of each, for managers and leaders of the room. `acts`: what somebody did with a right. `bans`: also whom
 * the lead has invited by name. `moves`: who came and went, by day and name only: two characters whose memberships end in
 * the same second belong to one player, and nobody may see that.
 * Apart, so that nobody can push an appointment out of sight by coming and going, nor a moderator by banning and lifting.
 */
export async function readLog(sql: Sql, accountId: string, roomId: string): Promise<{ acts: Act[]; bans: Act[]; moves: Move[] }> {
  const clean = (name: string | null) => name && oneLine(name);
  const allowed = sql`exists (select from room_access where room_access.room_id = room_log.room_id and account_id = ${accountId} and is_manager)`;
  const moving = sql`room_log.kind in ('joined', 'left', 'ended')`;
  const banning = sql`room_log.kind in ('banned', 'unbanned', 'invited', 'uninvited')`;
  const actsOf = async (which: typeof moving) => (await sql<Act[]>`
    select room_log.kind, at, actor.name as actor, coalesce(room_log.name, subject.name) as subject, room_log.kind in ('appointed', 'dismissed') as "hasSubject", role
    from room_log left join character actor on actor.id = actor_id left join character subject on subject.id = subject_id
    where room_id = ${roomId} and ${allowed} and ${which} order by at desc, room_log.id desc limit ${LOG_ROWS}`)
    .map((act) => ({ ...act, actor: clean(act.actor), subject: clean(act.subject) }));
  const moves = await sql<Move[]>`
    select room_log.kind, to_char(at at time zone 'UTC', 'YYYY-MM-DD') as day, character.name
    from room_log left join character on character.id = coalesce(actor_id, subject_id)
    where room_id = ${roomId} and ${allowed} and ${moving}
    order by day desc, character.name, character.id, room_log.kind limit ${LOG_ROWS}`;
  return {
    acts: await actsOf(sql`not ${moving} and not ${banning}`),
    bans: await actsOf(banning),
    moves: moves.map((move) => ({ ...move, name: clean(move.name) })),
  };
}
