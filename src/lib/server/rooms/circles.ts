// Circles of friends. One belongs to an account, which acts in it as one of its characters. EVE says nothing about them.
import { oneLine } from '../../sim/engine.ts';
import type { Query, Sql } from '../db.ts';
import { recordEvent } from '../events.ts';
import { inRoom, type Actor } from './access.ts';
import { writeLog } from './log.ts';
import { endBanned } from './membership.ts';
import { addMember, isFull, lockOwn } from './rooms.ts';

export const MAX_CIRCLES = 10;
/** NOT_FOUND: no access, or no circle, which looks the same. FORBIDDEN: only who leads. STALE never happens here. */
export type CircleRefusal = 'NOT_FOUND' | 'FORBIDDEN' | 'STALE';

/** For who leads a circle. Everything else that changes who belongs to it, or whom it belongs to, waits meanwhile. */
export async function inCircle<T>(sql: Sql, accountId: string, roomId: string, work: (tx: Query, actor: Actor) => Promise<T>, subjects: number[] = []): Promise<T | CircleRefusal> {
  return inRoom(sql, accountId, roomId, 'lead', async (tx, actor) => {
    const [circle] = await tx`select from room where id = ${roomId} and kind = 'friends'`;
    return circle ? work(tx, actor) : 'NOT_FOUND';
  }, { subjects, exclusive: true });
}

/** Makes the circles of an account come one after the other, so that no two are both the last one allowed. */
async function hasRoomForMore(tx: Query, accountId: string): Promise<boolean> {
  await tx`select from account where id = ${accountId} for no key update`;
  return (await tx<{ n: number }[]>`select count(*)::int as n from room where account_id = ${accountId}`)[0]!.n < MAX_CIRCLES;
}

/** Whoever leads from now on starts without open links and offers. So nobody can tell from them whether the account has changed too. */
async function setLead(tx: Query, roomId: string, before: number | null, characterId: number, accountId: string): Promise<void> {
  await tx`update room set account_id = ${accountId}, lead_character_id = ${characterId}, last_lead_id = ${characterId}, offered_to = null where id = ${roomId}`;
  // Who leads stays, whatever becomes of the corporation that was invited.
  await tx`update membership set as_guest = false where room_id = ${roomId} and character_id = ${characterId}`;
  await tx`delete from invitation where room_id = ${roomId}`;
  await writeLog(tx, roomId, { kind: 'handed_over', actor: before, subject: characterId });
  // A ban of the one before slept until now.
  await endBanned(tx, null, roomId);
}

export async function createCircle(sql: Sql, accountId: string, name: string, characterId: number): Promise<{ roomId: string } | 'NO_CHARACTER' | 'FULL'> {
  return sql.begin(async (tx) => {
    const free = await hasRoomForMore(tx, accountId);
    if (!(await lockOwn(tx, accountId, characterId))) return 'NO_CHARACTER';
    if (!free) return 'FULL';
    const [room] = await tx<{ id: string }[]>`insert into room (kind, account_id, name) values ('friends', ${accountId}, ${name}) returning id`;
    const roomId = room!.id;
    await writeLog(tx, roomId, { kind: 'opened', actor: characterId });
    await addMember(tx, roomId, characterId, false);
    await tx`update room set lead_character_id = ${characterId}, last_lead_id = ${characterId} where id = ${roomId}`;
    await recordEvent(tx, accountId, 'room_opened');
    return { roomId };
  });
}

export const renameCircle = (sql: Sql, accountId: string, roomId: string, name: string): Promise<true | CircleRefusal> =>
  inCircle<true>(sql, accountId, roomId, async (tx) => {
    await tx`update room set name = ${name} where id = ${roomId}`;
    return true;
  });

/** With everything in it. Its members are told that their access has ended. */
export async function deleteCircle(sql: Sql, accountId: string, roomId: string): Promise<true | CircleRefusal> {
  // Locked before the room: one that is deleted with its account right now waits for the room.
  const members = await sql<{ id: number }[]>`
    select character_id as id from membership where room_id = ${roomId}
      and exists (select from room_access where room_access.room_id = ${roomId} and account_id = ${accountId} and is_lead)`;
  return inCircle<true>(sql, accountId, roomId, async (tx) => {
    await tx`insert into room_ended (character_id, kind, name)
      select character_id, kind, room.name from membership join room on room.id = room_id join character on character.id = character_id
      where room_id = ${roomId} and character.account_id <> ${accountId}`;
    await tx`delete from room where id = ${roomId}`;
    return true;
  }, members.map(({ id }) => id));
}

