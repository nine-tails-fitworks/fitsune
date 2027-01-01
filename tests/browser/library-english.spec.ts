// The library and the shopping pages in English, and what a German and an English player give each other.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { inEnglish, inGerman, noGerman } from './english.ts';
import { expect, forgetPrices, openFilter, test, withLibrary } from './server.ts';

const SHOTS = process.env.SHOTS;
const PILOT = 90000071;
const [RIFTER, WARRIOR, TRITANIUM] = [587, 2488, 34];
const JITA = 60003760;

test.beforeAll(({ app, eve, data, databaseUrl }) => {
  if (!eve.characters.some(({ id }) => id === PILOT)) eve.characters.push({ ...eve.characters[0]!, id: PILOT, name: 'Edith Testpilot', owner: 'owner-edith' });
  return withLibrary({ app, eve, data, databaseUrl });
});

/** English, accessible and no wider than the window. */
async function good(page: Page, name: string) {
  for (const width of test.info().project.name === 'desktop' ? [1920, 1280] : [360]) {
    await page.setViewportSize({ width, height: 900 });
    await noGerman(page);
    expect((await new AxeBuilder({ page }).analyze()).violations, `${name} ${width}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${width}`).toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
  }
}
const dps = (page: Page) => page.locator('tbody tr td b').first();

test('the library is English for a visitor, and a link with filters means the same in both languages', async ({ page, app }) => {
  await inEnglish(page, app);
  await page.goto(`${app.url}/bibliothek`);
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
  await page.getByText('What this information means').click();
  await good(page, 'library');

  // Three decimals would be thousands in the other language, so the address has a fourth.
  await openFilter(page, 'Price');
  const most = page.getByLabel('Price to (M ISK)', { exact: true });
  await most.fill('1,234.125');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${app.url}/bibliothek?preis=1234%2C1250`);
  await expect(most).toHaveValue('1234.125');
  await expect(page.locator('.active')).toContainText('Price at most 1,234.125M ISK');
  const count = await page.locator('tbody tr').count();
  expect(count).toBeGreaterThan(0);
  const address = page.url();
  await inGerman(page, app);
  await page.goto(address);
  await expect(page).toHaveURL(address);
  await expect(page.locator('input[name=preis]')).toHaveValue('1234,125');
  await expect(page.locator('.active')).toContainText('Preis bis 1.234,125 Mio. ISK');
  await expect(page.locator('tbody tr')).toHaveCount(count);
});

test('what an English field cannot read is said in English, and a German one refuses it, too', async ({ page, app }) => {
  await inEnglish(page, app);
  await page.goto(`${app.url}/bibliothek?dps=1.234,5&zahlen=en`);
  await expect(page.getByRole('status')).toContainText('Nothing was searched: a number in the filters cannot be read.');
  await openFilter(page, 'DPS');
  await expect(page.getByText('Fitsune cannot read this. Write a number from 0 up, for example 1,500 or 40k.')).toBeVisible();
  await good(page, 'library-refused');
  await inGerman(page, app);
  await page.goto(`${app.url}/bibliothek?dps=1.234,5&zahlen=en`);
  await expect(page.locator('input[name=dps]')).toHaveValue('1.234,5');
  await expect(page.getByRole('status')).toContainText('Nicht gesucht');
});

test('with an own pilot the library is English', async ({ page, app, login }) => {
  await login(page, PILOT);
  await inEnglish(page, app);
  await page.goto(`${app.url}/bibliothek`);
  await expect(page.getByRole('status').first()).toContainText('8 of 8 hits calculated. Values for Edith Testpilot');
  await expect(dps(page)).toBeVisible();
  // The rules of a fit are texts of the workbench.
  await good(page, 'library-own');
});

test('a list is made, priced and changed in English', async ({ page, app, eve, databaseUrl, login }) => {
  await forgetPrices(databaseUrl);
  const sell = (type: number, price: number, volume_remain: number) => eve.orders.set(`10000002 ${type}`, [{ price, volume_remain, min_volume: 1, location_id: JITA }]);
  sell(RIFTER, 500_000, 10);
  sell(WARRIOR, 1500, 100);
  sell(TRITANIUM, 5.25, 600);
  // The other trade hubs have none of it.
  for (const region of [10000043, 10000032, 10000030, 10000042]) eve.orders.set(`${region} ${TRITANIUM}`, []);
  await login(page, PILOT);
  await inEnglish(page, app);
  await page.goto(`${app.url}/einkauf`);
  await expect(page.getByRole('heading', { level: 1, name: 'Shopping' })).toBeVisible();
  await noGerman(page);
  const add = page.getByRole('button', { name: 'Add', exact: true });
  await page.getByLabel(/^Text from the game/).fill('Rifter\nWarrior II x3\nTritanium\t1,000\nNonsense 7');
  await add.click();
  await expect(page.getByRole('status').first()).toContainText('Fitsune does not know one line, it is still in the text field.');
  await expect(page.getByRole('heading', { level: 2, name: /^List from / })).toBeVisible();
  const plan = page.locator('.plan > details').filter({ hasText: 'Everything in one place: Jita' });
  await expect(plan.locator('> summary')).toContainText('1 part missing');
  await expect(plan).toContainText('Missing there: 400 × Tritanium');
  await plan.locator('> summary').click();
  await good(page, 'shopping');

  await page.getByText('Edit list').click();
  const quantity = page.getByLabel('Warrior II', { exact: true });
  await quantity.fill('1,500');
  await quantity.press('Enter');
  await expect(page.getByRole('status').first()).toContainText('The quantity is changed.');
  await expect(page.locator('.items')).toContainText('1,500 × Warrior II');
  await quantity.fill('1.5');
  await quantity.press('Enter');
  await expect(page.getByRole('status').first()).toContainText('Enter a quantity from 1 to 1 billion, without decimals.');
  await noGerman(page);
});

test('trading places are English, and transport costs are read and shown with a point', async ({ page, app, login }) => {
  await login(page, PILOT);
  await inEnglish(page, app);
  await page.goto(`${app.url}/einkauf/plaetze`);
  await expect(page.getByRole('heading', { level: 1, name: 'Trading places' })).toBeVisible();
  const cost = page.getByLabel(/^ISK per m³ from Jita/);
  await cost.fill('1,250.5');
  await page.getByRole('button', { name: /^Save ?: ISK per m³ from Jita/ }).click();
  await expect(page.getByRole('status')).toHaveText('The transport costs are saved.');
  await page.reload();
  await expect(cost).toHaveValue('1250.50');
  await good(page, 'places');
  await inGerman(page, app);
  await page.goto(`${app.url}/einkauf/plaetze`);
  await expect(page.getByLabel(/^ISK je m³ von Jita/)).toHaveValue('1250,50');
});
