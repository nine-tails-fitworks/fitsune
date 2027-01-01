import { z } from 'zod';
import { forChanges, type Query, type Sql } from '../db.ts';
import { esi, EsiError } from '../esi.ts';
import { log } from '../log.ts';
import { allows, GROUPS, type Grant } from '../scopes.ts';
import { accessToken, lockGrant, refreshFailed, requireGrant, TokenError } from '../tokens.ts';
import { CHECK_MS, PROOF_MS } from './deadlines.ts';

const SCOPE = GROUPS.corporation.scopes[0];
/** Expires has whole seconds. */
const ROUNDING_MS = 1000;

const roles = z.array(z.string()).optional();
const rolesSchema = z
  .object({ roles, roles_at_base: roles, roles_at_hq: roles, roles_at_other: roles })
  // ESI may leave out each of them. All at once is no answer about roles.
  .refine((answer) => Object.values(answer).some(Boolean))
  // The only thing of the answer that goes any further.
  .transform((answer) => answer.roles?.includes('Director') ?? false);

/** When EVE was last asked about a role without giving an answer, by character. */
const unanswered = new Map<number, number>();
// As long as the longest pause that ESI asks for: meanwhile it is not asked again.
const UNANSWERED_MS = 900_000;
/** Whether EVE was asked about the role lately and has failed. Not when it was not asked, for example because of too many calls. */
export const roleUnanswered = (characterId: number) => (unanswered.get(characterId) ?? 0) > Date.now() - UNANSWERED_MS;

/** When the wait of PROOF_MS is over. Null without a yes. */
export const waitedUntil = (sql: Query) => sql`((data->>'since')::timestamptz + ${PROOF_MS} * interval '1 millisecond')`;

/** Whether what is stored about the role was stored by a clock that was ahead. It is asked again, and the answer counts anew. */
const ahead = (sql: Query) => sql`'-infinity' in (answered_at(character_data.fetched_at), answered_at(character_data.expires_at - ${CHECK_MS} * interval '1 millisecond'),
  answered_at((character_data.data->>'since')::timestamptz))`;

/** Whether EVE has to be asked about the role: after its Expires, and once more when the wait is over. */
export const roleDue = (sql: Query) => sql`
  (expires_at is null or expires_at <= now() or coalesce(fetched_at < ${waitedUntil(sql)} and ${waitedUntil(sql)} <= now(), false) or coalesce(${ahead(sql)}, false))`;

/**
 * Who leads which corporation, as a query with character_id, corporation_id and checked_at, the age of the proof: that
 * of the oldest answer it rests on. A view, so that the rights in rooms rest on the very same. It is the only thing a
 * right may rest on: what is stored about the role alone can be about another corporation. The head of a corporation is
 * named in its public data, so that needs no wait, only an answer from after joining it. Before somebody uses a right of
 * a director, see renewDirector.
 */
export const provenDirectors = (sql: Query) => sql`select character_id, corporation_id, checked_at from proven_director`;

/**
 * Has EVE say whether this character is a director, unless that is known until its Expires. Stores since when EVE has
 * said so without a break, or null for no. That is not a proof yet, see provenDirectors. Without the permission there is
 * no fact, and an outage leaves it as it is. False when EVE did not have to be asked.
 */
export async function checkDirector(sql: Sql, accountId: string, characterId: number): Promise<boolean> {
  const [row] = await sql<(Grant & { due: boolean })[]>`
    select coalesce(scopes, '{}') as scopes, groups_off as off, ${roleDue(sql)} as due
    from character
      left join character_token on character_token.character_id = character.id
      left join character_data on character_data.character_id = character.id and kind = 'director'
    where character.id = ${characterId} and account_id = ${accountId} and corporation_id is not null`;
  if (!row) return false;
  const forget = () => forChanges(sql)`delete from character_data using character
    where character.id = character_id and character_id = ${characterId} and account_id = ${accountId} and kind = 'director'`;
  if (!allows(row, SCOPE)) {
    await forget();
    return false;
  }
  if (!row.due) return false;
  try {
    const token = await accessToken(sql, accountId, characterId, SCOPE);
    const answer = await esi(
      { path: `/characters/${characterId}/roles`, schema: rolesSchema, group: 'char-detail' },
      { token, characterId, accountId, role: true, granted: () => requireGrant(sql, accountId, characterId, SCOPE) },
    );
    if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
    const { data } = answer;
    unanswered.delete(characterId);
    // Later than that would be no Expires of ESI, and would make an old answer look new.
    const expiresAt = new Date(Math.min(answer.expiresAt.getTime(), Date.now() + CHECK_MS));
    // ESI keeps an answer for an hour, so it can be about the corporation before. This is when it was made.
    const madeAt = new Date(expiresAt.getTime() - CHECK_MS + ROUNDING_MS);
    await forChanges(sql).begin(async (tx) => {
      if (!(await lockGrant(tx, accountId, characterId, SCOPE))) return;
      await tx`
        insert into character_data (character_id, kind, data, expires_at)
        select id, 'director', jsonb_build_object('since', case when ${data} and corporation_since <= ${madeAt} then now() end), ${expiresAt}
        from character where id = ${characterId} and corporation_id is not null
        on conflict (character_id, kind) do update set fetched_at = now(), expires_at = excluded.expires_at,
          data = case when excluded.data->>'since' is null or character_data.data->>'since' is null or ${ahead(tx)} then excluded.data else character_data.data end
          where character_data.expires_at <= excluded.expires_at or ${ahead(tx)}`;
    });
  } catch (error) {
    if (!(error instanceof TokenError || error instanceof EsiError)) throw error;
    log('warn', 'director not checked', { reason: error.code });
    if (error instanceof TokenError ? refreshFailed(characterId) : ['UNAVAILABLE', 'REJECTED', 'UNEXPECTED_ANSWER'].includes(error.code)) {
      unanswered.delete(characterId);
      unanswered.set(characterId, Date.now());
      if (unanswered.size > 10_000) unanswered.delete(unanswered.keys().next().value!);
    }
    if (error instanceof TokenError ? error.code !== 'UNAVAILABLE' : error.code === 'FORBIDDEN') await forget();
  }
  return true;
}
