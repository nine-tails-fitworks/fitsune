import { error, redirect, type Cookies } from '@sveltejs/kit';
import type { Row } from 'postgres';
import { askBefore, holdAccess, NotWelcome, refusal, requireWelcome } from '../access.ts';
import { getConfig } from '../config.ts';
import { getDb, type Query, type Sql } from '../db.ts';
import { recordEvent } from '../events.ts';
import { take } from '../limits.ts';
import { log } from '../log.ts';
import { SCOPES } from '../scopes.ts';
import { texts } from '../../i18n.ts';
import { expedite } from '../sync.ts';
import { ownerConfirmed, revokeTaken, storeToken } from '../tokens.ts';
import { characterCame } from '../advisor/shares.ts';
import { endGrantAttempts, lockCharacter, removeSold } from './ownership.ts';
import { isLost, type Removal } from './removal.ts';
import { COOKIE_OPTIONS, createSession, endSession, hashToken, newToken, type Session } from './sessions.ts';
import { getSso, SsoError, type Identity, type Tokens } from './sso.ts';

export const ATTEMPT_COOKIE = '__Host-login';
/** Names the page that has asked for the login, so that it ends there. Never an address. */
export const BACK_COOKIE = '__Host-back';
export const BACK = { ki: '/konto/ki', crew: '/crew', konto: '/konto', zugang: '/konto/zugang' } as const;
export type Back = keyof typeof BACK;
export const isBack = (word: unknown): word is Back => typeof word === 'string' && Object.hasOwn(BACK, word);
export const ATTEMPT_MAX_AGE_S = 600;
export const LOGIN_TEXTS = texts({
  de: {
    /** The same answer for unknown characters and those of other accounts. */
    unknownCharacter: 'Diesen Charakter gibt es in deiner Crew nicht.',
    unavailable: 'EVE ist gerade nicht erreichbar. Versuche es später noch einmal.',
    stale: 'Dafür muss deine Anmeldung bei EVE frisch sein. Es ist nichts geändert.',
  },
  en: {
    unknownCharacter: 'This character is not in your crew.',
    unavailable: 'EVE cannot be reached right now. Try again later.',
    stale: 'This needs a fresh login at EVE. Nothing has changed.',
  },
});

const MAX_CHARACTERS = 50;
/** Per account, because each writes a security event. The callback itself is limited per address. */
const LOGINS = { name: 'logins', max: 300, windowMs: 3_600_000 };

type Attempt =
  | { purpose: 'login' }
  | { purpose: 'link'; accountId: string }
  /** A new grant for a character of the account. */
  | { purpose: 'scopes'; accountId: string; characterId: number };
/** UNKNOWN_ATTEMPT is the only one that did not end an attempt of this browser. ATTEMPT ended one that does not count. */
export type LoginFailure =
  | 'UNKNOWN_ATTEMPT'
  | 'ATTEMPT'
  | 'CANCELLED'
  | 'UNAVAILABLE'
  | 'REFUSED'
  | 'NO_LOGIN_RIGHT'
  | 'TOO_OFTEN'
  | 'OTHER_ACCOUNT'
  | 'TOO_MANY'
  | 'OTHER_CHARACTER'
  | 'OTHER_OWNER'
  | 'NOT_GRANTED'
  /** The operator does not let the account in. LINK_NOT_WELCOME: only not with this character. */
  | 'NOT_WELCOME'
  | 'LINK_NOT_WELCOME'
  /** It depends on the corporation, and EVE has not named it. */
  | 'NO_ANSWER';
/** `sessionToken` is null after linking and granting, which keep the session as it is. */
export type LoginResult = { ok: true; sessionToken: string | null } | { ok: false; reason: LoginFailure; /** The account whose data may be deleted: for NOT_WELCOME the one the character could open until then, for NO_LOGIN_RIGHT one that nobody can open any more. */ removal?: Removal };

