import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import type { Prices } from '../../src/lib/market/price.ts';
import { deleteAccount } from '../../src/lib/server/account.ts';
import { endGrant, switchGroup, unlinkCharacter } from '../../src/lib/server/auth/characters.ts';
import { removeSold } from '../../src/lib/server/auth/ownership.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { namesKept } from '../../src/lib/server/market/names.ts';
import { appendPlace, changePlace, placesOf, stationEntry, PLACE_TEXTS } from '../../src/lib/server/market/places.ts';
import { addStructure, checkAgain, searchPlaces, structureOrders } from '../../src/lib/server/market/structures.ts';
import { take } from '../../src/lib/server/limits.ts';
import { lockGrant } from '../../src/lib/server/tokens.ts';
import { startFakeEve, type FakeEve, type FakeStructure } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const NEULING = 90000003;
const MARKET = 'GET /markets/structures/{id}';
const NAME = 'GET /universe/structures/{id}';
const SEARCH = 'GET /characters/{id}/search';
const HUBS = [60003760, 60008494, 60011866, 60004588, 60005686].map((id) => `station:${id}`);
const JITA = HUBS[0]!;
const RIFTER = 587;
const TRITANIUM = 34;
const WAREHOUSE = 60000001;
const GROUP_SCOPES = [MARKET, NAME, SEARCH];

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
  await sql`delete from structure_market`;
  await sql`delete from market_orders`;
  eve.requests.length = 0;
  eve.structures.clear();
  eve.delayMs = 0;
  for (const name of Object.keys(eve.esiHeaders)) delete eve.esiHeaders[name];
  eve.characters.find(({ id }) => id === ALPHA)!.owner = 'owner-alpha';
  lines = [];
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
});
afterEach(() => void vi.restoreAllMocks());

// A new number for every test, because the server remembers what has just failed.
let lastId = 1_040_000_000_000;
type Orders = FakeStructure['orders'];
function structure(orders: Orders = [{ type_id: RIFTER, price: 100, volume_remain: 5 }], more: Partial<FakeStructure> = {}): number {
  eve.structures.set(++lastId, { name: `Perimeter - Hof ${lastId}`, orders, ...more });
  return lastId;
}
const many = (count: number, types = 50): Orders => Array.from({ length: count }, (_, i) => ({ type_id: 1000 + (i % types), price: 1 + i, volume_remain: 1, order_id: i }));

const post = (browser: Client, action: string, fields: Record<string, string> = {}) =>
  browser.fetch(`/einkauf/plaetze?/${action}`, { method: 'POST', body: new URLSearchParams(fields) });
const add = (browser: Client, id: number, character = MARA) => post(browser, 'add', { place: `structure:${id}`, character: String(character) });
const ask = (browser: Client, places: string[], items = [{ type: RIFTER, quantity: 1 }]) =>
  browser.fetch('/preise', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ places, items }) });
async function priceAt(browser: Client, id: number, items = [{ type: RIFTER, quantity: 1 }]): Promise<Prices['places'][number]> {
  const response = await ask(browser, [`structure:${id}`], items);
  expect(response.status).toBe(200);
  return ((await response.json()) as Prices).places[0]!;
}
/** The one answer for a place that does not exist, belongs to somebody else or refuses. */
const noAccess = (id: string, types = [RIFTER]) => ({ id, name: '', at: null, pending: false, why: 'access', items: types.map((type) => ({ type, state: 'unknown', found: 0, total: 0 })) });
const accountOf = async (characterId: number) => (await sql`select account_id from character where id = ${characterId}`)[0]?.account_id as string;
async function link(browser: Client, characterId: number): Promise<void> {
  const start = await browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() });
  expect((await browser.fetch(await answerEve(start.headers.get('location')!, characterId))).status).toBe(303);
}
/** An account with this structure among its places. */
async function trader(characterId: number, id: number) {
  const browser = await app.loginAs(characterId);
  expect((await add(browser, id, characterId)).status).toBe(200);
  return { browser, accountId: await accountOf(characterId) };
}
const routes = () => eve.requests.map(({ route }) => route).filter((route) => GROUP_SCOPES.includes(route));
const pagesAsked = () => eve.requests.filter(({ route }) => route === MARKET).map(({ url }) => Number(url.searchParams.get('page')));
const tokensOf = () => new Set(eve.requests.filter(({ route }) => route === MARKET).map(({ headers }) => headers.authorization));
const count = async (table: string) => (await sql`select count(*)::int as n from ${sql(table)}`)[0]!.n as number;
const expire = () => sql`update structure_market set expires_at = now() - interval '1 second'`;
const ageProof = (characterId: number) => sql`update structure_access set proved_at = now() - interval '61 minutes' where character_id = ${characterId}`;
const ids = async (accountId: string) => (await placesOf(sql, accountId)).map(({ id }) => id);

test('the trade hubs are the places until something is chosen, then they are added, sorted, priced and removed', async () => {
  const browser = await app.loginAs(MARA);
  const accountId = await accountOf(MARA);
  expect(await ids(accountId)).toEqual(HUBS);
  expect(await count('market_place')).toBe(0);
  expect(await (await browser.fetch('/einkauf/plaetze')).text()).toMatch(/1\. Jita IV[^<]*\(Standard\)/);

  expect((await post(browser, 'move', { place: HUBS[1]!, to: 'up' })).status).toBe(200);
  expect(await ids(accountId)).toEqual([HUBS[1], HUBS[0], ...HUBS.slice(2)]);
  // Past the ends nothing happens.
  await post(browser, 'move', { place: HUBS[1]!, to: 'up' });
  await post(browser, 'move', { place: HUBS[4]!, to: 'down' });
  await post(browser, 'move', { place: HUBS[1]!, to: 'down' });
  expect(await ids(accountId)).toEqual(HUBS);

  for (const [typed, stored] of [['1.234,567', 1234.57], ['1000000', 1_000_000], ['0', 0], ['800', 800]] as const) {
    expect((await post(browser, 'cost', { place: JITA, iskPerM3: typed })).status).toBe(200);
    expect((await placesOf(sql, accountId))[0]!.iskPerM3).toBe(stored);
  }
  for (const typed of ['1000000,01', '-1', 'viel', '', 'NaN', 'Infinity']) {
    expect((await post(browser, 'cost', { place: JITA, iskPerM3: typed })).status, typed).toBe(400);
  }
  expect((await placesOf(sql, accountId))[0]!.iskPerM3).toBe(800);

  for (const place of HUBS.slice(1)) expect((await post(browser, 'remove', { place })).status).toBe(200);
  const last = await post(browser, 'remove', { place: JITA });
  expect([last.status, (await last.text()).includes('Ein Handelsplatz muss bleiben, sonst')]).toEqual([409, true]);
  expect((await post(browser, 'add', { place: HUBS[2]! })).status).toBe(200);
  expect(await ids(accountId)).toEqual([JITA, HUBS[2]]);
  expect(routes()).toEqual([]);
});

