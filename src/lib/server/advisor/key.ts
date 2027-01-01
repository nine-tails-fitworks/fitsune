// The own key of a player. It is encrypted like the tokens of EVE, bound to the account, and only ever sent to the AI.
import { z } from 'zod';
import type { ProviderId } from '../../advisor/explain.ts';
import { getConfig } from '../config.ts';
import type { Query, Sql } from '../db.ts';
import { log } from '../log.ts';
import { seal, unseal, type SealContext, type StoredToken } from '../tokens.ts';
import { providerOf } from './providers.ts';
import { aiFor } from './responses.ts';
import { endShares, lockPayments } from './shares.ts';

/** A key of a provider that Fitsune knows. Anything else, such as a password, is not sent anywhere by mistake. */
export const keySchema = z.string().trim().refine((key) => providerOf(key) !== null);

export const keyContext = (accountId: string): SealContext => (keyId) => `fitsune:ai:${keyId}:${accountId}`;

/**
 * Asks the provider whether the key is good, which is free, and stores it then. In place of a key of another provider the
 * shares and their amount end with the old one: whoever got them has not agreed to the new one. Throws an AiError.
 */
export async function saveKey(sql: Sql, accountId: string, key: string, characterId: number | null = null): Promise<void> {
  const provider = providerOf(key);
  if (!provider) throw new RangeError('Not a key of a known provider');
  await aiFor(provider, key).models();
  const { ciphertext, keyId } = seal(key, keyContext(accountId), getConfig().tokenKeys);
  await sql.begin(async (tx) => {
    await lockPayments(tx);
    // An account that is gone by now gets none.
    if ((await tx`select from account where id = ${accountId} for key share`).length === 0) return;
    const { count } = await tx`delete from ai_key where account_id = ${accountId} and provider <> ${provider}`;
    if (count > 0) await endShares(tx, tx`giver_id = ${accountId}`, 'key', characterId);
    await tx`
      insert into ai_key (account_id, provider, ciphertext, key_id, last4) values (${accountId}, ${provider}, ${ciphertext}, ${keyId}, ${key.slice(-4)})
      on conflict (account_id) do update set ciphertext = excluded.ciphertext, key_id = excluded.key_id, last4 = excluded.last4, stored_at = now()`;
  });
}

export async function keyState(sql: Query, accountId: string): Promise<{ last4: string; provider: ProviderId } | null> {
  const [row] = await sql<{ last4: string; provider: ProviderId }[]>`select last4, provider from ai_key where account_id = ${accountId}`;
  return row ?? null;
}

/** Null without one, and for one that cannot be opened. */
export async function takeKey(sql: Query, accountId: string): Promise<string | null> {
  const [row] = await sql<StoredToken[]>`select ciphertext, key_id as "keyId" from ai_key where account_id = ${accountId}`;
  if (!row) return null;
  try {
    return unseal(row, keyContext(accountId), getConfig().tokenKeys);
  } catch (error) {
    log('error', 'own key unreadable', { reason: (error as Error).message });
    return null;
  }
}

/** The key that pays for a question, by the payer that `reserve` has chosen: an account, or null for the operator. Null: then nobody pays, never somebody else. */
export async function keyFor(sql: Query, payerId: string | null): Promise<{ key: string; provider: ProviderId } | null> {
  const { ai } = getConfig();
  const key = payerId === null ? ai.key : await takeKey(sql, payerId);
  // By the key itself, so that it never goes to another host than its own.
  const provider = payerId === null ? ai.provider : key && providerOf(key);
  return key && provider ? { key, provider } : null;
}

/** Its shares end with it. `characterId`: who does it. */
export async function dropKey(sql: Sql, accountId: string, characterId: number | null = null): Promise<void> {
  await sql.begin(async (tx) => {
    await lockPayments(tx);
    // Like a deletion of the account, which goes on to the key.
    await tx`select from account where id = ${accountId} for key share`;
    await tx`delete from ai_key where account_id = ${accountId}`;
    await endShares(tx, tx`giver_id = ${accountId}`, 'key', characterId);
  });
}
