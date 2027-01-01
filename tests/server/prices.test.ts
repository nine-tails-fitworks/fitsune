import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { HUBS as HUBS_LIST } from '../../src/lib/market/places.ts';
import type { Prices } from '../../src/lib/market/price.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { startApp, type App, type Client } from './harness.ts';
import { within } from '../limit.ts';

const ORDERS = 'GET /markets/{id}/orders';
const JITA = 60003760;
const AMARR = 60008494;
const HUBS = [JITA, AMARR, 60011866, 60004588, 60005686].map((id) => `station:${id}`);
const RIFTER = 587;
const TRITANIUM = 34;
const FORGE = 10000002;

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let sql: Sql;
let app: App;
const start = () => startApp({ DATABASE_URL: database.url, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, DATA_DIR: data.dir });
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  app = await start();
});
afterAll(async () => {
  await app?.stop();
  await database?.drop();
  await eve?.stop();
  await data?.remove();
});
beforeEach(async () => {
  await sql`delete from market_orders`;
  eve.requests.length = 0;
  eve.orders.clear();
  eve.delayMs = 0;
  eve.mixedOrders = false;
  for (const name of Object.keys(eve.esiHeaders)) delete eve.esiHeaders[name];
});

/** The first types of the market that a fit can have, so that each test can ask for others. */
let types: number[] = [];
beforeAll(async () => {
  const { Sde } = await import('@eveshipfit/sde-loader');
  const { readFile } = await import('node:fs/promises');
  const sde = new Sde(await readFile(`${data.dir}/sde/14.0.0/sde.dat`));
  types = sde.typesInCategory(7).filter((type) => type.published && type.marketGroupId).map(({ id }) => id);
});