test('only Jita and one structure, the structure first: exactly these two, until its access ends', async () => {
  const id = structure();
  const { browser, accountId } = await trader(MARA, id);
  for (const place of HUBS.slice(1)) expect((await post(browser, 'remove', { place })).status).toBe(200);
  await post(browser, 'move', { place: `structure:${id}`, to: 'up' });
  expect((await placesOf(sql, accountId)).map(({ id, name, iskPerM3, refused }) => ({ id, name, iskPerM3, refused }))).toEqual([
    { id: `structure:${id}`, name: `Perimeter - Hof ${id}`, iskPerM3: 0, refused: false },
    { id: JITA, name: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant', iskPerM3: 0, refused: false },
  ]);
  const html = await (await browser.fetch('/einkauf/plaetze')).text();
  expect(html).toContain(`1. Perimeter - Hof ${id} (Standard)`);
  expect(html).not.toMatch(/\d\. Amarr/);
  // When the last place goes with its access, the account is not left without any.
  await post(browser, 'remove', { place: JITA });
  await switchGroup(sql, accountId, MARA, 'markets', false);
  expect(await ids(accountId)).toEqual(HUBS);
});

test('a character finds stations and structures by name, and a station has prices of its own', async () => {
  const id = structure(undefined, { name: 'Perimeter - Haus' });
  structure(undefined, { name: 'Perimeter - Geheim', dock: [ALPHA] });
  const browser = await app.loginAs(MARA);
  for (const text of ['Pe', '  Pe ', '', 'x'.repeat(101)]) {
    expect((await post(browser, 'search', { character: String(MARA), text })).status).toBe(400);
  }
  expect(routes()).toEqual([]);
  const response = await post(browser, 'search', { character: String(MARA), text: ' perimeter ' });
  const html = await response.text();
  expect(response.status).toBe(200);
  expect(html).toContain('Perimeter - Haus');
  expect(html).toContain('Perimeter VII - Attrappe Lagerhaus');
  expect(html).toContain(`value="structure:${id}"`);
  expect(html).not.toContain('Geheim');

  expect((await post(browser, 'add', { place: `station:${WAREHOUSE}` })).status).toBe(200);
  const place = ((await (await ask(browser, [`station:${WAREHOUSE}`])).json()) as Prices).places[0]!;
  // The fake EVE has a seller there, cheaper than at Jita.
  expect(place).toMatchObject({ id: `station:${WAREHOUSE}`, name: 'Perimeter VII - Attrappe Lagerhaus', items: [{ state: 'available', total: 1487 }] });
  // Not for a guest and not for another account.
  for (const other of [app.client(), await app.loginAs(ALPHA)]) {
    expect(await (await ask(other, [`station:${WAREHOUSE}`])).json()).toEqual({ places: [noAccess(`station:${WAREHOUSE}`)] });
  }
});

test('nothing found is no error, and more than ten are said', async () => {
  for (let i = 0; i < 12; i++) structure(undefined, { name: `Vielfach ${i}` });
  const browser = await app.loginAs(MARA);
  expect(await (await post(browser, 'search', { character: String(MARA), text: 'gibtsnicht' })).text()).toContain('findet keine Station und keine Struktur');
  expect(await (await post(browser, 'search', { character: String(MARA), text: 'vielfach' })).text()).toContain('Es gibt noch mehr Treffer.');
  expect(routes().filter((route) => route === NAME)).toHaveLength(10);
});

const CUT = 'Die Suche ist nicht vollständig.';
const search = async (browser: Client, text: string, character = MARA) => (await post(browser, 'search', { character: String(character), text })).text();
const namesAsked = () => routes().filter((route) => route === NAME).length;

test('names are remembered for the character that has seen them, and only for this one', async () => {
  const all = Array.from({ length: 10 }, (_, i) => structure(undefined, { name: `Merkhof ${i}` }));
  const [a, b] = [await app.loginAs(MARA), await app.loginAs(ALPHA)];
  for (let i = 0; i < 4; i++) {
    const html = await search(a, 'merkhof');
    for (let j = 0; j < 10; j++) expect(html).toContain(`Merkhof ${j}`);
    expect(html).not.toContain(CUT);
  }
  expect(namesAsked()).toBe(10);
  // B asks for each name itself, and does not learn of the one it may not see.
  eve.structures.get(all[0]!)!.dock = [MARA];
  expect(await search(b, 'merkhof', ALPHA)).not.toContain('Merkhof 0');
  expect(namesAsked()).toBe(19);
  // Gone from the search of EVE is gone here.
  eve.structures.get(all[1]!)!.dock = [ALPHA];
  expect(await search(a, 'merkhof')).not.toContain('Merkhof 1<');
});

test('a name one account has seen is not known to the next account with the same character', async () => {
  structure(undefined, { name: 'Umzughof 1' });
  await app.loginAs(MARA);
  await app.loginAs(ALPHA);
  const [first, second] = [await accountOf(MARA), await accountOf(ALPHA)];
  await searchPlaces(sql, first, MARA, 'umzughof');
  await searchPlaces(sql, first, MARA, 'umzughof');
  expect(namesAsked()).toBe(1);
  // Past everything that forgets names, so that only their key is left.
  await sql`delete from session where account_id = ${first}`;
  await sql`update account set main_character_id = null where id = ${first}`;
  await sql`update character set account_id = ${second} where id = ${MARA}`;
  await searchPlaces(sql, second, MARA, 'umzughof');
  expect(namesAsked()).toBe(2);
});

test('a search that ran out of questions says that names are missing', async () => {
  const browser = await app.loginAs(MARA);
  for (const word of ['Ahof', 'Bhof', 'Chof']) for (let i = 0; i < 10; i++) structure(undefined, { name: `${word} ${i}` });
  for (const word of ['Ahof', 'Bhof']) expect(await search(browser, word)).not.toContain(CUT);
  const html = await search(browser, 'Chof');
  expect(html).toContain('Chof 6');
  expect(html).not.toContain('Chof 7');
  expect(html).toContain(CUT);
  expect(html).not.toContain('Es gibt noch mehr Treffer.');
});

test('a structure whose name nobody can see is left out, and the search goes on', async () => {
  const first = structure(undefined, { name: 'Leerhof 1' });
  const empty = structure(undefined, { name: '\u3164\u2800 \u200b\u2063\u115f' });
  structure(undefined, { name: 'Leerhof 2' });
  const real = globalThis.fetch;
  await app.loginAs(MARA);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) =>
    String(input).includes('/search?') ? Response.json({ structure: [first, empty, first + 2] }) : real(input, init),
  );
  const answer = await searchPlaces(sql, await accountOf(MARA), MARA, 'Leerhof');
  expect(answer).toEqual({ found: [{ id: `structure:${first}`, name: 'Leerhof 1' }, { id: `structure:${first + 2}`, name: 'Leerhof 2' }], more: false, cut: false });
  await expect(addStructure(sql, await accountOf(MARA), MARA, empty)).rejects.toMatchObject({ code: 'UNEXPECTED_ANSWER' });
});

