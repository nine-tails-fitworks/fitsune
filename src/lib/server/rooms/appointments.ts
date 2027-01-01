import type { Role } from '../../rooms/texts.ts';
import type { Sql } from '../db.ts';
import { recordEvent } from '../events.ts';
import { inRoom, leadsRoom } from './access.ts';
import { writeLog } from './log.ts';

/** What inRoom says, and about the other character. NO_MEMBER: it has not joined, or there is no such character. LEADS: it has every right already. */
export type AppointmentRefusal = 'NOT_FOUND' | 'FORBIDDEN' | 'STALE' | 'NO_MEMBER' | 'LEADS';

/**
 * Makes a character that has joined an FC, a manager or a moderator. Nobody who leads: that would only outlast the end of the lead, and
 * so a director could keep a right that the CEO has taken away.
 */
export async function appoint(sql: Sql, accountId: string, roomId: string, characterId: number, role: Role): Promise<true | AppointmentRefusal> {
  return inRoom(
    sql, accountId, roomId, 'lead',
    async (tx, actor) => {
      const [member] = await tx<{ isLead: boolean }[]>`
        select ${leadsRoom(tx, 'character')} as "isLead" from membership join room on room.id = room_id join character on character.id = character_id
        where room_id = ${roomId} and character_id = ${characterId} and not is_banned(room_id, character_id)`;
      if (!member) return 'NO_MEMBER';
      if (member.isLead) return 'LEADS';
      const { count } = await tx`insert into appointment (room_id, character_id, role, by_character_id)
        values (${roomId}, ${characterId}, ${role}, ${actor.characterId}) on conflict do nothing`;
      if (count > 0) {
        await writeLog(tx, roomId, { kind: 'appointed', actor: actor.characterId, subject: characterId, role });
        await recordEvent(tx, accountId, 'appointment_changed');
      }
      return true;
    },
    { subjects: [characterId] },
  );
}

export async function dismiss(sql: Sql, accountId: string, roomId: string, characterId: number, role: Role): Promise<true | AppointmentRefusal> {
  return inRoom(
    sql, accountId, roomId, 'lead',
    async (tx, actor) => {
      const { count } = await tx`delete from appointment where room_id = ${roomId} and character_id = ${characterId} and role = ${role}`;
      if (count === 0) return 'NO_MEMBER';
      await writeLog(tx, roomId, { kind: 'dismissed', actor: actor.characterId, subject: characterId, role });
      await recordEvent(tx, accountId, 'appointment_changed');
      return true;
    },
    { subjects: [characterId] },
  );
}

/** Ends what this character has given, null for all that are gone. Says how many that were. */
export async function dismissAllBy(sql: Sql, accountId: string, roomId: string, byCharacterId: number | null): Promise<number | 'NOT_FOUND' | 'FORBIDDEN' | 'STALE'> {
  // Only says whom to lock. What is ended is read again below, once the right is proven.
  const subjects = (await sql<{ id: number }[]>`
    select distinct appointment.character_id as id from appointment join room_access using (room_id)
    where room_id = ${roomId} and account_id = ${accountId} and is_lead and by_character_id is not distinct from ${byCharacterId}::bigint`).map(({ id }) => id);
  return inRoom(
    sql, accountId, roomId, 'lead',
    async (tx, actor) => {
      const ended = await tx<{ id: number; role: Role }[]>`
        delete from appointment where room_id = ${roomId} and character_id = any(${subjects}) and by_character_id is not distinct from ${byCharacterId}::bigint
        returning character_id as id, role`;
      for (const { id, role } of ended) await writeLog(tx, roomId, { kind: 'dismissed', actor: actor.characterId, subject: id, role });
      if (ended.length > 0) await recordEvent(tx, accountId, 'appointment_changed');
      return ended.length;
    },
    { subjects },
  );
}
