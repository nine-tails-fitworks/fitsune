import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { OwnStock } from '../../src/lib/market/stock.ts';
import { deleteAccount } from '../../src/lib/server/account.ts';
import { ownStock, syncAssets } from '../../src/lib/server/assets.ts';
import { endGrant, switchGroup, unlinkCharacter } from '../../src/lib/server/auth/characters.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { getSso } from '../../src/lib/server/auth/sso.ts';
import { getConfig } from '../../src/lib/server/config.ts';
import { allPages, type FreshPage } from '../../src/lib/server/pages.ts';
import { expedite, syncAccount } from '../../src/lib/server/sync.ts';
import { accessToken, decryptToken, type StoredToken } from '../../src/lib/server/tokens.ts';
import { startFakeEve, type FakeAsset, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';

const [MARA, ALPHA] = [90000001, 90000002];
const ASSETS = 'GET /characters/{id}/assets';
const NAME = 'GET /universe/structures/{id}';
const [RIFTER, GUN, AMMO, CONTAINER, HAULER] = [587, 484, 185, 3467, 648];
const [JITA, AMARR] = ['station:60003760', 'station:60008494'];
const WAREHOUSE = 60000001;

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let sql: Sql;
let app: App;
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  const env = {
    DATABASE_URL: database.url,
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    EVE_SSO_URL: eve.url,
    EVE_ESI_URL: eve.url,
    DATA_DIR: data.dir,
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
let lines: string[] = [];
beforeEach(async () => {
  await sql`delete from account`;
  eve.requests.length = 0;
  eve.structures.clear();
  eve.delayMs = 0;
  for (const name of Object.keys(eve.esiHeaders)) delete eve.esiHeaders[name];
  for (const id of [MARA, ALPHA]) {
    own(id, []);
    expedite(id);
  }
  lines = [];
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
});
afterEach(() => void vi.restoreAllMocks());

const own = (id: number, assets: FakeAsset[]) => void (eve.characters.find((c) => c.id === id)!.assets = assets);
const accountOf = async (id: number) => (await sql`select account_id from character where id = ${id}`)[0]?.account_id as string;
async function link(browser: Client, id: number): Promise<void> {
  const start = await browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() });
  expect((await browser.fetch(await answerEve(start.headers.get('location')!, id))).status).toBe(303);
}
/** Mara as main with Alpha. */
async function crew() {
  const browser = await app.loginAs(MARA);
  await link(browser, ALPHA);
  return { browser, accountId: await accountOf(MARA) };
}
async function mara() {
  const browser = await app.loginAs(MARA);
  return { browser, accountId: await accountOf(MARA) };
}
const pages = () => eve.requests.filter(({ route }) => route === ASSETS).map(({ url }) => Number(url.searchParams.get('page')));
const rows = () => sql`select character_id, type_id, place, quantity, fitted, copy, assembled from asset order by character_id, type_id, place, fitted, copy`;
const expire = () => sql`update character_data set expires_at = now(), fetched_at = fetched_at - interval '2 hours' where kind = 'assets'`;
const TYPES = [RIFTER, GUN, AMMO];
const get = (browser: Client, types: unknown = TYPES.join()) => browser.fetch(`/bestand?types=${types}`, { headers: { accept: 'application/json' } });
/** Runs `change` while an answer is on its way: of this page, or of an address that ends like this. */
function during(page: number | string, change: () => Promise<unknown>): void {
  const end = typeof page === 'number' ? `/assets?page=${page}` : page;
  const real = globalThis.fetch;
  let done = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = await real(input, init);
    if (String(input).endsWith(end) && !done) {
      done = true;
      await change();
    }
    return response;
  });
}
const HOMES = (count: number) => Array.from({ length: count }, (_, i) => 1_031_000_001_000 + i);
const at = (location_id: number): FakeAsset => ({ type_id: GUN, location_id, location_type: 'item' });
const many = (count: number): FakeAsset[] => Array.from({ length: count }, () => ({ type_id: AMMO, quantity: 10 }));

