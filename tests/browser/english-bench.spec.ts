// The workbench, a shared fit and the comparison of two fits in English.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { inEnglish, noGerman } from './english.ts';
import { expect, forgetPrices, test, tool, withoutDraft } from './server.ts';

const SHOTS = process.env.SHOTS_DIR;
const PILOT = 90000077;
// Too much powergrid, a mutated module without its values, drones, implants and cargo.
const FIT = `[Hurricane, Everything]
Gyrostabilizer II
Gyrostabilizer II

500MN Microwarpdrive II
Abyssal Stasis Webifier

720mm Howitzer Artillery II, Quake M
720mm Howitzer Artillery II, Quake M
720mm Howitzer Artillery II, Quake M
720mm Howitzer Artillery II, Quake M



Hammerhead II x5

High-grade Amulet Alpha

EMP M x1500`;
const SMALL = '[Incursus, Little one]\nDamage Control I\n\n1MN Afterburner I\n\nLight Neutron Blaster I, Antimatter Charge S\nLight Neutron Blaster I, Antimatter Charge S\n\n\n\nHobgoblin I x1';

const isPhone = (page: Page) => page.viewportSize()!.width < 400;
/** At the size of a laptop and on a phone: nothing is German, everything is accessible and nothing sticks out. */
async function sound(page: Page, name: string) {
  if (!isPhone(page)) await page.setViewportSize({ width: 1280, height: 800 });
  await noGerman(page);
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${page.viewportSize()!.width}.png`, fullPage: (await page.getByRole('dialog').count()) === 0 });
}
const dialog = (page: Page) => page.getByRole('dialog');
const rack = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
/** A window that opens, and closes again. */
async function look(page: Page, name: string) {
  await expect(dialog(page)).toBeVisible();
  await sound(page, name);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
}
async function paste(page: Page, text: string) {
  await page.getByLabel(/^Fit as text/).fill(text);
  await page.getByRole('button', { name: 'Show fit' }).click();
}
async function press(page: Page, name: string | RegExp, within = page.locator('body')) {
  await within.getByRole('button', { name }).first().focus();
  await page.keyboard.press('Enter');
}
async function menu(page: Page, slot: string) {
  const place = rack(page, slot).getByRole('button', { name: /^Slot 1 / });
  await place.focus();
  if (await place.evaluate((one) => one.matches('.ring [data-item]'))) await place.locator('xpath=..').getByRole('button', { name: 'More', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
}

let problems: string[];
test.beforeEach(async ({ page, app, eve, databaseUrl }) => {
  if (!eve.characters.some(({ id }) => id === PILOT)) eve.characters.push({ ...eve.characters[0]!, id: PILOT, name: 'Elsa Testpilot', owner: `owner-${PILOT}`, fittings: [] });
  await forgetPrices(databaseUrl);
  await withoutDraft(page);
  await inEnglish(page, app);
  problems = [];
  page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

test('the workbench begins and explains in English, and loads no German', async ({ page, app }) => {
  const scripts: string[] = [];
  page.on('response', async (response) => response.url().endsWith('.js') && scripts.push(await response.text().catch(() => '')));
  await page.goto(`${app.url}/werkbank`);
  await expect(page.getByRole('heading', { level: 1, name: 'Workbench' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show fit' })).toBeVisible();
  await sound(page, 'start');
  expect(scripts.join('')).toContain('Choose an empty ship');
  expect(scripts.join('')).not.toContain('Leeres Schiff wählen');
  await paste(page, 'nothing');
  await expect(page.getByRole('alert')).toHaveText(/^\S+ .+\.$/);
  await paste(page, '{"name":"x","description":"","ship_type_id":999999999,"items":[]}');
  await expect(page.getByRole('alert')).toHaveText('Unknown part: 999999999');
  await page.getByLabel('Name of the ship').fill('hurr');
  await sound(page, 'start-search');
});

test('a fit on the workbench is English in all its panels and windows', async ({ page, app }) => {
  test.setTimeout(180_000);
  await page.goto(`${app.url}/werkbank`);
  await paste(page, FIT);
  await expect(page.getByRole('region', { name: 'Core values' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fill gaps' }).or(page.getByText('all parts available')).first()).toBeAttached({ timeout: 20_000 });
  if (!isPhone(page)) await sound(page, 'fit-wide');
  await sound(page, 'fit');
  const tabs = page.getByRole('tab');
  for (let i = 0; i < (await tabs.count()); i++) {
    if (!(await tabs.nth(i).isVisible())) continue;
    await tabs.nth(i).click();
    await sound(page, `panel-${i}`);
  }
  await expect(page.locator('main')).toContainText(/MW too much \(\d+\.\d%\)/);

  await press(page, 'Explain the signs');
  await look(page, 'legend');
  await press(page, /^DPS: /);
  await look(page, 'sources');
  await menu(page, 'High slots');
  await look(page, 'slot');
  await press(page, /empty/, rack(page, 'Low slots'));
  await page.keyboard.type('damage');
  await look(page, 'search');
  await menu(page, 'Mid slots');
  await page.keyboard.press('Escape');
  await press(page, 'Tools');
  await sound(page, 'tools');
  await page.keyboard.press('Escape');
});

test('numbers are typed and shown the English way', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await paste(page, SMALL);
  await expect(page.getByRole('region', { name: 'Core values' })).toBeVisible();
  const tab = page.getByRole('tab', { name: 'Target' });
  if (await tab.isVisible()) await tab.click();
  await page.getByRole('combobox', { name: 'Target' }).selectOption('Your own values');
  await page.getByLabel('Signature in m').fill('1,500');
  await page.getByLabel('Speed in m/s').fill('12.5');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Signature 1,500 m, speed 12.5 m/s, resistances: none.')).toBeVisible();
  await sound(page, 'target');
});

test('the values of an abyssal module are changed in English', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await paste(page, '[Hurricane, Abyss]\n\nAbyssal Stasis Webifier');
  await menu(page, 'Mid slots');
  await dialog(page).getByRole('button', { name: 'Change Abyssal values' }).click();
  const speed = dialog(page).getByRole('listitem').filter({ hasText: 'Speed' }).getByRole('textbox');
  await expect(speed).toHaveValue(/^−\d+(\.\d+)?$/);
  await speed.fill('-55.5');
  await expect(dialog(page).getByRole('slider', { name: /Speed/ })).toHaveAttribute('aria-valuetext', '−55.5%');
  await sound(page, 'abyss');
});

test('a shared fit in English', async ({ page, app, login }) => {
  test.setTimeout(60_000);
  await page.context().clearCookies();
  await login(page, PILOT);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(SMALL);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await tool(page, 'Link zum Teilen');
  await dialog(page).getByRole('button', { name: 'Link erstellen' }).click();
  const field = dialog(page).getByLabel(/^Neuer Link/);
  await expect(field).toHaveValue(/\/teilen\/[\w-]{43}$/);
  const link = await field.inputValue();
  await page.context().clearCookies();
  await inEnglish(page, app);
  await page.goto(link);
  await expect(page.getByRole('heading', { level: 1, name: 'Little one' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Parts' })).toContainText('2 × Light Neutron Blaster I (Antimatter Charge S)', { timeout: 30_000 });
  await sound(page, 'shared');
  await page.getByRole('link', { name: 'Open in the workbench' }).click();
  await expect(page.getByRole('button', { name: 'Close the workbench' })).toBeVisible({ timeout: 30_000 });
  await page.goto(`${app.url}/teilen/${'x'.repeat(43)}`);
  problems = problems.filter((text) => !/404/.test(text));
});

test('two fits are compared in English', async ({ page, app, login }) => {
  test.setTimeout(60_000);
  await page.context().clearCookies();
  await login(page, PILOT);
  const ids: string[] = [];
  for (const text of [SMALL, SMALL.replace('Little one', 'Other one').replace('Damage Control I', 'Magnetic Field Stabilizer II')]) {
    await page.goto(`${app.url}/fits`);
    await page.getByLabel(/^Fit als Text/).fill(text);
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    ids.push(page.url().split('/').at(-1)!);
  }
  await inEnglish(page, app);
  await page.goto(`${app.url}/vergleich`);
  await expect(page.getByRole('heading', { level: 1, name: 'Compare fits' })).toBeVisible();
  await sound(page, 'compare-choose');
  await page.getByLabel('Fit A').selectOption(ids[0]!);
  await page.getByLabel('Fit B').selectOption(ids[1]!);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByText('Both fits are calculated the same way. Skills: all at V. Implants: from the fit.')).toBeVisible();
  await expect(page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'DPS', exact: true }) })).toContainText(/\+\d+\.\d DPS/);
  await sound(page, 'compare');
});

/** Everything that is typed or clicked reads the words again. */
async function works(page: Page) {
  await paste(page, SMALL);
  await expect(page.getByRole('region', { name: 'Core values' })).toBeVisible();
  await menu(page, 'High slots');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Close the workbench' })).toBeVisible();
}

test('a browser that translates the page writes its own language there, and nothing breaks or loads again', async ({ page, app }) => {
  let loads = 0;
  page.on('request', (request) => void (request.isNavigationRequest() && loads++));
  // Before anything of the page runs, and whenever the page is built.
  await page.addInitScript(() => {
    new MutationObserver(() => document.documentElement && document.documentElement.lang !== 'es' && (document.documentElement.lang = 'es')).observe(document, { childList: true, subtree: true, attributes: true });
  });
  await page.goto(`${app.url}/werkbank`);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await works(page);
  expect(loads).toBe(1);
});

test('translated into the other language of Fitsune the workbench goes on, too', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await expect(page.getByRole('button', { name: 'Show fit' })).toBeVisible();
  await page.evaluate(() => (document.documentElement.lang = 'de'));
  await works(page);
});

test('a tab whose language was changed in another one loads itself again', async ({ page, app }) => {
  await page.goto(`${app.url}/ueber`);
  const german = await page.context().newPage();
  await german.goto(`${app.url}/ueber`);
  await german.getByRole('button', { name: /Deutsch/ }).click();
  await expect(german.locator('nav').getByRole('link', { name: 'Werkbank' })).toBeVisible();
  await page.locator('nav').getByRole('link', { name: 'Workbench' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Werkbank' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-language', 'de');
  await expect(page.getByRole('button', { name: 'Fit zeigen' })).toBeVisible();
});

/** The file with the words does not come, `times` times. Gives how often it was asked for. */
async function withoutWords(page: Page, mark: string, times = Infinity) {
  const asked = { count: 0 };
  await page.route('**/_app/immutable/**/*.js', async (route) => {
    const response = await route.fetch();
    if (!(await response.text()).includes(mark) || ++asked.count > times) return route.fulfill({ response });
    await route.abort();
  });
  return asked;
}

test('words that come only the second time are enough', async ({ page, app }) => {
  const asked = await withoutWords(page, 'Choose an empty ship', 1);
  await page.goto(`${app.url}/werkbank`);
  await works(page);
  await expect(page.getByRole('button', { name: 'Load again' })).toHaveCount(0);
  expect(asked.count).toBe(2);
  problems = problems.filter((text) => !/ERR_FAILED/.test(text));
});

for (const [language, mark, notice, again, bench, heading] of [
  ['en', 'Choose an empty ship', 'A part of Fitsune could not be loaded.', 'Load again', 'Workbench', 'Workbench'],
  ['de', 'Leeres Schiff wählen', 'Ein Teil von Fitsune ließ sich nicht laden.', 'Neu laden', 'Werkbank', 'Werkbank'],
] as const) {
  test(`without the words the other pages start and the workbench says so: ${language}`, async ({ page, app }) => {
    await page.context().addCookies([{ name: 'sprache', value: language, url: app.url }]);
    await withoutWords(page, mark);
    await page.goto(`${app.url}/ueber`);
    const alert = page.getByRole('alert').filter({ hasText: notice });
    await expect(alert).toBeVisible();
    await expect(page.locator('main h1')).toBeVisible();
    // The page is alive: the link does not load a document.
    await page.evaluate(() => ((window as unknown as { same: boolean }).same = true));
    await page.locator('nav').getByRole('link', { name: bench }).click();
    await expect(page).toHaveURL(/werkbank$/);
    expect(await page.evaluate(() => (window as unknown as { same?: boolean }).same)).toBe(true);
    for (const load of [() => Promise.resolve(), () => page.goto(`${app.url}/werkbank`)]) {
      await load();
      await expect(alert).toBeVisible();
      await expect(page.locator('main')).not.toContainText('Internal Error');
    }
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/wordless-${language}-${page.viewportSize()!.width}.png` });
    await page.unroute('**/_app/immutable/**/*.js');
    await alert.getByRole('button', { name: again }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.locator('main textarea')).toBeVisible();
    await expect(alert).toHaveCount(0);
    problems = [];
  });
}

