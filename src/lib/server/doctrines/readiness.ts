// Who can fly a doctrine. Only for characters whose player shares it, and nothing but yes and no is kept of it. What may
// be asked at all is in the view `question`.
import { basename } from 'node:path';
import type { Answer, Asked } from '../../doctrine/answers.ts';
import { canFly } from '../../library/fly.ts';
import { wanted } from '../../market/parts.ts';
import { stock, type Asset } from '../../market/stock.ts';
import { FitImportError, oneLine } from '../../sim/engine.ts';
import type { SkillLevels } from '../../sim/skills.ts';
import { forChanges, type Query, type Sql } from '../db.ts';
import { recordEvent } from '../events.ts';
import { gameDataDir, readFit, ReaderError, type ReadFit } from '../fits/reader.ts';
import { errorCode, log } from '../log.ts';
import { places } from '../places.ts';
import { lockOwn, type Refusal } from '../rooms/rooms.ts';

export type Line = {
  characterId: number;
  name: string;
  doctrineId: string;
  doctrine: string;
  fitId: string;
  fit: string;
  shipTypeId: number;
  fly: Answer;
  ready: Answer;
  /** The Monday of the week the older of the data is from: exact times would show whose characters are updated together. */
  at: Date | null;
};

/** Null without game data. Then nothing is known. */
export const currentBuild = () => gameDataDir().then(basename, () => null);

/** What is said to an FC, and to the player about the own character. Nobody reads the table for a page in any other way. */
export async function linesOf(sql: Query, where: ReturnType<Query>): Promise<Line[]> {
  const build = await currentBuild();
  const rows = await sql<Line[]>`
    select "characterId", name, "doctrineId", doctrine, "fitId", fit, "shipTypeId", fly, ready,
      date_trunc('week', least(case when fly in ('yes', 'no') then skills_at end, case when ready in ('yes', 'no') then assets_at end), 'UTC') as at
    from (
      select question.character_id as "characterId", question.name, doctrine_id as "doctrineId", doctrine, fit_id as "fitId", fit, ship_type_id as "shipTypeId", question.position, question.place, readiness.skills_at, readiness.assets_at,
        case when not share_fly then 'not_shared' when question.skills_at is null or can_fly is null then 'unknown' when can_fly then 'yes' else 'no' end as fly,
        case when not share_ready then 'not_shared' when question.assets_at is null or readiness.ready is null then 'unknown' when readiness.ready then 'yes' else 'no' end as ready
      from question join doctrine_fit on doctrine_fit.id = fit_id left join readiness on readiness.room_id = question.room_id and readiness.character_id = question.character_id
        and doctrine_fit_id = fit_id and build = ${build}
      where ${where}) line
    order by name, "characterId", doctrine, "doctrineId", position, place`;
  return rows.map((row) => ({ ...row, name: oneLine(row.name) }));
}

/** Exactly the lines an FC sees about this character of the account. */
export const sharedOf = (sql: Sql, accountId: string, roomId: string, characterId: number): Promise<Line[]> =>
  linesOf(sql, sql`question.room_id = ${roomId} and question.character_id = ${characterId} and question.account_id = ${accountId}
    and exists (select from room_access where room_access.room_id = question.room_id and room_access.account_id = ${accountId})`);

export const ASKED_DAYS = 30;

/**
 * Which questions about this character of the account were answered in the last days, by the name the doctrine had then.
 * Never for anybody else. `gone`: not there for all any more. Which of the reasons it is, is not said to a member.
 */
