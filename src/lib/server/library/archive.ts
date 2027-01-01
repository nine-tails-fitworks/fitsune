// Reads the day archives of zKillboard into the library. The only place that asks its archive for anything, see kill.ts for single killmails.
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { Sde } from '@eveshipfit/sde-loader';
import { getConfig } from '../config.ts';
import type { Sql } from '../db.ts';
import { readPasted, ReaderError } from '../fits/reader.ts';
import { serverSde } from '../fits/ships.ts';
import { request, retryAfterMs } from '../http.ts';
import { errorCode, log } from '../log.ts';
import { takesCharge } from '../../bench/edit.ts';
import { activityOf, type Attacker } from '../../library/activity.ts';
import { countNpcs, pirateBehind, withFaction } from './npcs.ts';
import { pirates, regionOf } from './places.ts';
import { daysBefore, readAll, recalculate, storeDay, WANTED_DAYS, yesterday, type LibraryFit, type Sighting } from './store.ts';
import { dueDays, keepPlan, lastWish, planOf } from './work.ts';

/** Tests change these. */
export const ARCHIVE_LIMITS = { maxBytes: 100 * 1024 * 1024, totalsBytes: 1024 * 1024, timeoutMs: 120_000, apartMs: 10_000, askMs: 2000 };
const HOUR = 3_600_000;
/** For a day that cannot be read. */
const FAILED_PAUSE = 6 * HOUR;
/** New game data are looked for this often, and it is tried this soon again without any. */
const LOOK_PAUSE = 10 * 60_000;
/** Nothing is asked for so long when zKillboard does not answer. Whoever asks for days ends it. */
// shortcut: always the same, growing when it fails for days on end and zKillboard minds
const SILENT_PAUSE = 10 * 60_000;

export const SHIP = 6;
/** Capsules, shuttles and the free ships for beginners. */
const NOT_FITTED = new Set([29, 31, 237]);
/** The flags of low, medium and high slots. A charge has the flag of its module. */
export const isModuleSlot = (flag: number) => flag >= 11 && flag <= 34;
export const MIN_MODULES = 3;
/** Far more than any real loss has. Without a limit one killmail could hold up the worker. */
const MAX_ITEMS = 5000;

export const id = z.int().positive();
/** Of who shot, no more than this gets out of here. */
const attackerSchema = z
  .object({ character_id: z.int().optional(), corporation_id: z.int().optional(), faction_id: z.int().optional(), ship_type_id: z.int().optional() })
  .transform(({ character_id, ship_type_id, ...whose }): Attacker => ({
    // Player corporations have higher numbers than those of NPCs. A citadel names only its corporation.
    player: character_id !== undefined || (whose.corporation_id ?? 0) >= 2_000_000,
    typeId: ship_type_id ?? null,
    factionId: pirateBehind(whose),
  }));
/** The ship and what was in it. */
export const lostSchema = z.object({
  ship_type_id: id,
  items: z
    .array(z.object({ flag: z.int(), item_type_id: id, quantity_destroyed: z.int().optional(), quantity_dropped: z.int().optional() }))
    .max(MAX_ITEMS)
    .default([]),
});
const killmailSchema = z.object({
  killmail_id: id,
  killmail_time: z.iso.datetime(),
  solar_system_id: id,
  // Null for one of an odd form. The others still say what happened.
  attackers: z.array(attackerSchema.nullable().catch(null)).default([]),
  victim: lostSchema.extend({ character_id: id.optional() }),
});
type Killmail = z.infer<typeof killmailSchema>;

class ArchiveError extends Error {
  override name = 'ArchiveError';
  /** So long nothing at all is to be asked. Without it only this one file is unusable. */
  pauseMs: number | undefined;
  /** zKillboard has asked for the pause itself. */
  isAsked: boolean;
  constructor(message: string, pauseMs?: number, isAsked = false) {
    super(message);
    this.pauseMs = pauseMs;
    this.isAsked = isAsked;
  }
}
/** Other messages, such as those of the database, can quote values. */
const reasonOf = (error: unknown) => (error instanceof ArchiveError ? error.message : errorCode(error));