test('a name is text of strangers: one line, no invisible signs, not too long, never HTML', async () => {
  const id = structure(undefined, { name: `<b>Ha\u202Ell\u0000o</b>\n\u200Bda ${'x'.repeat(300)}` });
  const { browser, accountId } = await trader(MARA, id);
  const { name } = (await placesOf(sql, accountId)).at(-1)!;
  expect(name).toMatch(/^<b>Hallo<\/b> da x+$/);
  expect(name).toHaveLength(100);
  const html = await (await browser.fetch('/einkauf/plaetze')).text();
  expect(html).toContain('&lt;b>Hallo&lt;/b> da');
  expect(html).not.toContain('<b>Hallo');
});

test('the prices of a structure: all pages, sell orders only, an order on two pages once, and nobody sells the rest', async () => {
  const orders: Orders = many(2500, 1).map((order) => ({ ...order, type_id: RIFTER, price: 2 }));
  orders[1000] = { ...orders[999]! };
  orders[7] = { ...orders[7]!, is_buy_order: true };
  const id = structure(orders);
  const { browser } = await trader(MARA, id);
  eve.requests.length = 0;
  const place = await priceAt(browser, id, [{ type: RIFTER, quantity: 5000 }, { type: TRITANIUM, quantity: 1 }, { type: 999_999_999, quantity: 1 }]);
  expect(place).toEqual({
    id: `structure:${id}`,
    name: `Perimeter - Hof ${id}`,
    at: expect.any(String),
    pending: false,
    why: 'type',
    items: [
      { type: RIFTER, state: 'partial', found: 2498, total: 4996 },
      { type: TRITANIUM, state: 'none', found: 0, total: 0 },
      { type: 999_999_999, state: 'unknown', found: 0, total: 0 },
    ],
  });
  expect(pagesAsked().toSorted()).toEqual([1, 2, 3]);
  await priceAt(browser, id);
  expect(pagesAsked()).toHaveLength(3);
  const response = await ask(browser, [`structure:${id}`, JITA]);
  expect(((await response.json()) as Prices).places.map((one) => [one.id, one.items[0]!.state])).toEqual([[`structure:${id}`, 'available'], [JITA, 'available']]);
});