const send = (browser: Client, body: unknown) =>
  browser.fetch('/preise', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const items = (...ids: number[]) => ids.map((type) => ({ type, quantity: 1 }));
async function prices(browser: Client, places: string[], wanted: { type: number; quantity: number }[]): Promise<Prices['places']> {
  const response = await send(browser, { places, items: wanted });
  expect(response.status).toBe(200);
  return ((await response.json()) as Prices).places;
}
const jita = async (wanted: { type: number; quantity: number }[], browser = app.client()) => (await prices(browser, [HUBS[0]!], wanted))[0]!;
/** The same prices past their Expires. */
const age = () => sql`update market_orders set expires_at = now() - interval '1 second', fetched_at = now() - interval '10 minutes'`;
/** An app of its own, because a pause or a used up limit would hit the other tests. */
async function alone(run: (app: App) => Promise<void>): Promise<void> {
  const own = await start();
  try {
    await run(own);
  } finally {
    await own.stop();
  }
}

test('only sell orders at exactly this station count, cheapest first', async () => {
  eve.orders.set(`${FORGE} ${RIFTER}`, [
    { price: 500_000.5, volume_remain: 10, location_id: JITA },
    { price: 400_000.25, volume_remain: 2, location_id: JITA },
    { price: 1, volume_remain: 10, location_id: 60003761 },
    { price: 2, volume_remain: 10, location_id: JITA, is_buy_order: true },
    { price: 3, volume_remain: 100, min_volume: 50, location_id: JITA },
  ]);
  const place = await jita([{ type: RIFTER, quantity: 3 }]);
  expect(place).toEqual({
    id: 'station:60003760',
    name: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant',
    at: expect.any(String),
    pending: false,
    why: null,
    items: [{ type: RIFTER, state: 'available', found: 3, total: 1_300_001 }],
  });
  expect(Date.now() - Date.parse(place.at!)).toBeLessThan(10_000);
  expect(eve.requests).toHaveLength(1);
  expect(eve.requests[0]!.headers).not.toHaveProperty('authorization');
});

test('partly there, not on the market, and what can never be there', async () => {
  eve.orders.set(`${FORGE} ${RIFTER}`, [{ price: 10, volume_remain: 2, location_id: JITA }]);
  eve.orders.set(`${FORGE} ${TRITANIUM}`, []);
  // An abyssal module, a number that is no type, and PLEX, which has a market of its own.
  const { at, items: found } = await jita([{ type: RIFTER, quantity: 5 }, ...items(TRITANIUM, 47702, 999_999_999, 44992)]);
  expect(at).not.toBeNull();
  expect(found).toEqual([
    { type: RIFTER, state: 'partial', found: 2, total: 20 },
    { type: TRITANIUM, state: 'none', found: 0, total: 0 },
    { type: 47702, state: 'none', found: 0, total: 0 },
    { type: 999_999_999, state: 'unknown', found: 0, total: 0 },
    { type: 44992, state: 'unknown', found: 0, total: 0 },
  ]);
  // EVE was not asked for the last three.
  expect(eve.requests.map(({ url }) => url.searchParams.get('type_id')).toSorted()).toEqual([String(TRITANIUM), String(RIFTER)]);
});

test('within the Expires of EVE nobody asks again, also after a restart, and past it once', async () => {
  const first = await jita(items(RIFTER));
  expect(await jita(items(RIFTER))).toEqual(first);
  await alone(async (own) => expect(await jita(items(RIFTER), own.client())).toEqual(first));
  expect(eve.requests).toHaveLength(1);
  const [row] = await sql`select extract(epoch from expires_at - fetched_at)::int as life from market_orders`;
  expect(row!.life).toBeGreaterThan(290);
  await age();
  const next = await jita(items(RIFTER));
  expect(eve.requests).toHaveLength(2);
  expect(Date.parse(next.at!)).toBeGreaterThan(Date.now() - 10_000);
});

test('several who ask at the same time share one call', async () => {
  eve.delayMs = 300;
  const answers = await Promise.all(Array.from({ length: 8 }, () => jita(items(RIFTER, TRITANIUM))));
  expect(eve.requests).toHaveLength(2);
  for (const { items: found } of answers) expect(found.map(({ state }) => state)).toEqual(['available', 'available']);
});

test('places answer in the wanted order, each with its own orders', async () => {
  const found = await prices(app.client(), HUBS.toReversed(), items(RIFTER));
  expect(found.map(({ id }) => id)).toEqual(HUBS.toReversed());
  expect(new Set(found.map(({ items: [item] }) => item!.total)).size).toBe(5);
});

test('all pages count, and an order that moved to the next page only once', async () => {
  const many = Array.from({ length: 2500 }, (_, i) => ({ price: 1, volume_remain: 1, location_id: JITA, order_id: i }));
  many[1000] = { ...many[999]! };
  eve.orders.set(`${FORGE} ${RIFTER}`, many);
  expect((await jita([{ type: RIFTER, quantity: 5000 }])).items[0]).toMatchObject({ state: 'partial', found: 2499 });
  expect(eve.requests.map(({ url }) => url.searchParams.get('page'))).toEqual(['1', '2', '3']);
});

test('a page less while loading gives nothing instead of a part', async () => {
  const many = Array.from({ length: 2500 }, (_, i) => ({ price: 1, volume_remain: 1, location_id: JITA, order_id: i }));
  eve.orders.set(`${FORGE} ${types[0]}`, many);
  eve.delayMs = 300;
  const asking = jita(items(types[0]!));
  await vi.waitFor(() => expect(eve.requests).toHaveLength(2));
  many.length = 1500;
  expect((await asking).items[0]!.state).toBe('unknown');
  expect(await sql`select from market_orders`).toHaveLength(0);
});

test.each([
  ['a price as text', { price: '5' }],
  ['no price', { price: undefined }],
  ['a price of 0', { price: 0 }],
  ['another type', { type_id: 35 }],
  ['no place', { location_id: undefined }],
])('an order with %s gives unknown and a line in the log', async (what, change) => {
  const type = types[10 + what.length]!;
  eve.orders.set(`${FORGE} ${type}`, [{ price: 5, volume_remain: 1, location_id: JITA, ...(change as object) }]);
  const before = app.stderr().length;
  expect(await jita(items(type))).toMatchObject({ at: null, items: [{ state: 'unknown', found: 0, total: 0 }] });
  expect(app.stderr().slice(before)).toContain('"reasons":{"UNEXPECTED_ANSWER":1}');
});

test('while EVE is down the last state stays with its time, without one it is unknown', async () => {
  await alone(async (own) => {
    const first = await jita(items(RIFTER), own.client());
    await age();
    const repair = eve.fail(ORDERS, 503);
    try {
      const { at, pending, why, items: found } = await jita(items(RIFTER, TRITANIUM), own.client());
      expect(found).toEqual([first.items[0], { type: TRITANIUM, state: 'unknown', found: 0, total: 0 }]);
      expect(Date.now() - Date.parse(at!)).toBeGreaterThan(590_000);
      expect([pending, why]).toEqual([false, 'eve']);
      expect((await jita(items(TRITANIUM), own.client())).at).toBeNull();
    } finally {
      repair();
    }
  });
});

test.each([429, 420])('after a %i nobody asks for a while', async (status) => {
  await alone(async (own) => {
    const repair = eve.fail(ORDERS, status, { 'retry-after': '60', 'x-esi-error-limit-reset': '60' });
    expect((await jita(items(RIFTER), own.client())).items[0]!.state).toBe('unknown');
    repair();
    expect(await jita(items(TRITANIUM), own.client())).toMatchObject({ why: 'eve', items: [{ state: 'unknown' }] });
    expect(eve.requests).toHaveLength(1);
  });
});

test('an answer does not wait for a slow EVE: the rest is pending, and there the next time', async () => {
  eve.delayMs = 4000;
  const before = Date.now();
  const first = await prices(app.client(), HUBS.slice(0, 2), items(RIFTER));
  expect(Date.now() - before).toBeLessThan(3900);
  expect(first.map(({ pending, at, items: [item] }) => [pending, at, item!.state])).toEqual(Array(2).fill([true, null, 'unknown']));
  const again = await prices(app.client(), HUBS.slice(0, 2), items(RIFTER));
  expect(again.map(({ pending, items: [item] }) => [pending, item!.state])).toEqual(Array(2).fill([false, 'available']));
  expect(eve.requests).toHaveLength(2);
});

test('one visitor alone never holds more than 8 calls, and others get theirs meanwhile', async () => {
  await alone(async (own) => {
    eve.delayMs = 1000;
    const greedy = own.client('192.0.2.7');
    const all = [0, 1, 2].map((i) => prices(greedy, HUBS, items(...types.slice(i * 100, i * 100 + 100))));
    await vi.waitFor(() => expect(eve.requests).toHaveLength(8));
    const before = Date.now();
    expect((await jita(items(RIFTER), own.client())).items[0]!.state).toBe('available');
    expect(Date.now() - before).toBeLessThan(1900);
    await Promise.all(all);
    // 8 at a time, one after the other within the 3 seconds.
    expect(eve.requests.length).toBeLessThanOrEqual(8 * 4 + 1);
  });
});

test('a visitor who has used up the own calls takes nothing from the others', async () => {
  await alone(async (own) => {
    const greedy = own.client('192.0.2.7');
    await prices(greedy, HUBS, items(...types.slice(0, 100)));
    await vi.waitFor(() => expect(eve.requests).toHaveLength(500), 10_000);
    const [asked, other] = await Promise.all([jita(items(...types.slice(100, 130)), greedy), jita(items(...types.slice(100, 130)), own.client())]);
    expect(new Set(other.items.map(({ state }) => state))).toEqual(new Set(['available']));
    expect([asked.pending, asked.why]).toEqual([false, 'limit']);
    expect(eve.requests).toHaveLength(530);
  });
});

test('who is signed in has calls of the account, whatever others do at the same address', async () => {
  await alone(async (own) => {
    const address = '192.0.2.8';
    const stranger = own.client(address);
    await prices(stranger, HUBS, items(...types.slice(0, 100)));
    await vi.waitFor(() => expect(eve.requests.filter(({ route }) => route === ORDERS)).toHaveLength(500), 10_000);
    const signedIn = await own.loginAs(90000001);
    // Same address from here on.
    const cookies = [...signedIn.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await stranger.fetch('/preise', {
      method: 'POST',
      headers: { cookie: cookies, 'content-type': 'application/json' },
      body: JSON.stringify({ places: [HUBS[0]], items: items(...types.slice(100, 105)) }),
    });
    const [place] = ((await response.json()) as Prices).places;
    expect(place!.items.every(({ state }) => state === 'available')).toBe(true);
    expect((await jita(items(types[106]!), stranger)).why).toBe('limit');
  });
});

test('requests have a limit per address', async () => {
  const browser = app.client();
  const answers = await Promise.all(Array.from({ length: 61 }, () => send(browser, {})));
  expect(answers.filter(({ status }) => status === 400)).toHaveLength(60);
  const refused = answers.find(({ status }) => status === 429)!;
  expect(refused.headers.get('retry-after')).toBe('60');
  expect(await refused.json()).toMatchObject({ message: expect.stringContaining('Zu viele Preisabfragen') });
  expect((await send(app.client(), {})).status).toBe(400);
});

test.each([
  ['no JSON', '{', 400],
  ['no places', { places: [], items: items(RIFTER) }, 400],
  ['6 places without a login', { places: [...HUBS, 'station:1'], items: items(RIFTER) }, 400],
  ['a place twice', { places: [HUBS[0], HUBS[0]], items: items(RIFTER) }, 400],
  ['no items', { places: [HUBS[0]], items: [] }, 400],
  ['301 items', { places: [HUBS[0]], items: items(...Array.from({ length: 301 }, (_, i) => i + 1)) }, 400],
  ['a type twice', { places: [HUBS[0]], items: items(RIFTER, RIFTER) }, 400],
  ['a quantity of 0', { places: [HUBS[0]], items: [{ type: RIFTER, quantity: 0 }] }, 400],
  ['a quantity above a billion', { places: [HUBS[0]], items: [{ type: RIFTER, quantity: 1_000_000_001 }] }, 400],
  ['no kind of place', { places: ['60003760'], items: items(RIFTER) }, 400],
  ['33 KB', ' '.repeat(33 * 1024), 413],
  ['600 KB', ' '.repeat(600 * 1024), 413],
])('%s is refused without asking EVE', async (_, body, status) => {
  const response = await send(app.client(), body);
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ message: expect.any(String) });
  expect(eve.requests).toHaveLength(0);
});

