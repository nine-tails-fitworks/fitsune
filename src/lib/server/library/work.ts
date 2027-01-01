// Which days the worker of the library is to load, who says so and how far it is. All of it is in the one row of library_archive.
import type { Period, Work } from '../../library/days.ts';
import { ownerAccount } from '../advisor/shares.ts';
import { getConfig, isLocal } from '../config.ts';
import type { Query } from '../db.ts';
import { daysBefore, isAbsent, WANTED_DAYS, yesterday } from './store.ts';

/** The worker says so often that it is there, and after the longer time it is not. */
export const ALIVE_EVERY_MS = 15_000;
const ALIVE_SECONDS = 60;
/** What a day took on the computer of the owner, until one was read. */
const DAY_SECONDS = 60;

type Row = {
  keeps: boolean; kept: string | null; wanted: string | null; wantedTo: string | null; reading: string | null; seconds: number | null; alive: boolean;
  /** Milliseconds from now on. */
  paused: number | null;
  /** Until when a day is not asked for again, and under `all` nothing. `totals` is there while they are being asked for. */
  resting: Record<string, number>; totals: Record<string, number> | null; totalsAt: Date | null; done: number;
};
export type Plan = Row & {
  /** The days that are there, with their numbers. `isEarly`: loaded right after it, when not every loss was reported yet. */
  known: Map<string, { count: number; isEarly: boolean }>;
  /** New days begin here. Null: none are wanted. */
  keptFrom: string | null;
  /** Everything from here to the day before the click was asked for. Null: nothing, or all of it is there. */
  wantedFrom: string | null;
  /** The days that are wanted and not there, newest first, without those that zKillboard does not have. */
  missing: string[];
};

/** `last` is the last day that is over. */
export async function planOf(sql: Query, last = yesterday()): Promise<Plan> {
  const [row] = await sql<Row[]>`
    select keeps, kept_from::text as kept, wanted_from::text as wanted, wanted_to::text as "wantedTo", reading::text, day_seconds as seconds,
      coalesce(alive_at > now() - make_interval(secs => ${ALIVE_SECONDS}), false) as alive,
      extract(epoch from paused_until)::float8 * 1000 - ${Date.now()}::float8 as paused, resting, totals, totals_at as "totalsAt",
      (select count(*)::int from library_day where day between wanted_from and wanted_to and loaded_at >= wanted_at) as done
    from library_archive`;
  const { keeps, kept, wanted, wantedTo, ...rest } = row ?? { keeps: true, kept: null, wanted: null, wantedTo: null, reading: null, seconds: null, alive: false, paused: null, resting: {}, totals: null, totalsAt: null, done: 0 };
  const known = new Map((await sql<{ day: string; count: number; isEarly: boolean }[]>`
    select day::text, count, (loaded_at at time zone 'utc')::date = day + 1 as "isEarly" from library_day order by day`).map(({ day, ...one }) => [day, one]));
  const isGone = isAbsent(rest.totals, rest.totalsAt, last);
  const isMissing = (day: string) => !known.has(day) && !isGone(day);
  const isAsked = (day: string) => wanted !== null && wantedTo !== null && day >= wanted && day <= wantedTo;
  const all = Array.from({ length: WANTED_DAYS }, (_, i) => daysBefore(last, i));
  const wantedFrom = all.some((day) => isAsked(day) && isMissing(day)) ? wanted : null;
  // After a pause no more days than there were before.
  const newest = [...known.keys()].at(-1);
  const least = daysBefore(last, Math.min(WANTED_DAYS, Math.max(1, known.size)) - 1);
  const next = kept ?? (newest === undefined ? last : daysBefore(newest, -1));
  const keptFrom = !keeps ? null : next > least ? next : least;
  const isWanted = (day: string) => isAsked(day) || (keptFrom !== null && day >= keptFrom);
  return { ...rest, keeps, kept, wanted, wantedTo, known, keptFrom, wantedFrom, missing: all.filter((day) => isMissing(day) && isWanted(day)) };
}

/** What can be read now, newest first: what is missing, and after that once more what was loaded early and has another number now. */
export function dueDays({ missing, keptFrom, known }: Pick<Plan, 'missing' | 'keptFrom' | 'known'>, totals: Record<string, number>, today: string): string[] {
  const due = missing.filter((day) => day < today && (totals[day] ?? 0) > 0);
  if (keptFrom === null) return due;
  const again = [...known].filter(([day, { count, isEarly }]) => isEarly && (totals[day] || count) !== count).map(([day]) => day);
  return [...due, ...again.reverse()];
}

