// Who may log in: everybody, or only whom the operator has listed, and never who is blocked. It counts for whole accounts.
// Every request with a session asks `refusal`, so nothing that changes later has to look for what it ends.
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { ownerOf } from './advisor/shares.ts';
import type { Piece, Query, Sql } from './db.ts';
import { log } from './log.ts';
import { applyAffiliation, checkAffiliations, whereIs } from './rooms/affiliation.ts';
import { OWNER_MS, READ_MS } from './rooms/deadlines.ts';
import { confirmOwner } from './tokens.ts';

/** In each list. */
export const MAX_ENTRIES = 500;
/** Whoever changes a list waits this long at most for what EVE says about the characters here. */
const ASK_MS = 10_000;
/** A login waits this long for what EVE says about its character, and once more for all others of the account together. */
const LOGIN_MS = 5000;

export const entrySchema = z.object({
  list: z.enum(['allowed', 'blocked']),
  kind: z.enum(['character', 'corporation', 'alliance']),
  eveId: z.int().positive(),
  name: z.string().trim().min(1).max(200),
  note: z.string().trim().max(200).default(''),
});
export type Entry = z.infer<typeof entrySchema> & { id: string; createdAt: Date };
/** unknown: a list names corporations or alliances, and EVE has not said lately where a character belongs. */
type Refused = 'blocked' | 'unlisted' | 'unknown';

const isOnlyListed = (sql: Query) => sql`coalesce((select only_listed from access_setting), false)`;

/** The characters of an account that a list names, by themselves or by where they are. `own` is the character, `entry` what names it. */
const matching = (sql: Query, list: Entry['list'], account: Piece) => {
  // One look into the index for each, which stays fast with full lists and many accounts.
  const named = (kind: Entry['kind'], id: Piece) => sql`select kind from access_entry where list = ${list} and kind = ${kind} and eve_id = ${id}`;
  return sql`
    from character own cross join lateral (
      ${named('character', sql`own.id`)} union all ${named('corporation', sql`own.corporation_id`)} union all ${named('alliance', sql`own.alliance_id`)}
    ) entry where own.account_id = ${account}`;
};

/**
 * Why this account may not be used, null when it may. One blocked character is enough for no, one listed for yes, and no
 * comes first. The operator always may. `onlyListed` is the setting to judge by, `unsure` a character for which what is
 * stored does not count, because EVE has just not answered. A listed one that may have been sold lets nobody in: `proven`
 * are those whose owner EVE has just named, for a login. Null, for whoever is in: a token would tell of a sale.
 */
export function refusal(sql: Query, account: Piece, { onlyListed = isOnlyListed(sql), unsure = null, proven = null }: { onlyListed?: Piece; unsure?: number | null; proven?: number[] | null } = {}): Piece {
  const known = sql`(own.id is distinct from ${unsure}::bigint and coalesce(answered_at(own.affiliation_checked_at) > now() - ${READ_MS} * interval '1 millisecond', false))`;
  const holdsToken = sql`exists (select from character_token where character_id = own.id)`;
  const owned = proven ? sql`own.id = any(${proven}::bigint[])` : sql`(${holdsToken} or coalesce(answered_at(own.owner_confirmed_at) > now() - ${OWNER_MS} * interval '1 millisecond', false))`;
  const unknown = (list: Entry['list']) => sql`(exists (select from access_entry where list = ${list} and kind <> 'character')
    and exists (select from character own where own.account_id = ${account} and not ${known}))`;
  return sql`case
    when ${account} = ${ownerOf(sql)} then null
    when exists (select ${matching(sql, 'blocked', account)}) then 'blocked'
    when ${unknown('blocked')} then 'unknown'
    when not ${onlyListed} then null
    when exists (select ${matching(sql, 'allowed', account)} and (entry.kind = 'character' or ${known}) and ${owned}) then null
    when ${unknown('allowed')} or exists (select ${matching(sql, 'allowed', account)} and not ${owned} and ${holdsToken}) then 'unknown'
    else 'unlisted' end`;
}

