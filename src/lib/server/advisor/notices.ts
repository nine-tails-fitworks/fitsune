// What a player is told about shares and the own key. For whoever gets a share, a notice is what differs from what was told
// before, and it is written when the account comes: a corporation has thousands of members. An end by the giver is written
// at once, because afterwards nobody knows any more what there was.
import { createHash } from 'node:crypto';
import { fail, type RequestEvent } from '@sveltejs/kit';
import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import { QUESTION_NANO } from '../../advisor/money.ts';
import { ADVISOR_TEXTS, type ShareKind } from '../../advisor/texts.ts';
import { requireSession } from '../auth/sessions.ts';
import { getConfig } from '../config.ts';
import { forChanges, getDb, type Piece, type Query, type Sql } from '../db.ts';
import { take, type Rule } from '../limits.ts';
import { errorCode, log } from '../log.ts';
import { thisMonth } from './budget.ts';
import { limitOf, OPERATOR, ownerAccount, payingOwner, reaches, refreshReach, sharesFor } from './shares.ts';

const SHOWN = 50;

export type Notice = {
  id: string;
  at: Date;
  read: boolean;
  kind: 'granted' | 'changed' | 'ended' | 'used80' | 'used100' | 'refused' | 'empty';
  why: 'revoked' | 'gone' | 'sold' | 'left' | null;
  /** About the key of the operator. */
  operator: boolean;
  /** Only for whom the share is. The character that has given it, see payersOf. */
  share: { giver: string; operator: boolean; kind: ShareKind; name: string } | null;
  perMonth: number | null;
  month: Date | null;
};

type Now = { id: string; payerId: string | null; giver: string; kind: ShareKind; name: string; perMonth: number };
type Known = { giverId: string | null; shareId: string; giver: string; perMonth: number };

/** Where what reaches the account is not what it was told, one row for each giver. What EVE has not confirmed changes nothing. */
const news = (sql: Query, accountId: string, owner: string | null) => sql`
  select to_jsonb(now) as now, case when known.share_id is not null then jsonb_build_object('giverId', known.giver_id, 'shareId', known.share_id, 'giver', known.giver_name, 'perMonth', known.per_month) end as known
  from (${sharesFor(sql, accountId, owner)}) now
    full join (select * from ai_reached where account_id = ${accountId}) known on coalesce(known.giver_id, ${OPERATOR}) = coalesce(now."payerId", ${OPERATOR})
  where case when now.id is null
      -- While the operator pays for nobody, or for this account anyway, its shares only rest.
      then known.giver_id is not null or ${owner !== null && owner !== accountId}::boolean or not exists (select from ai_share where id = known.share_id and ended_at is null)
    else now.confirmed and (known.share_id, known.per_month) is distinct from (now.id, now."perMonth") end`;

/** A notice is never more important than what it is about: when it fails, the rest of the transaction goes on. */
async function aside(tx: Query, write: (tx: Query) => Promise<unknown>): Promise<void> {
  await (tx as TransactionSql<{ bigint: number }>).savepoint(write).catch((error: unknown) => log('warn', 'notice not written', { reason: errorCode(error) }));
}

/** Tells the accounts of what `change` does to their rows of ai_reached. */
const tell = (tx: Query, change: Piece, kind: 'granted' | 'changed' | 'ended', why: Piece = tx`null`) => tx`
  with told as (${change} returning *)
  insert into ai_notice (account_id, kind, why, operator, giver_name, share_kind, name, per_month)
  select account_id, ${kind}, ${why}, giver_id is null, giver_name, kind, name, case when ${kind !== 'ended'}::boolean then per_month end from told`;

/** Why a share that was told of does not reach the account any more. That the operator has sold its character is the business of the operator. */
const whyGone = (tx: Query) => tx`coalesce(
  (select case when line.why = 'revoked' then line.why
      when line.why = 'sold' and exists (select from ai_share where id = told.share_id and kind = 'character'
        and not exists (select from character where character.id = eve_id and account_id = told.account_id)) then 'left' else 'gone' end from ai_share_log line where line.share_id = told.share_id and line.kind = 'ended' limit 1),
  case when exists (select from ai_share where id = told.share_id) then 'left' else 'gone' end)`;

async function noteNews(sql: Sql, accountId: string): Promise<void> {
  await sql.begin(async (tx) => {
    // One visit after the other. Whoever ends a share does not wait for it.
    await tx`select from account where id = ${accountId} for no key update`;
    for (const { now, known } of await tx<{ now: Now | null; known: Known | null }[]>`${news(tx, accountId, await payingOwner(tx))}`) {
      const row = tx`ai_reached.account_id = ${accountId} and ai_reached.giver_id is not distinct from ${now ? now.payerId : known!.giverId}`;
      if (!now) {
        await tell(tx, tx`delete from ai_reached where ${row}`, 'ended', whyGone(tx));
      } else if (!known) {
        await tell(tx, tx`insert into ai_reached (account_id, giver_id, share_id, giver_name, kind, name, per_month)
          values (${accountId}, ${now.payerId}, ${now.id}, ${now.giver}, ${now.kind}, ${now.name}, ${now.perMonth}) on conflict do nothing`, 'granted');
      } else {
        // Another character of the same giver is never named, neither now nor at the end: that would tell whose it is.
        const named = now.giver === known.giver;
        const change = tx`update ai_reached set share_id = ${now.id}, per_month = ${now.perMonth} ${named ? tx`, kind = ${now.kind}, name = ${now.name}` : tx``} where ${row}`;
        if (named && now.id === known.shareId) {
          await tell(tx, change, 'changed');
        } else {
          await change;
          if (now.perMonth !== known.perMonth) {
            await tx`insert into ai_notice (account_id, kind, operator, giver_name, share_kind, name, per_month)
              values (${accountId}, 'changed', ${now.payerId === null}, '', ${now.kind}, ${now.name}, ${now.perMonth})`;
          }
        }
      }
    }
  });
}

