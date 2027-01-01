import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import type { FakeAsset, FakeEve } from '../../tools/fake-eve/server.ts';
import { expect, test } from './server.ts';

const SHOTS = process.env.SHOTS;
// The project has the size of a phone, but not its screen.
test.use({ hasTouch: async ({}, use, info) => use(info.project.name === 'phone') });
const [HOME, YARD, CLOSED] = [1_046_000_000_001, 1_046_000_000_002, 1_046_000_000_003];
const at = (location_id: number, type_id: number, quantity = 1): FakeAsset => ({ type_id, quantity, location_id, location_type: location_id > 1e12 ? 'item' : 'station', ...(quantity === 1 && { is_singleton: true }) });

/** A character of its own for every test, because the assets stay with the account. */
let next = 0;
function pilot(eve: FakeEve, name: string, assets: FakeAsset[]): number {
  const id = (test.info().project.name === 'phone' ? 90_100_000 : 90_200_000) + test.info().retry * 1000 + ++next;
  eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, assets });
  return id;
}
test.beforeEach(({ eve }) => {
  eve.structures.set(HOME, { name: 'J145510 - Fuchsbau mit einem ziemlich langen Namen für die Zeile', orders: [] });
  eve.structures.set(YARD, { name: 'Perimeter - Osthof', orders: [] });
});

const FLEET = [
  at(HOME, 587, 12), at(HOME, 587), at(HOME, 11_987), at(HOME, 11_987, 2), at(HOME, 638, 3), at(HOME, 24_690), at(HOME, 22_456), at(HOME, 11_969), at(HOME, 32_880, 2), at(HOME, 605),
  at(60003760, 648), at(60003760, 602, 5), at(60003760, 627), at(60003760, 640), at(60003760, 17_738), at(60008494, 624), at(60011866, 626, 2), at(YARD, 28_606), at(YARD, 17_480), at(CLOSED, 19_720),
  { type_id: 670, is_singleton: true, location_id: 30000142, location_type: 'solar_system', location_flag: 'AutoFit' }, { type_id: 598, location_flag: 'AssetSafety' },
];

async function check(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const target of await page.locator('main :is(a, button, select, input):visible').all()) expect.soft((await target.boundingBox())!.height, await target.innerText()).toBeGreaterThanOrEqual(44);
}
/** In every width the owner and the players have. */
async function shoot(page: Page, name: string) {
  if (onPhone()) return;
  const before = page.viewportSize()!;
  for (const [width, height] of [[360, 800], [1024, 768], [1280, 800], [1920, 950]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
  }
  await page.setViewportSize(before);
}
const group = (page: Page, name: RegExp) => page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name }) });