/** Starts an attempt and sends the browser to EVE. */
export async function redirectToEve(cookies: Cookies, attempt: Attempt): Promise<never> {
  const started = await beginLogin(getDb(), attempt).catch((reason: unknown) => {
    if (reason instanceof SsoError) error(503, LOGIN_TEXTS.unavailable);
    throw reason;
  });
  if (!started) error(404, LOGIN_TEXTS.unknownCharacter);
  const { url, browserToken } = started;
  cookies.set(ATTEMPT_COOKIE, browserToken, { ...COOKIE_OPTIONS, maxAge: ATTEMPT_MAX_AGE_S });
  redirect(303, url, { external: [getConfig().sso.base.origin] });
}

/** Null for a character that is not in this account. Throws an SsoError when EVE cannot be reached. */
export async function beginLogin(sql: Sql, attempt: Attempt): Promise<{ url: URL; browserToken: string } | null> {
  const [state, browserToken] = [newToken(), newToken()];
  const insert = (tx: Query, accountId: string | null, characterId: number | null) => tx`
    insert into login_attempt (state_hash, browser_hash, purpose, account_id, character_id, expires_at)
    values (${hashToken(state)}, ${hashToken(browserToken)}, ${attempt.purpose}, ${accountId}, ${characterId},
      now() + ${ATTEMPT_MAX_AGE_S} * interval '1 second')`;

  // First, so that an outage leaves an older attempt alone and no transaction waits for EVE.
  const url = await getSso().authorizeUrl(state, SCOPES);
  if (attempt.purpose !== 'scopes') {
    await insert(sql, attempt.purpose === 'link' ? attempt.accountId : null, null);
    return { url, browserToken };
  }
  const { accountId, characterId } = attempt;
  return sql.begin(async (tx) => {
    const known = await lockCharacter(tx, characterId, accountId);
    if (known?.account_id !== accountId) return null;
    await endGrantAttempts(tx, accountId, characterId);
    await insert(tx, accountId, characterId);
    return { url, browserToken };
  });
}

/**
 * `code` is null when EVE sent the user back without one. `session` is the open session of this browser: it ends
 * together with the start of the new one, and stays when the login fails. Linking and granting need it and keep it.
 */
export async function finishLogin(
  sql: Sql,
  answer: { state: string; code: string | null; browserToken: string; userAgent: string | null; session: Session | null },
): Promise<LoginResult> {
  const [stateHash, browserHash] = [hashToken(answer.state), hashToken(answer.browserToken)];
  // Deleting or marking is what makes the state work once, also when two callbacks arrive together.
  const [attempt] = await sql`
    with marked as (
      update login_attempt set used = true
      where state_hash = ${stateHash} and browser_hash = ${browserHash} and purpose = 'scopes' and not used returning *
    ), deleted as (
      delete from login_attempt
      where state_hash = ${stateHash} and browser_hash = ${browserHash} and purpose <> 'scopes' returning *
    )
    select purpose, account_id, character_id, expires_at > now() as open, now() as at
    from (select * from marked union all select * from deleted) attempt`;
  if (!attempt) return { ok: false, reason: 'UNKNOWN_ATTEMPT' };
  const result = await settle(sql, answer, attempt, stateHash);
  // A grant that was stored has deleted it already.
  if (!result.ok && attempt.purpose === 'scopes') await sql`delete from login_attempt where state_hash = ${stateHash}`;
  return result;
}