test('the button that saves keeps its word where there is room for one', async ({ page, app }) => {
  test.skip(isPhone(page), 'The bar of a phone has no words.');
  await page.goto(`${app.url}/werkbank`);
  await paste(page, SMALL);
  const word = (name: string) => page.locator('.tools').getByRole('button', { name, exact: true }).locator('.word');
  for (const [width, isThere] of [[1300, false], [1440, true], [1599, true]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(word('Save'), String(width)).toBeVisible({ visible: isThere });
    await expect(word('Close the workbench'), String(width)).toBeHidden();
  }
});

test('what a German page has left out is named in English after a change of the language', async ({ context, app }) => {
  // The other pages of this file forget the draft.
  const page = await context.newPage();
  await page.context().addCookies([{ name: 'sprache', value: 'de', url: app.url }]);
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(`${SMALL}\nGone Forever II x3`);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByText('Nicht übernommen: 3x Gone Forever II.', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('fitsune.draft.neu'))).toContain('Gone Forever II');
  await inEnglish(page, app);
  await page.goto(`${app.url}/werkbank`);
  await expect(page.getByText('Left out: 3x Gone Forever II.', { exact: true })).toBeVisible();
});

test('saved is no special notice, also when the answer comes in another language', async ({ page, app, login }) => {
  await page.context().clearCookies();
  await login(page, PILOT);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(SMALL);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  const url = page.url();
  await inEnglish(page, app);
  await page.goto(url);
  await press(page, /empty/, rack(page, 'Low slots'));
  await page.keyboard.type('damage control ii');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await page.context().addCookies([{ name: 'sprache', value: 'de', url: app.url }]);
  await page.locator('.tools').getByRole('button', { name: 'Save', exact: true }).focus();
  await page.keyboard.press('Enter');
  const said = page.locator('.tools [aria-live=polite]');
  await expect(said.locator('p').first()).toHaveText(/version 2\.$/i);
  // In sight it stands only in the note.
  await expect(said.locator('p[aria-hidden=true]')).toHaveCount(0);
});
