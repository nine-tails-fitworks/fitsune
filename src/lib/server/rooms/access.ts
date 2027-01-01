// Who may see and do what in a room. The answer is always the view room_access, asked with the account of the session.
import { oneLine } from '../../sim/engine.ts';
import { tag } from '../../i18n.ts';
import type { Role, RoomKind } from '../../rooms/texts.ts';
import type { Query, Sql } from '../db.ts';
import { renewDirector, roleHolds } from './affiliation.ts';
import { OWNER_MS, READ_MS } from './deadlines.ts';

/** Each includes the ones before it. */
export type Rank = 'read' | 'fc' | 'manager' | 'lead';
/** Reading comes by itself, all others need a membership. A moderator stands beside the ranks: only who leads is one too. */
export type Right = Rank | 'moderator';
export type Actor = { characterId: number };
type Row = { id: number; isFc: boolean; isManager: boolean; isModerator: boolean; isLead: boolean; isFresh: boolean };
type Rights = Omit<Row, 'id' | 'isFresh'>;

const has = ({ isFc, isManager, isModerator, isLead }: Rights, need: Right) => ({ read: true, fc: isFc, manager: isManager, moderator: isModerator, lead: isLead })[need];
const highest = (row: Rights) => (['lead', 'manager', 'fc', 'read'] as const).find((right) => has(row, right))!;

/** Characters below are those of the game and the staff. A corporation without a player as its head is one of the game. */
const FIRST_PLAYER = 90_000_000;
/** For a query with `of` and the eve_group of the same corporation or alliance. */
export const ofPlayers = (sql: Query, of = 'standing') => sql`(${sql(of)}.kind <> 'corporation' or coalesce(ceo_id >= ${FIRST_PLAYER}, false))`;

/** The main always can, without having the right. */
const canLogIn = (sql: Query) => sql`(login_allowed or exists (select from account where main_character_id = character.id))`;

/** Who will take part in the group of its corporation by itself, of those that can log in: in `room`, in `standing`, for one that is banned never. */
export const joinsByItself = (sql: Query) => sql`standing.kind = 'corporation' and exists (select from character where character.id = standing.character_id and ${canLogIn(sql)})
  and not exists (select from room_declined
    where room_declined.character_id = standing.character_id and room_declined.kind = standing.kind and room_declined.eve_id = standing.eve_id and what = 'part')
  and not exists (select from membership where membership.room_id = room.id and membership.character_id = standing.character_id)
  and not is_banned(room.id, standing.character_id)`;

export type OwnCharacter = {
  id: number;
  name: string;
  joined: boolean;
  /** It reads, and takes part by itself in the next hours. */
  comes: boolean;
  /** Of one that has not joined: what it would have, now it only reads. Null: it is banned, or has joined, but EVE has not confirmed it for too long. */
  right: Rank | null;
  isModerator: boolean;
  /** Never said about a circle of friends. */
  banned: boolean;
  /** When EVE was last asked with an answer, and until when that is enough for reading. Null among friends. */
  checkedAt: Date | null;
  until: Date | null;
};
export type RoomEntry = {
  /** Null: this corporation or alliance has no room yet. */
  id: string | null;
  kind: RoomKind;
  name: string;
  /** The corporation that leads the alliance. Null: none, or no alliance. Empty: its name is not known. */
  executor: string | null;
  characters: OwnCharacter[];
};

/**
 * Every room of this account, those it only reads, and every corporation and alliance whose room it could open. Those it is
 * in come first. A circle of friends that has banned somebody who is not in it is not named.
 */
