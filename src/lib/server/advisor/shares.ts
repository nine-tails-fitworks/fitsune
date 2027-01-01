// Who pays for the questions of an account: its own key, the operator for the owner, or somebody who shares a key with a
// character, a corporation or an alliance. A payer is the id of an account, null for the operator.
import { z } from 'zod';
import type { ProviderId } from '../../advisor/explain.ts';
import { getConfig } from '../config.ts';
import type { Piece, Query, Sql } from '../db.ts';
import { ofPlayers } from '../rooms/access.ts';
import { refreshFacts } from '../rooms/affiliation.ts';
import { log } from '../log.ts';
import { CHANGE_MS, CHECK_MS, OWNER_MS } from '../rooms/deadlines.ts';
import { QUESTION_NANO, thisMonth } from './budget.ts';
import { noteEnded } from './notices.ts';
import { SERVERS } from './providers.ts';

export const MAX_SHARES = 100;
const perMonthSchema = z.int().min(1).max(1000);
export const shareSchema = z.object({
  kind: z.enum(['character', 'corporation', 'alliance']),
  eveId: z.int().positive(),
  name: z.string().trim().min(1).max(200),
  perMonth: perMonthSchema.default(10),
});
/** `own`, `operator` or the id of a share. */
export const payerSchema = z.union([z.enum(['own', 'operator']), z.uuid()]);

export type Payer = {
  /** What a player names to choose it, see payerSchema. */
  id: string;
  /** Not for the browser: the account of somebody else. */
  payerId: string | null;
  /** Who gets the question. */
  provider: ProviderId;
  shareId: string | null;
  /** Null: as many questions as the money lasts. */
  perMonth: number | null;
  /** Of this account, the one that the share reaches. Null without a share. The giver sees this one and no other. */
  characterId: number | null;
  /** EVE has said so lately, or nobody has to ask EVE. */
  confirmed: boolean;
};

/** Whoever starts a question or changes who pays for one waits here, before any other lock. So nothing of that changes in between. */
export const lockPayments = (tx: Query) => tx`select pg_advisory_xact_lock(hashtext('fitsune'), hashtext('payments'))`;

/**
 * The account that holds the character of the operator now. Null: nobody is the owner, and the operator pays for nobody.
 * Also after a sale: only the player whom Fitsune has first seen with it counts, or whom `acceptOwner` has named since.
 */
export async function ownerAccount(sql: Query): Promise<string | null> {
  if (getConfig().ai.owner === null) return null;
  const [row] = await sql<{ id: string | null }[]>`select ${ownerOf(sql)} as id`;
  return row!.id;
}

/** The same inside another query. */
export const ownerOf = (sql: Query): Piece => {
  const { owner } = getConfig().ai;
  return sql`(select account_id from character where id = ${owner}::bigint
    and owner_hash = coalesce((select owner_hash from ai_owner where character_id = ${owner}::bigint), owner_hash))`;
};

/** At the start: a wrong id in the settings lets nobody ask, and otherwise nothing says so. */
export async function checkOwner(sql: Sql): Promise<void> {
  const { owner } = getConfig().ai;
  if (owner !== null && (await sql`select from character where id = ${owner}`).length === 0) {
    log('warn', 'no account holds the character of OWNER_CHARACTER_ID, nobody is the owner until somebody logs in with it');
  }
}

/** Remembers whose the character of the operator is. For one that comes or is about to go, so that whoever has it later is somebody else. */
export async function pinOwner(tx: Query, characterId: number): Promise<void> {
  if (characterId !== getConfig().ai.owner) return;
  await tx`insert into ai_owner (character_id, owner_hash) select id, owner_hash from character where id = ${characterId} on conflict do nothing`;
}

/** For the operator at the server, never for a page: whoever has the character of the settings now is the owner. Gives its name, null when it is not in Fitsune. */
export async function acceptOwner(sql: Sql): Promise<string | null> {
  const [row] = await sql<{ name: string }[]>`
    with accepted as (
      insert into ai_owner (character_id, owner_hash) select id, owner_hash from character where id = ${getConfig().ai.owner}
      on conflict (character_id) do update set owner_hash = excluded.owner_hash returning character_id)
    select name from character join accepted on character_id = id`;
  return row?.name ?? null;
}

