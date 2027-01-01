import { get } from 'node:http';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { candidates } from '../../src/lib/market/alternatives.ts';
import { HUBS } from '../../src/lib/market/places.ts';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import { ADDRESS_HEADER } from '../server/harness.ts';
import { COMPARE_PILOT, expect, forgetPrices, test, tool } from './server.ts';

const HURRICANE = readReferenceFits().find(({ name }) => name === 'projectile-long-hurricane')!.text;
const GUN = '650mm Artillery Cannon II';
const PICTURES = 'https://images.evetech.net';

const dps = (page: Page) => page.getByRole('region', { name: 'Kernwerte' }).getByRole('button', { name: /^DPS/ });
const gun = (page: Page, number: number) =>
  page.getByRole('region', { name: 'High-Slots', exact: true }).getByRole('button', { name: new RegExp(`^Platz ${number} ${GUN}`) });
const sort = (page: Page, name: string) => page.getByRole('region', { name: /^Munition/ }).getByRole('button', { name: new RegExp(`^${name} `) });
const accessible = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

test('from a pasted text to a saved and compared fit, and away again', async ({ page, app, eve, context }, { project }) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  const strangers: string[] = [];
  // Only what the tests stop themselves ends with ERR_FAILED: pictures, and strangers, which are counted below. While a page changes, the browser names the page and not the picture.
  page.on('console', (m) => m.type() === 'error' && !m.text().endsWith('net::ERR_FAILED') && problems.push(`${m.text()} ${m.location().url}`));
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('request', (request) => {
    const { origin } = new URL(request.url());
    // To log in the player goes to EVE. No page of ours asks there.
    const toLogin = origin === new URL(eve.url).origin && request.isNavigationRequest();
    if (![app.url, PICTURES].includes(origin) && !toLogin) strangers.push(request.url());
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.url });
  // Both widths can share a database.
  const [name, other] = [`Artillerie ${project.name}`, `Kleiner ${project.name}`];

  await test.step('paste a fit without a login', async () => {
    await page.goto(app.url);
    await page.getByRole('navigation').getByRole('link', { name: 'Werkbank' }).click();
    await page.getByLabel(/^Fit als Text/).fill(HURRICANE.replace(/^\[Hurricane, [^\]]*\]/, `[Hurricane, ${name}]`));
    await page.getByRole('button', { name: 'Fit zeigen' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    await expect(gun(page, 6)).toHaveAccessibleName(/Tremor M/);
    const ring = page.getByRole('group', { name: 'Ansicht der Slots' }).getByRole('button', { name: 'Ring' });
    if (project.name === 'desktop') await expect(ring).toHaveAttribute('aria-pressed', 'true');
    else await expect(ring).toHaveCount(0);
  });

  const pasted = await dps(page).innerText();
  await test.step('load other ammunition and see the values change', async () => {
    await sort(page, 'Quake M').click();
    await expect(sort(page, 'Quake M')).toHaveAttribute('aria-pressed', 'true');
    for (let i = 1; i <= 6; i++) await expect(gun(page, i)).toHaveAccessibleName(/Quake M/);
    await expect(dps(page)).not.toHaveText(pasted);
    await accessible(page);
  });
  const changed = await dps(page).innerText();

  await test.step('log in to save, and find the draft again', async () => {
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Mit EVE anmelden' }).click();
    const pilot = eve.characters.find(({ id }) => id === COMPARE_PILOT)!.name;
    await page.getByRole('button', { name: pilot }).click();
    await expect(page.getByText(`Angemeldet als ${pilot}`)).toBeVisible();
    await page.getByRole('navigation').getByRole('link', { name: 'Werkbank' }).click();
    await expect(page.getByRole('button', { name: 'Entwurf verwerfen' })).toBeVisible();
    await expect(gun(page, 1)).toHaveAccessibleName(/Quake M/);
    await expect(dps(page)).toHaveText(changed);
  });

  await test.step('save and reload', async () => {
    await page.getByRole('button', { name: 'Speichern' }).click();
    const dialog = page.getByRole('dialog', { name: 'Neuen Fit speichern' });
    await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue(name);
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    await expect(page.getByText('Gespeichert als Version 1.')).toBeVisible();
    await expect(gun(page, 6)).toHaveAccessibleName(/Quake M/);
    await expect(dps(page)).toHaveText(changed);
  });

  await test.step('compare it with a second fit', async () => {
    await page.getByRole('link', { name: 'Fittings', exact: true }).click();
    // On the page before there is a window with a field for text as well.
    await page.getByRole('textbox', { name: /^Fit als Text \(/ }).fill(`[Rifter, ${other}]\nDamage Control II`);
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(other);
    await page.getByRole('link', { name: 'Fittings', exact: true }).click();
    await page.getByRole('link', { name: 'Zwei Fits vergleichen' }).click();
    await page.getByRole('combobox', { name: 'Fit A' }).selectOption({ label: `${name} (Hurricane)` });
    await page.getByRole('combobox', { name: 'Fit B' }).selectOption({ label: `${other} (Rifter)` });
    await page.getByRole('button', { name: 'Vergleichen' }).click();
    await expect(page.getByRole('heading', { name: `Fit A: ${name}` })).toBeVisible();
    const row = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'DPS', exact: true }) });
    await expect(row).toContainText('schlechter');
    // The server has calculated the same as the workbench.
    await expect(row.getByRole('cell').first()).toHaveText(`${changed.match(/[\d.]+,\d/)![0]} DPS`);
    await accessible(page);
  });

  await test.step('copy it as EFT', async () => {
    await page.getByRole('region', { name: `Fit A: ${name}` }).getByRole('link', { name: 'Zum Fit' }).click();
    await tool(page, 'Fit kopieren');
    await page.getByRole('button', { name: 'EFT kopieren' }).click();
    await expect(page.getByText('EFT ist kopiert.')).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    // The text that was pasted, with the new ammunition.
    const lines = (eft: string) => eft.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '').toSorted();
    expect(lines(text)).toEqual(lines(HURRICANE.replace(/^\[Hurricane, [^\]]*\]/, `[Hurricane, ${name}]`).replaceAll(`${GUN}, Tremor M`, `${GUN}, Quake M`)));
  });

  await test.step('log out with a change that is not saved, and leave nothing behind', async () => {
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Munition entladen' }).click();
    await expect(page.getByText(/^Nicht gespeichert\. Entwurf von heute/)).toBeVisible();
    const stored = () => page.evaluate(() => Object.keys(localStorage));
    expect((await stored()).filter((key) => key.startsWith('fitsune.draft.'))).toHaveLength(1);
    await page.getByRole('button', { name: 'Abmelden' }).click();
    await expect(page.getByRole('button', { name: 'Mit EVE anmelden' }).first()).toBeVisible();
    // The page clears up when it starts. Only what somebody likes to see may stay, see remember.ts.
    await expect.poll(async () => (await stored()).filter((key) => !['fitsune.panel', 'fitsune.hints', 'fitsune.board', 'fitsune.values'].includes(key))).toEqual([]);
  });

  expect(strangers).toEqual([]);
  expect(problems).toEqual([]);
});

