import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Part } from '../../src/lib/market/parts.ts';
import { syncAssets } from '../../src/lib/server/assets.ts';
import { switchGroup, unlinkCharacter } from '../../src/lib/server/auth/characters.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import { getConfig } from '../../src/lib/server/config.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { ownedOf, ownedTypes } from '../../src/lib/server/library/owned.ts';
import { searchLibrary } from '../../src/lib/server/library/search.ts';
import { storeDay, type LibraryFit } from '../../src/lib/server/library/store.ts';
import { expedite, syncAccount } from '../../src/lib/server/sync.ts';
import { startFakeEve, type FakeAsset, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { BUILD, gameData, type GameData } from './game-data.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';

const [MARA, ALPHA] = [90000001, 90000002];
const [RIFTER, THORAX, GUN, AMMO, RIG] = [587, 627, 484, 185, 31668];
const AMARR = 60008494;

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
  getConfig();
  app = await startApp(env);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.stop();
  await database?.drop();
  await eve?.stop();
  await data?.remove();
});
beforeEach(async () => {
  await sql`delete from account`;
  await sql`delete from library_fit`;
  await sql`delete from library_day`;
  await sql`delete from type_price`;
  for (const id of [MARA, ALPHA]) {
    own(id, []);
    expedite(id);
  }
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => void vi.restoreAllMocks());

const own = (id: number, assets: FakeAsset[]) => void (eve.characters.find((c) => c.id === id)!.assets = assets);
const accountOf = async (id: number) => (await sql`select account_id from character where id = ${id}`)[0]?.account_id as string;
async function link(browser: Client, id: number): Promise<void> {
  const start = await browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() });
  expect((await browser.fetch(await answerEve(start.headers.get('location')!, id))).status).toBe(303);
}
/** Mara with Alpha, or alone, and what they have is known. */
async function crew(...others: number[]) {
  const browser = await app.loginAs(MARA);
  for (const id of others) await link(browser, id);
  const accountId = await accountOf(MARA);
  await syncAccount(sql, accountId);
  await syncAssets(sql, accountId);
  return { browser, accountId };
}
const has = async (accountId: string, fitted = false) => Object.fromEntries(await ownedTypes(sql, accountId, { fitted }));

/** Fits with their name as fingerprint. The first part is the hull. */
async function stored(fits: Record<string, { parts: Part[]; more?: Partial<LibraryFit> }>) {
  const rows = Object.entries(fits).map(([fingerprint, { parts, more }]): LibraryFit => ({
    fingerprint, ship_type_id: parts[0]!.type, esf: `%esf/1\nRifter "${fingerprint}"`, parts, required: {}, dps: 100, ehp: 5000, repair: 10, speed: 400,
    cap_stable: false, tank: 'shield', fits_all5: true, mutated: false, build: BUILD, ...more,
  }));
  await storeDay(sql, '2026-12-24', rows.length, rows, rows.map(({ fingerprint }, i) => ({ fingerprint, ref: String(i + 1), system: 30000142, region: 10000002, activity: 'pvp' as const, faction: null, tier: null })), []);
}
const part = (type: number, quantity = 1, more: Partial<Part> = {}): Part => ({ type, quantity, ...more });
const names = async (filter: Partial<Parameters<typeof searchLibrary>[1]>, options: Partial<Parameters<typeof searchLibrary>[2]>) =>
  (await searchLibrary(sql, { sort: 'seen', ...filter }, { limit: 50, ...options })).hits.map(({ esf }) => /"(.*)"/.exec(esf)![1]).sort();

test('the stock of all characters and places counts together', async () => {
  own(MARA, [{ type_id: GUN, quantity: 2 }, { type_id: GUN, quantity: 1, location_id: AMARR }]);
  own(ALPHA, [{ type_id: GUN, quantity: 4 }, { type_id: AMMO, quantity: 100 }]);
  const { accountId } = await crew(ALPHA);
  expect(await has(accountId)).toEqual({ [GUN]: 7, [AMMO]: 100 });
});

