// Many requests at once: whoever waits for a lock or for EVE leaves the server to the others.
import { request as rawRequest } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Sql } from '../../src/lib/server/db.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { ADDRESS_HEADER, answerEve, startApp, type App, type Client } from './harness.ts';
import { within } from '../limit.ts';

const IDS = Array.from({ length: 10 }, (_, i) => 92000001 + i);
const TOKEN = 'POST /v2/oauth/token';

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let app: App;
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  for (const id of IDS) eve.characters.push({ id, name: `Pilot ${id}`, owner: `owner-${id}`, corporation: 98000001, skills: [], implants: [], fittings: [] });
  app = await startApp({ DATABASE_URL: database.url, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url });
});
afterAll(async () => {
  await app?.stop();
  await database?.drop();
  await eve?.stop();
});
beforeEach(async () => {
  await sql`delete from account`;
  await sql`delete from login_attempt`;
});

const change = (browser: Client, id: number, signal?: AbortSignal) =>
  browser.fetch('/crew?/endGrant', { method: 'POST', body: new URLSearchParams({ character: String(id) }), signal });
/** Runs `run` while nobody else gets at the tokens, as during a refresh for which EVE takes its time. */
const whileLocked = (run: () => Promise<void>) =>
  sql.begin(async (tx) => {
    await tx`select 1 from character for key share`;
    await tx`select 1 from character_token for update`;
    await run();
  });
/** Connections of the app that wait for a lock or for EVE. */
const held = async () =>
  (await sql`select 1 from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()
    and (wait_event_type = 'Lock' or (state = 'idle in transaction' and query not like '%character_token for update'))`).length;
/** The page of a stranger is there long before any lock is free. */
async function othersAreServed(): Promise<void> {
  const start = Date.now();
  expect((await app.client().fetch('/health')).status).toBe(200);
  expect(Date.now() - start).toBeLessThan(1_000);
}
const statuses = async (calls: Promise<Response>[]) => (await Promise.all(calls)).map(({ status }) => status);

test('one account that changes much at once waits in its own line', async () => {
  const browser = await app.loginAs(IDS[0]!);
  let calls: Promise<Response>[] = [];
  await whileLocked(async () => {
    calls = Array.from({ length: 12 }, () => change(browser, IDS[0]!));
    await sleep(500);
    await othersAreServed();
    expect(await held()).toBe(2);
  });
  expect(await statuses(calls)).toEqual(Array(12).fill(200));
});

test('so does a guest who comes back from EVE many times', async () => {
  const id = IDS[0]!;
  await app.loginAs(id);
  const guests = Array.from({ length: 12 }, () => app.client('9.9.9.9'));
  const callbacks: string[] = [];
  for (const guest of guests) callbacks.push(await guest.callbackFor(id));
  let calls: Promise<Response>[] = [];
  await whileLocked(async () => {
    calls = guests.map((guest, i) => guest.fetch(callbacks[i]!));
    await sleep(500);
    await othersAreServed();
    expect(await held()).toBe(2);
  });
  expect(await statuses(calls)).toEqual(Array(12).fill(303));
});

/** A change and a login of people who have nothing to do with the crowd, and a page. */
async function strangersGetThrough(player: Client, id: number, login: () => Promise<Response>): Promise<void> {
  const start = Date.now();
  expect(await statuses([change(player, id), login(), app.client().fetch('/health')])).toEqual([200, 303, 200]);
  expect(Date.now() - start).toBeLessThan(1_500);
}

test('logins that wait for EVE are in nobody else\'s way', async () => {
  const player = await app.loginAs(IDS[9]!);
  const guests = ['9.9.9.1', '9.9.9.2', '9.9.9.3'].flatMap((address) => [app.client(address), app.client(address)]);
  const callbacks: string[] = [];
  for (const guest of guests) callbacks.push(await guest.callbackFor(IDS[0]!));
  const late = app.client();
  const lateCallback = await late.callbackFor(IDS[8]!);
  const leaving = new AbortController();
  const repair = eve.fail(TOKEN, 0);
  eve.requests.length = 0;
  const calls = guests.map((guest, i) => guest.fetch(callbacks[i]!, { signal: leaving.signal }));
  try {
    await vi.waitFor(() => expect(eve.requests.filter(({ route }) => route === TOKEN)).toHaveLength(6), 3_000);
    // Those six never get their answer. The one of the stranger does.
    repair();
    await strangersGetThrough(player, IDS[9]!, () => late.fetch(lateCallback));
  } finally {
    repair();
    leaving.abort();
    await Promise.allSettled(calls);
  }
});