test('unknown, foreign and forbidden structures give the same answer and cost the same calls', async () => {
  const foreign = structure(undefined, { name: 'Geheimer Hof', dock: [MARA], trade: [MARA] });
  const dockOnly = structure(undefined, { name: 'Nur Dockrecht', trade: [MARA] });
  const { browser: owner } = await trader(MARA, foreign);
  await priceAt(owner, foreign);
  const browser = await app.loginAs(ALPHA);
  const answers = [];
  for (const id of [++lastId, foreign, dockOnly]) {
    eve.requests.length = 0;
    const [adding, price, moving, checking] = [await add(browser, id, ALPHA), await ask(browser, [`structure:${id}`]), await post(browser, 'move', { place: `structure:${id}`, to: 'up' }), await post(browser, 'check', { place: `structure:${id}` })];
    const texts = await Promise.all([adding, price, moving, checking].map((response) => response.text()));
    for (const text of texts) expect(text).not.toMatch(/Geheimer|Dockrecht/);
    for (const text of texts.toSpliced(1, 1)) expect(text).toContain(PLACE_TEXTS.unknown);
    expect(JSON.parse(texts[1]!)).toEqual({ places: [noAccess(`structure:${id}`)] });
    texts[1] = texts[1]!.replace(String(id), '');
    // The nonce of the policy and of the scripts is another one every time.
    answers.push({ status: [adding, price, moving, checking].map(({ status }) => status), texts: texts.map((text) => text.replaceAll(/nonce="[^"]*"/g, '').replaceAll(/__sveltekit_\w+/g, '')), asked: routes() });
  }
  expect(answers[0]).toMatchObject({ status: [404, 200, 404, 404], asked: [MARKET] });
  expect(answers[1]).toEqual(answers[0]);
  expect(answers[2]).toEqual(answers[0]);
  expect(await count('structure_access')).toBe(1);
  expect(await (await ask(app.client(), [`structure:${foreign}`])).json()).toEqual({ places: [noAccess(`structure:${foreign}`)] });
});

test('places without access stand among others, whose prices come as always, and a type without a market is unknown there too', async () => {
  const foreign = structure();
  await trader(MARA, foreign);
  const own = structure();
  const { browser } = await trader(ALPHA, own);
  await priceAt(browser, own);
  eve.requests.length = 0;
  // 670 is a capsule.
  const items = [RIFTER, 670].map((type) => ({ type, quantity: 1 }));
  const places = [`structure:${foreign}`, JITA, 'station:1', `structure:${own}`, `structure:${++lastId}`];
  const answer = (await (await ask(browser, places, items)).json()) as Prices;
  expect(answer.places.map(({ id }) => id)).toEqual(places);
  for (const i of [0, 2, 4]) expect(answer.places[i]).toEqual(noAccess(places[i]!, [RIFTER, 670]));
  for (const i of [1, 3]) expect(answer.places[i]).toMatchObject({ why: null, items: [{ state: 'available' }, { state: 'none' }] });
  expect(routes()).toEqual([]);
  // Alone they cost EVE nothing.
  eve.requests.length = 0;
  await ask(browser, [places[0]!, places[2]!], [{ type: TRITANIUM, quantity: 1 }]);
  expect(eve.requests).toEqual([]);
  for (const id of ['structure:0', 'structure:', 'structure:1x', 'planet:5', '60003760', `structure:${'9'.repeat(16)}`]) expect((await ask(browser, [JITA, id])).status, id).toBe(400);
});

test('a refusal during the request takes only this place, the others keep their prices', async () => {
  const id = structure();
  const { browser } = await trader(MARA, id);
  await ageProof(MARA);
  eve.structures.get(id)!.trade = [];
  const { places } = (await (await ask(browser, [`structure:${id}`, JITA])).json()) as Prices;
  expect(places).toEqual([noAccess(`structure:${id}`), expect.objectContaining({ id: JITA, items: [expect.objectContaining({ state: 'available' })] })]);
});

test('two accounts share one load, each with a proof of its own', async () => {
  const id = structure(many(2500));
  const [a, b] = [await trader(MARA, id), await trader(ALPHA, id)];
  eve.requests.length = 0;
  eve.delayMs = 100;
  const items = [{ type: 1000, quantity: 1 }];
  const both = await Promise.all([priceAt(a.browser, id, items), priceAt(b.browser, id, items)]);
  expect(pagesAsked().toSorted()).toEqual([1, 2, 3]);
  expect(both[0]).toEqual(both[1]);

  await expire();
  await Promise.all([priceAt(a.browser, id, items), priceAt(b.browser, id, items)]);
  expect(pagesAsked()).toHaveLength(6);
});

test('a structure is loaded at most every 5 minutes, whatever EVE says', async () => {
  const id = structure();
  const { browser } = await trader(MARA, id);
  eve.esiHeaders.expires = new Date(Date.now() + 10_000).toUTCString();
  await priceAt(browser, id);
  const [row] = await sql`select extract(epoch from expires_at - fetched_at)::int as life from structure_market`;
  expect(row!.life).toBe(300);
});

test('a proof older than an hour is renewed with the own token, and without it nothing is shown', async () => {
  const id = structure();
  const [a, b] = [await trader(MARA, id), await trader(ALPHA, id)];
  await priceAt(a.browser, id);
  await ageProof(ALPHA);
  eve.requests.length = 0;
  expect(await priceAt(b.browser, id)).toMatchObject({ items: [{ state: 'available' }] });
  expect(pagesAsked()).toEqual([1]);
  expect(await priceAt(b.browser, id)).toMatchObject({ items: [{ state: 'available' }] });
  expect(pagesAsked()).toEqual([1]);

  await ageProof(ALPHA);
  const repair = eve.fail(MARKET, 503);
  try {
    // The orders are here and fresh, but not for this account.
    expect(await priceAt(b.browser, id)).toMatchObject({ at: null, pending: false, why: 'eve', items: [{ state: 'unknown', total: 0 }] });
    expect(await priceAt(a.browser, id)).toMatchObject({ items: [{ state: 'available' }] });
  } finally {
    repair();
  }
});

test('a refusal ends the view at once, is asked again only on a click, and others keep theirs', async () => {
  const id = structure();
  const [a, b] = [await trader(MARA, id), await trader(ALPHA, id)];
  await priceAt(a.browser, id);
  await ageProof(ALPHA);
  eve.structures.get(id)!.trade = [MARA];
  eve.requests.length = 0;
  for (let i = 0; i < 3; i++) {
    expect(await priceAt(b.browser, id)).toEqual(noAccess(`structure:${id}`));
  }
  expect(pagesAsked()).toEqual([1]);
  expect((await placesOf(sql, b.accountId)).at(-1)).toMatchObject({ refused: true });
  expect(await (await b.browser.fetch('/einkauf/plaetze')).text()).toContain('Kein Zugang.');
  await priceAt(a.browser, id);
  expect(pagesAsked()).toEqual([1]);

  // In this process, which has not just seen the refusal.
  expect(await checkAgain(sql, b.accountId, id)).toBe('UNKNOWN');
  expect(pagesAsked()).toEqual([1, 1]);
  eve.structures.get(id)!.trade = [ALPHA];
  await sql`update character_token set updated_at = now() where character_id = ${ALPHA}`;
  expect((await post(b.browser, 'check', { place: `structure:${id}` })).status).toBe(200);
  expect(await priceAt(b.browser, id)).toMatchObject({ items: [{ state: 'available' }] });
});

test('a refusal while the own proof is still good ends the view too', async () => {
  const id = structure();
  const { browser } = await trader(MARA, id);
  await priceAt(browser, id);
  await expire();
  eve.structures.get(id)!.trade = [];
  expect(await priceAt(browser, id)).toEqual(noAccess(`structure:${id}`));
});

test('a check right after a refusal asks nobody, says so and is not counted', async () => {
  const id = structure();
  const { browser, accountId } = await trader(MARA, id);
  eve.structures.get(id)!.trade = [];
  await ageProof(MARA);
  await priceAt(browser, id);
  eve.requests.length = 0;
  const response = await post(browser, 'check', { place: `structure:${id}` });
  expect([response.status, (await response.text()).includes('EVE hat das vor weniger als einer Minute abgelehnt.')]).toEqual([429, true]);
  expect(pagesAsked()).toEqual([]);

  expect(await checkAgain(sql, accountId, id)).toBe('UNKNOWN');
  for (let i = 0; i < 20; i++) expect(await checkAgain(sql, accountId, id)).toBe('RESTING');
  expect(pagesAsked()).toHaveLength(1);
  // With another token EVE is asked again: 11 checks are left of the 12.
  const renew = () => sql`update character_token set updated_at = clock_timestamp() where character_id = ${MARA}`;
  for (let i = 0; i < 11; i++) {
    await renew();
    expect(await checkAgain(sql, accountId, id)).toBe('UNKNOWN');
  }
  await renew();
  expect(await checkAgain(sql, accountId, id)).toBe('OFTEN');
  expect(pagesAsked()).toHaveLength(12);
});

test('an account that is deleted while a place is added gets nothing stored, and the log does not name it', async () => {
  const browser = await app.loginAs(MARA);
  const accountId = await accountOf(MARA);
  eve.delayMs = 300;
  eve.requests.length = 0;
  const adding = post(browser, 'add', { place: `station:${WAREHOUSE}` });
  await vi.waitFor(() => expect(eve.requests.map(({ route }) => route)).toContain('GET /universe/stations/{id}'));
  await deleteAccount(sql, accountId);
  const { status } = await adding;
  expect(app.stdout() + app.stderr()).not.toContain(accountId);
  // As without a session.
  expect(status).toBe(303);
  expect(await changePlace(sql, accountId, JITA, 'down')).toBe('UNKNOWN');
});

test('another own character takes over when one is refused', async () => {
  const id = structure();
  const { browser, accountId } = await trader(MARA, id);
  await link(browser, ALPHA);
  expect((await add(browser, id, ALPHA)).status).toBe(200);
  expect((await ids(accountId)).filter((place) => place === `structure:${id}`)).toHaveLength(1);
  eve.structures.get(id)!.trade = [MARA];
  expect(await priceAt(browser, id)).toMatchObject({ items: [{ state: 'available' }] });
  expect((await sql`select character_id from structure_access where refused`).map((row) => row.character_id)).toEqual([ALPHA]);
});

test('what may be refused has a limit per account', async () => {
  const browser = await app.loginAs(MARA);
  eve.requests.length = 0;
  const all = await Promise.all(Array.from({ length: 15 }, () => add(browser, ++lastId)));
  expect(all.filter(({ status }) => status === 404)).toHaveLength(12);
  expect(all.filter(({ status }) => status === 429)).toHaveLength(3);
  expect(routes()).toHaveLength(12);
  expect((await add(await app.loginAs(ALPHA), structure(), ALPHA)).status).toBe(200);
});

/** Calls `change` once while the second page is under way. */
function onSecondPage(change: () => void) {
  const real = globalThis.fetch;
  let changed = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const answer = await real(input, init);
    if (!changed && String(input).includes('/markets/structures/') && String(input).endsWith('page=2')) {
      changed = true;
      change();
    }
    return answer;
  });
}

const more = (count: number): Orders => Array.from({ length: count }, (_, i) => ({ type_id: 1000, price: 1, volume_remain: 1, order_id: 10_000 + i }));
test.each([
  // 50 types, so 1000 orders have 20 of each.
  ['fewer', (orders: Orders) => void (orders.length = 1500), 30],
  ['more', (orders: Orders) => void orders.unshift(...more(1000)), 70 + 1000],
])('EVE has %s pages while a structure loads: the new set comes at once and whole', async (_, change, expected) => {
  const orders = many(3500);
  const id = structure(orders);
  const { accountId } = await trader(MARA, id);
  onSecondPage(() => change(orders));
  expect((await structureOrders(sql, accountId, id, [1000]))!.orders!.get(1000)).toHaveLength(expected);
});

test('when the number of pages changes every time, the set before stays', async () => {
  const orders = many(1500);
  const id = structure(orders);
  const { accountId } = await trader(MARA, id);
  await structureOrders(sql, accountId, id, [1000]);
  await expire();
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input).endsWith('page=2')) orders.push(...more(1000));
    return real(input, init);
  });
  const answer = await structureOrders(sql, accountId, id, [1000]);
  expect(answer!.orders!.get(1000)).toHaveLength(30);
  expect(answer!.why).toBe('eve');
});