test('what is in containers and in ships in ships counts for the station, and what is fitted is marked', async () => {
  own(MARA, [
    { item_id: 1, type_id: HAULER, is_singleton: true },
    { item_id: 2, type_id: RIFTER, is_singleton: true, location_id: 1, location_type: 'item', location_flag: 'Cargo' },
    { item_id: 3, type_id: GUN, is_singleton: true, location_id: 2, location_type: 'item', location_flag: 'HiSlot0' },
    { item_id: 4, type_id: AMMO, quantity: 40, location_id: 2, location_type: 'item', location_flag: 'HiSlot0' },
    { item_id: 5, type_id: CONTAINER, is_singleton: true, location_id: 2, location_type: 'item', location_flag: 'Cargo' },
    { item_id: 6, type_id: AMMO, quantity: 500, location_id: 5, location_type: 'item', location_flag: 'Unlocked' },
    { item_id: 7, type_id: AMMO, quantity: 100 },
    { item_id: 8, type_id: RIFTER, quantity: 2 },
    { item_id: 9, type_id: 691, is_singleton: true, is_blueprint_copy: true },
    // In a head.
    { item_id: 10, type_id: 9899, location_flag: 'Implant', is_singleton: true },
    { item_id: 11, type_id: GUN, location_flag: 'AssetSafety' },
    { item_id: 12, type_id: GUN, location_id: 30000142, location_type: 'solar_system', location_flag: 'AutoFit' },
    { item_id: 13, type_id: 2488, quantity: 5, location_id: 2, location_type: 'item', location_flag: 'DroneBay' },
    // They hold each other. That must not take for ever.
    { item_id: 14, type_id: 34, location_id: 15, location_type: 'item' },
    { item_id: 15, type_id: 35, location_id: 14, location_type: 'item' },
  ]);
  const { accountId } = await mara();
  expect(await syncAssets(sql, accountId)).toBe(false);
  const row = (type_id: number, place: string, quantity: number, more = {}) => ({ character_id: MARA, type_id, place, quantity, fitted: false, copy: false, assembled: false, ...more });
  expect([...(await rows())]).toEqual([
    row(34, 'other:0', 1),
    row(35, 'other:0', 1),
    row(AMMO, JITA, 600),
    row(AMMO, JITA, 40, { fitted: true }),
    row(GUN, 'other:0', 1),
    row(GUN, JITA, 1, { fitted: true }),
    row(GUN, 'system:30000142', 1),
    ...[1, 2].map(() => expect.objectContaining({ type_id: RIFTER, place: JITA })),
    row(HAULER, JITA, 1, { assembled: true }),
    row(691, JITA, 1, { copy: true }),
    row(2488, JITA, 5, { fitted: true }),
    row(CONTAINER, JITA, 1),
  ]);
  expect((await rows()).filter(({ type_id }) => type_id === RIFTER).map(({ quantity, assembled }) => [quantity, assembled]).toSorted()).toEqual([[1, true], [2, false]]);
});

test('all characters of the account count, each with its name, and nobody else does', async () => {
  own(MARA, [{ type_id: GUN, quantity: 2 }]);
  own(ALPHA, [{ type_id: GUN, quantity: 3, location_id: 60008494 }]);
  const { browser, accountId } = await crew();
  const response = await get(browser);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  const answer = (await response.json()) as OwnStock;
  expect(answer).toMatchObject({ pending: false, without: [], places: { [JITA]: expect.stringContaining('Jita IV'), [AMARR]: expect.stringContaining('Amarr VIII') } });
  expect(answer.assets.map(({ character, type, quantity, place }) => [character, type, quantity, place])).toEqual([
    ['Alpha Testpilot', GUN, 3, AMARR],
    ['Mara Testpilot', GUN, 2, JITA],
  ]);
  expect(Date.now() - Date.parse(answer.at!)).toBeLessThan(10_000);
  // Only what was asked for.
  expect((await (await get(browser, RIFTER)).json()).assets).toEqual([]);
  expect(accountId).toBeTruthy();
});