test('unpacked ships and what is in them count only with `fitted`, and what nobody can use never', async () => {
  const inside = { location_id: 1, location_type: 'item' };
  own(MARA, [
    { item_id: 1, type_id: RIFTER, is_singleton: true },
    { item_id: 2, type_id: GUN, is_singleton: true, ...inside, location_flag: 'HiSlot0' },
    { item_id: 3, type_id: RIG, is_singleton: true, ...inside, location_flag: 'RigSlot0' },
    { item_id: 4, type_id: AMMO, quantity: 50, ...inside, location_flag: 'Cargo' },
    { item_id: 5, type_id: 691, is_singleton: true, is_blueprint_copy: true },
    { item_id: 6, type_id: THORAX, location_flag: 'AssetSafety' },
    { item_id: 7, type_id: THORAX, location_id: 30000142, location_type: 'solar_system', location_flag: 'AutoFit' },
  ]);
  const { accountId } = await crew();
  expect(await has(accountId)).toEqual({ [AMMO]: 50 });
  expect(await has(accountId, true)).toEqual({ [AMMO]: 50, [RIFTER]: 1, [GUN]: 1 });
});

test('nothing of another account, of a character without the permission or without a link, or after 90 days', async () => {
  own(MARA, [{ type_id: GUN, quantity: 2 }]);
  own(ALPHA, [{ type_id: AMMO, quantity: 5 }]);
  const { accountId } = await crew(ALPHA);
  await sql`insert into account default values`;
  const [other] = await sql<{ id: string }[]>`select id from account where id <> ${accountId}`;
  expect(await has(other!.id)).toEqual({});
  expect(await has(accountId)).toEqual({ [GUN]: 2, [AMMO]: 5 });

  await switchGroup(sql, accountId, MARA, 'assets', false);
  expect(await has(accountId)).toEqual({ [AMMO]: 5 });
  // Even if it was still stored.
  await sql`insert into character_data (character_id, kind, data, expires_at) values (${MARA}, 'assets', '{}', now())`;
  await sql`insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity) values (${MARA}, ${GUN}, 'station:1', false, false, false, 9)`;
  expect(await has(accountId)).toEqual({ [AMMO]: 5 });

  await unlinkCharacter(sql, accountId, ALPHA);
  expect(await has(accountId)).toEqual({});
});

test('90 days without a visit, and nothing counts any more', async () => {
  own(MARA, [{ type_id: GUN, quantity: 2 }]);
  const { accountId } = await crew();
  expect(await has(accountId)).toEqual({ [GUN]: 2 });
  await cleanUp(sql, new Date(Date.now() + 91 * 86_400_000));
  expect(await has(accountId)).toEqual({});
});

test('what is missing costs what EVE says on average, and says when a price is not known', async () => {
  await sql`insert into type_price (type_id, price) values (${GUN}, 1000), (${AMMO}, 2)`;
  const fit = [part(RIFTER), part(GUN, 3), part(AMMO, 100)];
  expect(await ownedOf(sql, [fit, [part(GUN)]], new Map([[RIFTER, 1], [GUN, 1]]))).toEqual([
    { have: 1, of: 3, missing: [{ type: GUN, quantity: 2 }, { type: AMMO, quantity: 100 }], rest: 2200, atLeast: false },
    { have: 1, of: 1, missing: [], rest: 0, atLeast: false },
  ]);
  expect(await ownedOf(sql, [fit], new Map([[AMMO, 100]]))).toMatchObject([{ rest: 3000, atLeast: true }]);
  // Each of them is worth something else.
  expect(await ownedOf(sql, [[part(RIFTER), part(GUN, 1, { unbuyable: 'mutated' })]], new Map([[RIFTER, 1]]))).toMatchObject([{ have: 1, rest: 0, atLeast: true }]);
  await sql`update type_price set updated_at = now() - interval '8 days'`;
  expect(await ownedOf(sql, [fit], new Map([[RIFTER, 1]]))).toMatchObject([{ rest: 0, atLeast: true }]);
});

test('only hulls that are there, and only fits that are there as a whole', async () => {
  await stored({
    whole: { parts: [part(RIFTER), part(GUN, 2), part(AMMO, 100)] },
    more: { parts: [part(RIFTER), part(GUN, 3)] },
    implant: { parts: [part(RIFTER), part(9899, 1, { worn: true })] },
    mutated: { parts: [part(RIFTER), part(GUN, 1, { unbuyable: 'mutated' })] },
    thorax: { parts: [part(THORAX), part(GUN)] },
  });
  const owned = new Map([[RIFTER, 1], [GUN, 2], [AMMO, 100]]);
  expect(await names({ hull: true }, { owned })).toEqual(['implant', 'more', 'mutated', 'whole']);
  expect(await names({ owned: true }, { owned })).toEqual(['implant', 'whole']);
  expect((await searchLibrary(sql, { sort: 'seen', owned: true }, { limit: 1, owned })).total).toBe(2);
  expect(await names({ owned: true }, { owned: new Map([[GUN, 9], [AMMO, 100]]) })).toEqual([]);
  expect(await names({ hull: true }, { owned: new Map() })).toEqual([]);
  // Nobody is logged in.
  expect(await names({ hull: true, owned: true, fitted: true }, {})).toHaveLength(5);
});

