// The account, the crew, who may enter and the privacy page for somebody who reads English.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import postgres from 'postgres';
import { OWNER } from '../server/ai-payers.ts';
import { ADDRESS_HEADER } from '../server/harness.ts';
import { inEnglish, noGerman } from './english.ts';
import { expect, test } from './server.ts';

const [PILOT, ALT] = [90000881, 90000882];
const SHOTS = process.env.SHOTS_DIR;

const reset = async (databaseUrl: string) => {
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`delete from access_entry`;
  await sql`delete from access_setting`;
  await sql`delete from account where id in (select account_id from character where id in (${OWNER}, ${PILOT}, ${ALT}))`;
  await sql.end();
};
test.beforeEach(async ({ eve, databaseUrl }) => {
  for (const [id, name] of [[OWNER, 'Olaf Testpilot'], [PILOT, 'Piet Testpilot'], [ALT, 'Arno Testpilot']] as const) {
    if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: id === OWNER ? 'owner' : `owner-${id}`, fittings: [] });
  }
  await reset(databaseUrl);
});
test.afterEach(({ databaseUrl }) => reset(databaseUrl));

const status = (page: Page) => page.locator('main p[role=status]:not(:empty)').first();
async function good(page: Page, name: string, within?: string) {
  await noGerman(page, { within });
  const before = page.viewportSize()!;
  for (const width of test.info().project.name === 'desktop' ? [1280, 360] : [360]) {
    await page.setViewportSize({ width, height: 800 });
    expect((await new AxeBuilder({ page }).analyze()).violations, `${name} ${width}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${width}`).toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize(before);
}

test('the crew and the account', async ({ page, app, login }) => {
  await login(page, PILOT);
  await inEnglish(page, app);
  await page.goto(`${app.url}/crew`);
  await expect(page.getByRole('heading', { level: 1, name: 'Crew' })).toBeVisible();
  await page.getByRole('button', { name: 'Link alt' }).click();
  await page.getByRole('button', { name: 'Arno Testpilot' }).click();
  await page.waitForURL(`${app.url}/crew`);
  const alt = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Arno Testpilot' }) });
  // The numbers and the age come from the server.
  await expect(alt).toContainText(/4 skills, \d implants?\. As of .* \(\d minutes? ago\)/);
  await alt.locator('summary').click();
  await alt.getByRole('switch', { name: 'Killmails for Arno Testpilot' }).click();
  await expect(alt).toContainText('Permissions of Arno Testpilot: 9 of 10 on');
  await page.getByRole('button', { name: 'Check corp and alliance' }).click();
  await expect(status(page)).toContainText('Corp and alliance are checked.');
  await good(page, 'crew');
  await alt.getByRole('button', { name: /Give login right$/ }).click();
  await expect(status(page)).toHaveText('The character may log in now.');
  // Whether it is still open depends on whether the page had come to life at the first click.
  if (!(await alt.locator('details').evaluate((details: HTMLDetailsElement) => details.open))) await alt.locator('summary').click();
  await alt.getByRole('button', { name: /^End all permissions at EVE/ }).click();
  await expect(status(page)).toContainText('All permissions are ended at EVE');
  await expect(alt.getByRole('button', { name: /^Renew permissions/ })).toBeVisible();
  await noGerman(page);

  await page.goto(`${app.url}/konto`);
  await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
  await expect(page.getByText(/\(this session\)\. Logged in since .*, last active /)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete account for good' })).toBeVisible();
  // What the adviser says in between has a test of its own.
  await good(page, 'account', 'main > :not(.advisor)');
  await page.getByLabel('Type “Piet Testpilot” to confirm').fill('Piet');
  await page.getByRole('button', { name: 'Delete account for good' }).click();
  await expect(status(page)).toHaveText('The name is not right. Nothing was deleted.');
  await page.getByLabel('Type “Piet Testpilot” to confirm').fill('Piet Testpilot');
  await page.getByRole('button', { name: 'Delete account for good' }).click();
  await expect(status(page)).toHaveText('Your account is deleted.');
});

test('the operator, and somebody who is turned away', async ({ page, app, login, browser }) => {
  const other = await (await browser.newContext({ viewport: page.viewportSize(), extraHTTPHeaders: { [ADDRESS_HEADER]: '203.0.113.78' } })).newPage();
  await login(page, OWNER);
  await login(other, PILOT);
  await inEnglish(page, app);
  await inEnglish(other, app);
  await page.goto(`${app.url}/konto`);
  await page.getByRole('link', { name: 'Who may enter' }).click();
  await expect(page.getByRole('heading', { name: 'Right now: Everybody' })).toBeVisible();
  await page.getByRole('button', { name: 'Only those on the list' }).click();
  await expect(status(page)).toHaveText('Look at the number above once more. Then press “Yes, switch”.');
  await expect(page.locator('#out')).toContainText(/\d of \d+ accounts? would be locked out\./);
  await page.getByRole('button', { name: /^No/ }).click();
  await expect(status(page)).toHaveText('It stays as it is.');
  await page.getByLabel('Exact name in EVE').fill('Piet Testpilot');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: /^Block/ }).click();
  await expect(status(page)).toHaveText('Piet Testpilot is blocked. This logged out 1 account.');
  await expect(page.getByRole('region', { name: 'Blocked' })).toContainText('1 of at most 500 entries');
  await good(page, 'access');

  await other.goto(app.url);
  await other.getByRole('button', { name: 'Log in with EVE' }).click();
  await other.getByRole('button', { name: 'Piet Testpilot' }).click();
  await expect(other.getByRole('heading', { level: 1, name: 'No access' })).toBeVisible();
  await expect(other.getByRole('button', { name: 'Delete my data for good' })).toBeVisible();
  await good(other, 'refused');
  await other.context().close();
});

test('the privacy page without a login', async ({ page, app }) => {
  await inEnglish(page, app);
  await page.goto(`${app.url}/datenschutz`);
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible();
  await expect(page.getByText('sprache')).toHaveCount(1);
  await good(page, 'privacy');
});
