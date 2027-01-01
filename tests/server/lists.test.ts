import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { ShownPlans } from '../../src/lib/market/shown-plans.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { readFit } from '../../src/lib/server/fits/reader.ts';
import { createFit } from '../../src/lib/server/fits/store.ts';
import { addItems, deleteList, getList, listLists, removeItem, renameList, setQuantity, tickItem } from '../../src/lib/server/lists.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER as RIFTER_FIT } from '../helpers.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { startApp, type App, type Client } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const [RIFTER, TRITANIUM, WARRIOR, CONTAINER, PLEX] = [587, 34, 2488, 3467, 44992];
const [JITA, AMARR] = [60003760, 60008494];
const [FORGE, DOMAIN] = [10000002, 10000043];
const ORDERS = 'GET /markets/{id}/orders';
const TYPES = 'GET /universe/types/{id}';
const NO_LIST = '00000000-0000-4000-8000-000000000000';

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let sql: Sql;
let app: App;
let types: number[];
let ships: number[];
let unpackedVolume: (type: number) => number;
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
  const { Sde } = await import('@eveshipfit/sde-loader');
  const { readFile } = await import('node:fs/promises');
  const sde = new Sde(await readFile(`${data.dir}/sde/14.0.0/sde.dat`));
  const onMarket = (category: number) => sde.typesInCategory(category).filter((type) => type.published && type.marketGroupId).map(({ id }) => id);
  types = onMarket(7);
  ships = onMarket(6).filter((id) => id !== RIFTER);
  unpackedVolume = (type) => sde.type(type)!.volume!;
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
  await sql`delete from market_orders`;
  await sql`delete from packaged_volume`;
  eve.requests.length = 0;
  eve.orders.clear();
  eve.structures.clear();
  eve.packagedVolumes.clear();
  eve.delayMs = 0;
});

const need = (type: number, quantity: number) => ({ type, quantity });
const post = (browser: Client, path: string, fields: Record<string, string> = {}) => browser.fetch(path, { method: 'POST', body: new URLSearchParams(fields) });
const add = (browser: Client, fields: Record<string, string>) => post(browser, '/einkauf?/add', fields);
const accountOf = async (characterId: number) => (await sql`select account_id from character where id = ${characterId}`)[0]!.account_id as string;
async function player(characterId = MARA) {
  const browser = await app.loginAs(characterId);
  return { browser, accountId: await accountOf(characterId) };
}
const itemsOf = async (accountId: string, listId?: string) => (await getList(sql, accountId, listId ?? (await listLists(sql, accountId))[0]!.id))!.items.map(({ type, quantity, done }) => [type, quantity, done]);
async function plans(browser: Client, listId: string, use = ''): Promise<ShownPlans> {
  const response = await browser.fetch(`/einkauf/${listId}/plan${use}`);
  expect(response.status).toBe(200);
  return (await response.json()) as ShownPlans;
}
/** Only these two are left, Jita with a haul. */
async function twoPlaces(accountId: string, iskPerM3 = 0) {
  await sql`insert into market_place (account_id, kind, place_id, position, isk_per_m3, name, region_id) values
    (${accountId}, 'station', ${JITA}, 0, ${iskPerM3}, 'Jita', ${FORGE}), (${accountId}, 'station', ${AMARR}, 1, 0, 'Amarr', ${DOMAIN})`;
}
const sell = (region: number, type: number, ...orders: [price: number, remain: number, min?: number][]) =>
  eve.orders.set(`${region} ${type}`, orders.map(([price, volume_remain, min_volume = 1]) => ({ price, volume_remain, min_volume, location_id: region === FORGE ? JITA : AMARR })));
const asked = (route: string) => eve.requests.filter((request) => request.route === route).length;