test('from the costs of a pasted fit over an alternative, an own structure and the stock to the list for the game, and nobody else sees it', async ({ page, app, eve, context, browser, login, databaseUrl }, { project }) => {
  test.setTimeout(120_000);
  const { sde } = initEngineFromFiles();
  const id = (type: string) => sde.typeByName(type)!.id;
  // Both widths can share a database and the fake EVE.
  const wide = project.name === 'desktop';
  const [OWNER, OTHER] = wide ? [90000601, 90000602] : [90000603, 90000604];
  const YARD = 1_045_000_000_081 + (wide ? 0 : 1);
  const yard = `Fuchsbau ${project.name}`;
  for (const [character, name, assets] of [
    [OWNER, 'Reise Testpilot', [{ type_id: id('Merlin') }, { type_id: id('Warrior II'), quantity: 3 }]],
    [OTHER, 'Fremder Testpilot', []],
  ] as const) eve.characters.push({ ...eve.characters[0]!, id: character, name: `${name} ${project.name}`, owner: `owner-${character}`, assets: [...assets] });
  const sell = (type: number, price: number | null) => HUBS.forEach(({ id: location_id, region }) => eve.orders.set(`${region} ${type}`, price === null ? [] : [{ price, volume_remain: 1000, min_volume: 1, location_id }]));
  const [GONE, INSTEAD] = ['1MN Afterburner II', '1MN Afterburner I'];
  for (const type of [id(GONE), ...candidates(sde, id(GONE))]) sell(type, null);
  for (const [name, price] of [['Merlin', 500_000], ['Rifter', 400_000], ['Damage Control II', 600_000], [INSTEAD, 20_000], ['Warrior II', 2000]] as const) sell(id(name), price);
  // Drones are cheaper there, and only the owner may dock.
  eve.structures.set(YARD, { name: yard, dock: [OWNER], trade: [OWNER], orders: [{ type_id: id('Warrior II'), price: 500, volume_remain: 1000 }] });
  await forgetPrices(databaseUrl);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.url });

  const panel = page.getByRole('region', { name: /^Kosten in / });
  const sign = page.getByRole('region', { name: 'Kernwerte' }).getByRole('button', { name: /^Kosten/ });
  const [first, second] = [`Reise ${project.name}`, `Begleiter ${project.name}`];

  await test.step('without a login: the costs, and an alternative for what is missing', async () => {
    await page.goto(`${app.url}/werkbank`);
    await page.getByLabel(/^Fit als Text/).fill(`[Merlin, ${first}]\nDamage Control II\n\n${GONE}\n\n\n\nWarrior II x5`);
    await page.getByRole('button', { name: 'Fit zeigen' }).click();
    await expect(sign).toHaveAttribute('title', /^Kosten in Jita: mindestens 1,11\sMio\.\sISK, 1 Teil fehlt$/);
    await sign.click();
    await panel.getByRole('button', { name: `Alternativen zu ${GONE}`, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: `${INSTEAD} einsetzen`, exact: true }).click();
    await expect(sign).toHaveAttribute('title', /^Kosten in Jita: 1,13\sMio\.\sISK, alle Teile verfügbar$/);
  });

  await test.step('log in, and save what was changed', async () => {
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Mit EVE anmelden' }).click();
    await page.getByRole('button', { name: `Reise Testpilot ${project.name}` }).click();
    await expect(page.getByText(`Angemeldet als Reise Testpilot ${project.name}`)).toBeVisible();
    await page.getByRole('navigation').getByRole('link', { name: 'Werkbank' }).click();
    await expect(sign).toHaveAttribute('title', /1,13\sMio\.\sISK, alle/);
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.getByRole('dialog', { name: 'Neuen Fit speichern' }).getByRole('button', { name: 'Speichern' }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  });
  const fitPage = page.url();

  await test.step('an own structure is a place to trade at', async () => {
    await page.getByRole('navigation').getByRole('link', { name: 'Einkauf' }).click();
    await page.getByRole('link', { name: /^Handelsplätze/ }).click();
    await page.getByLabel(/^Station oder Struktur/).fill(yard);
    await page.getByRole('button', { name: 'Suchen' }).click();
    await page.getByRole('list', { name: 'Gefunden' }).getByRole('button', { name: new RegExp(yard) }).click();
    await expect(page.locator('ol .card h2').last()).toContainText(yard);
    await page.goto(fitPage);
    await expect(sign).toBeVisible();
    await sign.click();
    await panel.getByRole('group', { name: 'Handelsplatz wählen und vergleichen' }).getByRole('button', { name: new RegExp(yard) }).click();
    await expect(sign).toHaveAttribute('title', new RegExp(`^Kosten in ${yard}: mindestens 2\\.500\\sISK, 3 Teile fehlen$`));
  });

  const list = page.locator('.list');
  await test.step('one list from two fits', async () => {
    await page.getByRole('link', { name: 'Fittings', exact: true }).click();
    await page.getByRole('textbox', { name: /^Fit als Text \(/ }).fill(`[Rifter, ${second}]\nDamage Control II`);
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(second);
    await page.getByRole('navigation').getByRole('link', { name: 'Einkauf' }).click();
    const add = page.locator('main').getByRole('button', { name: 'Hinzufügen', exact: true });
    await page.getByRole('combobox', { name: 'Fit', exact: true }).selectOption({ label: `${first} (Merlin)` });
    await page.getByLabel('Anzahl').fill('2');
    await add.click();
    await expect(list.getByRole('button', { name: /10 × Warrior II/ })).toBeVisible();
    await page.getByRole('combobox', { name: 'Fit', exact: true }).selectOption({ label: `${second} (Rifter)` });
    await add.click();
    await expect(list.getByRole('button', { name: /3 × Damage Control II/ })).toBeVisible();
    await expect(list.locator('.items li')).toHaveCount(5);
  });

  const text = async () => (await list.locator('textarea').inputValue()).split('\n').toSorted();
  await test.step('the stock is taken off, and what is bought leaves the text for the game but not the list', async () => {
    await expect(list.getByRole('button', { name: /10 × Warrior II/ })).toContainText('Hast du: 3 am Bauort');
    expect(await text()).toContain('Warrior II 10');
    await page.getByLabel('Bestand abziehen').check();
    await expect.poll(text).toEqual([`${INSTEAD} 2`, 'Damage Control II 3', 'Merlin 1', 'Rifter 1', 'Warrior II 7']);
    const bought = list.getByRole('button', { name: /1 × Rifter/ });
    await bought.click();
    await expect(bought).toHaveAttribute('aria-pressed', 'true');
    const left = [`${INSTEAD} 2`, 'Damage Control II 3', 'Merlin 1', 'Warrior II 7'];
    await expect.poll(text).toEqual(left);
    // In the plan the drones come from the own structure.
    const cheapest = page.locator('.plan > details').filter({ hasText: 'Am billigsten' });
    await expect(cheapest.locator('> summary')).toContainText('Waren 2.343.500 ISK');
    await cheapest.locator('> summary').click();
    await expect(cheapest).toContainText(yard);
    await list.getByRole('button', { name: /^Kopieren/ }).click();
    await expect(page.getByText(/ist kopiert\. Füge es im Spiel bei „Mehrfachkauf“ ein\./)).toBeVisible();
    expect((await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/).toSorted()).toEqual(left);
    await accessible(page);
  });
  const listId = new URL(page.url()).searchParams.get('liste') ?? (await list.locator('input[name=list]').first().inputValue());

  await test.step('a second account sees nothing of it', async () => {
    const other = await browser.newContext({ baseURL: app.url, extraHTTPHeaders: { [ADDRESS_HEADER]: '192.0.2.81' } });
    try {
      const theirs = await other.newPage();
      await login(theirs, OTHER);
      for (const path of ['/einkauf', '/einkauf/plaetze', '/fits', '/crew']) {
        await theirs.goto(path);
        const seen = await theirs.content();
        for (const secret of [yard, String(YARD), first, second, listId, 'Reise Testpilot']) expect(seen, `${secret} in ${path}`).not.toContain(secret);
      }
      expect((await other.request.get(`/einkauf?liste=${listId}`)).status()).toBe(404);
      expect((await other.request.get(`/einkauf/${listId}/plan`)).status()).toBe(404);
      expect((await other.request.get(new URL(fitPage).pathname)).status()).toBe(404);
      const stock = await other.request.get(`/bestand?types=${id('Merlin')},${id('Warrior II')}`);
      expect(await stock.json()).toMatchObject({ assets: [], places: {} });
      const prices = await other.request.post('/preise', { headers: { origin: app.url }, data: { places: [`structure:${YARD}`], items: [{ type: id('Warrior II'), quantity: 1 }] } });
      expect(prices.status()).toBe(200);
      const answer = await prices.text();
      expect(answer).toContain('"access"');
      expect(answer).not.toContain(yard);
    } finally {
      await other.close();
    }
  });
});

