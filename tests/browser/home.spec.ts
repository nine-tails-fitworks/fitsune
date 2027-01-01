import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test, withLibrary } from './server.ts';

const SHOTS = process.env.SHOTS;
const PILOT = 90000069;

test.beforeAll(({ app, eve, data, databaseUrl }) => {
  if (!eve.characters.some(({ id }) => id === PILOT)) eve.characters.push({ ...eve.characters[0]!, id: PILOT, name: 'Hilde Testpilot', owner: 'owner-hilde' });
  return withLibrary({ app, eve, data, databaseUrl });
});

async function good(page: Page, name: string, widths: number[]) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    expect((await new AxeBuilder({ page }).analyze()).violations, `${name} ${width}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${width}`).toBe(true);
    for (const target of await page.locator('main a:visible').all()) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/start-${name}-${width}.png`, fullPage: true });
  }
}
const widths = () => (test.info().project.name === 'desktop' ? [1920, 1280, 768] : [360]);

test('a visitor learns what Fitsune does and gets to the workbench and to ships that are flown', async ({ page, app }) => {
  await page.goto(app.url);
  const main = page.locator('main');
  for (const name of ['Bauen', 'Finden', 'Einkaufen', 'Zusammen fliegen', 'Mehr mit Anmeldung']) await expect(main.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Weitermachen' })).toHaveCount(0);
  await good(page, 'gast', widths());
  const ship = main.getByRole('region', { name: 'Gerade viel geflogen' }).getByRole('link').first();
  const name = await ship.locator('strong').textContent();
  await ship.click();
  await expect(page).toHaveURL(/\/bibliothek\?/);
  await expect(page.locator('main')).toContainText(name!);
  await page.goto(app.url);
  await main.getByRole('link', { name: 'Ohne Anmeldung ausprobieren' }).click();
  await expect(page).toHaveURL(`${app.url}/werkbank`);
});

test('a player goes on with what was there last', async ({ page, app, login }) => {
  await login(page, PILOT);
  const main = page.locator('main');
  await expect(main.getByText('Du hast noch keinen Fit gespeichert.')).toBeVisible();
  await good(page, 'leer', widths());
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Räuber]\n\nWarrior II x2');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  const fit = page.url();
  await page.goto(`${app.url}/einkauf`);
  await page.getByLabel(/^Text aus dem Spiel/).fill('Warrior II 5');
  await page.getByRole('button', { name: 'Hinzufügen' }).click();
  await page.waitForURL(/liste=/);
  await page.getByRole('link', { name: 'Fitsune', exact: true }).click();
  await expect(main.getByRole('region', { name: 'Noch zu kaufen' })).toContainText('1 von 1 offen');
  await good(page, 'pilot', widths());
  await main.getByRole('region', { name: 'Weitermachen' }).getByRole('link', { name: /Räuber/ }).click();
  await expect(page).toHaveURL(fit);
});

test('one click changes the language, also of the next pages', async ({ page, app }) => {
  await page.goto(`${app.url}/ueber`);
  await page.getByRole('button', { name: /^EN/ }).click();
  await expect(page).toHaveURL(`${app.url}/ueber`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('About Fitsune');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByRole('link', { name: 'Fitsune', exact: true }).click();
  await expect(page.getByText('The workshop for your EVE Online fittings.')).toBeVisible();
  await good(page, 'englisch', widths());
  await page.getByRole('button', { name: /^DE/ }).click();
  await expect(page.getByText('Die Werkstatt für deine EVE-Online-Fittings.')).toBeVisible();
});
