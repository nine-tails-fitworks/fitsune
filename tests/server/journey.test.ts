import { afterAll, beforeAll, expect, test } from 'vitest';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER, shownValue } from '../helpers.ts';
import { contents, testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { answerEve, startApp, type App } from './harness.ts';

const MARA = 90000001;
const NEULING = 90000003;
const NOTICE = 'EVE-Attrappe';

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let app: App;
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  app = await startApp({ DATABASE_URL: database.url, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, DATA_DIR: data.dir });
});
afterAll(async () => {
  await app?.stop();
  await database?.drop();
  await eve?.stop();
  await data?.remove();
});

test('from the first login to the deleted account', async () => {
  const browser = app.client();
  const post = (path: string, fields: [string, string | number][] = []) =>
    browser.fetch(path, { method: 'POST', body: new URLSearchParams(fields.map(([name, value]) => [name, String(value)])) });
  const page = async (path: string) => {
    const response = await browser.fetch(path);
    expect(response.status, path).toBe(200);
    const html = await response.text();
    expect(html, path).toContain(NOTICE);
    return html;
  };
  /** Follows a redirect to the fake EVE and back. */
  const throughEve = async (response: Response, characterId: number) => {
    expect(response.status).toBe(303);
    const back = await browser.fetch(await answerEve(response.headers.get('location')!, characterId));
    expect(back.status).toBe(303);
  };

  await page('/');
  expect((await browser.fetch(await browser.callbackFor(NEULING))).status).toBe(303);
  expect(await page('/')).toContain('Angemeldet als</span> Neuling Testpilot');

  await throughEve(await post('/crew?/link'), MARA);
  expect(await (await post('/crew?/refresh')).text()).toContain('so aktuell, wie EVE sie herausgibt');

  const created = await post('/fits?/create', [['text', RIFTER]]);
  expect(created.status).toBe(303);
  const fit = created.headers.get('location')!;
  const [untrained, alt] = [await page(`${fit}?pilot=none`), await page(`${fit}?pilot=${MARA}`)];
  expect(alt).toContain('Skills: Mara Testpilot, Stand');
  for (const label of ['CPU', 'Powergrid', 'DPS']) expect(shownValue(alt, label), label).not.toBe(shownValue(untrained, label));

  const saved = await post(`${fit}?/details`, [['name', 'Reise-Rifter'], ['note', 'Notiz'], ['tags', 'pvp']]);
  expect(await saved.text()).toContain('gespeichert');

  const exported = await (await browser.fetch('/konto/export')).text();
  for (const part of ['Reise-Rifter', 'Neuling Testpilot', 'Mara Testpilot']) expect(exported).toContain(part);

  const preview = await (await post(`${fit}?/preview`, [['character', MARA]])).text();
  const confirmation = /name="confirmation" value="([^"]+)"/.exec(preview)![1]!;
  const written = await post(`${fit}?/write`, [['character', MARA], ['confirmation', confirmation], ['confirmed', 'yes']]);
  expect(written.status).toBe(303);
  expect(eve.characters.find((c) => c.id === MARA)!.fittings.map((f) => f.name)).toEqual(['Reise-Rifter']);

  expect(await (await post('/crew?/unlink', [['character', MARA]])).text()).toContain('Der Charakter ist gelöst.');
  expect(await (await post('/konto?/delete', [['name', 'Neuling Testpilot']])).text()).toContain('Dein Konto ist gelöscht.');

  // The server prints no address with its query, which can carry a login code.
  expect(app.stdout() + app.stderr()).not.toMatch(/code=|state=/);

  // migration is the schema's own bookkeeping.
  const { security_event: events, migration: _, ...rest } = await contents(database.sql);
  expect(Object.keys(rest).filter((table) => rest[table]!.length > 0)).toEqual([]);
  expect(Object.keys(rest).length).toBeGreaterThan(5);
  expect(events!.length).toBeGreaterThan(0);
});

test('an app that talks to the real EVE never shows the notice of the fake one', async () => {
  const real = await startApp({ ORIGIN: 'https://fitsune.invalid', AI_URL: undefined });
  try {
    for (const path of ['/', '/nirgendwo']) expect(await (await real.client().fetch(path)).text(), path).not.toContain(NOTICE);
  } finally {
    await real.stop();
  }
});

test('an EVE that is not the one of CCP is named, also with https', async () => {
  const other = await startApp({ EVE_SSO_URL: 'https://127.0.0.1:1' });
  try {
    expect(await (await other.client().fetch('/')).text()).toContain(NOTICE);
  } finally {
    await other.stop();
  }
});

test('the error page shows the notice too', async () => {
  const response = await app.client().fetch('/nirgendwo');
  expect(response.status).toBe(404);
  expect(await response.text()).toContain(NOTICE);
});