test('with all skills at V only what fits then can be flown', async () => {
  await stored({ fits: { parts: [part(RIFTER)] }, tight: { parts: [part(RIFTER)], more: { fits_all5: false } } });
  expect(await names({ fly: true }, {})).toEqual(['fits']);
  // Implants can make it fit, so the browser decides.
  expect(await names({ fly: true }, { skills: {} })).toEqual(['fits', 'tight']);
});

const page = async (browser: Client, query = '') => {
  const response = await browser.fetch(`/bibliothek${query}`);
  return { status: response.status, location: response.headers.get('location'), html: (await response.text()).replaceAll(/<!--.*?-->/gs, '').replaceAll(/\s+/g, ' ') };
};
const text = (html: string) => html.replace(/<script.*/s, '').replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ');

test('the page says what is there and what the rest costs, also without scripts', async () => {
  await sql`insert into type_price (type_id, price) values (${GUN}, 1000000)`;
  await stored({ a: { parts: [part(RIFTER), part(GUN, 3)] } });
  own(MARA, [{ type_id: RIFTER }, { type_id: GUN, quantity: 1 }]);
  const { browser } = await crew();
  const said = text((await page(browser)).html);
  expect(said).toContain('1 von 2 Teilen, Rest etwa 2,00 Mio. ISK');
  expect(said).toContain('2 × 125mm Gatling AutoCannon I');
  own(MARA, [{ type_id: RIFTER }, { type_id: GUN, quantity: 3 }]);
  await sql`update character_data set expires_at = now()`;
  await syncAssets(sql, await accountOf(MARA));
  expect(text((await page(browser)).html)).toContain('2 von 2 Teilen, alles da');
});

test('a guest gets no filter for a stock, and a bookmark with them does nothing', async () => {
  await stored({ a: { parts: [part(RIFTER)] }, tight: { parts: [part(THORAX)], more: { fits_all5: false } } });
  const { status, html } = await page(app.client(), '?fliegbar=ja&rumpf=ja&alles=ja&verbaut=ja');
  expect(status).toBe(200);
  // One of them is a hull he cannot fly with all skills at V.
  expect(text(html)).toContain('2 Fits.');
  expect(html).not.toContain('name="rumpf"');
  expect(html).not.toContain('name="pilot"');
});

test('what stands in place of a number is refused at its field, and nothing looks filtered', async () => {
  await stored({ a: { parts: [part(RIFTER)] } });
  const { status, html } = await page(app.client(), '?ehp=2000&dps=500+dps');
  expect(status).toBe(200);
  expect(html).toMatch(/<input name="dps"[^>]*value="500 dps"[^>]*aria-invalid="true" aria-describedby="bad-dps"/);
  expect(html).toMatch(/id="bad-dps"[^>]*>Das kann Fitsune nicht lesen\. Schreib eine Zahl ab 0, zum Beispiel 1\.500 oder 40k\./);
  expect(html).toContain('value="2000"');
  expect(text(html)).toContain('Nicht gesucht');
  expect(text(html)).not.toContain('1 Fit.');
  expect(html).not.toContain('<tbody><tr>');
  expect(await page(app.client(), '?ehp=4k')).toMatchObject({ status: 307, location: '/bibliothek?ehp=4000' });
});

test('a ship brings its class with it, and what nobody knows is named', async () => {
  await stored({ a: { parts: [part(RIFTER)] } });
  expect(await page(app.client(), '?schiff=587&gruppe=26')).toMatchObject({ status: 307, location: '/bibliothek?schiff=587&gruppe=25' });
  const { html } = await page(app.client(), '?schiff=999999&region=77&fraktion=78');
  for (const id of [999999, 77, 78]) expect(html).toMatch(new RegExp(`<option value="${id}" selected[^>]*>unbekannt \\(Nr\\. ${id}\\)`));
  expect((await page(app.client(), '?gruppe=79')).html).toContain('unbekannt (Nr. 79)');
});

test('the page gets neither the text of a fit nor its parts, unless it calculates', async () => {
  await stored({ a: { parts: [part(RIFTER), part(GUN, 77)] } });
  const { html } = await page(app.client());
  expect(text(html)).toContain('1 Fit.');
  for (const secret of ['%esf/1', 'esf:', 'parts:', 'quantity:77']) expect(html).not.toContain(secret);
  const { browser } = await crew();
  const own = (await page(browser)).html;
  expect(own).toContain('%esf/1');
  expect(own).not.toContain('parts:');
});

