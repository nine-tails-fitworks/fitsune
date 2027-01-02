import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { ShipFacts } from '../../src/lib/hangar/values.ts';
import { deleteAccount } from '../../src/lib/server/account.ts';
import { syncAssets } from '../../src/lib/server/assets.ts';
import { switchGroup, unlinkCharacter } from '../../src/lib/server/auth/characters.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { readFit } from '../../src/lib/server/fits/reader.ts';
import { createFit } from '../../src/lib/server/fits/store.ts';
import { migrate } from '../../src/lib/server/migrate.ts';
import { fitOfShip, ownShip, ownShips } from '../../src/lib/server/ownships.ts';
import { startFakeEve, type FakeAsset, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';

const [RIFTER, HAULER, ARCHON, LOKI, ABADDON, CONTAINER] = [587, 648, 23757, 29990, 24692, 3467];
const [GUN, EMP, AFTERBURNER, DAMAGE_CONTROL, RIG, WARRIOR] = [484, 185, 438, 2046, 31117, 2488];
const NAMES = 'POST /characters/{id}/assets/names';
const ROLL = 'GET /dogma/dynamic/items/{type}/{id}';

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let sql: Sql;
let app: App;
let lines: string[] = [];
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

let [mara, alpha] = [93_000_000, 93_500_000];
beforeEach(async () => {
  await sql`delete from account`;
  eve.rolls.clear();
  eve.requests.length = 0;
  for (const [id, name] of [[++mara, 'Mara Werft'], [++alpha, 'Alpha Werft']] as const) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, assets: [] });
  lines = [];
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
});
afterEach(() => void vi.restoreAllMocks());

const accountOf = async (id: number) => (await sql`select account_id from character where id = ${id}`)[0]?.account_id as string;
const ship = (item_id: number, more: Partial<FakeAsset> = {}): FakeAsset => ({ item_id, type_id: RIFTER, is_singleton: true, ...more });
let part = 10_000;
/** In a slot or hold of a ship. */
const inside = (location_id: number, location_flag: string, type_id: number, quantity = 1, item_id = ++part): FakeAsset => ({ item_id, type_id, quantity, location_id, location_type: 'item', location_flag, is_singleton: quantity === 1 });
/** Logs in and has the assets loaded. */
async function owning(id: number, assets: FakeAsset[], shipNames: Record<number, string> = {}) {
  Object.assign(eve.characters.find((c) => c.id === id)!, { assets, shipNames });
  const browser = await app.loginAs(id);
  const accountId = await accountOf(id);
  await syncAssets(sql, accountId);
  return { browser, accountId };
}
const contentOf = async (accountId: string, id: number) => (await ownShip(sql, accountId, id))!.content.map(({ flag, type, quantity }) => [flag, type, quantity]);
const open = async (accountId: string, id: number) => fitOfShip(accountId, (await ownShip(sql, accountId, id))!);
const factsOf = async (browser: Client, id: number) => (await (await browser.fetch(`/hangar/${id}`)).json()) as ShipFacts;

const FITTED = (id: number): FakeAsset[] => [
  inside(id, 'HiSlot0', GUN), inside(id, 'HiSlot0', EMP, 40), inside(id, 'HiSlot1', GUN), inside(id, 'HiSlot1', EMP, 40), inside(id, 'MedSlot0', AFTERBURNER),
  inside(id, 'LoSlot0', DAMAGE_CONTROL), inside(id, 'RigSlot0', RIG), inside(id, 'Cargo', EMP, 1000),
];
const TEXT = `[Rifter, x]
Damage Control I

1MN Afterburner II

125mm Gatling AutoCannon I, EMP S
125mm Gatling AutoCannon I, EMP S

Small Cargohold Optimization I

EMP S x1000`;

