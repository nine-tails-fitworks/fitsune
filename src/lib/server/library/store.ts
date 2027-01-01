// The library of fits: what one day of killmails has shown, how old finds go and what new game data change.
import type { Activity } from '../../library/activity.ts';
import type { LibraryState, Period } from '../../library/days.ts';
import { coreOf } from '../../library/fly.ts';
import { FitImportError } from '../../sim/engine.ts';
import { getConfig } from '../config.ts';
import type { Query, Sql } from '../db.ts';
import { ReaderError, readFit, type ReadFit } from '../fits/reader.ts';
import { serverSde } from '../fits/ships.ts';
import { log } from '../log.ts';
import { priceFits } from './estimate.ts';
import type { NpcCount } from './npcs.ts';

/** Tests change these. */
export const LIBRARY_LIMITS = { fits: 400_000, portion: 500, cleanupWaitMs: 60_000, videoWaitMs: 5000 };
/** As many wait for the reader at once, so that a player's fit would never be the hundredth. */
const AT_ONCE = 4;
export const WANTED_DAYS = 30;
export const KEPT_DAYS = 60;
const VIDEO_DAYS = 29;

export type LibraryFit = ReturnType<typeof rowOf>;
export type Sighting = { fingerprint: string; ref: string; system: number; region: number | null; activity: Activity; faction: number | null; tier: number | null };

/** What the page says about the library and the days that are chosen. */
export async function libraryState(sql: Query, period: Period = 1): Promise<LibraryState> {
  const last = yesterday();
  const from = daysBefore(last, period - 1);
  const [row] = await sql<{ days: string[]; newest: string | null; videos: boolean; totals: Totals; totalsAt: Date | null }[]>`
    select coalesce(array_agg(day::text) filter (where day between ${from} and ${last}), '{}') as days, max(day)::text as newest,
      (select totals from library_archive) as totals, (select totals_at from library_archive) as "totalsAt",
      ${getConfig().youtube !== null} and exists (select from library_sighting where source = 'video') as videos from library_day`;
  const { days, newest, videos, totals, totalsAt } = row!;
  const others = Array.from({ length: period }, (_, i) => daysBefore(from, -i)).filter((day) => !days.includes(day));
  const absent = others.filter(isAbsent(totals, totalsAt, last));
  return { contact: getConfig().zkill !== null, videos, newest, last, since: newest !== null && newest < from ? newest : from, missing: others.length - absent.length, absent };
}

type Totals = Record<string, number> | null;
/** Which days zKillboard does not have, by the totals of today. The last day can still come. */
export const isAbsent = (totals: Totals, totalsAt: Date | null, last: string) => {
  const isNew = totals !== null && totalsAt !== null && totalsAt.toISOString().slice(0, 10) > last;
  return (day: string): boolean => isNew && day < last && !totals[day];
};

/** Everything of a day at once, in place of what was there of it. */
export async function storeDay(sql: Sql, day: string, count: number, fits: LibraryFit[], sightings: Sighting[], npcs: NpcCount[]): Promise<void> {
  const pruned = await sql.begin(async (tx) => {
    await lock(tx);
    await tx`delete from library_sighting where source = 'killmail' and day = ${day}`;
    // Charges, drones and cargo are those of the newest loss. A video has no say in them.
    await insertFits(tx, fits, day, tx`day > ${day}`);
    await priceFits(tx, fits.map(({ fingerprint }) => fingerprint));
    for (const rows of portions(sightings)) {
      await tx`
        insert into library_sighting (fit_id, source, ref, day, system_id, region_id, activity, faction_id, tier)
        select distinct on (id, ref) id, 'killmail', ref, ${day}, system, region, activity, faction, found.tier
        from jsonb_to_recordset(${tx.json(rows)}) as found (fingerprint text, ref text, system bigint, region bigint, activity text, faction bigint, tier int)
          join library_fit using (fingerprint)
        on conflict (fit_id, source, ref) do update set day = excluded.day, system_id = excluded.system_id, region_id = excluded.region_id,
          activity = excluded.activity, faction_id = excluded.faction_id, tier = excluded.tier, checked_at = now()`;
    }
    await tx`delete from npc_seen where day = ${day}`;
    await tx`
      insert into npc_seen (day, region_id, tier, faction_id, type_id, kills)
      select ${day}, region_id, tier, faction_id, type_id, kills
      from jsonb_to_recordset(${tx.json(npcs)}) as seen (region_id bigint, tier int, faction_id bigint, type_id bigint, kills int)`;
    await settle(tx);
    await tx`insert into library_day (day, count, loaded_at) values (${day}, ${count}, ${new Date(Date.now())})
      on conflict (day) do update set count = excluded.count, loaded_at = excluded.loaded_at`;
    return (
      await tx`delete from library_fit where id in (
        select id from library_fit where seen <= 1 order by last_seen, id
        limit greatest(0, (select count(*) from library_fit) - ${LIBRARY_LIMITS.fits}::int))`
    ).count;
  });
  if (pruned > 0) log('warn', 'library is full', { removed: pruned, most: LIBRARY_LIMITS.fits });
  // Without it a search has to look at the large rows, and gives up at its time limit when the library is full.
  await sql`vacuum (analyze) library_fit, library_sighting`;
}

