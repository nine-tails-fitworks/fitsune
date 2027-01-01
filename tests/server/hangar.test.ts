import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { OwnStock } from '../../src/lib/market/stock.ts';
import { switchGroup } from '../../src/lib/server/auth/characters.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { readFit } from '../../src/lib/server/fits/reader.ts';
import { createFit } from '../../src/lib/server/fits/store.ts';
import { startFakeEve, type FakeAsset, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';

const [RIFTER, GUN, HAULER, CONTAINER] = [587, 484, 648, 3467];
const [HOME, SECRET] = [1_032_000_000_001, 1_032_000_000_002];
const ASSETS = 'GET /characters/{id}/assets';

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let sql: Sql;
let app: App;
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  const env = {
    DATABASE_URL: database.url, EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, DATA_DIR: data.dir,
  };
  for (const [name, value] of Object.entries({ ...env, ORIGIN: 'http://127.0.0.1:1' })) vi.stubEnv(name, value);
  app = await startApp(env);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.stop();
  await database?.drop();
  await eve?.stop();
  await data?.remove();
});

// New ones for each test: the app remembers for some minutes whom EVE has not answered for.
let [mara, alpha] = [92_000_000, 92_500_000];
beforeEach(async () => {
  await sql`delete from account`;
  eve.structures.clear();
  for (const [id, name] of [[++mara, 'Mara Lager'], [++alpha, 'Alpha Lager']] as const) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, assets: [] });
});

const own = (id: number, assets: FakeAsset[]) => void (eve.characters.find((c) => c.id === id)!.assets = assets);
const accountOf = async (id: number) => (await sql`select account_id from character where id = ${id}`)[0]?.account_id as string;
async function link(browser: Client, id: number): Promise<void> {
  const start = await browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() });
  expect((await browser.fetch(await answerEve(start.headers.get('location')!, id))).status).toBe(303);
}
/** What the page asks for in the browser. */
const refresh = async (browser: Client) => (await (await browser.fetch('/bestand?types=schiffe', { headers: { accept: 'application/json' } })).json()) as OwnStock;
const html = async (browser: Client, query = '') => {
  const response = await browser.fetch(`/hangar${query}`);
  expect(response.status).toBe(200);
  return response.text();
};
/** The words of the page, without its data for the browser. */
const words = async (browser: Client, query = '') => (await html(browser, query)).replace(/^.*<main/s, '<main').replace(/<\/main>.*/s, '').replaceAll(/<!--.*?-->/gs, '').replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ');

test('all ships of all characters, at the place where the outermost thing is, and apart what is in no hangar', async () => {
  eve.structures.set(HOME, { name: 'Nordhof <b>', orders: [] });
  own(mara, [
    { item_id: 1, type_id: HAULER, is_singleton: true, location_id: HOME, location_type: 'item' },
    { item_id: 2, type_id: RIFTER, is_singleton: true, location_id: 1, location_type: 'item', location_flag: 'Cargo' },
    { item_id: 3, type_id: CONTAINER, is_singleton: true, location_id: HOME, location_type: 'item' },
    { item_id: 4, type_id: RIFTER, quantity: 4, location_id: 3, location_type: 'item', location_flag: 'Unlocked' },
    { item_id: 5, type_id: GUN, quantity: 9 },
    { item_id: 6, type_id: 24_690, is_singleton: true, location_id: 30000142, location_type: 'solar_system', location_flag: 'AutoFit' },
    { item_id: 7, type_id: 11_987, location_flag: 'AssetSafety' },
  ]);
  own(alpha, [{ type_id: 638, quantity: 2 }]);
  const browser = await app.loginAs(mara);
  await link(browser, alpha);
  const answer = await refresh(browser);
  expect(answer).toMatchObject({ assets: [], pending: false, denied: [], failed: [] });
  const said = await words(browser);
  expect(said).toContain('10 Schiffe');
  expect(said).toMatch(/Nordhof &lt;b(>|&gt;) Sicherheit 0,9 6 .*Badger .*5 × Rifter Frigate, Schaden Mara Lager, 1 zusammengebaut, 4 verpackt/);
  expect(said).toMatch(/Jita Sicherheit 0,9 2 .*2 × Raven Battleship, Schaden Alpha Lager, verpackt/);
  expect(said).toMatch(/Im All 1 .*Hyperion .*Asset Safety oder unbekannter Ort 1 .*Guardian/);
  expect(said).toContain('Stand von eben. Neu geladen wird der Bestand nur mit JavaScript.');
  expect(said).not.toContain('AutoCannon');
  // Neither the place of anything else nor how often it is asked for.
  expect(Object.keys(answer.places).toSorted()).toEqual(['other:0', 'station:60003760', `structure:${HOME}`, 'system:30000142']);
});

