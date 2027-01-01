import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { listCharacters, switchGroup } from '../../src/lib/server/auth/characters.ts';
import { getSso } from '../../src/lib/server/auth/sso.ts';
import type { ShipFacts } from '../../src/lib/hangar/values.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { esi } from '../../src/lib/server/esi.ts';
import { forgetGameFits, importGameFit, justWritten, listGameFits, prepareGameFit, previewGameFit, writeGameFit } from '../../src/lib/server/fits/game.ts';
import { readFit, readPasted } from '../../src/lib/server/fits/reader.ts';
import { shownGameFits, type ShownGameFits } from '../../src/lib/server/fits/requests.ts';
import { createFit, getFit, saveVersion, updateDetails } from '../../src/lib/server/fits/store.ts';
import { GROUPS } from '../../src/lib/server/scopes.ts';
import { storeToken } from '../../src/lib/server/tokens.ts';
import { startFakeEve, type FakeCharacter, type FakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER } from '../helpers.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const LIST = 'GET /characters/{id}/fittings';
const WRITE = 'POST /characters/{id}/fittings';
const BOTH = [...GROUPS.fitsRead.scopes, ...GROUPS.fitsWrite.scopes];
type Fitting = FakeCharacter['fittings'][number];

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
beforeEach(async () => {
  await sql`delete from account`;
  eve.requests.length = 0;
  for (const character of eve.characters) character.fittings = [];
});
afterEach(() => void vi.restoreAllMocks());

const EXTRA = 90000999;
const inGame = (characterId = MARA) => eve.characters.find((c) => c.id === characterId)!.fittings;
const calls = (route: string) => eve.requests.filter((request) => request.route === route);
const gun = (slot: number) => ({ type_id: 2873, flag: `HiSlot${slot}`, quantity: 1 });
const fitting = (changes: Partial<Fitting> = {}): Fitting => ({
  fitting_id: 7,
  name: 'From the game',
  description: 'A note',
  ship_type_id: 587,
  items: [gun(0), gun(1)],
  ...changes,
});
/** The game's list is kept for 5 minutes. */
const later = () => {
  const now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now + 301_000);
};

/** Logs the character in and stores a token of it. */
async function given(characterId = MARA, scopes: string[] = BOTH) {
  const browser = await app.loginAs(characterId);
  if (scopes.length === 0) await sql`delete from character_token`;
  else {
    const callback = await answerEve((await getSso().authorizeUrl('state', scopes)).href, characterId);
    const { refreshToken } = await getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
    expect(await storeToken(sql, characterId, { refreshToken: refreshToken! }, scopes)).toBe(true);
  }
  const [row] = await sql`select account_id from character where id = ${characterId}`;
  return { browser, accountId: row!.account_id as string };
}
const create = async (accountId: string, text = RIFTER) =>
  (await createFit(sql, accountId, await readFit(text), { origin: 'text' })).fitId;
const post = (browser: Client, path: string, fields: Record<string, string>) =>
  browser.fetch(path, { method: 'POST', body: new URLSearchParams(fields) });
/** Asks for the confirmation and gives everything its form would send. */
async function confirmation(browser: Client, fitId: string) {
  const html = await (await post(browser, `/fits/${fitId}?/preview`, { character: String(MARA) })).text();
  const form = /action="\?\/write">(.*?)<\/form>/s.exec(html)![1]!;
  const inputs = [...form.matchAll(/name="(\w+)" value="([^"]*)"/g)].map(([, name, value]) => [name!, value!]);
  return { html, fields: Object.fromEntries(inputs) as Record<string, string> };
}
const USED = 'Diese Bestätigung gilt nicht mehr';

test('importing the same game fit twice gives one fit', async () => {
  const { accountId } = await given();
  inGame().push(fitting({ name: 'From\nthe \u202egame' }));
  const first = (await importGameFit(sql, accountId, MARA, 7))!;
  expect(first.created).toBe(true);
  expect(await getFit(sql, accountId, first.fitId)).toMatchObject({ name: 'From the game', note: 'A note', origin: 'game', shipTypeId: 587 });
  expect(await importGameFit(sql, accountId, MARA, 7)).toMatchObject({ fitId: first.fitId, created: false });
  const atOnce = await Promise.all([1, 2, 3].map(() => importGameFit(sql, accountId, MARA, 7)));
  expect(atOnce.every((result) => result!.fitId === first.fitId)).toBe(true);
  // Changed here, it still is the same fit in the game.
  await updateDetails(sql, accountId, first.fitId, { name: 'Mine', note: '', tags: [] });
  expect((await importGameFit(sql, accountId, MARA, 7))!.created).toBe(false);
  expect(await sql`select from fit`).toHaveLength(1);
  expect(await importGameFit(sql, accountId, MARA, 8)).toBeNull();

  // A copy from the time when modules for moments started active is known as the same fit.
  const siege = fitting({ name: 'Siege', ship_type_id: 19722, items: [{ type_id: 20280, flag: 'HiSlot0', quantity: 1 }, { type_id: 2048, flag: 'LoSlot0', quantity: 1 }] });
  const read = await readPasted(JSON.stringify(siege));
  expect(read.esf).toContain(' !on');
  const before = createHash('sha256').update(`${read.name}\n${read.esf.replace(' !on', '')}`).digest('hex');
  await createFit(sql, accountId, read, { origin: 'game', originHash: before, note: '' });
  inGame()[0] = siege;
  later();
  expect((await importGameFit(sql, accountId, MARA, 7))!.created).toBe(false);

  // Another account gets its own copy.
  const alpha = await given(ALPHA);
  inGame(ALPHA).push(fitting());
  expect((await importGameFit(sql, alpha.accountId, ALPHA, 7))!.created).toBe(true);
});

