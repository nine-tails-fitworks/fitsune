// Many players at once against the built app, with a database and a fake EVE of its own: npm run build && node tests/load.ts [users...]
// It asks nobody but this computer. Not a test of `npm test`, because its numbers depend on the computer.
import { setTimeout as sleep } from 'node:timers/promises';
import { connect } from '../src/lib/server/db.ts';
import { fillLibrary } from '../tools/dev.ts';
import { startFakeEve } from '../tools/fake-eve/server.ts';
import { gameData } from './server/game-data.ts';
import { startDatabase } from './server/global-setup.ts';
import { startApp, type App, type Client } from './server/harness.ts';

const SECONDS = 25;
const FITS = 20_000;
const PLAYERS = 40;
const GUEST = ['/', '/werkbank', '/bibliothek', '/flotte', '/ueber'];
const PLAYER = ['/fits', '/hangar', '/gruppen', '/einkauf', '/crew', '/werkbank', '/bibliothek'];

type Taken = { path: string; ms: number; status: number };
const pick = <T>(all: readonly T[]): T => all[Math.floor(Math.random() * all.length)]!;

async function ask(client: Client, path: string, taken: Taken[]): Promise<string> {
  const from = performance.now();
  const response = await client.fetch(path).catch(() => null);
  const body = (await response?.text().catch(() => null)) ?? '';
  taken.push({ path: path.replace(/^\/_app.*/, '/_app').replace(/\?.*/, '?'), ms: performance.now() - from, status: response?.status ?? 0 });
  return body;
}

