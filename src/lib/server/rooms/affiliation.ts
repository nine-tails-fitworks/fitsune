// Where a character belongs, as EVE says it. Rights rest on this, so an answer that is missing or makes no sense changes
// nothing: the facts only get older, and the deadlines end what rests on them.
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { oneLine } from '../../sim/engine.ts';
import { forChanges, isLockTimeout, type Query, type Sql } from '../db.ts';
import { esi, EsiError } from '../esi.ts';
import { reserve } from '../limits.ts';
import { errorCode, log } from '../log.ts';
import { places } from '../places.ts';
import { confirmOwner } from '../tokens.ts';
import { CHECK_MS, OWNER_MS, UNKNOWN_MS } from './deadlines.ts';
import { checkDirector, provenDirectors, roleDue, roleUnanswered, waitedUntil } from './director.ts';
import { endBanned, endMembership } from './membership.ts';

/** `visitor` is the account that wants to know, so that nobody uses up the calls of the others or of the worker. */
type Options = { signal?: AbortSignal; visitor?: string; /** Also who rests after calls without an answer. */ all?: boolean };
type Found = { corporationId: number; allianceId: number | null };
type GroupKind = 'corporation' | 'alliance';

const WORKER = 'worker';
// ESI takes 1000. With these, a run that finds one it does not like still gets to the others.
const MAX_IDS = 500;
// Of one run. Halving MAX_IDS down to one takes 10, so each run gets somewhere. After 20 in a minute ESI rests for everybody:
// these and those of ACCOUNTS_FAILURES stay below that together.
const MAX_FAILED = 11;
/** Halving 50 characters down to one takes 7. An account with dead ones uses up its own calls and not those of others. */
const ACCOUNT_FAILURES = { name: 'failed affiliations', max: 7, windowMs: 600_000 };
const ACCOUNTS_FAILURES = { name: 'failed affiliations of accounts', max: 8, windowMs: 60_000 };

const id = z.int().positive();
const affiliation = z.object({ character_id: id, corporation_id: id, alliance_id: id.nullish() });
// Row by row: one that makes no sense is no answer about this character, and nothing about the others.
export const affiliationsSchema = z.array(z.unknown()).transform((rows) =>
  rows.flatMap((row): [number, Found][] => {
    const { data } = affiliation.safeParse(row);
    return data ? [[data.character_id, { corporationId: data.corporation_id, allianceId: data.alliance_id ?? null }]] : [];
  }),
);
/** Empty when nobody could see it. */
const name = z.string().transform((text) => (/[^\s\u2800\p{M}\p{Default_Ignorable_Code_Point}]/u.test(oneLine(text)) ? oneLine(text).slice(0, 100) : ''));
type Group = { name: string; ticker: string; ceo: number | null; executor: number | null };
const GROUPS: Record<GroupKind, z.ZodType<Group>> = {
  corporation: z.object({ name, ticker: name, ceo_id: id }).transform(({ ceo_id, ...rest }) => ({ ...rest, ceo: ceo_id, executor: null })),
  alliance: z.object({ name, ticker: name, executor_corporation_id: id.nullish() }).transform(({ executor_corporation_id, ...rest }) => ({ ...rest, ceo: null, executor: executor_corporation_id ?? null })),
};

type Due = { id: number; known: boolean; apart: boolean; at: Date };

/**
 * Asks EVE for the corporation and alliance of those characters whose facts are older than CHECK_MS. `ended`: for how
 * many a known corporation or alliance is not the same any more. `failed`: about how many of them there is no answer
 * yet, so that the next run should come soon.
 *
 * One id that EVE does not like fails a whole call. Each run stores what it can and finds at least one such id, and from
 * then on that one is asked about apart from the others, after them, and more and more rarely, down to once an hour.
 */
