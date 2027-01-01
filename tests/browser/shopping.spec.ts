import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import postgres from 'postgres';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { expect, forgetPrices, test } from './server.ts';

// Characters of their own, because the lists stay with the account.
const BUYERS = [90000061, 90000062, 90000063, 90000064, 90000068] as const;
const [RIFTER, TRITANIUM, WARRIOR] = [587, 34, 2488];
/** So many parts that their lists have filters. */
const FILLERS = ['Pyerite', 'Mexallon', 'Isogen', 'Nocxium', 'Zydrine', 'Megacyte', 'Morphite', 'Hobgoblin II', 'Hammerhead II', 'Damage Control II'];
const { sde } = initEngineFromFiles();
const PLACES = { Jita: [10000002, 60003760], Amarr: [10000043, 60008494], Dodixie: [10000032, 60011866], Rens: [10000030, 60004588], Hek: [10000042, 60005686] } as const;

test.beforeEach(async ({ eve, databaseUrl }) => {
  for (const [i, id] of BUYERS.entries()) {
    if (!eve.characters.some((c) => c.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name: `Einkauf ${i + 1} Testpilot`, owner: `owner-buyer-${i}` });
  }
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`delete from shopping_list`;
  await sql`delete from market_place`;
  await sql.end();
  await forgetPrices(databaseUrl);
  // Ships are cheaper in Jita, drones in Amarr, and nobody has enough minerals.
  for (const [name, [region, station]] of Object.entries(PLACES)) {
    const sell = (type: number, price: number, volume_remain: number) => eve.orders.set(`${region} ${type}`, volume_remain === 0 ? [] : [{ price, volume_remain, min_volume: 1, location_id: station }]);
    sell(RIFTER, name === 'Jita' ? 500_000 : 700_000, 10);
    sell(WARRIOR, name === 'Amarr' ? 900 : 1500, 100);
    sell(TRITANIUM, 5, name === 'Jita' ? 600 : 0);
  }
});

const variant = (page: Page, name: string) => page.locator('.plan > details').filter({ hasText: name });
const paste = async (page: Page, text: string) => {
  await page.getByLabel(/^Text aus dem Spiel/).fill(text);
  await page.locator('main').getByRole('button', { name: 'Hinzufügen', exact: true }).click();
};
async function check(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const target of await page.locator('main button, main select, main input:not([type=hidden], [type=checkbox]), main summary, main nav a').all()) {
    if (await target.isVisible()) expect.soft((await target.boundingBox())!.height, await target.innerText()).toBeGreaterThanOrEqual(44);
  }
}