/** Opens a page with its files like a first visit, then one page after the other with time to read. */
async function visit(client: Client, pages: readonly string[], ships: number[], until: number, taken: Taken[]): Promise<void> {
  await sleep(Math.random() * 5000);
  const files = [...new Set([...(await ask(client, pages[0]!, taken)).matchAll(/"(?:\.|)(\/_app\/[^"]+\.(?:js|css))"/g)].map(([, file]) => file!))];
  await Promise.all(files.map((file) => ask(client, file, taken)));
  while (Date.now() < until) {
    await sleep(2000 + Math.random() * 4000);
    const path = pick(pages);
    await ask(client, path === '/bibliothek' && Math.random() < 0.7 ? `/bibliothek?schiff=${pick(ships)}` : path, taken);
  }
}

const at = (sorted: number[], share: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0);

function report(title: string, taken: Taken[], seconds: number): void {
  const bad = taken.filter(({ status }) => status === 0 || status >= 500);
  const limited = taken.filter(({ status }) => status === 429);
  console.log(`\n${title}: ${taken.length} requests, ${(taken.length / seconds).toFixed(0)}/s, failed ${bad.length}, limited ${limited.length}`);
  for (const path of [...new Set(taken.map((one) => one.path))].sort()) {
    const ms = taken.filter((one) => one.path === path).map((one) => one.ms).sort((a, b) => a - b);
    console.log(`  ${path.padEnd(14)} ${String(ms.length).padStart(6)}  half ${at(ms, 0.5)} ms  95% ${at(ms, 0.95)} ms  most ${at(ms, 1)} ms`);
  }
}

/** Keeps asking how the app is while something else goes on. */
async function watch(app: App, done: AbortSignal): Promise<number[]> {
  const ms: number[] = [];
  while (!done.aborted) {
    const from = performance.now();
    await fetch(`${app.url}/health`).then((r) => r.text()).catch(() => null);
    ms.push(performance.now() - from);
    await sleep(200);
  }
  return ms.sort((a, b) => a - b);
}

const steps = process.argv.slice(2).map(Number);
const eve = await startFakeEve();
for (let i = 0; i < PLAYERS; i++) eve.characters.push({ ...eve.characters[0]!, id: 91_000_000 + i, name: `Pilot ${i}`, owner: `owner-load-${i}` });
const [data, database] = await Promise.all([gameData(), startDatabase()]);
const url = database.url.replace(/postgres$/, 'fitsune_template');
const app = await startApp({ DATABASE_URL: url, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, DATA_DIR: data.dir, ZKILL_CONTACT: 'test@fitsune.invalid', ZKILL_URL: eve.url });
try {
  Object.assign(process.env, {
    ORIGIN: app.url, DATABASE_URL: url, EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 1).toString('base64')}`, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, ZKILL_CONTACT: 'test@fitsune.invalid', ZKILL_URL: eve.url, DATA_DIR: data.dir,
  });
  await fillLibrary(url, eve);
  const sql = connect(url, 1);
  // As many as a busy week leaves, each with one find.
  const columns = (await sql<{ name: string }[]>`select column_name as name from information_schema.columns where table_schema = current_schema() and table_name = 'library_fit' and is_generated = 'NEVER' and column_name not in ('id', 'fingerprint', 'dps', 'ehp')`).map(({ name }) => name);
  await sql`insert into library_fit ${sql(['fingerprint', 'dps', 'ehp', ...columns])}
    select fingerprint || n, dps * (0.5 + random()), ehp * (0.5 + random()), ${sql(columns)}
    from library_fit cross join generate_series(1, (select ${FITS}::int / count(*)::int from library_fit)) n`;
  await sql`insert into library_sighting (fit_id, source, ref, day, system_id, region_id, activity, faction_id, tier)
    select distinct on (copy.id) copy.id, 'killmail', 'load-' || copy.id, s.day, s.system_id, s.region_id, s.activity, s.faction_id, s.tier
    from library_fit copy join library_fit one on starts_with(copy.fingerprint, one.fingerprint) and one.id <> copy.id join library_sighting s on s.fit_id = one.id
    on conflict do nothing`;
  await sql`insert into library_price (fit_id, price, priced_at) select id, 1e7 + random() * 1e9, now() from library_fit on conflict do nothing`;
  await sql`analyze`;
  const ships = (await sql<{ ship: number }[]>`select distinct ship_type_id::int as ship from library_fit`).map(({ ship }) => ship);
  const [{ fits }] = await sql<[{ fits: number }]>`select count(*)::int as fits from library_fit`;
  await sql.end();
  const players: Client[] = [];
  for (let i = 0; i < PLAYERS; i++) players.push(await app.loginAs(91_000_000 + i));
  console.log(`${fits} fits in the library, ${players.length} accounts logged in`);

  for (const users of steps.length > 0 ? steps : [50, 200, 500]) {
    const taken: Taken[] = [];
    const done = new AbortController();
    const health = watch(app, done.signal);
    const until = Date.now() + SECONDS * 1000;
    // One in five is logged in. An account more than once is somebody with several tabs.
    await Promise.all(Array.from({ length: users }, (_, i) => (i % 5 === 0 ? visit(players[(i / 5) % PLAYERS]!, PLAYER, ships, until, taken) : visit(app.client(), GUEST, ships, until, taken))));
    done.abort();
    report(`${users} at once`, taken, SECONDS);
    const ms = await health;
    console.log(`  /health meanwhile: half ${at(ms, 0.5)} ms, 95% ${at(ms, 0.95)} ms, most ${at(ms, 1)} ms`);
  }

  // One who does not wait for answers must not take the site from the others.
  const taken: Taken[] = [];
  const done = new AbortController();
  const health = watch(app, done.signal);
  const rude = app.client();
  const from = performance.now();
  await Promise.all(Array.from({ length: 60 }, async () => {
    for (let i = 0; i < 20; i++) await ask(rude, `/bibliothek?schiff=${pick(ships)}`, taken);
  }));
  done.abort();
  report('One visitor, 60 requests at a time', taken, (performance.now() - from) / 1000);
  const ms = await health;
  console.log(`  /health meanwhile: half ${at(ms, 0.5)} ms, 95% ${at(ms, 0.95)} ms, most ${at(ms, 1)} ms`);
  const errors = app.stdout().split('\n').filter((line) => line.includes('"level":"error"'));
  console.log(`\nErrors in the log: ${errors.length}`, errors.slice(0, 3).join('\n').slice(0, 1500));
} finally {
  await app.stop();
  await database.stop();
  await data.remove();
  await eve.stop();
}
