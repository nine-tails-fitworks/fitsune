import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, HANGAR_PILOT, test } from './server.ts';

const KEY = 'sk-ant-api03-browser-0123456789abcdef-WXYZ';

async function clean(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const target of await page.locator('.advisor').locator('button, summary, input:not([type=hidden], [type=checkbox]), label:has([type=checkbox])').all()) {
    expect.soft((await target.boundingBox())!.height, await target.innerText()).toBeGreaterThanOrEqual(44);
  }
}

test('a player agrees, stores an own key, and takes both back', async ({ page, app, ai, login }) => {
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await login(page, HANGAR_PILOT);
  await page.goto(`${app.url}/konto`);
  const status = page.locator('p[role=status]:not(:empty)');
  const advisor = page.locator('.advisor');
  await expect(advisor).toContainText('KI-Attrappe');
  const agree = page.getByRole('button', { name: 'Zustimmen und Berater einschalten' });
  // Without the box the browser sends nothing.
  await agree.click();
  await expect(status).toHaveCount(0);
  await page.getByLabel('Ich bin mindestens 18 Jahre alt.').check();
  await agree.click();
  await expect(status).toHaveText('Du hast dem KI-Berater zugestimmt.');
  await expect(advisor).toContainText('noch 10 von 10 Fragen');
  await page.getByText('Dem hast du zugestimmt').click();
  await expect(page.getByRole('heading', { name: 'Das geht nie an die KI' })).toBeVisible();
  await expect(agree).toHaveCount(0);

  await clean(page);

  await advisor.getByRole('link', { name: 'Eigener Schlüssel und KI-Freigaben' }).click();
  await expect(page.getByRole('heading', { name: 'KI-Freigaben', level: 1 })).toBeVisible();
  const key = page.locator('section[aria-labelledby=key]');
  const field = page.getByLabel('Schlüssel', { exact: true });
  await expect(field).toHaveAttribute('type', 'password');
  await page.getByRole('combobox', { name: 'Anbieter' }).selectOption('anthropic');
  await field.fill(KEY);
  await page.getByRole('button', { name: 'Prüfen und speichern' }).click();
  await expect(status).toHaveText('Dein Schlüssel ist gespeichert.');
  await expect(key).toContainText('endet');
  await expect(key).toContainText('WXYZ');
  expect(await page.content()).not.toContain('sk-ant-api03');
  expect(page.url()).not.toContain('sk-ant');
  expect(ai.requests.map(({ route }) => route)).toEqual(['GET /v1/models']);

  await page.getByRole('button', { name: 'Schlüssel löschen' }).click();
  await expect(status).toContainText('Soll dein Schlüssel gelöscht werden?');
  await page.waitForTimeout(1100);
  await page.getByRole('button', { name: 'Ja, löschen' }).click();
  await expect(status).toContainText('Dein Schlüssel ist gelöscht.');
  await page.getByRole('link', { name: 'Konto', exact: true }).first().click();
  await expect(advisor).toBeVisible();
  await page.getByRole('button', { name: 'Zustimmung zurücknehmen' }).click();
  await expect(status).toContainText('zurückgenommen');
  await expect(agree).toBeVisible();
  await clean(page);
  expect(problems).toEqual([]);
});