export async function checkAffiliations(
  sql: Sql,
  characterIds: number[],
  { signal, visitor = WORKER, all = false }: Options = {},
): Promise<{ checked: number; ended: number; failed: number }> {
  // The time before asking: whatever happens from here on is not in the answers.
  const due = await sql<Due[]>`
    select character.id, corporation_id is not null as known, affiliation_failed_at is not null as apart, now() as at
    from character left join character_data on character_id = character.id and kind = 'director'
    where character.id = any(${characterIds}) and (affiliation_checked_at is null
      or answered_at(affiliation_checked_at) <= now() - case when corporation_id is null and affiliation_failures > 0 then 0 when corporation_id is null then ${UNKNOWN_MS}::int else ${CHECK_MS} end * interval '1 millisecond'
      -- Once more for the proof of a director, which needs an answer from after its wait.
      or ${waitedUntil(sql)} > affiliation_checked_at and ${waitedUntil(sql)} <= now())
      -- 2 minutes, 4, 8 and so on. A verdict of UNKNOWN_MS has no failures, one by a single refusal has one.
      and (${all} or affiliation_failures = 0 or answered_at(affiliation_failed_at) <= now() - least(60, 2 ^ least(affiliation_failures, 6)) * interval '1 minute')
    order by affiliation_failed_at, affiliation_checked_at nulls last, character.id`;
  let [checked, ended] = [0, 0];
  /** Somebody may hold a character. That one waits for the next run, and the others do not wait for it. */
  const store = async (write: () => Promise<unknown>) => {
    try {
      await write();
    } catch (error) {
      if (!isLockTimeout(error)) throw error;
      log('warn', 'affiliation not stored', { reason: 'LOCKED' });
    }
  };
  const apply = ({ id, known, at }: Due, found: Found | 'unknown') =>
    store(async () => {
      const changed = await forChanges(sql).begin((tx) => applyAffiliation(tx, id, found, at));
      checked++;
      if (changed && known) ended++;
    });
  const setApart = ({ id, at }: Due) =>
    store(async () => {
      const [row] = await forChanges(sql)<{ failures: number }[]>`
        update character set affiliation_failed_at = now(), affiliation_failures = affiliation_failures + 1
        where id = ${id} and (affiliation_checked_at is null or answered_at(affiliation_checked_at) <= ${at}) returning affiliation_failures as failures`;
      // About once a day.
      if (row && row.failures % 24 === 0) log('warn', 'affiliation still not checked', { failures: row.failures });
    });

  const limits = visitor === WORKER ? [] : ([[ACCOUNT_FAILURES, visitor], [ACCOUNTS_FAILURES, 'all']] as const);
  let failures = 0;
  /** What EVE says about these, or why it does not. After `stop` nothing more would be sent. */
  const ask = async (ids: number[], quiet = false): Promise<Map<number, Found> | 'refused' | 'failed' | 'stop'> => {
    if (signal?.aborted || failures >= MAX_FAILED) return 'stop';
    // Counted before it is sent, so that calls under way at the same time cannot fail more often than allowed.
    const release = reserve(limits);
    if (!release) return 'stop';
    try {
      const answer = await esi(
        { method: 'POST', path: '/characters/affiliation', body: ids, schema: affiliationsSchema, group: 'affiliation' },
        { visitor, signedIn: true },
      );
      const found = new Map(answer.status === 'fresh' ? answer.data.filter(([id]) => ids.includes(id)) : []);
      if (found.size === 0) throw new EsiError('UNEXPECTED_ANSWER');
      release();
      return found;
    } catch (error) {
      if (!(error instanceof EsiError)) throw error;
      const stop = ['PAUSED', 'BUSY', 'TOO_MANY_CALLS'].includes(error.code);
      if (stop || !quiet) log('warn', 'affiliations not checked', { count: ids.length, reason: error.code });
      // Nothing was sent, or ESI rests for everybody anyway.
      if (stop || error.remembered) release();
      if (stop) return 'stop';
      failures++;
      if (error.remembered) return 'failed';
      return error.code === 'REJECTED' ? 'refused' : 'failed';
    }
  };

  const together = due.filter(({ apart }) => !apart);
  const parts = Array.from({ length: Math.ceil(together.length / MAX_IDS) }, (_, i) => together.slice(i * MAX_IDS, (i + 1) * MAX_IDS));
  /**
   * Never placed, and refused alone in this run. An answer after that says that EVE does not know them, and nothing rests
   * on them that could end. A single refusal can be a mistake, so they still count as failed and are asked about again soon.
   */
  const refused: Due[] = [];
  const notKnown = async () => {
    for (const { id, at } of refused.splice(0)) {
      await store(() => forChanges(sql).begin(async (tx) => {
        await applyAffiliation(tx, id, 'unknown', at);
        await tx`update character set affiliation_failures = 1 where id = ${id} and corporation_id is null`;
      }));
    }
  };
  while (parts.length > 0) {
    const part = parts.shift()!;
    const answer = await ask(part.map(({ id }) => id));
    if (answer === 'stop') break;
    const half = Math.ceil(part.length / 2);
    if (answer instanceof Map) {
      for (const one of part) if (answer.has(one.id)) await apply(one, answer.get(one.id)!);
      await notKnown();
    } else if (part.length === 1) {
      await setApart(part[0]!);
      if (answer === 'refused' && !part[0]!.known) refused.push(part[0]!);
    }
    // The first half at once, so that a run gets down to a single character.
    else parts.unshift(part.slice(0, half), part.slice(half));
  }

  // Only here EVE can say that it does not know somebody: refused, and right before and after it there was an answer about
  // another one. An EVE that refuses everything says nothing about a single character.
  const [living] = await sql<{ id: number }[]>`
    select id from character where id = any(${characterIds}) and corporation_id is not null and affiliation_failed_at is null
    order by affiliation_checked_at desc limit 1`;
  const answers = async (): Promise<boolean> => living !== undefined && (await ask([living.id])) instanceof Map;
  if (refused.length > 0 && (await answers())) await notKnown();
  let before = false;
  for (const one of due.filter(({ apart }) => apart)) {
    // Refused as the last one that may fail, it would rest for longer without a verdict.
    if (failures >= MAX_FAILED - 1) break;
    before ||= await answers();
    // Known to fail, see setApart.
    const answer = await ask([one.id], true);
    if (answer === 'stop') break;
    if (answer instanceof Map) {
      await apply(one, answer.get(one.id)!);
      before = true;
      continue;
    }
    before = before && answer === 'refused' && (await answers());
    if (before) await apply(one, 'unknown');
    else await setApart(one);
  }
  return { checked, ended, failed: due.length - checked };
}

