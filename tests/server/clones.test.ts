import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { getSso } from '../../src/lib/server/auth/sso.ts';
import { switchGroup } from '../../src/lib/server/auth/characters.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { loadPilot, pilotInClone } from '../../src/lib/server/pilot.ts';
import { GROUPS } from '../../src/lib/server/scopes.ts';
import { expedite, syncAccount } from '../../src/lib/server/sync.ts';
import { storeToken } from '../../src/lib/server/tokens.ts';
import { startFakeEve, type FakeClone, type FakeEve } from '../../tools/fake-eve/server.ts';
import { shownValue } from '../helpers.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { answerEve, startApp, type App } from './harness.ts';

const [MARA, ALPHA] = [90000001, 90000002];
const CLONES = 'GET /characters/{id}/clones';
const HOME = 1_032_000_000_001;
/** Ocular Filter - Basic: Perception, so nothing that a fit shows. The other one adds 3 % CPU. */
const [OCULAR, CPU] = [9899, 13216];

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
const FOUR: FakeClone[] = [
  { jump_clone_id: 11, name: ' <i>PvP\u202e</i>\n', location_id: 60008494, location_type: 'station', implants: [CPU] },
  { jump_clone_id: 12, name: '', location_id: 60000001, location_type: 'station', implants: [] },
  { jump_clone_id: 13, location_id: HOME, location_type: 'structure', implants: [OCULAR, CPU] },
  { jump_clone_id: 14, location_id: HOME + 1, location_type: 'structure', implants: [] },
];
beforeEach(async () => {
  await sql`delete from account`;
  eve.requests.length = 0;
  eve.structures.clear();
  eve.structures.set(HOME, { name: 'Hof', orders: [] });
  Object.assign(eve.characters.find((c) => c.id === MARA)!, { implants: [OCULAR], clones: FOUR });
  for (const id of [MARA, ALPHA]) expedite(id);
});
async function mara() {
  const browser = await app.loginAs(MARA);
  return { browser, accountId: (await sql`select account_id from character where id = ${MARA}`)[0]!.account_id as string };
}

test('each jump clone has the name of the player, or that of its place', async () => {
  const { browser, accountId } = await mara();
  expect((await syncAccount(sql, accountId)).failed).toEqual([]);
  const clones = [
    { id: 11, name: '<i>PvP</i>', implants: [CPU] },
    { id: 12, name: 'Perimeter VII - Attrappe Lagerhaus', implants: [] },
    { id: 13, name: 'Hof', implants: [OCULAR, CPU] },
    { id: 14, name: 'Struktur ohne Zugang', implants: [] },
  ];
  const asked = eve.requests.length;
  expect((await loadPilot(sql, accountId, MARA, false))!.clones).toEqual(clones);
  expect(await (await browser.fetch(`/pilot/${MARA}`)).json()).toMatchObject({ implants: [OCULAR], clones, stale: false });
  expect(eve.requests).toHaveLength(asked);
});

test('the pilot in a clone has its implants, and one that is gone changes nothing', async () => {
  const { accountId } = await mara();
  await syncAccount(sql, accountId);
  expect(await pilotInClone(sql, accountId, MARA, 11)).toMatchObject({ implants: [CPU], clone: { id: 11 }, skills: { 3300: 5 } });
  expect(await pilotInClone(sql, accountId, MARA, 12)).toMatchObject({ implants: [], clone: { id: 12 } });
  for (const clone of [null, 99]) expect(await pilotInClone(sql, accountId, MARA, clone)).toMatchObject({ implants: [OCULAR], clone: null });
  await app.loginAs(ALPHA);
  const other = (await sql`select account_id from character where id = ${ALPHA}`)[0]!.account_id as string;
  expect(await pilotInClone(sql, other, MARA, 11)).toBeNull();
});

test('without clones the pilot is complete, whether EVE fails or the scope is missing', async () => {
  const { accountId } = await mara();
  const repair = eve.fail(CLONES, 503);
  try {
    expect((await syncAccount(sql, accountId)).failed).toEqual([]);
    expect(await loadPilot(sql, accountId, MARA, false)).toMatchObject({ clones: [], stale: false });
  } finally {
    repair();
  }
  const two = GROUPS.skills.scopes.slice(0, 2);
  const callback = await answerEve((await getSso().authorizeUrl('state', two)).href, MARA);
  const { refreshToken } = await getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
  await storeToken(sql, MARA, { refreshToken: refreshToken! }, two);
  eve.requests.length = 0;
  expect(await loadPilot(sql, accountId, MARA)).toMatchObject({ clones: [], stale: false });
  expect(eve.requests.filter(({ route }) => route === CLONES)).toEqual([]);
});

test('a structure has its name only for the character that may see it', async () => {
  const { browser, accountId } = await mara();
  const start = await browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() });
  await browser.fetch(await answerEve(start.headers.get('location')!, ALPHA));
  const alpha = eve.characters.find((c) => c.id === ALPHA)!;
  const before = alpha.clones;
  alpha.clones = [FOUR[2]!];
  eve.structures.set(HOME, { name: 'Hof', dock: [MARA], orders: [] });
  try {
    await syncAccount(sql, accountId);
    expect((await loadPilot(sql, accountId, MARA, false))!.clones[2]).toMatchObject({ name: 'Hof' });
    expect((await loadPilot(sql, accountId, ALPHA, false))!.clones).toMatchObject([{ name: 'Struktur ohne Zugang' }]);
  } finally {
    if (before) alpha.clones = before;
    else delete alpha.clones;
  }
});

test('the clones and the names of their places go with the permission', async () => {
  const { accountId } = await mara();
  await syncAccount(sql, accountId);
  expect(await sql`select from place_name`).toHaveLength(3);
  await switchGroup(sql, accountId, MARA, 'skills', false);
  expect(await sql`select from place_name`).toHaveLength(0);
  expect(await sql`select from character_data`).toHaveLength(0);
});

test('the page of a fit calculates with the chosen clone, also without scripts', async () => {
  const { browser, accountId } = await mara();
  await syncAccount(sql, accountId);
  const created = await browser.fetch('/fits?/create', { method: 'POST', body: new URLSearchParams({ text: '[Rifter, klon]' }) });
  const fit = new URL(created.headers.get('location')!, app.url).pathname;
  const page = async (implants: string) => {
    const response = await browser.fetch(`${fit}?pilot=${MARA}&implants=${implants}`);
    return { status: response.status, html: await response.text() };
  };
  const cpu = (html: string) => shownValue(html, 'CPU');
  const [worn, chosen, gone] = [await page('pilot'), await page('clone:11'), await page('clone:99')];
  expect(chosen.html).toContain('Implantate: Klon „&lt;i>PvP&lt;/i>“.');
  expect(chosen.html).not.toContain('<i>PvP');
  expect(cpu(worn.html)).toBeDefined();
  expect(cpu(chosen.html)).not.toBe(cpu(worn.html));
  expect(cpu(gone.html)).toBe(cpu(worn.html));
  expect(gone.html).toContain('den gewählten Klon gibt es hier nicht');
  for (const bad of ['clone:', 'clone:x', 'clone:-1']) expect((await page(bad)).status, bad).toBe(404);
});