test.each([
  ['a price as text', { price: '5' }],
  ['no type', { type_id: undefined }],
  ['another structure', { location_id: 5 }],
])('an order with %s gives unknown and stores nothing', async (_, change) => {
  const id = structure();
  const { accountId } = await trader(MARA, id);
  Object.assign(eve.structures.get(id)!.orders[0]!, change);
  const answer = await structureOrders(sql, accountId, id, [RIFTER]);
  expect(answer).toMatchObject({ orders: null, why: 'eve', pending: false });
  expect([await count('structure_market'), await count('structure_order')]).toEqual([0, 0]);
  // The log does not say where somebody trades, nor who.
  expect(lines.join()).toContain('structure not refreshed');
  expect(lines.join()).not.toMatch(new RegExp(`${id}|${MARA}|${accountId}`));
});

/** What ends the access of ALPHA in Mara's account, or of Mara's account. */
const ENDS: [string, (accountId: string, browser: Client) => Promise<unknown>][] = [
  ['switching off', (accountId) => switchGroup(sql, accountId, ALPHA, 'markets', false)],
  ['unlinking', (accountId) => unlinkCharacter(sql, accountId, ALPHA)],
  ['ending the grant', (accountId) => endGrant(sql, accountId, ALPHA)],
  ['the sale', async () => {
    eve.characters.find(({ id }) => id === ALPHA)!.owner = 'owner-new';
    await app.loginAs(ALPHA);
  }],
  ['deleting the account', (accountId) => deleteAccount(sql, accountId)],
  ['90 days', async (accountId) => {
    await sql`update account set last_visit_at = now() - interval '91 days' where id = ${accountId}`;
    expect(await cleanUp(sql)).toMatchObject({ inactive: 1 });
  }],
];

/** Mara's account with a structure that only her alt has access to. */
async function altTrader(id: number) {
  const browser = await app.loginAs(MARA);
  await link(browser, ALPHA);
  expect((await add(browser, id, ALPHA)).status).toBe(200);
  return { browser, accountId: await accountOf(MARA) };
}

test.each(ENDS)('%s removes the access and the place', async (_, end) => {
  const id = structure(undefined, { trade: [ALPHA] });
  const { browser, accountId } = await altTrader(id);
  await priceAt(browser, id);
  await end(accountId, browser);
  expect(await count('structure_access')).toBe(0);
  expect(await sql`select from market_place where kind = 'structure'`).toHaveLength(0);
  expect(await structureOrders(sql, accountId, id, [RIFTER])).toBeNull();
  await cleanUp(sql, undefined, { skipAccounts: true });
  expect(await count('structure_market')).toBe(0);
});

/** The one of ENDS happens in the running app, which keeps names of its own. */
const SALE: (typeof ENDS)[number] = ['the sale', (accountId) => sql.begin((tx) => removeSold(tx, ALPHA, accountId))];
test.each([...ENDS.filter(([name]) => name !== 'the sale'), SALE])('%s forgets the names a search has seen', async (_, end) => {
  structure(undefined, { name: 'Merkfrei 1' });
  const { browser, accountId } = await altTrader(structure());
  await searchPlaces(sql, accountId, ALPHA, 'merkfrei');
  await searchPlaces(sql, accountId, ALPHA, 'merkfrei');
  expect(namesKept(accountId)).toBe(1);
  await end(accountId, browser);
  expect(namesKept(accountId)).toBe(0);
});