/** What follows once the attempt cannot be used a second time. */
async function settle(
  sql: Sql,
  answer: Parameters<typeof finishLogin>[1],
  attempt: Row,
  stateHash: Buffer,
): Promise<LoginResult> {
  // The session that may link or grant: only one of the account that started this. Neither ever becomes a login.
  const session = attempt.purpose !== 'login' && answer.session?.accountId === attempt.account_id ? answer.session : null;
  if (!attempt.open || !(session || attempt.purpose === 'login')) return { ok: false, reason: 'ATTEMPT' };
  if (answer.code === null) return { ok: false, reason: 'CANCELLED' };

  let identity: Identity & Tokens;
  try {
    identity = await getSso().exchangeCode(answer.code);
  } catch (error) {
    if (!(error instanceof SsoError)) throw error;
    log('warn', 'login failed', { reason: error.code, message: error.message });
    return { ok: false, reason: error.code === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'REFUSED' };
  }

  const { characterId, refreshToken, scopes } = identity;
  const complete = refreshToken !== null && scopes.length > 0;
  if (!complete) log('warn', 'login without a usable grant', { withRefresh: refreshToken !== null });
  let [stored, refused] = [false, false];
  try {
    const asked = await askBefore(sql, identity, session?.accountId ?? null, attempt.at);
    const result = await sql.begin(async (tx): Promise<LoginResult> => {
      await holdAccess(tx);
      let done: LoginResult;
      if (!session) done = await logIn(tx, identity, answer);
      else if (attempt.purpose === 'link') done = await linkCharacter(tx, identity, session);
      else done = complete ? await renewGrant(tx, identity, attempt.character_id, session, stateHash) : { ok: false, reason: 'NOT_GRANTED' };
      // Without a new one the character keeps the token it has.
      if (done.ok && complete) await storeGrant(tx, characterId, refreshToken, scopes);
      // After the token: a refresh changes both in this order, too.
      if (done.ok) await ownerConfirmed(tx, characterId, { hash: identity.owner, at: attempt.at });
      if (done.ok) await requireWelcome(tx, characterId, asked, attempt.at);
      return done;
    });
    stored = result.ok && complete;
    if (stored) expedite(characterId);
    return result;
  } catch (error) {
    if (!(error instanceof NotWelcome)) throw error;
    log('info', 'not let in', { why: error.why, purpose: attempt.purpose });
    refused = true;
    // EVE has named a new owner. That stays, or the character would go on deciding about the account of whoever had it.
    // Not when somebody links it back into the same account: he has moved it to another EVE account of his own, and may try again.
    await sql.begin(async (tx) => {
      const known = await lockCharacter(tx, characterId, null);
      if (known && known.owner_hash !== identity.owner && known.account_id !== session?.accountId) await removeSold(tx, characterId, known.account_id);
    });
    if (error.why === 'unknown') return { ok: false, reason: 'NO_ANSWER' };
    if (session && (await sql`select from account where id = ${session.accountId} and ${refusal(sql, sql`account.id`)} is null`).length > 0) return { ok: false, reason: 'LINK_NOT_WELCOME' };
    // Whether it may open this one was checked before it was refused.
    const [known] = await sql<{ accountId: string }[]>`select account_id as "accountId" from character where id = ${characterId} and owner_hash = ${identity.owner}`;
    return { ok: false, reason: 'NOT_WELCOME', ...(known && { removal: { accountId: known.accountId, characterId } }) };
  } finally {
    // Nobody would hold it. But ending it ends every token of the character, so one that has a stored token keeps this
    // one too, for example when it was picked by mistake or belongs to another account.
    if (!stored && refreshToken !== null && !(await holdsGrant(sql, identity))) await revokeTaken(refreshToken, characterId, refused);
  }
}

/** Opens the account of this character, with a new session. Needs a transaction. */
async function logIn(tx: Query, identity: Identity, { session, userAgent }: Parameters<typeof finishLogin>[1]): Promise<LoginResult> {
  const accountId = await findOrCreateAccount(tx, identity);
  if (accountId === null) {
    // EVE has just named its owner. When nobody can open the account any more, its data can still be deleted.
    const [lost] = await tx<{ accountId: string }[]>`select account_id as "accountId" from character where id = ${identity.characterId} and ${isLost(tx)}`;
    return { ok: false, reason: 'NO_LOGIN_RIGHT', ...(lost && { removal: { accountId: lost.accountId, characterId: identity.characterId } }) };
  }
  if (!take(LOGINS, accountId)) return { ok: false, reason: 'TOO_OFTEN' };
  if (session) await endSession(tx, session.accountId, session.id);
  const sessionToken = await createSession(tx, accountId, identity.characterId, userAgent);
  await recordEvent(tx, accountId, 'login');
  return { ok: true, sessionToken };
}

/** Replaces the token of a character that is locked. What is switched off stays so. */
async function storeGrant(tx: Query, characterId: number, refreshToken: string, scopes: string[]): Promise<void> {
  if (!(await storeToken(tx, characterId, { refreshToken }, scopes))) throw new Error('The character is gone although it is locked');
  await tx`update character set grant_withdrawn = false where id = ${characterId}`;
}

