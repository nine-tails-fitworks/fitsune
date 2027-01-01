import { pinOwner } from '../advisor/shares.ts';
import type { Query, Sql } from '../db.ts';
import { recordEvent } from '../events.ts';
import { forgetGameFits } from '../fits/game.ts';
import { forgetNames } from '../market/names.ts';
import { forgetStructures } from '../market/places.ts';
import { lockRoomsOf } from '../rooms/membership.ts';
import { GROUPS, type Grant, type GroupId } from '../scopes.ts';
import { expedite } from '../sync.ts';
import { revokeTaken, takeToken } from '../tokens.ts';
import { endGrantAttempts } from './ownership.ts';

export type Character = Grant & {
  id: number;
  name: string;
  isMain: boolean;
  loginAllowed: boolean;
  /** EVE ended the grant, and the player has not given a new one yet. */
  grantWithdrawn: boolean;
};

/**
 * MAIN: not possible for the main. NO_MAIN: the main is gone and needs a successor first, otherwise the last
 * character that opens the account could be lost.
 */
export type Refusal = 'MAIN' | 'NO_MAIN';

/** The main comes first. */
export async function listCharacters(sql: Query, accountId: string): Promise<Character[]> {
  return sql<Character[]>`
    select character.id, name, main_character_id is not distinct from character.id as "isMain",
      login_allowed as "loginAllowed", coalesce(scopes, '{}') as scopes, groups_off as off,
      grant_withdrawn as "grantWithdrawn"
    from character join account on account.id = character.account_id
      left join character_token on character_token.character_id = character.id
    where character.account_id = ${accountId}
    order by "isMain" desc, name, character.id`;
}

/** False for a character that is not in this account. Without the right its sessions end. */
export async function setLoginAllowed(
  sql: Sql,
  accountId: string,
  characterId: number,
  allowed: boolean,
): Promise<boolean | Refusal> {
  return sql.begin(async (tx) => {
    const own = await lockOwn(tx, accountId, characterId);
    if (!own) return false;
    if (own.mainId === characterId) return 'MAIN';
    if (own.mainId === null && !allowed) return 'NO_MAIN';
    await writeLoginRight(tx, accountId, characterId, allowed);
    if (own.loginAllowed !== allowed) await recordEvent(tx, accountId, 'login_right_changed');
    return true;
  });
}

/**
 * False for a character that is not in this account. The old main keeps a login right only with `keepLogin`.
 * OTHER_MAIN: the main is not `shownMainId` any more, so `keepLogin` was meant for another character.
 */
export async function setMain(
  sql: Sql,
  accountId: string,
  characterId: number,
  keepLogin: boolean,
  shownMainId: number | null,
): Promise<boolean | 'OTHER_MAIN'> {
  return sql.begin(async (tx) => {
    const own = await lockOwn(tx, accountId, characterId);
    if (!own) return false;
    if (own.mainId !== shownMainId) return 'OTHER_MAIN';
    if (own.mainId === characterId) return true;
    await tx`update account set main_character_id = ${characterId} where id = ${accountId}`;
    if (own.mainId !== null) await writeLoginRight(tx, accountId, own.mainId, keepLogin);
    await recordEvent(tx, accountId, 'main_changed');
    return true;
  });
}

/** False for a character that is not in this account. `revoked` is false when its token may still work at EVE. */
export async function unlinkCharacter(
  sql: Sql,
  accountId: string,
  characterId: number,
): Promise<false | Refusal | { revoked: boolean }> {
  const result = await sql.begin(async (tx) => {
    const own = await lockOwn(tx, accountId, characterId);
    if (!own) return false;
    if (own.mainId === characterId) return 'MAIN';
    if (own.mainId === null) return 'NO_MAIN';
    const token = await takeToken(tx, characterId);
    await forgetStructures(tx, accountId, characterId);
    await lockRoomsOf(tx, [characterId]);
    await pinOwner(tx, characterId);
    await tx`delete from character where id = ${characterId} and account_id = ${accountId}`;
    await recordEvent(tx, accountId, 'unlinked');
    return { token };
  });
  if (typeof result !== 'object') return result;
  forgetGameFits(accountId, characterId);
  forgetNames(accountId, characterId);
  return { revoked: await revokeTaken(result.token, characterId) };
}

/**
 * Switches a group of permissions, for Fitsune only: EVE knows nothing of it, so it works at once and without EVE. Off
 * also deletes the data of the group. False for a character that is not in this account.
 */
export async function switchGroup(sql: Sql, accountId: string, characterId: number, group: GroupId, on: boolean): Promise<boolean> {
  const found = await sql.begin(async (tx) => {
    if (!(await lockOwn(tx, accountId, characterId))) return false;
    // First the character, which waits for a sync that is just writing. What that writes is deleted below.
    const { count } = await tx`
      update character set groups_off = ${on ? tx`array_remove(groups_off, ${group})` : tx`array_append(groups_off, ${group})`}
      where id = ${characterId} and account_id = ${accountId} and (${group} = any(groups_off)) = ${on}`;
    if (count === 0) return true;
    const data: readonly string[] = on ? [] : GROUPS[group].data;
    await tx`delete from character_data where character_id = ${characterId} and kind = any(${[...data]})`;
    if (data.includes('structures')) await forgetStructures(tx, accountId, characterId);
    await recordEvent(tx, accountId, 'permission_changed');
    return true;
  });
  if (found && on) expedite(characterId);
  if (found && !on) {
    forgetGameFits(accountId, characterId);
    forgetNames(accountId, characterId);
  }
  return found;
}

/**
 * Ends everything EVE has granted for this character, and deletes token and data. Logins that renew the grant end too.
 * What is switched off stays so. False for a character that is not in this account. `revoked` is false when the token
 * may still work at EVE, and null when there was none here, which says nothing about EVE.
 */
export async function endGrant(sql: Sql, accountId: string, characterId: number): Promise<false | { revoked: boolean | null }> {
  const result = await sql.begin(async (tx) => {
    if (!(await lockOwn(tx, accountId, characterId))) return false;
    await endGrantAttempts(tx, accountId, characterId);
    const token = await takeToken(tx, characterId);
    await tx`delete from character_data where character_id = ${characterId}`;
    await forgetStructures(tx, accountId, characterId);
    await tx`update character set grant_withdrawn = false where id = ${characterId} and account_id = ${accountId}`;
    if (token) await recordEvent(tx, accountId, 'permission_changed');
    return { token };
  });
  if (!result) return false;
  forgetGameFits(accountId, characterId);
  forgetNames(accountId, characterId);
  return { revoked: result.token && await revokeTaken(result.token, characterId) };
}

async function writeLoginRight(tx: Query, accountId: string, characterId: number, allowed: boolean): Promise<void> {
  await tx`update character set login_allowed = ${allowed} where id = ${characterId} and account_id = ${accountId}`;
  if (!allowed) await tx`delete from session where character_id = ${characterId} and account_id = ${accountId}`;
}

/** Locks in the same order as a login: first the character, then the account. Null if it is not in this account. */
async function lockOwn(
  tx: Query,
  accountId: string,
  characterId: number,
): Promise<{ mainId: number | null; loginAllowed: boolean } | null> {
  await tx`select pg_advisory_xact_lock(${characterId}::bigint)`;
  await tx`select from account where id = ${accountId} for update`;
  const [own] = await tx<{ mainId: number | null; loginAllowed: boolean }[]>`
    select main_character_id as "mainId", login_allowed as "loginAllowed"
    from character join account on account.id = character.account_id
    where character.id = ${characterId} and account_id = ${accountId}`;
  return own ?? null;
}