/** What EVE says about this one right now, null without an answer. Stores nothing, so it can be one that is not in Fitsune. */
export async function whereIs(characterId: number, visitor: string): Promise<Found | null> {
  try {
    const answer = await esi(
      { method: 'POST', path: '/characters/affiliation', body: [characterId], schema: affiliationsSchema, group: 'affiliation' },
      { visitor, signedIn: true },
    );
    return (answer.status === 'fresh' && new Map(answer.data).get(characterId)) || null;
  } catch (error) {
    if (!(error instanceof EsiError)) throw error;
    return null;
  }
}

/**
 * Stores what EVE has said about a character. True when its corporation or alliance has changed. Needs a transaction.
 * The only place that writes these facts, so whatever rests on them ends here. `at` is when EVE was asked: an answer
 * older than the one that is stored is left alone.
 */
export async function applyAffiliation(tx: Query, characterId: number, found: Found | 'unknown', at: Date | null = null): Promise<boolean> {
  const [known] = await tx<{ corporationId: number | null; allianceId: number | null; newer: boolean }[]>`
    select corporation_id as "corporationId", alliance_id as "allianceId", coalesce(answered_at(affiliation_checked_at) > ${at}::timestamptz, false) as newer
    from character where id = ${characterId} for no key update`;
  if (!known || known.newer) return false;
  const { corporationId, allianceId } = found === 'unknown' ? { corporationId: null, allianceId: null } : found;
  const moved = known.corporationId !== corporationId;
  await tx`
    update character set corporation_id = ${corporationId}, alliance_id = ${allianceId}, affiliation_checked_at = coalesce(${at}::timestamptz, now()),
      affiliation_failed_at = case when ${corporationId}::bigint is null then now() end,
      affiliation_failures = 0,
      corporation_since = case when ${corporationId}::bigint is null then null when ${moved} then coalesce(${at}::timestamptz, now()) else least(corporation_since, coalesce(${at}::timestamptz, now())) end
    where id = ${characterId}`;
  // The role was one in the old corporation.
  if (moved) await tx`delete from character_data where character_id = ${characterId} and kind = 'director'`;
  // Whether or not something has changed now, so that no membership can outlive what it rests on.
  const left = await tx<{ id: string }[]>`
    select room.id from membership join room on room.id = room_id
    where character_id = ${characterId} and (kind = 'corporation' and eve_id is distinct from ${corporationId}::bigint
      or kind = 'alliance' and eve_id is distinct from ${allianceId}::bigint
      -- Came into a circle of friends by its corporation or alliance, and is in none any more that is invited.
      or as_guest and not exists (select from room_guest where room_guest.room_id = room.id
        and room_guest.eve_id = case room_guest.kind when 'corporation' then ${corporationId}::bigint else ${allianceId}::bigint end))
    order by room.id`;
  for (const { id } of left) await endMembership(tx, id, characterId, 'gone');
  // The new corporation or alliance can be one that a room has banned, or one whose own room has banned the character.
  await endBanned(tx, characterId);
  return moved || known.allianceId !== allianceId;
}

