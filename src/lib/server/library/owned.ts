// What an account has of the fits in the library, and what the rest would cost.
import { coverage, type Coverage } from '../../library/fly.ts';
import type { Part } from '../../market/parts.ts';
import { ownersOf } from '../assets.ts';
import type { Sql } from '../db.ts';
import { allows, GROUPS } from '../scopes.ts';
import { PRICE_DAYS } from './estimate.ts';

/**
 * How many the account has of each type, over all characters whose permission is on. Never copies of blueprints, nor what
 * is in space or in asset safety. `fitted`: also ships that are unpacked, and what is in their slots.
 */
export async function ownedTypes(sql: Sql, accountId: string, { fitted }: { fitted: boolean }): Promise<Map<number, number>> {
  const known = (await ownersOf(sql, accountId)).filter((owner) => owner.at && allows(owner, GROUPS.assets.scopes[0]));
  const rows = await sql<{ type: number; quantity: number }[]>`
    select type_id as type, sum(quantity)::float8 as quantity
    from asset join character on character.id = character_id
    where account_id = ${accountId} and character_id = any(${known.map(({ id }) => id)})
      and not copy and place ~ '^(station|structure):' ${fitted ? sql`` : sql`and not fitted and not assembled`}
    group by type_id`;
  return new Map(rows.map(({ type, quantity }) => [type, quantity]));
}

/** `rest`: what is missing costs so much by the average prices of EVE, an estimate. `atLeast`: some of it has no price. */
export type Owned = Coverage & { rest: number; atLeast: boolean };

export async function ownedOf(sql: Sql, fits: Part[][], owned: Map<number, number>): Promise<Owned[]> {
  const covered = fits.map((parts) => coverage(parts, owned));
  const types = [...new Set(covered.flatMap(({ missing }) => missing.map(({ type }) => type)))];
  const prices = new Map(
    (await sql<{ type: number; price: number }[]>`
      select type_id as type, price from type_price where type_id = any(${types}) and updated_at > now() - make_interval(days => ${PRICE_DAYS})`
    ).map(({ type, price }) => [type, price]),
  );
  const priceOf = ({ type, unbuyable }: Coverage['missing'][number]) => (unbuyable ? undefined : prices.get(type));
  return covered.map((one) => ({
    ...one,
    rest: one.missing.reduce((sum, part) => sum + part.quantity * (priceOf(part) ?? 0), 0),
    atLeast: one.missing.some((part) => priceOf(part) === undefined),
  }));
}