/**
 * For a character that has just come into an account. What was shared with it before Fitsune knew it is for this player from
 * now on. What was meant for another owner ends. Needs a transaction that has locked the character.
 */
export async function characterCame(tx: Query, characterId: number): Promise<void> {
  const owner = tx`(select owner_hash from character where id = ${characterId})`;
  // Not told at once: that would say when the buyer has come to Fitsune.
  await endShares(tx, tx`kind = 'character' and eve_id = ${characterId} and owner_hash <> ${owner}`, 'sold', null, null);
  await tx`update ai_share set owner_hash = ${owner} where kind = 'character' and eve_id = ${characterId} and owner_hash is null and ended_at is null`;
  await pinOwner(tx, characterId);
  if (characterId === getConfig().ai.owner && (await ownerAccount(tx)) === null) {
    await endShares(tx, tx`giver_id is null`, 'sold', null, 'gone');
    log('warn', 'the character of OWNER_CHARACTER_ID has another owner, nobody asks with the key of the operator until npm run owner:confirm');
  }
}

/** Null also when the operator pays for nobody. */
export const payingOwner = async (sql: Query) => (getConfig().ai.key === null || getConfig().ai.monthlyNano === 0 ? null : ownerAccount(sql));

/** Whether a key of this provider may pay for others. */
export const canShare = (provider: ProviderId, operator: boolean): boolean => SERVERS[provider].shares === 'everybody' || (operator && SERVERS[provider].shares === 'operator');
const SHARED = (Object.keys(SERVERS) as ProviderId[]).filter((provider) => canShare(provider, false));

/** No account has this id. For the operator, where null cannot be compared. */
export const OPERATOR = '00000000-0000-0000-0000-000000000000';

/** The shares of others that have not ended, whose giver has a key that may be shared, and which this account has not refused. */
const payable = (sql: Query, accountId: string, owner: string | null) => sql`
  ended_at is null and giver_id is distinct from ${accountId}
    and coalesce(giver_id, ${OPERATOR}) <> all (select coalesce(ai_refusal.giver_id, ${OPERATOR}) from ai_refusal where ai_refusal.account_id = ${accountId})
    and case when giver_id is null then ${owner !== null && owner !== accountId && canShare(getConfig().ai.provider, true)}::boolean
      else exists (select from ai_key where ai_key.account_id = giver_id and provider = any(${SHARED})) end`;

/** Joins `share` and `character`: whom of this account the share is for, by what EVE has said last. */
export const reaches = (sql: Query, account: Piece) => sql`character.account_id = ${account}
  and share.eve_id = case share.kind when 'character' then character.id when 'corporation' then corporation_id else alliance_id end
  and (share.kind <> 'character' or share.owner_hash = character.owner_hash)`;

/** The share of each giver that counts for this account, see payersOf. `owner`: see payingOwner. */
export const sharesFor = (sql: Query, accountId: string, owner: string | null, asking: number | null = null) => sql`
  select distinct on (giver_id) share.id, giver_id as "payerId", share.id as "shareId", per_month as "perMonth", character.id as "characterId",
    share.kind = 'character' or answered_at(affiliation_checked_at) > now() - ${CHANGE_MS} * interval '1 millisecond'
      and exists (select from standing where character_id = character.id and standing.kind = share.kind and standing.eve_id = share.eve_id) as confirmed,
    share.kind, share.name, coalesce(giver_name, '') as giver
  from ai_share share join character on ${reaches(sql, sql`${accountId}`)}
    left join eve_group on eve_group.kind = share.kind and eve_group.eve_id = share.eve_id
  where ${payable(sql, accountId, owner)} and ${ofPlayers(sql, 'share')}
  order by giver_id, confirmed desc, array_position(array['character', 'corporation', 'alliance'], share.kind), per_month, share.id,
    character.id is not distinct from ${asking}::bigint desc, character.id`;