export async function askedOf(sql: Query, accountId: string, roomId: string, characterId: number): Promise<Asked[]> {
  const rows = await sql<Asked[]>`
    select version.doctrine, min(first) as "from", max(last) as "to", sum(fits)::int as fits,
      not exists (select from doctrine where doctrine.id = doctrine_id and deleted_at is null and visibility = 'all') as gone
    from (select doctrine_id, version_id, doctrine, min(day) as first, max(day) as last, max(fits) as fits from readiness_asked
      where room_id = ${roomId} and character_id = ${characterId} and day > (now() at time zone 'UTC')::date - ${ASKED_DAYS}::int
        and exists (select from character where character.id = character_id and account_id = ${accountId})
        and exists (select from room_access where room_access.room_id = readiness_asked.room_id and room_access.account_id = ${accountId})
      group by doctrine_id, version_id, doctrine) version
    group by doctrine_id, version.doctrine order by "to" desc, version.doctrine, doctrine_id`;
  return [...rows];
}

/** What each own character shares in this room. */
export async function sharingOf(sql: Query, accountId: string, roomId: string): Promise<{ id: number; fly: boolean; ready: boolean }[]> {
  return sql<{ id: number; fly: boolean; ready: boolean }[]>`
    select character_id as id, share_fly as fly, share_ready as ready from membership join room_access using (room_id, character_id)
    where room_id = ${roomId} and account_id = ${accountId}`;
}

/** Where the account shares anything, also in rooms it may not read now. */
export const sharingAnywhere = (sql: Query, accountId: string) => sql<{ roomId: string; characterId: number }[]>`
  select room_id as "roomId", character_id as "characterId" from membership join character on character.id = character_id
  where account_id = ${accountId} and (share_fly or share_ready)`;

/**
 * Only what `share` names is changed, so that an old page switches nothing else on. The answers go with it, see the
 * migration. Off always works, on only with access to the room.
 */
export async function setSharing(sql: Sql, accountId: string, roomId: string, characterId: number, share: { fly?: boolean; ready?: boolean }): Promise<true | Refusal> {
  return sql.begin(async (tx): Promise<true | Refusal> => {
    if (!(await lockOwn(tx, accountId, characterId))) return 'NOT_FOUND';
    const [member] = await tx<{ access: boolean }[]>`
      select exists (select from room_access where room_access.room_id = membership.room_id and room_access.character_id = membership.character_id) as access
      from membership where room_id = ${roomId} and character_id = ${characterId}`;
    if (!member) return 'NOT_FOUND';
    if (!member.access && (share.fly || share.ready)) return 'STALE';
    const { count } = await tx`
      update membership set share_fly = coalesce(${share.fly ?? null}, share_fly), share_ready = coalesce(${share.ready ?? null}, share_ready)
      where room_id = ${roomId} and character_id = ${characterId}
        and (share_fly <> coalesce(${share.fly ?? null}, share_fly) or share_ready <> coalesce(${share.ready ?? null}, share_ready))`;
    if (count > 0) await recordEvent(tx, accountId, 'sharing_changed');
    // Kept for when the character comes back: joining switches it on.
    if (share.fly) await tx`delete from room_declined using room where room.id = ${roomId} and character_id = ${characterId} and room_declined.kind = room.kind and room_declined.eve_id = room.eve_id and what = 'fly'`;
    if (share.fly === false) await tx`insert into room_declined (character_id, kind, eve_id, what) select ${characterId}, kind, eve_id, 'fly' from room where id = ${roomId} and kind <> 'friends' on conflict do nothing`;
    return true;
  });
}

/** Nobody waits for more than one fit of these, however many doctrines are calculated. */
const reader = places(1, { waitMs: 60_000 });
const MOST_RUNS = 2;
/** `runMs`: then the next one gets a turn, and whoever still waits for answers calls it again. `slowMs`: for so long a fit that took too long is left alone. */
export const READINESS_LIMITS = { runMs: 20_000, slowMs: 600_000 };
const MOST_SLOW = 1000;
/** By the id of the fit, until when. The oldest comes first. */
const slow = new Map<string, number>();
/** Fits nobody has to wait for now. */
export function slowFits(): string[] {
  for (const [fit, until] of slow) if (until <= Date.now()) slow.delete(fit);
  return [...slow.keys()];
}
// shortcut: kept per process, take a lock in the database when a second server runs
const running = new Set<string>();