test('a pasted text becomes a list, more of it goes on the same one, and what was bought is needed again with the new number', async () => {
  const { browser, accountId } = await player();
  const first = await add(browser, { name: ' Mein\nEinkauf ', text: 'Warrior II 5\nTritanium\t1.000' });
  expect(first.status).toBe(303);
  const [list] = await listLists(sql, accountId);
  expect(first.headers.get('location')).toBe(`/einkauf?liste=${list!.id}`);
  expect(list).toEqual({ id: list!.id, name: 'Mein Einkauf', count: 2, open: 2 });
  expect((await post(browser, `/einkauf?liste=${list!.id}&/tick`, { list: list!.id, item: `${TRITANIUM}:true` })).status).toBe(200);
  expect(await itemsOf(accountId)).toEqual([[WARRIOR, 5, false], [TRITANIUM, 1000, true]]);
  expect((await add(browser, { target: list!.id, name: 'ignored', text: 'Rifter\nTritanium 7\nWarrior II x2' })).status).toBe(303);
  expect(await itemsOf(accountId)).toEqual([[WARRIOR, 7, false], [TRITANIUM, 7, false], [RIFTER, 1, false]]);
  expect(await listLists(sql, accountId)).toEqual([{ id: list!.id, name: 'Mein Einkauf', count: 3, open: 3 }]);
  const html = await (await browser.fetch(`/einkauf?liste=${list!.id}`)).text();
  for (const text of ['Mein Einkauf', 'Warrior II', 'Tritanium']) expect(html).toContain(text);
  expect((await post(browser, `/einkauf?liste=${list!.id}&/tick`, { list: list!.id, item: `${WARRIOR}:true` })).status).toBe(200);
  expect((await post(browser, `/einkauf?liste=${list!.id}&/tick`, { list: list!.id, item: `${WARRIOR}:false` })).status).toBe(200);
  expect((await itemsOf(accountId))[0]).toEqual([WARRIOR, 7, false]);
  // Without scripts the page asks first.
  const asks = await post(browser, '/einkauf?/delete', { list: list!.id });
  expect([asks.status, (await asks.text()).includes('Das lässt sich nicht rückgängig machen.')]).toEqual([200, true]);
  expect(await listLists(sql, accountId)).toHaveLength(1);
  expect((await post(browser, '/einkauf?/delete', { list: list!.id, sure: 'yes' })).headers.get('location')).toBe('/einkauf');
  expect(await sql`select from shopping_item`).toHaveLength(0);
});

test('a quantity is changed, one item removed and the list renamed', async () => {
  const { browser, accountId } = await player();
  const list = (await addItems(sql, accountId, { name: 'Alt' }, [need(RIFTER, 1), need(WARRIOR, 5), need(TRITANIUM, 9)]))!;
  await tickItem(sql, accountId, list, WARRIOR, true);
  const change = async (action: string, fields: Record<string, string>) => (await post(browser, `/einkauf?liste=${list}&/${action}`, { list, ...fields })).status;
  // Fewer than what was bought: nothing is needed again.
  expect(await change('quantity', { type: String(WARRIOR), quantity: '3' })).toBe(200);
  expect((await itemsOf(accountId, list))[1]).toEqual([WARRIOR, 3, true]);
  const more = await post(browser, `/einkauf?liste=${list}&/quantity`, { list, type: String(WARRIOR), quantity: ' 1.200 ' });
  expect([more.status, (await more.text()).includes('Das Teil ist wieder offen')]).toEqual([200, true]);
  const open = await post(browser, `/einkauf?liste=${list}&/quantity`, { list, type: String(TRITANIUM), quantity: '10' });
  expect([open.status, (await open.text()).includes('Das Teil ist wieder offen')]).toEqual([200, false]);
  expect(await change('remove', { type: String(RIFTER) })).toBe(200);
  expect(await change('rename', { name: ' Neu\nund lang ' })).toBe(200);
  expect(await itemsOf(accountId, list)).toEqual([[WARRIOR, 1200, false], [TRITANIUM, 10, false]]);
  expect(await listLists(sql, accountId)).toMatchObject([{ name: 'Neu und lang' }]);
  for (const quantity of ['', '0', '-1', '1,5', '1000000001', 'viel']) expect(await change('quantity', { type: String(WARRIOR), quantity }), quantity).toBe(400);
  for (const name of [' \n ', '\u3164\u2800 \u200b\u2063\u115f', `${'\u3164'.repeat(100)}a`]) expect(await change('rename', { name })).toBe(400);
  expect(await change('quantity', { type: 'x', quantity: '1' })).toBe(400);
  // No longer or never on it.
  for (const type of [RIFTER, PLEX]) {
    expect(await change('quantity', { type: String(type), quantity: '1' })).toBe(404);
    expect(await change('remove', { type: String(type) })).toBe(404);
  }
  expect(await itemsOf(accountId, list)).toEqual([[WARRIOR, 1200, false], [TRITANIUM, 10, false]]);
});