export async function roomsOf(sql: Query, accountId: string): Promise<RoomEntry[]> {
  type Found = Omit<Row, 'isFresh'> & { room: string | null; executor: string | null; kind: RoomKind; eveId: number | null; roomName: string | null; name: string; joined: boolean; comes: boolean; access: boolean; banned: boolean; checkedAt: Date | null; ownerAt: Date | null };
  const rows = await sql<Found[]>`
    select found.*, (select coalesce(corporation.name, '') from eve_group alliance
      left join eve_group corporation on corporation.kind = 'corporation' and corporation.eve_id = alliance.executor_id
      where found.kind = 'alliance' and alliance.kind = 'alliance' and alliance.eve_id = found."eveId" and alliance.executor_id is not null) as executor
    from (
    select room.id as room, room.kind, eve_id as "eveId", room.name as "roomName", character.id, character.name, true as joined, false as comes,
      room_access.room_id is not null as access, coalesce(is_fc, false) as "isFc", coalesce(is_manager, false) as "isManager", coalesce(is_moderator, false) as "isModerator", coalesce(is_lead, false) as "isLead",
      room.kind <> 'friends' and room_access.room_id is null and is_banned(room.id, character.id) as banned, affiliation_checked_at as "checkedAt", owner_confirmed_at as "ownerAt"
    from membership join room on room.id = membership.room_id join character on character.id = membership.character_id
      left join room_access on room_access.room_id = room.id and room_access.character_id = character.id and room_access.account_id = ${accountId}
    where character.account_id = ${accountId}
    union all
    select room.id, standing.kind, standing.eve_id, coalesce(room.name, eve_group.name), character.id, character.name, false, room.id is not null and ${joinsByItself(sql)},
      not banned, is_lead, is_lead, is_lead, is_lead, banned, affiliation_checked_at, owner_confirmed_at
    from standing join character on character.id = standing.character_id
      join eve_group on eve_group.kind = standing.kind and eve_group.eve_id = standing.eve_id
      left join room on room.kind = standing.kind and room.eve_id = standing.eve_id
      cross join lateral (select not is_lead and coalesce(ban_names(room.id, character.id), false) as banned) ban
    where standing.account_id = ${accountId} and ${ofPlayers(sql)}
      and not exists (select from membership where membership.room_id = room.id and membership.character_id = character.id)
    union all
    -- By an invited corporation or alliance.
    select room.id, room.kind, null, room.name, character.id, character.name, false, false, true, false, false, false, false, false, affiliation_checked_at, owner_confirmed_at
    from room_access join room on room.id = room_id join character on character.id = character_id
    where room_access.account_id = ${accountId} and room.kind = 'friends' and not is_member
    ) found`;
  const rooms = new Map<string, RoomEntry>();
  for (const { room, kind, eveId, roomName, id, name, executor, joined, comes, access, banned, checkedAt, ownerAt, ...rights } of rows) {
    const key = room ?? `${kind} ${eveId}`;
    const entry = rooms.get(key) ?? { id: room, kind, name: oneLine(roomName ?? ''), executor, characters: [] };
    rooms.set(key, entry);
    const until = kind === 'friends' ? null : new Date(Math.min((checkedAt?.getTime() ?? 0) + READ_MS, (ownerAt?.getTime() ?? 0) + OWNER_MS));
    entry.characters.push({ id, name: oneLine(name), joined, comes, right: access ? highest(rights) : null, isModerator: joined && rights.isModerator, banned, checkedAt: kind === 'friends' ? null : checkedAt, until });
  }
  const isIn = ({ characters }: RoomEntry) => characters.some(({ joined }) => joined);
  for (const { characters } of rooms.values()) characters.sort((a, b) => Number(b.joined) - Number(a.joined) || a.name.localeCompare(b.name, tag()) || a.id - b.id);
  return [...rooms.values()].sort((a, b) => Number(isIn(b)) - Number(isIn(a)) || a.name.localeCompare(b.name, tag()) || a.kind.localeCompare(b.kind));
}

/** The characters of this account in a corporation of the game, which never has a room. */
export async function inGameCorporation(sql: Query, accountId: string): Promise<number[]> {
  const rows = await sql<{ id: number }[]>`
    select character_id as id from standing join eve_group using (kind, eve_id)
    where account_id = ${accountId} and kind = 'corporation' and ceo_id < ${FIRST_PLAYER}`;
  return rows.map(({ id }) => id);
}

/** The own characters that lead this room by what EVE has said. Nobody in a circle of friends: EVE says nothing about that. */
async function ownLeaders(sql: Query, accountId: string, roomId: string): Promise<number[]> {
  const rows = await sql<{ id: number }[]>`
    select character_id as id from room_access where room_id = ${roomId} and account_id = ${accountId} and is_lead and kind <> 'friends' order by 1`;
  return rows.map(({ id }) => id);
}

