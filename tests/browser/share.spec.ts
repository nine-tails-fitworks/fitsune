import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { changeFit, expect, test, tool } from './server.ts';

const SHARER = 90000064;
const SHOTS = process.env.SHOTS_DIR;
const FIT = `[Rifter, Zum Teilen]
Damage Control I
200mm Steel Plates I

1MN Afterburner I

200mm AutoCannon I, Republic Fleet EMP S
200mm AutoCannon I, Republic Fleet EMP S

Hobgoblin I x2`;

test.beforeEach(({ eve }) => {
  if (!eve.characters.some(({ id }) => id === SHARER)) eve.characters.push({ ...eve.characters[0]!, id: SHARER, name: 'Tessa Testpilot', owner: `owner-${SHARER}`, fittings: [] });
});

async function sound(page: Page, name: string) {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
  // A box is pressed at its words too.
  for (const target of await page.locator('main button:visible, main input:not([type=checkbox]):visible, main label:has([type=checkbox]):visible, main a.button:visible').all()) {
    expect.soft((await target.boundingBox())!.height, `${name}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
  }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${page.viewportSize()!.width}.png`, fullPage: page.viewportSize()!.width === 360 });
}
async function newFit(page: Page, url: string): Promise<string> {
  await page.goto(`${url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(FIT);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  return new URL(page.url()).pathname;
}
const wide = (page: Page) => page.viewportSize()!.width !== 360;

test('share a fit, open it without a login, build on, and end it', async ({ page, context, app, login, browser }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await login(page, SHARER);
  const path = await newFit(page, app.url);
  await page.goto(app.url + path);
  await tool(page, 'Link zum Teilen');
  const dialog = page.getByRole('dialog', { name: 'Link zum Teilen' });
  await expect(dialog).toContainText('auch Implantate, Booster und Fracht');
  await dialog.getByRole('button', { name: 'Link erstellen' }).focus();
  // Something that would be gone if the page loaded again.
  await page.evaluate(() => Object.assign(window, { stays: true }));
  await page.keyboard.press('Enter');
  const field = dialog.getByLabel(/^Neuer Link/);
  await expect(field).toHaveValue(/\/teilen\/[\w-]{43}$/);
  const link = await field.inputValue();
  await dialog.getByRole('button', { name: 'Link kopieren' }).click();
  await expect(dialog.getByText('Der Link ist kopiert.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  expect(await page.evaluate(() => 'stays' in window)).toBe(true);
  await sound(page, 'fit-link');
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  const values = await page.locator('.core dl').innerText();

  const other = await (await browser.newContext({ viewport: page.viewportSize() })).newPage();
  const [prices, referrers]: [string[], (string | undefined)[]] = [[], []];
  await other.route('https://images.evetech.net/**', async (route) => {
    referrers.push((await route.request().allHeaders())['referer']);
    await route.abort();
  });
  other.on('request', (request) => request.url().endsWith('/preise') && prices.push(request.url()));
  await other.goto(link);
  await expect(other.getByRole('heading', { level: 1, name: 'Zum Teilen' })).toBeVisible();
  const parts = other.getByRole('region', { name: 'Teile' });
  await expect(parts).toContainText('2 × 200mm AutoCannon I (Republic Fleet EMP S)', { timeout: 30_000 });
  await expect(parts).toContainText('2 × Hobgoblin I');
  // The same as the workbench says with all skills at V.
  expect(await other.locator('.core dl').innerText()).toBe(values);
  await expect(other.getByText('Tessa')).toHaveCount(0);
  for (const size of wide(page) ? [{ width: 1366, height: 768 }, { width: 1920, height: 950 }] : [{ width: 360, height: 800 }]) {
    await other.setViewportSize(size);
    await sound(other, 'geteilt');
  }
  expect(prices).toEqual([]);
  expect(referrers.length).toBeGreaterThan(0);
  expect(referrers.filter(Boolean)).toEqual([]);

  await other.getByRole('link', { name: 'In der Werkbank öffnen' }).click();
  await expect(other.getByRole('heading', { level: 1, name: 'Zum Teilen' })).toBeVisible({ timeout: 30_000 });
  await expect(other).toHaveURL(link.replace('/teilen/', '/werkbank?teilen='));
  await other.getByRole('button', { name: 'Werkbank schließen' }).click();
  await expect(other).toHaveURL(link);
  await other.getByRole('link', { name: 'In der Werkbank öffnen' }).click();
  await changeFit(other);
  await expect(other).toHaveURL(`${app.url}/werkbank`);
  await expect.poll(() => other.evaluate(() => localStorage.getItem('fitsune.draft.neu'))).toContain('Zum Teilen');
  // Now a draft waits, and it is not written over.
  await other.goto(link.replace('/teilen/', '/werkbank?teilen='));
  await expect(other.getByRole('region', { name: 'Dein Entwurf' })).toContainText('Zum Teilen', { timeout: 30_000 });
  await expect(other.getByRole('heading', { level: 1, name: 'Zum Teilen' })).toBeVisible();

  await page.goto(`${app.url}/konto`);
  await expect(page.locator('.card').filter({ hasText: 'Zum Teilen' }).first()).toBeVisible();
  await sound(page, 'konto-links');
  await page.goto(app.url + path);
  await tool(page, 'Link zum Teilen');
  await dialog.getByRole('button', { name: 'Beenden' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Der Link ist beendet');
  await expect(dialog.getByText('Offene Links')).toHaveCount(0);
  await other.goto(link);
  await expect(other.getByText('Diesen Link gibt es nicht oder nicht mehr.')).toBeVisible();
  await other.context().close();
});

test('with the keyboard two links one after the other, and the focus stays where it was', async ({ page, app, login }) => {
  await login(page, SHARER);
  await page.goto(app.url + (await newFit(page, app.url)));
  await tool(page, 'Link zum Teilen');
  const dialog = page.getByRole('dialog', { name: 'Link zum Teilen' });
  const [make, field] = [dialog.getByRole('button', { name: 'Link erstellen' }), dialog.getByLabel(/^Neuer Link/)];
  await make.focus();
  await page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]')!;
    new MutationObserver(() => Object.assign(window, { moved: true })).observe(dialog, { attributeFilter: ['open'] });
  });
  let last = '';
  for (const count of [1, 2]) {
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('listitem')).toHaveCount(count);
    await expect(field).not.toHaveValue(last);
    last = await field.inputValue();
    await expect(make).toBeFocused();
  }
  expect(await page.evaluate(() => 'moved' in window)).toBe(false);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Werkzeuge', exact: true })).toBeFocused();
});

test('without scripts a link is made, read as text and ended', async ({ page: scripted, app, login, browser }) => {
  const page = await (await browser.newContext({ viewport: scripted.viewportSize(), javaScriptEnabled: false })).newPage();
  await login(page, SHARER);
  await page.goto(app.url + (await newFit(page, app.url)));
  await page.locator('summary').filter({ hasText: 'Link zum Teilen' }).click();
  await page.getByRole('button', { name: 'Link erstellen' }).click();
  const link = await page.getByLabel(/^Neuer Link/).inputValue();
  const address = page.url();
  await page.goto(link);
  await expect(page.getByRole('heading', { level: 1, name: 'Zum Teilen' })).toBeVisible();
  await expect(page.locator('main pre')).toContainText('200mm AutoCannon I');
  // axe needs scripts in the page.
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/geteilt-ohne-skripte-${page.viewportSize()!.width}.png` });
  await page.goto(address.replace(/\?.*/, ''));
  await page.locator('summary').filter({ hasText: 'Link zum Teilen' }).click();
  await page.getByRole('button', { name: 'Beenden' }).click();
  expect((await page.goto(link))!.status()).toBe(404);
  await page.context().close();
});

test('a long name can be read in full on a phone', async ({ page, app, login, browser }) => {
  test.skip(wide(page), 'there it is cut, and the title has it');
  await login(page, SHARER);
  const name = 'Ein sehr langer Name, den sich jemand für die Nacht am Samstag ausgedacht hat, und einwortohnejedenumbruch';
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(FIT.replace('Zum Teilen', name));
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await tool(page, 'Link zum Teilen');
  await page.getByRole('button', { name: 'Link erstellen' }).click();
  const link = await page.getByLabel(/^Neuer Link/).inputValue();
  const other = await (await browser.newContext({ viewport: page.viewportSize() })).newPage();
  await other.goto(link);
  await expect(other.locator('.core')).toBeVisible({ timeout: 30_000 });
  const heading = other.getByRole('heading', { level: 1, name });
  expect(await heading.evaluate((one) => one.scrollWidth <= one.clientWidth && one.scrollHeight <= one.clientHeight + 4)).toBe(true);
  await sound(other, 'geteilt-langer-name');
  await other.context().close();
});