test('one account whose tokens EVE keeps waiting for is in nobody else\'s way', async () => {
  const player = await app.loginAs(IDS[9]!);
  const late = app.client();
  const lateCallback = await late.callbackFor(IDS[8]!);
  const browser = await app.loginAs(IDS[0]!);
  const own = IDS.slice(0, 5);
  for (const id of own.slice(1)) await (await browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() }).then(async (started) =>
    browser.fetch(await answerEve(started.headers.get('location')!, id)))).text();
  const leaving = new AbortController();
  const repair = eve.fail(TOKEN, 0);
  eve.requests.length = 0;
  const asked = () => eve.requests.filter(({ route }) => route === TOKEN).length;
  const calls: Promise<Response>[] = own.slice(1).map((id) => browser.fetch(`/pilot/${id}/fits`, { signal: leaving.signal }));
  try {
    await vi.waitFor(() => expect(asked()).toBeGreaterThanOrEqual(2), 3_000);
    calls.push(...own.slice(1, 3).map((id) => change(browser, id, leaving.signal)));
    await sleep(500);
    // The other two of the four places are for other accounts.
    expect(asked()).toBe(2);
    repair();
    await strangersGetThrough(player, IDS[9]!, () => late.fetch(lateCallback));
  } finally {
    repair();
    leaving.abort();
    await Promise.allSettled(calls);
  }
  await vi.waitFor(async () => expect(await held()).toBe(0), { timeout: 30_000, interval: 200 });
}, 60_000);

test('a login that finds the line full can be finished with the same address', async () => {
  await app.loginAs(IDS[0]!);
  const guests = Array.from({ length: 3 }, () => app.client('9.9.9.9'));
  const callbacks: string[] = [];
  for (const guest of guests) callbacks.push(await guest.callbackFor(IDS[0]!));
  await whileLocked(async () => {
    const first = guests.slice(0, 2).map((guest, i) => guest.fetch(callbacks[i]!));
    await vi.waitFor(async () => expect(await held()).toBe(2), 3_000);
    expect((await guests[2]!.fetch(callbacks[2]!)).status).toBe(503);
    await Promise.all(first);
  });
  expect((await guests[2]!.fetch(callbacks[2]!)).status).toBe(303);
});

test('many accounts together, some of them with a slow EVE, leave 4 of the 10 connections', async () => {
  const crew: [Client, number][] = [];
  for (const id of IDS) crew.push([await app.loginAs(id), id]);
  // Four refreshes, which hold a connection each until EVE answers.
  const repair = eve.fail(TOKEN, 0);
  eve.requests.length = 0;
  const abort = new AbortController();
  const calls: Promise<unknown>[] = crew.slice(0, 4).map(([browser, id]) => browser.fetch(`/pilot/${id}/fits`, { signal: abort.signal }));
  try {
    await vi.waitFor(() => expect(eve.requests.filter(({ route }) => route === TOKEN)).toHaveLength(4), 3_000);
    // The same characters, so that each change waits for the refresh.
    calls.push(...crew.slice(0, 4).flatMap(([browser, id]) => [change(browser, id, abort.signal), change(browser, id, abort.signal)]));
    await sleep(500);
    expect(await held()).toBe(6);
    await othersAreServed();
  } finally {
    repair();
    abort.abort();
    await Promise.allSettled(calls);
  }
  // EVE's time limit ends the refreshes, and everything is free again.
  await vi.waitFor(async () => expect(await held()).toBe(0), { timeout: 15_000, interval: 200 });
  expect((await change(crew[9]![0], IDS[9]!)).status).toBe(200);
});

test('of many accounts at most 6 changes hold a connection', async () => {
  const crew: [Client, number][] = [];
  for (const id of IDS) crew.push([await app.loginAs(id), id]);
  let calls: Promise<Response>[] = [];
  await whileLocked(async () => {
    calls = crew.map(([browser, id]) => change(browser, id));
    await sleep(500);
    expect(await held()).toBe(6);
    await othersAreServed();
  });
  expect(await statuses(calls)).toEqual(Array(10).fill(200));
});

test('changes that ask EVE and store the answer do not lock each other out', async () => {
  const crew: [Client, number][] = [];
  for (const id of IDS.slice(0, 6)) crew.push([await app.loginAs(id), id]);
  eve.delayMs = 300;
  try {
    const calls = crew.map(([browser, id]) =>
      browser.fetch('/fits?/importGame', { method: 'POST', body: new URLSearchParams({ character: String(id), fitting: '1' }) }),
    );
    // Found out from EVE that there is no such fit. Without the token it would be 503.
    expect(await statuses(calls)).toEqual(Array(6).fill(404));
  } finally {
    eve.delayMs = 0;
  }
});

