import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { lockCharacter, removeSold } from './auth/ownership.ts';
import { getSso, SsoError, type Identity, type Tokens } from './auth/sso.ts';
import { getConfig, type Config } from './config.ts';
import { forChanges, isLockTimeout, type Query, type Sql } from './db.ts';
import { errorCode, log } from './log.ts';
import { places, placesEach } from './places.ts';
import { allows, type Grant } from './scopes.ts';

export type StoredToken = { ciphertext: Buffer; keyId: string };

const CIPHER = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Names the row a secret is in, with the id of the key, so that its ciphertext is of no use in another one. */
export type SealContext = (keyId: string) => string;

/** Encrypts with the active key. The ciphertext is iv | tag | encrypted secret. */
export function seal(secret: string, context: SealContext, keys: Config['tokenKeys']): StoredToken {
  const { id: keyId, key } = keys[0]!;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER, key, iv, { authTagLength: TAG_BYTES }).setAAD(Buffer.from(context(keyId)));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return { ciphertext: Buffer.concat([iv, cipher.getAuthTag(), encrypted]), keyId };
}

export function unseal({ ciphertext, keyId }: StoredToken, context: SealContext, keys: Config['tokenKeys']): string {
  const key = keys.find(({ id }) => id === keyId)?.key;
  if (!key) throw new Error(`TOKEN_KEYS has no key with the id ${keyId}`);
  const [tagStart, start] = [IV_BYTES, IV_BYTES + TAG_BYTES];
  const decipher = createDecipheriv(CIPHER, key, ciphertext.subarray(0, tagStart), { authTagLength: TAG_BYTES })
    .setAAD(Buffer.from(context(keyId)))
    .setAuthTag(ciphertext.subarray(tagStart, start));
  return Buffer.concat([decipher.update(ciphertext.subarray(start)), decipher.final()]).toString('utf8');
}

export const tokenContext = (characterId: number): SealContext => (keyId) => `fitsune:refresh:${keyId}:${characterId}`;

export const encryptToken = (token: string, characterId: number, keys: Config['tokenKeys']) => seal(token, tokenContext(characterId), keys);
export const decryptToken = (stored: StoredToken, characterId: number, keys: Config['tokenKeys']) => unseal(stored, tokenContext(characterId), keys);

/**
 * Replaces the token of this character. False when the character is not linked any more: then the token is stored
 * nowhere, and the caller has to revoke it once its transaction is over.
 * Locks the character row before the token row. A transaction that locks the token row itself has to do the same.
 */
export async function storeToken(
  sql: Query,
  characterId: number,
  { refreshToken }: { refreshToken: string },
  scopes: string[],
): Promise<boolean> {
  const { ciphertext, keyId } = encryptToken(refreshToken, characterId, getConfig().tokenKeys);
  try {
    const { count } = await sql`
      insert into character_token (character_id, ciphertext, key_id, scopes)
      select id, ${ciphertext}, ${keyId}, ${scopes} from character where id = ${characterId} for key share
      on conflict (character_id) do update set ciphertext = excluded.ciphertext, key_id = excluded.key_id,
        scopes = excluded.scopes, updated_at = now()`;
    return count === 1;
  } catch (error) {
    // Errors of postgres.js carry the parameters.
    const { code } = error as { code?: string };
    // The code stays: a lock timeout is answered differently.
    throw Object.assign(new Error(`The token was not stored (${code})`), { code });
  }
}

/**
 * Deletes the token and gives it, for revokeTaken after the commit. Needs a transaction. With `keyIds` a token of
 * another key stays.
 */
export async function takeToken(
  tx: Query,
  characterId: number,
  keyIds?: string[],
): Promise<(StoredToken & { scopes: string[] }) | null> {
  // Waits for a token that is being stored. Without this lock a first one would not be seen here.
  await tx`select 1 from character where id = ${characterId} for update`;
  const [row] = await tx<(StoredToken & { scopes: string[] })[]>`
    delete from character_token where character_id = ${characterId} ${keyIds ? tx`and key_id = any(${keyIds})` : tx``}
    returning ciphertext, key_id as "keyId", scopes`;
  return row ?? null;
}