/** `unless` says which loss of the fit, if there is one, keeps the row as it is. */
async function insertFits(tx: Query, fits: LibraryFit[], day: string, unless: ReturnType<typeof levels>): Promise<void> {
  for (const rows of portions(fits)) {
    await tx`
      insert into library_fit (fingerprint, ship_type_id, esf, parts, levels, dps, ehp, repair, speed, cap_stable, tank, fits_all5, mutated, build, seen, last_seen)
      select fingerprint, ship_type_id, esf, parts, ${levels(tx)}, dps, ehp, repair, speed, cap_stable, tank, fits_all5, mutated, build, 0, ${day}
      from ${records(tx, rows)}
      on conflict (fingerprint) do update set
        esf = excluded.esf, parts = excluded.parts, levels = excluded.levels, dps = excluded.dps, ehp = excluded.ehp,
        repair = excluded.repair, speed = excluded.speed, cap_stable = excluded.cap_stable, tank = excluded.tank,
        fits_all5 = excluded.fits_all5, mutated = excluded.mutated, build = excluded.build
      where not exists (select from library_sighting where fit_id = library_fit.id and source = 'killmail' and ${unless})`;
  }
}

/** The fits of this video in place of those it had until now. Throws 55P03 when the library is being filled for too long. */
export async function storeVideo(sql: Sql, video: string, fits: LibraryFit[]): Promise<void> {
  await sql.begin(async (tx) => {
    await lock(tx, LIBRARY_LIMITS.videoWaitMs);
    const before = await tx<{ id: string }[]>`delete from library_sighting where source = 'video' and ref = ${video} returning fit_id as id`;
    const [today] = await tx<{ day: string }[]>`select (now() at time zone 'utc')::date::text as day`;
    await insertFits(tx, fits, today!.day, tx`true`);
    const fingerprints = fits.map(({ fingerprint }) => fingerprint);
    await priceFits(tx, fingerprints);
    const now = await tx<{ id: string }[]>`
      insert into library_sighting (fit_id, source, ref, day)
      select id, 'video', ${video}, ${today!.day} from library_fit where fingerprint = any(${fingerprints}) returning fit_id as id`;
    await settle(tx, [...before, ...now].map(({ id }) => id));
    await tx`insert into library_video (id) values (${video}) on conflict (id) do update set checked_at = now()`;
  });
}

/**
 * Forgets videos nobody has asked for again, with their finds. YouTube allows 30 days, and the next run may come late. Without
 * a key they all go at once.
 */
export async function expireVideos(sql: Sql, now: Date): Promise<{ sightings: number; fits: number }> {
  const old = getConfig().youtube ? sql`checked_at < ${now}::timestamptz - make_interval(days => ${VIDEO_DAYS})` : sql`true`;
  if ((await sql`select from library_video where ${old} limit 1`).length === 0) return { sightings: 0, fits: 0 };
  return sql.begin(async (tx) => {
    await lock(tx, LIBRARY_LIMITS.cleanupWaitMs);
    await tx`delete from library_video where ${old}`;
    const gone = await tx<{ id: string }[]>`
      delete from library_sighting where source = 'video' and not exists (select from library_video where id = ref) returning fit_id as id`;
    return { sightings: gone.count, fits: await settle(tx, gone.map(({ id }) => id)) };
  });
}

