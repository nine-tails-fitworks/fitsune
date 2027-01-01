// The operator decides who may log in: one browser of the operator, another of somebody who is thrown out.
import AxeBuilder from '@axe-core/playwright';
import type { Browser, Page } from '@playwright/test';
import postgres from 'postgres';
import { ACCESS_TEXTS } from '../../src/lib/access.ts';
import { OWNER } from '../server/ai-payers.ts';
import { ADDRESS_HEADER } from '../server/harness.ts';
import { expect, test } from './server.ts';

/** Where the pictures of the pages go, for somebody who wants to look at them. */
const SHOTS = process.env.SHOTS;
const [CORPORATION, VICTIM] = [98000301, 90000901];

test.use({ actionTimeout: 10_000 });

test.beforeAll(({ eve }) => {
  if (eve.corporations.some(({ id }) => id === CORPORATION)) return;
  eve.corporations.push({ id: CORPORATION, name: 'Verein der ausgesprochen neugierigen Nachbarn', ticker: 'NACHB', ceo: VICTIM });
  eve.characters.push({ ...eve.characters[0]!, id: OWNER, name: 'Olaf Testpilot', owner: 'owner', corporation: 98000003 });
  eve.characters.push({ ...eve.characters[0]!, id: VICTIM, name: 'Nele Nachbarin', owner: 'owner-nele', corporation: CORPORATION });
});
/** The other tests of this worker use the same database. */
const reset = async (databaseUrl: string) => {
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`delete from access_entry`;
  await sql`delete from access_setting`;
  // The fixture makes an owner who has never logged in.
  await sql`delete from account where id in (select account_id from character where id in (${OWNER}, ${VICTIM}))`;
  await sql.end();
};
test.beforeEach(({ databaseUrl }) => reset(databaseUrl));
test.afterEach(({ databaseUrl }) => reset(databaseUrl));

