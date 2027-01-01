import type { RoomKind } from '../../rooms/texts.ts';
import type { Query, Sql } from '../db.ts';
import { recordEvent } from '../events.ts';
import { joinsByItself, lockFacts, ofPlayers } from './access.ts';
import { renew, renewDirector } from './affiliation.ts';
import { CHECK_MS } from './deadlines.ts';
import { writeLog } from './log.ts';
import { endMembership } from './membership.ts';

/** NOT_FOUND: not the own character, or nothing it can know of. FORBIDDEN: it does not lead. STALE: EVE has not just confirmed it. */
export type Refusal = 'NOT_FOUND' | 'FORBIDDEN' | 'STALE';
/** Only said to the player whose character it is. */
export type JoinRefusal = Exclude<Refusal, 'FORBIDDEN'> | 'BANNED' | 'FULL';
type Standing = { eveId: number; name: string; isLead: boolean; isFresh: boolean };

/**
 * Opens the room of the corporation or alliance of this character and joins it, or only joins it when somebody else was
 * quicker. Only for who leads it, and not for corporations of the game.
 */
export async function openRoom(sql: Sql, accountId: string, characterId: number, kind: 'corporation' | 'alliance'): Promise<{ roomId: string } | Refusal> {
  const known = await standingOf(sql, accountId, characterId, kind);
  if (!known) return 'NOT_FOUND';
  if (!known.isLead) return 'FORBIDDEN';
  if (!(await renewDirector(sql, accountId, characterId))) return 'STALE';
  return sql.begin(async (tx): Promise<{ roomId: string } | Refusal> => {
    if (!(await lockOwn(tx, accountId, characterId))) return 'NOT_FOUND';
    const standing = await standingOf(tx, accountId, characterId, kind);
    if (!standing) return 'NOT_FOUND';
    if (!standing.isLead) return 'FORBIDDEN';
    if (!standing.isFresh) return 'STALE';
    // Waits for somebody who is opening it right now.
    const [opened] = await tx<{ id: string }[]>`
      insert into room (kind, eve_id, name) values (${kind}, ${standing.eveId}, ${standing.name}) on conflict (kind, eve_id) do nothing returning id`;
    const [room] = opened ? [opened] : await tx<{ id: string }[]>`select id from room where kind = ${kind} and eve_id = ${standing.eveId}`;
    // Deleted as an empty one in this very moment.
    if (!room) return 'STALE';
    if (opened) {
      await writeLog(tx, room.id, { kind: 'opened', actor: characterId });
      await recordEvent(tx, accountId, 'room_opened');
    }
    await addMember(tx, room.id, characterId, opened === undefined);
    return { roomId: room.id };
  });
}

/**
 * Into the room of the own corporation or alliance, or into a circle of friends to which one of them is invited, while
 * somebody leads it. Any other circle is not found here: it takes an invitation. FULL: only a circle.
 * `byItself`: nobody has asked for it, so not when the player has declined it.
 */
export async function joinRoom(sql: Sql, accountId: string, roomId: string, characterId: number, byItself = false): Promise<true | JoinRefusal> {
  /** `banned`: known only to who is in the corporation or alliance of the room. In a circle it looks like none. */
  const look = async (query: Query): Promise<{ kind: RoomKind; joined: boolean; isFresh: boolean; banned: boolean } | undefined> => {
    const [room] = await query<{ kind: RoomKind; joined: boolean; isFresh: boolean; banned: boolean }[]>`
      select room.kind, coalesce(is_member, false) as joined, coalesce(room_access.is_fresh, false) as "isFresh", room_access.room_id is null as banned
      from room left join room_access on room_access.room_id = room.id and room_access.character_id = ${characterId} and room_access.account_id = ${accountId}
      where room.id = ${roomId} and (room.kind <> 'friends' and exists (select from standing where standing.kind = room.kind and standing.eve_id = room.eve_id
          and character_id = ${characterId} and standing.account_id = ${accountId})
        or room.kind = 'friends' and lead_character_id is not null and room_access.room_id is not null
          and exists (select from room_guest join standing using (kind, eve_id) where room_id = room.id and character_id = ${characterId}))`;
    return room;
  };
  // Before EVE is asked, so that a foreign room and an unknown one take as long.
  if (!(await look(sql))) return 'NOT_FOUND';
  if (!(await renew(sql, accountId, characterId, 3000))) return 'STALE';
  return sql.begin(async (tx): Promise<true | JoinRefusal> => {
    if (!(await lockOwn(tx, accountId, characterId))) return 'NOT_FOUND';
    // Whoever bans holds the room, and what has changed until then is seen by the next query.
    await tx`select from room where id = ${roomId} for no key update`;
    const room = await look(tx);
    if (!room) return 'NOT_FOUND';
    if (room.banned) return 'BANNED';
    if (room.joined) return true;
    if (byItself && (await tx`select from room_declined join room using (kind, eve_id) where room.id = ${roomId} and character_id = ${characterId} and what = 'part'`).length > 0) return 'NOT_FOUND';
    // Nobody comes in on an old answer, only on one of now.
    const [current] = await tx`select from character where id = ${characterId} and answered_at(affiliation_checked_at) > now() - ${CHECK_MS} * interval '1 millisecond'`;
    if (!room.isFresh || !current) return 'STALE';
    if (room.kind === 'friends' && (await isFull(tx, roomId))) return 'FULL';
    await addMember(tx, roomId, characterId, true, room.kind === 'friends');
    return true;
  });
}