test('a game fit changed in game becomes a second fit', async () => {
  const { accountId } = await given();
  inGame().push(fitting());
  const first = (await importGameFit(sql, accountId, MARA, 7))!;
  inGame()[0] = fitting({ items: [gun(0)] });
  later();
  const second = (await importGameFit(sql, accountId, MARA, 7))!;
  expect(second.created).toBe(true);
  expect(second.fitId).not.toBe(first.fitId);
});

test('the list is kept until Expires, but never shown without permission', async () => {
  const { accountId } = await given();
  inGame().push(fitting());
  expect(await listGameFits(sql, accountId, MARA)).toHaveLength(1);
  inGame().push(fitting({ fitting_id: 8 }));
  expect(await listGameFits(sql, accountId, MARA)).toHaveLength(1);
  expect(calls(LIST)).toHaveLength(1);
  later();
  expect(await listGameFits(sql, accountId, MARA)).toHaveLength(2);
  vi.restoreAllMocks();
  await expect(listGameFits(sql, '00000000-0000-4000-8000-000000000000', MARA)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  await switchGroup(sql, accountId, MARA, 'fitsRead', false);
  await expect(listGameFits(sql, accountId, MARA)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  // Switching off has forgotten the list.
  await switchGroup(sql, accountId, MARA, 'fitsRead', true);
  await listGameFits(sql, accountId, MARA);
  expect(calls(LIST)).toHaveLength(3);
});

test('who asks while EVE is answering waits for the same answer, and one from before a change is not kept', async () => {
  const { accountId } = await given();
  inGame().push(fitting());
  eve.delayMs = 300;
  try {
    const lists = await Promise.all(Array.from({ length: 12 }, () => listGameFits(sql, accountId, MARA)));
    expect(lists.map((list) => list.length)).toEqual(Array(12).fill(1));
    expect(calls(LIST)).toHaveLength(1);
    later();
    const old = listGameFits(sql, accountId, MARA);
    await vi.waitFor(() => expect(calls(LIST)).toHaveLength(2));
    forgetGameFits(accountId, MARA);
    inGame().push(fitting({ fitting_id: 8 }));
    expect(await listGameFits(sql, accountId, MARA)).toHaveLength(2);
    await old;
    expect(await listGameFits(sql, accountId, MARA)).toHaveLength(2);
    expect(calls(LIST)).toHaveLength(3);
  } finally {
    eve.delayMs = 0;
  }
  // An error is for those who wait, and the next one asks again.
  forgetGameFits(accountId, MARA);
  const repair = eve.fail(LIST, 500);
  const refused = await Promise.allSettled([1, 2].map(() => listGameFits(sql, accountId, MARA)));
  expect(refused.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
  repair();
  // A question that failed rests for a minute.
  later();
  expect(await listGameFits(sql, accountId, MARA)).toHaveLength(2);
});

test('a list that arrives after switching off is neither given nor kept', async () => {
  const { accountId } = await given();
  inGame().push(fitting());
  const real = globalThis.fetch;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = await real(input, init);
    if (String(input).endsWith('/fittings')) await switchGroup(sql, accountId, MARA, 'fitsRead', false);
    return response;
  });
  await expect(listGameFits(sql, accountId, MARA)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  spy.mockRestore();
  await switchGroup(sql, accountId, MARA, 'fitsRead', true);
  expect(await listGameFits(sql, accountId, MARA)).toHaveLength(1);
  expect(calls(LIST)).toHaveLength(2);
});

test('the page lists and copies game fits as text', async () => {
  const { browser } = await given();
  inGame().push(fitting({ name: '<script>alert(1)</script>', description: '<script>' }));
  const html = await (await browser.fetch(`/fits?character=${MARA}`)).text();
  // Escaped as in the markup. The data for the browser, which is in the page too, escapes it another way.
  expect(html).toContain('&lt;script>alert(1)&lt;/script>');
  expect(html).not.toMatch(/<script>/i);
  const fields = { character: String(MARA), fitting: '7' };
  const copied = await post(browser, '/fits?/importGame', fields);
  expect(copied.status).toBe(303);
  const copy = await (await browser.fetch(copied.headers.get('location')!)).text();
  expect(copy).toContain('>&lt;script>alert(1)&lt;/script></h1>');
  expect(copy).not.toMatch(/<script>/i);
  const again = await post(browser, `/fits?character=${MARA}&/importGame`, fields);
  expect(await again.text()).toContain('Diesen Fit hast du schon geholt.');
  const gone = await post(browser, '/fits?/importGame', { ...fields, fitting: '9' });
  expect(gone.status).toBe(404);
  expect(await gone.text()).toContain('Diesen Fit gibt es im Spiel nicht mehr.');
  expect((await post(browser, '/fits?/importGame', { ...fields, fitting: 'x' })).status).toBe(404);
});

const listed = async (browser: Client, id = MARA) => ((await (await browser.fetch(`/pilot/${id}/fits`)).json()) as ShownGameFits).fits;

test('a fit that was copied is known in the list, whatever is in it, and one that has changed is new', async () => {
  const { browser, accountId } = await given();
  const items = [gun(0), gun(1), { type_id: 185, flag: 'HiSlot0', quantity: 120 }, { type_id: 185, flag: 'Cargo', quantity: 500 }, { type_id: 2488, flag: 'DroneBay', quantity: 5 }, { type_id: 9899, flag: 'Cargo', quantity: 1 }];
  const odd = 'Zitat "eins" :EMP {x} +5 \u{1f680}';
  inGame().push(fitting({ items }), fitting({ fitting_id: 8, name: odd, ship_type_id: 626, items: items.slice(0, 1) }), fitting({ fitting_id: 9, name: '', items: [] }), fitting({ fitting_id: 10, name: 'Neu' }));
  expect((await listed(browser)).map(({ own }) => own)).toEqual([null, null, null, null]);
  const ids = [];
  for (const id of [7, 8, 9]) ids.push((await importGameFit(sql, accountId, MARA, id))!.fitId);
  expect((await listed(browser)).map(({ own }) => own)).toEqual([...ids, null]);
  expect((await listed(browser))[1]).toMatchObject({ name: odd, ship: 'Vexor', group: 'Cruiser', category: 'damage' });
  // Changed here it is still the one from the game. Changed there it is another one, and one that is deleted here can be copied again.
  await updateDetails(sql, accountId, ids[0]!, { name: 'Mine', note: '', tags: [] });
  await saveVersion(sql, accountId, ids[0]!, await readFit('[Rifter, x]\nDamage Control I'));
  await sql`delete from fit where id = ${ids[2]!}`;
  inGame()[1] = fitting({ fitting_id: 8, name: odd, ship_type_id: 626, items: items.slice(0, 2) });
  // Only this process has the later time, so the page asks again after it is told to.
  await switchGroup(sql, accountId, MARA, 'fitsRead', false);
  await switchGroup(sql, accountId, MARA, 'fitsRead', true);
  const now = await shownGameFits(accountId, (await listCharacters(sql, accountId))[0]!);
  expect(now.fits.map(({ own }) => own)).toEqual([ids[0], null, null, null]);

  const alpha = await given(ALPHA);
  inGame(ALPHA).push(fitting({ items }));
  expect((await listed(alpha.browser, ALPHA)).map(({ own }) => own)).toEqual([null]);
});

test('a fit that was fetched is never new again, whatever the game data does not know of it', async () => {
  const { browser, accountId } = await given();
  inGame().push(
    fitting({ items: [gun(0), { type_id: 999_999_999, flag: 'Cargo', quantity: 3 }] }),
    // In no slot, and nothing of something.
    fitting({ fitting_id: 8, items: [gun(1), { type_id: 2046, flag: 'Invalid', quantity: 1 }] }),
    fitting({ fitting_id: 9, name: 'Null', items: [gun(0), { type_id: 185, flag: 'Cargo', quantity: 0 }] }),
    fitting({ fitting_id: 10, name: 'Oft' }),
  );
  const ids = [];
  for (const id of [7, 8, 9, 10]) ids.push((await importGameFit(sql, accountId, MARA, id))!.fitId);
  // Of many versions the first one goes.
  await sql`update fit_version set number = 51 where fit_id = ${ids[3]!}`;
  expect((await listed(browser)).map(({ own }) => own)).toEqual(ids);
  // Fetched before Fitsune kept this: the next click on "Holen" says so, and it stays known.
  await sql`update fit set origin_listed = null`;
  expect((await listed(browser))[0]!.own).toBeNull();
  expect(await importGameFit(sql, accountId, MARA, 7)).toMatchObject({ created: false });
  expect((await listed(browser))[0]!.own).toBe(ids[0]);
  inGame()[0] = fitting({ items: [gun(0), gun(1), { type_id: 999_999_999, flag: 'Cargo', quantity: 3 }] });
  forgetGameFits(accountId, MARA);
  await switchGroup(sql, accountId, MARA, 'fitsRead', false);
  await switchGroup(sql, accountId, MARA, 'fitsRead', true);
  expect((await shownGameFits(accountId, (await listCharacters(sql, accountId))[0]!)).fits[0]!.own).toBeNull();
});

test('the box and the workbench take a fit from the list that is there, for its character only', async () => {
  const { browser, accountId } = await given();
  inGame().push(fitting({ name: '<b>Spiel</b>', items: [gun(0), { type_id: 999_999_999, flag: 'Cargo', quantity: 3 }] }));
  await listed(browser);
  const facts = (await (await browser.fetch(`/pilot/${MARA}/fits/7`)).json()) as ShipFacts;
  expect(facts).toMatchObject({ hull: 'Rifter', name: '<b>Spiel</b>', problem: null, parts: [{ title: 'High-Slots', parts: ['125mm Gatling AutoCannon II'] }] });
  expect(facts.values!.notes).toContain('Nicht im Fit: 3x');
  expect(facts.values!.notes).toContain('Ohne Munition gerechnet: 125mm Gatling AutoCannon II.');
  const bench = await (await browser.fetch(`/werkbank?spiel=7&charakter=${MARA}`)).text();
  expect(bench).toMatch(new RegExp(`pilot:"${MARA}"`));
  expect(bench).toContain('125mm Gatling AutoCannon II');
  expect(calls(LIST)).toHaveLength(1);
  // Nothing is saved by looking at it.
  expect(await sql`select from fit`).toHaveLength(0);

  const { fitId } = await createFit(sql, accountId, await readFit(RIFTER), { origin: 'text' });
  const own = (await (await browser.fetch(`/fits/${fitId}/werte`)).json()) as ShipFacts;
  expect(own).toMatchObject({ hull: 'Rifter', name: 'Example', problem: null, values: { pilot: null } });

  const other = (await given(ALPHA)).browser;
  for (const [browserOf, path] of [
    [other, `/fits/${fitId}/werte`], [browser, '/fits/x/werte'], [browser, `/fits/${randomUUID()}/werte`],
    [other, `/pilot/${MARA}/fits/7`], [browser, `/pilot/${MARA}/fits/8`], [browser, `/pilot/${MARA}/fits/x`], [browser, `/pilot/${ALPHA}/fits/7`],
    [other, `/werkbank?spiel=7&charakter=${MARA}`], [browser, `/werkbank?spiel=8&charakter=${MARA}`], [browser, '/werkbank?spiel=7'], [browser, `/werkbank?spiel=x&charakter=${MARA}`],
  ] as const) expect((await browserOf.fetch(path)).status, path).toBe(404);

  await switchGroup(sql, accountId, MARA, 'fitsRead', false);
  for (const path of [`/pilot/${MARA}/fits/7`, `/werkbank?spiel=7&charakter=${MARA}`]) expect((await browser.fetch(path)).status, path).toBe(409);
});

test('ammunition in the hold counts in the box of a fit from the game and of an own one', async () => {
  const { browser, accountId } = await given();
  inGame().push(fitting({ items: [gun(0), gun(1), { type_id: 185, flag: 'Cargo', quantity: 500 }] }));
  const { fitId } = (await importGameFit(sql, accountId, MARA, 7))!;
  const before = (await getFit(sql, accountId, fitId))!.esf;
  for (const path of [`/pilot/${MARA}/fits/7`, `/fits/${fitId}/werte`]) {
    const facts = (await (await browser.fetch(path)).json()) as ShipFacts;
    expect(facts.values!.lines[0], path).toMatchObject({ label: 'DPS' });
    expect(facts.values!.notes, path).toBe('Mit Munition aus dem Frachtraum: EMP S.');
    expect(facts.parts, path).toEqual([{ title: 'High-Slots', parts: ['2 × 125mm Gatling AutoCannon II'] }]);
  }
  expect((await getFit(sql, accountId, fitId))!.esf).toBe(before);
});

test('without scripts both lists are filtered by the address, each for itself', async () => {
  const { browser, accountId } = await given();
  inGame().push(fitting(), fitting({ fitting_id: 8, name: 'Zweiter', ship_type_id: 626 }));
  await importGameFit(sql, accountId, MARA, 7);
  const shown = async (query: string) => {
    const html = await (await browser.fetch(`/fits?character=${MARA}&${query}`)).text();
    return html.split('id="spiel"').map((part) => [...part.matchAll(/class="name[^"]*">([^<]*)</g)].map(([, name]) => name).join());
  };
  expect(await shown('')).toEqual(['From the game', 'From the game,Zweiter']);
  expect(await shown('spiel-neu=on')).toEqual(['From the game', 'Zweiter']);
  expect(await shown('spiel-typ=Frigate&spiel-gruppe=klasse')).toEqual(['From the game', 'From the game']);
  expect(await shown('typ=Cruiser')).toEqual(['From the game', 'From the game,Zweiter']);
  expect(await shown('kategorie=logistics&spiel-q=vexor')).toEqual(['', 'Zweiter']);
});

/** As the game writes it. */
const exported = (...fits: { name: string; ship?: string; parts?: [slot: string, type: string, quantity?: number][] }[]) => `<?xml version="1.0" ?>
  <fittings>${fits.map(({ name, ship = 'Rifter', parts = [['hi slot 0', '125mm Gatling AutoCannon II'], ['hi slot 1', '125mm Gatling AutoCannon II']] }) => `
    <fitting name="${name}"><description value="A note"/><shipType value="${ship}"/>${parts.map(([slot, type, quantity]) => `<hardware ${quantity ? `qty="${quantity}" ` : ''}slot="${slot}" type="${type}"/>`).join('')}</fitting>`).join('')}
  </fittings>`;
const upload = (browser: Client, text: string, tag = '') => {
  const body = new FormData();
  body.set('file', new File([text], 'x.xml', { type: 'text/xml' }));
  body.set('tag', tag);
  return browser.fetch('/fits?/importFile', { method: 'POST', body });
};

test('the file of the game gives all its fits once, with the tag, and the same as the list of the game does', async () => {
  const { browser, accountId } = await given();
  inGame().push(fitting());
  await importGameFit(sql, accountId, MARA, 7);
  const text = exported({ name: 'From the game' }, { name: 'Drohnen', ship: 'Vexor', parts: [['drone bay', 'Hobgoblin II', 5], ['cargo', 'Damage Control II', 2], ['low slot 0', 'Gibt es nicht']] }, { name: 'Falsch', ship: 'Kein Schiff' });
  const first = await (await upload(browser, text, 'Allianz')).text();
  expect(first).toContain('1 Fit ist geholt. 1 hattest du schon.');
  expect(first).toContain('Falsch: Dieses Schiff kennt Fitsune nicht.');
  expect(first).toMatch(/Drohnen: [^<]*Gibt es nicht/);
  const stored = await sql`select name, tags, note, esf from fit join fit_version on fit_id = fit.id order by name`;
  expect(stored.map(({ name, tags, note }) => [name, tags, note])).toEqual([['Drohnen', ['Allianz'], 'A note'], ['From the game', ['Allianz'], 'A note']]);
  expect(stored[0]!.esf).toMatch(/5x Hobgoblin II/);
  expect(stored[0]!.esf).toMatch(/2x Damage Control II/);
  // Once more, now with another tag.
  expect(await (await upload(browser, text, 'Zwei')).text()).toContain('0 Fits sind geholt. 2 hattest du schon.');
  expect((await sql`select tags from fit`).map(({ tags }) => tags)).toEqual([['Allianz', 'Zwei'], ['Allianz', 'Zwei']]);
  const other = (await given(ALPHA)).browser;
  expect(await (await upload(other, exported({ name: 'From the game' }))).text()).toContain('1 Fit ist geholt.');
  expect((await sql`select tags from fit where account_id = ${accountId} and name = 'From the game'`).map(({ tags }) => tags)).toEqual([['Allianz', 'Zwei']]);
});

test('a file that cannot be read copies nothing and says why', async () => {
  const { browser } = await given();
  for (const [text, tag, says] of [
    ['', '', 'Wähle zuerst eine Datei aus.'], ['[Rifter, x]', '', 'Das ist keine Datei mit Fits aus dem Spiel.'], [exported(), '', 'Das ist keine Datei mit Fits aus dem Spiel.'],
    [exported({ name: 'x'.repeat(500_000) }), '', 'Die Datei ist zu groß'], [exported({ name: 'x' }), 'x'.repeat(51), 'Ein Tag ist zu lang'],
  ] as const) {
    const answer = await upload(browser, text, tag);
    expect(answer.status, says).toBe(400);
    expect(await answer.text()).toContain(says);
  }
  expect(await sql`select from fit`).toHaveLength(0);
  const hostile = await (await upload(browser, exported({ name: '&lt;script&gt;alert(1)&lt;/script&gt;', ship: '&lt;img src=x&gt;' }))).text();
  expect(hostile).not.toMatch(/<script>alert|<img src=x/);
});

test('without scripts the fits of all characters stand together, and each says whose it is', async () => {
  const { browser, accountId } = await given();
  inGame().push(fitting());
  await sql`insert into character (id, account_id, name, owner_hash) values (${EXTRA}, ${accountId}, 'Zusatz Testpilot', 'owner-zusatz')`;
  const html = await (await browser.fetch('/fits?character=0')).text();
  const game = html.split('id="spiel"')[1]!;
  expect(game).toContain('From the game');
  expect(game).toMatch(/class="line[^"]*">Mara Testpilot</);
  expect(game).toContain('Für Zusatz Testpilot fehlt die Freigabe');
  expect(calls(LIST)).toHaveLength(1);
});

test('without a grant the page says how to get it', async () => {
  const { browser, accountId } = await given(MARA, []);
  const fitId = await create(accountId);
  const html = await (await browser.fetch(`/fits?character=${MARA}`)).text();
  expect(html).toContain('fehlt die Freigabe „Fits lesen“. Klicke auf der Seite „Crew“ auf „Neu freigeben“.');
  for (const action of ['preview', 'write']) {
    const response = await post(browser, `/fits/${fitId}?/${action}`, { character: String(MARA), confirmed: 'yes' });
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('fehlt die Freigabe „Fits ins Spiel speichern“');
  }
  expect(calls(LIST).length + calls(WRITE).length).toBe(0);
});

test('an outage of ESI is explained, and own fits stay', async () => {
  const { browser, accountId } = await given();
  await create(accountId);
  const repair = eve.fail(LIST, 503);
  try {
    const response = await browser.fetch(`/fits?character=${MARA}`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('EVE ist gerade nicht erreichbar');
    expect(html).toContain('>Example</span>');
  } finally {
    repair();
  }
});

test('writing needs a confirmation that lists what gets lost', async () => {
  const { browser, accountId } = await given();
  const text = readFileSync('tests/fits/mutated-abaddon.esf', 'utf8').trim() +
    '\n\nMega Pulse Laser II :Scorch L !heat\n\nHigh-grade Crystal Alpha\n';
  const fitId = await create(accountId, text);
  await updateDetails(sql, accountId, fitId, { name: '\u{1f680}'.repeat(40), note: 'n'.repeat(501), tags: [] });

  const { html, fields } = await confirmation(browser, fitId);
  for (const part of ['Implantate und Booster', 'Überhitzung', 'Mutationswerte', '50 Zeichen gekürzt', '500 Zeichen gekürzt']) {
    expect(html).toContain(part);
  }
  expect(html).not.toContain('Dabei geht nichts verloren');

  // Without the field, or without having seen anything, nothing is written.
  for (const [missing, status] of [[{ confirmed: '' }, 400], [{ confirmation: '' }, 409], [{ confirmation: randomUUID() }, 409]] as const) {
    const response = await post(browser, `/fits/${fitId}?/write`, { ...fields, ...missing });
    expect(response.status).toBe(status);
    expect(await response.text()).toContain('Mutationswerte');
  }
  expect(calls(WRITE)).toHaveLength(0);

  const written = await post(browser, `/fits/${fitId}?/write`, fields);
  expect(written.status).toBe(303);
  const body = JSON.parse(calls(WRITE)[0]!.body);
  expect(body.name).toBe('\u{1f680}'.repeat(25));
  expect(body.description).toHaveLength(500);
  expect(body.items.map((item: { flag: string }) => item.flag).toSorted()).toEqual(['HiSlot0', 'HiSlot0', 'LoSlot0', 'MedSlot0']);
  expect(Object.keys(body).toSorted()).toEqual(['description', 'items', 'name', 'ship_type_id']);
});

test('a fit without losses says so', async () => {
  const { browser, accountId } = await given();
  expect((await confirmation(browser, await create(accountId))).html).toContain('Dabei geht nichts verloren.');
});

test('more than 512 entries lose cargo first', async () => {
  const read = await readFit(RIFTER);
  const cargo = Array.from({ length: 512 }, (_, i) => ({ flag: 'Cargo', type_id: i + 1, quantity: 1 }));
  const { body, warnings } = previewGameFit({ name: 'x', note: '', read: { ...read, esi: { ...read.esi, items: [...cargo, gun(0), gun(1)] } } });
  expect(body.items).toHaveLength(512);
  expect(body.items.slice(0, 2)).toEqual([gun(0), gun(1)]);
  expect(warnings).toEqual([{ code: 'too_many', message: expect.stringContaining('letzten 2') }]);
});

test('a confirmation for another version writes nothing and is shown again', async () => {
  const { browser, accountId } = await given();
  const fitId = await create(accountId);
  const { fields } = await confirmation(browser, fitId);
  await saveVersion(sql, accountId, fitId, await readFit('[Rifter, x]\nDamage Control I'));
  const response = await post(browser, `/fits/${fitId}?/write`, fields);
  expect(response.status).toBe(409);
  const html = await response.text();
  expect(html).toContain('inzwischen geändert');
  expect(html).toContain('Geschrieben wird Version 2.');

  // The note has no version, but a longer one gets cut. What is written stays the same, only the warning is new.
  await updateDetails(sql, accountId, fitId, { name: 'x', note: 'n'.repeat(500), tags: [] });
  const second = await confirmation(browser, fitId);
  await updateDetails(sql, accountId, fitId, { name: 'x', note: 'n'.repeat(600), tags: [] });
  expect((await post(browser, `/fits/${fitId}?/write`, second.fields)).status).toBe(409);
  expect(calls(WRITE)).toHaveLength(0);
});

test('writing sends one POST and never a DELETE', async () => {
  const { browser, accountId } = await given();
  const fitId = await create(accountId);
  const { fields } = await confirmation(browser, fitId);
  expect((await post(browser, `/fits/${fitId}?/write`, fields)).status).toBe(303);
  expect(calls(WRITE)).toHaveLength(1);
  expect(eve.requests.filter(({ route }) => /^(DELETE|PUT|PATCH) /.test(route))).toHaveLength(0);
  expect(inGame()).toEqual([expect.objectContaining({ name: 'Example', ship_type_id: 587 })]);
});

test('switched off, nothing is written, also with a confirmation from before', async () => {
  const { browser, accountId } = await given();
  const fitId = await create(accountId);
  const { fields } = await confirmation(browser, fitId);
  await switchGroup(sql, accountId, MARA, 'fitsWrite', false);
  expect((await post(browser, `/fits/${fitId}?/write`, fields)).status).toBe(409);
  const again = (await prepareGameFit(sql, accountId, MARA, fitId))!;
  await expect(writeGameFit(sql, accountId, MARA, fitId, true, again.confirmation)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  expect(calls(WRITE)).toHaveLength(0);
  expect(inGame()).toEqual([]);
});

test('switched off while a write waits for its turn, nothing is written', async () => {
  const { accountId } = await given();
  const fitId = await create(accountId);
  const { confirmation } = (await prepareGameFit(sql, accountId, MARA, fitId))!;
  const { promise, resolve: free } = Promise.withResolvers<void>();
  const real = globalThis.fetch;
  let held = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (!String(input).endsWith('/held')) return real(input, init);
    held++;
    await promise;
    return new Response('[]');
  });
  const others = Array.from({ length: 20 }, (_, i) =>
    esi({ path: '/held', schema: z.array(z.number()), group: 'held' }, { token: 't', characterId: i, accountId: `held ${i}`, granted: async () => {} }));
  await vi.waitFor(() => expect(held).toBe(20));
  const waits = vi.spyOn(AbortSignal, 'timeout');
  const write = writeGameFit(sql, accountId, MARA, fitId, true, confirmation).catch((error: unknown) => error);
  await vi.waitFor(() => expect(waits).toHaveBeenCalledWith(10_000));
  // Not the 10 seconds of the refresh before: the token is there already when the write waits.
  await vi.waitFor(() => expect(eve.requests.some(({ route, body }) => route === 'POST /v2/oauth/token' && body.includes('refresh_token'))).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, 300));
  await switchGroup(sql, accountId, MARA, 'fitsWrite', false);
  free();
  await Promise.all(others);
  expect(await write).toMatchObject({ code: 'NOT_GRANTED' });
  expect(calls(WRITE)).toHaveLength(0);
});

test('writing after a timeout does not send twice', async () => {
  const { browser, accountId } = await given();
  const fitId = await create(accountId);
  // No answer, two answers that say nothing clear, and success.
  for (const status of [0, 200, 502, null]) {
    // Another fit each time: the same one would rest for a minute after the failure.
    await updateDetails(sql, accountId, fitId, { name: `After ${status}`, note: '', tags: [] });
    const { fields } = await confirmation(browser, fitId);
    eve.requests.length = 0;
    const repair = status === null ? () => {} : eve.fail(WRITE, status);
    const response = await post(browser, `/fits/${fitId}?/write`, fields);
    repair();
    if (status !== null) {
      expect(response.status).toBe(503);
      const html = await response.text();
      expect(html).toContain('Sieh im Spiel bei Mara Testpilot nach');
      expect(html).not.toContain('name="confirmed"');
    }
    // Reloading the answer sends the same fields.
    const again = await post(browser, `/fits/${fitId}?/write`, fields);
    expect(again.status, `after ${status}`).toBe(409);
    const html = await again.text();
    expect(html).toContain(USED);
    expect(html).toContain('name="confirmed"');
    expect(calls(WRITE), `after ${status}`).toHaveLength(1);
  }
});

test('the same confirmation sent at the same moment writes once', async () => {
  const { browser, accountId } = await given();
  const fitId = await create(accountId);
  const { fields } = await confirmation(browser, fitId);
  const answers = await Promise.all([1, 2].map(() => post(browser, `/fits/${fitId}?/write`, fields)));
  expect(answers.map(({ status }) => status).toSorted()).toEqual([303, 409]);
  expect(calls(WRITE)).toHaveLength(1);
});

test('a confirmation counts for its own account, character and fit, and for an hour', async () => {
  const { accountId } = await given();
  const { accountId: other } = await given(ALPHA);
  const [fitId, second] = [await create(accountId), await create(accountId)];
  const { confirmation: id } = (await prepareGameFit(sql, accountId, MARA, fitId))!;
  const write = (account: string, character: number, fit: string) => writeGameFit(sql, account, character, fit, true, id);
  expect(await write(accountId, MARA, second)).toMatchObject({ refused: 'USED' });
  expect(await write(accountId, ALPHA, fitId)).toMatchObject({ refused: 'USED' });
  expect(await write(other, MARA, fitId)).toBeNull();
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now + 3_601_000);
  expect(await write(accountId, MARA, fitId)).toMatchObject({ refused: 'USED' });
  clock.mockRestore();
  expect(calls(WRITE)).toHaveLength(0);
  expect(await write(accountId, MARA, fitId)).toEqual({ fittingId: 1 });
});

test('a confirmation that was seen in one language counts in the other, and each sees its own words', async () => {
  const { browser, accountId } = await given();
  const fitId = await create(accountId);
  await updateDetails(sql, accountId, fitId, { name: 'x'.repeat(60), note: 'n'.repeat(501), tags: [] });
  const { html, fields } = await confirmation(browser, fitId);
  expect(html).toContain('Die Notiz wird auf 500 Zeichen gekürzt.');
  browser.cookies.set('sprache', 'en');
  expect((await confirmation(browser, fitId)).html).toContain('The note is shortened to 500 characters.');
  expect((await post(browser, `/fits/${fitId}?/write`, fields)).status).toBe(303);
  expect(calls(WRITE)).toHaveLength(1);
  const again = await post(browser, `/fits/${fitId}?/write`, fields);
  expect(again.status).toBe(409);
  expect(await again.text()).toContain('This confirmation is no longer valid');
});

test('success is only shown after a write that has just happened', async () => {
  const { browser, accountId } = await given();
  const [fitId, second] = [await create(accountId), await create(accountId)];
  const DONE = 'Der Fit ist im Spiel gespeichert.';
  const text = async (path: string) => (await browser.fetch(path)).text();
  expect(await text(`/fits/${fitId}?written`)).not.toContain(DONE);
  const { fields } = await confirmation(browser, fitId);
  expect(await text(`/fits/${fitId}?written=${fields.confirmation}`)).not.toContain(DONE);
  const location = (await post(browser, `/fits/${fitId}?/write`, fields)).headers.get('location')!;
  expect(await text(location)).toContain(DONE);
  expect(await text(location.replace(fitId, second))).not.toContain(DONE);

  const { confirmation: id } = (await prepareGameFit(sql, accountId, MARA, fitId))!;
  await writeGameFit(sql, accountId, MARA, fitId, true, id);
  expect(justWritten(accountId, fitId, id)).toBe(true);
  later();
  expect(justWritten(accountId, fitId, id)).toBe(false);
});

test('a list answered while a fit is written does not hide the new fit', async () => {
  const { accountId } = await given();
  const fitId = await create(accountId);
  const { confirmation: id } = (await prepareGameFit(sql, accountId, MARA, fitId))!;
  const send = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (init?.method === 'POST' && String(url).endsWith('/fittings')) {
      expect(await listGameFits(sql, accountId, MARA)).toHaveLength(0);
    }
    return send(url, init);
  });
  expect(await writeGameFit(sql, accountId, MARA, fitId, true, id)).toEqual({ fittingId: 1 });
  expect(await listGameFits(sql, accountId, MARA)).toHaveLength(1);
});

