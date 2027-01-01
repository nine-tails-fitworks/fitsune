// The hangar, the fittings and the page of a saved fit in English.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import type { FakeEve } from '../../tools/fake-eve/server.ts';
import { inEnglish, noGerman } from './english.ts';
import { expect, test } from './server.ts';

const SHOTS = process.env.SHOTS;
const PILOT = 90000072;
test.beforeAll(({ eve }: { eve: FakeEve }) => {
  if (eve.characters.some(({ id }) => id === PILOT)) return;
  const at = { quantity: 1, location_id: 60003760, location_type: 'station' as const, is_singleton: true };
  eve.characters.push({
    ...eve.characters[0]!, id: PILOT, name: 'Enid Testpilot', owner: 'owner-enid',
    assets: [{ ...at, type_id: 587 }, { ...at, type_id: 587 }, { ...at, type_id: 11987 }, { ...at, type_id: 638, location_id: 30000142, location_type: 'solar_system', location_flag: 'AutoFit' }],
    fittings: [587, 626].map((ship_type_id, i) => ({ fitting_id: 1000 + i, name: `Game fit ${i + 1}`, description: '', ship_type_id, items: [{ type_id: 484, flag: 'HiSlot0', quantity: 1 }, { type_id: 185, flag: 'Cargo', quantity: 500 }] })),
  });
});

async function good(page: Page, name: string) {
  for (const width of test.info().project.name === 'desktop' ? [1920, 1280] : [360]) {
    await page.setViewportSize({ width, height: 900 });
    await noGerman(page);
    expect((await new AxeBuilder({ page }).analyze()).violations, `${name} ${width}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${width}`).toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
  }
}

test('the hangar is English, with its groups, filters and values', async ({ page, app, login }) => {
  await login(page, PILOT);
  await inEnglish(page, app);
  await page.goto(`${app.url}/hangar`);
  await expect(page.getByRole('heading', { level: 1, name: 'Hangar' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: /^Jita Security 0\.9/ })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: /^In space/ })).toBeVisible();
  await expect(page.getByText('Updated just now.')).toBeVisible();
  await good(page, 'hangar');
  await page.getByRole('combobox', { name: 'Group' }).selectOption('Category');
  await expect(page).toHaveURL(/gruppe=kategorie/);
  await expect(page.getByRole('heading', { level: 2, name: /^Logistics/ })).toBeVisible();
  await page.locator('.card').filter({ hasText: 'Guardian' }).hover();
  await expect(page.locator('.peek:popover-open')).toContainText(/Align.*With the skills and implants of Enid Testpilot\./s);
  await noGerman(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/hangar-values-${test.info().project.name}.png` });
  await page.goto(`${app.url}/hangar?q=nothing`);
  await expect(page.getByText('No ship matches.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Without “Search”: 4 ships' })).toBeVisible();
  await noGerman(page);
});

test('fits are fetched from the game, saved, shared and written back in English', async ({ page, app, login, browser }) => {
  test.setTimeout(90_000);
  await login(page, PILOT);
  await inEnglish(page, app);
  await page.goto(`${app.url}/fits#spiel`);
  await expect(page.getByRole('heading', { level: 1, name: 'Fittings' })).toBeVisible();
  await page.getByRole('button', { name: 'Fetch “Game fit 1”' }).click();
  await expect(page.getByText('“Game fit 1” is fetched.')).toBeVisible();
  await expect(page.locator('#deine-fits')).toContainText('changed ');
  await good(page, 'fittings');

  await page.locator('#deine-fits .card a.open').first().click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // Without scripts everything of the page itself stands below the workbench.
  const plain = await (await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState(), viewport: page.viewportSize() })).newPage();
  await plain.goto(page.url());
  for (const fold of await plain.locator('.folds summary').all()) await fold.click();
  await noGerman(plain);
  expect(await plain.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (SHOTS) await plain.screenshot({ path: `${SHOTS}/fit-${test.info().project.name}.png`, fullPage: true });
  await plain.getByRole('button', { name: 'Create link' }).click();
  await expect(plain.getByText('The link is created. You only see it now.')).toBeVisible();
  await expect(plain.getByLabel(/^New link, valid until \d+ \w+ \d{4}/)).toBeVisible();
  // The new page has its folds closed again.
  await plain.locator('.folds summary').filter({ hasText: 'Write into the game' }).click();
  await plain.getByRole('button', { name: 'Check what will be written' }).click();
  await expect(plain.getByRole('heading', { name: 'Write into the game: “Game fit 1” for Enid Testpilot' })).toBeVisible();
  await plain.getByRole('button', { name: 'Yes, write into the game' }).click();
  await expect(plain.getByText('The fit is saved in the game.')).toBeVisible();
  await plain.close();
});