test('without a login every place but the trade hubs has the same answer, and EVE is not asked', async () => {
  const response = await send(app.client(), { places: ['station:60003761', 'structure:1035466617946'], items: items(RIFTER) });
  const nothing = { name: '', at: null, pending: false, why: 'access', items: [{ type: RIFTER, state: 'unknown', found: 0, total: 0 }] };
  expect(await response.json()).toEqual({ places: [{ id: 'station:60003761', ...nothing }, { id: 'structure:1035466617946', ...nothing }] });
  expect(eve.requests).toHaveLength(0);
});

test('a type without a market here is named as the reason only when nothing else is unknown', async () => {
  expect(await jita(items(RIFTER, 44992))).toMatchObject({ why: 'type', items: [{ state: 'available' }, { state: 'unknown' }] });
  eve.esiHeaders['x-pages'] = '21';
  expect((await jita(items(types[70]!, 44992))).why).toBe('eve');
});

test('buy orders do not count, whatever EVE sends', async () => {
  eve.mixedOrders = true;
  eve.orders.set(`${FORGE} ${RIFTER}`, [
    { price: 2, volume_remain: 10, location_id: JITA, is_buy_order: true },
    { price: 5, volume_remain: 10, location_id: JITA },
  ]);
  expect((await jita(items(RIFTER))).items[0]).toMatchObject({ total: 5 });
});