/** Whether everything but the start page is closed to those who are not logged in. */
export async function onlyListed(sql: Query): Promise<boolean> {
  const [row] = await sql<{ only: boolean }[]>`select ${isOnlyListed(sql)} as only`;
  return row!.only;
}

/** The setting and both lists, the newest entry first. */
export async function readAccess(sql: Query): Promise<{ onlyListed: boolean; entries: Entry[] }> {
  const entries = await sql<Entry[]>`
    select id, list, kind, eve_id as "eveId", name, note, created_at as "createdAt" from access_entry order by created_at desc, id`;
  return { onlyListed: await onlyListed(sql), entries: [...entries] };
}

type Counts = { accounts: number; characters: number; week: number; out: number };
/** How many accounts and characters there are, how many were here within 7 days, and how many could not be used if only listed ones may. */
export async function outside(sql: Query): Promise<Counts> {
  const [row] = await sql<Counts[]>`
    select count(*)::int as accounts, (select count(*)::int from character) as characters,
      count(*) filter (where last_visit_at > now() - interval '7 days')::int as week,
      count(*) filter (where ${refusal(sql, sql`account.id`, { onlyListed: sql`true` })} is not null)::int as out from account`;
  return row!;
}

/** Ends all sessions of accounts that may not be used, and gives how many accounts that were. */
export async function endRefused(sql: Query): Promise<number> {
  const [row] = await sql<{ ended: number }[]>`
    with ended as (delete from session where ${refusal(sql, sql`session.account_id`)} is not null returning account_id)
    select count(distinct account_id)::int as ended from ended`;
  return row!.ended;
}

/** So that nobody is judged by what EVE has never been asked. Whom it does not name in time counts as unknown. */
export async function askAboutAll(sql: Sql): Promise<void> {
  const ids = (await sql<{ id: number }[]>`select id from character order by id`).map(({ id }) => id);
  await checkAffiliations(sql, ids, { signal: AbortSignal.timeout(ASK_MS) });
}