test('switched off while EVE gives a name: it is not kept either', async () => {
  structure(undefined, { name: 'Merkspät 1' });
  await app.loginAs(MARA);
  const accountId = await accountOf(MARA);
  eve.requests.length = 0;
  eve.delayMs = 300;
  const running = searchPlaces(sql, accountId, MARA, 'merkspät').catch((error: unknown) => error);
  await vi.waitFor(() => expect(routes()).toContain(NAME));
  await switchGroup(sql, accountId, MARA, 'markets', false);
  expect(await running).toMatchObject({ code: 'NOT_GRANTED' });
  expect(namesKept(accountId)).toBe(0);
});

test.each(ENDS)('%s while the structure loads: nothing is written, and nothing more is asked', async (name, end) => {
  const id = structure(many(20_000), { trade: [ALPHA] });
  const { browser, accountId } = await altTrader(id);
  eve.requests.length = 0;
  eve.delayMs = 200;
  const loading = structureOrders(sql, accountId, id, [1000]);
  await vi.waitFor(() => expect(pagesAsked().length).toBeGreaterThanOrEqual(2));
  await end(accountId, browser);
  const asked = pagesAsked().length;
  expect(await loading).toBeNull();
  await sleep(300);
  expect([await count('structure_market'), await count('structure_order'), await count('structure_access')], name).toEqual([0, 0, 0]);
  // At most the two that had been on their way to EVE.
  expect(pagesAsked().length).toBeLessThanOrEqual(asked + 2);
  expect(pagesAsked().length).toBeLessThan(20);
});

test('switched off, no request with these permissions leaves the server', async () => {
  const id = structure();
  const { browser, accountId } = await trader(MARA, id);
  const off = await browser.fetch('/crew?/switch', { method: 'POST', body: new URLSearchParams({ character: String(MARA), group: 'markets', on: 'false' }) });
  expect(await off.text()).toContain('hat die Daten dazu gelöscht');
  eve.requests.length = 0;
  expect((await add(browser, id)).status).toBe(409);
  expect((await post(browser, 'search', { character: String(MARA), text: 'Perimeter' })).status).toBe(409);
  expect((await post(browser, 'check', { place: `structure:${id}` })).status).toBe(404);
  expect(await priceAt(browser, id)).toEqual(noAccess(`structure:${id}`));
  await expect(searchPlaces(sql, accountId, MARA, 'Perimeter')).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  await expect(addStructure(sql, accountId, MARA, id)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  expect(routes()).toEqual([]);
  expect(await ids(accountId)).toEqual(HUBS);
});

/** What is asked last, so that nothing else notices the switch before the result is used. */
test.each([
  ['added', (id: number, accountId: string) => addStructure(sql, accountId, MARA, id)],
  ['searched for', (_: number, accountId: string) => searchPlaces(sql, accountId, MARA, 'Perimeter - Hof')],
])('switched off while EVE gives the name of a structure that is %s: nothing is stored or shown', async (_, run) => {
  const id = structure();
  await app.loginAs(MARA);
  const accountId = await accountOf(MARA);
  eve.requests.length = 0;
  eve.delayMs = 300;
  const running = run(id, accountId).catch((error: unknown) => error);
  await vi.waitFor(() => expect(routes()).toContain(NAME));
  await switchGroup(sql, accountId, MARA, 'markets', false);
  expect(await running).toMatchObject({ code: 'NOT_GRANTED' });
  expect([await count('structure_access'), await count('market_place')]).toEqual([0, 0]);
});

test('switched off while the last page is under way, or the place removed: nothing is written', async () => {
  for (const end of [(accountId: string) => switchGroup(sql, accountId, MARA, 'markets', false), (accountId: string, id: number) => changePlace(sql, accountId, `structure:${id}`, 'remove')]) {
    await sql`delete from account`;
    const id = structure();
    const { browser, accountId } = await trader(MARA, id);
    eve.delayMs = 300;
    const answer = priceAt(browser, id);
    eve.requests.length = 0;
    await vi.waitFor(() => expect(pagesAsked()).toHaveLength(1));
    await end(accountId, id);
    expect(await answer).toEqual(noAccess(`structure:${id}`));
    eve.delayMs = 0;
    expect([await count('structure_market'), await count('structure_access')]).toEqual([0, 0]);
  }
});

test('EVE has ended the grant while the last page is under way: nothing is written', async () => {
  const id = structure();
  const { accountId } = await trader(MARA, id);
  eve.requests.length = 0;
  eve.delayMs = 300;
  const answer = structureOrders(sql, accountId, id, [RIFTER]);
  await vi.waitFor(() => expect(pagesAsked()).toHaveLength(1));
  await sql`delete from character_token where character_id = ${MARA}`;
  expect(await answer).toBeNull();
  expect(await count('structure_market')).toBe(0);
});

test.each([
  ['switches off', (accountId: string, _: number) => switchGroup(sql, accountId, MARA, 'markets', false)],
  ['is refused by EVE', async (_: string, id: number) => void (eve.structures.get(id)!.trade = [ALPHA])],
])('when the account that loads %s, the one that waits loads with its own character', async (_, end) => {
  const id = structure(many(6000));
  const [a, b] = [await trader(MARA, id), await trader(ALPHA, id)];
  eve.requests.length = 0;
  eve.delayMs = 100;
  const first = structureOrders(sql, a.accountId, id, [1000]);
  await vi.waitFor(() => expect(pagesAsked().length).toBeGreaterThan(1));
  const second = structureOrders(sql, b.accountId, id, [1000]);
  await end(a.accountId, id);
  expect(await first).toBeNull();
  expect((await second)!.orders!.get(1000)).toHaveLength(120);
  expect(tokensOf().size).toBe(2);
});

/** EVE answers these requests for a market with `status` until the test ends. */
function answerWith(status: number, headers: Record<string, string>, when: (url: string) => boolean) {
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const answer = await real(input, init);
    return String(input).includes('/markets/structures/') && when(String(input)) ? new Response('', { status, headers }) : answer;
  });
}