/** The account this character may open, null if it may not. Needs a transaction. */
async function findOrCreateAccount(tx: Query, identity: Identity): Promise<string | null> {
  const { characterId } = identity;
  const known = await lockCharacter(tx, characterId, null);
  if (known && known.owner_hash === identity.owner) {
    if (known.main_character_id === characterId) return known.account_id;
    if (!known.login_allowed) return null;
    if (known.main_character_id === null) {
      await tx`update account set main_character_id = ${characterId} where id = ${known.account_id}`;
    }
    return known.account_id;
  }
  if (known) await removeSold(tx, characterId, known.account_id);
  const [account] = await tx<{ id: string }[]>`insert into account (main_character_id) values (${characterId}) returning id`;
  await insertCharacter(tx, identity, account!.id);
  return account!.id;
}

/** Whether the new token may replace the one of exactly this character. Needs a transaction. */
async function renewGrant(tx: Query, identity: Identity, characterId: number, session: Session, stateHash: Buffer): Promise<LoginResult> {
  if (identity.characterId !== characterId) return { ok: false, reason: 'OTHER_CHARACTER' };
  const known = await lockCharacter(tx, characterId, session.accountId);
  if (known?.account_id !== session.accountId || !(await isOpen(tx, session))) return { ok: false, reason: 'ATTEMPT' };
  // Ending the grant or a newer attempt has ended this one while EVE answered.
  const { count } = await tx`delete from login_attempt where state_hash = ${stateHash}`;
  if (count === 0) return { ok: false, reason: 'ATTEMPT' };
  if (known.owner_hash !== identity.owner) return { ok: false, reason: 'OTHER_OWNER' };
  await recordEvent(tx, session.accountId, 'permission_changed');
  return { ok: true, sessionToken: null };
}

async function holdsGrant(sql: Sql, { characterId, owner }: Identity): Promise<boolean> {
  const held = await sql`
    select 1 from character_token join character on character.id = character_id
    where character_id = ${characterId} and owner_hash = ${owner}`;
  return held.length > 0;
}

/** It was read before EVE answered and may have ended since, for example with the login right of its character. */
async function isOpen(tx: Query, { id, accountId }: Session): Promise<boolean> {
  return (await tx`select 1 from session where id = ${id} and account_id = ${accountId}`).length > 0;
}

/** Adds the character to the account of this session. Needs a transaction. */
async function linkCharacter(tx: Query, identity: Identity, session: Session): Promise<LoginResult> {
  const { characterId } = identity;
  const { accountId } = session;
  const known = await lockCharacter(tx, characterId, accountId);
  if (!(await isOpen(tx, session))) return { ok: false, reason: 'ATTEMPT' };
  if (known && known.owner_hash === identity.owner) {
    return known.account_id === accountId ? { ok: true, sessionToken: null } : { ok: false, reason: 'OTHER_ACCOUNT' };
  }
  if (known) await removeSold(tx, characterId, known.account_id);

  const [row] = await tx<{ count: number }[]>`select count(*)::int as count from character where account_id = ${accountId}`;
  if (row!.count >= MAX_CHARACTERS) return { ok: false, reason: 'TOO_MANY' };
  await insertCharacter(tx, identity, accountId);
  if (known?.account_id === accountId) {
    // The player moved it to another EVE account. It keeps what it was allowed to, or nobody might get in again: the
    // login right, because the main may have moved too, and being the main. It never gets more than it had, so what is
    // switched off stays so.
    await tx`update character set login_allowed = ${known.login_allowed}, groups_off = ${known.groups_off} where id = ${characterId} and account_id = ${accountId}`;
    if (known.main_character_id === characterId) {
      await tx`update account set main_character_id = ${characterId} where id = ${accountId}`;
    }
  }
  await recordEvent(tx, accountId, 'linked');
  return { ok: true, sessionToken: null };
}

async function insertCharacter(tx: Query, { characterId, name, owner }: Identity, accountId: string): Promise<void> {
  await tx`insert into character (id, account_id, name, owner_hash) values (${characterId}, ${accountId}, ${name}, ${owner})`;
  await characterCame(tx, characterId);
}