async function load(sql: Sql, path: string, maxBytes: number, signal: AbortSignal): Promise<unknown> {
  const { zkill } = getConfig();
  if (!zkill) throw new ArchiveError('ZKILL_CONTACT is not set');
  const { timeoutMs, apartMs } = ARCHIVE_LIMITS;
  // By the clock of the database, also across a restart.
  const [last] = await sql<{ ago: number }[]>`select extract(epoch from now() - asked_at)::float8 * 1000 as ago from library_archive where asked_at is not null`;
  await sleep(last ? Math.min(Math.max(0, apartMs - last.ago), apartMs) : 0, undefined, { signal });
  const asked = () => sql`insert into library_archive (asked_at) values (now()) on conflict (one_row) do update set asked_at = excluded.asked_at`;
  await asked();
  let response: Response;
  try {
    response = await request(zkill.archive, path, { headers: { 'user-agent': zkill.userAgent, 'accept-encoding': 'gzip' }, timeoutMs, maxBytes, signal });
  } catch (error) {
    signal.throwIfAborted();
    const { message, cause } = error as Error & { cause?: { code?: string } };
    throw new ArchiveError(message, cause?.code === 'ANSWER_TOO_LARGE' ? undefined : SILENT_PAUSE);
  } finally {
    await asked();
  }
  if (response.status === 429 || (response.status === 503 && response.headers.has('retry-after'))) {
    // Without a time it is a block of this address, perhaps for another program behind it. Asking every minute would keep it up.
    throw new ArchiveError('zKillboard asks for a pause', response.headers.has('retry-after') ? retryAfterMs(response) : SILENT_PAUSE, true);
  }
  if (response.status === 404) throw new ArchiveError('The archive has no such file');
  if (!response.ok) throw new ArchiveError(`zKillboard answered with status ${response.status}`, SILENT_PAUSE);
  return response.json().catch(() => {
    throw new ArchiveError('The file is not JSON');
  });
}

const totalsSchema = z.record(z.string().regex(/^\d{8}$/), z.int().min(0));

/** How many killmails each day has, by days like 2026-12-24. */
async function loadTotals(sql: Sql, signal: AbortSignal): Promise<Record<string, number>> {
  const totals = totalsSchema.safeParse(
    await load(sql, '/history/totals.json', ARCHIVE_LIMITS.totalsBytes, signal).catch((error: unknown) => {
      // Without them no day can be asked for either.
      throw error instanceof ArchiveError ? new ArchiveError(error.message, error.pauseMs ?? SILENT_PAUSE, error.isAsked) : error;
    }),
  );
  if (!totals.success) throw new ArchiveError('The totals have another form', SILENT_PAUSE);
  // Older ones are never wanted, and there are thousands.
  const since = daysBefore(new Date(Date.now()).toISOString(), WANTED_DAYS);
  const days = Object.entries(totals.data).map(([day, count]) => [day.replace(/^(....)(..)/, '$1-$2-'), count] as const);
  return Object.fromEntries(days.filter(([day]) => day >= since));
}

/**
 * Puts the fits of one day, such as 2026-12-24, into the library, all of them or none. `count` is the number the archive
 * names for the day. Of the killmails some are neither used nor refused: ships without a fit, and the same fit lost once
 * more by the same pilot.
 */
