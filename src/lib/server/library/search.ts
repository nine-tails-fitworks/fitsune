// Finds fits of the library by what PostgreSQL has of them: their values with all skills at V and how they were lost.
import type { Activity } from '../../library/activity.ts';
import { bounds, RANGES, sortBy, sortRises, type Column, type Filter, type Ranged } from '../../library/filter.ts';
import type { Part } from '../../market/parts.ts';
import type { SkillLevels } from '../../sim/skills.ts';
import { getConfig } from '../config.ts';
import type { Query, Sql } from '../db.ts';
import { serverSde } from '../fits/ships.ts';
import { places } from '../places.ts';
import { PRICE_DAYS } from './estimate.ts';

export type Hit = {
  id: string;
  ship: number;
  esf: string;
  parts: Part[];
  /** With all skills at V. */
  stats: { dps: number; ehp: number; repair: number; speed: number; capStable: boolean };
  tank: 'shield' | 'armor' | 'hull';
  /** An estimate in ISK. Null when a part has none. */
  price: number | null;
  /** How often it was lost and how. In a search for an activity or a place only such losses count. */
  seen: number;
  lastSeen: string;
  /** The most frequent one. `isMostly`: more than half of them had it. */
  activity: Activity;
  isMostly: boolean;
  /** Where more than half of the losses of this activity were, or null. */
  region: number | null;
  tier: number | null;
  mutated: boolean;
  fitsAll5: boolean;
  /** The values are from older game data. */
  outdated: boolean;
  /** The newest loss, or a video when nobody has seen it lost. */
  source: { kind: 'killmail' | 'video'; ref: string };
  /** A video at YouTube that has it in its description. Whoever shows the fit has to name and link it. */
  video: string | null;
};

/** `stockMs` is for the search for fits of which the account has every part. */
// shortcut: that one unpacks the parts of every fit, 2.6 to 3.3 s with 290,000 fits and a stock of everything, 1.9 s of it
// only for the unpacking. The types of each fit in a column of their own when more fits or more players come
export const SEARCH_LIMITS = { timeoutMs: 2000, stockMs: 4000, counted: 10_000 };
/** So long a search waits for its turn. */
const WAIT_MS = 1000;
/** The category of EVE. */
const SHIP = 6;
/** Each holds one of the 4 connections for reading, and the other pages need some, too. */
const searches = places(2);
/** One search of a visitor runs and one waits: `newer` ends the wait of the one before. */
const visitors = new Map<string, { line: ReturnType<typeof places>; users: number; newer?: AbortController }>();
/** For tests. */
export const visitorsNow = (): number => visitors.size;

export class SearchTooSlow extends Error {
  override name = 'SearchTooSlow';
}
/** Too many others search, or this visitor has asked for something else meanwhile. */
export class SearchWithoutTurn extends Error {
  override name = 'SearchWithoutTurn';
}

/** What the hits are sorted by when the column is not called the same. What an account has of the parts only the page knows, and only of the hits it shows. */
const SORTED: { [column in Column]?: string } = { ship: 'place', fly: 'fits_all5', cap: 'cap_stable', owned: 'seen' };

/**
 * The first of the hits by `filter.sort`, equal ones by how often they were lost. `total` stops at 10,000, and `atLeast` says so. Throws SearchTooSlow or SearchWithoutTurn.
 * `since` leaves out the losses before this day. A find from a video has no day and stays. `skills` leaves out what needs more than these. `owned` is how many the
 * account has of each type: without it the filters for the hull and for all parts do nothing. `who` is the account or the
 * address that asks, and `left` aborts when nobody waits for the answer any more.
 */