test('another account and a guest learn nothing, and bad questions are refused', async () => {
  own(MARA, [{ type_id: GUN, quantity: 2, location_id: 1_031_000_000_001, location_type: 'item' }]);
  eve.structures.set(1_031_000_000_001, { name: 'SecretHome', orders: [] });
  const { browser } = await mara();
  expect(await (await get(browser)).text()).toContain('SecretHome');
  const other = await app.loginAs(ALPHA);
  expect(await (await get(other)).json()).toEqual({ assets: [], places: {}, at: expect.any(String), latest: expect.any(String), pending: false, naming: false, loading: [], without: [], denied: [], failed: [] });
  expect(await ownStock(sql, await accountOf(ALPHA), [GUN], false)).toMatchObject({ assets: [], places: {} });
  expect((await get(app.client())).status).toBe(303);
  for (const bad of ['', 'x', '0', '-1', '1,', '1;2', Array(501).fill(1).join()]) expect((await get(browser, bad)).status, bad).toBe(400);
  expect((await browser.fetch('/bestand')).status).toBe(400);
});

test('a name that another account has read, and its characters, are not told', async () => {
  const HOME = 1_031_000_000_009;
  eve.structures.set(HOME, { name: 'SecretHome', orders: [] });
  for (const id of [MARA, ALPHA]) own(id, [{ type_id: GUN, location_id: HOME, location_type: 'item' }]);
  const { accountId } = await mara();
  expect((await ownStock(sql, accountId, TYPES, true)).places).toEqual({ [`structure:${HOME}`]: 'SecretHome' });
  await app.loginAs(ALPHA);
  const other = await accountOf(ALPHA);
  await switchGroup(sql, other, ALPHA, 'markets', false);
  expect(await ownStock(sql, other, TYPES, true)).toMatchObject({ places: { [`structure:${HOME}`]: 'Struktur mit unbekanntem Namen' }, assets: [{ character: 'Alpha Testpilot' }], without: [] });
  // One character of the other account is without a permission, and nobody else hears of it.
  await switchGroup(sql, accountId, MARA, 'assets', false);
  expect((await ownStock(sql, other, TYPES, true)).without).toEqual([]);
});

test('EVE is asked when it is due and not on every page view', async () => {
  const { browser, accountId } = await mara();
  for (const path of ['/', '/werkbank', '/einkauf', '/crew']) expect((await browser.fetch(path)).status).toBe(200);
  expect(eve.requests.filter(({ route }) => route === ASSETS)).toEqual([]);
  await syncAssets(sql, accountId);
  for (let i = 0; i < 3; i++) await syncAssets(sql, accountId);
  expect(pages()).toEqual([1]);
  expect(await ownStock(sql, accountId, TYPES, false)).toMatchObject({ pending: false });
  await expire();
  await ownStock(sql, accountId, TYPES, false);
  expect(pages()).toEqual([1]);
  own(MARA, [{ type_id: GUN }]);
  expect((await ownStock(sql, accountId, TYPES, true)).assets).toHaveLength(1);
  expect(pages()).toEqual([1, 1]);
});

test('two that ask at once share one load', async () => {
  own(MARA, many(1500));
  const { accountId } = await mara();
  await Promise.all([syncAssets(sql, accountId), syncAssets(sql, accountId), ownStock(sql, accountId, TYPES, true)]);
  expect(pages()).toEqual([1, 2]);
  expect([...(await rows())]).toMatchObject([{ type_id: AMMO, quantity: 15_000 }]);
});

test('the sync of the skills does not wait for the assets', async () => {
  const { browser } = await mara();
  const stop = eve.fail(ASSETS, 0);
  try {
    const before = Date.now();
    const response = await browser.fetch('/sync', { method: 'POST' });
    expect(await response.json()).toMatchObject({ failed: false });
    expect(Date.now() - before).toBeLessThan(3000);
    expect((await sql`select kind from character_data order by kind`).map(({ kind }) => kind)).toEqual(['clones', 'implants', 'skills']);
    await vi.waitFor(() => expect(pages()).toEqual([1]));
  } finally {
    stop();
  }
});

