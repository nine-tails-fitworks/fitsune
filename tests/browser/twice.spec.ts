import type { Page } from '@playwright/test';
import { expect, test, tool } from './server.ts';

const HASTY = 90000069;

test.beforeEach(({ eve }) => {
  if (!eve.characters.some(({ id }) => id === HASTY)) eve.characters.push({ ...eve.characters[0]!, id: HASTY, name: 'Hastig Testpilot', owner: `owner-${HASTY}`, fittings: [] });
});

/** What is sent to this action. Each answer takes so long that the second click comes before it. */
async function sent(page: Page, action: string) {
  const all: string[] = [];
  await page.route((url) => url.search.includes(`/${action}`), async (route) => {
    all.push(route.request().method());
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue().catch(() => {});
  });
  return all;
}

test('a double click saves a fit once, on a form that loads the next page', async ({ page, app, login }) => {
  await login(page, HASTY);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Nur einmal]');
  const posts = await sent(page, 'create');
  await page.getByRole('button', { name: 'Speichern' }).dblclick({ delay: 60 });
  await expect(page).toHaveURL(/\/fits\/[\da-f-]{36}/);
  expect(posts).toEqual(['POST']);
  await page.goto(`${app.url}/fits`);
  await expect(page.getByRole('link', { name: 'Nur einmal' })).toHaveCount(1);
});

test('a double click makes one link, and after the answer the button makes the next', async ({ page, app, login }) => {
  await login(page, HASTY);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Zwei Links]');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page).toHaveURL(/\/fits\/[\da-f-]{36}/);
  await page.goto(page.url().replace(/\?.*/, ''));
  await tool(page, 'Link zum Teilen');
  const dialog = page.getByRole('dialog', { name: 'Link zum Teilen' });
  const make = dialog.getByRole('button', { name: 'Link erstellen' });
  const open = dialog.getByRole('button', { name: 'Beenden' });
  const posts = await sent(page, 'share');
  await make.dblclick({ delay: 60 });
  await expect(open).toHaveCount(1);
  expect(posts).toHaveLength(1);
  await make.click();
  await expect(open).toHaveCount(2);
});

test('another input is no double click, and the last one counts', async ({ page, app, login }) => {
  await login(page, HASTY);
  await page.goto(`${app.url}/einkauf/plaetze`);
  const cost = page.locator('form.cost').first();
  const field = cost.getByRole('textbox');
  const posts = await sent(page, 'cost');
  for (const value of ['5', '50', '5']) {
    await field.fill(value);
    await field.press('Enter');
    await page.waitForTimeout(100);
  }
  // The same once more.
  await field.press('Enter');
  await expect.poll(() => posts.length).toBe(3);
  await page.waitForTimeout(1500);
  expect(posts).toHaveLength(3);
  await page.reload();
  await expect(field).toHaveValue('5');
});
