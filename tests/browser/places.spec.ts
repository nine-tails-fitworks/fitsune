import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import postgres from 'postgres';
import { expect, test } from './server.ts';

// Characters of their own, because the places stay with the account.
const TRADERS = [90000051, 90000052, 90000053] as const;
const COURT = 1_045_000_000_001;
const LATER = 1_045_000_000_002;

test.beforeEach(async ({ eve, databaseUrl }) => {
  for (const [i, id] of TRADERS.entries()) {
    if (!eve.characters.some((c) => c.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name: `Handel ${i + 1} Testpilot`, owner: `owner-trade-${i}` });
  }
  eve.structures.set(COURT, { name: 'Nordhof - Markt der Füchse mit einem ziemlich langen Namen', orders: [] });
  eve.structures.set(LATER, { name: 'Nordhof - Zweiter Markt', orders: [] });
  // Both window sizes use the same characters.
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`delete from market_place`;
  await sql`delete from structure_access`;
  await sql.end();
});

const names = (page: Page) => page.locator('ol .card h2');
async function open(page: Page, app: { url: string }) {
  await page.goto(`${app.url}/crew`);
  await page.getByRole('link', { name: 'Handelsplätze' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Handelsplätze' })).toBeVisible();
}
async function check(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const target of await page.locator('main button, main select, main input:not([type=hidden])').all()) {
    const { width, height } = (await target.boundingBox())!;
    expect.soft(Math.min(width, height), await target.innerText()).toBeGreaterThanOrEqual(44);
  }
}

test('places are found, added, sorted with the keyboard, priced and removed without a new page', async ({ page, app, login }) => {
  await login(page, TRADERS[0]);
  await open(page, app);
  await expect(names(page)).toHaveCount(5);
  await expect(names(page).first()).toHaveText(/^1\. Jita IV.*\(Standard\)$/);

  await page.getByLabel(/^Station oder Struktur/).fill('nordhof');
  await page.getByRole('button', { name: 'Suchen' }).click();
  const found = page.getByRole('list', { name: 'Gefunden' });
  await expect(found.getByRole('listitem')).toHaveCount(2);
  await check(page);
  await found.getByRole('button', { name: /Füchse/ }).click();
  await expect(names(page)).toHaveCount(6);
  // The results stay, so that the next one can be added.
  await expect(found.getByText('Schon in deiner Liste')).toHaveCount(1);
  await expect(found.getByRole('button', { name: /Zweiter/ })).toBeVisible();

  const up = page.getByRole('button', { name: /Füchse.* nach oben/ });
  await up.focus();
  for (let i = 5; i > 0; i--) {
    await page.keyboard.press('Enter');
    await expect(names(page).nth(i - 1)).toContainText('Füchse');
    await expect(up).toBeFocused();
  }
  await expect(up).toHaveAttribute('aria-disabled', 'true');
  await expect(names(page).first()).toHaveText(/Füchse.*\(Standard\)$/);

  const cost = page.getByRole('textbox', { name: /^ISK je m³ von Nordhof/ });
  await cost.fill('1.250,5');
  await cost.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Die Transportkosten sind gespeichert.');
  await page.reload();
  await expect(cost).toHaveValue('1250,50');
  await page.getByRole('button', { name: /^Entfernen ?: Jita/ }).click();
  await expect(names(page)).toHaveCount(5);
  await page.getByRole('button', { name: 'Jita hinzufügen' }).click();
  await expect(names(page).last()).toContainText('Jita');
  await check(page);
});

test('a place that refuses says so, and is asked again on a click', async ({ page, app, eve, login, databaseUrl }) => {
  await login(page, TRADERS[1]);
  await open(page, app);
  await page.getByLabel(/^Station oder Struktur/).fill('nordhof');
  await page.getByRole('button', { name: 'Suchen' }).click();
  await page.getByRole('button', { name: /^Hinzufügen ?: .*Zweiter/ }).click();
  await expect(names(page)).toHaveCount(6);
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`update structure_access set refused = true, proved_at = null`;
  await sql.end();
  await page.reload();
  const card = page.locator('ol .card').last();
  await expect(card).toContainText('Kein Zugang.');
  await check(page);
  eve.requests.length = 0;
  await card.getByRole('button', { name: /^Noch einmal prüfen/ }).click();
  await expect(page.getByRole('status')).toHaveText('Du hast dort wieder Zugang.');
  await expect(card).not.toContainText('Kein Zugang.');
  expect(eve.requests.filter(({ route }) => route.startsWith('GET /markets'))).toHaveLength(1);
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('the same works with forms', async ({ page, app, login }) => {
    await login(page, TRADERS[2]);
    await open(page, app);
    await page.getByLabel(/^Station oder Struktur/).fill('nordhof');
    await page.getByRole('button', { name: 'Suchen' }).click();
    await page.getByRole('button', { name: /^Hinzufügen ?: .*Füchse/ }).click();
    await expect(names(page).last()).toContainText('Füchse');
    await page.getByRole('button', { name: /Füchse.* nach oben/ }).click();
    await expect(names(page).nth(4)).toContainText('Füchse');
    await page.getByRole('textbox', { name: /^ISK je m³ von Nordhof/ }).fill('viel');
    await page.getByRole('button', { name: /^Speichern ?: .*Nordhof/ }).click();
    await expect(page.getByRole('status')).toContainText('0 bis 1.000.000 ISK');
    await page.getByRole('button', { name: /^Entfernen ?: Nordhof/ }).click();
    await expect(names(page)).toHaveCount(5);
  });
});