export type LeadChoice = {
  /** `last`: has led last, and leads no more. */
  characters: { id: number; name: string; inside: boolean; last: boolean }[];
  /** Nobody leads, and whoever is chosen may show the others that it belongs to the one who has led. */
  reveals: boolean;
};

/**
 * With which of its characters the owner can lead from now on, those in the circle first. While nobody leads no
 * invitation works and no offer is made. So who joins then can only belong to the owner, and so can a member who leads
 * then, for the one who has an open offer. Then it is only the one who has led last. Another one, if possible of the
 * circle, only if that one is not known or not the owner's any more.
 */
export async function leadChoice(sql: Query, accountId: string, roomId: string): Promise<LeadChoice> {
  const rows = await sql<{ id: number; name: string; inside: boolean; led: boolean; last: boolean }[]>`
    select character.id, character.name, lead_character_id is not null as led,
      exists (select from membership where room_id = room.id and character_id = character.id) as inside,
      character.id is not distinct from last_lead_id as last
    from room join character on character.account_id = room.account_id
    where room.id = ${roomId} and room.account_id = ${accountId} and room.kind = 'friends' and character.id is distinct from lead_character_id
    order by inside desc, character.name, character.id`;
  const known = rows.filter(({ led, last }) => led || last);
  const members = rows.filter(({ inside }) => inside);
  return {
    characters: ([known, members, rows].find((some) => some.length > 0) ?? []).map(({ led: _, ...one }) => ({ ...one, name: oneLine(one.name) })),
    reveals: known.length === 0 && rows.length > 0,
  };
}

/**
 * With which of its characters the owner leads. One that is not in the circle joins it. The only thing an owner can do
 * while nobody leads, so it asks whose the circle is and not for a right in it. OUTSIDE, REVEALS: see leadChoice, the
 * second one works `knowingly`. A ban is no reason against it, it sleeps: else an owner could lock himself out for good.
 */
export async function chooseLead(
  sql: Sql, accountId: string, roomId: string, characterId: number, knowingly = false,
): Promise<true | 'NOT_FOUND' | 'NO_CHARACTER' | 'FULL' | 'OUTSIDE' | 'REVEALS'> {
  return sql.begin(async (tx) => {
    if (!(await lockOwn(tx, accountId, characterId))) return 'NO_CHARACTER';
    await tx`select from room where id = ${roomId} for no key update`;
    const [room] = await tx<{ lead: number | null; joined: boolean }[]>`
      select lead_character_id as lead, exists (select from membership where room_id = room.id and character_id = ${characterId}) as joined
      from room where id = ${roomId} and account_id = ${accountId} and kind = 'friends'`;
    if (!room) return 'NOT_FOUND';
    if (room.lead === characterId) return true;
    const { characters, reveals } = await leadChoice(tx, accountId, roomId);
    if (!characters.some(({ id }) => id === characterId)) return 'OUTSIDE';
    if (reveals && !knowingly) return 'REVEALS';
    if (!room.joined && (await isFull(tx, roomId))) return 'FULL';
    if (!room.joined) await addMember(tx, roomId, characterId, true);
    await setLead(tx, roomId, room.lead, characterId, accountId);
    return true;
  });
}

/** Offers the circle to a member of another account, or takes the offer back with null. NO_MEMBER also for own characters, see chooseLead. */
export const offerCircle = (sql: Sql, accountId: string, roomId: string, characterId: number | null): Promise<true | CircleRefusal | 'NO_MEMBER'> =>
  inCircle(sql, accountId, roomId, async (tx) => {
    const [member] = await tx`select from membership join character on character.id = character_id
      where room_id = ${roomId} and character_id = ${characterId}::bigint and account_id <> ${accountId} and not is_banned(room_id, character_id)`;
    if (characterId !== null && !member) return 'NO_MEMBER';
    await tx`update room set offered_to = ${characterId} where id = ${roomId}`;
    return true;
  }, characterId === null ? [] : [characterId]);