test('search, groups and filters stand in the address, and nobody finds somebody else by it', async () => {
  own(mara, [{ type_id: RIFTER }, { type_id: 11_987, location_id: 60008494 }]);
  own(alpha, [{ type_id: 638 }]);
  const browser = await app.loginAs(mara);
  await refresh(browser);
  expect(await words(browser, '?q=logi+amarr')).toMatch(/1 Schiff .*Guardian/);
  expect(await words(browser, '?q=logi+amarr')).not.toContain('Rifter');
  expect(await words(browser, '?gruppe=klasse')).toMatch(/Frigate 1 .*Logistics 1 /);
  expect(await words(browser, '?kategorie=damage')).not.toContain('Guardian ');
  expect(await words(browser, '?q=gibt+es+nicht')).toContain('Kein Schiff passt dazu.');
  // Only with several characters there is something to choose, and a strange one is as good as none.
  expect(await html(browser, `?charakter=${alpha}`)).not.toMatch(new RegExp(`name="charakter"|${alpha}`));
  await link(browser, alpha);
  await refresh(browser);
  expect(await words(browser, `?charakter=${alpha}`)).toMatch(/1 Schiff .*Raven/);
  expect(await words(browser, `?charakter=${alpha}`)).not.toContain('Rifter');
});

test('another account and a guest see nothing of it, also not a name of a place', async () => {
  eve.structures.set(SECRET, { name: 'SecretHome', orders: [] });
  own(mara, [{ type_id: RIFTER, location_id: SECRET, location_type: 'item' }]);
  const browser = await app.loginAs(mara);
  await refresh(browser);
  expect(await html(browser)).toContain('SecretHome');
  const other = await app.loginAs(alpha);
  expect(JSON.stringify(await refresh(other))).not.toMatch(/SecretHome|Mara/);
  const page = await html(other, `?charakter=${mara}&q=rifter`);
  for (const secret of ['SecretHome', 'Mara Lager', String(SECRET), String(mara)]) expect(page).not.toContain(secret);
  expect(await words(other)).toContain('In deinen Hangars liegt kein Schiff.');
  expect((await app.client().fetch('/hangar')).headers.get('location')).toBe('/');
  expect((await app.client().fetch('/bestand?types=schiffe')).status).toBe(303);
  expect(app.stdout() + app.stderr()).not.toMatch(/SecretHome|1032000000|Lager/);
});

test('names of other players are not in it either, whatever is wrong with their characters', async () => {
  const third = alpha + 400_000;
  eve.characters.push({ ...eve.characters[0]!, id: third, name: 'Beta Lager', owner: `owner-${third}`, assets: [] });
  const browser = await app.loginAs(mara);
  await link(browser, third);
  await switchGroup(sql, await accountOf(third), third, 'assets', false);
  const again = eve.fail(ASSETS, 503);
  try {
    expect(await refresh(browser)).toMatchObject({ denied: ['Beta Lager'], failed: ['Mara Lager'] });
  } finally {
    again();
  }
  const other = await app.loginAs(alpha);
  expect(await refresh(other)).toMatchObject({ without: [], denied: [], failed: [] });
  expect(await html(other)).not.toMatch(/Beta Lager|Mara Lager/);
});

test('a copy is no ship', async () => {
  own(mara, [{ type_id: RIFTER }, { type_id: 638, is_blueprint_copy: true }]);
  const browser = await app.loginAs(mara);
  await refresh(browser);
  expect(await words(browser)).toContain('1 Schiff ');
  expect(await words(browser)).not.toContain('Raven');
});

test('a structure nobody has asked for yet is not said to be closed', async () => {
  own(mara, [{ type_id: RIFTER, location_id: SECRET, location_type: 'item' }]);
  const browser = await app.loginAs(mara);
  await refresh(browser);
  expect(await words(browser)).toContain('Struktur ohne Zugang 1 ');
  await sql`delete from place_name`;
  expect(await words(browser)).toContain('Struktur mit unbekanntem Namen 1 ');
});

test('without the permission everything is gone at once, and the page says which one', async () => {
  own(mara, [{ type_id: RIFTER }]);
  const browser = await app.loginAs(mara);
  await refresh(browser);
  await switchGroup(sql, await accountOf(mara), mara, 'assets', false);
  const said = await words(browser);
  expect(said).toContain('Die Freigabe „Besitz und Verträge“ fehlt: Mara Lager.');
  expect(said).not.toMatch(/Rifter|Stand v|kein Schiff/);
  // Also when only the token has lost it and the rows are still there.
  await switchGroup(sql, await accountOf(mara), mara, 'assets', true);
  await refresh(browser);
  expect(await words(browser)).toContain('Rifter');
  await sql`update character_token set scopes = array_remove(scopes, 'esi-assets.read_assets.v1')`;
  expect(await words(browser)).not.toContain('Rifter');
});

test('what EVE does not answer is said, with the last state when there is one', async () => {
  own(mara, [{ type_id: RIFTER }]);
  const browser = await app.loginAs(mara);
  await refresh(browser);
  await link(browser, alpha);
  await sql`update character_data set expires_at = now()`;
  const again = eve.fail(ASSETS, 503);
  try {
    expect(await refresh(browser)).toMatchObject({ failed: ['Alpha Lager', 'Mara Lager'], pending: false });
  } finally {
    again();
  }
  const said = await words(browser);
  expect(said).toContain('EVE antwortet gerade nicht. Es fehlt: Alpha Lager.');
  expect(said).toContain('Älterer Stand bei: Mara Lager.');
  expect(said).toContain('Rifter');
});