/** EVE is asked for this only so often, whatever it answers. */
const REACH: Rule = { name: 'reach of shares', max: 1, windowMs: 600_000 };

/** How many notices are unread, for every page, which goes on when they cannot be read. One quick query, or two with an owner, as long as nothing is new. */
export async function unreadOf(sql: Sql, accountId: string): Promise<number> {
  // Behind the page: what comes is said on the next one.
  if (take(REACH, accountId)) void refreshReach(sql, accountId, 0).catch((error: unknown) => log('warn', 'reach not refreshed', { reason: errorCode(error) }));
  const read = async (owner: string | null) => (await sql<{ unread: number; isNew: boolean }[]>`
    select (select count(*)::int from ai_notice where account_id = ${accountId} and read_at is null) as unread, exists (${news(sql, accountId, owner)}) as "isNew"`)[0]!;
  let unread = 0;
  try {
    const owner = await payingOwner(sql);
    const first = await read(owner);
    unread = first.unread;
    if (first.isNew) {
      await noteNews(forChanges(sql), accountId);
      unread = (await read(owner)).unread;
    }
  } catch (error) {
    // The next page tries again.
    log('warn', 'notices not read', { reason: errorCode(error) });
  }
  return unread;
}

/** For the pages that show them, the unread first. `unread` replaces the number that the header may have read before. */
export async function noticesOf(sql: Sql, accountId: string): Promise<{ unread: number; notices: Notice[] }> {
  const unread = await unreadOf(sql, accountId);
  const notices = await sql<Notice[]>`
    select id, at, read_at is not null as read, kind, why, operator, per_month as "perMonth", month,
      case when giver_name is not null then json_build_object('giver', giver_name, 'operator', operator, 'kind', share_kind, 'name', name) end as share
    from ai_notice where account_id = ${accountId} order by read_at is not null, at desc, id limit ${SHOWN}`.catch((error: unknown) => (log('warn', 'notices not read', { reason: errorCode(error) }), []));
  return { unread, notices: [...notices] };
}

const idsSchema = z.array(z.uuid()).min(1).max(SHOWN);

/** The action of the form in Notices.svelte. Only what was shown: more may have come since. */
export async function readNotices(event: RequestEvent) {
  const { accountId } = requireSession(event);
  const said = { at: 'notices', by: 'notices' };
  const ids = idsSchema.safeParse((await event.request.formData()).getAll('notice'));
  const found = ids.success ? await getDb()`update ai_notice set read_at = coalesce(read_at, now()) where id = any(${ids.data}) and account_id = ${accountId}` : { count: 0 };
  return found.count > 0 ? { message: ADVISOR_TEXTS.notices.done, ...said } : fail(404, { message: ADVISOR_TEXTS.notices.unknown, ...said });
}

/**
 * For those who know of these shares, which have just ended. Not where another one of the same giver goes on, and nobody is
 * waited for who is busy: the next visit says what has changed.
 */
export async function noteEnded(tx: Query, shareIds: string[], why: 'revoked' | 'gone' | 'sold'): Promise<void> {
  await aside(tx, async (tx) => {
    const free = await tx<{ id: string }[]>`select id from account where id in (select account_id from ai_reached where share_id = any(${shareIds})) for key share skip locked`;
    await tell(tx, tx`delete from ai_reached where share_id = any(${shareIds}) and account_id = any(${free.map(({ id }) => id)}) and not exists (
      select from ai_share share join character on ${reaches(tx, tx`ai_reached.account_id`)}
      where ended_at is null and share.giver_id is not distinct from ai_reached.giver_id)`, 'ended', tx`${why}`);
  });
}

/** For the giver, after money was booked. `month`: the one of the question. Whoever books has locked its account; a deletion of the asker has not and waits for nobody, so one that is busy then is told with the next booking. */
export async function noteSpent(tx: Query, payerId: string | null, month: string, spent: number): Promise<void> {
  await aside(tx, async (tx) => {
    const limit = await limitOf(tx, payerId);
    if (limit === 0) return;
    // The last question never costs exactly the rest. Used up is when no other one can start.
    const kind = spent + QUESTION_NANO > limit ? 'used100' : spent * 5 >= limit * 4 ? 'used80' : null;
    if (!kind) return;
    await tx`
      insert into ai_notice (account_id, kind, operator, month)
      select id, ${kind}, ${payerId === null}::boolean, ${month}::date from account where id = ${payerId ?? (await ownerAccount(tx))} for key share skip locked on conflict do nothing`;
  });
}

/** For the giver, once for each key, and that its account at the provider is empty once in a month. `keyAt`: when the one that was used was stored, see loop.ts. */
export async function noteRefused(sql: Sql, payerId: string | null, keyAt: string | null, kind: 'refused' | 'empty' = 'refused'): Promise<void> {
  const month = kind === 'empty' ? sql`|| to_char(${thisMonth(sql)}, ' YYYY-MM')` : sql``;
  if (payerId === null) {
    const mark = createHash('sha256').update(getConfig().ai.key ?? '').digest('hex');
    await sql`insert into ai_notice (account_id, kind, operator, key_mark) select id, ${kind}, true, ${mark}::text ${month} from account where id = ${await ownerAccount(sql)} on conflict do nothing`;
  } else {
    await sql`
      insert into ai_notice (account_id, kind, operator, key_mark)
      select account_id, ${kind}, false, extract(epoch from stored_at)::text ${month} from ai_key where account_id = ${payerId} and stored_at = ${keyAt}::timestamptz on conflict do nothing`;
  }
}