test('the 30th change at once is refused at once, those who wait give up after some seconds, and who leaves makes room', async () => {
  const id = IDS[0]!;
  const browser = await app.loginAs(id);
  await whileLocked(async () => {
    const leaving = new AbortController();
    const first = [change(browser, id), change(browser, id)];
    await vi.waitFor(async () => expect(await held()).toBe(2), 3_000);
    const waiting = Array.from({ length: 27 }, (_, i) => change(browser, id, i === 0 ? undefined : leaving.signal));
    await sleep(500);
    const start = Date.now();
    const refused = await change(browser, id);
    expect(Date.now() - start).toBeLessThan(within(500));
    expect(refused.status).toBe(503);
    expect(await refused.text()).toBe('Das ging gerade nicht. Versuche es gleich noch einmal.');
    leaving.abort();
    const left = await Promise.allSettled(waiting.slice(1));
    expect(left.every(({ status }) => status === 'rejected')).toBe(true);
    await sleep(200);
    expect(await Promise.race([change(browser, id).then(({ status }) => status), sleep(500, 'waits')])).toBe('waits');
    // PostgreSQL ends each wait for a lock after 5 seconds, the line the wait for a place after 4. The second change can
    // wait for the first one and then for the token.
    expect(await statuses([...first, waiting[0]!])).toEqual([503, 503, 503]);
    expect(Date.now() - start).toBeLessThan(12_000);
  });
});

test('a change whose session ends while it waits does nothing', async () => {
  const id = IDS[0]!;
  const browser = await app.loginAs(id);
  let first: Promise<Response>[] = [];
  let late!: Promise<Response>;
  await whileLocked(async () => {
    first = [change(browser, id), change(browser, id)];
    await vi.waitFor(async () => expect(await held()).toBe(2), 3_000);
    late = browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() });
    await sleep(300);
    await sql`delete from session`;
  });
  await Promise.all(first);
  const { status, headers } = await late;
  expect([status, headers.get('location')]).toEqual([303, '/']);
  expect(await sql`select 1 from login_attempt`).toHaveLength(0);
});

test('who sends slowly keeps nobody else waiting, also not a guest behind the same address', async () => {
  const slow: ReturnType<typeof rawRequest>[] = [];
  // Four accounts, and guests.
  for (const id of [...IDS.slice(0, 4), null]) {
    const browser = id === null ? app.client() : await app.loginAs(id);
    for (let i = 0; i < 2; i++) {
      const sending = rawRequest(`${app.url}/crew?/endGrant`, {
        method: 'POST',
        headers: {
          origin: app.url, [ADDRESS_HEADER]: '9.9.9.9', cookie: `__Host-session=${browser.cookies.get('__Host-session')}`,
          'content-type': 'application/x-www-form-urlencoded', 'content-length': '18',
        },
      });
      sending.on('error', () => {});
      sending.write('character');
      slow.push(sending);
    }
  }
  await sleep(500);
  try {
    const browser = await app.loginAs(IDS[9]!);
    const guest = app.client('9.9.9.9');
    const callback = await guest.callbackFor(IDS[8]!);
    await strangersGetThrough(browser, IDS[9]!, () => guest.fetch(callback));
  } finally {
    for (const sending of slow) sending.destroy();
  }
});

test('noting a visit waits for nobody', async () => {
  const browser = await app.loginAs(IDS[0]!);
  await sql`update session set last_seen_at = now() - interval '6 minutes'`;
  const seen = async () => (await sql`select last_seen_at > now() - interval '1 minute' as seen from session`)[0]!.seen;
  await sql.begin(async (tx) => {
    // As a change does that waits for a refresh.
    await tx`select from account for update`;
    const start = Date.now();
    expect(await statuses(Array.from({ length: 12 }, () => browser.fetch('/')))).toEqual(Array(12).fill(200));
    expect(Date.now() - start).toBeLessThan(3_000);
  });
  // The next one notes it.
  expect(await seen()).toBe(false);
  await browser.fetch('/');
  expect(await seen()).toBe(true);
});

test('what the pages ask for in the background is limited per account', async () => {
  const [browser, other] = [await app.loginAs(IDS[0]!), await app.loginAs(IDS[1]!)];
  const paths = ['/ziel', '/ziel/x', '/pilot/1', '/pilot/1/fits'];
  for (let i = 0; i < 30; i++) expect(await statuses(paths.map((path) => browser.fetch(path)))).toEqual([200, 404, 404, 404]);
  for (const path of paths) {
    const refused = await browser.fetch(path);
    expect([refused.status, refused.headers.get('retry-after')], path).toEqual([429, '60']);
  }
  expect((await other.fetch('/ziel')).status).toBe(200);
});

test('storing what EVE has sent keeps no page waiting', async () => {
  const browsers: Client[] = [];
  for (const id of IDS.slice(0, 4)) browsers.push(await app.loginAs(id));
  let calls: Promise<Response>[] = [];
  await sql.begin(async (tx) => {
    await tx`lock table character_data in share mode`;
    calls = browsers.map((browser) => browser.fetch('/sync', { method: 'POST' }));
    // As many as there are connections for reading.
    await vi.waitFor(async () => expect(await held()).toBeGreaterThanOrEqual(4), 3_000);
    await othersAreServed();
  });
  expect(await statuses(calls)).toEqual(Array(4).fill(200));
});