/** Answers what is open or outdated, without anybody waiting for it. What is left after a stop follows when it is called again. */
export function startReadiness(sql: Sql, doctrineId: string): void {
  if (running.has(doctrineId) || running.size >= MOST_RUNS) return;
  running.add(doctrineId);
  void calculateReadiness(forChanges(sql), doctrineId, AbortSignal.timeout(READINESS_LIMITS.runMs))
    .catch((error: unknown) => log('warn', 'readiness not calculated', { reason: error instanceof ReaderError ? error.code : errorCode(error) }))
    .finally(() => running.delete(doctrineId));
}

type Open = { roomId: string; characterId: number; fitId: string };
type Needs = { parts: ReturnType<typeof wanted>; rigs: Set<number>; hull: number };
/** The rigs in each ship of the hull that is asked for. */
type Built = number[][];

/** One fit after the other. It belongs to no account: only whoever may see the answers starts it. */
export async function calculateReadiness(sql: Sql, doctrineId: string, signal: AbortSignal): Promise<void> {
  // Before the first fit is read: a newer one makes the answers outdated.
  const build = await currentBuild();
  if (!build) return;
  const open = await sql<Open[]>`
    select question.room_id as "roomId", question.character_id as "characterId", fit_id as "fitId"
    from question left join readiness on readiness.room_id = question.room_id and readiness.character_id = question.character_id and doctrine_fit_id = fit_id
    where doctrine_id = ${doctrineId} and (build is distinct from ${build}
      or readiness.skills_at is distinct from question.skills_at or readiness.assets_at is distinct from question.assets_at)
    order by question.character_id, position, place`;
  const known = new Map<string, Needs | null>();
  for (const one of open) {
    if (signal.aborted) return;
    if (slowFits().includes(one.fitId)) continue;
    try {
      await answer(sql, doctrineId, one, build, known, signal);
    } catch (error) {
      if (!isTimeout(error)) throw error;
      // Nothing is stored about it, and the others get their turn.
      if (slow.size >= MOST_SLOW) slow.delete(slow.keys().next().value!);
      slow.set(one.fitId, Date.now() + READINESS_LIMITS.slowMs);
    }
  }
}

const isTimeout = (error: unknown) => error instanceof FitImportError && error.code === 'TIMEOUT';

