// The end of a membership, and what belongs to one that is looked at without a right: by the worker and in the export.
import type { Query } from '../db.ts';
import { writeLog } from './log.ts';

/**
 * Ends it with its appointments, consents and everything else that hangs on it, so that somebody who comes back starts
 * anew. False when there was none. Needs a transaction that has locked the character `for no key update`.
 * `left`: by its own will, `gone`: EVE says that it is somewhere else, `uninvited` and `banned`: somebody else did it. What
 * is written down is the same for the last three.
 */
export async function endMembership(tx: Query, roomId: string, characterId: number, reason: 'left' | 'gone' | 'uninvited' | 'banned'): Promise<boolean> {
  // Of a circle the end changes the room too, when this one leads it.
  await tx`select from room where id = ${roomId} and kind = 'friends' for no key update`;
  const { count } = await tx`delete from membership where room_id = ${roomId} and character_id = ${characterId}`;
  if (count === 0) return false;
  if (reason === 'left') await writeLog(tx, roomId, { kind: 'left', actor: characterId });
  else {
    await writeLog(tx, roomId, { kind: 'ended', actor: null, subject: characterId });
    await tx`insert into room_ended (character_id, kind, name) select ${characterId}, kind, name from room where id = ${roomId}`;
  }
  return true;
}

/**
 * Ends the memberships that a ban does not allow any more, of this character or in this room. A ban can come to count long
 * after it was set, when somebody does not lead any more or changes the corporation. Needs the same locks as endMembership.
 */
export async function endBanned(tx: Query, characterId: number | null, roomId: string | null = null): Promise<void> {
  const rows = await tx<{ roomId: string; characterId: number }[]>`
    select room_id as "roomId", character_id as "characterId" from membership
    where (character_id = ${characterId}::bigint or room_id = ${roomId}::uuid) and is_banned(room_id, character_id)
    order by room_id, character_id`;
  for (const { roomId, characterId } of rows) await endMembership(tx, roomId, characterId, 'banned');
}

/** After 90 days without a visit: out of corporations and alliances, and nothing is shared with friends or done in the name of this account any more. The answers for FCs go with the switches, see migration 024. */
export async function endUnused(tx: Query, accountId: string): Promise<void> {
  const rows = await tx<{ roomId: string; characterId: number }[]>`
    select room_id as "roomId", character_id as "characterId" from membership
      join room on room.id = room_id join character on character.id = character_id
    where character.account_id = ${accountId} and (kind <> 'friends' or as_guest) order by room_id, character_id`;
  for (const { roomId, characterId } of rows) await endMembership(tx, roomId, characterId, 'gone');
  await tx`update room set lead_character_id = null where account_id = ${accountId}`;
  await tx`update membership set share_fly = false, share_ready = false from character
    where character.id = character_id and account_id = ${accountId} and (share_fly or share_ready)`;
}

/**
 * Before these characters or their account are deleted, after they are locked: the rows about rooms name others and those of
 * others name them, so two that delete at once would wait for each other. Like this one of them waits here, where it holds
 * nothing the other needs.
 */
export async function lockRoomsOf(tx: Query, characterIds: number[]): Promise<void> {
  await tx`select from room where id in (
      select room_id from membership where character_id = any(${characterIds})
      union all select room_id from room_log where actor_id = any(${characterIds}) or subject_id = any(${characterIds})
      union all select room_id from doctrine where created_by = any(${characterIds})
      union all select room_id from room_ban where by_character_id = any(${characterIds})
      union all select id from room where account_id in (select account_id from character where id = any(${characterIds})))
    order by id for no key update`;
}

type Note = { id: number; name: string };

/** After lockRoomsOf: who is in the circles of friends that go with this account, but not its own characters. */
export const notesFor = (tx: Query, accountId: string): Promise<Note[]> => tx<Note[]>`
  select character_id as id, room.name from room join membership on room_id = room.id join character on character.id = character_id
  where room.account_id = ${accountId} and character.account_id <> ${accountId}`;

/** After the commit: within the deletion this would wait for members whose own deletion waits for a room that is held. */
export async function writeNotes(sql: Query, notes: Note[]): Promise<void> {
  if (notes.length === 0) return;
  // The lock leaves out who goes at this moment, instead of failing for all.
  await sql`with there as (select id from character where id = any(${notes.map(({ id }) => id)}) order by id for key share)
    insert into room_ended (character_id, kind, name)
    select there.id, 'friends', told.name from there join jsonb_to_recordset(${sql.json(notes)}) as told (id bigint, name text) using (id)`;
}