test.each(['asks afterwards', 'waits for the same load'])('a pause for one character is not one for the structure: another account that %s gets its prices', async (when) => {
  // The pause is over before the next test.
  onTestFinished(() => sleep(2000));
  const id = structure();
  const [a, b] = [await trader(MARA, id), await trader(ALPHA, id)];
  eve.requests.length = 0;
  eve.delayMs = 200;
  let first = true;
  answerWith(429, { 'retry-after': '2' }, () => first && !(first = false));
  const paused = structureOrders(sql, a.accountId, id, [RIFTER]);
  if (when === 'asks afterwards') await paused;
  else await vi.waitFor(() => expect(pagesAsked()).toHaveLength(1));
  expect((await structureOrders(sql, b.accountId, id, [RIFTER]))!.orders?.get(RIFTER)).toHaveLength(1);
  expect(await paused).toMatchObject({ why: 'eve' });
  expect(tokensOf().size).toBe(2);
});

test('a page that is gone is no refusal, neither for the account that loads nor for the one that waits', async () => {
  const id = structure(many(1500));
  const both = [await trader(MARA, id), await trader(ALPHA, id)];
  await sql`update structure_access set proved_at = now() - interval '61 minutes'`;
  answerWith(404, {}, (url) => url.endsWith('page=2'));
  for (const answer of await Promise.all(both.map(({ accountId }) => structureOrders(sql, accountId, id, [1000])))) {
    expect(answer).toMatchObject({ orders: null, why: 'eve', pending: false });
  }
  expect(await sql`select from structure_access where refused`).toHaveLength(0);
});

test('a structure that is gone is a refusal when the access has to be shown again', async () => {
  const id = structure();
  const { accountId } = await trader(MARA, id);
  answerWith(404, {}, () => true);
  await ageProof(MARA);
  expect(await structureOrders(sql, accountId, id, [RIFTER])).toBeNull();
  expect(await sql`select from structure_access where refused`).toHaveLength(1);
});

test('a place that is removed takes the access with it, but not that of another account', async () => {
  const id = structure();
  const { browser, accountId } = await trader(MARA, id);
  const other = await trader(ALPHA, id);
  expect((await post(browser, 'remove', { place: `structure:${id}` })).status).toBe(200);
  expect((await sql`select character_id from structure_access`).map((row) => row.character_id)).toEqual([ALPHA]);
  expect((await priceAt(other.browser, id)).items[0]!.state).toBe('available');
  expect(await ids(accountId)).toEqual(HUBS);
});

test('no more than 10 places, also when many are added at once, and none is lost', async () => {
  await app.loginAs(MARA);
  const accountId = await accountOf(MARA);
  const adding = Array.from({ length: 8 }, (_, i) => sql.begin((tx) => appendPlace(tx, accountId, stationEntry({ id: 60000100 + i, name: `S${i}`, region: 1 }))));
  const results = await Promise.all([...adding, changePlace(sql, accountId, JITA, 'down')]);
  expect(results.filter((result) => result === 'FULL')).toHaveLength(3);
  expect(new Set(await ids(accountId)).size).toBe(10);
});

/** Every structure that loads waits for `finish`. `started` has them in their order. */
function heldLoads() {
  const started: number[] = [];
  const held = new Map<number, () => void>();
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const id = Number(/markets\/structures\/(\d+)\?/.exec(String(input))?.[1]);
    if (id) {
      started.push(id);
      await new Promise<void>((resolve) => void held.set(id, resolve));
    }
    return real(input, init);
  });
  const finish = (id: number) => held.get(id)!();
  return { started, finish, begun: (count: number) => vi.waitFor(() => expect(started).toHaveLength(count)) };
}

test('two structures load at a time, one for each account, and nobody waits for the many of another one', async () => {
  const [m1, m2, m3, a1, n1] = [0, 0, 0, 0, 0].map(() => structure()) as [number, number, number, number, number];
  const { accountId: mara } = await trader(MARA, m1);
  for (const id of [m2, m3]) expect(await addStructure(sql, mara, MARA, id)).toBeNull();
  const [{ accountId: alpha }, { accountId: neuling }] = [await trader(ALPHA, a1), await trader(NEULING, n1)];
  const { started, finish, begun } = heldLoads();
  const answers = [structureOrders(sql, mara, m1, [RIFTER])];
  await begun(1);
  // One after another: each looks into the database first, and the faster one would be before the other in the line.
  for (const id of [m2, m3]) {
    answers.push(structureOrders(sql, mara, id, [RIFTER]));
    await sleep(100);
  }
  answers.push(structureOrders(sql, alpha, a1, [RIFTER]));
  await begun(2);
  answers.push(structureOrders(sql, neuling, n1, [RIFTER]));
  await sleep(200);
  expect(started).toEqual([m1, a1]);
  finish(a1);
  await begun(3);
  expect(started).toEqual([m1, a1, n1]);
  for (const [i, id] of [m1, m2, m3].entries()) {
    finish(id);
    if (i < 2) await begun(4 + i);
  }
  finish(n1);
  expect(started.slice(3).toSorted()).toEqual([m2, m3]);
  for (const answer of await Promise.all(answers)) expect(answer!.orders?.get(RIFTER)).toHaveLength(1);
});

test('who waits for long keeps the place in line', async () => {
  const [m1, m2, a1, n1] = [0, 0, 0, 0].map(() => structure()) as [number, number, number, number];
  const { accountId: mara } = await trader(MARA, m1);
  expect(await addStructure(sql, mara, MARA, m2)).toBeNull();
  const [{ accountId: alpha }, { accountId: neuling }] = [await trader(ALPHA, a1), await trader(NEULING, n1)];
  const timeout = AbortSignal.timeout;
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout.call(AbortSignal, new Error().stack!.includes('server/places.ts') ? 500 : ms));
  const { started, finish, begun } = heldLoads();
  const answers = [structureOrders(sql, mara, m1, [RIFTER])];
  await begun(1);
  answers.push(structureOrders(sql, alpha, a1, [RIFTER]));
  await begun(2);
  answers.push(structureOrders(sql, neuling, n1, [RIFTER]));
  await sleep(250);
  answers.push(structureOrders(sql, mara, m2, [RIFTER]));
  await sleep(375);
  finish(m1);
  await begun(3);
  expect(started).toEqual([m1, a1, n1]);
  finish(a1);
  await begun(4);
  finish(n1);
  finish(m2);
  await Promise.all(answers);
});

test('access without the permission is none: when EVE renews a token without it, nothing is shown', async () => {
  const id = structure();
  const { browser, accountId } = await trader(MARA, id);
  await priceAt(browser, id);
  await sql`update character_token set scopes = array_remove(scopes, 'esi-markets.structure_markets.v1')`;
  eve.requests.length = 0;
  expect(await priceAt(browser, id)).toEqual(noAccess(`structure:${id}`));
  expect((await placesOf(sql, accountId)).at(-1)).toMatchObject({ refused: true, name: 'Struktur ohne Zugang' });
  expect(eve.requests).toEqual([]);
});