/** Deletes finds older than 60 days and the fits that have none left. Gives how many of each. */
export async function expireLibrary(sql: Sql, now: Date): Promise<{ sightings: number; fits: number }> {
  return sql.begin(async (tx) => {
    const before = daysBefore(now.toISOString(), KEPT_DAYS);
    const [old] = await tx`select from library_sighting where day < ${before} union all select from library_day where day < ${before}
      union all select from npc_seen where day < ${before} limit 1`;
    if (!old) return { sightings: 0, fits: 0 };
    await lock(tx, LIBRARY_LIMITS.cleanupWaitMs);
    await tx`delete from library_day where day < ${before}`;
    await tx`delete from npc_seen where day < ${before}`;
    const { count: sightings } = await tx`delete from library_sighting where day < ${before}`;
    return { sightings, fits: await settle(tx) };
  });
}

/**
 * Two times the reader took too long or broke over these. That can lie in the computer, so they are tried again, but not
 * before each day: that would cost seconds every time.
 */
// shortcut: kept per process, a worker that starts again tries them at once
const stuckFits = new Map<string, { build: number; until: number }>();
const STUCK_PAUSE = 6 * 3_600_000;

/** Calculates every fit anew that is from other game data than the current. What is not readable any more goes. */
export async function recalculate(sql: Sql, signal: AbortSignal): Promise<void> {
  const sum = { fits: 0, removed: 0, later: 0 };
  // Asked for each time: the data can change again meanwhile.
  for (let build; (build = (await serverSde())?.buildNumber) !== undefined; ) {
    for (const [id, stuck] of stuckFits) if (stuck.build !== build || stuck.until <= Date.now()) stuckFits.delete(id);
    const old = await sql<{ id: string; esf: string; fingerprint: string }[]>`
      select id, esf, fingerprint from library_fit where build <> ${build} and id <> all(${[...stuckFits.keys()]}::uuid[]) order by id limit ${LIBRARY_LIMITS.portion}`;
    if (old.length === 0) break;
    const readThem = (them: { id: string; esf: string; fingerprint: string }[]) => readAll(them, ({ esf }) => readFit(esf, undefined, { library: true, statesAnew: true }), signal);
    const stuck = ({ refused }: { refused?: string }) => refused === 'TIMEOUT' || refused === 'CRASHED';
    const first = await readThem(old);
    const second = await readThem(first.filter(stuck).map(({ of }) => of));
    const read = [...first, ...second].filter((one) => !stuck(one));
    const left = second.filter(stuck).map(({ of }) => of.id);
    for (const id of left) stuckFits.set(id, { build, until: Date.now() + STUCK_PAUSE });
    // Other parts under the old names are another fit, and that one may be there already.
    const good = read.flatMap(({ of, row }) => (row && row.fingerprint === of.fingerprint ? [{ id: of.id, ...row }] : []));
    const kept = new Set([...left, ...good.map(({ id }) => id)]);
    const gone = old.flatMap(({ id }) => (kept.has(id) ? [] : [id]));
    await sql.begin(async (tx) => {
      await lock(tx);
      await tx`
        update library_fit set esf = new.esf, parts = new.parts, levels = ${levels(tx)}, dps = new.dps, ehp = new.ehp, repair = new.repair,
          speed = new.speed, cap_stable = new.cap_stable, tank = new.tank, fits_all5 = new.fits_all5, mutated = new.mutated, build = new.build
        from ${records(tx, good)} where library_fit.id = new.id`;
      await tx`delete from library_fit where id = any(${gone})`;
    });
    sum.fits += good.length;
    sum.removed += gone.length;
    sum.later += left.length;
  }
  // Like after a day.
  if (sum.fits + sum.removed > 0) await sql`vacuum (analyze) library_fit`;
  if (sum.fits + sum.removed + sum.later > 0) log('info', 'library recalculated', sum);
}