test('a page that fails leaves everything as it was, with its age', async () => {
  own(MARA, [{ type_id: GUN, quantity: 7 }]);
  const { accountId } = await mara();
  await syncAssets(sql, accountId);
  await expire();
  const before = [...(await rows())];
  const { at } = await ownStock(sql, accountId, TYPES, false);
  own(MARA, many(2500));
  during(2, async () => void eve.fail(ASSETS, 503));
  try {
    const stock = await ownStock(sql, accountId, TYPES, true);
    expect(stock).toMatchObject({ at, assets: [{ type: GUN, quantity: 7 }], pending: false });
    expect([...(await rows())]).toEqual(before);
    // It rests, and nobody asks again at once.
    const count = pages().length;
    await syncAssets(sql, accountId);
    expect(pages()).toHaveLength(count);
  } finally {
    eve.fail(ASSETS, 503)();
  }
});

test('a number of pages that changes in the middle is tried once more, and then nothing is stored', async () => {
  own(MARA, many(1500));
  const { accountId } = await mara();
  during(1, async () => own(MARA, many(2500)));
  await syncAssets(sql, accountId);
  expect(pages()).toEqual([1, 2, 1, 2, 3]);
  expect([...(await rows())]).toMatchObject([{ quantity: 25_000 }]);

  await expire();
  vi.restoreAllMocks();
  const real = globalThis.fetch;
  let size = 1500;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = await real(input, init);
    if (String(input).endsWith('/assets?page=1')) own(MARA, many((size += 1000)));
    return response;
  });
  await syncAssets(sql, accountId);
  expect([...(await rows())]).toMatchObject([{ quantity: 25_000 }]);
});

test('a full page that does not say how many there are is not taken for all of them', async () => {
  own(MARA, many(1000));
  eve.esiHeaders['x-pages'] = undefined;
  const { accountId } = await mara();
  await syncAssets(sql, accountId);
  expect(await sql`select from character_data where kind = 'assets'`).toHaveLength(0);
  expect((await ownStock(sql, accountId, TYPES, false)).without).toEqual(['Mara Testpilot']);
});

test('one character that fails does not stop the other, and its name is said', async () => {
  own(ALPHA, [{ type_id: GUN }]);
  const { accountId } = await crew();
  await sql`update character_token set key_id = 'lost' where character_id = ${MARA}`;
  expect(await ownStock(sql, accountId, TYPES, true)).toMatchObject({ assets: [{ character: 'Alpha Testpilot' }], without: ['Mara Testpilot'], denied: [], failed: ['Mara Testpilot'], pending: false });
});

test('a structure has the name EVE gives, and one without access is called so and not asked for again', async () => {
  const [home, closed] = [1_031_000_000_002, 1_031_000_000_003];
  eve.structures.set(home, { name: '<b>Mein\u202e Hof</b>\nzwei', orders: [] });
  eve.structures.set(closed, { name: 'SecretClosed', dock: [], orders: [] });
  own(MARA, [home, closed, WAREHOUSE].map((location_id) => ({ type_id: GUN, location_id, location_type: location_id === WAREHOUSE ? 'station' : 'item' })));
  const { accountId } = await mara();
  const expected = { [`structure:${home}`]: '<b>Mein Hof</b> zwei', [`structure:${closed}`]: 'Struktur ohne Zugang', [`station:${WAREHOUSE}`]: 'Perimeter VII - Attrappe Lagerhaus' };
  expect((await ownStock(sql, accountId, TYPES, true)).places).toEqual(expected);
  expect((await ownStock(sql, accountId, TYPES, true)).places).toEqual(expected);
  expect(eve.requests.filter(({ route }) => route === NAME)).toHaveLength(2);
  expect(lines.join('\n')).not.toMatch(/103100000000|Hof|SecretClosed|60000001/);

  // The names came with another permission, and go with it.
  await switchGroup(sql, accountId, MARA, 'markets', false);
  const unknown = 'Struktur mit unbekanntem Namen';
  expect((await ownStock(sql, accountId, TYPES, true)).places).toEqual({ ...expected, [`structure:${home}`]: unknown, [`structure:${closed}`]: unknown });
  expect(await sql`select from place_name where place like 'structure:%'`).toHaveLength(0);
  expect(eve.requests.filter(({ route }) => route === NAME)).toHaveLength(2);
});