test('60 inputs and 60 plans a minute', async () => {
  const { browser, accountId } = await player();
  const list = (await addItems(sql, accountId, { name: 'x' }, [need(RIFTER, 1)]))!;
  for (let i = 0; i < 60; i++) expect((await add(browser, { target: list, text: 'Rifter' })).status).toBe(303);
  const refused = [
    await add(browser, { target: list, text: 'Rifter' }),
    await post(browser, '/einkauf?/quantity', { list, type: String(RIFTER), quantity: '1' }),
    await post(browser, '/einkauf?/remove', { list, type: String(RIFTER) }),
    await post(browser, '/einkauf?/rename', { list, name: 'y' }),
  ];
  expect(refused.map(({ status }) => status)).toEqual([429, 429, 429, 429]);
  expect(await getList(sql, accountId, list)).toMatchObject({ name: 'x', items: [{ quantity: 61 }] });
  for (let i = 0; i < 60; i++) await plans(browser, list);
  expect((await browser.fetch(`/einkauf/${list}/plan`)).status).toBe(429);
  expect((await browser.fetch(`/einkauf?liste=${list}&preise`)).status).toBe(429);
});

test('fits times their number, with implants on request, and a second fit on the same list', async () => {
  const { browser, accountId } = await player();
  const withImplant = await createFit(sql, accountId, await readFit(`${RIFTER_FIT}\n\nOcular Filter - Basic`), { origin: 'text' });
  const drone = await createFit(sql, accountId, await readFit('[Rifter, zwei]\n\nWarrior II x3'), { origin: 'text' });
  expect((await add(browser, { fit: withImplant.fitId, count: '10' })).status).toBe(303);
  const [list] = await listLists(sql, accountId);
  expect(list!.name).toBe('Example');
  const names = new Map((await itemsOf(accountId)).map(([type, quantity]) => [type, quantity]));
  // Two guns with 120 shots each, ten times.
  expect(names.get(RIFTER)).toBe(10);
  expect(names.get(486)).toBe(20);
  expect([...names.values()]).toContain(2400);
  expect(names.has(9899)).toBe(false);
  await add(browser, { target: list!.id, fit: drone.fitId, count: '2', text: 'Warrior II 1' });
  const after = new Map((await itemsOf(accountId)).map(([type, quantity]) => [type, quantity]));
  expect([after.get(RIFTER), after.get(WARRIOR)]).toEqual([12, 7]);
  await add(browser, { fit: withImplant.fitId, worn: 'on' });
  expect((await itemsOf(accountId)).map(([type]) => type)).toContain(9899);
});

test('lines nobody knows are shown and stay in the field, the rest is saved', async () => {
  const { browser, accountId } = await player();
  const response = await add(browser, { text: 'Warrior II 5\n<b>Blödsinn</b> 5\nNoch einer' });
  const html = await response.text();
  expect(response.status).toBe(200);
  expect(html).toContain('2 Zeilen kennt Fitsune nicht');
  expect(html).toMatch(/<textarea[^>]*>&lt;b>Blödsinn&lt;\/b> 5\nNoch einer<\/textarea>/);
  expect(await itemsOf(accountId)).toEqual([[WARRIOR, 5, false]]);
  const none = await add(browser, { text: 'Blödsinn' });
  expect([none.status, (await none.text()).includes('Davon kennt Fitsune nichts.')]).toEqual([400, true]);
  expect(await listLists(sql, accountId)).toHaveLength(1);
});