test('the earliest Expires of all pages counts', async () => {
  eve.orders.set(`${FORGE} ${RIFTER}`, Array.from({ length: 2500 }, (_, i) => ({ price: 1, volume_remain: 1, location_id: JITA, order_id: i })));
  eve.delayMs = 300;
  const expires = (seconds: number) => (eve.esiHeaders.expires = new Date(Date.now() + seconds * 1000).toUTCString());
  expires(200);
  const asking = jita(items(RIFTER));
  for (const [page, seconds] of [[2, 100], [3, 290]] as const) {
    await vi.waitFor(() => expect(eve.requests).toHaveLength(page), { interval: 10 });
    expires(seconds);
  }
  expect((await asking).items[0]!.state).toBe('available');
  const [row] = await sql`select extract(epoch from expires_at - now())::int as life from market_orders`;
  expect(row!.life).toBeGreaterThan(90);
  expect(row!.life).toBeLessThanOrEqual(100);
});

test.each([
  ['more than 20 pages', '21', 1],
  ['no page', '0', 1],
  ['a full page that does not say how many there are', undefined, 1000],
])('%s: that is not known to be everything', async (what, pages, count) => {
  const type = types[80 + what.length]!;
  eve.esiHeaders['x-pages'] = pages;
  eve.orders.set(`${FORGE} ${type}`, Array.from({ length: count }, (_, i) => ({ price: 1, volume_remain: 1, location_id: JITA, order_id: i })));
  expect((await jita(items(type))).items[0]!.state).toBe('unknown');
  expect(eve.requests).toHaveLength(1);
});

