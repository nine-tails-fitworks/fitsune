import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, HANGAR_PILOT, test } from './server.ts';

const NEULING = 90000003;
const PICTURES = 'https://images.evetech.net/**';
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test.beforeEach(({ page }) => page.route(PICTURES, (route) => route.fulfill({ contentType: 'image/png', body: PIXEL })));

/** Pastes a fit and opens the fittings in the browser. */
async function hangarWith(page: Page, app: { url: string }, fit: string) {
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(fit);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await page.getByRole('link', { name: 'Fittings', exact: true }).click();
  await page.waitForURL(`${app.url}/fits`);
}

test('every page is accessible, fits the screen and follows the policy', async ({ page, app, login }) => {
  const problems: string[] = [];
  // Edge reports the status of the missing page itself as an error.
  page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/gibt-es-nicht') && problems.push(m.text()));
  const check = async (path: string) => {
    await page.goto(app.url + path);
    await expect(page.getByRole('heading', { level: 1 }), path).toHaveCount(1);
    expect((await new AxeBuilder({ page }).analyze()).violations, path).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
    // These pages have no links in running text, which would be exempt.
    for (const target of await page.locator('main a:visible, button:visible, select:visible, textarea:visible, input:not([type=hidden], [type=checkbox]):visible, label:has([type=checkbox]):visible').all()) {
      expect.soft((await target.boundingBox())!.height, `${path}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
    }
  };
  await check('/');
  await check('/datenschutz');
  await check('/gibt-es-nicht');
  await login(page, HANGAR_PILOT);
  await hangarWith(page, app, '[Rifter, Example]');
  // The second character brings the forms that the main does not have.
  await page.goto(`${app.url}/crew`);
  await page.getByRole('button', { name: 'Alt verknüpfen' }).click();
  await page.getByRole('button', { name: 'Alpha Testpilot' }).click();
  await expect(page.getByRole('img', { name: 'Fuchs-Mechanikerin mit 2 Schweifen' })).toBeVisible();
  for (const path of ['/', '/bibliothek', '/fits', `/fits?character=${HANGAR_PILOT}`, '/fits?q=nichts', '/hangar', '/hangar?gruppe=kategorie&q=nichts', '/einkauf', '/berater', '/crew', '/gruppen', '/konto', '/konto/ki', '/gibt-es-nicht']) await check(path);
  expect(problems).toEqual([]);
});

test('the crew page still warns about a single login and shows a tail per character', async ({ page, app, login }) => {
  await login(page, NEULING);
  await page.goto(`${app.url}/crew`);
  await expect(page.getByText('Richte einen zweiten Login ein.')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Fuchs-Mechanikerin mit einem Schweif' })).toBeVisible();
});

test('the search in the fittings filters and can be undone', async ({ page, app, login }) => {
  await login(page, HANGAR_PILOT);
  await hangarWith(page, app, '[Punisher, Goldstück]');
  const own = page.getByRole('link', { name: 'Goldstück' }).first();
  await page.getByLabel('Name, Schiff, Klasse oder Tag').fill('punisher');
  await page.getByRole('button', { name: 'Suchen' }).click();
  await expect(page).toHaveURL(/\?q=punisher/);
  await expect(own).toBeInViewport();
  await page.getByLabel('Name, Schiff, Klasse oder Tag').fill('gibt es nicht');
  await page.getByRole('button', { name: 'Suchen' }).click();
  await expect(page.getByText('Kein Fit passt zu „gibt es nicht“.')).toBeVisible();
  await page.getByRole('link', { name: 'Alle Fits zeigen' }).click();
  await expect(own).toBeVisible();
});

test('a picture that fails before the page has started becomes a drawing with the same name', async ({ page, app, login }) => {
  // This player has no other fits, whose pictures could fail later.
  await login(page, NEULING);
  await hangarWith(page, app, '[Rifter, Example]');
  await page.route(PICTURES, (route) => route.abort());
  const { promise: failed, resolve: startPage } = Promise.withResolvers<void>();
  await page.route('**/*.js', async (route) => {
    await failed;
    await route.continue();
  });
  await page.goto(`${app.url}/fits`, { waitUntil: 'commit' });
  const drawing = page.locator('svg[role=img][aria-label=Rifter]');
  await expect(page.locator('img[alt=Rifter]')).toHaveJSProperty('complete', true);
  await expect(drawing).toHaveCount(0);
  startPage();
  await expect(drawing).toBeVisible();
  await expect(page.locator('main img')).toHaveCount(0);
});

test('a picture that fails later becomes a drawing, one that loads stays', async ({ page, app, login }) => {
  await login(page, HANGAR_PILOT);
  await hangarWith(page, app, '[Rifter, Example]');
  await page.goto(`${app.url}/fits`);
  await expect(page.getByRole('img', { name: 'Rifter' }).first()).toHaveJSProperty('tagName', 'IMG');
  await page.getByRole('link', { name: 'Crew' }).click();
  await page.waitForURL(`${app.url}/crew`);
  // A picture the browser has in memory is not asked for again, so this is another ship.
  await page.route(PICTURES, (route) => route.abort());
  await hangarWith(page, app, '[Slasher, Example]');
  await expect(page.locator('svg[role=img][aria-label=Slasher]').first()).toBeVisible();
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('a missing picture leaves the name of the ship, and the search works', async ({ page, app, login }) => {
    await page.route(PICTURES, (route) => route.abort());
    await login(page, HANGAR_PILOT);
    await hangarWith(page, app, '[Rifter, Example]');
    await expect(page.getByRole('img', { name: 'Rifter' }).first()).toBeVisible();
    await expect(page.getByText('Rifter, Schaden', { exact: true }).first()).toBeVisible();
    await page.getByLabel('Name, Schiff, Klasse oder Tag').fill('rifter');
    await page.getByRole('button', { name: 'Suchen' }).click();
    await expect(page.getByRole('link', { name: 'Example' }).first()).toBeVisible();
  });
});