/**
 * Asks EVE for the name and the leader of a corporation or alliance, unless that is known for less than CHECK_MS. For a
 * leader who has joined since, it is asked again: only an answer from after that proves it. `always`: also when it is known,
 * where the time it takes would else tell that. False when EVE has not answered.
 */
export async function checkGroup(sql: Sql, kind: GroupKind, eveId: number, visitor = WORKER, always = false): Promise<boolean> {
  const [row] = await sql<{ at: Date; fresh: boolean }[]>`
    select now() as at, exists (
      select from eve_group where kind = ${kind} and eve_id = ${eveId} and answered_at(checked_at) > now() - ${CHECK_MS} * interval '1 millisecond'
        and not exists (select from character where id = ceo_id and corporation_id = eve_id and corporation_since >= checked_at)) as fresh`;
  if (row!.fresh && !always) return true;
  try {
    const answer = await esi({ path: `/${kind}s/${eveId}`, schema: GROUPS[kind], group: kind }, { visitor, signedIn: true });
    if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
    const { name, ticker, ceo, executor } = answer.data;
    await forChanges(sql)`
      insert into eve_group (kind, eve_id, name, ticker, ceo_id, executor_id, checked_at)
      values (${kind}, ${eveId}, ${name || eveId}, ${ticker || eveId}, ${ceo}, ${executor}, ${row!.at})
      on conflict (kind, eve_id) do update set name = excluded.name, ticker = excluded.ticker, ceo_id = excluded.ceo_id,
        executor_id = excluded.executor_id, checked_at = excluded.checked_at
      where answered_at(eve_group.checked_at) <= excluded.checked_at`;
    return true;
  } catch (error) {
    if (!(error instanceof EsiError)) throw error;
    log('warn', 'group not checked', { kind, reason: error.code });
    return false;
  }
}

/** Those of these characters, the oldest first, and one after the other, so that others find places at ESI. */
async function checkGroupsOf(sql: Sql, characterIds: number[], { signal, visitor }: Options): Promise<void> {
  const groups = await sql<{ kind: GroupKind; eveId: number }[]>`
    select kind, asked.eve_id as "eveId" from (
      select 'corporation' as kind, corporation_id as eve_id from character where id = any(${characterIds}) and corporation_id is not null
      union select 'alliance', alliance_id from character where id = any(${characterIds}) and alliance_id is not null
      -- The one that leads the alliance, so that its name is known whether or not anybody of it uses Fitsune.
      union select 'corporation', executor_id from character join eve_group on kind = 'alliance' and eve_group.eve_id = alliance_id
        where character.id = any(${characterIds}) and executor_id is not null
    ) asked left join eve_group using (kind, eve_id)
    order by checked_at nulls first`;
  for (const { kind, eveId } of groups) if (!signal?.aborted) await checkGroup(sql, kind, eveId, visitor);
}

/**
 * The characters the worker keeps up to date for rooms: those that have joined one whose access rests on where they are.
 * Never one that only reads.
 */
