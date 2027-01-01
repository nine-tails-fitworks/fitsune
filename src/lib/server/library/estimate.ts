// What the fits of the library are worth, by the average prices of EVE. An estimate: nobody sells for these.
import { z } from 'zod';
import { getConfig } from '../config.ts';
import type { Query, Sql } from '../db.ts';
import { esi, EsiError } from '../esi.ts';
import { log } from '../log.ts';
import { lock } from './store.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_BYTES = 10 * 1024 * 1024;
/** So long a price counts that EVE does not give any more. */
export const PRICE_DAYS = 7;

const price = z.number().min(0).optional();
const schema = z.array(z.object({ type_id: z.int().positive(), average_price: price, adjusted_price: price })).min(1);

/** Asks EVE for the prices once a day and values all fits with them. Gives the pause until the next time. */
export async function updatePrices(sql: Sql): Promise<number> {
  // Without a library nobody needs them.
  const { zkill, youtube } = getConfig();
  if (!zkill && !youtube) return HOUR;
  const [last] = await sql<{ ago: number | null }[]>`select extract(epoch from now() - max(updated_at))::float8 * 1000 as ago from type_price`;
  if (last!.ago !== null && last!.ago < DAY) return DAY - last!.ago;
  const answer = await esi({ path: '/markets/prices', schema, group: 'market-price', maxBytes: MAX_BYTES }, { visitor: 'worker', signedIn: true });
  if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
  const prices = answer.data.flatMap(({ type_id, average_price, adjusted_price }) => {
    const price = average_price || adjusted_price;
    return price ? [{ type_id, price }] : [];
  });
  const fits = await sql.begin(async (tx) => {
    await lock(tx);
    await tx`
      insert into type_price (type_id, price)
      select distinct on (type_id) type_id, price from jsonb_to_recordset(${tx.json(prices)}) as new (type_id bigint, price float8)
      on conflict (type_id) do update set price = excluded.price, updated_at = excluded.updated_at`;
    return priceFits(tx);
  });
  log('info', 'prices updated', { types: prices.length, fits });
  return DAY;
}

/** Values these fits anew, or all. Needs the lock of the library. Gives how many have a price now. */
export async function priceFits(tx: Query, fingerprints?: string[]): Promise<number> {
  const these = fingerprints ? tx`fingerprint = any(${fingerprints})` : tx`true`;
  await tx`delete from library_price where fit_id in (select id from library_fit where ${these})`;
  const { count } = await tx`
    insert into library_price (fit_id, price, priced_at)
    select id, worth.price, worth.priced_at
    from library_fit cross join lateral (
      select sum(quantity * type_price.price) as price, min(updated_at) as priced_at, count(*) = count(type_id) filter (where unbuyable is null) as complete
      from jsonb_to_recordset(parts) as part (type bigint, quantity bigint, worn boolean, unbuyable text) left join type_price on type_id = type
      where worn is not true
    ) as worth
    where complete and ${these}`;
  return count;
}