test('fewer orders than a page need no number of pages', async () => {
  eve.esiHeaders['x-pages'] = undefined;
  expect((await jita(items(RIFTER))).items[0]!.state).toBe('available');
});

test('what somebody else has fetched while it waited in line is not asked for again', async () => {
  eve.delayMs = 1000;
  const last = types[150]!;
  const waiting = jita(items(...types.slice(142, 150), last));
  await vi.waitFor(() => expect(eve.requests).toHaveLength(8));
  eve.delayMs = 0;
  expect((await jita(items(last))).items[0]!.state).toBe('available');
  expect((await waiting).items.every(({ state }) => state === 'available')).toBe(true);
  expect(eve.requests).toHaveLength(9);
});

/** The function itself, in a copy that knows no pause and no calls yet. */
async function inThisProcess(run: (at: typeof import('../../src/lib/server/market/orders.ts').ordersAt) => Promise<void>): Promise<void> {
  for (const [name, value] of Object.entries({
    ORIGIN: 'http://127.0.0.1:1',
    DATABASE_URL: database.url,
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 1).toString('base64')}`,
    EVE_ESI_URL: eve.url,
  })) vi.stubEnv(name, value);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.resetModules();
  try {
    await run((await import('../../src/lib/server/market/orders.ts')).ordersAt);
  } finally {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  }
}
const visitor = { visitor: '192.0.2.1', signedIn: false };

test('while EVE may not be asked, a long list costs the database one query and nothing is pending', () =>
  inThisProcess(async (ordersAt) => {
    let queries = 0;
    const counting = new Proxy(sql, {
      apply(target, self, args) {
        queries++;
        return Reflect.apply(target, self, args) as unknown;
      },
    });
    const repair = eve.fail(ORDERS, 420, { 'x-esi-error-limit-reset': '60' });
    try {
      await ordersAt(sql, HUBS_LIST.slice(0, 1), [RIFTER], visitor);
      const { pending, why } = await ordersAt(counting, HUBS_LIST, types.slice(0, 300), visitor);
      expect([pending.size, why.size, new Set(why.values())]).toEqual([0, 5, new Set(['eve'])]);
      expect(queries).toBe(1);
      expect(vi.mocked(console.warn).mock.calls).toHaveLength(2);
      expect(vi.mocked(console.warn).mock.calls[1]![0]).toContain('"reason":"eve"');
    } finally {
      repair();
    }
  }));

test('of several reasons at a place the limit is named, whichever came first', () =>
  inThisProcess(async (ordersAt) => {
    let sent = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const n = ++sent;
      // The last one allowed is still on its way when the others learn of the limit.
      if (n === 500) await new Promise((resolve) => setTimeout(resolve, 200));
      return new Response(n === 301 || n === 500 ? '{}' : '[]');
    });
    const [jita, amarr] = HUBS_LIST;
    await ordersAt(sql, [jita!], types.slice(0, 300), visitor);
    const { why, pending } = await ordersAt(sql, [amarr!], types.slice(0, 300), visitor);
    expect(sent).toBe(500);
    expect([pending.size, why.get(AMARR)]).toEqual([0, 'limit']);
  }));

/** 60 lists as long as they may be, from three addresses at once. Gives how long another page took at most meanwhile, in ms. */
async function slowestPage(own: App, addresses = ['192.0.2.11', '192.0.2.12', '192.0.2.13']): Promise<number> {
  const lists = Array.from({ length: 60 }, (_, i) => prices(own.client(addresses[i % addresses.length]), HUBS, items(...types.slice(0, 300))));
  let [done, slowest] = [false, 0];
  const all = Promise.all(lists).finally(() => (done = true));
  while (!done) {
    const before = performance.now();
    await (await fetch(`${own.url}/health`)).text();
    slowest = Math.max(slowest, performance.now() - before);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await all;
  return Math.round(slowest);
}
const QUICK_MS = 1000;

test('long lists hold up no other page while EVE may not be asked', () =>
  alone(async (own) => {
    const repair = eve.fail(ORDERS, 420, { 'x-esi-error-limit-reset': '60' });
    await jita(items(RIFTER), own.client());
    repair();
    const slowest = await slowestPage(own);
    console.info('during a pause, ms:', slowest);
    expect(slowest).toBeLessThan(QUICK_MS);
  }));

test('nor when the pause begins while they are being worked on', () =>
  alone(async (own) => {
    eve.delayMs = 1500;
    const repair = eve.fail(ORDERS, 420, { 'x-esi-error-limit-reset': '60' });
    try {
      const slowest = await slowestPage(own);
      console.info('a pause in the middle, ms:', slowest);
      expect(slowest).toBeLessThan(QUICK_MS);
    } finally {
      repair();
    }
  }));

test('nor with a used up limit', () =>
  alone(async (own) => {
    const addresses = ['192.0.2.11', '192.0.2.12'];
    for (const [i, address] of addresses.entries()) await prices(own.client(address), HUBS, items(...types.slice(300 + i * 100, 400 + i * 100)));
    await vi.waitFor(() => expect(eve.requests).toHaveLength(1000), 20_000);
    const slowest = await slowestPage(own, addresses);
    console.info('with a used up limit, ms:', slowest);
    expect(slowest).toBeLessThan(QUICK_MS);
  }));

test('two networks of one household wait in the same line', () =>
  alone(async (own) => {
    eve.delayMs = 1000;
    const both = [1, 2].map((i) => prices(own.client(`2001:db8:7:${i}::1`), HUBS, items(...types.slice(i * 100, i * 100 + 100))));
    await vi.waitFor(() => expect(eve.requests).toHaveLength(8));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(eve.requests).toHaveLength(8);
    await Promise.all(both);
  }));

test('logged in, up to 10 places are allowed', async () => {
  const browser = await app.loginAs(90000001);
  const more = (count: number) => [...HUBS, ...Array.from({ length: count }, (_, i) => `station:${i + 1}`)];
  expect((await send(browser, { places: more(5), items: items(RIFTER) })).status).toBe(200);
  expect((await send(browser, { places: more(6), items: items(RIFTER) })).status).toBe(400);
});

test('no browser keeps the answer, and neither log nor database tells who asked for what', async () => {
  const address = '192.0.2.77';
  const response = await send(app.client(address), { places: [HUBS[0]], items: items(types[60]!) });
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(app.stdout() + app.stderr()).not.toContain(address);
  expect(JSON.stringify(await sql`select * from market_orders`)).not.toContain(address);
  expect(eve.requests.map(({ url, headers }) => url.href + JSON.stringify(headers)).join()).not.toContain(address);
});

test('without game data EVE is not asked, because nobody knows which types there are', async () => {
  const own = await startApp({ DATABASE_URL: database.url, EVE_ESI_URL: eve.url, DATA_DIR: `${data.dir}/nothing` });
  try {
    expect(await jita(items(RIFTER), own.client())).toMatchObject({ why: 'type', pending: false, items: [{ state: 'unknown' }] });
    expect(eve.requests).toHaveLength(0);
  } finally {
    await own.stop();
  }
});

test('a whole fit is quick: 30 types at 100 ms a call', async () => {
  await alone(async (own) => {
    eve.delayMs = 100;
    const time = async (places: string[], from: number) => {
      const before = Date.now();
      const found = await prices(own.client(), places, items(...types.slice(from, from + 30)));
      expect(found.every(({ pending, items: all }) => !pending && all.every(({ state }) => state === 'available'))).toBe(true);
      return Date.now() - before;
    };
    const times = { one: await time(HUBS.slice(0, 1), 0), five: await time(HUBS, 30), known: await time(HUBS, 30) };
    console.info('30 types, ms:', times);
    expect(times.one).toBeLessThan(1500);
    expect(times.five).toBeLessThan(3000);
    expect(times.known).toBeLessThan(within(500));
  });
});