export async function loadDay(sql: Sql, day: string, count: number, signal: AbortSignal): Promise<{ killmails: number; used: number; refused: number }> {
  const sde = await serverSde();
  if (!sde) throw new ReaderError('NO_DATA');
  const all = z.record(z.string(), z.unknown()).safeParse(await load(sql, `/history/raw/${day.replaceAll('-', '')}.json`, ARCHIVE_LIMITS.maxBytes, signal));
  if (!all.success) throw new ArchiveError('The day has another form');

  const reasons: Record<string, number> = {};
  const refuse = (reason: string) => (reasons[reason] = (reasons[reason] ?? 0) + 1);
  const given = Object.values(all.data);
  if (given.length !== count) log('warn', 'library day has another number', { day, killmails: given.length, expected: count });
  const usable = given.flatMap((one) => {
    const parsed = killmailSchema.safeParse(one);
    if (!parsed.success) refuse('BROKEN');
    else if (parsed.data.killmail_time.slice(0, 10) !== day) refuse('OTHER_DAY');
    else return [{ ...parsed.data, ...circumstances(parsed.data, sde) }];
    return [];
  });
  const killmails = usable.filter((killmail) => hasFit(killmail, sde));
  // Newest first: the first one of a fit gives its charges, drones and cargo.
  killmails.sort((a, b) => b.killmail_id - a.killmail_id);

  const fits = new Map<string, LibraryFit>();
  const sightings: Sighting[] = [];
  // Whose ships they were stays in here.
  const counted = new Set<string>();
  for (const { of, row, refused } of await readAll(killmails, (killmail) => readPasted(cut(killmail.victim, sde), { library: true }), signal)) {
    if (!row) {
      refuse(refused!);
      continue;
    }
    const { killmail_id, solar_system_id: system, victim, activity, factionId: faction, tier } = of;
    const once = `${victim.character_id ?? `nobody ${killmail_id}`} ${row.fingerprint}`;
    if (counted.has(once)) continue;
    counted.add(once);
    if (!fits.has(row.fingerprint)) fits.set(row.fingerprint, row);
    sightings.push({ fingerprint: row.fingerprint, ref: String(killmail_id), system, region: regionOf(system), activity, faction, tier });
  }
  // Most likely the archive has another form now, and the day would count as done.
  if (sightings.length === 0) throw new ArchiveError('The day has no usable killmail');
  signal.throwIfAborted();
  await storeDay(sql, day, count, [...fits.values()], sightings, countNpcs(usable, sde));
  const refused = Object.values(reasons).reduce((sum, n) => sum + n, 0);
  const result = { killmails: given.length, used: sightings.length, refused };
  log('info', 'library day', { day, ...result, fits: fits.size, reasons, oddAttackers: usable.reduce((sum, one) => sum + one.oddAttackers, 0) });
  return result;
}

/** What the ship was lost at, and to whom. */
function circumstances({ solar_system_id: systemId, attackers: named, victim }: Killmail, sde: Sde) {
  const attackers = named.flatMap((attacker) => (attacker ? [withFaction(attacker, sde)] : []));
  const cargo = victim.items.flatMap(({ flag, item_type_id }) => (flag === CARGO_HOLD ? [item_type_id] : []));
  return { systemId, attackers, oddAttackers: named.length - attackers.length, ...activityOf({ systemId, cargo, attackers }, { sde, pirates }) };
}

/** A ship the game data do not know yet goes on to the reader, which refuses it by its reason. */
function hasFit({ victim }: Killmail, sde: Sde): boolean {
  const ship = sde.type(victim.ship_type_id);
  if (ship && (ship.categoryId !== SHIP || NOT_FITTED.has(ship.groupId))) return false;
  return new Set(victim.items.map(({ flag }) => flag).filter(isModuleSlot)).size >= MIN_MODULES;
}

/** Modules, rigs, subsystems, drones and fighters. */
const isFitted = (flag: number) => isModuleSlot(flag) || flag === 87 || (flag >= 92 && flag <= 99) || (flag >= 125 && flag <= 132) || (flag >= 158 && flag <= 163);
const CARGO_HOLD = 5;

/**
 * Ship and items only, and of the hold only charges a module of this fit loads: the rest is mostly loot. The engine wants a
 * number, and names the fit after it, but which one it was is nobody's business in the library.
 */
export function cut({ ship_type_id, items }: z.infer<typeof lostSchema>, sde: Sde, killId = 0): string {
  const modules = items.flatMap(({ flag, item_type_id }) => (isModuleSlot(flag) ? (sde.type(item_type_id) ?? []) : []));
  const isAmmunition = (typeId: number) => modules.some((module) => takesCharge(module, sde.type(typeId)));
  const kept = items.filter(({ flag, item_type_id }) => isFitted(flag) || (flag === CARGO_HOLD && isAmmunition(item_type_id)));
  return JSON.stringify({ killmail_id: killId, victim: { ship_type_id, items: kept } });
}