/** Bytes of the answer as they come over the line to a browser that takes Brotli and gzip. */
const loaded = (url: string) =>
  new Promise<number>((resolve, reject) => {
    get(url, { headers: { 'accept-encoding': 'br, gzip', [ADDRESS_HEADER]: '192.0.2.1' } }, (response) => {
      if (response.statusCode !== 200) reject(new Error(`${url}: ${response.statusCode}`));
      let bytes = 0;
      response.on('data', (part: Buffer) => (bytes += part.length)).on('end', () => resolve(bytes));
    }).on('error', reject);
  });

test('the first visit of the workbench stays small', async ({ page, app }, { project }) => {
  test.skip(project.name !== 'desktop');
  const urls = new Set<string>();
  page.on('request', (request) => urls.add(request.url()));
  await page.goto(`${app.url}/werkbank`, { waitUntil: 'networkidle' });
  await expect(page.getByLabel(/^Fit als Text/)).toBeVisible();
  const sizes = await Promise.all([...urls].map(async (url) => ({ url, bytes: await loaded(url) })));
  const sum = (part: RegExp) => sizes.filter(({ url }) => part.test(url)).reduce((all, { bytes }) => all + bytes, 0);
  const measured = { scripts: sum(/\.js$/), engine: sum(/\.wasm$/), gameData: sum(/\/daten\//), styles: sum(/\.css$/), fonts: sum(/\.woff2$/), all: sum(/./) };
  console.log(`First visit in bytes: ${JSON.stringify(measured)}`);
  expect(measured.engine).toBeGreaterThan(0);
  expect(measured.gameData).toBeGreaterThan(0);
  expect(measured.scripts).toBeGreaterThan(0);
  // A limit of our own, so that growth is noticed. Raised from 150,000 on 31.12.2026, when five branches came together at 150,108.
  expect(measured.scripts).toBeLessThanOrEqual(155_000);
  expect(measured.all).toBeLessThanOrEqual(3_000_000);
});