test('names that are refused never cost EVE more than a few errors a minute, with all characters and clones', async () => {
  const closed = (from: number) => Array.from({ length: 24 }, (_, i) => ({ type_id: GUN, location_id: from + i, location_type: 'item' }));
  own(MARA, closed(1_031_000_010_000));
  own(ALPHA, closed(1_031_000_020_000));
  const { accountId } = await crew();
  const names = () => eve.requests.filter(({ route }) => route === NAME).length;
  // The page asks again and again.
  for (let i = 0; i < 6; i++) expect(await ownStock(sql, accountId, TYPES, true)).toMatchObject({ pending: false, naming: false });
  expect(names()).toBe(3);
  const character = eve.characters.find((c) => c.id === MARA)!;
  const before = character.clones;
  character.clones = [{ jump_clone_id: 1, location_id: 1_031_000_030_000, location_type: 'structure', implants: [] }];
  try {
    expect((await syncAccount(sql, accountId)).failed).toEqual([]);
  } finally {
    if (before) character.clones = before;
    else delete character.clones;
  }
  expect(names()).toBe(3);
  // Later the next ones have their turn.
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
  await ownStock(sql, accountId, TYPES, true);
  expect(names()).toBe(6);
});

test('names that are still missing are not things that are still loading', async () => {
  const homes = HOMES(12);
  for (const id of homes) eve.structures.set(id, { name: `S${id}`, orders: [] });
  own(MARA, homes.map(at));
  const { accountId } = await mara();
  expect(await ownStock(sql, accountId, TYPES, true)).toMatchObject({ pending: false, naming: true });
  expect(await ownStock(sql, accountId, TYPES, true)).toMatchObject({ pending: false, naming: false });
});

test.each([
  ['switching off', (accountId: string) => switchGroup(sql, accountId, ALPHA, 'assets', false)],
  ['ending the grant', (accountId: string) => endGrant(sql, accountId, ALPHA)],
  ['unlinking', (accountId: string) => unlinkCharacter(sql, accountId, ALPHA)],
])('%s deletes the assets, and during a load nothing is written afterwards', async (_, change) => {
  const { accountId } = await crew();
  own(ALPHA, [{ type_id: GUN, location_id: WAREHOUSE }]);
  own(MARA, [{ type_id: GUN }]);
  await ownStock(sql, accountId, TYPES, true);
  const left = async () => (await sql`select character_id from asset union select character_id from place_name union select character_id from character_data where kind = 'assets'`).map((row) => row.character_id);
  expect((await left()).toSorted()).toEqual([MARA, ALPHA]);
  await sql`update character_data set expires_at = now() where character_id = ${ALPHA} and kind = 'assets'`;
  own(ALPHA, many(1500));
  let changed: unknown;
  during(2, async () => (changed = await change(accountId)));
  await syncAssets(sql, accountId);
  expect(changed).toBeTruthy();
  expect(await left()).toEqual([MARA]);
  expect((await ownStock(sql, accountId, TYPES, true)).assets.map(({ character }) => character)).toEqual(['Mara Testpilot']);
});

test('without the permission nothing is asked for and nothing old is shown', async () => {
  own(MARA, [{ type_id: GUN }]);
  const { accountId } = await mara();
  await syncAssets(sql, accountId);
  await sql`update character_token set scopes = array_remove(scopes, 'esi-assets.read_assets.v1')`;
  await expire();
  eve.requests.length = 0;
  expect(await ownStock(sql, accountId, TYPES, true)).toEqual({ assets: [], places: {}, at: null, latest: null, pending: false, naming: false, loading: [], without: ['Mara Testpilot'], denied: ['Mara Testpilot'], failed: [] });
  expect(eve.requests).toEqual([]);
});

