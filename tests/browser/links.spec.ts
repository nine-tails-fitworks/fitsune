import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { EXAMPLE_VIDEO } from '../../tools/fake-eve/server.ts';
import { expect, HANGAR_PILOT, test, withLibrary } from './server.ts';

const SHOTS = process.env.SHOTS;
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test.beforeAll(({ app, eve, data, databaseUrl }) => withLibrary({ app, eve, data, databaseUrl }));
test.beforeEach(({ page }) => page.route('https://images.evetech.net/**', (route) => route.fulfill({ contentType: 'image/png', body: PIXEL })));

async function paste(page: Page, app: { url: string }, text: string) {
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text .* oder ein Link zu einem Killmail bei zKillboard oder einem Video bei YouTube$/).fill(text);
  await page.getByRole('button', { name: 'Speichern' }).click();
}
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  const before = page.viewportSize()!;
  for (const [width, height] of before.width > 500 ? [[1920, 950], [1366, 650]] as const : [[360, 740]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
  }
  await page.setViewportSize(before);
}
/** Clean for axe, no wider than the screen, and each link of the video is large enough for a finger. */
async function good(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const name of ['aus einem YouTube-Video', 'Bedingungen von YouTube', 'Datenschutz bei Google']) {
    const link = page.getByRole('link', { name }).first();
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect((await link.boundingBox())!.height, name).toBeGreaterThanOrEqual(44);
  }
}

test('a link to a killmail becomes a fit in the fittings', async ({ page, app, login }) => {
  await login(page, HANGAR_PILOT);
  await paste(page, app, 'https://zkillboard.com/kill/4003/');
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await expect(page.locator('[name=note]')).toHaveValue('Aus einem Killmail: https://zkillboard.com/kill/4003/');
  await shot(page, 'fit-from-killmail');
});

test('a link to a video shows its fits, and they open in the workbench and are in the library', async ({ page, app, login }) => {
  await login(page, HANGAR_PILOT);
  await paste(page, app, `https://www.youtube.com/watch?v=${EXAMPLE_VIDEO}&list=PL1`);
  await expect(page.locator('p[role=status]')).toContainText('Ein Fit aus der Beschreibung des Videos.');
  // As wide as what is in it.
  expect((await page.locator('.found').boundingBox())!.width).toBeLessThan(700);
  await good(page);
  await shot(page, 'hangar-video');

  await page.goto(`${app.url}/bibliothek?schiff=587&pilot=all5`);
  const row = page.locator('tbody tr').filter({ hasText: 'aus einem YouTube-Video' });
  await expect(row).toContainText('nicht im Zeitraum');
  await good(page);
  await row.scrollIntoViewIfNeeded();
  await shot(page, 'library-video');
  await row.getByRole('link', { name: 'Rifter', exact: true }).click();
  await expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('region', { name: 'Kernwerte' })).toContainText('Rifter');
  await expect(page.getByText('Aus der Bibliothek: aus einem YouTube-Video.').first()).toBeAttached();
  await shot(page, 'workbench-video');
});

test('an address Fitsune does not open asks for the text, in the fittings and in the workbench', async ({ page, app, login }) => {
  await login(page, HANGAR_PILOT);
  await paste(page, app, 'https://zkillboard.com.example.org/kill/1/');
  await expect(page.locator('p[role=status]')).toContainText('Fitsune öffnet keine Links zu anderen Seiten. Kopiere dort den Fit als Text');
  await expect(page.getByLabel(/^Fit als Text/)).toHaveValue('https://zkillboard.com.example.org/kill/1/');
  await shot(page, 'hangar-other-link');
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill('https://zkillboard.com/kill/4003/');
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByText('Links liest Fitsune in den Fittings')).toBeVisible();
  await page.getByLabel(/^Fit als Text/).fill(`https://youtu.be/${EXAMPLE_VIDEO}`);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByText('Links liest Fitsune in den Fittings')).toBeVisible();
  await page.getByLabel(/^Fit als Text/).fill('http://zkillboard.com/kill/4003/');
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByText('Füge nur den Link ein, ohne weiteren Text.')).toBeVisible();
  await shot(page, 'workbench-link');
});