export const members = async (sql: Sql): Promise<number[]> =>
  (await sql<{ id: number }[]>`select distinct character_id as id from membership join room on room.id = room_id
    where kind <> 'friends' or as_guest or exists (select from room_ban where room_ban.room_id = room.id and room_ban.kind <> 'character') order by 1`).map(({ id }) => id);

/** Everybody as long as a list of access.ts names a corporation or alliance, because whoever is in one has to be known. Otherwise nobody. */
const watched = async (sql: Sql): Promise<number[]> =>
  (await sql<{ id: number }[]>`select id from character where exists (select from access_entry where kind <> 'character')`).map(({ id }) => id);

/** For the worker, which has no token: corporation, alliance and their leaders. Without the leaders for those who are only watched. */
export async function checkMembers(sql: Sql, characterIds: number[], signal: AbortSignal): ReturnType<typeof checkAffiliations> {
  const report = await checkAffiliations(sql, [...new Set([...characterIds, ...(await watched(sql))])], { signal });
  await checkGroupsOf(sql, characterIds, { signal });
  return report;
}

type Belonging = {
  id: number;
  /** Null: EVE does not know the character. The name is null until it was asked for. */
  corporation: { name: string | null; ticker: string | null } | null;
  alliance: { name: string | null; ticker: string | null } | null;
  /** Of this corporation. `waiting`: EVE has said so, but it is not proven yet, see provenDirectors. */
  director: 'proven' | 'waiting' | 'no';
  checkedAt: Date;
};

/** What is stored for the characters of this account that EVE was asked about. */
export async function belongings(sql: Query, accountId: string): Promise<Belonging[]> {
  return sql<Belonging[]>`
    select character.id, affiliation_checked_at as "checkedAt", 
      case when exists (select from (${provenDirectors(sql)}) proven where character_id = character.id) then 'proven'
        when data->>'since' is not null then 'waiting' else 'no' end as director,
      case when corporation_id is not null then json_build_object('name', corporation.name, 'ticker', corporation.ticker) end as corporation,
      case when alliance_id is not null then json_build_object('name', alliance.name, 'ticker', alliance.ticker) end as alliance
    from character
      left join eve_group corporation on corporation.kind = 'corporation' and corporation.eve_id = corporation_id
      left join eve_group alliance on alliance.kind = 'alliance' and alliance.eve_id = alliance_id
      left join character_data on character_id = character.id and character_data.kind = 'director'
    where account_id = ${accountId} and affiliation_checked_at is not null`;
}

/** Each costs a call with a token, and an account has 30 a minute for all it does. */
export const MAX_TOKENS = 10;
// Characters of all accounts together. Each may hold one of the 4 places for refreshing tokens, sync.ts takes up to 2, and
// what somebody clicks needs one too.
// shortcut: some 60 characters a minute at 1 s each, raise all three numbers when they begin to wait
const tokenWork = places(1);
const running = new Map<string, Promise<void>>();
/** By account. */
const renewing = new Map<string, { characterId: number; work: Promise<void> }>();

/**
 * Brings everything up to date that is due for these characters of the account, as far as EVE answers within `waitMs`.
 * The rest goes on behind it. Tokens are used for at most MAX_TOKENS characters, the next call goes on with others. Never
 * throws for EVE: what is stored afterwards counts, with its times.
 */
export async function refreshFacts(sql: Sql, accountId: string, characterIds: number[], waitMs = 3000): Promise<void> {
  await Promise.race([shared(sql, accountId, characterIds, false), sleep(waitMs, undefined, { ref: false })]);
}

/** Who asks for the same at the same time waits for the same work. */
function shared(sql: Sql, accountId: string, characterIds: number[], all: boolean): Promise<void> {
  const key = `${accountId} ${all} ${characterIds.toSorted((a, b) => a - b)}`;
  let work = running.get(key);
  if (!work) {
    work = refreshAll(sql, accountId, characterIds, all)
      // Nobody may be waiting any more.
      .catch((error: unknown) => log('error', 'facts not refreshed', { reason: errorCode(error) }))
      .finally(() => running.delete(key));
    running.set(key, work);
  }
  return work;
}