test('when EVE ends the grant the assets and the clones go, and the skills stay as the last state', async () => {
  own(MARA, [{ type_id: GUN }]);
  const HOME = 1_031_000_000_020;
  eve.structures.set(HOME, { name: 'SecretHome', orders: [] });
  const character = eve.characters.find((c) => c.id === MARA)!;
  const before = character.clones;
  character.clones = [{ jump_clone_id: 1, location_id: HOME, location_type: 'structure', implants: [] }];
  const { accountId } = await mara();
  await syncAccount(sql, accountId);
  if (before) character.clones = before;
  else delete character.clones;
  expect(await sql`select name from place_name`).toMatchObject([{ name: 'SecretHome' }]);
  await syncAssets(sql, accountId);
  const [token] = await sql<StoredToken[]>`select ciphertext, key_id as "keyId" from character_token`;
  await getSso().revoke(decryptToken(token!, MARA, getConfig().tokenKeys));
  // Without this the access token in memory would still do.
  await sql`update character_token set updated_at = now() + interval '1 second'`;
  await expect(accessToken(sql, accountId, MARA, 'esi-assets.read_assets.v1')).rejects.toMatchObject({ code: 'REVOKED' });
  expect([...(await rows())]).toEqual([]);
  // The clones say where somebody lives.
  expect((await sql`select kind from character_data order by kind`).map(({ kind }) => kind)).toEqual(['implants', 'skills']);
  expect(await sql`select from place_name`).toHaveLength(0);
});

test('the account takes everything with it, and the log has nothing of it', async () => {
  own(MARA, [{ type_id: GUN, quantity: 4711, location_id: WAREHOUSE }]);
  const { accountId } = await mara();
  await ownStock(sql, accountId, TYPES, true);
  expect(lines.join('\n')).not.toMatch(/4711|60000001|Lagerhaus/);
  await deleteAccount(sql, accountId);
  for (const table of ['asset', 'built_ship', 'place_name']) expect(await sql`select from ${sql(table)}`, table).toHaveLength(0);
});

test('a rig in a ship is nothing somebody has, and everything else in it is', async () => {
  const inside = { is_singleton: true, location_id: 1, location_type: 'item' } as const;
  own(MARA, [
    { item_id: 1, type_id: HAULER, is_singleton: true },
    { ...inside, type_id: 31117, location_flag: 'RigSlot0' },
    { ...inside, type_id: 45622, location_flag: 'SubSystemSlot0' },
    { ...inside, type_id: 23055, quantity: 6, location_flag: 'FighterTube0' },
    { ...inside, type_id: 23057, quantity: 3, location_flag: 'FighterBay' },
    { type_id: 31117 },
  ]);
  const { accountId } = await mara();
  await syncAssets(sql, accountId);
  expect((await rows()).map((row) => [row.type_id, row.quantity, row.fitted])).toEqual([[HAULER, 1, false], [23055, 6, true], [23057, 3, true], [31117, 1, false], [45622, 1, true]]);
});

test('each ship is kept with the rigs that are built into it, for the question who is ready', async () => {
  const [RIG, OTHER] = [31117, 31119];
  const ship = (item_id: number, more: Partial<FakeAsset> = {}): FakeAsset => ({ item_id, type_id: RIFTER, is_singleton: true, ...more });
  const rig = (type_id: number, location_id: number, slot = 0): FakeAsset => ({ type_id, is_singleton: true, location_id, location_type: 'item', location_flag: `RigSlot${slot}` });
  const ships = () => sql`select character_id as id, ship_type_id as ship, rigs, count from built_ship order by character_id, ship_type_id, rigs`;
  own(MARA, [
    // The rig before its ship, and in another order the second time.
    rig(OTHER, 1, 1), ship(1), rig(RIG, 1), rig(RIG, 1, 2),
    ship(2), rig(RIG, 2), rig(OTHER, 2, 2), rig(RIG, 2, 1),
    ship(3, { type_id: HAULER }),
    ship(4, { location_id: 3, location_type: 'item', location_flag: 'ShipHangar' }),
    // Nobody can fly these now: in space, in asset safety, and packaged.
    ship(5, { location_id: 30000142, location_type: 'solar_system', location_flag: 'AutoFit' }), rig(RIG, 5),
    ship(6, { location_flag: 'AssetSafety' }), rig(RIG, 6),
    { type_id: RIFTER, quantity: 3 },
    // Not in a ship, and in something that is not in the list.
    { type_id: RIG }, rig(RIG, 999),
  ]);
  const { accountId } = await mara();
  await syncAssets(sql, accountId);
  expect([...(await ships())]).toEqual([
    { id: MARA, ship: RIFTER, rigs: [], count: 1 },
    { id: MARA, ship: RIFTER, rigs: [RIG, RIG, OTHER], count: 2 },
    { id: MARA, ship: HAULER, rigs: [], count: 1 },
  ]);
  // For prices, lists and the stock there is only the loose one.
  expect((await rows()).filter(({ type_id }) => type_id === RIG || type_id === OTHER)).toMatchObject([{ type_id: RIG, quantity: 1, fitted: false }]);

  own(MARA, [ship(1), rig(OTHER, 1)]);
  await expire();
  await syncAssets(sql, accountId);
  expect([...(await ships())]).toEqual([{ id: MARA, ship: RIFTER, rigs: [OTHER], count: 1 }]);
  await switchGroup(sql, accountId, MARA, 'assets', false);
  expect(await ships()).toHaveLength(0);
});