test('what cannot be a list is refused with a reason, and nothing is stored', async () => {
  const { browser, accountId } = await player();
  const { fitId } = await createFit(sql, accountId, await readFit(RIFTER_FIT), { origin: 'text' });
  const cases: [Record<string, string>, number][] = [
    [{}, 400],
    [{ text: ' \n ' }, 400],
    [{ text: 'x'.repeat(65_537) }, 400],
    [{ fit: fitId, count: '0' }, 400],
    [{ fit: fitId, count: '10000' }, 400],
    [{ fit: 'nonsense' }, 404],
    [{ fit: NO_LIST }, 404],
    [{ target: 'nonsense', text: 'Rifter' }, 404],
    [{ target: NO_LIST, text: 'Rifter' }, 404],
    [{ text: 'Tritanium 1000000000\nTritanium 1' }, 409],
  ];
  for (const [fields, status] of cases) expect((await add(browser, fields)).status, JSON.stringify(fields).slice(0, 60)).toBe(status);
  expect(await listLists(sql, accountId)).toEqual([]);
});

test('at most 100 lists and 500 items, also when several come at once', async () => {
  const { accountId } = await player();
  for (let i = 0; i < 99; i++) await addItems(sql, accountId, { name: `L${i}` }, [need(RIFTER, 1)]);
  const results = await Promise.allSettled([1, 2, 3].map((i) => addItems(sql, accountId, { name: `N${i}` }, [need(RIFTER, 1)])));
  expect(results.map(({ status }) => status).toSorted()).toEqual(['fulfilled', 'rejected', 'rejected']);
  const listId = (await listLists(sql, accountId))[0]!.id;
  await addItems(sql, accountId, { listId }, Array.from({ length: 499 }, (_, i) => need(10_000 + i, 1)));
  await expect(addItems(sql, accountId, { listId }, [need(20_000, 1)])).rejects.toMatchObject({ status: 409 });
  await expect(addItems(sql, accountId, { listId }, Array.from({ length: 501 }, (_, i) => need(i + 1, 1)))).rejects.toMatchObject({ status: 409 });
  expect(await itemsOf(accountId, listId)).toHaveLength(500);
});