/**
 * True when EVE confirmed or there is no token. Never throws, because the token is already deleted here. A string is a
 * token that was never stored.
 */
export async function revokeTaken(
  token: StoredToken | string | null,
  characterId: number,
  /** Leaves the character out of the log. */
  anonymous = false,
): Promise<boolean> {
  if (!token) return true;
  try {
    await getSso().revoke(typeof token === 'string' ? token : decryptToken(token, characterId, getConfig().tokenKeys));
    return true;
  } catch (error) {
    log('warn', 'revocation failed', { characterId: anonymous ? undefined : characterId, reason: (error as Error).message });
    return false;
  }
}

/**
 * NOT_GRANTED: the character is not in this account, lacks the scope, or the player has switched its group off.
 * REVOKED: EVE has just refused the token, which is deleted now, so later calls give NOT_GRANTED. UNAVAILABLE: no statement about the token, it is kept.
 */
export class TokenError extends Error {
  override name = 'TokenError';
  code: 'NOT_GRANTED' | 'REVOKED' | 'UNAVAILABLE';
  constructor(code: TokenError['code']) {
    super(`No access token: ${code}`);
    this.code = code;
  }
}

const MIN_VALID_MS = 60_000;
// Beyond this many characters the token fetched first is forgotten, which costs one refresh.
const MAX_IN_MEMORY = 10_000;

// Each refresh holds one of the 6 connections for changes while EVE answers, and one account must not hold them all.
const refreshes = places(4);
const ownRefreshes = placesEach(2);

/** `owner`: whom EVE has named with it, and a time before it was asked. Missing for a token from memory and when that was not stored. */
type Access = { accessToken: string; scopes: string[]; owner?: { hash: string; at: Date } };
/** `version` is the updated_at of the row the token came from, so a token of a deleted or replaced row is never used. */
const inMemory = new Map<number, { accessToken: string; expiresAt: Date; version: string }>();
const running = new Map<string, Promise<Access>>();
/** Refreshes that failed, by character. EVE is asked again when `until` is over or the row is another one. */
const failures = new Map<number, { version: string; until: number }>();
const FAILURE_MS = 60_000;

function rememberFailure(characterId: number, version: string): void {
  failures.delete(characterId);
  failures.set(characterId, { version, until: Date.now() + FAILURE_MS });
  if (failures.size > MAX_IN_MEMORY) failures.delete(failures.keys().next().value!);
}

/** Whether EVE could not renew the token of this character within the last minute, although it was asked. */
export const refreshFailed = (characterId: number) => (failures.get(characterId)?.until ?? 0) > Date.now();

/** Throws NOT_GRANTED unless Fitsune may use this scope right now. Never asks EVE. */
export async function requireGrant(sql: Sql, accountId: string, characterId: number, scope: string): Promise<{ version: string }> {
  const [row] = await sql<(Grant & { version: string })[]>`
    select character_token.updated_at::text as version, scopes, groups_off as off
    from character_token join character on character.id = character_token.character_id
    where character.id = ${characterId} and account_id = ${accountId}`;
  if (!row || !allows(row, scope)) throw new TokenError('NOT_GRANTED');
  return row;
}

/**
 * Whether Fitsune may still use this scope, for a transaction that stores what came with it. Switching off, ending the
 * grant and unlinking change or lock the character row, so they are either done by now or wait for this transaction.
 * It can wait for them too, so it needs a connection of `forChanges`.
 */
export async function lockGrant(tx: Query, accountId: string, characterId: number, scope: string): Promise<boolean> {
  // Switching off would not wait for a key share.
  const [own] = await tx<{ off: string[] }[]>`
    select groups_off as off from character where id = ${characterId} and account_id = ${accountId} for share`;
  // After the lock, in a query of its own: only that sees a token that went while this waited.
  const [token] = await tx<{ scopes: string[] }[]>`select scopes from character_token where character_id = ${characterId}`;
  return own !== undefined && token !== undefined && allows({ ...token, ...own }, scope);
}

/**
 * An access token with this scope, valid for at least a minute if EVE gives such long ones. Throws a TokenError.
 * The only way to one, so that nothing uses a group that is switched off.
 */
