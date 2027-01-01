import { endShares, pinOwner } from '../advisor/shares.ts';
import { getConfig } from '../config.ts';
import type { Query } from '../db.ts';
import { recordEvent } from '../events.ts';
import { forgetNames } from '../market/names.ts';
import { forgetStructures } from '../market/places.ts';
import { lockRoomsOf } from '../rooms/membership.ts';

/** Locks the character and its account, plus `accountId` if given. Gives the row of the character if there is one. */
export async function lockCharacter(tx: Query, characterId: number, accountId: string | null) {
  // First the character, then its account. The lock also covers a character that has no row yet.
  await tx`select pg_advisory_xact_lock(${characterId}::bigint)`;
  // A change of the main or a login right has to wait until this login is done, and the other way round.
  // Two accounts are locked in the order of their ids, so that two sales in opposite directions do not block each other.
  await tx`select from account where id = ${accountId} or id = (select account_id from character where id = ${characterId})
    order by id for update`;
  const [known] = await tx<{ account_id: string; owner_hash: string; login_allowed: boolean; groups_off: string[]; main_character_id: number | null }[]>`
    select account_id, owner_hash, login_allowed, groups_off, main_character_id
    from character join account on account.id = character.account_id
    where character.id = ${characterId}`;
  return known;
}

/** Token, data and sessions go with the row, and the old account loses its main if this was it. */
export async function removeSold(tx: Query, characterId: number, accountId: string): Promise<void> {
  await forgetStructures(tx, accountId, characterId);
  await lockRoomsOf(tx, [characterId]);
  // Before the commit: should it fail, the next search asks for the names again.
  forgetNames(accountId, characterId);
  // They were meant for the player who had it.
  await endShares(tx, tx`kind = 'character' and eve_id = ${characterId}`, 'sold');
  await pinOwner(tx, characterId);
  if (characterId === getConfig().ai.owner) await endShares(tx, tx`giver_id is null`, 'sold', null, 'gone');
  await tx`delete from character where id = ${characterId} and account_id = ${accountId}`;
  await recordEvent(tx, accountId, 'owner_changed');
}

/**
 * Ends every login that renews the grant of this character, also one that waits for its lock right now. Needs a transaction
 * that has locked the character.
 */
export async function endGrantAttempts(tx: Query, accountId: string, characterId: number): Promise<void> {
  await tx`delete from login_attempt where purpose = 'scopes' and character_id = ${characterId} and account_id = ${accountId}`;
}