/** One step of the work: new values after new game data, then at most one day that is wanted. Gives the pause until the next step. */
export async function runLibrary(sql: Sql, signal: AbortSignal): Promise<number> {
  try {
    if (!(await serverSde())) return LOOK_PAUSE;
    await recalculate(sql, signal);
    if (!getConfig().zkill) return LOOK_PAUSE;
    const now = Date.now();
    const last = yesterday();
    const plan = await planOf(sql, last);
    await keepPlan(sql, plan);
    if (plan.wantedFrom === null && plan.keptFrom === null) return LOOK_PAUSE;
    if (plan.paused !== null && plan.paused > 0) return Math.min(plan.paused, LOOK_PAUSE);
    const silent = Math.max(plan.resting.all ?? 0, plan.resting.totals ?? 0) - now;
    if (silent > 0) return Math.min(silent, LOOK_PAUSE);
    let { totals, totalsAt } = plan;
    // They change all day long. Once a day is enough, but the day that has just ended can come late.
    if (!totals || !totalsAt || dayOf(totalsAt) <= last || (!totals[last] && now >= totalsAt.getTime() + HOUR)) {
      // Rests from the start, as a day does.
      await sql`update library_archive set resting = resting || ${sql.json({ totals: now + SILENT_PAUSE })}`;
      try {
        totals = await loadTotals(sql, signal);
      } finally {
        await sql`update library_archive set resting = resting - 'totals'`;
      }
      totalsAt = new Date(now);
      await sql`update library_archive set totals = ${sql.json(totals)}, totals_at = ${totalsAt}`;
    }
    // Of the day they were asked for on there was only a part.
    const day = dueDays(plan, totals, dayOf(totalsAt)).find((one) => (plan.resting[one] ?? 0) <= now);
    if (!day) return LOOK_PAUSE;
    await readDay(sql, day, { totals, last, restUntil: now + FAILED_PAUSE }, signal);
    return 0;
  } catch (error) {
    if (signal.aborted) return 0;
    if (!(error instanceof ArchiveError && error.pauseMs)) throw error;
    const until = Date.now() + error.pauseMs;
    await (error.isAsked ? sql`update library_archive set paused_until = ${new Date(until)}` : sql`update library_archive set resting = resting || ${sql.json({ all: until })}`);
    log('warn', 'library paused', { reason: error.message, seconds: error.pauseMs / 1000 });
    return Math.min(error.pauseMs, LOOK_PAUSE);
  }
}

/** The file of a day is large. When it does not come, the other days have their turn first. */
const SILENT_DAY_PAUSE = HOUR;
const dayOf = (at: Date) => at.toISOString().slice(0, 10);

/**
 * The day rests from the start, so that a worker that dies over it does not ask for it again and again. It is given up as
 * soon as nobody wants it any more.
 */
async function readDay(sql: Sql, day: string, { totals, last, restUntil }: { totals: Record<string, number>; last: string; restUntil: number }, signal: AbortSignal): Promise<void> {
  const start = performance.now();
  const unwanted = new AbortController();
  const looking = setInterval(() => {
    // What the database does not answer now it answers the next time.
    planOf(sql, last).then((plan) => dueDays(plan, totals, daysBefore(last, -1)).includes(day) || unwanted.abort(), () => {});
  }, ARCHIVE_LIMITS.askMs);
  const free = () => sql`update library_archive set resting = resting - ${day}::text, reading = null`;
  await sql`update library_archive set resting = resting || ${sql.json({ [day]: restUntil })}, reading = ${day}`;
  try {
    await loadDay(sql, day, totals[day]!, AbortSignal.any([signal, unwanted.signal]));
    await free();
    await sql`update library_archive set day_seconds = ${Math.ceil((performance.now() - start) / 1000)}`;
  } catch (error) {
    const isSilent = error instanceof ArchiveError && error.pauseMs !== undefined;
    if (signal.aborted || unwanted.signal.aborted || isSilent) {
      await free();
      if (unwanted.signal.aborted && !signal.aborted) return log('info', 'library day given up', { day });
      if (isSilent && !error.isAsked && !signal.aborted) await sql`update library_archive set resting = resting || ${sql.json({ [day]: Date.now() + SILENT_DAY_PAUSE })}`;
      throw error;
    }
    await sql`update library_archive set reading = null`;
    log('error', 'library day failed', { day, reason: reasonOf(error) });
  } finally {
    clearInterval(looking);
  }
}

/** Ends early when somebody has asked for something since `wish`. */
export async function untilWish(sql: Sql, wish: string, pauseMs: number, signal: AbortSignal): Promise<void> {
  const until = Date.now() + pauseMs;
  while (!signal.aborted && Date.now() < until) {
    await sleep(Math.min(ARCHIVE_LIMITS.askMs, until - Date.now()), undefined, { signal }).catch(() => {});
    if (!signal.aborted && (await lastWish(sql)) !== wish) return;
  }
}
