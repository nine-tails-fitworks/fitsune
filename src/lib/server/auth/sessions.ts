import { createHash, randomBytes } from 'node:crypto';
import { redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { refusal } from '../access.ts';
import type { Query } from '../db.ts';

export type Session = { id: string; accountId: string; characterId: number };

export const SESSION_COOKIE = '__Host-session';
export const SESSION_MAX_AGE_S = 90 * 86_400;
/** For setting and for removing: browsers ignore a __Host- cookie without Secure and this path. */
export const COOKIE_OPTIONS = { path: '/', httpOnly: true, secure: true, sameSite: 'lax' } as const;

/** 256 random bits. The database only gets their hash. */
export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest();
export const tokenSchema = z.string().regex(/^[\w-]{43}$/);

/** A session opens the account for 14 days without use and 90 days at most. Without `now` the database's clock counts. */
export const valid = (sql: Query, now: Date | null = null) => sql`
  last_seen_at > coalesce(${now}::timestamptz, now()) - interval '14 days'
  and created_at > coalesce(${now}::timestamptz, now()) - interval '90 days'`;

/** Gives the token for the cookie. */
export async function createSession(sql: Query, accountId: string, characterId: number, userAgent: string | null): Promise<string> {
  const token = newToken();
  await sql`insert into session (token_hash, account_id, character_id, device)
    values (${hashToken(token)}, ${accountId}, ${characterId}, ${describeDevice(userAgent)})`;
  await sql`update account set last_visit_at = now() where id = ${accountId}`;
  return token;
}

/** Null also for an account that may not be used any more, see access.ts. */
export async function readSession(sql: Query, token: string): Promise<Session | null> {
  if (!tokenSchema.safeParse(token).success) return null;
  const [row] = await sql<(Session & { stale: boolean })[]>`
    select id, account_id as "accountId", character_id as "characterId", last_seen_at < now() - interval '5 minutes' as stale
    from session
    where token_hash = ${hashToken(token)} and ${valid(sql)} and ${refusal(sql, sql`session.account_id`)} is null`;
  if (!row) return null;
  const { stale, ...session } = row;
  if (stale) {
    // Inactive accounts are cleaned up by this date. A change can hold the row for seconds: then the next visit notes it.
    const { count } = await sql`update account set last_visit_at = now()
      where id = (select id from account where id = ${session.accountId} for no key update skip locked)`;
    if (count > 0) await sql`update session set last_seen_at = now() where id = ${session.id} and account_id = ${session.accountId}`;
  }
  return session;
}

export type SessionEntry = { id: string; device: string | null; createdAt: Date; lastSeenAt: Date };

/** Those that still open the account, the last used first. */
export async function listSessions(sql: Query, accountId: string): Promise<SessionEntry[]> {
  return sql<SessionEntry[]>`
    select id, device, created_at as "createdAt", last_seen_at as "lastSeenAt" from session
    where account_id = ${accountId} and ${valid(sql)}
    order by last_seen_at desc, id`;
}

/** False for a session that is not in this account. */
export async function endSession(sql: Query, accountId: string, sessionId: string): Promise<boolean> {
  const { count } = await sql`delete from session where id = ${sessionId} and account_id = ${accountId}`;
  return count > 0;
}

export async function endAllSessions(sql: Query, accountId: string): Promise<void> {
  await sql`delete from session where account_id = ${accountId}`;
}

/**
 * How old a login may be for what costs money or opens the account to others: whoever has only got hold of a session
 * cannot log in at EVE. So nothing that gives another character the login right may do without it.
 */
const FRESH = '15 minutes';

/** A session only begins with a login at EVE, so its age is that of the login. */
export async function isFresh(sql: Query, { id }: Session): Promise<boolean> {
  return (await sql`select from session where id = ${id} and created_at > now() - ${FRESH}::interval`).length > 0;
}

export function requireSession({ locals }: { locals: App.Locals }): Session {
  return locals.session ?? redirect(303, '/');
}

/** Only coarse, such as "Firefox, Windows": enough to recognize a device in a list. */
function describeDevice(userAgent: string | null): string | null {
  // The order matters: most browsers also name Chrome and Safari, Android names Linux, iOS names Mac OS X.
  const find = (names: [RegExp, string][]) => names.find(([pattern]) => pattern.test(userAgent ?? ''))?.[1];
  const browser = find([[/Edg/, 'Edge'], [/OPR\//, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]);
  const system = find([[/iPhone|iPad/, 'iOS'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'macOS'], [/Linux/, 'Linux']]);
  return [browser, system].filter(Boolean).join(', ') || null;
}