/**
 * Before the members and the log are shown to somebody who leads, see roleHolds. True without a leader: then the right
 * to see something, if there is one, comes from an appointment.
 */
export async function leadIsProven(sql: Sql, accountId: string, roomId: string): Promise<boolean> {
  const leaders = await ownLeaders(sql, accountId, roomId);
  for (const id of leaders) {
    // The second look is for one that has just turned out not to lead any more, while others were not asked about.
    if ((await roleHolds(sql, accountId, id)) && (await ownLeaders(sql, accountId, roomId)).includes(id)) return true;
  }
  return leaders.length === 0;
}

export type EndedRoom = { id: string; character: string; kind: RoomKind; name: string };

/** What the characters of this account are not in any more, until it is dismissed. */
export async function endedOf(sql: Query, accountId: string): Promise<EndedRoom[]> {
  const rows = await sql<EndedRoom[]>`
    select room_ended.id, character.name as character, kind, room_ended.name from room_ended join character on character.id = character_id
    where account_id = ${accountId} order by at desc, character.name, room_ended.id`;
  return rows.map((row) => ({ ...row, character: oneLine(row.character), name: oneLine(row.name) }));
}

export async function dismissEnded(sql: Query, accountId: string, id: string): Promise<boolean> {
  const { count } = await sql`delete from room_ended using character where character.id = character_id and account_id = ${accountId} and room_ended.id = ${id}`;
  return count > 0;
}

type Appointed = {
  role: Role;
  /** Null for a character that is gone. */
  by: { id: number; name: string } | null;
  /** The one who gave it is gone from the room or its lead. Not said about somebody whose answers have only got old. */
  byLeft: boolean;
};
export type Member = {
  id: number;
  name: string;
  /** By the last answer of EVE, however old: see leadsRoom. */
  isLead: boolean;
  /** Empty for a moderator, who only gets to know whom he cannot ban. */
  appointments: Appointed[];
  isModerator: boolean;
  /** Its player can log in with it. */
  hasLogin: boolean;
};

/** Whether others see this character as a leader, for a query with room. Not for any right, see the function in migration 042. */
export const leadsRoom = (sql: Query, character: 'character' | 'giver') => sql`leads_room(room.id, ${sql(character)}.id)`;

/**
 * Everybody who has joined, by name, for leaders and moderators only. Nothing in it may change because a player visits
 * Fitsune: two characters that change at once belong together. Nor does it say how many only read.
 */
export async function membersOf(sql: Query, accountId: string, roomId: string): Promise<Member[]> {
  const rows = await sql<Member[]>`
    select character.id, character.name, ${leadsRoom(sql, 'character')} as "isLead",
      (select coalesce(json_agg(json_build_object('role', role,
          'by', case when giver.id is not null then json_build_object('id', giver.id, 'name', giver.name) end,
          'byLeft', giver_in.room_id is null or not ${leadsRoom(sql, 'giver')}) order by role), '[]')
        from appointment left join character giver on giver.id = by_character_id
          left join membership giver_in on giver_in.room_id = appointment.room_id and giver_in.character_id = giver.id
        where appointment.room_id = membership.room_id and appointment.character_id = character.id
          and exists (select from room_access mine where mine.room_id = ${roomId} and mine.account_id = ${accountId} and mine.is_lead)) as appointments,
      exists (select from appointment where appointment.room_id = membership.room_id and appointment.character_id = character.id and role = 'moderator') as "isModerator", ${canLogIn(sql)} as "hasLogin"
    from membership join room on room.id = membership.room_id join character on character.id = membership.character_id
    where membership.room_id = ${roomId}
      and exists (select from room_access mine where mine.room_id = ${roomId} and mine.account_id = ${accountId} and mine.is_moderator)
      and not is_banned(membership.room_id, membership.character_id)
    order by character.name, character.id`;
  return rows.map((row) => ({
    ...row,
    name: oneLine(row.name),
    appointments: row.appointments.map(({ by, ...rest }) => ({ ...rest, by: by && { ...by, name: oneLine(by.name) } })),
  }));
}