test('only the names of the places with ships are asked for, and one that has none is no problem', async () => {
  eve.structures.set(HOME, { name: 'Nordhof', orders: [] });
  own(mara, [
    { type_id: RIFTER, location_id: HOME, location_type: 'item' },
    { type_id: RIFTER, location_id: SECRET, location_type: 'item' },
    { type_id: GUN, location_id: 1_032_000_000_003, location_type: 'item' },
  ]);
  const browser = await app.loginAs(mara);
  eve.requests.length = 0;
  await refresh(browser);
  expect(eve.requests.filter(({ route }) => route === 'GET /universe/structures/{id}').map(({ url }) => Number(url.pathname.split('/').at(-1))).toSorted()).toEqual([HOME, SECRET]);
  expect(await words(browser)).toMatch(/Nordhof Sicherheit 0,9 1 .*Struktur ohne Zugang 1 /);
});

test('a ship newer than the game data is shown with its number', async () => {
  const browser = await app.loginAs(mara);
  await refresh(browser);
  await sql`insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity) values (${mara}, 999999999, 'station:60003760', false, false, true, 1), (${mara}, 999999998, 'station:60003760', false, false, false, 1)`;
  const said = await words(browser, '?gruppe=klasse');
  expect(said).toMatch(/Unbekannte Klasse 1 .*Schiffstyp 999999999 Unbekannte Klasse, Sonstiges Jita Mara Lager, zusammengebaut/);
  expect(said).not.toContain('999999998');
});

test('two players at once get the hangar in their own languages', async () => {
  own(mara, [{ type_id: RIFTER }, { type_id: RIFTER, location_id: 30000142, location_type: 'solar_system' }]);
  const german = await app.loginAs(mara);
  await refresh(german);
  const english = await app.loginAs(mara);
  english.cookies.set('sprache', 'en');
  const pages = await Promise.all(Array.from({ length: 10 }, (_, i) => words(i % 2 ? english : german)));
  for (const [i, said] of pages.entries()) expect([said.includes('2 Schiffe'), said.includes('Im All'), said.includes('2 ships'), said.includes('In space')], String(i)).toEqual(i % 2 ? [false, false, true, true] : [true, true, false, false]);
  expect((await english.fetch('/hangar/1')).status).toBe(404);
});

test('the own fits for a hull are counted and linked, and those of others are not', async () => {
  own(mara, [{ type_id: RIFTER }, { type_id: 638 }]);
  const browser = await app.loginAs(mara);
  await app.loginAs(alpha);
  await refresh(browser);
  const fit = async (id: number, text: string) => createFit(sql, await accountOf(id), await readFit(text), { origin: 'text' });
  await fit(mara, '[Rifter, one]');
  await fit(mara, '[Rifter, two]');
  await fit(mara, '[Raven, not a Rifter]');
  await fit(mara, '[Raven Navy Issue, more]');
  await fit(alpha, '[Raven, other]');
  const page = await html(browser);
  const links = [...page.matchAll(/href="(\/fits\?[^"]*)"[^>]*>(?:<!--.*?-->)*(\d+) Fitting/g)].map(([, href, count]) => [href!, Number(count)] as const);
  expect(links.toSorted()).toEqual([['/fits?schiff=587', 2], ['/fits?schiff=638', 1]]);
  // The link leads to as many as it names: not to those with the name of the hull somewhere else.
  for (const [href, count] of links) expect(await (await browser.fetch(href)).text()).toContain(`<strong>${count} ${count === 1 ? 'Fit' : 'Fits'}</strong>`);
  expect((await browser.fetch('/fits?schiff=x')).status).toBe(400);
});

test('thousands of ships at hundreds of places stay quick, and nobody else waits', async () => {
  const browser = await app.loginAs(mara);
  await refresh(browser);
  await sql`
    insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity)
    select ${mara}, (array[587, 638, 648, 11987, 24690, 603, 608, 626, 627, 640])[1 + i % 10], 'structure:' || (1032000100000 + i / 20), false, false, i % 20 < 10, 1 + i % 7
    from generate_series(0, 7999) as i`;
  await sql`insert into place_name (character_id, kind, place, name) select distinct character_id, 'assets', place, 'Hof ' || place from asset`;
  await html(browser);
  const times: number[] = [];
  let size = 0;
  for (const query of ['', '?gruppe=klasse', '?q=rifter', '?gruppe=kategorie&kategorie=logistics', '?q=gibt+es+nicht']) {
    const before = performance.now();
    size = Math.max(size, (await html(browser, query)).length);
    times.push(performance.now() - before);
  }
  // How long a request waits that comes in the middle.
  const work = html(browser);
  const before = performance.now();
  await app.client().fetch('/health');
  const waited = performance.now() - before;
  await work;
  console.info(`hangar with 8000 rows at 400 places: ${times.map(Math.round).join(', ')} ms, ${Math.round(size / 1024)} KB, /health beside it ${Math.round(waited)} ms`);
  expect(Math.max(...times)).toBeLessThan(1500);
  expect(size).toBeLessThan(1_000_000);
});