test('who adds a list waits for another one that is being added, and counts it', async () => {
  const { accountId } = await player();
  for (let i = 0; i < 99; i++) await addItems(sql, accountId, { name: `L${i}` }, [need(RIFTER, 1)]);
  let late!: Promise<unknown>;
  await sql.begin(async (tx) => {
    await tx`select from account where id = ${accountId} for update`;
    await tx`insert into shopping_list (account_id, name) values (${accountId}, 'the last one')`;
    late = addItems(sql, accountId, { name: 'one too many' }, [need(RIFTER, 1)]).catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(await late).toMatchObject({ status: 409 });
  expect(await listLists(sql, accountId)).toHaveLength(100);
});

test('a list of somebody else is like none', async () => {
  const [{ accountId: a }, { browser, accountId: b }] = [await player(MARA), await player(ALPHA)];
  const listId = (await addItems(sql, a, { name: 'Geheim' }, [need(RIFTER, 1)]))!;
  expect(await getList(sql, b, listId)).toBeNull();
  expect(await addItems(sql, b, { listId }, [need(TRITANIUM, 1)])).toBeNull();
  expect(await tickItem(sql, b, listId, RIFTER, true)).toBe(false);
  expect(await deleteList(sql, b, listId)).toBe(false);
  expect(await setQuantity(sql, b, listId, need(RIFTER, 2))).toBe(false);
  expect(await removeItem(sql, b, listId, RIFTER)).toBe(false);
  expect(await renameList(sql, b, listId, 'Meine')).toBe(false);
  for (const id of [listId, NO_LIST, 'nonsense']) {
    const answers = await Promise.all([
      browser.fetch(`/einkauf?liste=${id}`),
      browser.fetch(`/einkauf?liste=${id}&preise`),
      browser.fetch(`/einkauf/${id}/plan`),
      post(browser, '/einkauf?/tick', { list: id, item: `${RIFTER}:true` }),
      post(browser, '/einkauf?/delete', { list: id }),
      post(browser, '/einkauf?/delete', { list: id, sure: 'yes' }),
      post(browser, '/einkauf?/quantity', { list: id, type: String(RIFTER), quantity: '2' }),
      post(browser, '/einkauf?/remove', { list: id, type: String(RIFTER) }),
      post(browser, '/einkauf?/rename', { list: id, name: 'Meine' }),
      add(browser, { target: id, text: 'Rifter' }),
    ]);
    expect(answers.map(({ status }) => status), id).toEqual(Array(10).fill(404));
    for (const answer of answers) expect(await answer.text()).not.toContain('Geheim');
  }
  expect(asked(ORDERS)).toBe(0);
  expect(await getList(sql, a, listId)).toMatchObject({ name: 'Geheim', items: [{ type: RIFTER, quantity: 1, done: false }] });
});

test('three plans with the haul of packaged ships, without what is bought already', async () => {
  const { browser, accountId } = await player();
  await twoPlaces(accountId, 10);
  sell(FORGE, RIFTER, [100_000, 9]);
  sell(DOMAIN, RIFTER, [120_000, 1]);
  sell(FORGE, WARRIOR, [100, 4]);
  sell(DOMAIN, WARRIOR, [200, 9]);
  eve.packagedVolumes.set(RIFTER, 2500);
  const listId = (await addItems(sql, accountId, { name: 'x' }, [need(RIFTER, 2), need(WARRIOR, 5), need(TRITANIUM, 5)]))!;
  await tickItem(sql, accountId, listId, TRITANIUM, true);
  const shown = await plans(browser, listId);
  expect(shown).toMatchObject({ pending: false, places: [{ id: `station:${JITA}`, unknown: 0, why: null, pending: false }, { id: `station:${AMARR}`, unknown: 0 }] });
  expect(Date.now() - Date.parse(shown.places[0]!.at!)).toBeLessThan(10_000);
  // One warrior has 5 m³. In Jita one is missing, in Amarr a ship.
  expect(shown.plans.one).toMatchObject({ stops: [{ place: `station:${JITA}` }], goods: 200_400, haul: 10 * (5000 + 20), missing: [need(WARRIOR, 1)] });
  // 100,000 and 25,000 for the haul are more than 120,000.
  expect(shown.plans.cheapest).toMatchObject({ goods: 220_000 + 400 + 200, haul: 10 * (2500 + 20), volume: 5025, missing: [], unknown: [], noVolume: [] });
  expect(shown.plans.local).toMatchObject({ goods: 200_000 + 400 + 200, haul: 10 * (5000 + 20), missing: [] });
  expect(asked(TYPES)).toBe(1);
  expect(eve.requests.find(({ route }) => route === TYPES)!.headers).not.toHaveProperty('authorization');
  await plans(browser, listId);
  expect([asked(TYPES), asked(ORDERS)]).toEqual([1, 4]);
  // Without scripts the page has the same.
  const html = await (await browser.fetch(`/einkauf?liste=${listId}&preise`)).text();
  expect(html).toContain('220.600');
});

test('what the own characters have is taken off on request only, and nothing of anybody else', async () => {
  const { browser, accountId } = await player();
  await player(ALPHA);
  await twoPlaces(accountId);
  sell(FORGE, WARRIOR, [100, 50]);
  sell(FORGE, RIFTER, [1000, 50]);
  for (const id of [MARA, ALPHA]) {
    await sql`insert into character_data (character_id, kind, data, expires_at) values (${id}, 'assets', '{}', now() + interval '1 hour')
      on conflict (character_id, kind) do nothing`;
    await sql`delete from asset where character_id = ${id}`;
  }
  const own = (character: number, type: number, quantity: number, fitted = false, copy = false) =>
    sql`insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity) values (${character}, ${type}, ${`station:${JITA}`}, ${fitted}, ${copy}, false, ${quantity})`;
  await own(MARA, WARRIOR, 2);
  await own(MARA, WARRIOR, 1, true);
  await own(MARA, RIFTER, 5, false, true);
  await own(ALPHA, RIFTER, 5);
  await own(ALPHA, WARRIOR, 5);
  const listId = (await addItems(sql, accountId, { name: 'x' }, [need(RIFTER, 1), need(WARRIOR, 5)]))!;
  const goods = async (use?: string) => (await plans(browser, listId, use)).plans.cheapest.goods;
  expect(await goods()).toBe(1500);
  expect(await goods('?verbaut=mit')).toBe(1500);
  expect(await goods('?bestand=ab')).toBe(1300);
  expect(await goods('?bestand=ab&verbaut=mit')).toBe(1200);
});

const page = async (browser: Client, listId: string, more = '') => (await (await browser.fetch(`/einkauf?liste=${listId}&preise=1${more}`)).text()).replaceAll('<!---->', '').replaceAll('&nbsp;', ' ');

test('the ship says where a fit is put together, as in the workbench', async () => {
  const { browser, accountId } = await player();
  await sql`insert into character_data (character_id, kind, data, expires_at) values (${MARA}, 'assets', '{}', now() + interval '1 hour') on conflict (character_id, kind) do nothing`;
  await sql`delete from asset where character_id = ${MARA}`;
  for (const [type, place] of [[RIFTER, AMARR], [WARRIOR, JITA], [TRITANIUM, JITA]] as const) {
    await sql`insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity) values (${MARA}, ${type}, ${`station:${place}`}, false, false, false, 5)`;
  }
  const needs = [need(RIFTER, 1), need(WARRIOR, 5), need(TRITANIUM, 5)];
  expect(await page(browser, (await addItems(sql, accountId, { name: 'x' }, needs))!)).toMatch(/Bauort Amarr/);
  // With two ships nobody knows which.
  expect(await page(browser, (await addItems(sql, accountId, { name: 'y' }, [...needs, need(ships[0]!, 1)]))!)).toMatch(/Bauort Jita/);
});

test('a mutated module is only in contracts, and not in the text for the game', async () => {
  const { browser, accountId } = await player();
  await twoPlaces(accountId);
  sell(FORGE, RIFTER, [1000, 50]);
  sell(DOMAIN, RIFTER);
  const [mutated, name] = [47745, '500MN Abyssal Microwarpdrive'];
  const html = await page(browser, (await addItems(sql, accountId, { name: 'x' }, [need(RIFTER, 1), need(mutated, 2)]))!);
  expect(html).toContain(`Nur über Verträge:</strong> 2 × ${name}`);
  expect(html).not.toContain('Nirgends zu haben');
  expect(html).toContain(`Nicht im Text, nur über Verträge:</strong> 2 × ${name}`);
  expect(/<textarea[^>]*Was es am Markt gibt[^>]*>([^<]*)</.exec(html)![1]).toBe('Rifter 1');
  const alone = await page(browser, (await addItems(sql, accountId, { name: 'y' }, [need(mutated, 1)]))!);
  expect(alone).toContain('Nicht im Text, nur über Verträge:</strong> 1 × ');
  expect(alone).not.toContain('<textarea readonly');
});

test('what has no market here does not make a plan preliminary for ever', async () => {
  const { browser, accountId } = await player();
  await twoPlaces(accountId);
  for (const region of [FORGE, DOMAIN]) sell(region, RIFTER, [1000, 50]);
  const html = await page(browser, (await addItems(sql, accountId, { name: 'x' }, [need(RIFTER, 1), need(PLEX, 1)]))!);
  expect(html).toContain('Für manche Teile kennt Fitsune keinen Markt.');
  expect(html).not.toContain('Der Plan ist vorläufig');
});

test('a packaged volume EVE does not say or cannot give is said, and the larger unpacked one counts meanwhile', async () => {
  const { browser, accountId } = await player();
  await twoPlaces(accountId, 10);
  eve.packagedVolumes.set(RIFTER, null);
  // Only where the haul costs something.
  for (const type of [RIFTER, CONTAINER]) sell(DOMAIN, type);
  const listId = (await addItems(sql, accountId, { name: 'x' }, [need(RIFTER, 1), need(CONTAINER, 1)]))!;
  const works = eve.fail(TYPES, 503);
  const unpacked = unpackedVolume(RIFTER) + unpackedVolume(CONTAINER);
  expect(await plans(browser, listId)).toMatchObject({ unpacked: [RIFTER, CONTAINER], noVolume: [], plans: { cheapest: { haul: 10 * unpacked, volume: unpacked, noVolume: [], missing: [] } } });
  works();
  await sql`insert into packaged_volume values (${CONTAINER}, 10, now() - interval '31 days')`;
  const shown = await plans(browser, listId);
  // An old one of EVE is better than none.
  expect(shown).toMatchObject({ pending: false, unpacked: [RIFTER], plans: { cheapest: { haul: 100 + 10 * unpackedVolume(RIFTER) } } });
});

test('an unknown volume does not make a haul free: it counts before the cheapest place is chosen', async () => {
  const { browser, accountId } = await player();
  await twoPlaces(accountId, 10);
  const ship = ships[30]!;
  sell(FORGE, ship, [100_000, 9]);
  sell(DOMAIN, ship, [100_001, 9]);
  const works = eve.fail(TYPES, 503);
  const listId = (await addItems(sql, accountId, { name: 'x' }, [need(ship, 1)]))!;
  const shown = await plans(browser, listId);
  works();
  expect(shown).toMatchObject({ unpacked: [ship], plans: { one: { stops: [{ place: `station:${AMARR}` }] }, cheapest: { stops: [{ place: `station:${AMARR}` }] } } });
});

test('20 volumes are asked for at once, the rest with the next question', async () => {
  const { browser, accountId } = await player();
  await twoPlaces(accountId, 10);
  const listId = (await addItems(sql, accountId, { name: 'x' }, ships.slice(0, 25).map((type) => need(type, 1))))!;
  const first = await plans(browser, listId);
  expect([asked(TYPES), first.pending, first.unpacked.length]).toEqual([20, true, 5]);
  const second = await plans(browser, listId);
  expect([asked(TYPES), second.pending, second.unpacked]).toEqual([25, false, []]);
});

test('volumes that could not be loaded do not keep the others waiting', async () => {
  const { browser, accountId } = await player();
  await twoPlaces(accountId, 10);
  const wanted = ships.slice(40, 65);
  const listId = (await addItems(sql, accountId, { name: 'x' }, wanted.map((type) => need(type, 1))))!;
  // An answer that makes no sense. Errors would make a pause for all of them.
  const works = eve.fail(TYPES, 200);
  expect((await plans(browser, listId)).unpacked).toEqual(wanted);
  works();
  expect((await plans(browser, listId)).unpacked).toEqual(wanted.slice(0, 20));
});

test('two accounts that need the same volume at the same time ask once', async () => {
  const both = [await player(MARA), await player(ALPHA)];
  const lists = await Promise.all(both.map(({ accountId }) => addItems(sql, accountId, { name: 'x' }, [need(ships[31]!, 1)])));
  eve.delayMs = 400;
  const answers = await Promise.all(both.map(({ browser }, i) => plans(browser, lists[i]!)));
  expect(answers.map(({ unpacked }) => unpacked)).toEqual([[], []]);
  expect(asked(TYPES)).toBe(1);
});

test('a price that is out of date and cannot be renewed is used, and said', async () => {
  const { browser, accountId } = await player();
  await twoPlaces(accountId);
  const type = types[600]!;
  sell(FORGE, type, [5, 10]);
  sell(DOMAIN, type);
  const listId = (await addItems(sql, accountId, { name: 'x' }, [need(type, 2)]))!;
  expect((await plans(browser, listId)).places).toMatchObject([{ old: 0, why: null }, { old: 0, why: null }]);
  await sql`update market_orders set expires_at = now() - interval '1 second' where station_id = ${JITA}`;
  const works = eve.fail(ORDERS, 503);
  const shown = await plans(browser, listId);
  expect(shown.places).toMatchObject([{ unknown: 0, old: 1, why: 'eve' }, { unknown: 0, old: 0, why: null }]);
  expect(shown.plans.cheapest).toMatchObject({ goods: 10, missing: [], unknown: [] });
  const html = await (await browser.fetch(`/einkauf?liste=${listId}&preise`)).text();
  for (const text of ['1 Preis abgelaufen.', 'Für 1 Ort fehlen Preise oder sind abgelaufen']) expect(html).toContain(text);
  works();
});

test('what is not known stays unknown, and a place without access does not count', async () => {
  const { browser, accountId } = await player();
  await twoPlaces(accountId);
  sell(FORGE, TRITANIUM, [5, 10]);
  sell(DOMAIN, TRITANIUM);
  const listId = (await addItems(sql, accountId, { name: 'x' }, [need(TRITANIUM, 20), need(PLEX, 1)]))!;
  const shown = await plans(browser, listId);
  expect(shown.plans.cheapest).toMatchObject({ goods: 50, missing: [need(TRITANIUM, 10)], unknown: [PLEX] });
  expect(shown.places[0]).toMatchObject({ unknown: 1, why: 'type' });

  await sql`insert into market_place (account_id, kind, place_id, position) values (${accountId}, 'structure', 1045000000009, 2)`;
  await sql`insert into structure_access (character_id, structure_id, name, refused) values (${MARA}, 1045000000009, 'Hof', true)`;
  const refused = await plans(browser, listId);
  expect(refused.places[2]).toMatchObject({ unknown: 2, why: 'access', pending: false });
  expect(refused.plans.cheapest.missing).toEqual([need(TRITANIUM, 10)]);
});

test('a list longer than the questions of an account: nothing is called complete, and later questions go to what is still missing', async () => {
  const { browser, accountId } = await player();
  await twoPlaces(accountId);
  const wanted = types.slice(0, 400);
  const listId = (await addItems(sql, accountId, { name: 'x' }, wanted.map((type) => need(type, 1))))!;
  let shown = await plans(browser, listId);
  for (let i = 0; shown.pending && i < 20; i++) shown = await plans(browser, listId);
  // 400 of 500 questions, the first place first.
  expect(asked(ORDERS)).toBe(400);
  expect(shown.places).toMatchObject([{ unknown: 0, why: null }, { unknown: 400, why: 'limit' }]);
  expect(shown.plans.cheapest.missing).toEqual([]);
  // Everything is for sale in Jita, so that only the place says that Amarr may be cheaper.
  expect(shown.plans.cheapest.unknown).toEqual([]);
  for (const type of wanted.slice(0, 3)) sell(FORGE, type);
  await sql`delete from market_orders where station_id = ${JITA} and type_id = any(${wanted.slice(0, 3)})`;
  expect((await plans(browser, listId)).plans.local).toMatchObject({ missing: [], unknown: wanted.slice(0, 3) });
  expect(asked(ORDERS)).toBe(400);
  // The rest is for the workbench.
  const items = wanted.slice(0, 3).map((type) => need(type, 1));
  const prices = await browser.fetch('/preise', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ places: [`station:${JITA}`], items }) });
  expect(await prices.json()).toMatchObject({ places: [{ why: null, items: items.map(() => ({ state: 'none' })) }] });
});