test('after an error of EVE a structure rests for a minute for everybody', async () => {
  const id = structure();
  const [a, b] = [await trader(MARA, id), await trader(ALPHA, id)];
  const repair = eve.fail(MARKET, 503);
  expect(await structureOrders(sql, a.accountId, id, [RIFTER])).toMatchObject({ orders: null, why: 'eve' });
  repair();
  eve.requests.length = 0;
  expect(await structureOrders(sql, b.accountId, id, [RIFTER])).toMatchObject({ orders: null, why: 'eve' });
  expect(pagesAsked()).toEqual([]);
  onTestFinished(() => void vi.useRealTimers());
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
  expect((await structureOrders(sql, b.accountId, id, [RIFTER]))!.orders!.get(RIFTER)).toHaveLength(1);
});

test('the pages an account may ask for have a limit, and it holds up nobody else', async () => {
  const id = structure();
  const [a, b] = [await trader(MARA, id), await trader(ALPHA, id)];
  const rule = { name: 'esi pages of long lists', max: 2000, windowMs: 15 * 60_000 };
  for (let i = 0; i < 2000; i++) take(rule, a.accountId);
  eve.requests.length = 0;
  expect(await structureOrders(sql, a.accountId, id, [RIFTER])).toMatchObject({ orders: null, why: 'limit' });
  expect(pagesAsked()).toEqual([]);
  expect((await structureOrders(sql, b.accountId, id, [RIFTER]))!.orders!.get(RIFTER)).toHaveLength(1);
});

test('an account gets 20 searches in 10 minutes', async () => {
  const browser = await app.loginAs(MARA);
  const statuses = [];
  for (let i = 0; i < 21; i++) statuses.push((await post(browser, 'search', { character: String(MARA), text: 'gibtsnicht' })).status);
  expect(statuses).toEqual([...Array(20).fill(200), 429]);
  expect(routes()).toHaveLength(20);
});

test.each([
  ['more than 500 pages', { 'x-pages': '501' }, 1],
  ['a full page without the number of pages', { 'x-pages': undefined }, 1000],
])('%s: the prices stay unknown', async (_, headers, orders) => {
  const id = structure(many(orders));
  const { accountId } = await trader(MARA, id);
  Object.assign(eve.esiHeaders, headers);
  eve.requests.length = 0;
  expect(await structureOrders(sql, accountId, id, [1000])).toMatchObject({ orders: null, why: 'eve' });
  // And once more, see loadNow.
  expect(pagesAsked()).toEqual([1, 1]);
  expect(await count('structure_market')).toBe(0);
});

test('a refusal that comes when the character is in another account does not end the access there', async () => {
  const id = structure();
  const { accountId } = await altTrader(id);
  const other = await trader(NEULING, id);
  await ageProof(ALPHA);
  eve.structures.get(id)!.trade = [];
  eve.requests.length = 0;
  eve.delayMs = 300;
  const answer = structureOrders(sql, accountId, id, [RIFTER]);
  await vi.waitFor(() => expect(pagesAsked()).toHaveLength(1));
  await sql`update character set account_id = ${other.accountId} where id = ${ALPHA}`;
  expect(await answer).toBeNull();
  expect(await sql`select from structure_access where refused`).toHaveLength(0);
});

test('refused while the last page is under way: nothing is written', async () => {
  const id = structure();
  const { accountId } = await trader(MARA, id);
  eve.requests.length = 0;
  eve.delayMs = 300;
  const answer = structureOrders(sql, accountId, id, [RIFTER]);
  await vi.waitFor(() => expect(pagesAsked()).toHaveLength(1));
  await sql`update structure_access set refused = true, proved_at = null`;
  expect(await answer).toBeNull();
  expect(await count('structure_market')).toBe(0);
  expect(await sql`select from structure_access where refused and proved_at is null`).toHaveLength(1);
});

test('switching off waits for a transaction that stores what came with the permission', async () => {
  await app.loginAs(MARA);
  const accountId = await accountOf(MARA);
  let done = false;
  let switching: Promise<unknown> | undefined;
  await sql.begin(async (tx) => {
    expect(await lockGrant(tx, accountId, MARA, 'esi-markets.structure_markets.v1')).toBe(true);
    switching = switchGroup(sql, accountId, MARA, 'markets', false).then(() => (done = true));
    await sleep(300);
    expect(done).toBe(false);
  });
  await switching;
  expect(done).toBe(true);
});

test('a structure with 300 pages comes in the background and holds up nobody', async () => {
  const id = structure(many(300_000, 12_000));
  const { browser, accountId } = await trader(MARA, id);
  eve.delayMs = 40;
  const before = Date.now();
  expect(await priceAt(browser, id, [{ type: RIFTER, quantity: 1 }])).toMatchObject({ pending: true, at: null, why: null, items: [{ state: 'unknown' }] });
  expect(Date.now() - before).toBeLessThan(3900);
  let slowest = 0;
  // Until everything is stored, and also while it is being written.
  await vi.waitFor(
    async () => {
      const start = Date.now();
      expect((await fetch(`${app.url}/health`)).status).toBe(200);
      slowest = Math.max(slowest, Date.now() - start);
      expect(await count('structure_market')).toBe(1);
    },
    { timeout: 100_000, interval: 20 },
  );
  expect(slowest).toBeLessThan(1000);
  expect(pagesAsked()).toHaveLength(301);
  const stored = await structureOrders(sql, accountId, id, [1000]);
  expect(stored!.orders!.get(1000)).toHaveLength(25);
}, 120_000);

test('the export has the places and the access, and not the orders', async () => {
  const id = structure();
  const { browser } = await trader(MARA, id);
  await priceAt(browser, id);
  const text = await (await browser.fetch('/konto/export')).text();
  const account = JSON.parse(text);
  expect(account.places).toHaveLength(6);
  expect(account.places.at(-1)).toEqual({ kind: 'structure', placeId: id, position: 5, iskPerM3: 0, name: null, regionId: null });
  expect(account.characters[0].structures).toEqual([{ structureId: id, name: `Perimeter - Hof ${id}`, provedAt: expect.any(String), refused: false }]);
  expect(text).not.toContain('remain');
});
