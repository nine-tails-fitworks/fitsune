// Whom a room locks out, and which corporations and alliances read a circle of friends. Whether Fitsune knows somebody
// who is banned is said nowhere, and nothing here answers differently because of it.
import type { RoomKind } from '../../rooms/texts.ts';
import { oneLine } from '../../sim/engine.ts';
import type { Query, Sql } from '../db.ts';
import { inRoom, ofPlayers, type Actor } from './access.ts';
import { checkGroup } from './affiliation.ts';
import { inCircle, type CircleRefusal } from './circles.ts';
import { writeLog } from './log.ts';
import { endBanned, endMembership } from './membership.ts';

export const MAX_BANS = 500;
export const MAX_GUESTS = 20;
export type Named = { kind: 'character' | 'corporation' | 'alliance'; id: number; name: string };
export type NamedGroup = Named & { kind: 'corporation' | 'alliance' };
/** What inRoom says. FORBIDDEN also for a moderator who wants something only who leads may do. */
type Refused = 'NOT_FOUND' | 'FORBIDDEN' | 'STALE';

/**
 * As what this account can ban here, the higher right first, one of them by a character that was appointed. Before EVE is
 * asked about a name, and never instead of asking in the change itself.
 */
export async function moderates(sql: Query, accountId: string, roomId: string): Promise<('lead' | 'moderator')[] | 'NOT_FOUND' | 'FORBIDDEN'> {
  const rows = await sql<{ lead: boolean; moderator: boolean }[]>`
    select is_lead as lead, is_moderator as moderator from room_access where room_id = ${roomId} and account_id = ${accountId}`;
  if (rows.length === 0) return 'NOT_FOUND';
  const roles = [...(rows.some(({ lead }) => lead) ? ['lead' as const] : []), ...(rows.some(({ lead, moderator }) => moderator && !lead) ? ['moderator' as const] : [])];
  return roles.length > 0 ? roles : 'FORBIDDEN';
}

/** As who leads when the account does and EVE confirms it, else as a moderator. Nobody joins or gets a role here meanwhile. */
async function moderate<T>(sql: Sql, accountId: string, roomId: string, subjects: number[], work: (tx: Query, actor: Actor, room: { kind: RoomKind; leads: boolean }) => Promise<T>): Promise<T | Refused> {
  const roles = await moderates(sql, accountId, roomId);
  if (typeof roles === 'string') return roles;
  const as = (role: 'lead' | 'moderator') => inRoom(sql, accountId, roomId, role, async (tx, actor) => {
    const [room] = await tx<{ kind: RoomKind }[]>`select kind from room where id = ${roomId}`;
    return work(tx, actor, { kind: room!.kind, leads: role === 'lead' });
  }, { subjects, askFirst: true, exclusive: true, ends: true });
  const result = await as(roles[0]!);
  return result === 'STALE' && roles[1] ? as(roles[1]) : result;
}

/** Who has joined the circle and is in this corporation or alliance. Only says whom to lock. */
const membersIn = async (sql: Query, roomId: string, kind: 'corporation' | 'alliance', id: number) => (await sql<{ id: number }[]>`
  select character_id as id from membership join character on character.id = character_id
  where room_id = ${roomId} and ${id} = ${kind === 'corporation' ? sql`corporation_id` : sql`alliance_id`}`).map(({ id }) => id);

/**
 * Locks somebody out, and ends the memberships it is about in the same moment: in this room, and for one of an alliance
 * also in the room of the corporation. Corporations and alliances only in a circle of friends, and only by who leads.
 *
 * LEADS, MODERATES: who leads or moderates cannot be banned, the second one only not by another moderator. It is said only
 * where everybody can know it: about the CEO that EVE names, and about who has joined. For somebody else who leads the
 * ban is set and sleeps, see the function ban_names. EXISTS: is banned already, by somebody with the same right.
 */