test('each ship has what is in it, and its fit is the one a player would paste', async () => {
  const { browser, accountId } = await owning(mara, [ship(1), ...FITTED(1)], { 1: 'Fuchsfeuer' });
  expect(await ownShips(sql, accountId)).toEqual([{ id: 1, type: RIFTER, characterId: mara, character: 'Mara Werft', name: 'Fuchsfeuer', place: 'station:60003760' }]);
  const fit = await open(accountId, 1);
  expect(fit.missing).toBe('');
  const [own, pasted] = [await readFit(fit.esf), await readFit(TEXT)];
  expect(own.stats).toEqual(pasted.stats);
  expect(own.eft.split('\n').slice(1)).toEqual(pasted.eft.split('\n').slice(1));
  // The name of the ship goes nowhere with the fit: not into a share, a doctrine or a question to the AI.
  expect(fit.name).toBe('Rifter');
  expect(JSON.stringify(fit)).not.toContain('Fuchsfeuer');
  const page = await (await browser.fetch('/werkbank?schiff=1')).text();
  expect(page).toContain('125mm Gatling AutoCannon I :EMP S');
  expect(page).not.toContain('Fuchsfeuer');
  expect(page).toMatch(new RegExp(`pilot:"${mara}"`));

  const facts = await factsOf(browser, 1);
  expect(facts).toMatchObject({ hull: 'Rifter', name: 'Fuchsfeuer', problem: null });
  expect(facts.parts).toEqual([
    { title: 'High-Slots', parts: ['2 × 125mm Gatling AutoCannon I, EMP S'] }, { title: 'Mid-Slots', parts: ['1MN Afterburner II'] },
    { title: 'Low-Slots', parts: ['Damage Control I'] }, { title: 'Rigs', parts: ['Small Cargohold Optimization I'] },
  ]);
});

test('subsystems, fighters, drones and all holds, and what does not fit is named', async () => {
  const { accountId } = await owning(mara, [
    ship(1, { type_id: LOKI }), inside(1, 'SubSystemSlot0', 45622), inside(1, 'SubSystemSlot1', 45595),
    ship(2, { type_id: ARCHON }), inside(2, 'FighterTube0', 23055, 6), inside(2, 'FighterBay', 23057, 3), inside(2, 'FleetHangar', 34, 7), inside(2, 'SpecializedFuelBay', 16272, 900_000),
    ship(3, { type_id: 626 }), inside(3, 'DroneBay', WARRIOR, 5), inside(3, 'DroneBay', WARRIOR, 2), inside(3, 'SpecializedOreHold', 34, 3),
  ]);
  const loki = await open(accountId, 1);
  expect((await readFit(loki.esf)).sheet.racks.find(({ rack }) => rack === 'subsystem')!.slots.filter(({ part }) => part)).toHaveLength(2);
  const archon = await open(accountId, 2);
  expect(archon.esf).toMatch(/Templar I[\s\S]*Dragonfly I[\s\S]*7x Tritanium/);
  expect(archon.missing).toBe('Nicht im Fit: 900000x Heavy Water.');
  const vexor = await open(accountId, 3);
  expect(vexor.esf).toMatch(/5x Warrior II\n2x Warrior II @bay[\s\S]*3x Tritanium/);
});

test('nonsense in a slot leads to a note and never to an error', async () => {
  const { browser, accountId } = await owning(mara, [
    ship(1), inside(1, 'HiSlot0', GUN),
    // Of the wrong rack, no module, unknown, twice in one slot, beyond the slots, ammunition without its gun, no drone, no such place.
    inside(1, 'HiSlot1', AFTERBURNER), inside(1, 'HiSlot2', 34), inside(1, 'LoSlot0', 999_999_999), inside(1, 'HiSlot0', 485), inside(1, 'HiSlot9', GUN), inside(1, 'MedSlot1', EMP, 9),
    inside(1, 'DroneBay', 487), inside(1, 'WardrobeOfTomorrow', 35, 2), inside(1, 'odd flag \u0000 "', 36), inside(1, 'ServiceSlot0', DAMAGE_CONTROL),
  ]);
  const { esf, missing } = await open(accountId, 1);
  expect(esf).toMatch(/^%esf\/1\nRifter "Rifter"\n\n125mm Gatling AutoCannon I\n/);
  expect(esf).toContain('2x Pyerite');
  for (const name of ['1MN Afterburner II', 'Tritanium', 'Typ 999999999', '150mm Light AutoCannon I', '125mm Gatling AutoCannon I', '9x EMP S', 'Damage Control I']) expect(missing).toContain(name);
  expect((await browser.fetch('/werkbank?schiff=1')).status).toBe(200);
  expect(await factsOf(browser, 1)).toMatchObject({ problem: null, values: { notes: expect.stringContaining('Nicht im Fit') } });
});