test('items the import cannot take over are named, and the fit is still imported', async () => {
  const { browser } = await given();
  inGame().push(fitting({ items: [gun(0), { type_id: 12612, flag: 'HiSlot0', quantity: 120 }, { ...gun(0), flag: 'Invalid', quantity: 3 }] }));
  const fields = { character: String(MARA), fitting: '7' };
  for (const message of ['Der Fit ist geholt.', 'Diesen Fit hast du schon geholt.']) {
    const response = await post(browser, '/fits?/importGame', fields);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(message);
    expect(html).toContain('Nicht übernommen: 3x 125mm Gatling AutoCannon II.');
    expect(html).toContain('Zum Fit</a>');
  }
  expect(await sql`select from fit`).toHaveLength(1);
});

const list = async (browser: Client, characterId = MARA) => {
  const response = await browser.fetch(`/fits?character=${characterId}`);
  expect(response.status).toBe(200);
  return response.text();
};

test('reloading a list that fails asks EVE once, and says why each time', async () => {
  const { browser, accountId } = await given();
  await create(accountId);
  const { browser: other } = await given(ALPHA);
  const repair = eve.fail(LIST, 403);
  try {
    for (let i = 0; i < 40; i++) {
      const html = await list(browser);
      expect(html).toContain('EVE verweigert den Zugriff');
      expect(html).toContain('>Example</span>');
    }
    expect(calls(LIST)).toHaveLength(1);
  } finally {
    repair();
  }
  expect(await list(other, ALPHA)).toContain('hat keine Fits im Spiel');
  // The old failure says nothing about a new token.
  await given();
  expect(await list(browser)).toContain('hat keine Fits im Spiel');
});