test('the ships and the names of their places come by themselves, and can be searched, grouped and filtered', async ({ page, app, eve, login }) => {
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net/') && problems.push(m.text()));
  await login(page, pilot(eve, 'Lina Lager', FLEET));
  // Nothing but this page asks for the names.
  await page.goto(`${app.url}/hangar`);
  await expect(group(page, /^J145510 - Fuchsbau/).getByText('13 × Rifter')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(8);
  await expect(page.getByRole('heading', { level: 2 }).nth(-2)).toHaveText(/^Im All/);
  await expect(page.getByRole('heading', { level: 2 }).last()).toHaveText(/^Asset Safety/);
  await expect(page.getByText('Stand von eben.')).toBeVisible();
  await check(page);

  await page.getByLabel('Gruppieren').selectOption('Kategorie');
  await expect(page).toHaveURL(/gruppe=kategorie/);
  await expect(group(page, /^Logistik/)).toContainText('Guardian');
  await check(page);

  await page.getByRole('searchbox').fill('dps jita');
  await page.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL(/q=dps\+jita/);
  await expect(group(page, /^Schaden/)).toContainText('Machariel');
  await expect(page.getByText('Guardian')).toHaveCount(0);
  await page.locator('select[name=kategorie]').selectOption('Bergbau');
  await expect(page.getByText('Kein Schiff passt dazu.')).toBeVisible();
  await check(page);
  await page.getByRole('link', { name: 'Alle Schiffe zeigen' }).click();
  await expect(page.locator('main')).toContainText('Procurer');
  // It is still grouped as before.
  await expect(page.getByLabel('Gruppieren')).toHaveValue('kategorie');
  expect(problems).toEqual([]);
});

test('more names of places than one answer brings come without a click', async ({ page, app, eve, login }) => {
  const homes = Array.from({ length: 13 }, (_, i) => 1_046_000_001_000 + i);
  for (const [i, id] of homes.entries()) eve.structures.set(id, { name: `Hof ${i + 1}`, orders: [] });
  await login(page, pilot(eve, 'Nora Namen', homes.map((id) => at(id, 587))));
  await page.goto(`${app.url}/hangar`);
  await expect(page.getByRole('heading', { level: 2, name: /^Hof \d+/ })).toHaveCount(13, { timeout: 20_000 });
  await expect(page.getByText('Namen von Orten laden noch.')).toHaveCount(0);
});

test('names that never come are asked for a while, and then nobody says that they still load', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Nele Namenlos', [at(HOME, 587)]));
  let asked = 0;
  await page.route('**/bestand?types=schiffe', async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    await route.fulfill({ response, json: { ...answer, naming: true } });
    asked++;
  });
  await page.clock.install();
  await page.goto(`${app.url}/hangar`);
  const loading = page.getByText('Namen von Orten laden noch.');
  await expect(loading).toBeVisible();
  await expect(async () => {
    await page.clock.runFor(60_000);
    // At the start it is gone for a moment, when the first sync begins the questions anew.
    expect(asked).toBeGreaterThanOrEqual(9);
    expect(await loading.count()).toBe(0);
  }).toPass({ timeout: 20_000 });
  // It is true: nobody asks any more.
  const last = asked;
  await page.clock.runFor(240_000);
  expect(asked).toBe(last);
  await expect(page.getByText('Rifter')).toBeVisible();
});

test('the same hull at places with the same name is there for each of them, however it is grouped', async ({ page, app, eve, login }) => {
  const closed = [at(CLOSED, 587), at(CLOSED + 1, 587)];
  const lost = [7, 8].map((location_id): FakeAsset => ({ type_id: 587, is_singleton: true, location_id, location_type: 'other' }));
  await login(page, pilot(eve, 'Zora Zwilling', [...closed, ...lost]));
  await page.goto(`${app.url}/hangar`);
  for (const by of ['Station', 'Schiffstyp', 'Kategorie']) {
    await page.getByLabel('Gruppieren').selectOption(by);
    await expect(page).toHaveURL(new RegExp(`gruppe=${by === 'Schiffstyp' ? 'klasse' : by.toLowerCase()}|hangar$`));
    await expect(page.locator('.card')).toHaveCount(4);
    await page.reload();
    await expect(page.locator('.card')).toHaveCount(4);
    await expect(page.getByLabel('Gruppieren')).toBeVisible();
  }
});

test('a hull leads to the own fits for it', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Fine Fits', [at(HOME, 587), at(HOME, 638)]));
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Fuchsfeuer]');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await page.getByRole('link', { name: 'Hangar', exact: true }).click();
  await expect(page.getByText('Raven')).toBeVisible();
  await expect(page.locator('.card .fits[href^="/fits"]')).toHaveCount(1);
  await page.getByRole('link', { name: '1 Fitting für Rifter' }).click();
  await expect(page).toHaveURL(/\/fits\?schiff=587$/);
  await expect(page.getByRole('link', { name: 'Fuchsfeuer' })).toBeVisible();
});