test('ships in ships, in containers, in space and in asset safety have their own content, packed ones have none', async () => {
  const { accountId } = await owning(mara, [
    // Its content comes first in the list.
    inside(2, 'HiSlot0', GUN), ship(1, { type_id: HAULER }),
    ship(2, { location_id: 1, location_type: 'item', location_flag: 'Cargo' }),
    { item_id: 3, type_id: CONTAINER, is_singleton: true }, ship(4, { location_id: 3, location_type: 'item', location_flag: 'Unlocked' }), inside(4, 'LoSlot0', DAMAGE_CONTROL),
    ship(5, { location_id: 30000142, location_type: 'solar_system', location_flag: 'AutoFit' }), inside(5, 'LoSlot0', DAMAGE_CONTROL), inside(5, 'Implant', 9899),
    ship(6, { location_flag: 'AssetSafety' }), inside(6, 'LoSlot0', DAMAGE_CONTROL),
    inside(1, 'Cargo', CONTAINER, 1, 7), inside(7, 'Unlocked', EMP, 5),
    { item_id: 8, type_id: RIFTER, quantity: 3 }, { item_id: 9, type_id: RIFTER, is_singleton: true, is_blueprint_copy: true },
    ship(10),
  ]);
  expect((await ownShips(sql, accountId)).map(({ id, place }) => [id, place])).toEqual([[1, 'station:60003760'], [2, 'station:60003760'], [4, 'station:60003760'], [5, 'system:30000142'], [6, 'other:0'], [10, 'station:60003760']]);
  expect(await contentOf(accountId, 1)).toEqual([['Cargo', EMP, 5], ['Cargo', RIFTER, 1], ['Cargo', CONTAINER, 1]]);
  expect(await contentOf(accountId, 2)).toEqual([['HiSlot0', GUN, 1]]);
  for (const id of [4, 5, 6]) expect(await contentOf(accountId, id)).toEqual([['LoSlot0', DAMAGE_CONTROL, 1]]);
  expect(await open(accountId, 10)).toEqual({ esf: '%esf/1\nRifter "Rifter"\n', name: 'Rifter', missing: '' });
  expect((await open(accountId, 1)).missing).toMatch(/Rifter/);
});

test('ten thousand things in one ship are counted, and only so many kinds kept', async () => {
  const minerals = Array.from({ length: 900 }, (_, i) => inside(1, 'Cargo', 100_000 + i));
  const { accountId } = await owning(mara, [ship(1), ...Array.from({ length: 1500 }, () => inside(1, 'Cargo', EMP, 1)), ...minerals, inside(1, 'LoSlot0', DAMAGE_CONTROL)]);
  const stored = (await ownShip(sql, accountId, 1))!;
  expect([stored.content.length, stored.left, stored.content[0]!.flag]).toEqual([512, 390, 'LoSlot0']);
  expect(stored.content).toContainEqual({ flag: 'Cargo', type: EMP, quantity: 1500 });
  expect((await open(accountId, 1)).missing).toMatch(/weitere Sorten\.$/);
});

test('names are asked for by the thousand, None is no name, and signs that lie are taken out', async () => {
  const many = Array.from({ length: 1100 }, (_, i) => ship(i + 1));
  const { accountId } = await owning(mara, many, { 1: 'Zwei\n\u202eWorte', 2: 'None', 3: '\u2800', 4: 'x'.repeat(150) });
  expect(eve.requests.filter(({ route }) => route === NAMES).map(({ body }) => JSON.parse(body).length)).toEqual([1000, 100]);
  const named = new Map((await ownShips(sql, accountId)).map(({ id, name }) => [id, name]));
  expect([1, 2, 3, 4, 5].map((id) => named.get(id))).toEqual(['Zwei Worte', null, null, 'x'.repeat(100), null]);
  expect(named.size).toBe(1100);
});

test.each([500, 404])('without the names (%i) everything else is there', async (status) => {
  const again = eve.fail(NAMES, status);
  try {
    const { accountId } = await owning(mara, [ship(1), ...FITTED(1)], { 1: 'SecretShip' });
    expect(await ownShips(sql, accountId)).toMatchObject([{ id: 1, name: null }]);
    expect(await sql`select from asset`).not.toHaveLength(0);
  } finally {
    again();
  }
  expect(lines.join('\n')).toContain('ships not named');
  expect(lines.join('\n')).not.toMatch(/SecretShip|Werft/);
});

const due = (id: number) => sql`update character_data set expires_at = now() - interval '1 second' where character_id = ${id} and kind = 'assets'`;
const namesOf = async (accountId: string) => Object.fromEntries((await ownShips(sql, accountId)).map(({ id, name }) => [id, name]));