/** Keeps what follows from a plan, for the next one. Only the worker does that, and not over what somebody has chosen meanwhile. */
export async function keepPlan(sql: Query, { keeps, kept, wanted, keptFrom, wantedFrom }: Plan): Promise<void> {
  await sql`insert into library_archive default values on conflict do nothing`;
  // What a worker that has died was reading or asking for. It rests, so that it is not asked for again and again.
  await sql`update library_archive set reading = null, resting = resting - 'totals' || case when resting ? 'totals' then jsonb_build_object('all', resting -> 'totals') else '{}' end
    where reading is not null or resting ? 'totals'`;
  if (keeps && keptFrom !== kept) await sql`update library_archive set kept_from = ${keptFrom} where keeps and kept_from is not distinct from ${kept}::date`;
  if (wanted !== wantedFrom) await sql`update library_archive set wanted_from = null where wanted_from = ${wanted}`;
}

/** Whether this account may say what is loaded: on the own computer every one, and at a public address only the one of the operator. */
export async function isLoadable(sql: Query, accountId: string | null): Promise<boolean> {
  const { zkill, origin } = getConfig();
  if (zkill === null) return false;
  return isLocal(origin) || (accountId !== null && (await ownerAccount(sql)) === accountId);
}

/** What the page says about the work of the worker. */
export async function workOf(sql: Query): Promise<Work> {
  const last = yesterday();
  const { keeps, alive, missing, wantedFrom, reading, seconds, paused, resting, totals, totalsAt, done } = await planOf(sql, last);
  const asked = wantedFrom !== null;
  if (missing.length === 0 || (!asked && !alive)) return { keeps, alive, loading: null };
  const minutes = (ms: number) => Math.max(1, Math.ceil(ms / 60_000));
  const waits = (): NonNullable<Work['loading']>['waits'] => {
    if (!alive || reading !== null) return null;
    if (paused !== null && paused > 0) return { why: 'paused', minutes: minutes(paused) };
    const now = Date.now();
    if (resting.all !== undefined && resting.all > now) return { why: 'unreachable', minutes: minutes(resting.all - now) };
    const rests = missing.map((day) => (resting[day] ?? 0) - now);
    if (rests.every((ms) => ms > 0)) return { why: 'failed', minutes: minutes(Math.min(...rests)) };
    const isLate = totalsAt !== null && daysBefore(totalsAt.toISOString(), 1) === last && !totals?.[last];
    return isLate && missing.every((day, i) => day === last || rests[i]! > 0) ? { why: 'later', minutes: 60 } : null;
  };
  return { keeps, alive, loading: { asked, done: asked ? done : 0, left: missing.length, reading, minutes: minutes(missing.length * (seconds ?? DAY_SECONDS) * 1000), waits: waits() } };
}

/** Asks for every missing day of this period, up to the last one that is over now. What rests is tried again at once, but a pause zKillboard has asked for stays. */
export async function wantDays(sql: Query, period: Period): Promise<void> {
  const last = yesterday();
  const from = daysBefore(last, period - 1);
  const { wantedFrom, wantedTo } = await planOf(sql);
  // A longer one that is still being loaded goes on. With days between the two these would come as well, and nobody asked for them.
  const goesOn = wantedFrom !== null && wantedFrom < from && wantedTo! >= daysBefore(from, 1);
  const first = goesOn ? wantedFrom : from;
  await sql`insert into library_archive (wanted_from, wanted_to, wanted_at) values (${first}, ${last}, ${new Date(Date.now())})
    on conflict (one_row) do update set wanted_from = excluded.wanted_from, wanted_to = excluded.wanted_to, wanted_at = excluded.wanted_at, resting = '{}'`;
}

/** What is there stays. The worker gives up the day it is reading. */
export async function stopLoading(sql: Query): Promise<void> {
  await sql`update library_archive set wanted_from = null`;
}

export async function keepCurrent(sql: Query, keeps: boolean): Promise<void> {
  // Switched on, it begins with the last day that is over: those before were not wanted.
  await sql`insert into library_archive (keeps) values (${keeps}) on conflict (one_row) do update set keeps = excluded.keeps, kept_from = ${keeps ? yesterday() : null}
    where library_archive.keeps <> excluded.keeps`;
}

/** The worker is there. */
export async function sayAlive(sql: Query): Promise<void> {
  await sql`insert into library_archive (alive_at) values (now()) on conflict (one_row) do update set alive_at = excluded.alive_at`;
}

export async function isWorkerAlive(sql: Query): Promise<boolean> {
  return (await sql`select from library_archive where alive_at > now() - make_interval(secs => ${ALIVE_SECONDS})`).length > 0;
}

/** Another text as soon as somebody has asked for something. */
export async function lastWish(sql: Query): Promise<string> {
  const [row] = await sql<{ wish: string }[]>`select concat(wanted_at, ' ', keeps) as wish from library_archive`;
  return row?.wish ?? ' t';
}
