// Keys of the other providers: stored after the player has named the provider, never shared, and each agreed to on its own.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import postgres from 'postgres';
import { AI_KEYS } from '../../tools/fake-ai/server.ts';
import { say } from '../advisor-turns.ts';
import { expect, test } from './server.ts';

const SHOTS = process.env.SHOTS;
const [PAYER, PLAIN] = [90000821, 90000822];
const NAMES = { openai: 'OpenAI', openrouter: 'OpenRouter', eurouter: 'EUrouter' } as const;

test.use({ actionTimeout: 10_000 });
test.beforeAll(({ eve }) => {
  if (eve.characters.some(({ id }) => id === PAYER)) return;
  for (const [id, name] of [[PAYER, 'Petra Zahlerin'], [PLAIN, 'Pia Pur']] as const) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, corporation: 98000003 });
});
test.afterEach(async ({ databaseUrl }) => {
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`delete from account where id in (select account_id from character where id in (${PAYER}, ${PLAIN}))`;
  await sql.end();
});

async function good(page: Page, what: string) {
  expect((await new AxeBuilder({ page }).analyze()).violations, what).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what).toBe(true);
  expect(await page.locator('main a[href^="http"]:not([target="_blank"][rel="noopener noreferrer"])').count(), what).toBe(0);
  for (const target of await page.locator('main :is(.links a, button, summary, select, textarea, input:not([type=hidden], [type=checkbox], [type=radio]), label:has([type=radio])):visible').all()) {
    expect.soft((await target.boundingBox())!.height, `${what}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
  }
}
const says = (page: Page) => page.locator('p[role=status]:not(:empty)');
async function store(page: Page, provider: keyof typeof AI_KEYS, key = AI_KEYS[provider]) {
  await page.getByRole('combobox', { name: 'Anbieter' }).selectOption(provider);
  await page.locator('section[aria-labelledby=key]').getByLabel('Schlüssel').fill(key);
  await page.getByRole('button', { name: 'Prüfen und speichern' }).click();
}

test('a key of each provider is stored, none of them can be shared, and the player agrees again before the first question', async ({ page, app, ai, login }, { project }) => {
  test.setTimeout(180_000);
  const shoot = async (name: string) => {
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/4-${name}-${project.name === 'desktop' ? 1920 : 360}.png`, fullPage: true });
  };
  await login(page, PAYER);
  // To the share of the operator, which goes to Anthropic.
  await page.goto(`${app.url}/berater`);
  await page.getByLabel('Ich bin mindestens 18 Jahre alt.').check();
  await page.getByRole('button', { name: 'Zustimmen und Berater einschalten' }).click();
  await expect(page.getByLabel('Deine Frage')).toBeVisible();

  await page.goto(`${app.url}/konto/ki`);
  await good(page, 'without a key');
  await shoot('ohne-schluessel');
  ai.requests.length = 0;
  await store(page, 'openai', AI_KEYS.openrouter);
  await expect(says(page)).toContainText('Du hast OpenAI gewählt, aber so beginnt ein Schlüssel von OpenRouter.');
  await store(page, 'openai', 'mein Passwort');
  await expect(says(page)).toContainText('Das ist kein Schlüssel, den Fitsune kennt.');
  expect(ai.requests).toHaveLength(0);

  for (const [id, name] of Object.entries(NAMES) as [keyof typeof NAMES, string][]) {
    await page.goto(`${app.url}/konto/ki`);
    await store(page, id);
    await expect(says(page)).toHaveText('Dein Schlüssel ist gespeichert.');
    await expect(page.locator('section[aria-labelledby=key]')).toContainText(`Schlüssel von ${name}, der auf „${AI_KEYS[id].slice(-4)}“ endet`);
    expect(await page.content()).not.toContain(AI_KEYS[id]);
    const mine = page.getByRole('region', { name: 'Dein Schlüssel für andere' });
    await expect(mine).toContainText(`Einen Schlüssel von ${name} kannst du nur für deine eigenen Fragen nutzen.`);
    await expect(mine.getByLabel('US-Dollar im Monat')).toHaveCount(0);
    await expect(mine.getByLabel('Genauer Name in EVE')).toHaveCount(0);
    await page.locator('details.fold', { has: page.locator('summary', { hasText: new RegExp(`^${name}$`) }) }).locator('summary').click();
    await good(page, `a key of ${name}`);
    await shoot(`schluessel-${id}`);

    await page.goto(`${app.url}/berater`);
    const own = page.getByRole('radio', { name: /Dein eigener Schlüssel/ });
    await expect(own).toBeDisabled();
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(page.getByText(`Stimme dafür zuerst unten den Fragen an ${name} zu.`)).toBeVisible();
    await good(page, `not agreed to ${name}`);
    await shoot(`zustimmung-${id}`);
    await page.getByLabel('Ich bin mindestens 18 Jahre alt.').check();
    await page.getByRole('button', { name: 'Zustimmen und Berater einschalten' }).click();
    await expect(own).toBeChecked();
    await page.getByLabel('Deine Frage').fill('Was fliege ich heute?');
    ai.requests.length = 0;
    ai.script([say()]);
    await page.getByRole('button', { name: 'Fragen', exact: true }).click();
    await page.waitForURL(/\/berater\/[0-9a-f-]{36}$/);
    await expect(page.locator('main')).toContainText('Nimm das hier.', { timeout: 20_000 });
    expect(ai.requests.every(({ headers }) => headers['x-api-key'] === undefined)).toBe(true);
    expect(ai.requests.filter(({ headers }) => headers.authorization === `Bearer ${AI_KEYS[id]}`).length).toBeGreaterThan(0);
  }
  await page.goto(`${app.url}/konto`);
  await expect(page.getByText('Dem hast du zugestimmt')).toHaveCount(4);
  await good(page, 'account');
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('a key is stored, and an unknown provider is said', async ({ page, app, login }) => {
    await login(page, PLAIN);
    await page.goto(`${app.url}/konto/ki`);
    await store(page, 'openai', AI_KEYS.eurouter);
    await expect(says(page)).toContainText('so beginnt ein Schlüssel von EUrouter');
    await store(page, 'openai');
    await expect(says(page)).toHaveText('Dein Schlüssel ist gespeichert.');
  });
});