test('the first load after the rest works', async () => {
  const { accountId } = await given();
  const repair = eve.fail(LIST, 503);
  for (let i = 0; i < 5; i++) await expect(listGameFits(sql, accountId, MARA)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  repair();
  expect(calls(LIST)).toHaveLength(1);
  const now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now + 61_000);
  expect(await listGameFits(sql, accountId, MARA)).toEqual([]);
});

test('too many calls of one account are refused in words, and a known list costs nothing', async () => {
  const { browser, accountId } = await given();
  await create(accountId);
  const { browser: other } = await given(ALPHA);
  for (let i = 0; i < 40; i++) await list(browser);
  expect(calls(LIST)).toHaveLength(1);

  const repair = eve.fail(LIST, 403);
  try {
    // With a new token each time, the failure before does not count.
    const renew = () => sql`update character_token set updated_at = clock_timestamp() where character_id = ${MARA}`;
    // Writing makes the known list go.
    const fitId = await create(accountId);
    const { fields } = await confirmation(browser, fitId);
    expect((await post(browser, `/fits/${fitId}?/write`, fields)).status).toBe(303);
    for (let i = 0; i < 28; i++) {
      await renew();
      expect(await list(browser)).toContain('EVE verweigert den Zugriff');
    }
    await renew();
    const html = await list(browser);
    expect(html).toContain('Das waren sehr viele Anfragen an EVE. Warte 1 Minute');
    expect(html).toContain('>Example</span>');
    expect(calls(LIST)).toHaveLength(29);
  } finally {
    repair();
  }
  expect(await list(other, ALPHA)).toContain('hat keine Fits im Spiel');
});

// Last, because the 429 pauses the fits of this character in the app.
test('after a clear refusal the message says that nothing was written', async () => {
  const { browser, accountId } = await given();
  const fitId = await create(accountId);
  for (const status of [400, 403, 429]) {
    await updateDetails(sql, accountId, fitId, { name: `With ${status}`, note: '', tags: [] });
    const { fields } = await confirmation(browser, fitId);
    const repair = eve.fail(WRITE, status);
    try {
      const response = await post(browser, `/fits/${fitId}?/write`, fields);
      expect(response.status).toBe(503);
      const html = await response.text();
      expect(html).toContain('Mit dieser Anfrage wurde nichts ins Spiel geschrieben.');
      expect(html).not.toContain('Sieh im Spiel');
    } finally {
      repair();
    }
  }
});