export async function ban(sql: Sql, accountId: string, roomId: string, { kind, id, name }: Named): Promise<true | Refused | 'EXISTS' | 'FULL' | 'LEADS' | 'MODERATES'> {
  const subjects = kind === 'character' ? [id] : await membersIn(sql, roomId, kind, id);
  return moderate(sql, accountId, roomId, subjects, async (tx, actor, room) => {
    if (kind !== 'character' && (room.kind !== 'friends' || !room.leads)) return 'FORBIDDEN';
    if (kind === 'character') {
      const [seen] = await tx<{ leads: boolean; moderates: boolean }[]>`
        select ${id} is not distinct from lead_character_id
            or ${id} = (select ceo_id from eve_group where eve_group.kind = 'corporation' and eve_group.eve_id = case room.kind when 'corporation' then room.eve_id
              when 'alliance' then (select executor_id from eve_group alliance where alliance.kind = 'alliance' and alliance.eve_id = room.eve_id) end)
            or joined and leads_room(room.id, ${id}) as leads,
          joined and exists (select from appointment where room_id = room.id and character_id = ${id} and role = 'moderator') as moderates
        from room cross join lateral (select exists (select from membership where room_id = room.id and character_id = ${id}) as joined) membership
        where room.id = ${roomId}`;
      if (seen!.leads) return 'LEADS';
      if (seen!.moderates && !room.leads) return 'MODERATES';
    }
    const [known] = await tx<{ byLead: boolean }[]>`select by_lead as "byLead" from room_ban where room_id = ${roomId} and kind = ${kind} and eve_id = ${id}`;
    // Who leads makes one of a moderator the own one, which that moderator cannot lift any more.
    if (known && (known.byLead || !room.leads)) return 'EXISTS';
    const [all] = await tx<{ n: number }[]>`select count(*)::int as n from room_ban where room_id = ${roomId}`;
    if (!known && all!.n >= MAX_BANS) return 'FULL';
    await tx`insert into room_ban (room_id, kind, eve_id, name, by_character_id, by_lead) values (${roomId}, ${kind}, ${id}, ${name}, ${actor.characterId}, ${room.leads})
      on conflict (room_id, kind, eve_id) do update set name = excluded.name, by_character_id = excluded.by_character_id, by_lead = excluded.by_lead, at = now()`;
    await tx`delete from room_guest where room_id = ${roomId} and kind = ${kind} and eve_id = ${id}`;
    await writeLog(tx, roomId, { kind: 'banned', actor: actor.characterId, name });
    await endBanned(tx, kind === 'character' ? id : null, roomId);
    return true;
  });
}

/** UNKNOWN: there is no such ban. FORBIDDEN also for a moderator and a ban of who leads or has led. */
export async function liftBan(sql: Sql, accountId: string, roomId: string, { kind, id }: Omit<Named, 'name'>): Promise<true | Refused | 'UNKNOWN'> {
  return moderate(sql, accountId, roomId, kind === 'character' ? [id] : await membersIn(sql, roomId, kind, id), async (tx, actor, room) => {
    const [known] = await tx<{ name: string; byLead: boolean }[]>`select name, by_lead as "byLead" from room_ban where room_id = ${roomId} and kind = ${kind} and eve_id = ${id}`;
    if (!known) return 'UNKNOWN';
    if (known.byLead && !room.leads) return 'FORBIDDEN';
    // One that has slept until now: no old membership with its roles comes back to life.
    await endBanned(tx, kind === 'character' ? id : null, roomId);
    await tx`delete from room_ban where room_id = ${roomId} and kind = ${kind} and eve_id = ${id}`;
    await writeLog(tx, roomId, { kind: 'unbanned', actor: actor.characterId, name: known.name });
    return true;
  });
}

export type Ban = Named & { at: Date; /** Null: the character is gone. */ by: string | null; byLead: boolean };