test('-1 is one piece', async () => {
  own(MARA, [{ type_id: GUN, quantity: -1 }]);
  const { accountId } = await mara();
  await syncAssets(sql, accountId);
  expect([...(await rows())]).toMatchObject([{ type_id: GUN, quantity: 1 }]);
});

test('a thing that moves to the next page while they are read counts once', async () => {
  const all = Array.from({ length: 1500 }, (_, i) => ({ item_id: 5000 + i, type_id: AMMO, quantity: 1 }));
  own(MARA, all);
  const { accountId } = await mara();
  during(1, async () => own(MARA, [{ item_id: 1, type_id: GUN }, ...all]));
  await syncAssets(sql, accountId);
  expect([...(await rows())]).toMatchObject([{ type_id: AMMO, quantity: 1500 }]);
});

test('names and pages of the assets leave the calls for what the player does', async () => {
  const homes = HOMES(35);
  for (const id of homes) eve.structures.set(id, { name: `S${id}`, orders: [] });
  own(MARA, [...many(31_000), ...homes.map(at)]);
  const { accountId } = await mara();
  await syncAssets(sql, accountId);
  expect(pages()).toHaveLength(32);
  for (let i = 0; i < 4; i++) await ownStock(sql, accountId, TYPES, true);
  expect(eve.requests.filter(({ route }) => route === NAME)).toHaveLength(35);
  expedite(MARA);
  expect((await syncAccount(sql, accountId)).failed).toEqual([]);
  expect((await sql`select kind from character_data order by kind`).map(({ kind }) => kind)).toEqual(['assets', 'clones', 'implants', 'skills']);
});

test('requests at the same time do not ask twice for a name', async () => {
  const homes = HOMES(8);
  for (const id of homes) eve.structures.set(id, { name: `S${id}`, orders: [] });
  own(MARA, homes.map(at));
  const { accountId } = await mara();
  await syncAssets(sql, accountId);
  const answers = await Promise.all([1, 2, 3].map(() => ownStock(sql, accountId, TYPES, true)));
  expect(eve.requests.filter(({ route }) => route === NAME)).toHaveLength(8);
  // Whoever has not got them all asks again.
  for (const { naming, places } of answers) expect(naming || Object.values(places).every((name) => name.startsWith('S'))).toBe(true);
});

test.each([
  ['the assets', 'esi-assets.read_assets.v1'],
  ['the names of structures', 'esi-universe.read_structures.v1'],
])('a name is not stored when the permission for %s ends while EVE answers', async (_, scope) => {
  const [home] = HOMES(1);
  eve.structures.set(home!, { name: 'SecretHome', orders: [] });
  own(MARA, [at(home!)]);
  const { accountId } = await mara();
  await syncAssets(sql, accountId);
  let changed = 0;
  during(`/universe/structures/${home}`, async () => (changed = (await sql`update character_token set scopes = array_remove(scopes, ${scope}) where ${scope} = any(scopes)`).count));
  await ownStock(sql, accountId, TYPES, true);
  expect(changed).toBe(1);
  expect(await sql`select from place_name`).toHaveLength(0);
});