test('a name stays when no answer about the ship comes, and goes when the player takes it away', async () => {
  const { accountId } = await owning(mara, [ship(1), ship(2)], { 1: 'Eins', 2: 'Zwei' });
  for (const status of [404, 500]) {
    const again = eve.fail(NAMES, status);
    await due(mara);
    await syncAssets(sql, accountId);
    again();
    expect(await namesOf(accountId)).toEqual({ 1: 'Eins', 2: 'Zwei' });
  }
  Object.assign(eve.characters.find((c) => c.id === mara)!, { assets: [ship(1), ship(2), ship(3)], shipNames: { 2: 'Neu' } });
  await due(mara);
  await syncAssets(sql, accountId);
  expect(await namesOf(accountId)).toEqual({ 1: null, 2: 'Neu', 3: null });
});

test('one ship that is gone does not cost the others their names, and many of them cost EVE only a few errors', async () => {
  const fleet = Array.from({ length: 1200 }, (_, i) => ship(i + 1));
  const names = Object.fromEntries(fleet.map((_, i) => [i + 1, `Schiff ${i + 1}`]));
  const character = eve.characters.find((c) => c.id === mara)!;
  character.unnamable = [700];
  const { accountId } = await owning(mara, fleet, names);
  const sent = () => eve.requests.filter(({ route }) => route === NAMES).length;
  const missing = Object.entries(await namesOf(accountId)).filter(([, name]) => name === null).map(([id]) => Number(id));
  expect(missing).toContain(700);
  expect(missing.length).toBeLessThan(20);
  expect(sent()).toBeLessThanOrEqual(16);

  eve.requests.length = 0;
  character.unnamable = fleet.map((_, i) => i + 1);
  await due(mara);
  await syncAssets(sql, accountId);
  expect(sent()).toBeLessThanOrEqual(8);
});

test('the time of the newest list is known too, so that a page notices each one', async () => {
  const { browser, accountId } = await owning(alpha, [ship(2)]);
  const start = await browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() });
  eve.characters.find((c) => c.id === mara)!.assets = [ship(1)];
  await browser.fetch(await answerEve(start.headers.get('location')!, mara));
  await syncAssets(sql, accountId);
  const { ownStock } = await import('../../src/lib/server/assets.ts');
  await sql`update character_data set fetched_at = now() - interval '2 hours' where kind = 'assets'`;
  const before = await ownStock(sql, accountId, 'ships', false);
  await sql`update character_data set fetched_at = now() where character_id = ${mara} and kind = 'assets'`;
  const after = await ownStock(sql, accountId, 'ships', false);
  expect(after.at).toBe(before.at);
  expect(after.latest).not.toBe(before.latest);
});

const MWD = 47745;
/** As in tests/fits/mutated-abaddon.esf, with an attribute that no mutaplasmid changes. */
const ROLLED = { source_type_id: 12084, mutator_type_id: 0, dogma_attributes: [[6, 322.625], [20, 519.562], [30, 1615.625], [50, 88.125], [554, 480.937], [9, 40]].map(([attribute_id, value]) => ({ attribute_id: attribute_id!, value: value! })) };
async function decayed() {
  const { serverSde } = await import('../../src/lib/server/fits/ships.ts');
  return (await serverSde())!.mutaplasmidsFor(12084).find(({ mappings }) => mappings.some(({ resultingTypeId }) => resultingTypeId === MWD))!.id;
}