/**
 * Everybody who could pay for this account, its own money first. Of the shares of one giver only one counts: the one that
 * is meant most closely, for the character before the corporation before the alliance, then the one with fewer questions.
 * When it reaches several characters, `asking` counts if it is one of them.
 */
export async function payersOf(sql: Query, accountId: string, asking: number | null = null): Promise<Payer[]> {
  const owner = await payingOwner(sql);
  const operators = getConfig().ai.provider;
  const [own] = await sql<{ provider: ProviderId }[]>`select provider from ai_key where account_id = ${accountId}`;
  const shares = await sql<Payer[]>`
    select id, "payerId", coalesce((select provider from ai_key where account_id = "payerId"), ${operators}) as provider, "shareId", "perMonth", "characterId", confirmed
    from (${sharesFor(sql, accountId, owner, asking)}) share order by "payerId"`;
  const unlimited = { shareId: null, perMonth: null, characterId: null, confirmed: true };
  return [
    ...(own ? [{ id: 'own', payerId: accountId, provider: own.provider, ...unlimited }] : []),
    ...(owner === accountId ? [{ id: 'operator', payerId: null, provider: operators, ...unlimited }] : []),
    ...shares,
  ];
}

/** The payer the player wishes. Without a wish the own money, or the only share: nobody else pays without being chosen. */
export function choose(payers: Payer[], wish: string | null): Payer | 'GONE' | 'NONE' | 'CHOOSE' {
  if (wish !== null) return payers.find(({ id }) => id === wish) ?? 'GONE';
  const [first, second] = payers;
  if (!first) return 'NONE';
  return first.shareId !== null && second ? 'CHOOSE' : first;
}

/** Before the account asks. What is stored after `waitMs` counts, the rest goes on. */
export async function refreshPayers(sql: Sql, accountId: string, wish: string | null = null, waitMs = 3000): Promise<void> {
  const payer = choose(await payersOf(sql, accountId), wish);
  if (typeof payer === 'string' || payer.shareId !== null) await refreshReach(sql, accountId, waitMs);
}

/** Asks EVE where the characters of the account belong when what it said is too old or their corporation is not stored, and somebody shares with a corporation or alliance. */
export async function refreshReach(sql: Sql, accountId: string, waitMs: number): Promise<void> {
  const characters = await sql<{ id: number }[]>`
    select id from character where account_id = ${accountId}
      and (affiliation_checked_at is null or answered_at(affiliation_checked_at) <= now() - ${CHECK_MS} * interval '1 millisecond'
        or owner_confirmed_at is null or answered_at(owner_confirmed_at) <= now() - ${OWNER_MS} * interval '1 millisecond' or owner_confirmed_at <= corporation_since
        or corporation_id is not null and not exists (select from eve_group where eve_group.kind = 'corporation' and eve_group.eve_id = corporation_id))
      and exists (select from ai_share where kind <> 'character' and ${payable(sql, accountId, await payingOwner(sql))})`;
  if (characters.length > 0) await refreshFacts(sql, accountId, characters.map(({ id }) => id), waitMs);
}

/** Who gives: the account and character of the session, with the own key or, only for the owner, that of the operator. */
export type Giver = { accountId: string; characterId: number; operator: boolean };

/** Runs `work` with the payer this giver may speak for. GONE for the key of the operator without being the owner. `characterId` may come or go only before or after. */
async function giving<T>(sql: Sql, { accountId, operator }: Giver, work: (tx: Query, giverId: string | null) => Promise<T>, characterId: number | null = null): Promise<T | 'GONE'> {
  return (await sql.begin(async (tx) => {
    await lockPayments(tx);
    // Before the account, like a login.
    if (characterId !== null) await tx`select pg_advisory_xact_lock(${characterId}::bigint)`;
    await tx`select from account where id = ${accountId} for key share`;
    if (operator && (await ownerAccount(tx)) !== accountId) return 'GONE';
    return work(tx, operator ? null : accountId);
  })) as T | 'GONE';
}

