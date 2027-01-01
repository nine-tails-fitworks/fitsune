// Links into a circle of friends. Whoever has one can join once, so it is a secret: it is shown once and only its hash is stored.
import { oneLine } from '../../sim/engine.ts';
import { hashToken, newToken } from '../auth/sessions.ts';
import type { Query, Sql } from '../db.ts';
import { reserve } from '../limits.ts';
import { renew } from './affiliation.ts';
import { inCircle, type CircleRefusal } from './circles.ts';
import { CHECK_MS } from './deadlines.ts';
import { addMember, isFull, lockOwn } from './rooms.ts';

export const MAX_OPEN = 20;
const NEW_ONES = { name: 'new invitations', max: 20, windowMs: 86_400_000 };

/** Good for joining now. Only while somebody leads: nobody comes in in the name of nobody. */
const valid = (sql: Query, token: string) => sql`token_hash = ${hashToken(token)} and expires_at > now()
  and exists (select from room where room.id = room_id and lead_character_id is not null)`;

/** FULL: MAX_OPEN are open. TOO_MANY: the account has made as many as it may within a day. */
export async function invite(sql: Sql, accountId: string, roomId: string): Promise<{ token: string; expiresAt: Date } | CircleRefusal | 'FULL' | 'TOO_MANY'> {
  const giveBack = reserve([[NEW_ONES, accountId]]);
  let made = false;
  try {
    const result = await inCircle(sql, accountId, roomId, async (tx) => {
      const [open] = await tx<{ n: number }[]>`select count(*)::int as n from invitation where room_id = ${roomId} and expires_at > now()`;
      if (open!.n >= MAX_OPEN) return 'FULL' as const;
      if (!giveBack) return 'TOO_MANY' as const;
      const token = newToken();
      const [row] = await tx<{ expiresAt: Date }[]>`insert into invitation (room_id, token_hash) values (${roomId}, ${hashToken(token)}) returning expires_at as "expiresAt"`;
      return { token, expiresAt: row!.expiresAt };
    });
    made = typeof result === 'object';
    return result;
  } finally {
    if (!made) giveBack?.();
  }
}

/** UNKNOWN: this circle has none with this id. */
export const withdrawInvitation = (sql: Sql, accountId: string, roomId: string, id: string): Promise<true | CircleRefusal | 'UNKNOWN'> =>
  inCircle(sql, accountId, roomId, async (tx) => (await tx`delete from invitation where id = ${id} and room_id = ${roomId}`).count > 0 || 'UNKNOWN');

export type OpenInvitation = { id: string; createdAt: Date; expiresAt: Date };

/** For who leads the circle. */
export const invitationsOf = (sql: Query, accountId: string, roomId: string): Promise<OpenInvitation[]> => sql<OpenInvitation[]>`
  select id, created_at as "createdAt", expires_at as "expiresAt" from invitation
  where room_id = ${roomId} and expires_at > now()
    and exists (select from room_access where room_access.room_id = ${roomId} and account_id = ${accountId} and is_lead)
  order by created_at, id`;

/**
 * What somebody who is logged in reads before joining. Null for everything that is no invitation any more, or never was.
 * `banned`: which of the own characters cannot join. Whoever has no other is told nothing about the circle.
 */
export async function openInvitation(sql: Query, accountId: string, token: string): Promise<{ circle: string | null; by: string | null; banned: number[] } | null> {
  const [row] = await sql<{ circle: string; by: string; banned: number[]; own: number }[]>`
    select room.name as circle, character.name as by, (select count(*)::int from character own where own.account_id = ${accountId}) as own,
      (select coalesce(json_agg(own.id), '[]') from character own where own.account_id = ${accountId} and own.id <> character.id and ban_names(room.id, own.id)) as banned
    from invitation join room on room.id = room_id join character on character.id = lead_character_id
    where ${valid(sql, token)}`;
  if (!row) return null;
  const { banned, own } = row;
  return banned.length === own ? { circle: null, by: null, banned } : { circle: oneLine(row.circle), by: oneLine(row.by), banned };
}

/**
 * NO_CHARACTER: not an own one. The invitation stays as it is with MEMBER, FULL, BANNED and STALE: the last one when the
 * circle has banned a corporation or alliance and EVE has not just said where the character is.
 */
export async function acceptInvitation(sql: Sql, accountId: string, token: string, characterId: number): Promise<{ roomId: string } | 'NO_CHARACTER' | 'MEMBER' | 'FULL' | 'BANNED' | 'STALE' | null> {
  // Whatever the circle has banned, so that the time it takes says nothing about it.
  if ((await sql`select from invitation where ${valid(sql, token)}`).length > 0) await renew(sql, accountId, characterId, 3000);
  return sql.begin(async (tx) => {
    if (!(await lockOwn(tx, accountId, characterId))) return 'NO_CHARACTER';
    await tx`select from room where id = (select room_id from invitation where token_hash = ${hashToken(token)}) for no key update`;
    // In a query of its own: only that sees what has changed while the lock was waited for.
    const [open] = await tx<{ roomId: string; joined: boolean; banned: boolean; unknown: boolean }[]>`
      select room_id as "roomId", exists (select from membership where membership.room_id = invitation.room_id and character_id = ${characterId}) as joined, ban_names(room_id, ${characterId}) as banned,
        exists (select from room_ban where room_ban.room_id = invitation.room_id and room_ban.kind <> 'character') and not exists (select from character
          where id = ${characterId} and corporation_id is not null and answered_at(affiliation_checked_at) > now() - ${CHECK_MS} * interval '1 millisecond') as unknown
      from invitation where ${valid(tx, token)}`;
    if (!open) return null;
    if (open.joined) return 'MEMBER';
    if (open.banned) return 'BANNED';
    if (open.unknown) return 'STALE';
    if (await isFull(tx, open.roomId)) return 'FULL';
    const [taken] = await tx<{ roomId: string }[]>`delete from invitation where ${valid(tx, token)} returning room_id as "roomId"`;
    if (!taken) return null;
    await addMember(tx, taken.roomId, characterId, true);
    return taken;
  });
}