async function answer(sql: Sql, doctrineId: string, { roomId, characterId, fitId }: Open, build: string, known: Map<string, Needs | null>, signal: AbortSignal): Promise<void> {
  const asked = (query: Query) => query`question.room_id = ${roomId} and question.character_id = ${characterId} and fit_id = ${fitId}`;
  // The times as text: a Date is less exact.
  const [given] = await sql<{ esf: string; skillsAt: string | null; assetsAt: string | null; skills: SkillLevels | null }[]>`
    select esf, skills_at::text as "skillsAt", assets_at::text as "assetsAt",
      case when skills_at is not null then (select data from character_data where character_data.character_id = question.character_id and kind = 'skills') end as skills
    from question where ${asked(sql)}`;
  if (!given) return;
  const { esf, skillsAt, assetsAt, skills } = given;
  let flies: boolean | null = null;
  if (known.get(fitId) !== null && (skills || (assetsAt && !known.has(fitId)))) {
    if (!(await reader.take(signal))) return;
    try {
      const read = await readFit(esf, { skills: skills ?? 'all5', implants: 'fit' });
      known.set(fitId, needsOf(read));
      if (skills) flies = canFly(read.stats).yes;
    } catch (error) {
      // One that cannot be read is unknown for all. Anything else is no answer.
      if (!(error instanceof FitImportError) || isTimeout(error)) throw error;
      known.set(fitId, null);
    } finally {
      reader.leave();
    }
  }
  const needs = known.get(fitId);
  // This character alone: things of another one of the same player would show that they belong together.
  const assets = assetsAt && needs ? await sql<Asset[]>`
    select '' as character, type_id as type, quantity, place, fitted, copy, assembled from asset
    where character_id = ${characterId} and type_id = any(${needs.parts.map(({ type }) => type)})` : null;
  const built = assets && needs ? await sql<{ rigs: number[] }[]>`select rigs from built_ship where character_id = ${characterId} and ship_type_id = ${needs.hull}` : [];
  const ready = needs && assets && isReady(needs, assets, built.map(({ rigs }) => rigs));

  await sql.begin(async (tx) => {
    // Whoever takes away what this rests on changes one of these rows and is done before, or waits. In the order of all locks.
    await tx`select from character where id = ${characterId} for share`;
    await tx`select from character_data where character_id = ${characterId} and kind in ('skills', 'assets') order by kind for share`;
    await tx`select from room where id = ${roomId} for share`;
    await tx`select from membership where room_id = ${roomId} and character_id = ${characterId} for share`;
    await tx`select from doctrine where id = ${doctrineId} for share`;
    // In a query of its own, which sees what has changed since. Nothing is stored unless all is as it was.
    const { count } = await tx`
      insert into readiness (room_id, character_id, doctrine_fit_id, can_fly, ready, skills_at, assets_at, build)
      select room_id, character_id, fit_id, ${flies}::boolean, ${ready ?? null}::boolean, skills_at, assets_at, ${build} from question
      where ${asked(tx)} and skills_at::text is not distinct from ${skillsAt}::text and assets_at::text is not distinct from ${assetsAt}::text
      on conflict (room_id, character_id, doctrine_fit_id) do update
        set can_fly = excluded.can_fly, ready = excluded.ready, skills_at = excluded.skills_at, assets_at = excluded.assets_at, build = excluded.build`;
    if (count === 0) return;
    // For the player, who sees the question also when it is taken away. All that is answered of this version now.
    await tx`
      insert into readiness_asked (room_id, character_id, doctrine_id, version_id, day, doctrine, fits)
      select room_id, character_id, doctrine_id, version_id, (now() at time zone 'UTC')::date, doctrine,
        (select count(*) from readiness join doctrine_fit same on same.id = doctrine_fit_id
          where readiness.room_id = question.room_id and readiness.character_id = question.character_id and same.version_id = doctrine_fit.version_id)
      from question join doctrine_fit on doctrine_fit.id = fit_id where ${asked(tx)}
      on conflict (room_id, character_id, version_id, day) do update set fits = greatest(readiness_asked.fits, excluded.fits)`;
  });
}

function needsOf({ parts, sheet, shipTypeId }: ReadFit): Needs {
  const rigs = sheet.racks.filter(({ rack }) => rack === 'rig').flatMap(({ slots }) => slots.flatMap(({ part }) => part?.typeId ?? []));
  return { parts: wanted(parts, false), rigs: new Set(rigs), hull: shipTypeId };
}

/**
 * Rigs count when they are in one ship of the hull, or loose. Null: nobody can say it. The ships were loaded before Fitsune
 * kept their rigs, or a module is mutated and may be another one.
 */
export function isReady({ parts, rigs, hull }: Needs, assets: Asset[], built: Built): boolean | null {
  const have = stock(assets, parts, { hull, fitted: true }).parts;
  const missing = have.filter((part) => part.missing > 0);
  if (missing.some(({ type }) => !rigs.has(type))) return false;
  const isKnown = built.length > 0 || !have.some(({ type, assembled }) => type === hull && assembled > 0);
  const isIn = built.some((ship) => missing.every(({ type, missing }) => ship.filter((rig) => rig === type).length >= missing));
  if (missing.length > 0 && !isIn) return isKnown ? false : null;
  return parts.some(({ unbuyable }) => unbuyable === 'mutated') ? null : true;
}

/** After a change that makes other fits or other people out of the question. Holds the doctrine. */
export const forgetAnswers = (tx: Query, doctrineId: string) => tx`
  delete from readiness using doctrine_fit, doctrine_version
  where doctrine_fit.id = doctrine_fit_id and doctrine_version.id = version_id and doctrine_id = ${doctrineId}`;