/**
 * Shares the key. `name` is shown to both sides, so it has to come from EVE. A share for a character is
 * for its player of now, or the first one Fitsune sees with it. NO_LIMIT: there is no key, or no amount for shares that is
 * enough for a question. PROVIDER: a key of this provider only pays for its own player. EXISTS: change that one. FULL: MAX_SHARES. Throws for what `shareSchema` refuses.
 */
export async function grantShare(sql: Sql, giver: Giver, share: z.input<typeof shareSchema>): Promise<{ id: string } | 'GONE' | 'NO_LIMIT' | 'PROVIDER' | 'EXISTS' | 'FULL'> {
  const { kind, eveId, name, perMonth } = shareSchema.parse(share);
  return giving(sql, giver, async (tx, giverId) => {
    const [key] = giverId === null ? [getConfig().ai] : await tx<{ provider: ProviderId }[]>`select provider from ai_key where account_id = ${giverId}`;
    if (key && !canShare(key.provider, giverId === null)) return 'PROVIDER';
    if ((await limitOf(tx, giverId)) < QUESTION_NANO) return 'NO_LIMIT';
    const known = await tx<{ same: boolean }[]>`
      select kind = ${kind} and eve_id = ${eveId} as same from ai_share where giver_id is not distinct from ${giverId} and ended_at is null`;
    if (known.some(({ same }) => same)) return 'EXISTS';
    if (known.length >= MAX_SHARES) return 'FULL';
    const [row] = await tx<{ id: string }[]>`
      insert into ai_share (giver_id, kind, eve_id, name, per_month, owner_hash, giver_name)
      values (${giverId}, ${kind}, ${eveId}, ${name}, ${perMonth}, (select owner_hash from character where id = ${eveId} and ${kind} = 'character'),
        (select character.name from character where id = ${giver.characterId})) returning id`;
    await tx`insert into ai_share_log (share_id, kind, per_month, actor_id) values (${row!.id}, 'granted', ${perMonth}, ${giver.characterId})`;
    return { id: row!.id };
  }, kind === 'character' ? eveId : null);
}

/** From the next question on. GONE: no such share of this giver, or it has ended. */
export async function changeShare(sql: Sql, giver: Giver, id: string, perMonth: number): Promise<'CHANGED' | 'GONE'> {
  perMonthSchema.parse(perMonth);
  return giving(sql, giver, async (tx, giverId) => {
    const { count } = await tx`
      update ai_share set per_month = ${perMonth}, changed_at = now() where id = ${id} and giver_id is not distinct from ${giverId} and ended_at is null`;
    if (count === 0) return 'GONE';
    await tx`insert into ai_share_log (share_id, kind, per_month, actor_id) values (${id}, 'changed', ${perMonth}, ${giver.characterId})`;
    return 'CHANGED';
  });
}

/** A question that is running is finished, the next one is refused. GONE: no such share of this giver, or it has ended. */
export async function revokeShare(sql: Sql, giver: Giver, id: string): Promise<'REVOKED' | 'GONE'> {
  return giving(sql, giver, async (tx, giverId) =>
    (await endShares(tx, tx`id = ${id} and giver_id is not distinct from ${giverId}`, 'revoked', giver.characterId)) > 0 ? 'REVOKED' : 'GONE');
}

/**
 * The only place that ends shares. Needs a transaction. Gives how many. `why` is for the giver, `told` for those who had
 * them: which of the two is gone, or that the operator has sold its character, is the business of the giver. Null: the next visit tells it.
 */
export async function endShares(
  tx: Query, which: Piece, why: 'revoked' | 'key' | 'account' | 'sold', actorId: number | null = null,
  told: 'revoked' | 'gone' | 'sold' | null = why === 'key' || why === 'account' ? 'gone' : why,
): Promise<number> {
  const ended = await tx<{ id: string }[]>`
    with ended as (update ai_share set ended_at = now(), owner_hash = null, giver_name = null where ended_at is null and ${which} returning id)
    insert into ai_share_log (share_id, kind, why, actor_id) select id, 'ended', ${why}, ${actorId}::bigint from ended returning share_id as id`;
  if (told && ended.length > 0) await noteEnded(tx, ended.map(({ id }) => id), told);
  return ended.length;
}