export async function accessToken(sql: Sql, accountId: string, characterId: number, scope: string): Promise<string> {
  const row = await requireGrant(sql, accountId, characterId, scope);
  const known = remembered(characterId, row.version);
  if (known) return known;
  const access = await refresh(sql, accountId, characterId, row.version);
  // The row may have been replaced since it was read above.
  if (!access.scopes.includes(scope)) throw new TokenError('NOT_GRANTED');
  // Switching off does not wait for EVE, so it may have happened meanwhile.
  await requireGrant(sql, accountId, characterId, scope);
  return access.accessToken;
}

/**
 * Has EVE say who owns this character now, and stores the time when it is still the owner it is linked with. Needs no
 * permission, so it also works with all groups off. False: no answer, no token or another owner, who removes the character.
 */
export async function confirmOwner(sql: Sql, accountId: string, characterId: number): Promise<boolean> {
  const [row] = await sql<{ version: string }[]>`
    select character_token.updated_at::text as version from character_token join character on character.id = character_id
    where character_id = ${characterId} and account_id = ${accountId}`;
  if (!row) return false;
  try {
    return (await refresh(sql, accountId, characterId, row.version, true)).owner !== undefined;
  } catch (error) {
    if (error instanceof TokenError) return false;
    throw error;
  }
}

/** Calls that saw the same row share one refresh, and with it one database connection. `anew`: also when a token is in memory. */
async function refresh(sql: Sql, accountId: string, characterId: number, version: string, anew = false): Promise<Access> {
  const failed = failures.get(characterId);
  if (failed?.version === version && failed.until > Date.now()) throw new TokenError('UNAVAILABLE');
  const key = `${accountId} ${characterId} ${version} ${anew}`;
  let refreshing = running.get(key);
  if (!refreshing) {
    refreshing = refreshAccess(sql, accountId, characterId, version, anew).finally(() => running.delete(key));
    running.set(key, refreshing);
  }
  return refreshing;
}

function remembered(characterId: number, version: string): string | null {
  const entry = inMemory.get(characterId);
  return entry?.version === version && entry.expiresAt.getTime() > Date.now() + MIN_VALID_MS ? entry.accessToken : null;
}

async function refreshAccess(sql: Sql, accountId: string, characterId: number, version: string, anew: boolean): Promise<Access> {
  try {
    // So that a transaction only waits for the answer to its own token.
    await getSso().prepare();
  } catch (error) {
    if (!(error instanceof SsoError)) throw error;
    log('warn', 'refresh failed', { characterId, reason: error.code });
    rememberFailure(characterId, version);
    throw new TokenError('UNAVAILABLE');
  }
  const refresh = async () => {
    if (!(await refreshes.take())) return null;
    try {
      return await refreshInPlace(forChanges(sql), accountId, characterId, anew);
    } finally {
      refreshes.leave();
    }
  };
  try {
    const access = await ownRefreshes(accountId, refresh);
    if (access) return access;
  } catch (error) {
    // Somebody else holds this character, for example another process that waits for EVE.
    if (!isLockTimeout(error)) throw error;
    log('warn', 'refresh failed', { characterId, reason: 'LOCKED' });
    throw new TokenError('UNAVAILABLE');
  }
  log('warn', 'refresh failed', { characterId, reason: 'TOO_MANY_REFRESHES' });
  throw new TokenError('UNAVAILABLE');
}

async function refreshInPlace(sql: Sql, accountId: string, characterId: number, anew: boolean): Promise<Access> {
  // Failures are returned and not thrown, because a throw would roll back a rotated refresh token.
  const result = await sql.begin((tx) => refreshLocked(tx, accountId, characterId, anew));
  if (result instanceof TokenError) throw result;
  if ('unusable' in result) {
    await revokeTaken(result.unusable, characterId);
    throw new TokenError('REVOKED');
  }
  if (!('formerOwner' in result)) {
    if (!result.owner) return result;
    try {
      // After the commit: waiting for the character in there could fail and lose the rotated token.
      await ownerConfirmed(sql, characterId, result.owner);
      return result;
    } catch (error) {
      // The token is good, and the owner is confirmed the next time.
      log('warn', 'owner not confirmed', { characterId, reason: errorCode(error) });
      return { ...result, owner: undefined };
    }
  }
  // In a transaction of its own, because the character and account are locked before the token.
  await sql.begin(async (tx) => {
    const known = await lockCharacter(tx, characterId, accountId);
    if (known?.account_id === accountId && known.owner_hash === result.formerOwner) await removeSold(tx, characterId, accountId);
  });
  throw new TokenError('NOT_GRANTED');
}