test('a pasted list gets three plans by itself, and what is ticked off leaves them', async ({ page, app, login, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await login(page, BUYERS[0]);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Räuber]\n\nWarrior II x2');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await page.getByRole('navigation').getByRole('link', { name: 'Einkauf' }).click();
  await page.waitForURL(`${app.url}/einkauf`);
  // Not before: the fittings have pictures, which no test gets.
  const problems: string[] = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  await expect(page.getByLabel('Mit Implantaten und Boostern (gilt nur für den gewählten Fit)')).toBeVisible();
  await page.locator('[name=fit]').selectOption({ index: 1 });
  await check(page);
  await paste(page, 'Rifter\nWarrior II x3\nTritanium\t1.000\nBlödsinn 7');
  await expect(page.getByRole('status').first()).toContainText('Eine Zeile kennt Fitsune nicht');
  await expect(page.getByLabel(/^Text aus dem Spiel/)).toHaveValue('Blödsinn 7');
  // It is on the list now, and a second click must not bring it again.
  await expect(page.locator('[name=fit]')).toHaveValue('');

  const cheapest = variant(page, 'Am billigsten');
  await expect(cheapest.locator('> summary')).toContainText('Waren 1.007.500 ISK');
  await expect(cheapest.locator('> summary')).toContainText('2 Orte');
  await expect(cheapest.locator('> summary')).toContainText('1 Teil fehlt');
  await expect(cheapest).toContainText('Nirgends zu haben: 400 × Tritanium');
  await expect(variant(page, 'Alles an einem Ort: Jita').locator('> summary')).toContainText('Waren 1.010.500 ISK');
  await expect(variant(page, 'Vor Ort zuerst')).toHaveCount(1);
  await cheapest.locator('> summary').click();
  await check(page);
  // Each list of a place is sorted by its heads.
  const jita = cheapest.getByRole('table').filter({ hasText: 'Rifter' });
  await jita.getByRole('button', { name: 'ISK' }).click();
  await expect(jita.locator('tbody th')).toHaveText(['Rifter', 'Tritanium']);
  await jita.getByRole('button', { name: 'ISK' }).click();
  await expect(jita.locator('tbody th')).toHaveText(['Tritanium', 'Rifter']);
  await expect(jita.getByRole('columnheader', { name: 'ISK' })).toHaveAttribute('aria-sort', 'ascending');
  if (process.env['SHOTS']) {
    const before = page.viewportSize()!;
    const width = test.info().project.name === 'phone' ? 360 : 1366;
    await page.setViewportSize({ width, height: width === 360 ? 800 : 650 });
    await jita.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env['SHOTS']}/einkauf-${width}.png` });
    await page.setViewportSize(before);
  }

  await cheapest.getByRole('button', { name: /^Kopieren.*Amarr/ }).click();
  await expect(page.getByText(/^Der Einkauf in Amarr ist kopiert/)).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Warrior II 5');

  const minerals = page.getByRole('button', { name: /1\.000 × Tritanium/ });
  await minerals.focus();
  await page.keyboard.press('Enter');
  await expect(minerals).toHaveAttribute('aria-pressed', 'true');
  await expect(minerals).toBeFocused();
  await expect(cheapest.locator('> summary')).toContainText('Waren 1.004.500 ISK');
  await expect(cheapest.locator('> summary')).toContainText('alles zu haben');
  await check(page);
  expect(problems).toEqual([]);
});

test.describe('far away', () => {
  test.use({ timezoneId: 'Pacific/Kiritimati' });
  test('times are those of the clock of the player', async ({ page, app, login }) => {
    const shown = () => new Date().toLocaleDateString('de-DE', { dateStyle: 'medium', timeZone: 'Pacific/Kiritimati' });
    await login(page, BUYERS[1]);
    await page.goto(`${app.url}/einkauf`);
    await paste(page, 'Rifter');
    await expect(page.locator('#list')).toHaveText(new RegExp(`^Liste vom ${shown()}, \\d\\d:\\d\\d$`));
    await expect(page.getByLabel('Handelsplätze in deiner Reihenfolge')).toContainText(`Preise vom ${shown()}`);
    await expect(page.locator('main')).not.toContainText('UTC');
    for (const path of ['/crew', '/konto']) {
      await page.goto(`${app.url}${path}`);
      await expect(page.locator('main')).toContainText(shown());
      await expect(page.locator('main')).not.toContainText('UTC');
    }
    await page.goto(`${app.url}/fits`);
    await page.getByLabel(/^Fit als Text/).fill('[Rifter, Uhr]');
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    await expect(page.locator('body')).toContainText(shown());
    await expect(page.locator('body')).not.toContainText('UTC');
    await page.goto(`${app.url}/fits`);
    await expect(page.locator('main')).toContainText(shown());
    await expect(page.locator('body')).not.toContainText('UTC');
  });
});

test('without prices no plan looks complete, and asking again brings them', async ({ page, app, login }) => {
  await login(page, BUYERS[1]);
  await page.goto(`${app.url}/einkauf`);
  // Not from EVE itself: the server would leave it alone for a minute, also in the tests after this one.
  const nothing = { stops: [], goods: 0, haul: 0, volume: 0, missing: [], unknown: [RIFTER, WARRIOR], noVolume: [] };
  const places = Object.values(PLACES).map(([, id]) => ({ id: `station:${id}`, at: null, pending: false, why: 'eve', unknown: 2, old: 0 }));
  await page.route('**/einkauf/*/plan', (route) => route.fulfill({ json: { places, pending: false, unpacked: [], noVolume: [], plans: { one: nothing, cheapest: nothing, local: nothing } } }));
  await paste(page, 'Rifter\nWarrior II 5');
  const cheapest = variant(page, 'Am billigsten');
  await expect(cheapest.locator('> summary')).toContainText('2 Teile ohne Preis');
  await expect(cheapest.locator('> summary')).toContainText('kein Preis');
  await expect(page.getByText('Der Plan ist vorläufig:')).toBeVisible();
  await expect(page.getByText('alles zu haben')).toHaveCount(0);
  await expect(page.locator('.plan')).not.toContainText(/fehlt dort|nirgends|\d ISK\b(?! je)/i);
  await check(page);
  await page.unroute('**/einkauf/*/plan');
  await page.getByRole('button', { name: 'Preise neu laden' }).click();
  await expect(cheapest.locator('> summary')).toContainText('Waren 504.500 ISK');
  await expect(page.getByText('Der Plan ist vorläufig:')).toHaveCount(0);

  // The form is empty again and stays with this list, also when a line has to be corrected.
  const target = page.getByLabel('Auf die Liste').locator('option:checked');
  await expect(page.getByLabel(/^Text aus dem Spiel/)).toHaveValue('');
  await expect(target).toHaveText(/^Liste vom/);
  await paste(page, 'Warrior II 1\nBlödsinn');
  await expect(page.getByLabel(/^Text aus dem Spiel/)).toHaveValue('Blödsinn');
  await expect(target).toHaveText(/^Liste vom/);
  await expect(page.getByRole('button', { name: '6 × Warrior II' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Deine Listen' }).getByRole('link')).toHaveCount(1);
});

test('a filter belongs to its own table', async ({ page, app, eve, login }) => {
  const parts = ['Rifter', 'Warrior II', 'Tritanium', ...FILLERS];
  for (const name of FILLERS) eve.orders.set(`${PLACES.Jita[0]} ${sde.typeByName(name)!.id}`, [{ price: 10, volume_remain: 100, min_volume: 1, location_id: PLACES.Jita[1] }]);
  await login(page, BUYERS[3]);
  await page.goto(`${app.url}/einkauf`);
  await paste(page, parts.join('\n'));
  const [one, near] = [variant(page, 'Alles an einem Ort: Jita'), variant(page, 'Am billigsten')];
  await expect(one.locator('> summary')).toContainText('alles zu haben');
  for (const each of [one, near]) await each.locator('> summary').click();
  const [first, second] = [one.getByRole('table'), near.getByRole('table').filter({ hasText: 'Tritanium' })];
  const before = await second.locator('tbody tr').count();
  expect(before).toBeGreaterThan(10);
  await first.getByRole('button', { name: 'Teil filtern' }).click();
  await page.getByRole('textbox', { name: 'enthält' }).fill('rifter');
  await expect(first.locator('tbody th')).toHaveText(['Rifter']);
  await expect(second.locator('tbody tr')).toHaveCount(before);
});

test('a double click adds once', async ({ page, app, login }) => {
  await login(page, BUYERS[3]);
  await page.goto(`${app.url}/einkauf`);
  const button = page.locator('main').getByRole('button', { name: 'Hinzufügen', exact: true });
  await page.getByLabel(/^Text aus dem Spiel/).fill('Rifter 2');
  await button.dblclick();
  await expect(page.getByRole('button', { name: '2 × Rifter' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Deine Listen' }).getByRole('link')).toHaveCount(1);
  await page.getByLabel(/^Text aus dem Spiel/).fill('Rifter 3');
  await button.dblclick();
  await expect(page.getByRole('button', { name: '5 × Rifter' })).toBeVisible();
  // The block ends with the answer.
  await page.getByLabel(/^Text aus dem Spiel/).fill('Rifter');
  await button.click();
  await expect(page.getByRole('button', { name: '6 × Rifter' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: '6 × Rifter' })).toBeVisible();
});

test('quick clicks one after another tick off each item, and nothing moves meanwhile', async ({ page, app, eve, login }) => {
  await page.setViewportSize({ width: 1366, height: 950 });
  // Some of it is owned, and the line about it may not go with the tick.
  const owned = [519, 2048];
  eve.characters.find(({ id }) => id === BUYERS[2])!.assets = owned.map((type_id) => ({ type_id, quantity: 1 }));
  await login(page, BUYERS[2]);
  await page.goto(`${app.url}/einkauf`);
  const names = ['Gyrostabilizer II', 'Small Armor Repairer II', 'Damage Control II', 'Warp Scrambler II', 'Tracking Enhancer II', 'Stasis Webifier II', 'Nanite Repair Paste', 'Republic Fleet EMP S', 'Small Energy Nosferatu II', '1MN Afterburner II'];
  await paste(page, names.join('\n'));
  const items = page.locator('.items button');
  await expect(items).toHaveCount(names.length);
  await expect(page.locator('.items small')).toHaveCount(owned.length);
  // The answers come in another order than the clicks.
  let answers = 0;
  await page.route(/\/tick$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, [300, 20, 150][answers++ % 3]));
    await route.continue();
  });
  const boxes = await Promise.all((await items.all()).map(async (item) => (await item.boundingBox())!));
  for (const { x, y, width, height } of boxes) {
    await page.mouse.click(x + width / 2, y + height - 6);
    await page.waitForTimeout(70);
  }
  await expect(page.locator('.items [aria-pressed=true]')).toHaveCount(names.length);
  expect(await Promise.all((await items.all()).map((item) => item.boundingBox()))).toEqual(boxes);
  await page.reload();
  await expect(page.locator('.items [aria-pressed=true]')).toHaveCount(names.length);
});

test('a list is renamed, a quantity changed and an item removed', async ({ page, app, login }) => {
  await login(page, BUYERS[3]);
  await page.goto(`${app.url}/einkauf`);
  await paste(page, 'Rifter\nWarrior II 5');
  await page.getByText('Liste bearbeiten').click();
  await page.getByLabel('Name', { exact: true }).fill('Für Freitag');
  await page.getByRole('button', { name: 'Umbenennen' }).click();
  await expect(page.getByRole('heading', { name: 'Für Freitag' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Warrior II' }).fill('1.200');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '1.200 × Warrior II' })).toBeVisible();
  await check(page);
  const remove = page.getByRole('button', { name: /^Entfernen ?: Rifter/ });
  await remove.dblclick();
  await expect(remove).toHaveCount(0);
  await expect(page.getByText('Liste bearbeiten')).toBeFocused();
  await expect(page.getByRole('button', { name: /× Rifter/ })).toHaveCount(0);
});

test('a volume that is not known is said, and a plan it could change is not called the cheapest', async ({ page, app, login, databaseUrl }) => {
  await login(page, BUYERS[1]);
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`insert into market_place (account_id, kind, place_id, position, isk_per_m3, name, region_id)
    select account_id, 'station', x.id, x.pos, x.isk, x.name, x.region from character,
    (values (${PLACES.Amarr[1]}::bigint, 0, 0, 'Amarr', ${PLACES.Amarr[0]}::bigint), (${PLACES.Jita[1]}, 1, 100, 'Jita', ${PLACES.Jita[0]})) as x(id, pos, isk, name, region) where character.id = ${BUYERS[1]}`;
  await sql.end();
  const [amarr, jita] = [PLACES.Amarr, PLACES.Jita].map(([, id]) => `station:${id}`);
  const plan = { stops: [{ place: jita, items: [{ type: RIFTER, quantity: 1, total: 500 }, { type: WARRIOR, quantity: 1, total: 100 }] }], goods: 600, haul: 1000, volume: 10, missing: [], unknown: [], noVolume: [WARRIOR] };
  const places = [amarr, jita].map((id) => ({ id, at: null, pending: false, why: null, unknown: 0, old: 0 }));
  await page.route('**/einkauf/*/plan', (route) => route.fulfill({ json: { places, pending: false, unpacked: [RIFTER], noVolume: [WARRIOR], plans: { one: plan, cheapest: plan, local: plan } } }));
  await page.goto(`${app.url}/einkauf`);
  await paste(page, 'Rifter\nWarrior II');
  await expect(page.getByText('Für 1 Teil fehlt das Packvolumen, gerechnet ist mit dem größeren unverpackten.')).toBeVisible();
  await expect(page.getByText('Der Transport von 1 Teil ist nicht eingerechnet')).toBeVisible();
  await expect(page.getByText('Am billigsten')).toHaveCount(0);
  await expect(variant(page, 'Am günstigsten, soweit bekannt').locator('> summary')).toContainText('Transport etwa 1.000 ISK');
  await expect(variant(page, 'Vor Ort zuerst: Amarr')).toHaveCount(1);
  await check(page);
  await page.goto(`${app.url}/einkauf?liste=00000000-0000-4000-8000-000000000000`);
  await page.getByRole('link', { name: 'Zum Einkauf' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Einkauf' })).toBeVisible();
});

/** Three drones in Jita and one ship in Amarr. */
const STOCK = [{ type_id: WARRIOR, quantity: 3 }, { type_id: RIFTER, quantity: 1, location_id: 60008494 }];

test('own stock is shown, and the switch takes it off the plan and the text for the game', async ({ page, app, eve, login }) => {
  eve.characters.find(({ id }) => id === BUYERS[4])!.assets = STOCK;
  await login(page, BUYERS[4]);
  await page.goto(`${app.url}/einkauf`);
  await paste(page, 'Rifter 1\nWarrior II 5');
  await expect(page.getByRole('button', { name: /5 × Warrior II/ })).toContainText('Hast du: 3 ');
  await expect(page.locator('.list')).toContainText('1 von 2 Teilen, 1 zum Teil');
  await expect(variant(page, 'Am billigsten').locator('> summary')).toContainText('Waren 504.500 ISK');
  await check(page);
  await page.getByLabel('Bestand abziehen').check();
  await expect(page).toHaveURL(/&bestand=ab$/);
  await expect(variant(page, 'Am billigsten').locator('> summary')).toContainText('Waren 1.800 ISK');
  await expect(page.locator('.list textarea')).toHaveValue('Warrior II 2');
  await expect(page.getByLabel('Bestand abziehen')).toBeFocused();
  // Ticking something off keeps the switch.
  await page.getByRole('button', { name: /5 × Warrior II/ }).click();
  await expect(page.locator('.list')).toContainText('Du hast schon alles, was noch offen ist.');
  await expect(page.locator('.plan')).toHaveCount(0);
  await expect(page.getByLabel('Bestand abziehen')).toBeChecked();
  await check(page);
});

test('another list never shows the answer for the one before, and who still loads is said', async ({ page, app, eve, login }) => {
  eve.characters.find(({ id }) => id === BUYERS[4])!.assets = STOCK;
  await login(page, BUYERS[4]);
  await page.goto(`${app.url}/einkauf`);
  const list = page.locator('.list');
  await paste(page, 'Rifter 1');
  await expect(list).toContainText('1 von 1 Teilen');
  await page.locator('[name=target]').selectOption('');
  await page.getByLabel(/^Name der neuen Liste/).fill('B');
  const answered = page.waitForResponse(/\/bestand\?types=2488$/);
  await paste(page, 'Warrior II 5');
  await answered;
  await expect(page.locator('#list')).toHaveText('B');
  await expect(list).toContainText('0 von 1 Teilen, 1 zum Teil');
  await expect(list).toContainText('Jede Liste rechnet mit deinem ganzen Bestand.');
  await page.getByLabel('Bestand abziehen').check();
  await expect(list.locator('textarea')).toHaveValue('Warrior II 2');
  // From now on the browser gets no answer, so only what came with the page counts.
  await page.route('**/bestand?*', (route) => route.fulfill({ status: 429, body: '{}' }));
  await page.getByRole('navigation', { name: 'Deine Listen' }).getByRole('link').filter({ hasNotText: /^\s*B/ }).click();
  await expect(page.locator('#list')).not.toHaveText('B');
  await expect(list).toContainText('1 von 1 Teilen');
  await expect(list).toContainText('Neuerer Stand lädt');
  await page.getByLabel('Bestand abziehen').check();
  await expect(list).toContainText('Du hast schon alles, was noch offen ist.');
  // What came with the page is about the ticked ones too, so that no line changes its height.
  const rifter = list.getByRole('button', { name: /1 × Rifter/ });
  await rifter.click();
  await expect(rifter).toHaveAttribute('aria-pressed', 'true');
  await expect(rifter).toContainText('Hast du: 1 am Bauort');
  await rifter.click();
  await expect(rifter).toHaveAttribute('aria-pressed', 'false');

  await page.unroute('**/bestand?*');
  await page.route('**/bestand?*', (route) => route.fulfill({ json: { assets: [], places: {}, at: new Date().toISOString(), pending: true, loading: ['Alt mit allem'], without: [] } }));
  await page.reload();
  await expect(list).toContainText('Alt mit allem lädt noch');
  await check(page);
});

test('used up questions, missing parts and volumes that cost nothing are said as they are', async ({ page, app, login, databaseUrl }) => {
  await login(page, BUYERS[1]);
  const sql = postgres(databaseUrl, { max: 1 });
  const place = `station:${PLACES.Jita[1]}`;
  await sql`insert into market_place (account_id, kind, place_id, position, isk_per_m3, name, region_id)
    select account_id, 'station', ${PLACES.Jita[1]}, 0, 0, 'Jita', ${PLACES.Jita[0]} from character where id = ${BUYERS[1]}`;
  const plan = { stops: [{ place, items: [{ type: RIFTER, quantity: 1, total: 500 }] }], goods: 500, haul: 0, volume: 10, missing: [{ type: WARRIOR, quantity: 1 }], unknown: [], noVolume: [] };
  const shown = { places: [{ id: place, at: null, pending: false, why: 'limit', unknown: 1, old: 0 }], pending: false, unpacked: [RIFTER], noVolume: [], plans: { one: plan, cheapest: plan, local: plan } };
  await page.route('**/einkauf/*/plan', (route) => route.fulfill({ json: shown }));
  await page.goto(`${app.url}/einkauf`);
  await paste(page, 'Rifter\nWarrior II');
  await expect(page.getByText('Die Abfragen sind gerade aufgebraucht. In spätestens 15 Minuten geht es weiter')).toBeVisible();
  await expect(page.getByText('Ein Konto kann')).toHaveCount(0);
  await expect(page.getByLabel('Handelsplätze in deiner Reihenfolge')).toContainText('1 Preis unbekannt. Die Abfragen sind');
  // Without a haul no volume changes the plan.
  await expect(page.getByText('fehlt das Packvolumen')).toHaveCount(0);

  await sql`update market_place set isk_per_m3 = 100`;
  await sql.end();
  Object.assign(plan, { haul: 1000 });
  await page.reload();
  await expect(page.getByText('fehlt das Packvolumen')).toBeVisible();
  await expect(variant(page, 'Am billigsten').locator('.total')).toHaveText('etwa 1.500 ISK, ohne die fehlenden Teile');
  await check(page);
  // Nothing is missing, only the price is not known.
  Object.assign(plan, { missing: [], unknown: [{ type: WARRIOR, quantity: 1 }] });
  await page.reload();
  await expect(variant(page, 'Am billigsten').locator('.total')).toHaveText('etwa 1.500 ISK, ohne die Teile mit offenem Preis');
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('the same works with forms', async ({ page, app, login, databaseUrl }) => {
    await login(page, BUYERS[2]);
    await page.goto(`${app.url}/einkauf`);
    await paste(page, 'Rifter 2\nWarrior II 5');
    await expect(page).toHaveURL(/\/einkauf\?liste=[0-9a-f-]{36}$/);
    await page.getByRole('button', { name: 'Preise laden' }).click();
    await expect(variant(page, 'Am billigsten').locator('> summary')).toContainText('Waren 1.004.500 ISK');
    // What EVE has said stays off with a form too.
    const sql = postgres(databaseUrl, { max: 1 });
    await sql`insert into character_data (character_id, kind, data, expires_at) values (${BUYERS[2]}, 'assets', '{}', now() + interval '1 hour')
      on conflict (character_id, kind) do update set expires_at = excluded.expires_at`;
    await sql`insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity) values (${BUYERS[2]}, ${WARRIOR}, 'station:60003760', false, false, false, 3)`;
    await sql.end();
    await page.goto(page.url().replace(/&?preise=1/, ''));
    await page.getByLabel('Bestand abziehen').check();
    await page.getByRole('button', { name: 'Anwenden' }).click();
    await page.getByRole('button', { name: 'Preise laden' }).click();
    await expect(variant(page, 'Am billigsten').locator('> summary')).toContainText('Waren 1.001.800 ISK');
    await page.getByRole('button', { name: /5 × Warrior II/ }).click();
    await expect(page.getByRole('button', { name: /5 × Warrior II/ })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Liste löschen' }).click();
    await page.getByRole('link', { name: 'Nein, behalten' }).click();
    // Neither the question nor the way back turns the switch off again.
    await expect(page).toHaveURL(/[&]bestand=ab$/);
    await expect(page.getByLabel('Bestand abziehen')).toBeChecked();
    await expect(page.getByRole('navigation', { name: 'Deine Listen' }).getByRole('link')).toHaveCount(1);
    await page.getByRole('button', { name: 'Liste löschen' }).click();
    await page.getByRole('button', { name: 'Ja, löschen' }).click();
    await expect(page.getByRole('navigation', { name: 'Deine Listen' })).toHaveCount(0);
  });
});