/**
 * From the next question on this account takes nothing more from the giver of this share, neither by another share nor by a
 * later one. The giver does not learn it. GONE: no such share reaches the account.
 */
export async function refuseGiver(sql: Sql, accountId: string, shareId: string): Promise<'REFUSED' | 'GONE'> {
  return sql.begin(async (tx) => {
    await lockPayments(tx);
    // Like a visit that tells of shares, so that none tells of this one meanwhile.
    await tx`select from account where id = ${accountId} for no key update`;
    const share = (await tx<{ id: string; payerId: string | null; giver: string }[]>`${sharesFor(tx, accountId, await payingOwner(tx))}`).find(({ id }) => id === shareId);
    if (!share) return 'GONE';
    await tx`insert into ai_refusal (account_id, giver_id, giver_name) values (${accountId}, ${share.payerId}, ${share.giver}) on conflict do nothing`;
    await tx`delete from ai_reached where account_id = ${accountId} and giver_id is not distinct from ${share.payerId}`;
    return 'REFUSED';
  });
}

/** What the giver shares counts again, and the next visit tells of it. GONE: not refused by this account. */
export async function allowGiver(sql: Query, accountId: string, id: string): Promise<'ALLOWED' | 'GONE'> {
  const { count } = await sql`delete from ai_refusal where id = ${id} and account_id = ${accountId}`;
  return count > 0 ? 'ALLOWED' : 'GONE';
}

export type Refused = { id: string; giver: string; operator: boolean };
export const refusedBy = async (sql: Query, accountId: string): Promise<Refused[]> => [
  ...(await sql<Refused[]>`select id, giver_name as giver, giver_id is null as operator from ai_refusal where account_id = ${accountId} order by at, id`),
];

/** The most that all shares of the own key cost together in a month, up to 1000 USD. Questions of the giver do not count. LOW: it is not enough for one question, see ADVISOR_TEXTS.lowLimit. PROVIDER: this key cannot be shared. */
export async function setShareLimit(sql: Sql, accountId: string, nano: number): Promise<'SET' | 'NO_KEY' | 'LOW' | 'PROVIDER'> {
  z.int().min(1).max(1_000_000_000_000).parse(nano);
  if (nano < QUESTION_NANO) return 'LOW';
  return sql.begin(async (tx) => {
    await lockPayments(tx);
    const [old] = await tx<{ nano: number | null; provider: ProviderId }[]>`select share_nano as nano, provider from ai_key where account_id = ${accountId} for update`;
    if (!old) return 'NO_KEY';
    if (!canShare(old.provider, false)) return 'PROVIDER';
    await tx`update ai_key set share_nano = ${nano} where account_id = ${accountId}`;
    // They have to be said again for the new amount. When it is still not enough for a question they stay true, and nothing more is booked that could say them.
    if (nano > (old.nano ?? 0)) {
      await tx`delete from ai_notice where account_id = ${accountId} and kind in ('used80', 'used100') and not operator and month = ${thisMonth(tx)}
        and not exists (select from ai_month where payer_id = ${accountId} and ai_month.month = ai_notice.month and spent + ${QUESTION_NANO} > ${nano})`;
    }
    return 'SET';
  });
}

/** What this payer pays at most in a month for others, 0 without a key or an amount. */
export async function limitOf(sql: Query, payerId: string | null): Promise<number> {
  const { key, monthlyNano } = getConfig().ai;
  if (payerId === null) return key === null ? 0 : monthlyNano;
  const [row] = await sql<{ nano: number | null }[]>`select share_nano as nano from ai_key where account_id = ${payerId}`;
  return row?.nano ?? 0;
}