test('prices that nobody has asked for yet come before old ones', async () => {
  const { browser, accountId } = await player(ALPHA);
  await twoPlaces(accountId);
  const wanted = types.slice(500, 510);
  const listId = (await addItems(sql, accountId, { name: 'x' }, wanted.map((type) => need(type, 1))))!;
  await plans(browser, listId);
  await sql`update market_orders set expires_at = now() - interval '1 second'`;
  await sql`delete from market_orders where station_id = ${AMARR}`;
  eve.requests.length = 0;
  await plans(browser, listId);
  const regions = eve.requests.filter(({ route }) => route === ORDERS).map(({ url }) => Number(url.pathname.split('/')[2]));
  expect(regions).toHaveLength(20);
  // Eight are asked for at once, so the order is not exact.
  expect(regions.slice(0, 5)).toEqual(Array(5).fill(DOMAIN));
});

test('players of both languages at once get their own words, also those made while the database works', async () => {
  const speakers = await Promise.all([MARA, MARA].map(async (id, i) => {
    const browser = await app.loginAs(id);
    browser.cookies.set('sprache', i ? 'en' : 'de');
    return browser;
  }));
  const wanted = ['Von einem Teil gehen höchstens 1 Milliarde Stück auf eine Liste.', 'A list holds at most 1 billion pieces of one part.'];
  const accountId = await accountOf(MARA);
  const listId = (await addItems(sql, accountId, { name: 'x' }, [need(RIFTER, 1_000_000_000)]))!;
  const answers = await Promise.all(Array.from({ length: 10 }, async (_, i) => (await add(speakers[i % 2]!, { target: listId, text: 'Rifter 1' })).text()));
  for (const [i, html] of answers.entries()) expect(wanted.map((text) => html.includes(text)), String(i)).toEqual([i % 2 === 0, i % 2 === 1]);
});