// shortcut: with skills it reads the large rows, about 0.7 s with 290,000 fits. An index with the levels when many ask so
export async function searchLibrary(
  sql: Sql,
  filter: Filter,
  { limit, since, skills, owned, who, left }: { limit: number; since?: string; skills?: SkillLevels; owned?: Map<number, number>; who?: string; left?: AbortSignal },
): Promise<{ total: number; atLeast: boolean; hits: Hit[] }> {
  // Grouped as it is written here PostgreSQL knows how many fits there are. From a union it guesses 200, and 30 days take 2 s instead of 0.25 s.
  const place = sql`${placeOf(sql, filter)} ${since === undefined ? sql`` : sql`and (day >= ${since} ${getConfig().youtube ? sql`or source = 'video')` : sql`and source = 'killmail')`}`}`;
  const isPlaced = since !== undefined || [filter.activity, filter.region, filter.faction, filter.tier].some((value) => value !== undefined);
  // `placed.seen` in the filter for all parts makes PostgreSQL unpack only the parts of the fits that are left.
  const ships = filter.group === undefined ? null : ((await serverSde())?.typesInGroup(filter.group).map(({ id }) => id) ?? []);
  const { ship, tank, cap, price, priceMin, sort } = filter;
  const by = SORTED[sortBy(sort)] ?? sortBy(sort);
  const isPriced = price !== undefined || priceMin !== undefined || by === 'price';
  const seen = isPlaced ? sql`placed.seen` : sql`fit.seen`;
  const within = (Object.keys(RANGES) as Ranged[]).map((name) => {
    const [low, high] = RANGES[name];
    const [from, to] = bounds(name, filter[low], filter[high]);
    const value = name === 'seen' ? seen : sql`${sql(name)}`;
    const ends = sql`${from === undefined ? sql`true` : sql`${value} >= ${from}::float8`} and ${to === undefined ? sql`true` : sql`${value} < ${to}::float8`}`;
    // Of two ends for a count PostgreSQL guesses that 0.5% are left, and 30 days take 2.2 s instead of 0.9 s. Of what is inside coalesce it guesses half.
    return name === 'seen' && isPlaced ? sql`and coalesce(${ends}, false)` : sql`and ${ends}`;
  });
  const matching = sql`
    select fit.id, ${seen} as seen ${by === 'seen' ? sql`` : sql`, ${sql(by)}`}
    from library_fit as fit
      ${isPlaced ? sql`join (select fit_id, (count(*) filter (where source = 'killmail'))::int as seen from library_sighting where ${place} group by fit_id) as placed on placed.fit_id = fit.id` : sql``}
      ${isPriced ? sql`left join ${freshPrices(sql)} on library_price.fit_id = fit.id` : sql``}
      ${by === 'place' ? sql`left join unnest(${await shipsByName()}::bigint[]) with ordinality as named (type, place) on type = ship_type_id` : sql``}
    where ${withVideos(sql)}
      ${ship === undefined ? sql`` : sql`and ship_type_id = ${ship}`}
      ${ships === null ? sql`` : sql`and ship_type_id = any(${ships})`}
      ${tank === undefined ? sql`` : sql`and tank = ${tank}`}
      ${cap === undefined ? sql`` : sql`and cap_stable = ${cap === 'stable'}`}
      ${within}
      ${skills === undefined ? sql`` : sql`and not exists (select from unnest(levels) as needed where needed <> all(${reached(skills)}::int[]))`}
      ${filter.fly && !skills ? sql`and fits_all5` : sql``}
      ${owned && (filter.hull || filter.owned) ? sql`and ship_type_id = any(${[...owned.keys()]}::bigint[])` : sql``}
      ${owned && filter.owned ? sql`and not exists (
        select from jsonb_to_recordset(parts) as part (type bigint, quantity bigint, worn boolean, unbuyable text)
        where ${isPlaced ? sql`placed.seen is not null and` : sql``} worn is not true and (unbuyable = 'mutated' or quantity > coalesce((${sql.json(Object.fromEntries(owned))}::jsonb ->> type::text)::float8, 0)))` : sql``}`;
  // Without a price it is last in both directions.
  const order = sql`${sql(by)} ${sortRises(sort) ? sql`` : sql`desc`} ${by === 'price' || by === 'place' ? sql`nulls last` : sql``} ${by === 'seen' ? sql`` : sql`, seen desc`}, id`;
  try {
    return await inTurn(who, left, () => sql.begin('read only', async (tx) => {
      // A plan for this filter each time: one for all of them takes twice as long.
      await tx`select set_config('statement_timeout', ${String(owned && filter.owned ? SEARCH_LIMITS.stockMs : SEARCH_LIMITS.timeoutMs)}, true), set_config('jit', 'off', true),
        set_config('work_mem', '32MB', true), set_config('plan_cache_mode', 'force_custom_plan', true)`;
      // What is dear to find is kept for the second look at it. Anything else stops early each time.
      const [found] = await tx<{ total: number; ids: string[] }[]>`
        with matching as ${isPlaced || skills || (owned && filter.owned) || isPriced || by === 'place' ? tx`materialized` : tx`not materialized`} (${matching}),
          best as materialized (select * from matching order by ${order} limit ${limit})
        select array(select id from best order by ${order}) as ids,
          case when (select count(*) from best) < ${limit} then (select count(*) from best)
            else (select count(*) from (select from matching limit ${SEARCH_LIMITS.counted + 1}) as counted) end::int as total`;
      const { total, ids } = found!;
      const hits = await readHits(tx, ids, place);
      return { total: Math.min(total, SEARCH_LIMITS.counted), atLeast: total > SEARCH_LIMITS.counted, hits };
    }));
  } catch (error) {
    // Cancelled by the time limit.
    if ((error as { code?: unknown }).code === '57014') throw new SearchTooSlow();
    throw error;
  }
}

async function inTurn<T>(who: string | undefined, left: AbortSignal | undefined, search: () => Promise<T>): Promise<T> {
  const until = performance.now() + WAIT_MS;
  const newer = new AbortController();
  const gone = left ? AbortSignal.any([newer.signal, left]) : newer.signal;
  const enter = async (line: ReturnType<typeof places>) => {
    if (!(await line.take(gone, Math.max(0, Math.ceil(until - performance.now()))))) throw new SearchWithoutTurn();
  };
  const own = who === undefined ? undefined : (visitors.get(who) ?? { line: places(1), users: 0 });
  const started = async () => {
    await enter(searches);
    try {
      // It runs, so nothing takes its place any more.
      if (own?.newer === newer) own.newer = undefined;
      return await search();
    } finally {
      searches.leave();
    }
  };
  if (own) {
    own.users++;
    own.newer?.abort();
    own.newer = newer;
    visitors.set(who!, own);
  }
  try {
    if (own) await enter(own.line);
    try {
      return await started();
    } finally {
      own?.line.leave();
    }
  } finally {
    if (own && --own.users === 0) visitors.delete(who!);
  }
}

/** Null when it is not there, perhaps not any more. */
export async function libraryFit(sql: Sql, id: string): Promise<Hit | null> {
  const [hit] = await readHits(sql, [id], sql`true`);
  return hit ?? null;
}

/** The fits that were found in the description of this video. */
export async function videoFits(sql: Sql, video: string): Promise<Hit[]> {
  const found = await sql<{ id: string }[]>`select fit_id as id from library_sighting where source = 'video' and ref = ${video} order by fit_id`;
  return readHits(sql, found.map(({ id }) => id), sql`true`);
}

/** Every level a pilot has, in the form of the column `levels`. */
const reached = (skills: SkillLevels) => Object.entries(skills).flatMap(([id, level]) => Array.from({ length: level }, (_, i) => Number(id) * 8 + i + 1));

/** As the page sorts names. */
const shipsByName = async () => ((await serverSde())?.typesInCategory(SHIP) ?? []).toSorted((a, b) => a.name.localeCompare(b.name, 'en')).map(({ id }) => id);

const freshPrices = (sql: Query) => sql`(select * from library_price where priced_at > now() - make_interval(days => ${PRICE_DAYS})) as library_price`;

const placeOf = (sql: Query, { activity, region, faction, tier }: Partial<Filter>) => sql`true
  ${activity === undefined ? sql`` : sql`and activity = ${activity}`}
  ${region === undefined ? sql`` : sql`and region_id = ${region}`}
  ${faction === undefined ? sql`` : sql`and faction_id = ${faction}`}
  ${tier === undefined ? sql`` : sql`and tier = ${tier}`}`;

/** Without a key what only videos have shown is not there, also before the cleanup has deleted it. */
const withVideos = (sql: Query) => (getConfig().youtube ? sql`true` : sql`fit.seen > 0`);

type Fragment = ReturnType<typeof placeOf>;
type Row = Omit<Hit, 'stats' | 'source' | 'outdated'> & Hit['stats'] & { build: number; kind: Hit['source']['kind']; ref: string };

/** The value that more than half of the losses of the activity have. */
const mostly = (sql: Query, column: Fragment, place: Fragment) => sql`
  select value from (
    select ${column} as value, count(*) as times, sum(count(*)) over () as total
    from library_sighting where fit_id = id and activity = lost.activity and ${place} group by ${column}
  ) as counted where times * 2 > total`;

/** In the order of the ids. `place` says which losses count. */
async function readHits(sql: Query, ids: string[], place: Fragment): Promise<Hit[]> {
  const rows = await sql<Row[]>`
    select id, ship_type_id as ship, esf, parts, dps, ehp, repair, speed, cap_stable as "capStable", tank, price, mutated, fits_all5 as "fitsAll5", build,
      lost.seen, lost.last_seen as "lastSeen", lost.kind, lost.ref, coalesce(lost.activity, 'other') as activity, coalesce(alike.count * 2 > lost.count, true) as "isMostly", region, tier,
      (select ref from library_sighting where fit_id = id and source = 'video' order by day desc, ref limit 1) as video
    from unnest(${ids}::uuid[]) with ordinality as found (id, rank) join library_fit as fit using (id)
      left join ${freshPrices(sql)} on library_price.fit_id = id
      cross join lateral (
        select (count(*) filter (where source = 'killmail'))::int as seen, coalesce(max(day) filter (where source = 'killmail'), max(day))::text as last_seen,
          count(activity) as count, mode() within group (order by activity) as activity,
          (array_agg(ref order by source, day desc, length(ref) desc, ref desc))[1] as ref, min(source) as kind
        from library_sighting where fit_id = id and ${place}
      ) as lost
      cross join lateral (select count(*) as count from library_sighting where fit_id = id and activity = lost.activity and ${place}) as alike
      left join lateral (${mostly(sql, sql`region_id`, place)}) as most_region (region) on true
      left join lateral (${mostly(sql, sql`tier`, place)}) as most_tier (tier) on true
    where ${withVideos(sql)}
    order by found.rank`;
  const build = (await serverSde())?.buildNumber;
  const isOn = getConfig().youtube !== null;
  return rows.map(({ dps, ehp, repair, speed, capStable, build: from, kind, ref, ...row }) => ({
    ...row,
    stats: { dps, ehp, repair, speed, capStable },
    outdated: build !== undefined && from !== build,
    source: { kind, ref },
    video: isOn ? row.video : null,
  }));
}