/** The row stays locked while EVE answers, so that no other process uses up the same refresh token. */
async function refreshLocked(
  tx: Query,
  accountId: string,
  characterId: number,
  anew: boolean,
): Promise<Access | TokenError | { formerOwner: string } | { unusable: string }> {
  const [character] = await tx<{ owner: string; at: Date }[]>`
    select owner_hash as owner, now() as at from character where id = ${characterId} and account_id = ${accountId} for key share`;
  if (!character) return new TokenError('NOT_GRANTED');
  const [row] = await tx<(StoredToken & { scopes: string[]; version: string })[]>`
    select ciphertext, key_id as "keyId", scopes, updated_at::text as version
    from character_token where character_id = ${characterId} for update`;
  if (!row) return new TokenError('NOT_GRANTED');
  const known = anew ? null : remembered(characterId, row.version);
  if (known) return { accessToken: known, scopes: row.scopes };

  const withdraw = async () => {
    await tx`delete from character_token where character_id = ${characterId}`;
    // Skills stay as the last state. What somebody owns, and where that and the clones are, does not outlive the permission.
    await tx`delete from character_data using character
      where character.id = character_id and account_id = ${accountId} and character_id = ${characterId} and kind in ('assets', 'clones')`;
    await tx`update character set grant_withdrawn = true where id = ${characterId} and account_id = ${accountId}`;
  };
  let current: string;
  try {
    current = decryptToken(row, characterId, getConfig().tokenKeys);
  } catch (error) {
    log('error', 'stored grant unreadable', { characterId, reason: (error as Error).message });
    return new TokenError('UNAVAILABLE');
  }
  const before = current;
  const version = async () => {
    const [stored] = await tx<{ version: string }[]>`
      select updated_at::text as version from character_token where character_id = ${characterId}`;
    return stored!.version;
  };
  let answer: Identity & Tokens;
  try {
    answer = await getSso().refresh(current, async (rotated) => void (current = rotated));
  } catch (error) {
    if (error instanceof SsoError && error.code === 'INVALID_GRANT') {
      await withdraw();
      return new TokenError('REVOKED');
    }
    log('warn', 'refresh failed', { characterId, reason: error instanceof SsoError ? error.code : (error as Error).name });
    // The old refresh token is dead by now.
    if (current !== before) await storeToken(tx, characterId, { refreshToken: current }, row.scopes);
    rememberFailure(characterId, await version());
    return new TokenError('UNAVAILABLE');
  }
  if (answer.characterId !== characterId) {
    log('error', 'refresh answered for another character', { characterId });
    rememberFailure(characterId, row.version);
    return new TokenError('UNAVAILABLE');
  }
  if (answer.owner !== character.owner) return { formerOwner: character.owner };

  const { scopes, expiresAt } = answer;
  if (scopes.length === 0) {
    await withdraw();
    return { unusable: current };
  }
  if (current !== before || scopes.join(' ') !== row.scopes.join(' ')) {
    await storeToken(tx, characterId, { refreshToken: current }, scopes);
  }
  // Before the commit is fine: until then nobody reads this version.
  inMemory.delete(characterId);
  inMemory.set(characterId, { accessToken: answer.accessToken, expiresAt, version: await version() });
  if (inMemory.size > MAX_IN_MEMORY) inMemory.delete(inMemory.keys().next().value!);
  return { accessToken: answer.accessToken, scopes, owner: { hash: answer.owner, at: character.at } };
}

/** EVE has named this owner, and not before `at`. Counts only while the character is linked with the same one. */
export async function ownerConfirmed(sql: Query, characterId: number, { hash, at }: { hash: string; at: Date }): Promise<void> {
  await sql`update character set owner_confirmed_at = greatest(answered_at(owner_confirmed_at), ${at}) where id = ${characterId} and owner_hash = ${hash}`;
}