test('a stock that is not known is said and is not nothing', async () => {
  await stored({ a: { parts: [part(RIFTER)] } });
  own(MARA, [{ type_id: RIFTER }]);
  const browser = await app.loginAs(MARA);
  const { html } = await page(browser, '?rumpf=ja');
  expect(text(html)).toContain('Bestand unbekannt');
  expect(text(html)).toContain('Mara Testpilot');
  // The filter would leave nothing.
  expect(text(html)).toContain('1 Fit.');
  expect(text(html)).not.toMatch(/0 von 1/);

  await syncAssets(sql, await accountOf(MARA));
  await link(browser, ALPHA);
  const two = text((await page(browser)).html);
  expect(two).toContain('alles da');
  expect(two).toMatch(/ohne Alpha Testpilot/i);
});

test('the pilot can be chosen, and nobody can choose one of another account', async () => {
  await stored({ easy: { parts: [part(RIFTER)] }, tight: { parts: [part(THORAX)], more: { fits_all5: false } } });
  const { browser } = await crew(ALPHA);
  const chosen = (html: string) => /<option value="(\w+)" selected[^>]*>[^<]*(Testpilot|Alles auf V)/.exec(html)?.[1];
  const alpha = (await page(browser, `?fliegbar=ja&pilot=${ALPHA}`)).html;
  expect(chosen(alpha)).toBe(String(ALPHA));
  // Implants can make it fit, so the browser decides.
  expect(text(alpha)).toContain('2 Fits.');
  expect(chosen((await page(browser)).html)).toBe(String(MARA));
  const all5 = (await page(browser, '?fliegbar=ja&pilot=all5')).html;
  expect(chosen(all5)).toBe('all5');
  expect(text(all5)).toContain('1 Fit.');
  expect(await page(browser, `?pilot=${MARA}`)).toMatchObject({ status: 307, location: '/bibliothek' });
  expect(await page(browser, '?pilot=all5&implants=none')).toMatchObject({ status: 307, location: '/bibliothek?pilot=all5' });
  expect(await page(browser, '?implants=clone:77')).toMatchObject({ status: 307, location: '/bibliothek' });

  await unlinkCharacter(sql, await accountOf(MARA), ALPHA);
  const other = await app.loginAs(ALPHA);
  expect(await page(other, `?pilot=${MARA}`)).toMatchObject({ status: 307, location: '/bibliothek' });
  expect((await page(other)).html).not.toContain('Mara Testpilot');
  expect(await page(app.client(), `?pilot=${MARA}`)).toMatchObject({ status: 307, location: '/bibliothek' });
});

test('„Kann ich fliegen“ says that it does nothing yet, and without skills why', async () => {
  await stored({ easy: { parts: [part(RIFTER)] }, tight: { parts: [part(THORAX)], more: { fits_all5: false } } });
  const { browser } = await crew();
  const switched = (html: string) => /<input[^>]*name="fliegbar"[^>]*>/.exec(html)![0].includes('checked');
  const waits = '„Kann ich fliegen“ wirkt erst, wenn gerechnet ist.';
  expect(text((await page(browser)).html)).not.toContain(waits);
  const { html } = await page(browser, '?fliegbar=ja');
  expect(text(html)).toContain(waits);
  expect(switched(html)).toBe(true);

  await sql`delete from character_data where character_id = ${MARA}`;
  const without = await page(browser, '?fliegbar=ja');
  // Switch and address say the same.
  expect(without.status).toBe(200);
  expect(switched(without.html)).toBe(true);
  expect(text(without.html)).toContain('„Kann ich fliegen“ wirkt nicht, weil für Mara Testpilot kein Skillstand da ist.');
  expect(text(without.html)).not.toContain(waits);
  expect(text(without.html)).toContain('2 Fits.');
});

test('without implants the browser gets none', async () => {
  await stored({ a: { parts: [part(RIFTER)] } });
  eve.characters.find(({ id }) => id === MARA)!.implants = [9899];
  const { browser } = await crew();
  const implants = (html: string) => /pilot:\{name:[^[]*implants:\[([\d,]*)\]/.exec(html)?.[1];
  expect(implants((await page(browser)).html)).toBe('9899');
  const { html } = await page(browser, '?implants=none');
  expect(implants(html)).toBe('');
  expect(html).toMatch(/<option value="none" selected/);
});