const LONG = 1_047_000_000_000;
/** A Rifter with guns, a Vexor with drones, a hauler with cargo, two hulls of one kind and packed ones. */
function fitted(eve: FakeEve, name: string) {
  const inside = (location_id: number, location_flag: string, type_id: number, quantity = 1): FakeAsset => ({ type_id, quantity, location_id, location_type: 'item', location_flag, is_singleton: quantity === 1 });
  const ship = (item_id: number, type_id: number): FakeAsset => ({ item_id, type_id, is_singleton: true });
  const id = pilot(eve, name, [
    ship(LONG + 1, 587), inside(LONG + 1, 'HiSlot0', 484), inside(LONG + 1, 'HiSlot0', 185, 40), inside(LONG + 1, 'HiSlot1', 484), inside(LONG + 1, 'HiSlot1', 185, 40),
    inside(LONG + 1, 'MedSlot0', 438), inside(LONG + 1, 'LoSlot0', 2046), inside(LONG + 1, 'RigSlot0', 31117), inside(LONG + 1, 'Cargo', 185, 1000),
    ship(LONG + 2, 626), inside(LONG + 2, 'DroneBay', 2488, 5), inside(LONG + 2, 'LoSlot0', 2046), inside(LONG + 2, 'HiSlot0', 438),
    ship(LONG + 3, 648), inside(LONG + 3, 'Cargo', 34, 100), ship(LONG + 4, 638), ship(LONG + 5, 638), { type_id: 603, quantity: 3 },
  ]);
  eve.characters.find((c) => c.id === id)!.shipNames = { [LONG + 1]: 'Fuchsfeuer', [LONG + 2]: 'Zweiter Akt', [LONG + 4]: 'Alter Rabe' };
  return id;
}
const card = (page: Page, name: string) => page.locator('.card').filter({ has: page.locator('.name', { hasText: name }) });
const peek = (page: Page) => page.getByRole('tooltip');
const onPhone = () => test.info().project.name === 'phone';
async function hangar(page: Page, url: string) {
  await page.goto(`${url}/hangar`);
  await expect(card(page, 'Rifter').locator('.open')).toBeVisible();
  await page.waitForLoadState('networkidle');
}

test('a click opens the fit of a ship with its pilot, with the values the hangar gave, and Back leads to the same place', async ({ page, app, eve, login }) => {
  await login(page, fitted(eve, 'Fanny Fit'));
  await hangar(page, app.url);
  await check(page);
  if (onPhone()) await card(page, 'Rifter').getByRole('button', { name: 'Werte: Fuchsfeuer' }).click();
  else await card(page, 'Rifter').hover();
  await expect(peek(page)).toContainText('Fuchsfeuer');
  await expect(peek(page)).toContainText('2 × 125mm Gatling AutoCannon I, EMP S');
  await expect(peek(page)).toContainText('Mit Skills und Implantaten von Fanny Fit.');
  await check(page);
  const values = await peek(page).locator('dd').evaluateAll((all) => all.map((one) => one.firstChild!.textContent!.trim()));
  expect(values.length).toBeGreaterThanOrEqual(6);

  await page.keyboard.press('Escape');
  await expect(peek(page)).toHaveCount(0);
  await card(page, 'Raven').locator('summary').click();
  await expect(card(page, 'Raven').locator('a.open')).toHaveText(['Alter Rabe', 'Raven ohne eigenen Namen']);
  await check(page);
  await card(page, 'Rifter').locator('a.open').click();
  await expect(page.getByRole('region', { name: 'Kernwerte' })).toBeVisible({ timeout: 30_000 });
  const core = (await page.locator('main').innerText()).replaceAll(/\s/g, ' ');
  // The last one is the reach, which the workbench has with each weapon.
  for (const value of values.slice(0, -1)) expect(core).toContain(value.replaceAll(/\s/g, ' '));
  await expect(page.locator('main')).toContainText('Fanny Fit');
  await expect(page.locator('main')).not.toContainText('Fuchsfeuer');
  await page.goBack();
  await expect(card(page, 'Raven').locator('a.open')).toHaveCount(2);
  await expect(card(page, 'Raven').locator('a.open').first()).toBeVisible();
  await page.reload();
  await expect(card(page, 'Raven').locator('a.open').first()).toBeVisible();
  // Whoever uses the computer next finds nothing about the player.
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toMatch(/Fanny|Rabe|Fuchsfeuer/);
});