type Answered<T> = { of: T; row?: LibraryFit; refused?: string };

/** Reads them a few at a time, until the signal. Throws when the reader cannot work at all. */
export async function readAll<T>(all: T[], read: (one: T) => Promise<ReadFit>, signal: AbortSignal): Promise<Answered<T>[]> {
  const answers: Answered<T>[] = [];
  for (let start = 0; start < all.length; start += AT_ONCE) {
    signal.throwIfAborted();
    answers.push(...(await Promise.all(all.slice(start, start + AT_ONCE).map((of) => readOne(of, read)))));
  }
  return answers;
}

async function readOne<T>(of: T, read: (one: T) => Promise<ReadFit>): Promise<Answered<T>> {
  try {
    const fit = await read(of);
    // Without a part that this game data does not know it would be another fit.
    if (fit.missing.length > 0) return { of, refused: 'UNKNOWN_TYPE' };
    const row = rowOf(fit);
    // JSON has no other numbers, and one such fit would keep the whole day out.
    return [row.dps, row.ehp, row.repair, row.speed].every(Number.isFinite) ? { of, row } : { of, refused: 'NOT_FINITE' };
  } catch (error) {
    if (error instanceof FitImportError || (error instanceof ReaderError && error.code === 'CRASHED')) return { of, refused: error.code };
    throw error;
  }
}

function rowOf({ esf, shipTypeId, build, stats, library }: ReadFit) {
  const { fingerprint, parts, required, tank, mutated } = library!;
  const { dps, ehp, repair, speed, capStable } = coreOf(stats);
  return {
    fingerprint,
    ship_type_id: shipTypeId,
    esf,
    parts,
    required,
    dps,
    ehp,
    repair,
    speed,
    cap_stable: capStable,
    tank,
    fits_all5: stats.violations.length === 0,
    mutated,
    build,
  };
}

/**
 * One writer at a time, so that nobody deletes a fit another one is just finding again. Readers do not wait. Without
 * `waitMs` it waits as long as it takes: a day that is read already must not be lost. The cleanup comes again.
 */
export async function lock(tx: Query, waitMs = 0): Promise<void> {
  await tx`select set_config('lock_timeout', ${String(waitMs)}, true)`;
  await tx`lock table library_fit in share row exclusive mode`;
}

/** Counts the losses of each fit anew, or of these, and deletes the fits without any find. Gives how many those were. */
async function settle(tx: Query, ids?: string[]): Promise<number> {
  const these = (column: ReturnType<typeof levels>) => (ids ? tx`${column} = any(${ids}::uuid[])` : tx`true`);
  await tx`
    update library_fit set seen = found.seen, last_seen = found.last_seen
    from (
      select fit_id, (count(*) filter (where source = 'killmail'))::int as seen, max(day) as last_seen
      from library_sighting where ${these(tx`fit_id`)} group by fit_id
    ) as found
    where id = fit_id and (library_fit.seen, library_fit.last_seen) is distinct from (found.seen, found.last_seen)`;
  return (await tx`delete from library_fit where ${these(tx`id`)} and not exists (select from library_sighting where fit_id = id)`).count;
}

/** Of a row of `records`, see the migration. */
const levels = (tx: Query) => tx`array(select key::int * 8 + value::int from jsonb_each_text(new.required))`;

const records = (tx: Query, rows: (LibraryFit & { id?: string })[]) => tx`
  jsonb_to_recordset(${tx.json(rows)}) as new (id uuid, fingerprint text, ship_type_id bigint, esf text, parts jsonb, required jsonb,
    dps float8, ehp float8, repair float8, speed float8, cap_stable boolean, tank text, fits_all5 boolean, mutated boolean, build int)`;

function portions<T>(rows: T[]): T[][] {
  return Array.from({ length: Math.ceil(rows.length / LIBRARY_LIMITS.portion) }, (_, i) =>
    rows.slice(i * LIBRARY_LIMITS.portion, (i + 1) * LIBRARY_LIMITS.portion),
  );
}

/** In UTC, as zKillboard counts. */
export const yesterday = (): string => daysBefore(new Date(Date.now()).toISOString(), 1);

export function daysBefore(day: string, days: number): string {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}