/** From the account the offer is for. FULL: it has MAX_CIRCLES already. Only that one is told, not who has made the offer. */
export async function answerOffer(sql: Sql, accountId: string, roomId: string, accept: boolean): Promise<true | 'NOT_FOUND' | 'FULL'> {
  return sql.begin(async (tx) => {
    const free = await hasRoomForMore(tx, accountId);
    // The one who has led gets into the log. Locked before the room, for which a deletion of its account waits.
    await tx`select from character where id in (select unnest(array[offered_to, lead_character_id]) from room join character asked on asked.id = offered_to
      where room.id = ${roomId} and asked.account_id = ${accountId}) order by id for no key update`;
    await tx`select from room where id = ${roomId} for no key update`;
    const [offer] = await tx<{ characterId: number; lead: number | null }[]>`
      select offered_to as "characterId", lead_character_id as lead from room join character on character.id = offered_to
      where room.id = ${roomId} and character.account_id = ${accountId} and not ban_names(room.id, character.id)`;
    if (!offer) return 'NOT_FOUND';
    if (!accept) await tx`update room set offered_to = null where id = ${roomId}`;
    else if (!free) return 'FULL';
    else await setLead(tx, roomId, offer.lead, offer.characterId, accountId);
    return true;
  });
}

export type Circle = {
  id: string;
  name: string;
  /** Belongs to this account. Nobody else is told whose it is. */
  own: boolean;
  /** Somebody leads. */
  led: boolean;
  /** For the owner and for the one who is asked. */
  offered: { id: number; name: string; mine: boolean } | null;
  /** Read only because the own corporation or alliance was invited, perhaps by a stranger: `new` until it is opened or hidden. Null when the account owns it or takes part. */
  invited: 'new' | 'opened' | 'hidden' | null;
};

/** Owns none of it and has nobody in it. For a query with room. */
const isStranger = (sql: Query, accountId: string) => sql`(room.kind = 'friends' and room.account_id is distinct from ${accountId}
  and not exists (select from membership join character on character.id = character_id where membership.room_id = room.id and character.account_id = ${accountId}))`;

/** The circles this account is in or owns, by name: also one that it owns without being in it. */
export async function circlesOf(sql: Query, accountId: string): Promise<Circle[]> {
  const rows = await sql<Circle[]>`
    select room.id, room.name, room.account_id = ${accountId} as own, lead_character_id is not null as led,
      case when ${accountId} in (room.account_id, offered.account_id) then json_build_object('id', offered.id, 'name', offered.name, 'mine', offered.account_id = ${accountId}) end as offered,
      case when ${isStranger(sql, accountId)} then case hidden when true then 'hidden' when false then 'opened' else 'new' end end as invited
    from room left join character offered on offered.id = offered_to left join circle_seen on circle_seen.room_id = room.id and circle_seen.account_id = ${accountId}
    where kind = 'friends' and (room.account_id = ${accountId}
      or exists (select from room_access where room_id = room.id and room_access.account_id = ${accountId}))
    order by room.name, room.id`;
  return rows.map(({ offered, ...row }) => ({ ...row, name: oneLine(row.name), offered: offered?.id ? { ...offered, name: oneLine(offered.name) } : null }));
}

/** For a circle that is deleted at the same moment: foreign_key_violation says that it is gone. */
const orGone = (error: { code?: string }) => {
  if (error.code !== '23503') throw error;
  return { count: 0 };
};

/** Only for this account, and nothing but what its lists show. False: there is no such circle, or the account does not only read it by an invitation. */
export async function hideCircle(sql: Query, accountId: string, roomId: string, hidden: boolean): Promise<boolean> {
  const { count } = await sql`
    insert into circle_seen (account_id, room_id, hidden) select ${accountId}, id, ${hidden} from room
    where id = ${roomId} and ${isStranger(sql, accountId)} and exists (select from room_access where room_id = room.id and room_access.account_id = ${accountId})
    on conflict (account_id, room_id) do update set hidden = excluded.hidden`.catch(orGone);
  return count > 0;
}

/** Its page was opened, so it is no stranger's any more. One that is hidden stays so. False: it has just been deleted. */
export async function openedCircle(sql: Query, accountId: string, roomId: string): Promise<boolean> {
  const { count } = await sql`insert into circle_seen (account_id, room_id, hidden) values (${accountId}, ${roomId}, false)
    on conflict (account_id, room_id) do update set hidden = circle_seen.hidden`.catch(orGone);
  return count > 0;
}