test('mutated parts have what they have rolled, and it is asked for only when the ship is opened', async () => {
  eve.rolls.set(501, { ...ROLLED, mutator_type_id: await decayed() });
  const { browser, accountId } = await owning(mara, [ship(1, { type_id: ABADDON }), inside(1, 'MedSlot0', MWD, 1, 501), inside(1, 'LoSlot0', DAMAGE_CONTROL)]);
  await browser.fetch('/hangar');
  const asked = () => eve.requests.filter(({ route }) => route === ROLL);
  expect(asked()).toHaveLength(0);
  const { esf, missing } = await open(accountId, 1);
  expect(missing).toBe('');
  expect(esf).toMatch(/500MN Microwarpdrive II \+\w+ \{.*speedFactor 519\.562/);
  expect(esf).not.toContain('hp ');
  expect(asked()).toHaveLength(1);
  expect(asked()[0]!.headers.authorization).toBeUndefined();
  // They never change.
  await open(accountId, 1);
  expect(asked()).toHaveLength(1);
  expect((await factsOf(browser, 1)).values).toMatchObject({ notes: '' });
});

test('a mutated part EVE does not explain, or explains wrongly, is named', async () => {
  eve.rolls.set(511, { ...ROLLED, mutator_type_id: 999 });
  const { accountId } = await owning(mara, [ship(1, { type_id: ABADDON }), inside(1, 'MedSlot0', MWD, 1, 510), inside(1, 'MedSlot1', MWD, 1, 511), inside(1, 'Cargo', MWD, 1, 512)]);
  const { esf, missing } = await open(accountId, 1);
  expect(missing).toBe('Mit angenommenen Werten gerechnet: 500MN Abyssal Microwarpdrive (wie 500MN Cold-Gas Enduring Microwarpdrive).');
  expect(esf).toMatch(/500MN Abyssal Microwarpdrive\n500MN Abyssal Microwarpdrive !on\n\n500MN Abyssal Microwarpdrive @cargo/);
  expect(eve.requests.filter(({ route }) => route === ROLL)).toHaveLength(2);
});

test('somebody else, a guest and one without the permission get the same as for a ship that is not there', async () => {
  const { browser, accountId } = await owning(mara, [ship(1), ...FITTED(1)], { 1: 'SecretShip' });
  const other = await owning(alpha, []);
  for (const path of ['/hangar/', '/werkbank?schiff=']) {
    expect((await browser.fetch(`${path}1`)).status).toBe(200);
    expect((await app.client().fetch(`${path}1`)).status).toBe(303);
    const answers = await Promise.all(['1', '2', 'x', '99999999999999999999'].map(async (id) => {
      const response = await other.browser.fetch(path + id);
      return [response.status, (await response.text()).replaceAll(path + id, '').replaceAll(/nonce="[^"]*"/g, '')];
    }));
    for (const answer of answers) expect(answer).toEqual(answers[1]);
    expect(answers[0]![0]).toBe(404);
  }
  expect(await (await other.browser.fetch('/hangar?q=secretship')).text()).not.toContain('Rifter');
  await sql`update character_token set scopes = array_remove(scopes, 'esi-assets.read_assets.v1') where character_id = ${mara}`;
  for (const path of ['/hangar/1', '/werkbank?schiff=1']) expect((await browser.fetch(path)).status).toBe(404);
  expect(await (await browser.fetch('/hangar')).text()).not.toContain('SecretShip');
  expect(await ownShips(sql, accountId)).toEqual([]);
  expect(app.stdout() + app.stderr() + lines.join('\n')).not.toMatch(/SecretShip|Werft/);
});

test.each([
  ['switched off', (accountId: string, id: number) => switchGroup(sql, accountId, id, 'assets', false)],
  ['unlinked', (accountId: string, id: number) => unlinkCharacter(sql, accountId, id)],
  ['deleted', (accountId: string) => deleteAccount(sql, accountId)],
])('%s, everything is gone', async (_, change) => {
  const { browser, accountId } = await owning(alpha, []);
  const start = await browser.fetch('/crew?/link', { method: 'POST', body: new URLSearchParams() });
  eve.characters.find((c) => c.id === mara)!.assets = [ship(1)];
  await browser.fetch(await answerEve(start.headers.get('location')!, mara));
  await syncAssets(sql, accountId);
  expect(await sql`select from own_ship`).toHaveLength(1);
  await change(accountId, mara);
  expect(await sql`select from own_ship`).toHaveLength(0);
});

const textOf = (html: string) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/** From one heading of the page to the next. */
const between = (text: string, from: string, to: string) => text.slice(text.indexOf(` ${from} `), text.indexOf(` ${to} `));

test('the page explains how to turn a ship into a fit: what comes out, what goes in, who has it, and what is missing', async () => {
  const LAUNCHER = 499;
  const { browser, accountId } = await owning(mara, [
    ship(1), ...FITTED(1),
    // Aboard, in the same station, and somewhere else.
    inside(1, 'Cargo', 2046), { type_id: LAUNCHER, quantity: 1 }, { type_id: 1319, quantity: 4, location_id: 60008494 },
    // What another ship needs itself does not count.
    ship(2), inside(2, 'LoSlot0', 1319),
  ], { 1: 'Fuchsfeuer' });
  const { fitId } = await createFit(sql, accountId, await readFit(`[Rifter, Ziel]
Damage Control I
Expanded Cargohold II

1MN Afterburner II

125mm Gatling AutoCannon I, EMP S
Light Missile Launcher I
Light Missile Launcher I

Small Hyperspatial Velocity Optimizer I

EMP S x3000`), { origin: 'text' });
  await createFit(sql, accountId, await readFit('[Punisher, Anderes]'), { origin: 'text' });
  const choose = textOf(await (await browser.fetch('/umbau?schiff=1')).text());
  expect(choose).toContain('Umbauen: „Fuchsfeuer“ (Rifter)');
  expect(choose).toContain('Ziel');
  expect(choose).not.toContain('Anderes');

  const text = textOf(await (await browser.fetch(`/umbau?schiff=1&ziel=${fitId}`)).text());
  const out = between(text, 'Ausbauen', 'Einbauen');
  expect(out).toContain('1 × 125mm Gatling AutoCannon I High-Slots');
  expect(out).toContain('1 × Small Cargohold Optimization I Rigs');
  expect(out).toContain('Rigs werden beim Ausbauen zerstört');
  expect(out).not.toContain('Damage Control');
  const goesIn = between(text, 'Einbauen', 'Fehlt noch');
  expect(goesIn).toContain('2 × Light Missile Launcher I High-Slots 1 im Hangar hier (Mara Werft), 1 fehlt');
  expect(goesIn).toMatch(/1 × Expanded Cargohold II Low-Slots 4 in .+ \(Mara Werft\)/);
  expect(goesIn).toContain('1 × Small Hyperspatial Velocity Optimizer I Rigs fehlt');
  expect(goesIn).toContain('3000 × EMP S 1080 an Bord');
  const missing = between(text, 'Fehlt noch', 'Was sich ändert');
  expect(missing).toContain('1 × Light Missile Launcher I');
  expect(missing).toContain('1 × Small Hyperspatial Velocity Optimizer I');
  expect(missing).not.toContain('Expanded Cargohold');
  expect(text.slice(text.indexOf('Was sich ändert'))).toMatch(/DPS .+ EHP .+Tempo/);

  const sent = await browser.fetch(`/umbau?/list&schiff=1&ziel=${fitId}`, { method: 'POST', body: new URLSearchParams({ list: '' }) });
  expect(sent.status).toBe(303);
  const items = await sql`select type_id as type, quantity from shopping_item join shopping_list on id = list_id where account_id = ${accountId} and name = 'Ziel'`;
  expect(items).toContainEqual({ type: LAUNCHER, quantity: 1 });
  expect(items.map(({ type }) => type)).not.toContain(1319);
});

test('a ship that is like the fit already needs nothing, and a fit for another ship is refused', async () => {
  const { browser, accountId } = await owning(mara, [ship(1), ...FITTED(1)]);
  const same = await createFit(sql, accountId, await readFit(TEXT), { origin: 'text' });
  expect(await (await browser.fetch(`/umbau?schiff=1&ziel=${same.fitId}`)).text()).toContain('Alles ist schon so eingebaut');
  const other = await createFit(sql, accountId, await readFit('[Punisher, x]'), { origin: 'text' });
  expect((await browser.fetch(`/umbau?schiff=1&ziel=${other.fitId}`)).status).toBe(400);
});

test('the search finds a ship by its name, and the page has a link for each', async () => {
  const { browser } = await owning(mara, [ship(1), ship(2), ship(3, { type_id: HAULER }), { type_id: 638 }], { 1: 'Fuchsfeuer', 2: 'Zweitschiff' });
  const page = async (query = '') => (await (await browser.fetch(`/hangar${query}`)).text()).replace(/^.*<main/s, '').replace(/<\/main>.*/s, '');
  const all = await page();
  for (const id of [1, 2, 3]) expect(all).toContain(`href="/werkbank?schiff=${id}"`);
  expect(all.match(/<summary class="face/g)).toHaveLength(1);
  const found = await page('?q=fuchsfeuer+jita');
  expect(found).toContain('„Fuchsfeuer“');
  expect(found).not.toContain('Badger');
  expect(await page('?q=fuchsfeuer+zweitschiff')).toContain('Kein Schiff passt dazu.');
});

test('the system of a structure comes with its name, and the page filters by it', async () => {
  const [THERA, CLOSED] = [1_048_000_000_001, 1_048_000_000_002];
  eve.structures.set(THERA, { name: 'Loch', system: 31000005, orders: [] });
  const { browser, accountId } = await owning(mara, [ship(1), ship(2, { location_id: THERA, location_type: 'item' }), ship(3, { location_id: CLOSED, location_type: 'item' })], { 1: 'Eins', 2: 'Zwei', 3: 'Drei' });
  await browser.fetch('/bestand?types=schiffe');
  await expect.poll(async () => [...(await sql`select place, system_id from place_name join character on character.id = character_id where account_id = ${accountId} order by place`)])
    .toEqual([{ place: 'station:60003760', system_id: 30000142 }, { place: `structure:${THERA}`, system_id: 31000005 }, { place: `structure:${CLOSED}`, system_id: null }]);
  expect(eve.requests.filter(({ route }) => route.startsWith('GET /universe/'))).toHaveLength(2);
  const shown = async (query: string) => [...(await (await browser.fetch(`/hangar?${query}`)).text()).matchAll(/href="\/werkbank\?schiff=(\d)"/g)].map(([, id]) => id).toSorted().join();
  expect(await shown('sicherheit=wurmloch')).toBe('2');
  expect(await shown('sicherheit=high')).toBe('1');
  expect(await shown('system=31000005')).toBe('2');
  expect(await shown('region=unbekannt')).toBe('3');
  expect(await shown(`station=structure:${CLOSED}`)).toBe('3');
  // A place of somebody else is as one that nobody has.
  const other = await owning(alpha, [ship(4)]);
  const page = async (query: string) => (await (await other.browser.fetch(`/hangar?${query}`)).text()).replace(/^.*<main/s, '').replace(/<\/main>.*/s, '');
  expect(await page(`station=structure:${THERA}`)).toBe(await page('station=structure:1'));
  expect(await page(`station=structure:${THERA}`)).not.toContain('Loch');
});

test('looking at many ships has a limit of its own', async () => {
  const { browser } = await owning(mara, [ship(1), ...FITTED(1)]);
  let facts = await factsOf(browser, 1);
  for (let i = 0; i < 60; i++) facts = await factsOf(browser, 1);
  expect(facts).toMatchObject({ values: null, problem: expect.stringContaining('Warte 1 Minute') });
  expect(facts.parts).toHaveLength(4);
  expect((await browser.fetch('/werkbank?schiff=1')).status).toBe(200);
});

test('boxes that wait for EVE keep nobody from opening a ship, and one that is closed makes room', async () => {
  const waits = [1, 2, 3, 5, 6].flatMap((id) => [ship(id, { type_id: ABADDON }), inside(id, 'MedSlot0', MWD, 1, 700 + id)]);
  const { browser } = await owning(mara, [...waits, ship(4), ...FITTED(4)]);
  eve.delayMs = 2500;
  try {
    const stop = new AbortController();
    const boxes = [1, 2, 3].map((id) => browser.fetch(`/hangar/${id}`, { signal: stop.signal }).catch(() => null));
    await expect.poll(() => eve.requests.filter(({ route }) => route === ROLL).length).toBe(3);
    expect((await browser.fetch('/werkbank?schiff=4')).status).toBe(200);
    expect((await factsOf(browser, 4)).problem).toContain('schon mehrere');
    stop.abort();
    await Promise.all(boxes);
    await expect.poll(async () => (await factsOf(browser, 4)).problem, { timeout: 1000 }).toBeNull();
  } finally {
    eve.delayMs = 0;
  }
});

test('a weapon without a charge counts with the best one in the hold, the box says so, and the fit stays as it is', async () => {
  const FLEET_EMP = 21898;
  const guns = (id: number) => [inside(id, 'HiSlot0', GUN), inside(id, 'HiSlot1', GUN)];
  const { browser, accountId } = await owning(mara, [
    ship(1), ...guns(1), inside(1, 'Cargo', EMP, 500), inside(1, 'Cargo', FLEET_EMP, 500),
    ship(2), ...guns(2), ...[0, 1].map((slot) => inside(2, `HiSlot${slot}`, FLEET_EMP, 40)),
    ship(3), ...guns(3), inside(3, 'Cargo', 34, 5),
  ]);
  const [held, loaded, none] = await Promise.all([1, 2, 3].map((id) => factsOf(browser, id)));
  expect(held!.values!.lines).toEqual(loaded!.values!.lines);
  expect(held!.values!.lines[0]).toMatchObject({ label: 'DPS' });
  expect(held!.values!.notes).toBe('Mit Munition aus dem Frachtraum: Republic Fleet EMP S.');
  expect(held!.parts).toEqual([{ title: 'High-Slots', parts: ['2 × 125mm Gatling AutoCannon I'] }]);
  expect(none!.values!.notes).toBe('Ohne Munition gerechnet: 125mm Gatling AutoCannon I.');
  expect((await open(accountId, 1)).esf).not.toContain(':');
});

test('the box has what a ship repairs on others, and says what breaks the rules', async () => {
  const REMOTE = 11355;
  const { browser } = await owning(mara, [ship(1, { type_id: 625 }), inside(1, 'HiSlot0', REMOTE), inside(1, 'HiSlot1', REMOTE), ship(2), inside(2, 'HiSlot7', GUN), inside(2, 'RigSlot0', 26082), ship(3), ...FITTED(3)]);
  expect((await factsOf(browser, 1)).values!.lines).toContainEqual({ label: 'Fernreparatur', value: expect.stringMatching(/^[\d,]+ HP\/s$/), more: 'Panzer' });
  expect((await factsOf(browser, 2)).values!.notes).toMatch(/Das passt noch nicht: .+\.$/);
  const plain = (await factsOf(browser, 3)).values!;
  expect(plain.lines.map(({ label }) => label)).not.toContain('Fernreparatur');
  expect(plain.notes).toBe('');
});

test('five thousand fitted ships load, and the page stays quick', async () => {
  const fleet = Array.from({ length: 5000 }, (_, i) => [ship(100_000 + i, { type_id: [587, 638, 648, 603][i % 4]!, location_id: 1_032_000_000_000 + (i % 200), location_type: 'item' }), ...FITTED(100_000 + i)]).flat();
  const { browser } = await owning(mara, fleet, Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [100_000 + i, `Schiff Nummer ${i}`])));
  expect((await sql`select count(*)::int as count from own_ship`)[0]!.count).toBe(5000);
  await browser.fetch('/hangar');
  const before = performance.now();
  const size = (await (await browser.fetch('/hangar')).text()).length;
  const took = performance.now() - before;
  vi.restoreAllMocks();
  console.info(`hangar with 5000 fitted ships: ${Math.round(took)} ms, ${Math.round(size / 1024)} KB`);
  expect(took).toBeLessThan(1500);
  // Four hundred cards with six ships each, and two links for each of them. Compressed it is a fraction of it.
  expect(size).toBeLessThan(3_000_000);
}, 120_000);

test('the migration keeps what is there and makes it due', async () => {
  const [empty, dir] = [await testDatabase('template1'), await mkdtemp(join(tmpdir(), 'fitsune-migrations-'))];
  const source = 'src/lib/server/migrations';
  try {
    for (const name of (await readdir(source)).filter((one) => one < '031')) await cp(join(source, name), join(dir, name));
    await migrate(empty.sql, dir);
    const [row] = await empty.sql`insert into account default values returning id`;
    await empty.sql`insert into character (id, account_id, name, owner_hash) values (1, ${row!.id}, 'Pilot', 'o')`;
    await empty.sql`insert into character_data (character_id, kind, data, expires_at) values (1, 'assets', '{}', now() + interval '1 hour'), (1, 'skills', '{}', now() + interval '1 hour')`;
    await empty.sql`insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity) values (1, 587, 'station:1', false, false, true, 1)`;
    await empty.sql`insert into place_name (character_id, kind, place, name) values (1, 'assets', 'station:1', 'Depot'), (1, 'assets', 'structure:2', null)`;
    expect(await migrate(empty.sql)).toEqual(['031_own_ships.sql', '032_listed_fits.sql', '033_abyss_bases.sql', '040_access.sql', '041_ai_language.sql', '042_room_bans.sql', '043_corporation_members.sql', '044_refits.sql', '045_ai_refusals.sql', '046_doctrine_refits.sql']);
    expect([...(await empty.sql`select kind, expires_at <= now() as due from character_data order by kind`)]).toEqual([{ kind: 'assets', due: true }, { kind: 'skills', due: false }]);
    expect(await empty.sql`select from asset`).toHaveLength(1);
    // The name stays until EVE has said the system. A refusal is not asked for again.
    expect([...(await empty.sql`select name, system_id, asked_at < now() - interval '30 days' as due from place_name order by place`)]).toEqual([{ name: 'Depot', system_id: null, due: true }, { name: null, system_id: null, due: false }]);
  } finally {
    await empty.drop();
    await rm(dir, { recursive: true, force: true });
  }
});