/** The newest first, for who leads and for moderators. */
export async function bansOf(sql: Query, accountId: string, roomId: string): Promise<Ban[]> {
  const rows = await sql<Ban[]>`
    select room_ban.kind, eve_id as id, room_ban.name, at, character.name as by, by_lead as "byLead" from room_ban left join character on character.id = by_character_id
    where room_id = ${roomId} and exists (select from room_access where room_access.room_id = ${roomId} and account_id = ${accountId} and is_moderator)
    order by at desc, room_ban.name, eve_id`;
  return rows.map((row) => ({ ...row, name: oneLine(row.name), by: row.by && oneLine(row.by) }));
}

/** From now on its characters read the circle. NPC: a corporation of the game. UNSURE: EVE has not said whether it is one. BANNED: here. */
export async function inviteGroup(sql: Sql, accountId: string, roomId: string, { kind, id, name }: NamedGroup): Promise<true | CircleRefusal | 'EXISTS' | 'FULL' | 'NPC' | 'UNSURE' | 'BANNED'> {
  const roles = await moderates(sql, accountId, roomId);
  if (typeof roles === 'string') return roles;
  if (!roles.includes('lead')) return 'FORBIDDEN';
  // Asked every time: one that is known already, perhaps by its only player here, must not answer faster or without EVE.
  if (kind === 'corporation' && !(await checkGroup(sql, kind, id, accountId, true))) return 'UNSURE';
  return inCircle(sql, accountId, roomId, async (tx, actor) => {
    if (kind === 'corporation') {
      const [group] = await tx<{ players: boolean }[]>`select ${ofPlayers(tx, 'eve_group')} as players from eve_group where kind = 'corporation' and eve_id = ${id}`;
      if (!group!.players) return 'NPC';
    }
    if ((await tx`select from room_ban where room_id = ${roomId} and kind = ${kind} and eve_id = ${id}`).length > 0) return 'BANNED';
    const guests = await tx<{ kind: string; id: number }[]>`select kind, eve_id as id from room_guest where room_id = ${roomId}`;
    if (guests.some((one) => one.kind === kind && one.id === id)) return 'EXISTS';
    if (guests.length >= MAX_GUESTS) return 'FULL';
    await tx`insert into room_guest (room_id, kind, eve_id, name) values (${roomId}, ${kind}, ${id}, ${name})`;
    await writeLog(tx, roomId, { kind: 'invited', actor: actor.characterId, name });
    return true;
  });
}

/** Ends reading and the membership of who was here only by it. UNKNOWN: it is not invited. */
export async function removeGroup(sql: Sql, accountId: string, roomId: string, { kind, id }: Omit<NamedGroup, 'name'>): Promise<true | CircleRefusal | 'UNKNOWN'> {
  return inCircle(sql, accountId, roomId, async (tx, actor) => {
    const [gone] = await tx<{ name: string }[]>`delete from room_guest where room_id = ${roomId} and kind = ${kind} and eve_id = ${id} returning name`;
    if (!gone) return 'UNKNOWN';
    await writeLog(tx, roomId, { kind: 'uninvited', actor: actor.characterId, name: gone.name });
    const left = await tx<{ id: number }[]>`
      select character_id as id from membership join character on character.id = character_id
      where room_id = ${roomId} and as_guest and not exists (select from room_guest where room_guest.room_id = ${roomId}
        and room_guest.eve_id = case room_guest.kind when 'corporation' then corporation_id else alliance_id end) order by character_id`;
    for (const { id: characterId } of left) await endMembership(tx, roomId, characterId, 'uninvited');
    return true;
  }, await membersIn(sql, roomId, kind, id));
}

export type Guest = NamedGroup & { at: Date };

/** By name, for who leads the circle. */
export async function guestsOf(sql: Query, accountId: string, roomId: string): Promise<Guest[]> {
  const rows = await sql<Guest[]>`
    select kind, eve_id as id, name, at from room_guest
    where room_id = ${roomId} and exists (select from room_access where room_access.room_id = ${roomId} and account_id = ${accountId} and is_lead)
    order by name, eve_id`;
  return rows.map((row) => ({ ...row, name: oneLine(row.name) }));
}