/**
 * At once, also while EVE is silent or the access rests: it is the player's own character. In the group of its corporation
 * it stays out from then on, and whoever is not in it yet declines it like this.
 */
export async function leaveRoom(sql: Sql, accountId: string, roomId: string, characterId: number): Promise<boolean> {
  return sql.begin(async (tx) => {
    if (!(await lockOwn(tx, accountId, characterId))) return false;
    const left = await endMembership(tx, roomId, characterId, 'left');
    const { count } = await tx`
      insert into room_declined (character_id, kind, eve_id, what) select ${characterId}, room.kind, room.eve_id, 'part' from room
      where room.id = ${roomId} and room.kind = 'corporation' and (${left} or not is_banned(room.id, ${characterId}) and exists (select from standing where standing.kind = room.kind and standing.eve_id = room.eve_id and character_id = ${characterId}))
      on conflict do nothing`;
    return left || count > 0;
  });
}

/**
 * With a visit one character of the account, the main before the others, and only into a group where none of its characters
 * is yet. Two that come at once belong together for everybody who looks: so the others follow with joinSome.
 */
export async function joinFirst(sql: Sql, accountId: string): Promise<void> {
  const [due] = await sql<{ roomId: string; characterId: number }[]>`
    select room.id as "roomId", standing.character_id as "characterId" from standing join room on room.kind = standing.kind and room.eve_id = standing.eve_id
      join account on account.id = standing.account_id
    where standing.account_id = ${accountId} and is_fresh and ${joinsByItself(sql)}
      and not exists (select from membership join character on character.id = membership.character_id where room_id = room.id and character.account_id = ${accountId})
    order by standing.character_id is not distinct from main_character_id desc, standing.character_id limit 1`;
  if (due) await joinRoom(sql, accountId, due.roomId, due.characterId, true);
}

/** For the worker: each that may come does so with this chance in a run. Nothing about when says whose character it is. */
export async function joinSome(sql: Sql, chance: number, signal: AbortSignal): Promise<number> {
  const due = await sql<{ accountId: string; roomId: string; characterId: number }[]>`
    select standing.account_id as "accountId", room.id as "roomId", standing.character_id as "characterId"
    from standing join room on room.kind = standing.kind and room.eve_id = standing.eve_id
    where is_fresh and ${joinsByItself(sql)} and random() < ${chance} order by random()`;
  let joined = 0;
  for (const { accountId, roomId, characterId } of due) {
    if (signal.aborted) break;
    if ((await joinRoom(sql, accountId, roomId, characterId, true)) === true) joined++;
  }
  return joined;
}

/**
 * Whoever adds or ends a membership holds the character like this, so an affiliation that is just being stored, an
 * unlinking and an appointment either are done or wait. Account, character, what EVE says, like in inRoom.
 */
export async function lockOwn(tx: Query, accountId: string, characterId: number): Promise<boolean> {
  await tx`select from account where id = ${accountId} for key share`;
  const own = await tx`select from character where id = ${characterId} and account_id = ${accountId} for no key update`;
  await lockFacts(tx, [characterId]);
  return own.length > 0;
}

/** What counts is what it says after the locks, in a query of its own. */
async function standingOf(tx: Query, accountId: string, characterId: number, kind: 'corporation' | 'alliance'): Promise<Standing | undefined> {
  const [standing] = await tx<Standing[]>`
    select standing.eve_id as "eveId", name, is_lead as "isLead", is_fresh as "isFresh"
    from standing join eve_group on eve_group.kind = standing.kind and eve_group.eve_id = standing.eve_id
    where character_id = ${characterId} and account_id = ${accountId} and standing.kind = ${kind} and ${ofPlayers(tx)}`;
  return standing;
}

export const MAX_MEMBERS = 100;
/** Of a circle. After the lock on the room. */
export async function isFull(tx: Query, roomId: string): Promise<boolean> {
  return (await tx<{ n: number }[]>`select count(*)::int as n from membership where room_id = ${roomId}`)[0]!.n >= MAX_MEMBERS;
}

/** After the lock on the room, and once it is sure that the character is not banned. */
export async function addMember(tx: Query, roomId: string, characterId: number, logged: boolean, asGuest = false): Promise<void> {
  // Before the membership, and also when it is null already: the cleanup looks at this row again before it deletes the room.
  await tx`update room set empty_since = null where id = ${roomId}`;
  // What it can fly is shown until the player switches that off, and after that also when it comes back.
  const { count } = await tx`
    insert into membership (room_id, character_id, as_guest, share_fly)
    values (${roomId}, ${characterId}, ${asGuest}, not exists (select from room_declined join room using (kind, eve_id) where room.id = ${roomId} and character_id = ${characterId} and what = 'fly'))
    on conflict do nothing`;
  if (count === 0) return;
  await tx`delete from room_declined using room where room.id = ${roomId} and character_id = ${characterId} and room_declined.kind = room.kind and room_declined.eve_id = room.eve_id and what = 'part'`;
  if (logged) await writeLog(tx, roomId, { kind: 'joined', actor: characterId });
  await tx`delete from room_ended using room where room.id = ${roomId} and character_id = ${characterId} and room_ended.kind = room.kind and room_ended.name = room.name`;
}