/**
 * The only way to change anything in a room. `work` runs once the right is proven, in the transaction that has locked
 * everything it rests on, so nobody loses it before what `work` writes is there. The actor is the character with the
 * lowest right that is enough, then the one that joined first.
 *
 * NOT_FOUND: no access, which looks the same as no such room. FORBIDDEN: access without this right. STALE: the right is
 * there, but EVE has not confirmed it lately.
 *
 * `subjects` are the characters of others whom `work` changes. They are locked before anything of the room.
 * `exclusive`: nobody else changes anything in the room meanwhile, for what ends memberships or counts what is in the room.
 * `ends`: `work` ends memberships of the subjects in other rooms too, so nobody appoints them there meanwhile.
 * `askFirst`: EVE is asked before, as always for `lead`. For what cannot be undone, such as deleting something for all.
 */
export async function inRoom<T>(
  sql: Sql,
  accountId: string,
  roomId: string,
  need: Right,
  work: (tx: Query, actor: Actor) => Promise<T>,
  { subjects = [], askFirst = false, exclusive = false, ends = false }: { subjects?: number[]; askFirst?: boolean; exclusive?: boolean; ends?: boolean } = {},
): Promise<T | 'NOT_FOUND' | 'FORBIDDEN' | 'STALE'> {
  const rowsOf = (query: Query) => query<(Row & { byEve: boolean })[]>`
    select character_id as id, room_access.kind <> 'friends' or coalesce(as_guest, false) as "byEve",
      is_fc as "isFc", is_manager as "isManager", is_moderator as "isModerator", is_lead as "isLead", is_fresh as "isFresh"
    from room_access left join membership using (room_id, character_id)
    where room_id = ${roomId} and account_id = ${accountId}
    order by is_lead, is_manager, is_fc, joined_at, character_id`;
  const ask = need === 'lead' || askFirst;
  const asked = ask || exclusive ? (await rowsOf(sql)).find((row) => has(row, need)) : undefined;
  if (ask && asked?.byEve && !(await renewDirector(sql, accountId, asked.id, undefined, asked.isLead))) return 'STALE';
  return (await sql.begin(async (tx) => {
    // Who has no such right cannot hold up others.
    await lockRights(tx, accountId, roomId, ask && !asked ? [] : subjects, exclusive && asked !== undefined, ends);
    // In a query of its own: only that sees what has changed while the locks were waited for.
    const rows = await rowsOf(tx);
    if (rows.length === 0) return 'NOT_FOUND';
    // Only the one that EVE has just been asked about.
    const able = rows.filter((row) => has(row, need) && (!ask || row.id === asked?.id));
    // A right that came after the first look: the room is not held for it alone.
    if (able.length === 0 || (exclusive && !asked)) return 'FORBIDDEN';
    const actor = able.find(({ isFresh }) => isFresh);
    return actor ? work(tx, { characterId: actor.id }) : 'STALE';
  })) as T | 'NOT_FOUND' | 'FORBIDDEN' | 'STALE';
}

/** What EVE says about these characters, who are locked already. A lead that ends meanwhile waits, or has ended before. */
export async function lockFacts(tx: Query, characterIds: number[]): Promise<void> {
  await tx`select from character_data where character_id = any(${characterIds}) and kind = 'director' order by character_id for share`;
  await tx`select from eve_group where (kind, eve_id) in (
      select 'corporation', corporation_id from character where id = any(${characterIds}) union all select 'alliance', alliance_id from character where id = any(${characterIds}))
    order by kind, eve_id for share`;
}

/** Account, character, what EVE says, room. Whoever takes a right away changes one of these rows first, or holds the character, see endMembership. */
async function lockRights(tx: Query, accountId: string, roomId: string, subjects: number[], exclusive: boolean, ends: boolean): Promise<void> {
  // Against a deletion of the account, which takes them in the same order.
  await tx`select from account where id = ${accountId} for key share`;
  const own = (await tx<{ id: number }[]>`
    select id from character where id = any(${subjects}) or account_id = ${accountId} and id in (select character_id from membership where room_id = ${roomId})
    order by id for ${ends ? tx`no key update` : tx`share`}`).map(({ id }) => id);
  await lockFacts(tx, own);
  await tx`select from room where id = ${roomId} for ${exclusive ? tx`no key update` : tx`share`}`;
}