async function good(page: Page, name: string) {
  const own = page.viewportSize()!;
  for (const width of own.width < 700 ? [360] : [1024, 1280, 1920]) {
    await page.setViewportSize({ width, height: own.height });
    expect((await new AxeBuilder({ page }).analyze()).violations, `${name} ${width}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${width}`).toBe(true);
    for (const target of await page.locator('main :is(.links a, button, textarea, label.one, input:not([type=hidden], [type=checkbox])):visible').all()) {
      expect.soft((await target.boundingBox())!.height, `${name} ${width}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
    }
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/zugang-${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize(own);
}
/** Somebody else at another computer. */
async function visitor(browser: Browser, page: Page): Promise<Page> {
  const context = await browser.newContext({ viewport: page.viewportSize(), extraHTTPHeaders: { [ADDRESS_HEADER]: '203.0.113.77' } });
  await context.route(({ hostname }) => !['localhost', '127.0.0.1'].includes(hostname), (route) => route.abort());
  return context.newPage();
}
const says = (page: Page) => page.locator('p[role=status]:not(:empty)');
async function find(page: Page, name: string) {
  await page.getByLabel('Genauer Name in EVE').fill(name);
  await page.getByRole('button', { name: 'Suchen' }).click();
  await expect(says(page)).toContainText('Gefunden:');
  await expect(page.locator('.found')).toContainText(name);
}
const tryToEnter = async (page: Page, url: string, name: string) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Mit EVE anmelden' }).click();
  await page.getByRole('button', { name }).click();
};

test('the operator blocks a corporation, and somebody of it is out at once and can only delete', async ({ page, browser, app, login }) => {
  test.setTimeout(180_000);
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  const other = await visitor(browser, page);
  // First, because the login of anybody else makes an owner up.
  await login(page, OWNER);
  await login(other, VICTIM);
  await page.goto(`${app.url}/konto`);
  await page.getByRole('link', { name: 'Wer hinein darf' }).click();
  await expect(page.getByRole('heading', { name: 'Zurzeit: Alle' })).toBeVisible();
  await good(page, 'alle');

  await find(page, 'Verein der ausgesprochen neugierigen Nachbarn');
  await page.getByLabel('Notiz').fill('Haben im Herbst unsere Doktrinen weitergegeben');
  await good(page, 'gefunden');
  await page.getByRole('button', { name: /^Sperren/ }).click();
  await expect(says(page)).toHaveText('Verein der ausgesprochen neugierigen Nachbarn ist gesperrt. 1 Konto ist damit abgemeldet.');
  await expect(says(page)).toBeFocused();
  await find(page, 'Mara Testpilot');
  await page.getByRole('button', { name: /^Hineinlassen/ }).click();
  await expect(says(page)).toHaveText('Mara Testpilot steht auf der Liste, wer hinein darf.');
  await good(page, 'listen');

  // Several at once, without the one that is not meant.
  await page.getByLabel('Genauer Name in EVE').fill('Alpha Testpilot\nDora Testpilot\nAttrappe Fremde');
  await page.getByRole('button', { name: 'Suchen' }).click();
  await page.getByRole('checkbox', { name: /Attrappe Fremde/ }).uncheck();
  await good(page, 'mehrere');
  await page.getByRole('button', { name: /^Hineinlassen/ }).click();
  await expect(says(page)).toHaveText('2 Einträge stehen auf der Liste, wer hinein darf.');

  // The next click of the other one ends at the start page.
  await other.getByRole('link', { name: 'Crew' }).click();
  await expect(other.getByText('Angemeldet als')).toHaveCount(0);
  await tryToEnter(other, app.url, 'Nele Nachbarin');
  await expect(other.getByRole('heading', { name: 'Kein Zugang' })).toBeVisible();
  await expect(other.getByText(ACCESS_TEXTS.notWelcome)).toBeVisible();
  await good(other, 'abgelehnt');
  await other.getByLabel(/Tippe zur Bestätigung/).fill('Nele Nachbarin');
  await other.getByRole('button', { name: 'Meine Daten endgültig löschen' }).click();
  await expect(says(other)).toHaveText('Deine Daten sind gelöscht.');
  await expect(other.getByRole('heading', { name: 'Meine Daten löschen' })).toHaveCount(0);

  await page.getByRole('button', { name: /^Entfernen ?: Verein/ }).click();
  await expect(page.locator('#said-blocked')).toHaveText('Der Eintrag ist entfernt.');
  expect(problems).toEqual([]);
  await other.context().close();
});

test('a long list comes in parts and has filters', async ({ page, app, login, databaseUrl }) => {
  await login(page, OWNER);
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`insert into access_entry (list, kind, eve_id, name) select 'blocked', 'character', i, 'Pilot ' || i from generate_series(1, 120) i`;
  await sql.end();
  await page.goto(`${app.url}/konto/zugang`);
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(50);
  await good(page, 'lang');
  await page.getByRole('link', { name: /Mehr zeigen, es fehlen noch 70 Zeilen/ }).click();
  await expect(rows).toHaveCount(100);
  await rows.last().getByRole('button', { name: /^Entfernen/ }).click();
  await expect(page.locator('#said-blocked')).toHaveText('Der Eintrag ist entfernt.');
  await expect(rows).toHaveCount(100);
  await page.getByRole('link', { name: /Mehr zeigen, es fehlen noch 19 Zeilen/ }).click();
  await expect(rows).toHaveCount(119);
  await page.getByRole('button', { name: 'Name filtern' }).click();
  await page.getByRole('textbox', { name: 'enthält' }).fill('Pilot 11');
  await expect.poll(() => rows.count()).toBeLessThan(13);
  await expect(rows.first()).toContainText('Pilot 11');
});

test('with only listed ones a guest sees the start page and nothing else', async ({ page, browser, app, login }) => {
  test.setTimeout(180_000);
  await login(page, OWNER);
  await page.goto(`${app.url}/konto/zugang`);
  // With the keyboard only.
  const button = page.getByRole('button', { name: 'Nur, wer auf der Liste steht' });
  await button.focus();
  await page.keyboard.press('Enter');
  const sure = page.getByRole('button', { name: 'Ja, umschalten' });
  await expect(sure).toBeFocused();
  await good(page, 'umschalten');
  await page.waitForTimeout(1100);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Zurzeit: Nur, wer auf der Liste steht' })).toBeVisible();
  await good(page, 'nur-liste');

  const guest = await visitor(browser, page);
  await guest.goto(`${app.url}/werkbank`);
  await expect(guest).toHaveURL(`${app.url}/`);
  await expect(guest.getByText(ACCESS_TEXTS.notWelcome)).toBeVisible();
  await expect(guest.getByRole('navigation').getByRole('link')).toHaveCount(0);
  await good(guest, 'gast');
  await tryToEnter(guest, app.url, 'Nele Nachbarin');
  await expect(guest.getByRole('heading', { name: 'Kein Zugang' })).toBeVisible();
  await expect(guest.getByRole('heading', { name: 'Meine Daten löschen' })).toHaveCount(0);
  await guest.context().close();

  await page.getByRole('button', { name: 'Alle hineinlassen' }).click();
  await expect(page.getByRole('heading', { name: 'Zurzeit: Alle' })).toBeVisible();
});