type Problem = 'EXISTS' | 'FULL' | 'GONE';
/** Rolls a change back. */
class NoChange extends Error {}
/** Gives how many accounts are logged out by it. A login that runs meanwhile is finished before or judged after it. */
async function change(sql: Sql, what: Record<string, unknown>, work: (tx: Query) => Promise<Problem | null>): Promise<number | Problem> {
  let problem: Problem | null = null;
  const done = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('fitsune'), hashtext('access'))`;
    problem = await work(tx);
    if (problem) throw new NoChange();
    return endRefused(tx);
  }).catch((error: unknown) => {
    if (error instanceof NoChange) return problem!;
    throw error;
  }) as number | Problem;
  // Without names: the log is not for who is on a list.
  if (typeof done === 'number') log('info', 'access changed', { ...what, ended: done });
  return done;
}

/** All or none, but for those that are there already. EXISTS: that is all of them. The names have to come from EVE. */
export async function addEntries(sql: Sql, entries: z.input<typeof entrySchema>[]): Promise<{ added: number; ended: number } | 'EXISTS' | 'FULL'> {
  const wanted = entries.map((entry) => entrySchema.parse(entry));
  if (wanted.some(({ kind }) => kind !== 'character')) await askAboutAll(sql);
  let added = 0;
  const ended = await change(sql, { what: 'added', list: wanted[0]?.list, count: wanted.length }, async (tx) => {
    for (const { list, kind, eveId, name, note } of wanted) {
      added += (await tx`insert into access_entry (list, kind, eve_id, name, note) values (${list}, ${kind}, ${eveId}, ${name}, ${note}) on conflict do nothing`).count;
    }
    if (added === 0) return 'EXISTS';
    const full = await tx`select from access_entry group by list having count(*) > ${MAX_ENTRIES}`;
    return full.length > 0 ? 'FULL' : null;
  });
  return typeof ended === 'number' ? { added, ended } : (ended as 'EXISTS' | 'FULL');
}

export const removeEntry = (sql: Sql, id: string): Promise<number | Problem> =>
  change(sql, { what: 'removed' }, async (tx) => ((await tx`delete from access_entry where id = ${id}`).count === 0 ? 'GONE' : null));

export async function setOnlyListed(sql: Sql, onlyListed: boolean): Promise<number | Problem> {
  if (onlyListed) await askAboutAll(sql);
  return change(sql, { what: 'set', onlyListed }, async (tx) => {
    await tx`insert into access_setting (only_listed) values (${onlyListed}) on conflict (one) do update set only_listed = excluded.only_listed`;
    return null;
  });
}

/** Null: no answer in time. The work goes on without anybody waiting for it. */
const inTime = <T>(work: Promise<T>): Promise<T | null> => Promise.race([work, sleep(LOGIN_MS, null, { ref: false })]);
/** `belongs`: null when EVE has not answered, undefined when no list asks for it. `proven`: see `refusal`. */
type Asked = { belongs: Awaited<ReturnType<typeof whereIs>> | undefined; proven: number[] | null };

/**
 * Before a login or a link: asks EVE where the character belongs now, and then the same about the others of the account when
 * that is not known for the last hour. For a login also whose the listed ones are, because one that was sold counts no more.
 * `accountId` is the account it comes into, null for its own. `at` is a time before this.
 */
export async function askBefore(sql: Sql, { characterId, owner }: { characterId: number; owner: string }, accountId: string | null, at: Date): Promise<Asked> {
  const proven = [characterId];
  const asked: Asked = { belongs: undefined, proven: accountId === null ? proven : null };
  const byGroup = (await sql`select from access_entry where kind <> 'character' limit 1`).length > 0;
  if (byGroup) {
    asked.belongs = await inTime(whereIs(characterId, String(characterId)));
    // The others would change nothing.
    if (!asked.belongs) return asked;
    // Also when the login is refused: its other sessions end by it.
    const { belongs } = asked;
    await sql.begin((tx) => applyAffiliation(tx, characterId, belongs, at));
  }
  const account = accountId ?? (await sql<{ id: string }[]>`select account_id as id from character where id = ${characterId} and owner_hash = ${owner}`)[0]?.id;
  if (account) await inTime(askAboutOthers(sql, characterId, account, { byGroup, proven: accountId === null ? proven : null }));
  return asked;
}

async function askAboutOthers(sql: Sql, characterId: number, account: string, { byGroup, proven }: { byGroup: boolean; proven: number[] | null }): Promise<void> {
  if (byGroup) {
    const others = await sql<{ id: number }[]>`select id from character where id <> ${characterId} and account_id = ${account}`;
    await checkAffiliations(sql, others.map(({ id }) => id), { visitor: String(characterId), signal: AbortSignal.timeout(LOGIN_MS) });
  }
  if (!proven) return;
  for (const list of ['blocked', 'allowed'] as const) {
    const named = await sql<{ id: number }[]>`select distinct own.id ${matching(sql, list, sql`${account}::uuid`)} and (${list} = 'blocked' or ${isOnlyListed(sql)}) order by own.id`;
    if (named.some(({ id }) => id === characterId)) return;
    // One that is still his decides, and nobody has to be asked about more. One with another owner leaves the account by this.
    for (const { id } of named) if (await confirmOwner(sql, account, id)) return void proven.push(id);
  }
}

/** For a transaction that lets somebody in, as its first lock: until it is done no list changes. */
export const holdAccess = (tx: Query) => tx`select pg_advisory_xact_lock_shared(hashtext('fitsune'), hashtext('access'))`;

/** Rolls back everything that has let the character in. */
export class NotWelcome extends Error {
  override name = 'NotWelcome';
  why: Refused;
  constructor(why: Refused) {
    super(`Not welcome: ${why}`);
    this.why = why;
  }
}

/** The last step of such a transaction: throws unless the account may be used that the character is in now. */
export async function requireWelcome(tx: Query, characterId: number, { belongs, proven }: Asked, at: Date): Promise<void> {
  if (belongs) await applyAffiliation(tx, characterId, belongs, at);
  const account = tx`(select account_id from character where id = ${characterId})`;
  const [row] = await tx<{ why: Refused | null }[]>`select ${refusal(tx, account, { unsure: belongs === null ? characterId : null, proven })} as why`;
  if (row!.why) throw new NotWelcome(row!.why);
}
