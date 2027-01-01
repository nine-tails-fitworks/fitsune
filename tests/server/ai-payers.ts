// Who pays for the AI in the tests: an owner, and shares of the key of the operator.
import type { Sql } from '../../src/lib/server/db.ts';

/** The character of the operator, for OWNER_CHARACTER_ID. */
export const OWNER = 90000990;

/** The operator pays 10 questions a month for each of these characters. Makes the owner if there is none. */
export async function shareOperator(sql: Sql, ...characterIds: number[]): Promise<void> {
  await sql`
    with owner as (insert into account (id) select gen_random_uuid() where not exists (select from character where id = ${OWNER}) returning id)
    insert into character (id, account_id, name, owner_hash) select ${OWNER}::bigint, id, 'Owner', 'owner' from owner on conflict do nothing`;
  await sql`insert into ai_share (kind, eve_id, name, owner_hash)
    select 'character', id, 'P', owner_hash from unnest(${characterIds}::bigint[]) id left join character using (id) on conflict do nothing`;
}