/**
 * Everything that is due for this one, also when EVE gave no answer before. An account does this for one character at a
 * time, and for another one it is false meanwhile: nobody needs more, and many at once would use up the calls of all.
 */
export async function renew(sql: Sql, accountId: string, characterId: number, waitMs = 10_000): Promise<boolean> {
  let renewal = renewing.get(accountId);
  if (renewal && renewal.characterId !== characterId) return false;
  if (!renewal) {
    renewal = { characterId, work: shared(sql, accountId, [characterId], true).finally(() => renewing.delete(accountId)) };
    renewing.set(accountId, renewal);
  }
  await Promise.race([renewal.work, sleep(waitMs, undefined, { ref: false })]);
  return true;
}

/**
 * Before this character uses a right of a director: renews what provenDirectors rests on, for it alone, so that nothing
 * else of the account keeps it from its turn. False when EVE has not answered in time or there is no permission: then
 * nothing may be done with that right. True does not say that it is a director. Without `director` only where it belongs
 * has to be confirmed, for the right of somebody who was appointed.
 */
export async function renewDirector(sql: Sql, accountId: string, characterId: number, waitMs = 10_000, director = true): Promise<boolean> {
  if (!(await renew(sql, accountId, characterId, waitMs))) return false;
  const [current] = await sql`
    select from character
      left join character_data on character_id = character.id and character_data.kind = 'director'
      left join eve_group on eve_group.kind = 'corporation' and eve_id = corporation_id and ceo_id = character.id and checked_at > corporation_since
    where character.id = ${characterId} and account_id = ${accountId}
      and answered_at(affiliation_checked_at) > now() - ${CHECK_MS} * interval '1 millisecond'
      and (${!director} or not ${roleDue(sql)} or answered_at(checked_at) > now() - ${CHECK_MS} * interval '1 millisecond')`;
  return current !== undefined;
}

/**
 * Before anything is shown that only leaders see: whether what EVE has said about the role is not due yet. When it is, EVE
 * is asked, and only when that fails the old answer goes on, see READ_MS. So nobody goes on reading by keeping Fitsune
 * from asking. Corporation, alliance and their heads are not looked at here, the worker keeps them up to date.
 */
export async function roleHolds(sql: Sql, accountId: string, characterId: number, waitMs = 3000): Promise<boolean> {
  const known = async () =>
    (await sql`
      select from character
        left join character_data on character_id = character.id and character_data.kind = 'director'
        left join eve_group on eve_group.kind = 'corporation' and eve_id = corporation_id and ceo_id = character.id and checked_at > corporation_since
      where character.id = ${characterId} and account_id = ${accountId} and (not ${roleDue(sql)} or eve_id is not null)`).length > 0;
  if (await known()) return true;
  await renew(sql, accountId, characterId, waitMs);
  return (await known()) || roleUnanswered(characterId);
}

async function refreshAll(sql: Sql, accountId: string, characterIds: number[], all: boolean): Promise<void> {
  const own = (await sql<{ id: number }[]>`
    select id from character where account_id = ${accountId} and id = any(${characterIds}) order by owner_confirmed_at nulls first, id`).map(({ id }) => id);
  // First, because the owner has to be confirmed after a change of corporation, and a role is one in the corporation of now.
  await checkAffiliations(sql, own, { visitor: accountId, all });
  await Promise.all([checkGroupsOf(sql, own, { visitor: accountId }), withTokens(sql, accountId, own)]);
}

async function withTokens(sql: Sql, accountId: string, characterIds: number[]): Promise<void> {
  let used = 0;
  for (const characterId of characterIds) {
    if (used >= MAX_TOKENS || !(await tokenWork.take())) return;
    try {
      const [due] = await sql`
        select from character where id = ${characterId} and account_id = ${accountId}
          and (owner_confirmed_at is null or answered_at(owner_confirmed_at) <= now() - ${OWNER_MS} * interval '1 millisecond' or owner_confirmed_at <= corporation_since)`;
      if (due) await confirmOwner(sql, accountId, characterId);
      const asked = await checkDirector(sql, accountId, characterId);
      if (due || asked) used++;
    } finally {
      tokenWork.leave();
    }
  }
}