test('an unsaved draft is not lost to a ship from the hangar', async ({ page, app, eve, login }) => {
  await login(page, fitted(eve, 'Dora Draft'));
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill('[Punisher, Mein Entwurf]\nDamage Control I');
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByRole('region', { name: 'Kernwerte' })).toBeVisible({ timeout: 30_000 });
  await hangar(page, app.url);
  await card(page, 'Rifter').locator('a.open').click();
  await expect(page.getByRole('region', { name: 'Kernwerte' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('main')).toContainText('125mm Gatling AutoCannon I');
  await page.getByRole('region', { name: 'Dein Entwurf' }).getByRole('button', { name: 'Weiterbauen' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Mein Entwurf');
});

test('the box is for whoever rests, not for who passes, and keyboard and pointer can use it', async ({ page, app, eve, login }) => {
  test.skip(onPhone());
  await login(page, fitted(eve, 'Petra Peek'));
  await hangar(page, app.url);
  const asked: string[] = [];
  page.on('request', (request) => /\/hangar\/\d+$/.test(request.url()) && asked.push(request.url()));
  const cards = await page.locator('.card').all();
  for (const one of [...cards, ...cards]) await one.hover();
  await page.mouse.move(2, 2);
  await page.waitForTimeout(600);
  expect(asked).toEqual([]);

  await card(page, 'Vexor').hover();
  await expect(peek(page)).toContainText('Drohnen');
  const [ship, box] = [(await card(page, 'Vexor').boundingBox())!, (await peek(page).boundingBox())!];
  expect(box.x >= ship.x + ship.width || box.x + box.width <= ship.x).toBe(true);
  expect(box.x >= 0 && box.x + box.width <= 1920 && box.y >= 0 && box.y + box.height <= 950).toBe(true);
  // An afterburner in a high slot is no fit, and it is said.
  await expect(peek(page)).toContainText('Nicht im Fit: 1x 1MN Afterburner II.');
  await peek(page).hover();
  await page.waitForTimeout(500);
  await expect(peek(page)).toBeVisible();
  await page.mouse.move(2, 940);
  await expect(peek(page)).toHaveCount(0);

  const link = card(page, 'Badger').locator('a.open');
  await page.getByRole('searchbox').focus();
  for (let i = 0; i < 40 && !(await link.evaluate((one) => one === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(peek(page)).toBeVisible();
  await expect(link).toHaveAttribute('aria-describedby', (await peek(page).getAttribute('id'))!);
  await page.keyboard.press('Escape');
  await expect(peek(page)).toHaveCount(0);
  await expect(link).toBeFocused();
  await card(page, 'Vexor').hover();
  await expect(peek(page)).toContainText('Zweiter Akt');
  // Known by now.
  expect(asked.filter((url) => url.endsWith(String(LONG + 2)))).toHaveLength(1);
});

test.describe('with a mouse and a touchscreen', () => {
  test.use({ hasTouch: true });
  test('the button is there in a wide window, a click keeps the box that is open, and one that closes asks no more', async ({ page, app, eve, login }) => {
    test.skip(onPhone());
    await login(page, fitted(eve, 'Tara Touch'));
    await hangar(page, app.url);
    const button = card(page, 'Rifter').locator('.values');
    await button.hover();
    await expect(peek(page)).toContainText('Fuchsfeuer');
    await button.click();
    await expect(peek(page)).toContainText('Fuchsfeuer');
    await button.click();
    await expect(peek(page)).toHaveCount(0);

    await page.route('**/hangar/*', () => {});
    const failed = page.waitForEvent('requestfailed', (request) => /\/hangar\/\d+$/.test(request.url()));
    await card(page, 'Vexor').locator('.values').tap();
    await expect(peek(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await failed;
  });
});

test('a mouse alone needs no button, however narrow the window is', async ({ page, app, eve, login }) => {
  test.skip(onPhone());
  await page.setViewportSize({ width: 640, height: 800 });
  await login(page, fitted(eve, 'Mia Maus'));
  await hangar(page, app.url);
  await expect(card(page, 'Rifter').locator('.values')).toBeHidden();
  await card(page, 'Rifter').hover();
  await expect(peek(page)).toContainText('Fuchsfeuer');
});

test('without an answer the box says so, and asks again the next time', async ({ page, app, eve, login }) => {
  await login(page, fitted(eve, 'Paula Panne'));
  await hangar(page, app.url);
  await page.route('**/hangar/*', (route) => route.abort());
  const open = async () => (onPhone() ? card(page, 'Rifter').locator('.values').click() : card(page, 'Rifter').hover());
  await open();
  await expect(peek(page)).toHaveText('Die Werte ließen sich nicht laden. Versuche es noch einmal.');
  await page.unroute('**/hangar/*');
  if (onPhone()) await open();
  else await page.mouse.move(2, 2);
  await expect(peek(page)).toHaveCount(0);
  await open();
  await expect(peek(page)).toContainText('Fuchsfeuer');
});

test('pictures of the box', async ({ page, app, eve, login }) => {
  test.skip(!SHOTS || onPhone());
  await login(page, fitted(eve, 'Bela Bild'));
  await hangar(page, app.url);
  for (const [width, height] of [[1920, 950], [1280, 800]] as const) {
    await page.setViewportSize({ width, height });
    await card(page, 'Raven').locator('details').evaluate((one: HTMLDetailsElement) => (one.open = true));
    await page.mouse.move(2, 2);
    await card(page, 'Rifter').hover();
    await expect(peek(page)).toContainText('Fuchsfeuer');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/ueberblick-${width}.png` });
    await page.keyboard.press('Escape');
  }
});

const filters = (page: Page) => page.getByRole('search');
async function addFilter(page: Page, field: string, option: RegExp) {
  await filters(page).getByText('+ Filter').click();
  const select = filters(page).locator('details').getByLabel(field);
  await check(page);
  await select.selectOption((await select.locator('option').filter({ hasText: option }).getAttribute('value'))!);
  await expect(filters(page).locator(`.chosen select[name=${field === 'System' ? 'system' : 'region'}]`)).toBeVisible();
}

test('filters by place are added one by one, go away one by one, and stand in the address', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Falk Filter', FLEET));
  await page.goto(`${app.url}/hangar`);
  await expect(group(page, /^J145510 - Fuchsbau/)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(page.getByRole('heading', { name: /^Jita/ })).toContainText('0,9');

  await addFilter(page, 'Region', /^The Forge/);
  await expect(page).toHaveURL(/region=10000002/);
  await expect(filters(page).getByText('+ Filter')).toBeFocused();
  await expect(page.locator('main')).not.toContainText('Vexor');
  await expect(page.locator('main')).toContainText('Badger');
  await addFilter(page, 'System', /^Perimeter 0,9/);
  await expect(page.locator('main')).not.toContainText('Badger');
  await check(page);
  if (!onPhone()) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await filters(page).getByText('+ Filter').click();
    // The usual fields, and below them all that is and can be chosen.
    expect((await filters(page).boundingBox())!.height).toBeLessThanOrEqual(110);
    expect((await page.getByRole('heading', { level: 1 }).boundingBox())!.y).toBeLessThan((await filters(page).locator('.chosen').first().boundingBox())!.y - 40);
    await filters(page).getByText('+ Filter').click();
  }
  // Wormholes are not in The Forge, so what does not fit any more goes.
  await page.goto(`${page.url()}&sicherheit=unbekannt`);
  await expect(filters(page).locator('.chosen')).toHaveCount(1);
  await page.goBack();
  await filters(page).getByRole('link', { name: 'Filter System entfernen' }).click();
  await expect(filters(page).locator('.chosen')).toHaveCount(1);
  await page.getByLabel('Gruppieren').selectOption('System');
  await expect(page).toHaveURL(/region=10000002.*|gruppe=system/);
  await expect(page.getByRole('heading', { name: /^Perimeter/ })).toContainText('0,9');
  await page.goto(`${app.url}/hangar?gruppe=system&kategorie=mining&region=10000043`);
  await expect(page.getByRole('status')).toContainText('Kein Schiff passt dazu.');
  await page.getByRole('link', { name: /^Ohne „Region“/ }).click();
  await expect(page.locator('main')).toContainText('Venture');
  await page.getByRole('link', { name: 'Alle Schiffe zeigen' }).click();
  await expect(filters(page).locator('.chosen')).toHaveCount(0);
  await expect(page.getByLabel('Gruppieren')).toHaveValue('system');
});

test('the head of the filters takes two lines, also in a small window', async ({ page, app, eve, login }) => {
  test.skip(onPhone());
  await login(page, pilot(eve, 'Zoe Zweizeilig', FLEET));
  await page.goto(`${app.url}/hangar`);
  await expect(group(page, /^J145510 - Fuchsbau/)).toBeVisible();
  await page.waitForLoadState('networkidle');
  for (const width of [1024, 1280]) for (const query of ['', '?sicherheit=high&region=10000002']) {
    await page.setViewportSize({ width, height: 768 });
    await page.goto(`${app.url}/hangar${query}`);
    await filters(page).getByText('+ Filter').click();
    await expect(filters(page).locator('select[name=station]')).toBeVisible();
    expect((await filters(page).boundingBox())!.height, `${width} ${query}`).toBeLessThan(110);
    await check(page);
  }
});

test('pictures of the filters', async ({ page, app, eve, login }) => {
  test.skip(!SHOTS || onPhone());
  await login(page, pilot(eve, 'Fred Filter', FLEET));
  await page.goto(`${app.url}/hangar`);
  await expect(group(page, /^J145510 - Fuchsbau/)).toBeVisible();
  await page.waitForLoadState('networkidle');
  for (const [width, height] of [[1920, 950], [1280, 800], [1024, 768], [360, 800]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`${app.url}/hangar?sicherheit=high&region=10000002&gruppe=kategorie`);
    await filters(page).getByText('+ Filter').click();
    await page.screenshot({ path: `${SHOTS}/filter-${width}.png` });
  }
});

test('switched off, the permission takes all ships away and the page says what is missing', async ({ page, app, eve, login }) => {
  const id = pilot(eve, 'Olga Ohne', [at(HOME, 587)]);
  await login(page, id);
  await page.goto(`${app.url}/hangar`);
  await expect(page.getByText('Rifter')).toBeVisible();
  await page.context().request.post(`${app.url}/crew?/switch`, { form: { character: String(id), group: 'assets', on: 'false' }, headers: { origin: app.url } });
  await page.reload();
  await expect(page.getByText(/^Die Freigabe „Besitz und Verträge“ fehlt: Olga Ohne/)).toBeVisible();
  await expect(page.getByText('Rifter')).toHaveCount(0);
  await check(page);
  await page.getByRole('link', { name: 'Zu den Freigaben' }).click();
  await expect(page).toHaveURL(`${app.url}/crew`);
});

test('without a ship it says so', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Kai Leer', [{ type_id: 484 }]));
  await page.goto(`${app.url}/hangar`);
  await expect(page.getByText('In deinen Hangars liegt kein Schiff.')).toBeVisible();
  await check(page);
});

test('a place folds away, stays so on the next visit, and a search shows what is in it', async ({ page, app, eve, login }) => {
  const id = pilot(eve, 'Karl Klapp', FLEET);
  await login(page, id);
  await page.goto(`${app.url}/hangar`);
  const home = group(page, /^J145510 - Fuchsbau/);
  await expect(home).toBeVisible();
  await page.waitForLoadState('networkidle');
  const head = home.getByRole('button', { name: /^J145510/ });
  await expect(head).toHaveAttribute('aria-expanded', 'true');
  await head.focus();
  await page.keyboard.press('Enter');
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await expect(head).toBeFocused();
  await expect(home.locator('.card').first()).toBeHidden();
  await expect(head).toContainText('25');
  await check(page);
  if (SHOTS) await shoot(page, 'stationen-eine-zu');
  await page.reload();
  await expect(home.locator('.card').first()).toBeHidden();

  // What is found is in sight, and folded there it is only for this search.
  await page.goto(`${app.url}/hangar?q=rifter`);
  await expect(home.getByText('13 × Rifter')).toBeVisible();
  await head.click();
  await expect(home.getByText('13 × Rifter')).toBeHidden();
  await page.reload();
  await expect(home.getByText('13 × Rifter')).toBeVisible();

  // Back from a ship it is as it was left.
  await page.goto(`${app.url}/hangar`);
  await page.waitForLoadState('networkidle');
  await expect(home.locator('.card').first()).toBeHidden();
  await page.getByRole('button', { name: 'Alle zuklappen' }).click();
  await expect(page.locator('.card:visible')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(8);
  await check(page);
  if (SHOTS) await shoot(page, 'stationen-alle-zu');
  await page.getByRole('link', { name: 'Crew' }).click();
  await expect(page).toHaveURL(/crew$/);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(8);
  await expect(page.locator('.card:visible')).toHaveCount(0);
  // Another grouping has its own.
  await page.getByLabel('Gruppieren').selectOption('Kategorie');
  await expect(group(page, /^Logistik/)).toContainText('Guardian');
  await expect(page.locator('.card:visible').first()).toBeVisible();
  await page.goto(`${app.url}/hangar`);
  await page.getByRole('button', { name: 'Alle aufklappen' }).click();
  await expect(home.locator('.card').first()).toBeVisible();
  if (SHOTS) await shoot(page, 'stationen-offen');
  await head.click();

  // Whoever uses the computer next cannot read where somebody has ships.
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toContain(String(HOME));
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('fitsune.draft.')))).toEqual([]);
});

test('the last click for more keeps the focus, and one that opens a tab leaves nothing behind', async ({ page, app, eve, login }) => {
  // More rows than come at once: every place is a row of its own.
  await login(page, pilot(eve, 'Moni Mehr', Array.from({ length: 401 }, (_, i) => at(60_000_004 + i * 3, 587))));
  await page.goto(`${app.url}/hangar?gruppe=klasse`);
  const more = page.getByRole('link', { name: /^Mehr/ });
  await expect(more).toBeVisible({ timeout: 20_000 });
  await page.waitForLoadState('networkidle');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(more).toHaveCount(0);
  await expect(page.locator('.card')).toHaveCount(401);
  await expect(page.locator('.card').last().locator(':focus')).toHaveCount(1);
});

test('pictures of the page', async ({ page, app, eve, login }) => {
  test.skip(!SHOTS || test.info().project.name === 'phone');
  await login(page, pilot(eve, 'Lola Lager', FLEET));
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Fuchsfeuer]');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await page.goto(`${app.url}/hangar`);
  await expect(page.getByText('13 × Rifter')).toBeVisible();
  for (const [width, height] of [[1366, 768], [360, 800]] as const) {
    await page.setViewportSize({ width, height });
    for (const by of ['station', 'kategorie']) {
      await page.goto(`${app.url}/hangar?gruppe=${by}`);
      await expect(page.getByText('13 × Rifter')).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/hangar-${by}-${width}.png`, fullPage: true });
    }
  }
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('what is stored is shown, searched and grouped with the button', async ({ page, app, eve, login }) => {
    await login(page, pilot(eve, 'Hedi Handarbeit', FLEET));
    // As a visit with scripts leaves it.
    await page.context().request.get(`${app.url}/bestand?types=schiffe`, { headers: { accept: 'application/json' } });
    await page.goto(`${app.url}/hangar`);
    await page.getByRole('searchbox').fill('guardian');
    await page.getByLabel('Gruppieren').selectOption('Schiffstyp');
    await page.getByRole('button', { name: 'Suchen' }).click();
    await expect(page).toHaveURL(/q=guardian&gruppe=klasse/);
    await expect(group(page, /^Logistics/)).toContainText('1 zusammengebaut, 2 verpackt');
    await expect(page.getByText('Rifter')).toHaveCount(0);
    await page.goto(`${app.url}/hangar`);
    await page.getByText('+ Filter').click();
    await page.locator('select[name=sicherheit]').selectOption('high');
    await page.getByRole('button', { name: 'Suchen' }).click();
    await expect(page).toHaveURL(/sicherheit=high/);
    await expect(page.getByRole('link', { name: 'Filter Sicherheit entfernen' })).toBeVisible();
  });
});
