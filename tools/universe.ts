// Writes src/lib/server/library/universe.json anew from ESI, by hand and only after EVE got new places:
//   node tools/universe.ts [address of a fake EVE]
// About 10000 requests without a login, one after the other, so it takes more than half an hour. It can be stopped and
// started again at any time: what is known already lies in data/universe-cache.jsonl.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { isAbyss, PIRATES } from '../src/lib/library/activity.ts';
import { versionFor } from '../src/lib/server/esi.ts';
import { request } from '../src/lib/server/http.ts';

const FILE = 'src/lib/server/library/universe.json';
const CACHE = 'data/universe-cache.jsonl';
const MAX_ERRORS = 20;

type Options = { base: URL; cache: string; /** From the start of one request to that of the next. */ apartMs?: number };
export type Universe = Awaited<ReturnType<typeof fetchUniverse>>;

const id = z.int().positive();
const name = z.string().min(1);

export async function fetchUniverse({ base, cache, apartMs = 200 }: Options) {
  const known = readCache(cache);
  mkdirSync(dirname(cache), { recursive: true });
  let errors = 0;
  let last = -Infinity;

  /** Asks until there is an answer. Only what the schema leaves of it is kept. */
  async function get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    // With the host, so that places of a fake never get among the real ones.
    const url = new URL(path, base).href;
    if (known.has(url)) return schema.parse(known.get(url));
    for (;;) {
      await sleep(Math.max(0, last + apartMs - performance.now()));
      last = performance.now();
      let reason: string;
      try {
        // The contact of ESI_CONTACT is for the app.
        const headers = { accept: 'application/json', 'user-agent': 'universe-list/1.0', 'x-compatibility-date': versionFor(path) };
        const response = await request(base, path, { headers });
        if (response.status === 420 || response.status === 429) throw new Stop(`EVE asks for a pause (${response.status}). Go on in an hour at the earliest.`);
        const answer = schema.safeParse(response.ok ? await response.json().catch(() => undefined) : undefined);
        if (answer.success) {
          // The line break comes first: after a crash the last line can be broken.
          appendFileSync(cache, `\n${JSON.stringify([url, answer.data])}`);
          known.set(url, answer.data);
          if (known.size % 500 === 0) console.log(`${known.size} answers`);
          return answer.data;
        }
        reason = `status ${response.status}`;
      } catch (error) {
        if (error instanceof Stop) throw error;
        reason = (error as Error).message;
      }
      if (++errors >= MAX_ERRORS) throw new Stop(`Stopped after ${errors} errors, the last one at ${path}: ${reason}`);
    }
  }

  const factions = await get('/universe/factions', z.array(z.object({ faction_id: id, name, corporation_id: id.optional(), militia_corporation_id: id.optional() })));
  const pirates = PIRATES.map((pirate) => {
    const [found, ...more] = factions.filter((faction) => faction.name.includes(pirate));
    if (!found || more.length > 0) throw new Stop(`EVE has not exactly one faction for ${pirate}`);
    return found;
  });
  const systems: [id: number, name: string, regionId: number, security: number][] = [];
  for (const constellation of await get('/universe/constellations', z.array(id))) {
    const { region_id, systems: within } = await get(`/universe/constellations/${constellation}`, z.object({ region_id: id, systems: z.array(id) }));
    for (const system of within) {
      if (isAbyss(system)) continue;
      const { name: called, security_status } = await get(`/universe/systems/${system}`, z.object({ name, security_status: z.number() }));
      systems.push([system, called, region_id, asShown(security_status)]);
    }
  }
  const regions: [id: number, name: string][] = [];
  for (const region of new Set(systems.map((system) => system[2]))) {
    regions.push([region, (await get(`/universe/regions/${region}`, z.object({ name }))).name]);
  }
  const byId = (a: [number, ...unknown[]], b: [number, ...unknown[]]) => a[0] - b[0];
  return {
    systems: systems.sort(byId),
    regions: regions.sort(byId),
    factions: factions.map((faction): [id: number, name: string] => [faction.faction_id, faction.name]).sort(byId),
    pirates: pirates.map(({ faction_id }) => faction_id).sort((a, b) => a - b),
    // Many of their NPCs are on killmails with the corporation and without the faction.
    pirateCorporations: pirates
      .flatMap(({ faction_id, corporation_id, militia_corporation_id }) =>
        [corporation_id, militia_corporation_id].flatMap((corporation): [id: number, factionId: number][] => (corporation ? [[corporation, faction_id]] : [])),
      )
      .sort(byId),
  };
}

class Stop extends Error {
  override name = 'Stop';
}

/** With one decimal. The game shows everything above 0.0 as 0.1 at least. */
const asShown = (security: number) => (security > 0 && security < 0.05 ? 0.1 : Math.round(security * 10) / 10 || 0);

function readCache(file: string): Map<string, unknown> {
  const known = new Map<string, unknown>();
  for (const line of existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []) {
    try {
      const [url, answer] = JSON.parse(line) as [string, unknown];
      known.set(url, answer);
    } catch {
      // Broken off, so it is asked for again.
    }
  }
  return known;
}

/** One line per entry, so that a new run gives a small diff. */
export function write(universe: Universe, file: string, cache: string): void {
  const lists = Object.entries(universe).map(([key, rows]) => `${JSON.stringify(key)}: [\n${rows.map((row) => JSON.stringify(row)).join(',\n')}\n]`);
  writeFileSync(file, `{\n${lists.join(',\n')}\n}\n`);
  rmSync(cache);
}

if (import.meta.main) {
  try {
    const universe = await fetchUniverse({ base: new URL(process.argv[2] ?? 'https://esi.evetech.net'), cache: CACHE });
    write(universe, FILE, CACHE);
    console.log(`${FILE}: ${Object.entries(universe).map(([key, rows]) => `${rows.length} ${key}`).join(', ')}`);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