test('a refused name is asked for again after a day, a known one after a month, and one of an old place goes', async () => {
  const [home, closed] = HOMES(2) as [number, number];
  eve.structures.set(home, { name: 'Hof', orders: [] });
  eve.structures.set(closed, { name: 'Zu', dock: [], orders: [] });
  own(MARA, [at(home), at(closed)]);
  const { accountId } = await mara();
  await ownStock(sql, accountId, TYPES, true);
  const asked = async (age: string) => {
    await sql`update place_name set asked_at = now() - ${age}::interval`;
    eve.requests.length = 0;
    await ownStock(sql, accountId, TYPES, true);
    return eve.requests.filter(({ route }) => route === NAME).map(({ url }) => Number(url.pathname.split('/').at(-1))).toSorted();
  };
  expect(await asked('23 hours')).toEqual([]);
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000); // esi() does not send again for a minute what has failed.
  expect(await asked('25 hours')).toEqual([closed]);
  expect(await asked('31 days')).toContain(home);
  own(MARA, [at(closed)]);
  await expire();
  await syncAssets(sql, accountId);
  expect((await sql`select place from place_name`).map(({ place }) => place)).toEqual([`structure:${closed}`]);
});

test('EVE is not asked again within 5 minutes, whatever it says itself', async () => {
  eve.esiHeaders['expires'] = new Date(Date.now() - 1000).toUTCString();
  const { accountId } = await mara();
  await syncAssets(sql, accountId);
  const [row] = await sql`select expires_at > now() + interval '4 minutes' as later from character_data where kind = 'assets'`;
  expect(row!.later).toBe(true);
});

test('an answer waits a few seconds for EVE and says who is still loading', async () => {
  const { accountId } = await crew();
  await syncAssets(sql, accountId);
  await sql`delete from character_data where character_id = ${ALPHA} and kind = 'assets'`;
  const stop = eve.fail(ASSETS, 0);
  try {
    const before = Date.now();
    const answer = await ownStock(sql, accountId, TYPES, true);
    expect(Date.now() - before).toBeLessThan(4500);
    expect(Date.now() - before).toBeGreaterThan(2500);
    expect(answer).toMatchObject({ pending: true, loading: ['Alpha Testpilot'], without: [], at: expect.any(String) });
    // Without the permission nobody loads anything.
    await switchGroup(sql, accountId, ALPHA, 'assets', false);
    expect(await ownStock(sql, accountId, TYPES, false)).toMatchObject({ loading: [], without: ['Alpha Testpilot'] });
  } finally {
    stop();
  }
});

test('a character that is switched on while another one loads is still pending', async () => {
  const { accountId } = await crew();
  await switchGroup(sql, accountId, ALPHA, 'assets', false);
  own(MARA, many(1500));
  own(ALPHA, [{ type_id: GUN }]);
  during(1, () => switchGroup(sql, accountId, ALPHA, 'assets', true));
  expect(await ownStock(sql, accountId, TYPES, true)).toMatchObject({ pending: true, loading: ['Alpha Testpilot'], without: [] });
  expect(await ownStock(sql, accountId, TYPES, true)).toMatchObject({ pending: false, loading: [], assets: [{ character: 'Alpha Testpilot' }, { character: 'Mara Testpilot' }] });
});

test('one account cannot ask without an end', async () => {
  const { browser } = await mara();
  const answers = [];
  for (let i = 0; i < 61; i++) answers.push((await get(browser)).status);
  expect(answers.filter((status) => status === 200)).toHaveLength(60);
  expect(answers.at(-1)).toBe(429);
});

test('after a page that failed no other one is asked for', async () => {
  const asked: number[] = [];
  const ask = async (page: number): Promise<FreshPage<number[]>> => {
    asked.push(page);
    if (page === 2) throw new Error('failed');
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { status: 'fresh', data: [page], etag: null, expiresAt: new Date(), pages: 9 };
  };
  await expect(allPages(ask, 2, () => {})).rejects.toThrow('failed');
  expect(asked).toEqual([1, 2, 3]);
});