/** What an FC may be told. The names only while the doctrine can be read. */
type ExportedAnswer = { doctrineFitId: string; doctrine: string | null; fit: string | null; canFly: boolean | null; ready: boolean | null; skillsAt: string | null; assetsAt: string | null; build: string };
/** Which questions about it were answered on a day (UTC). The name is that of the version. */
type ExportedQuestion = { doctrineId: string; versionId: string; day: string; doctrine: string; fits: number };
export type ExportedRooms = {
  /** Without a word about anybody else in it. */
  memberships: { roomId: string; kind: string; name: string; joinedAt: Date; shareFly: boolean; shareReady: boolean; byInvitedCorporation: boolean; appointments: { role: string; at: string }[]; answers: ExportedAnswer[]; asked: ExportedQuestion[] }[];
  endedMemberships: { kind: string; name: string; at: Date }[];
  /** As the page of groups says it: only the rooms of its own corporation and alliance. */
  bannedFrom: { kind: string; name: string }[];
  /** What it does not do by itself: take part, or show what it can fly. */
  declined: { kind: string; eveId: number; what: string }[];
};

/** By character. */
export async function exportRooms(tx: Query, accountId: string): Promise<Map<number, ExportedRooms>> {
  const memberships = await tx<(ExportedRooms['memberships'][number] & { characterId: number })[]>`
    select character_id as "characterId", room_id as "roomId", kind, room.name, joined_at as "joinedAt", share_fly as "shareFly", share_ready as "shareReady", as_guest as "byInvitedCorporation",
      (select coalesce(json_agg(json_build_object('role', role, 'at', at) order by role), '[]') from appointment
        where appointment.room_id = membership.room_id and appointment.character_id = membership.character_id) as appointments,
      (select coalesce(json_agg(json_build_object('doctrineFitId', doctrine_fit_id, 'doctrine', doctrine, 'fit', fit, 'canFly', can_fly, 'ready', ready,
          'skillsAt', readiness.skills_at, 'assetsAt', readiness.assets_at, 'build', build) order by doctrine, position, place, doctrine_fit_id), '[]')
        from readiness left join question on question.room_id = readiness.room_id and question.character_id = readiness.character_id and fit_id = doctrine_fit_id
          and exists (select from room_access where room_access.room_id = question.room_id and room_access.account_id = ${accountId})
        where readiness.room_id = membership.room_id and readiness.character_id = membership.character_id) as answers,
      (select coalesce(json_agg(json_build_object('doctrineId', doctrine_id, 'versionId', version_id, 'day', day, 'doctrine', doctrine, 'fits', fits) order by day, doctrine, version_id), '[]')
        from readiness_asked where readiness_asked.room_id = membership.room_id and readiness_asked.character_id = membership.character_id) as asked
    from membership join room on room.id = room_id join character on character.id = character_id
    where character.account_id = ${accountId} order by character_id, joined_at, room_id`;
  const ended = await tx<(ExportedRooms['endedMemberships'][number] & { characterId: number })[]>`
    select character_id as "characterId", kind, room_ended.name, at from room_ended join character on character.id = character_id
    where account_id = ${accountId} order by character_id, at, room_ended.id`;
  const banned = await tx<(ExportedRooms['bannedFrom'][number] & { characterId: number })[]>`
    select standing.character_id as "characterId", room.kind, room.name from standing join room on room.kind = standing.kind and room.eve_id = standing.eve_id
    where standing.account_id = ${accountId} and not is_lead and ban_names(room.id, standing.character_id) order by standing.character_id, room.name`;
  const declined = await tx<(ExportedRooms['declined'][number] & { characterId: number })[]>`
    select character_id as "characterId", kind, eve_id as "eveId", what from room_declined join character on character.id = character_id
    where account_id = ${accountId} order by character_id, kind, eve_id, what`;
  const rooms = new Map<number, ExportedRooms>();
  const of = (id: number) => rooms.get(id) ?? rooms.set(id, { memberships: [], endedMemberships: [], bannedFrom: [], declined: [] }).get(id)!;
  for (const { characterId, ...row } of memberships) of(characterId).memberships.push(row);
  for (const { characterId, ...row } of ended) of(characterId).endedMemberships.push(row);
  for (const { characterId, ...row } of banned) of(characterId).bannedFrom.push(row);
  for (const { characterId, ...row } of declined) of(characterId).declined.push(row);
  return rooms;
}
