// Whoever may not log in any more can still have the data deleted. The proof that EVE has just named the character is in a
// cookie that only this server can write, because there is no session.
import type { Cookies } from '@sveltejs/kit';
import { z } from 'zod';
import { refusal } from '../access.ts';
import { getConfig } from '../config.ts';
import type { Query } from '../db.ts';
import { seal, unseal, type SealContext } from '../tokens.ts';
import { COOKIE_OPTIONS } from './sessions.ts';

const REMOVAL_COOKIE = '__Host-removal';
const MAX_AGE_S = 300;
const context: SealContext = (keyId) => `fitsune:removal:${keyId}`;
const proofSchema = z.object({ accountId: z.uuid(), characterId: z.int().positive(), until: z.number() });
export type Removal = { accountId: string; characterId: number };

export const dropRemoval = (cookies: Cookies) => cookies.delete(REMOVAL_COOKIE, COOKIE_OPTIONS);

export function offerRemoval(cookies: Cookies, removal: Removal): void {
  const { ciphertext, keyId } = seal(JSON.stringify({ ...removal, until: Date.now() + MAX_AGE_S * 1000 }), context, getConfig().tokenKeys);
  cookies.set(REMOVAL_COOKIE, `${keyId}.${ciphertext.toString('base64url')}`, { ...COOKIE_OPTIONS, maxAge: MAX_AGE_S });
}

/** Whether nobody can open the account of `character` any more: its main is gone, and no other one has the login right. */
export const isLost = (sql: Query) => sql`(exists (select from account where account.id = character.account_id and main_character_id is null)
  and not exists (select from character other where other.account_id = character.account_id and other.login_allowed))`;

/** The account that may be deleted and the name of the character. Null without a good proof, when the character is not in it any more, or when it may log in again. */
export async function readRemoval(sql: Query, cookies: Cookies): Promise<{ accountId: string; name: string; lost: boolean } | null> {
  const [keyId = '', sealed = ''] = (cookies.get(REMOVAL_COOKIE) ?? '').split('.');
  let proof: z.infer<typeof proofSchema>;
  try {
    proof = proofSchema.parse(JSON.parse(unseal({ keyId, ciphertext: Buffer.from(sealed, 'base64url') }, context, getConfig().tokenKeys)));
  } catch {
    return null;
  }
  if (proof.until < Date.now()) return null;
  const [row] = await sql<{ accountId: string; name: string; lost: boolean }[]>`
    select account_id as "accountId", name, ${isLost(sql)} as lost from character
    where id = ${proof.characterId} and account_id = ${proof.accountId} and (${refusal(sql, sql`character.account_id`)} is not null or ${isLost(sql)})`;
  return row ?? null;
}
