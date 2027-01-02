// Who may log in: the lists of the operator, in the built app and against a fake EVE.
import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { ACCESS_TEXTS } from '../../src/lib/access.ts';
import { addEntries, endRefused, MAX_ENTRIES, outside, removeEntry, setOnlyListed } from '../../src/lib/server/access.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { checkMembers } from '../../src/lib/server/rooms/affiliation.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { contents, testDatabase, type TestDatabase } from './database.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';

const [MARA, ALPHA, DORA, GERO, HANNA, OWNER] = [90000001, 90000002, 90000004, 90000007, 90000008, 90000990];
/** NIGHT, with Mara and Alpha, and EARLY, with Dora, are in ALLIANCE. Gero, Hanna and the operator are in FOREIGN. */
const [NIGHT, EARLY, FOREIGN, ALLIANCE] = [98000001, 98000002, 98000003, 99000001];
const AFFILIATION = 'POST /characters/affiliation';
const REVOKE = 'POST /v2/oauth/revoke';
const NO_ANSWER = 'EVE antwortet gerade nicht, versuche es gleich noch einmal.';

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let app: App;
let env: Record<string, string>;
let known: string;
/** ESI is not asked the same again for a minute after a failure, so each test where it fails has characters of its own. */
let nextId = 92000001;
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  eve.characters.push({ ...eve.characters[0]!, id: OWNER, name: 'Olaf Testpilot', owner: 'the-owner', corporation: FOREIGN });
  known = JSON.stringify(eve.characters);
  env = {
    ORIGIN: 'http://127.0.0.1:1', DATABASE_URL: database.url, EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 1).toString('base64')}`, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, OWNER_CHARACTER_ID: String(OWNER),
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const { ORIGIN: _, ...rest } = env;
  app = await startApp(rest);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.stop();
  await database?.drop();
  await eve?.stop();
});
beforeEach(async () => {
  for (const table of ['account', 'login_attempt', 'security_event', 'access_entry', 'access_setting', 'ai_owner', 'eve_group']) await sql`delete from ${sql(table)}`;
  eve.characters.splice(0, Infinity, ...JSON.parse(known));
  eve.requests.length = 0;
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => void vi.restoreAllMocks());

type Kind = 'character' | 'corporation' | 'alliance';
const list = (which: 'allowed' | 'blocked') => async (kind: Kind, eveId: number, name = 'Listenname') => {
  const result = await addEntries(sql, [{ list: which, kind, eveId, name }]);
  return typeof result === 'string' ? result : result.ended;
};
const [allow, block] = [list('allowed'), list('blocked')];
const close = () => setOnlyListed(sql, true);
/** As it is read: without the marks of Svelte and with single spaces. */
const plain = (text: string) => text.replace(/<!--[^>]*-->/g, '').replace(/\s+/g, ' ');
const enter = async (id: number, browser = app.client()) => ({ browser, response: await browser.fetch(await browser.callbackFor(id)) });
async function expectIn(id: number): Promise<Client> {
  const { browser, response } = await enter(id);
  expect([response.status, response.headers.get('location')]).toEqual([303, '/']);
  expect(await isIn(browser)).toBe(true);
  return browser;
}
async function expectOut(id: number): Promise<Client> {
  const { browser, response } = await enter(id);
  expect([response.status, response.headers.get('location')]).toEqual([303, '/auth/abgelehnt']);
  expect(browser.cookies.has('__Host-session')).toBe(false);
  const page = await (await browser.fetch('/auth/abgelehnt')).text();
  expect(page).toContain(ACCESS_TEXTS.notWelcome);
  expect(page).not.toMatch(/gesperrt|Liste|Corporation|Allianz/i);
  return browser;
}
/** Whether the session still opens a page that needs one. */
const isIn = async (browser: Client) => (await browser.fetch('/crew')).status === 200;
async function link(browser: Client, id: number): Promise<Response> {
  const response = await browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() });
  return browser.fetch(await answerEve(response.headers.get('location')!, id));
}
const accountOf = async (id: number) => (await sql`select account_id from character where id = ${id}`)[0]?.account_id as string | undefined;
const nothingStored = async () => {
  for (const table of ['account', 'character', 'character_token', 'session', 'login_attempt', 'security_event']) expect(await sql`select from ${sql(table)}`, table).toHaveLength(0);
};
const revoked = () => eve.requests.filter(({ route }) => route === REVOKE).length;
const age = (hours: number) => sql`update character set affiliation_checked_at = now() - ${hours} * interval '1 hour'`;
/** A character EVE knows and no other test uses. */
function newcomer(corporation = NIGHT): number {
  const id = nextId++;
  eve.characters.push({ ...eve.characters[0]!, id, name: `Pilot ${id}`, owner: `owner-${id}`, corporation });
  return id;
}

test('without lists everybody gets in, and nobody is asked where they belong', async () => {
  await expectIn(MARA);
  expect(eve.requests.filter(({ route }) => route === AFFILIATION)).toHaveLength(0);
});

test.each([['character', MARA], ['corporation', NIGHT], ['alliance', ALLIANCE]] as const)('a blocked %s does not get in, and nothing is stored', async (kind, id) => {
  await block(kind, id);
  const browser = await expectOut(MARA);
  await nothingStored();
  expect(revoked()).toBe(1);
  // There is nothing to delete.
  expect(await (await browser.fetch('/auth/abgelehnt')).text()).not.toContain('Meine Daten löschen');
  await expectIn(GERO);
});

test.each([['character', MARA], ['corporation', NIGHT], ['alliance', ALLIANCE]] as const)('with only listed ones a %s on the list gets in and nobody else', async (kind, id) => {
  await allow(kind, id);
  // The list alone changes nothing.
  await expectIn(GERO);
  await close();
  await expectIn(MARA);
  await expectOut(HANNA);
  expect(await accountOf(HANNA)).toBeUndefined();
});

test('blocked comes before allowed, whatever the kinds are', async () => {
  await close();
  await allow('character', MARA);
  await allow('alliance', ALLIANCE);
  await block('corporation', NIGHT);
  await expectOut(MARA);
  await expectIn(DORA);
});

test('one blocked character closes the whole account, and unblocking opens it with all it has', async () => {
  const browser = await expectIn(MARA);
  expect((await link(browser, GERO)).status).toBe(303);
  expect(await block('corporation', FOREIGN)).toBe(1);
  expect(await sql`select from session`).toHaveLength(0);
  expect(await isIn(browser)).toBe(false);
  await expectOut(MARA);
  expect(await sql`select id from character order by id`).toEqual([{ id: MARA }, { id: GERO }]);
  await removeEntry(sql, (await sql`select id from access_entry`)[0]!.id);
  await expectIn(MARA);
});

test('with only listed ones one listed character is enough for the account', async () => {
  const browser = await expectIn(MARA);
  expect((await link(browser, GERO)).status).toBe(303);
  await allow('corporation', FOREIGN);
  await close();
  expect(await isIn(browser)).toBe(true);
  await expectIn(MARA);
  // Without that one it is not.
  await browser.fetch('/crew?/unlink', { method: 'POST', body: new URLSearchParams({ character: String(GERO) }) });
  expect(await accountOf(GERO)).toBeUndefined();
  expect(await isIn(browser)).toBe(false);
});

test('a blocked character cannot be linked, and the account stays as it is', async () => {
  const browser = await expectIn(MARA);
  await block('corporation', FOREIGN);
  const before = await contents(sql);
  eve.requests.length = 0;
  const response = await link(browser, GERO);
  expect(response.status).toBe(403);
  expect(await response.text()).toContain(ACCESS_TEXTS.notWelcome);
  const after = await contents(sql);
  for (const table of ['account', 'character_token', 'session', 'security_event', 'login_attempt']) expect(after[table], table).toEqual(before[table]);
  expect(after.character).toHaveLength(1);
  expect(revoked()).toBe(1);
  expect(await isIn(browser)).toBe(true);
});

test('the operator gets in always, also for the first time and with a blocked corporation and alt', async () => {
  await close();
  await block('corporation', FOREIGN);
  await block('character', OWNER);
  await block('character', ALPHA);
  const browser = await expectIn(OWNER);
  expect((await link(browser, ALPHA)).status).toBe(303);
  await block('alliance', ALLIANCE);
  expect(await isIn(browser)).toBe(true);
  // Even when EVE says nothing for days.
  await age(100);
  await endRefused(sql);
  expect(await isIn(browser)).toBe(true);
  // Whoever buys the character is not the operator.
  eve.sell(OWNER, 'the-buyer');
  await expectOut(OWNER);
});

test('whom EVE does not place does not get in when a list needs it', async () => {
  const [one, other] = [newcomer(), newcomer()];
  const repair = eve.fail(AFFILIATION, 503);
  try {
    await block('character', GERO);
    // Nothing depends on EVE here.
    await expectIn(one);
    await sql`delete from account`;
    await sql`delete from security_event`;
    await block('corporation', FOREIGN);
    eve.requests.length = 0;
    const { response } = await enter(other);
    expect(response.status).toBe(503);
    expect(await response.text()).toContain(NO_ANSWER);
    expect(revoked()).toBe(1);
    await nothingStored();
    // A character on the list needs no corporation.
    await sql`delete from access_entry`;
    await allow('character', other);
    await allow('corporation', NIGHT);
    await close();
    await expectIn(other);
  } finally {
    repair();
  }
});

test('who is in stays in for 24 hours without an answer, but does not log in anew', async () => {
  const id = newcomer();
  await allow('corporation', NIGHT);
  await close();
  const browser = await expectIn(id);
  await age(23.9);
  expect(await endRefused(sql)).toBe(0);
  expect(await isIn(browser)).toBe(true);
  const repair = eve.fail(AFFILIATION, 503);
  try {
    const { response } = await enter(id);
    expect(response.status).toBe(503);
    expect(await isIn(browser)).toBe(true);
    await age(24.1);
    expect(await isIn(browser)).toBe(false);
    expect(await endRefused(sql)).toBe(1);
  } finally {
    repair();
  }
});

test('the same holds for a list of blocked corporations', async () => {
  const browser = await expectIn(newcomer());
  await block('corporation', FOREIGN);
  await age(23.9);
  expect(await isIn(browser)).toBe(true);
  await age(24.1);
  expect(await isIn(browser)).toBe(false);
});

test('a login asks EVE anew, and a change ends the sessions that are open', async () => {
  await block('corporation', FOREIGN);
  const browser = await expectIn(MARA);
  eve.move(MARA, FOREIGN);
  await expectOut(MARA);
  expect(await isIn(browser)).toBe(false);
});

test('the worker looks at everybody while a list names a corporation, and at nobody otherwise', async () => {
  const [mara, gero] = [await expectIn(MARA), await expectIn(GERO)];
  const check = () => checkMembers(sql, [], new AbortController().signal);
  eve.requests.length = 0;
  await block('character', HANNA);
  await check();
  expect(eve.requests).toHaveLength(0);

  // Everybody was asked about before the list counts, or all would be out now.
  expect(await block('corporation', EARLY)).toBe(0);
  expect([await isIn(mara), await isIn(gero)]).toEqual([true, true]);
  eve.move(GERO, EARLY);
  await age(2);
  await check();
  expect([await isIn(mara), await isIn(gero)]).toEqual([true, false]);
  expect(await endRefused(sql)).toBe(1);
  expect(await sql`select character_id from session`).toEqual([{ character_id: MARA }]);
  // Names and leaders of corporations are only for rooms.
  expect(eve.requests.every(({ route }) => route === AFFILIATION)).toBe(true);
});

test('a login that waits for a change of the lists is judged after it', async () => {
  const browser = app.client();
  const callback = await browser.callbackFor(MARA);
  let answer: Promise<Response>;
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('fitsune'), hashtext('access'))`;
    await tx`insert into access_entry (list, kind, eve_id, name) values ('blocked', 'character', ${MARA}, 'x')`;
    answer = browser.fetch(callback);
    await vi.waitFor(async () => expect(await sql`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).toHaveLength(1), 4000);
  });
  expect((await answer!).headers.get('location')).toBe('/auth/abgelehnt');
  expect(await sql`select from account`).toHaveLength(0);
});

test('logins and a block at the same moment never leave a session', async () => {
  for (let i = 0; i < 6; i++) {
    const browser = app.client();
    const callback = await browser.callbackFor(MARA);
    await Promise.all([browser.fetch(callback), sleep(i * 8).then(() => block('character', MARA))]);
    expect(await sql`select from session`).toHaveLength(0);
    expect(await isIn(browser)).toBe(false);
    await sql`delete from access_entry`;
    await sql`delete from account`;
  }
});

/** Every route there is, with something in place of its parameters. A new one is tried by itself. */
const ROUTES = [...new Set(
  readdirSync('src/routes', { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => /(^|\/)\+(page\.svelte|server\.ts)$/.test(file))
    .map((file) => `/${dirname(file).replace(/^\.$/, '')}`),
)];
const OPEN = ['/', '/auth/login', '/auth/callback', '/auth/logout', '/auth/abgelehnt', '/health', '/daten/[version]/[file]', '/datenschutz', '/ueber', '/sprache', '/design'];

test('without a login only the start page, the login and files are open when only listed ones may in', async () => {
  expect(ROUTES.length).toBeGreaterThan(35);
  const visit = async () => {
    const seen = new Map<string, unknown[]>();
    for (const route of [...ROUTES, '/nirgendwo']) {
      const path = route.replaceAll(/\[\w+\]/g, '1');
      const browser = app.client();
      // An old cookie opens nothing.
      browser.cookies.set('__Host-session', 'a'.repeat(43));
      const answers = [];
      for (const [address, method] of [[path, 'GET'], [path, 'POST'], [`${path === '/' ? '' : path}/__data.json`, 'GET']] as const) {
        const response = await browser.fetch(address, { method });
        // Each login has a new state.
        answers.push([response.status, response.headers.get('location')?.replace(/\?.*/, '') ?? null, /^{"type":"redirect",.*"location":"\/"}/.test(await response.text())]);
      }
      seen.set(route, answers);
    }
    return seen;
  };
  const before = await visit();
  expect(before.get('/werkbank')![0]).toEqual([200, null, false]);
  await close();
  const after = await visit();
  for (const [route, answers] of after) {
    if (OPEN.includes(route)) expect(answers, route).toEqual(before.get(route));
    else {
      expect(answers.slice(0, 2), route).toEqual([[303, '/', false], [303, '/', false]]);
      expect(answers[2], route).toEqual([200, null, true]);
    }
  }
  const home = plain(await (await app.client().fetch('/')).text());
  expect(home).toContain(ACCESS_TEXTS.notWelcome);
  expect(home).not.toContain('href="/werkbank"');
  await setOnlyListed(sql, false);
  expect(plain(await (await app.client().fetch('/')).text())).toContain('href="/werkbank"');
});

test('a shared link and the pages open again for whoever is let in', async () => {
  await allow('character', MARA);
  await close();
  const browser = await expectIn(MARA);
  for (const path of ['/werkbank', '/bibliothek', '/flotte']) expect((await browser.fetch(path)).status, path).toBe(200);
});

test('who is turned away can delete exactly the own account', async () => {
  await expectIn(MARA);
  await expectIn(DORA);
  await block('character', MARA);
  const browser = await expectOut(MARA);
  expect(plain(await (await browser.fetch('/auth/abgelehnt')).text())).toContain('Meine Daten löschen');
  const remove = (from: Client, name = 'Mara Testpilot') => from.fetch('/auth/abgelehnt?/delete', { method: 'POST', body: new URLSearchParams({ name }) });
  expect((await remove(browser, 'Dora Testpilot')).status).toBe(400);

  // Nobody without the proof, and none that has been changed.
  const stranger = app.client();
  expect((await remove(stranger)).status).toBe(409);
  const proof = browser.cookies.get('__Host-removal')!;
  stranger.cookies.set('__Host-removal', proof.slice(0, -2) + (proof.endsWith('AA') ? 'BB' : 'AA'));
  expect((await remove(stranger)).status).toBe(409);
  // It opens nothing else.
  stranger.cookies.set('__Host-session', proof);
  expect(await isIn(stranger)).toBe(false);
  expect(await sql`select from account`).toHaveLength(2);

  eve.requests.length = 0;
  const response = await remove(browser);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('Deine Daten sind gelöscht.');
  expect(await accountOf(MARA)).toBeUndefined();
  expect(await accountOf(DORA)).toBeDefined();
  expect(revoked()).toBe(1);
  expect(browser.cookies.has('__Host-removal')).toBe(false);
});

test('the proof for deleting ends when the character is in another account', async () => {
  await expectIn(MARA);
  await block('character', MARA);
  const browser = await expectOut(MARA);
  const [other] = await sql`insert into account default values returning id`;
  await sql`update account set main_character_id = null`;
  await sql`update character set account_id = ${other!.id}`;
  expect(await (await browser.fetch('/auth/abgelehnt')).text()).not.toContain('Meine Daten löschen');
});

test('the proof for deleting ends with the block and with the next login', async () => {
  await expectIn(MARA);
  await block('character', MARA);
  const browser = await expectOut(MARA);
  const proof = browser.cookies.get('__Host-removal')!;
  await sql`delete from access_entry`;
  expect((await browser.fetch('/auth/abgelehnt?/delete', { method: 'POST', body: new URLSearchParams({ name: 'Mara Testpilot' }) })).status).toBe(409);
  browser.cookies.set('__Host-removal', proof);
  expect((await enter(MARA, browser)).response.headers.get('location')).toBe('/');
  expect(browser.cookies.has('__Host-removal')).toBe(false);
  expect(await accountOf(MARA)).toBeDefined();
});

/** Gero with Mara as an alt, whom he then sells. Fitsune does not know yet. */
async function seller(): Promise<Client> {
  const browser = await expectIn(GERO);
  expect((await link(browser, MARA)).status).toBe(303);
  eve.sell(MARA, 'the-buyer');
  return browser;
}
const worker = async () => {
  await age(2);
  await checkMembers(sql, [], new AbortController().signal);
};

test('a sold character does not close the account of the seller', async () => {
  await seller();
  await block('corporation', EARLY);
  eve.move(MARA, EARLY);
  await worker();
  // His login asks EVE whose Mara is now.
  await expectIn(GERO);
  expect(await accountOf(MARA)).toBeUndefined();
  await expectOut(MARA);
  await expectIn(GERO);
});

test('a refused login of the buyer takes the character out of the account of the seller', async () => {
  const browser = await seller();
  await block('character', MARA);
  expect(await isIn(browser)).toBe(false);
  const buyer = await expectOut(MARA);
  // The data are those of the seller.
  expect(await (await buyer.fetch('/auth/abgelehnt')).text()).not.toContain('Meine Daten löschen');
  expect(await sql`select id from character`).toEqual([{ id: GERO }]);
  expect(await sql`select from account`).toHaveLength(1);
  await expectIn(GERO);
});

test.each([['silent', 'main'], ['silent', 'alt'], ['blocked', 'main'], ['blocked', 'alt']] as const)('a main moved to another own EVE account stays in the account when linking it is refused: %s, session of the %s', async (why, from) => {
  const [main, alt] = [newcomer(), newcomer()];
  const first = await expectIn(main);
  await link(first, alt);
  await sql`update character set login_allowed = true where id = ${alt}`;
  const browser = from === 'main' ? first : await expectIn(alt);
  await sql`update character set login_allowed = false where id = ${alt}`;
  const account = await accountOf(main);
  // The corporation is that of a character that has just been moved.
  eve.sell(main, 'another-own-account');
  await sql`insert into access_entry (list, kind, eve_id, name) values ('blocked', 'corporation', ${why === 'silent' ? FOREIGN : eve.characters.find(({ id }) => id === main)!.corporation}, 'x')`;
  await sql`update character set affiliation_checked_at = now(), corporation_id = ${NIGHT}`;
  const repair = why === 'silent' ? eve.fail(AFFILIATION, 503) : () => {};
  try {
    expect((await link(browser, main)).status).toBe(why === 'silent' ? 503 : 303);
  } finally {
    repair();
  }
  const mains = () => sql`select main_character_id as main from account where id = ${account!}`;
  expect(await accountOf(main)).toBe(account);
  expect(await mains()).toEqual([{ main }]);
  expect(await isIn(browser)).toBe(why === 'silent');

  // The next time it works, and nothing is lost.
  await sql`delete from access_entry`;
  expect((await link(browser, main)).headers.get('location')).toBe('/crew');
  expect(await mains()).toEqual([{ main }]);
  await expectIn(main);
  expect(await accountOf(main)).toBe(account);
  expect(await sql`select from account`).toHaveLength(1);
});

test('one refusal about an alt is asked about again within minutes', async () => {
  // Not found in the listed corporation, and not found in the blocked one.
  for (const [mine, which] of [[FOREIGN, 'allowed'], [EARLY, 'blocked']] as const) {
    for (const table of ['account', 'access_entry', 'access_setting']) await sql`delete from ${sql(table)}`;
    const [main, alt] = [newcomer(mine), newcomer(NIGHT)];
    const browser = await expectIn(main);
    await link(browser, alt);
    const [hidden] = eve.characters.splice(eve.characters.findIndex(({ id }) => id === alt), 1);
    await list(which)('corporation', NIGHT);
    if (which === 'allowed') await close();
    eve.characters.push(hidden!);
    expect(await sql`select corporation_id as corporation, affiliation_checked_at is not null as checked from character where id = ${alt}`).toEqual([{ corporation: null, checked: true }]);

    // The next run of the worker. The call that failed is not sent again for a minute.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    await sql`update character set affiliation_failed_at = affiliation_failed_at - interval '5 minutes', affiliation_checked_at = affiliation_checked_at - interval '5 minutes'`;
    await checkMembers(sql, [], new AbortController().signal);
    vi.mocked(Date.now).mockRestore();
    expect(await sql`select corporation_id as corporation from character where id = ${alt}`).toEqual([{ corporation: NIGHT }]);
    if (which === 'allowed') await expectIn(main);
    else await expectOut(main);
  }
});

test('an alt that is still his closes the account at each login', async () => {
  await link(await expectIn(GERO), MARA);
  await block('character', MARA);
  await expectOut(GERO);
  await expectOut(GERO);
  expect(await sql`select id from character order by id`).toEqual([{ id: MARA }, { id: GERO }]);
});

test('a sold character lets nobody in but its buyer, and him only by itself', async () => {
  await seller();
  await allow('character', MARA);
  await close();
  await expectOut(GERO);
  expect(await accountOf(MARA)).toBeUndefined();
  // The entry is for the character.
  await expectIn(MARA);

  // What the seller has on the list is nothing for the buyer.
  await sql`delete from account`;
  await setOnlyListed(sql, false);
  eve.characters.find(({ id }) => id === MARA)!.owner = 'owner-mara';
  await seller();
  await sql`delete from access_entry`;
  await allow('character', GERO);
  await close();
  await expectOut(MARA);
  await expectIn(GERO);
});

test('an alt whose owner EVE does not name lets nobody in anew', async () => {
  const browser = await expectIn(GERO);
  await link(browser, MARA);
  await allow('character', MARA);
  await close();
  await sql`delete from session`;
  // Until EVE says it.
  await sql`update character_token set ciphertext = '\\x00' where character_id = ${MARA}`;
  expect((await enter(GERO)).response.status).toBe(503);
  // With no token it cannot be asked.
  await sql`delete from character_token where character_id = ${MARA}`;
  await expectOut(GERO);
});

test('an open session does not rest for long on an alt without a token', async () => {
  const browser = await expectIn(GERO);
  await link(browser, MARA);
  await allow('character', MARA);
  await close();
  await sql`update character set owner_confirmed_at = now() - interval '25 hours'`;
  expect(await isIn(browser)).toBe(true);
  await sql`delete from character_token where character_id = ${MARA}`;
  expect(await isIn(browser)).toBe(false);
});

test('a login does not wait long while EVE hangs', async () => {
  const [id, second] = [newcomer(), newcomer()];
  for (const one of [id, second]) {
    await expectIn(one);
    for (let i = 0; i < 4; i++) await sql`insert into character (id, account_id, name, owner_hash) values (${newcomer()}, ${(await accountOf(one))!}, 'alt', 'o')`;
  }
  await sql`insert into access_entry (list, kind, eve_id, name) values ('blocked', 'corporation', ${FOREIGN}, 'x')`;
  const timed = async (one: number) => {
    const started = performance.now();
    expect((await enter(one)).response.status).toBe(503);
    return performance.now() - started;
  };
  const asked = () => eve.requests.filter(({ route }) => route === AFFILIATION).length;
  let repair = eve.fail(AFFILIATION, 0);
  try {
    eve.requests.length = 0;
    expect(await timed(id)).toBeLessThan(9000);
    // The others would change nothing.
    expect(asked()).toBe(1);
    repair();

    // It hangs only when it comes to the others.
    eve.requests.length = 0;
    // So that the call about them is still under way.
    eve.delayMs = 300;
    const answer = timed(second);
    await vi.waitFor(() => expect(asked()).toBe(2), { timeout: 8000, interval: 10 });
    repair = eve.fail(AFFILIATION, 0);
    expect(await answer).toBeLessThan(15_000);
  } finally {
    eve.delayMs = 0;
    repair();
  }
}, 60_000);

test('an alt that EVE does not know closes nothing', async () => {
  const [id, other] = [newcomer(), newcomer()];
  const browser = await expectIn(id);
  await expectIn(other);
  await sql`insert into character (id, account_id, name, owner_hash) values (95000001, ${(await accountOf(id))!}, 'Dead', 'o')`;
  expect(await block('corporation', FOREIGN)).toBe(0);
  expect(await isIn(browser)).toBe(true);
  await expectIn(id);
});

test('a new grant that shows a blocked corporation says that the account is out', async () => {
  const id = newcomer();
  await block('corporation', FOREIGN);
  const browser = await expectIn(id);
  eve.move(id, FOREIGN);
  const start = await browser.fetch('/crew?/renew', { method: 'POST', body: new URLSearchParams({ character: String(id) }) });
  const response = await browser.fetch(await answerEve(start.headers.get('location')!, id));
  expect([response.status, response.headers.get('location')]).toEqual([303, '/auth/abgelehnt']);
  expect(await (await browser.fetch('/auth/abgelehnt')).text()).toContain('Meine Daten löschen');
});

const PAGE = '/konto/zugang';
const post = (browser: Client, action: string, fields: Record<string, string> = {}) => browser.fetch(`${PAGE}?/${action}`, { method: 'POST', body: new URLSearchParams(fields) });
const says = async (response: Response) => ({ status: response.status, text: plain(await response.text()) });

test('only the operator has the page', async () => {
  for (const browser of [app.client(), await expectIn(MARA)]) {
    expect(await says(await browser.fetch(PAGE))).toMatchObject({ status: 404, text: expect.stringContaining('Seite nicht gefunden') });
    for (const action of ['open', 'close', 'search', 'add', 'remove']) expect((await post(browser, action, { sure: '1' })).status, action).toBe(404);
    if (browser.cookies.has('__Host-session')) expect(await (await browser.fetch('/konto')).text()).not.toContain(PAGE);
  }
  expect(await sql`select from access_setting`).toHaveLength(0);
  const owner = await expectIn(OWNER);
  expect(await (await owner.fetch('/konto')).text()).toContain(PAGE);
  // Until the character is sold.
  await sql`update character set owner_hash = 'the-buyer' where id = ${OWNER}`;
  expect((await owner.fetch(PAGE)).status).toBe(404);
});

test('the operator needs a fresh login to change who may enter', async () => {
  const owner = await expectIn(OWNER);
  await sql`update session set created_at = now() - interval '16 minutes'`;
  expect(await (await owner.fetch(PAGE)).text()).toContain('name="back" value="zugang"');
  for (const action of ['open', 'close', 'search', 'add', 'remove']) expect((await post(owner, action, { sure: '1' })).status, action).toBe(403);
  expect(await sql`select from access_setting`).toHaveLength(0);
});

test('the operator keeps the lists on the page', async () => {
  const owner = await expectIn(OWNER);
  const mara = await expectIn(MARA);
  expect(plain(await (await owner.fetch(PAGE)).text())).toContain('Zurzeit: Alle');
  expect(await says(await post(owner, 'search', { name: ' attrappe  nachtschicht ' }))).toMatchObject({ status: 200, text: expect.stringContaining('Gefunden: Corporation Attrappe Nachtschicht.') });
  expect((await says(await post(owner, 'search', { name: 'Gibt es nicht' }))).text).toContain('EVE kennt nichts');

  // The name comes from EVE, not from the form.
  const night = { target: `corporation ${NIGHT} ATTRAPPE NACHTSCHICHT`, note: 'Alte Feinde' };
  expect((await says(await post(owner, 'add', { ...night, list: 'blocked' }))).text).toContain('Attrappe Nachtschicht ist gesperrt. 1 Konto ist damit abgemeldet.');
  expect(await isIn(mara)).toBe(false);
  expect(await sql`select list, kind, eve_id, name, note from access_entry`).toEqual([{ list: 'blocked', kind: 'corporation', eve_id: NIGHT, name: 'Attrappe Nachtschicht', note: 'Alte Feinde' }]);
  expect((await post(owner, 'add', { ...night, list: 'blocked' })).status).toBe(409);
  for (const wrong of [{ list: 'x' }, { target: `x ${NIGHT} A` }, { target: 'corporation 0 A' }, { target: 'corporation 1' }, { note: 'x'.repeat(201) }]) expect((await post(owner, 'add', { ...night, list: 'allowed', ...wrong })).status).toBe(400);
  expect((await post(owner, 'add', { ...night, list: 'allowed', target: 'corporation 7 ATTRAPPE NACHTSCHICHT' })).status).toBe(404);

  const html = plain(await (await owner.fetch(PAGE)).text());
  expect(html).toContain('Alte Feinde');
  const id = /name="entry" value="([\w-]+)"/.exec(html)![1]!;
  expect((await says(await post(owner, 'remove', { entry: id }))).text).toContain('Der Eintrag ist entfernt.');
  expect((await post(owner, 'remove', { entry: id })).status).toBe(404);
  expect((await post(owner, 'remove', { entry: 'x' })).status).toBe(404);
});

test('the operator puts several names on a list at once', async () => {
  const owner = await expectIn(OWNER);
  const found = await says(await post(owner, 'search', { name: 'Mara Testpilot\r\n\r\n mara  testpilot\nAttrappe Nachtschicht\nGibt es nicht' }));
  expect(found.text).toContain('Gefunden: Charakter Mara Testpilot, Corporation Attrappe Nachtschicht.');
  expect(found.text).toContain('EVE kennt nichts, das genau „Gibt es nicht“ heißt.');
  const targets = [...found.text.matchAll(/name="target" value="([^"]+)"/g)].map(([, value]) => value!);
  expect(targets).toEqual([`character ${MARA} Mara Testpilot`, `corporation ${NIGHT} Attrappe Nachtschicht`]);
  const add = (list: string, all = targets) => owner.fetch(`${PAGE}?/add`, { method: 'POST', body: new URLSearchParams([['list', list], ['note', 'x'], ...all.map((target) => ['target', target])]) });
  await block('character', MARA);
  // What is there already stays, and the rest is added.
  expect((await says(await add('blocked'))).text).toContain('1 Eintrag ist gesperrt.');
  expect((await add('blocked')).status).toBe(409);
  expect((await says(await add('allowed'))).text).toContain('2 Einträge stehen auf der Liste, wer hinein darf.');
  expect((await add('allowed', [])).status).toBe(400);
  expect((await post(owner, 'search', { name: Array.from({ length: 51 }, (_, i) => `Pilot ${i}`).join('\n') })).status).toBe(400);
  await sql`delete from access_entry`;
  await sql`insert into access_entry (list, kind, eve_id, name) select 'blocked', 'character', i, 'x' from generate_series(1, ${MAX_ENTRIES - 1}) i`;
  expect((await says(await add('blocked'))).text).toContain('höchstens 500');
  expect(await sql`select from access_entry`).toHaveLength(MAX_ENTRIES - 1);
  // A long list comes in parts.
  const rows = async (query: string) => (await (await owner.fetch(`${PAGE}${query}`)).text()).split('name="entry"').length - 1;
  expect([await rows(''), await rows('?blocked=2'), await rows('?blocked=10'), await rows('?blocked=x')]).toEqual([50, 100, MAX_ENTRIES - 1, 50]);
});

test('before it closes the page says how many accounts would be out, and asks once more', async () => {
  const owner = await expectIn(OWNER);
  const mara = await expectIn(MARA);
  await expectIn(GERO);
  await allow('corporation', NIGHT);
  await sql`update account set last_visit_at = now() - interval '8 days' where main_character_id = ${GERO}`;
  const asked = await says(await post(owner, 'close'));
  expect(asked.text).toContain('1 von 3 Konten');
  expect(asked.text).toContain('Registriert: 3 Konten mit 3 Charakteren. In den letzten 7 Tagen hier: 2 Konten.');
  expect(await sql`select from access_setting`).toHaveLength(0);
  const sure = /name="sure" value="(\d+)"/.exec(asked.text)![1]!;
  // A double click does not count.
  await post(owner, 'close', { sure });
  expect(await sql`select from access_setting`).toHaveLength(0);
  await sleep(1100);
  expect((await says(await post(owner, 'close', { sure }))).text).toContain('1 Konto ist damit abgemeldet.');
  expect(await isIn(mara)).toBe(true);
  expect(await sql`select character_id from session order by 1`).toEqual([{ character_id: MARA }, { character_id: OWNER }]);
  expect(await outside(sql)).toEqual({ accounts: 3, characters: 3, week: 2, out: 1 });
  expect((await says(await post(owner, 'open'))).text).toContain('Zurzeit: Alle');
});

test('the operator exports the lists, somebody on them does not', async () => {
  const [owner, mara] = [await expectIn(OWNER), await expectIn(MARA)];
  await addEntries(sql, [{ list: 'allowed', kind: 'character', eveId: MARA, name: 'Mara Testpilot', note: 'Eine Notiz' }]);
  expect(await (await owner.fetch('/konto/export')).json()).toMatchObject({ access: { onlyListed: false, entries: [{ id: expect.any(String), list: 'allowed', kind: 'character', eveId: MARA, name: 'Mara Testpilot', note: 'Eine Notiz', createdAt: expect.any(String) }] } });
  const text = await (await mara.fetch('/konto/export')).text();
  expect(JSON.parse(text).access).toBeNull();
  expect(text).not.toContain('Eine Notiz');
});

test('a list has 500 entries at most, and the log names nobody', async () => {
  const lines: string[] = [];
  vi.spyOn(console, 'info').mockImplementation((line: string) => void lines.push(line));
  await sql`insert into access_entry (list, kind, eve_id, name) select 'blocked', 'character', i, 'x' from generate_series(1, ${MAX_ENTRIES - 1}) i`;
  expect(await block('character', MARA, 'Mara Testpilot')).toBe(0);
  expect(await block('character', ALPHA)).toBe('FULL');
  expect(await allow('character', ALPHA)).toBe(0);
  expect(lines.map((line) => JSON.parse(line))).toMatchObject([{ event: 'access changed', what: 'added', list: 'blocked', count: 1, ended: 0 }, { list: 'allowed' }]);
  expect(lines.join()).not.toMatch(/Mara|90000001|Listenname/);
});

test('the command shows, allows, blocks, closes, removes and opens', async () => {
  const run = (...args: string[]) => promisify(execFile)(process.execPath, ['tools/access.ts', ...args], { env: { ...process.env, ...env } });
  const refuses = (...args: string[]) => expect(run(...args)).rejects;
  await expectIn(GERO);
  expect((await run()).stdout).toContain('alle außer den Gesperrten');
  expect((await run('sperren', 'attrappe', 'nachtschicht', '--notiz=Alt')).stdout).toContain('Corporation Attrappe Nachtschicht ist gesperrt.');
  expect((await run('erlauben', 'Mara Testpilot')).stdout).toContain('Charakter Mara Testpilot steht auf der Liste');
  await refuses('erlauben', 'Mara Testpilot').toMatchObject({ code: 1, stderr: expect.stringContaining('steht schon') });
  await refuses('erlauben', 'Mara Testpilot', '--art=allianz').toMatchObject({ code: 1 });
  await refuses('schliessen').toMatchObject({ code: 1, stderr: expect.stringContaining('1 von 1 Konten') });
  const { stdout: closed } = await run('schliessen', '--ja');
  expect(closed).toContain('Damit abgemeldete Konten: 1.');
  // No line of the log, and a warning only without an operator.
  expect(closed).not.toMatch(/access changed|OWNER_CHARACTER_ID/);
  expect((await promisify(execFile)(process.execPath, ['tools/access.ts'], { env: { ...process.env, ...env, OWNER_CHARACTER_ID: '' } })).stdout).toContain('OWNER_CHARACTER_ID');
  const { stdout } = await run('zeigen');
  expect(stdout).toContain('nur, wer auf der Liste steht');
  expect(stdout).toMatch(/gesperrt +Corporation Attrappe Nachtschicht \(Alt\)/);
  // The way out needs no EVE.
  const repair = eve.fail('POST /universe/ids', 503);
  try {
    await refuses('sperren', 'Gero Testpilot').toMatchObject({ code: 1, stderr: expect.stringContaining('EVE antwortet gerade nicht') });
    expect((await run('entfernen', 'attrappe nachtschicht')).stdout).toContain('ist entfernt');
    expect((await run('oeffnen')).stdout).toContain('jeder hinein');
  } finally {
    repair();
  }
  await refuses('entfernen', 'niemand').toMatchObject({ code: 1 });
  await refuses('unsinn').toMatchObject({ code: 1, stderr: expect.stringContaining('npm run access') });
  await expectIn(GERO);
});
