// Sharing a key: with a person, a corporation and an alliance, and what those who get it and strangers see.
import AxeBuilder from '@axe-core/playwright';
import type { Browser, Locator, Page } from '@playwright/test';
import postgres from 'postgres';
import { say } from '../advisor-turns.ts';
import { ADDRESS_HEADER } from '../server/harness.ts';
import { expect, test } from './server.ts';

/** Where the pictures of the pages go, for somebody who wants to look at them. */
const SHOTS = process.env.SHOTS;
const KEY = 'sk-ant-api03-browser-0123456789abcdef-WXYZ';
const [CORPORATION, OTHER, ALLIANCE] = [98000201, 98000202, 99000201];
/** Two givers, a member of the corporation, one of only the alliance, and one of neither. The others are for the other tests. */
const [GIVER, SECOND, MEMBER, ALLY, STRANGER, PLAIN, THIRD, LAST, TELLER, HEARER, PUSHER, PICKY] = [90000801, 90000802, 90000803, 90000804, 90000805, 90000806, 90000807, 90000808, 90000809, 90000810, 90000811, 90000812];
const NAMES = { [PUSHER]: 'Paul Aufdringlich', [PICKY]: 'Wanda Wählerisch', [GIVER]: 'Gitta Geberin', [SECOND]: 'Gustav Zweitgeber', [MEMBER]: 'Mia Mitglied', [ALLY]: 'Alma Allianz', [STRANGER]: 'Fritz Fremd', [PLAIN]: 'Paula Pur', [THIRD]: 'Dritte Geberin', [LAST]: 'Lina Letzte', [TELLER]: 'Greta Geberin', [HEARER]: 'Emil Empfänger' };

test.use({ actionTimeout: 10_000 });

test.beforeAll(({ eve }) => {
  if (eve.alliances.some(({ id }) => id === ALLIANCE)) return;
  eve.alliances.push({ id: ALLIANCE, name: 'Bund der Schrauber', ticker: 'BDS', executor: CORPORATION });
  eve.corporations.push({ id: CORPORATION, name: 'Schrauberei Nord', ticker: 'NORD', ceo: MEMBER, alliance: ALLIANCE }, { id: OTHER, name: 'Schrauberei Süd', ticker: 'SUED', ceo: ALLY, alliance: ALLIANCE });
  const corporations: Record<number, number> = { [MEMBER]: CORPORATION, [ALLY]: OTHER };
  for (const [id, name] of Object.entries(NAMES)) {
    eve.characters.push({ ...eve.characters[0]!, id: Number(id), name, owner: `owner-${id}`, corporation: corporations[Number(id)] ?? 98000003 });
  }
});

async function good(page: Page, what: string) {
  expect((await new AxeBuilder({ page }).analyze()).violations, what).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what).toBe(true);
  // To other websites only in a new tab, which is told nothing.
  expect(await page.locator('main a[href^="http"]:not([target="_blank"][rel="noopener noreferrer"])').count(), what).toBe(0);
  // Without the links in running text.
  for (const target of await page.locator('main :is(.links a, button, summary, select, textarea, input:not([type=hidden], [type=checkbox], [type=radio]), label:has([type=radio])):visible').all()) {
    expect.soft((await target.boundingBox())!.height, `${what}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
  }
}
const shoot = async (page: Page, name: string, project: string, task = 2) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${task}-${name}-${project === 'desktop' ? 1920 : 360}.png`, fullPage: true });
};
/** The fixture gives every character a share of the operator. These tests are about others. */
async function withoutOperator(databaseUrl: string) {
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`delete from ai_share where giver_id is null and eve_id = any(${Object.keys(NAMES).map(Number)})`;
  await sql.end();
}
const part = (page: Page) => page.getByRole('region', { name: 'Dein Schlüssel für andere' });
const says = (page: Page) => page.locator('p[role=status]:not(:empty)');
const row = (within: Locator, name: string) => within.getByRole('row').filter({ has: within.page().getByRole('rowheader', { name, exact: true }) });

async function store(page: Page, url: string, usd: string) {
  await page.goto(`${url}/konto/ki`);
  // Another run of the same worker may have left one.
  await page.getByRole('combobox', { name: 'Anbieter' }).selectOption('anthropic');
  await page.locator('section[aria-labelledby=key]').getByLabel('Schlüssel').fill(KEY);
  await page.getByRole('button', { name: 'Prüfen und speichern' }).click();
  await expect(says(page)).toHaveText('Dein Schlüssel ist gespeichert.');
  await page.getByLabel('US-Dollar im Monat').fill(usd);
  await page.getByRole('button', { name: 'Betrag speichern' }).click();
  await expect(says(page)).toHaveText('Der Betrag ist gespeichert.');
}
/** The second click counts only after a second. */
async function dropKey(page: Page) {
  await page.getByRole('button', { name: 'Schlüssel löschen' }).click();
  await expect(page.getByRole('button', { name: 'Ja, löschen' })).toBeVisible();
  await page.waitForTimeout(1100);
  await page.getByRole('button', { name: 'Ja, löschen' }).click();
}
/** Where the answer stands, somebody can read it. */
const readable = (page: Page) => expect(says(page)).toBeInViewport({ ratio: 1 });
async function give(page: Page, name: string, kind: string, count: string) {
  await part(page).getByLabel('Genauer Name in EVE').fill(name);
  await part(page).getByRole('button', { name: 'Suchen' }).click();
  const found = part(page).locator('.found');
  await expect(found).toContainText(name);
  await expect(found.locator('.kind')).toHaveText(kind);
  await found.getByLabel('Fragen je Person im Monat').fill(count);
  await found.getByRole('button', { name: /^Freigeben/ }).click();
  await expect(says(page)).toContainText(`${name} darf jetzt auf deine Kosten fragen, ${count} Frage`);
  await expect(found).toHaveCount(0);
}

/** Somebody else at another computer. */
async function visitor(browser: Browser, page: Page, address: string): Promise<Page> {
  const context = await browser.newContext({ viewport: page.viewportSize(), extraHTTPHeaders: { [ADDRESS_HEADER]: address } });
  await context.route(({ hostname }) => !['localhost', '127.0.0.1'].includes(hostname), (route) => route.abort());
  return context.newPage();
}
async function agreed(page: Page, url: string) {
  await page.goto(`${url}/berater`);
  const adult = page.getByLabel('Ich bin mindestens 18 Jahre alt.');
  if (await adult.isVisible()) {
    await adult.check();
    await page.getByRole('button', { name: 'Zustimmen und Berater einschalten' }).click();
  }
  await expect(page.getByLabel('Deine Frage')).toBeVisible();
}

test('a giver shares with a person, a corporation and an alliance; they choose and ask, a stranger sees nothing', async ({ page, browser, app, ai, databaseUrl, login }, { project }) => {
  test.setTimeout(240_000);
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  await login(page, GIVER);
  await page.goto(`${app.url}/konto/ki`);
  if (await page.getByRole('button', { name: 'Schlüssel löschen' }).isVisible()) await dropKey(page);
  await expect(page.getByText('Dafür brauchst du zuerst einen eigenen Schlüssel.')).toBeVisible();
  await good(page, 'without a key');
  await shoot(page, 'ohne-schluessel', project.name);
  await store(page, app.url, '12,50');

  await part(page).getByLabel('Genauer Name in EVE').fill('Bund der Schrauber');
  await page.keyboard.press('Enter');
  await expect(part(page).locator('.found')).toContainText('Bund der Schrauber');
  await good(page, 'found');
  await shoot(page, 'geber-suche', project.name);
  await give(page, 'Schrauberei Nord', 'Corporation', '5');
  await give(page, 'Bund der Schrauber', 'Allianz', '2');
  await give(page, 'Mia Mitglied', 'Charakter', '3');

  // Changed with the keyboard only, and the focus stays.
  const member = row(part(page), 'Mia Mitglied');
  await member.getByRole('spinbutton').fill('4');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(says(page)).toContainText('Für Mia Mitglied gilt ab der nächsten Frage: 4 Fragen');
  await expect(member.getByRole('button', { name: /^Ändern/ })).toBeFocused();
  // Saved once more as it is: the fields do not get empty.
  const [amount, saved] = [part(page).getByLabel('US-Dollar im Monat'), page.waitForResponse(/limit$/)];
  await page.getByRole('button', { name: 'Betrag speichern' }).click();
  await saved;
  await expect(says(page)).toHaveText('Der Betrag ist gespeichert.');
  await expect(amount).toHaveValue('12,50');
  await member.getByRole('button', { name: /^Ändern/ }).click();
  await expect(says(page)).toContainText('Für Mia Mitglied gilt');
  await expect(member.getByRole('spinbutton')).toHaveValue('4');
  await part(page).getByRole('button', { name: 'Für', exact: true }).click();
  await expect(part(page).locator('.shares tbody th')).toHaveText(['Bund der Schrauber', 'Mia Mitglied', 'Schrauberei Nord']);
  await good(page, 'shared');

  const second = await visitor(browser, page, '192.0.2.77');
  await login(second, SECOND);
  await store(second, app.url, '3');
  await give(second, 'Mia Mitglied', 'Charakter', '1');

  // The one who gets it: two givers, so nothing is chosen for her.
  const receiver = await visitor(browser, page, '192.0.2.78');
  await login(receiver, MEMBER);
  await withoutOperator(databaseUrl);
  await agreed(receiver, app.url);
  await receiver.getByLabel('Deine Frage').fill('Was fliege ich heute?');
  const choice = receiver.getByRole('group', { name: 'Wer bezahlt diese Frage?' });
  await expect(choice.getByRole('radio')).toHaveCount(2);
  await expect(choice.getByRole('radio', { checked: true })).toHaveCount(0);
  await good(receiver, 'to choose');
  await shoot(receiver, 'empfaenger-wahl', project.name);
  await receiver.getByRole('button', { name: 'Fragen', exact: true }).click();
  // The browser keeps it here until one of them is chosen.
  await expect(receiver).not.toHaveURL(/\/berater\/[0-9a-f-]{36}$/);
  ai.script([say()]);
  await choice.getByRole('radio', { name: /Gustav Zweitgeber/ }).focus();
  await receiver.keyboard.press('Space');
  await receiver.getByRole('button', { name: 'Fragen', exact: true }).click();
  await receiver.waitForURL(/\/berater\/[0-9a-f-]{36}$/);
  await expect(receiver.locator('main [role=status]')).toHaveText(/\S/, { timeout: 20_000 });
  await receiver.goto(`${app.url}/berater`);
  await expect(choice.getByRole('radio', { name: /Gustav Zweitgeber.*keine Frage mehr frei/ })).toBeDisabled();
  await expect(choice.getByRole('radio', { name: /Gitta Geberin.*noch 4 von 4/ })).toBeEnabled();
  await good(receiver, 'one used up');

  // The one who gave it sees who has asked, and not what.
  await second.goto(`${app.url}/konto/ki`);
  await expect(row(part(second), 'Mia Mitglied').last()).toContainText('US-Dollar');
  expect(await second.content()).not.toContain('Was fliege ich heute?');
  await part(second).getByText('Verlauf').click();
  await expect(part(second).locator('.log')).toContainText('freigegeben, 1 Frage');
  await good(second, 'used');
  await shoot(second, 'geber', project.name);

  // Only in the alliance.
  const ally = await visitor(browser, page, '192.0.2.79');
  await login(ally, ALLY);
  await withoutOperator(databaseUrl);
  await agreed(ally, app.url);
  await expect(ally.getByText('Gitta Geberin bezahlt deine Fragen: noch 2 von 2 Fragen')).toBeVisible();
  await expect(ally.getByText('über das Konto von Gitta Geberin bei Anthropic')).toBeVisible();
  await good(ally, 'one giver');
  await shoot(ally, 'empfaenger', project.name);

  const stranger = await visitor(browser, page, '192.0.2.80');
  await login(stranger, STRANGER);
  await withoutOperator(databaseUrl);
  await stranger.goto(`${app.url}/berater`);
  await expect(stranger.getByText('Für deine Fragen zahlt gerade niemand.')).toBeVisible();
  await expect(stranger.locator('main')).not.toContainText('Geberin');
  await good(stranger, 'nobody pays');
  await shoot(stranger, 'niemand-zahlt', project.name);

  // The first click asks, the second one ends it.
  await page.reload();
  await row(part(page), 'Bund der Schrauber').getByRole('button', { name: /^Entziehen/ }).click();
  const sure = row(part(page), 'Bund der Schrauber').getByRole('button', { name: /^Ja, entziehen/ });
  await expect(sure).toBeFocused();
  await expect(says(page)).toContainText('Soll die Freigabe für Bund der Schrauber enden?');
  await good(page, 'sure');
  await shoot(page, 'geber-entziehen', project.name);
  await page.waitForTimeout(1100);
  await page.keyboard.press('Enter');
  await expect(says(page)).toContainText('ist entzogen');
  await expect(says(page)).toBeFocused();
  await readable(page);
  await expect(row(part(page), 'Bund der Schrauber')).toHaveCount(0);
  await ally.goto(`${app.url}/berater`);
  await expect(ally.getByText('Für deine Fragen zahlt gerade niemand.')).toBeVisible();

  for (const one of [page, second]) {
    await one.goto(`${app.url}/konto/ki`);
    await dropKey(one);
    await expect(says(one)).toContainText('deine Freigaben sind beendet');
  }
  await receiver.goto(`${app.url}/berater`);
  await expect(receiver.getByText('Für deine Fragen zahlt gerade niemand.')).toBeVisible();
  // For the next run in this worker, which counts from the start.
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`delete from account where id in (select account_id from character where id = any(${Object.keys(NAMES).map(Number)}))`;
  await sql`delete from ai_used where character_id = any(${Object.keys(NAMES).map(Number)})`;
  await sql.end();
  expect(problems).toEqual([]);
});

test('answers stand where somebody has clicked, a double click ends nothing, and what is old is renewed', async ({ page, browser, app, databaseUrl, login }, { project }) => {
  test.setTimeout(120_000);
  await login(page, THIRD);
  await store(page, app.url, '10');
  await part(page).getByLabel('Genauer Name in EVE').fill('Gibt es nicht');
  await part(page).getByRole('button', { name: 'Suchen' }).click();
  await expect(says(page)).toContainText('EVE kennt nichts');
  await readable(page);

  const other = await page.context().newPage();
  await other.goto(`${app.url}/konto/ki`);
  await give(page, 'Lina Letzte', 'Charakter', '5');
  await readable(page);
  // The other tab knows nothing of it.
  await part(other).getByLabel('Genauer Name in EVE').fill('Lina Letzte');
  await part(other).getByRole('button', { name: 'Suchen' }).click();
  await part(other).getByRole('button', { name: /^Freigeben/ }).click();
  await expect(says(other)).toContainText('Dafür gibt es schon eine Freigabe');
  await expect(row(part(other), 'Lina Letzte')).toHaveCount(1);

  const sql = postgres(databaseUrl, { max: 1 });
  const open = async () => (await sql`select from ai_share where eve_id = ${LAST} and giver_id is not null and ended_at is null`).length;
  const remove = page.locator('.shares button.danger').first();
  // A tab behind another one is slow.
  await page.bringToFront();
  let sent = 0;
  page.on('request', (request) => request.method() === 'POST' && sent++);
  for (const delay of [100, 300, 600]) {
    await page.reload();
    // The heads can sort as soon as the scripts are there.
    await expect(part(page).getByRole('button', { name: 'Für', exact: true })).toBeVisible();
    sent = 0;
    // Exactly this button, wherever the message has moved it, and exactly so soon.
    await remove.evaluate(async (button: HTMLElement, ms) => {
      button.click();
      await new Promise((resolve) => setTimeout(resolve, ms));
      button.click();
    }, delay);
    await page.waitForTimeout(500);
    expect(sent, `${delay} ms`).toBe(2);
    await expect(remove).toHaveText(/^Ja, entziehen/);
    expect(await open(), `${delay} ms`).toBe(1);
  }
  await page.getByRole('button', { name: /^Nein/ }).click();
  await expect(says(page)).toContainText('bleibt');
  await expect(says(page)).toBeFocused();

  const receiver = await visitor(browser, page, '192.0.2.81');
  await login(receiver, LAST);
  await sql`delete from ai_share where giver_id is null and eve_id = ${LAST}`;
  await agreed(receiver, app.url);
  await receiver.getByLabel('Deine Frage').fill('Geht das noch?');
  await page.bringToFront();
  await page.getByRole('button', { name: 'Schlüssel löschen' }).click();
  await expect(says(page)).toContainText('Damit endet 1 Freigabe');
  await readable(page);
  await shoot(page, 'schluessel-loeschen', project.name);
  await page.waitForTimeout(1100);
  await page.getByRole('button', { name: 'Ja, löschen' }).click();
  await expect(says(page)).toContainText('Dein Schlüssel ist gelöscht.');
  await receiver.getByRole('button', { name: 'Fragen', exact: true }).click();
  await expect(receiver.getByRole('alert')).toContainText('Deine Frage ist nicht gestellt');
  await expect(receiver.getByText('Für deine Fragen zahlt gerade niemand.')).toBeVisible();
  await expect(receiver.getByText(/^Die Freigabe von Dritte Geberin .* ist beendet\. Den Schlüssel dafür gibt es nicht mehr\./)).toBeVisible();
  await expect(receiver.getByRole('alert')).toBeInViewport({ ratio: 1 });
  // The question was not sent, and reading the notices does not take it away.
  await receiver.getByRole('button', { name: /^Gelesen/ }).click();
  await expect(receiver.locator('#said-notices')).toHaveText('Die Hinweise sind gelesen.');
  await expect(receiver.locator('#said-notices')).toBeFocused();
  await expect(receiver.getByLabel('Deine Frage, zum Kopieren')).toHaveValue('Geht das noch?');

  // Changed in the tab that still shows it: the page stays.
  await other.bringToFront();
  await other.getByRole('button', { name: /^Ändern/ }).click();
  await expect(says(other)).toContainText('Diese Freigabe gibt es nicht oder nicht mehr.');
  await expect(other.getByRole('heading', { name: 'KI-Freigaben' })).toBeVisible();

  // Many lines in the log, with their filters.
  await page.bringToFront();
  await store(page, app.url, '10');
  await sql`with line as (insert into ai_share (giver_id, kind, eve_id, name, ended_at) select account_id, 'corporation', 98100000 + n, 'Corporation mit langem Namen ' || n, now() from character, generate_series(1, 15) n where id = ${THIRD} returning id)
    insert into ai_share_log (share_id, kind, per_month, actor_id) select id, 'granted', 10, ${THIRD}::bigint from line`;
  await page.reload();
  await part(page).getByText('Verlauf', { exact: true }).click();
  await good(page, 'a long log');
  await shoot(page, 'verlauf', project.name);
  await sql`delete from account where id in (select account_id from character where id = any(${[THIRD, LAST]}))`;
  await sql.end();
});

test('notices: a share is granted, changed and revoked, and the giver learns that the money goes', async ({ page, browser, app, databaseUrl, login }, { project }) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  const receiver = await visitor(browser, page, '192.0.2.82');
  for (const one of [page, receiver]) one.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  const sql = postgres(databaseUrl, { max: 1 });
  await login(receiver, HEARER);
  // The fixture lets the operator pay for everybody.
  const alone = (id: number) => sql.begin(async (tx) => {
    // A page may be writing what is deleted here.
    await tx`select from account where id = (select account_id from character where id = ${id}) for update`;
    await tx`delete from ai_share where giver_id is null and eve_id = ${id}`;
    for (const table of ['ai_reached', 'ai_notice']) await tx`delete from ${tx(table)} where account_id = (select account_id from character where id = ${id})`;
  });
  await alone(HEARER);
  // This tab has said that one.
  await receiver.goto(`${app.url}/fits`);
  await receiver.waitForFunction(() => sessionStorage.getItem('fitsune.notices')?.endsWith(' 0'));
  await login(page, TELLER);
  await alone(TELLER);
  await store(page, app.url, '5');
  await give(page, 'Emil Empfänger', 'Charakter', '5');

  const link = (within: Page) => within.locator('header').getByRole('link', { name: /^Berater/ });
  const aloud = (within: Page) => within.locator('body div.hidden[aria-live=polite]');
  await receiver.goto(`${app.url}/fits`);
  await expect(link(receiver)).toHaveAccessibleName('Berater (1 neuer Hinweis)');
  await expect(aloud(receiver)).toHaveText('1 neuer Hinweis beim Berater');
  await good(receiver, 'number in the header');
  await shoot(receiver, 'zahl', project.name, 3);
  // Said once, also when the page is loaded anew.
  await receiver.reload();
  await expect(receiver.locator('footer .sync')).toBeAttached();
  await expect(link(receiver)).toHaveAccessibleName('Berater (1 neuer Hinweis)');
  await receiver.waitForFunction(() => sessionStorage.getItem('fitsune.notices')?.endsWith(' 1'));
  await expect(aloud(receiver)).toBeEmpty();

  await link(receiver).click();
  const news = receiver.getByRole('region', { name: 'Neue Hinweise' });
  await expect(news).toContainText('Greta Geberin hat dir Fragen an den Berater freigegeben: bis zu 5 Fragen im Monat, für Charakter Emil Empfänger.');
  await good(receiver, 'granted');
  await shoot(receiver, 'erteilt', project.name, 3);
  const consent = receiver.getByLabel('Ich bin mindestens 18 Jahre alt.');
  await consent.check();
  await receiver.getByRole('button', { name: 'Zustimmen und Berater einschalten' }).click();
  // Before the scripts are there the button below loads the page anew, and what is typed goes with it.
  await receiver.waitForLoadState('networkidle');
  await receiver.getByLabel('Deine Frage').fill('Halb getippt');
  // With the keyboard only. What is typed stays.
  await news.getByRole('button', { name: /^Gelesen/ }).focus();
  await receiver.keyboard.press('Enter');
  await expect(receiver.locator('#said-notices')).toHaveText('Die Hinweise sind gelesen.');
  await expect(receiver.locator('#said-notices')).toBeFocused();
  await expect(news).toHaveCount(0);
  await expect(link(receiver)).toHaveAccessibleName('Berater');
  await expect(receiver.getByLabel('Deine Frage')).toHaveValue('Halb getippt');
  await receiver.getByText('Gelesene Hinweise').click();
  await expect(receiver.locator('details', { hasText: 'Gelesene Hinweise' })).toContainText('Greta Geberin');
  await good(receiver, 'read');

  await row(part(page), 'Emil Empfänger').getByRole('button', { name: /^Entziehen/ }).click();
  await page.waitForTimeout(1100);
  await row(part(page), 'Emil Empfänger').getByRole('button', { name: /^Ja, entziehen/ }).click();
  await expect(says(page)).toContainText('ist entzogen');
  await receiver.reload();
  await expect(link(receiver)).toHaveAccessibleName('Berater (1 neuer Hinweis)');
  await expect(news).toContainText('Die Freigabe von Greta Geberin für Charakter Emil Empfänger ist beendet. Sie wurde entzogen.');
  await good(receiver, 'revoked');
  await shoot(receiver, 'entzogen', project.name, 3);

  // One question is booked by the server the usual way. Before it, nearly 80 % is gone.
  await give(page, 'Emil Empfänger', 'Charakter', '5');
  await sql`insert into ai_month (payer_id, month, spent) select account_id, date_trunc('month', now() at time zone 'utc')::date, 3999999999 from character where id = ${TELLER}`;
  await receiver.reload();
  await receiver.getByLabel('Deine Frage').fill('SecretQuestion');
  await receiver.getByRole('button', { name: 'Fragen', exact: true }).click();
  await receiver.waitForURL(/\/berater\/[0-9a-f-]{36}$/);
  await expect(receiver.locator('main [role=status]')).toHaveText(/\S/, { timeout: 20_000 });
  await page.reload();
  const giving = page.getByRole('region', { name: 'Neue Hinweise' });
  await expect(giving.getByRole('listitem')).toHaveText([/Mindestens 80 % des Betrags für \S+, den dein Schlüssel für andere bezahlt, sind verbraucht\./]);
  await expect(link(page)).toHaveAccessibleName('Berater (1 neuer Hinweis)');
  expect(await page.content()).not.toContain('SecretQuestion');
  await good(page, 'at 80 %');
  await shoot(page, 'geber-80', project.name, 3);
  await sql`delete from account where id in (select account_id from character where id = any(${[TELLER, HEARER]}))`;
  await sql`delete from ai_used where character_id = ${HEARER}`;
  await sql.end();
  expect(problems).toEqual([]);
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('a share is given, changed and ended', async ({ page, app, login }) => {
    await login(page, PLAIN);
    await store(page, app.url, '5');
    await give(page, 'Schrauberei Nord', 'Corporation', '5');
    await row(part(page), 'Schrauberei Nord').getByRole('spinbutton').fill('6');
    await row(part(page), 'Schrauberei Nord').getByRole('button', { name: /^Ändern/ }).click();
    await expect(says(page)).toContainText('6 Fragen');
    await row(part(page), 'Schrauberei Nord').getByRole('button', { name: /^Entziehen/ }).click();
    await page.waitForTimeout(1100);
    await row(part(page), 'Schrauberei Nord').getByRole('button', { name: /^Ja, entziehen/ }).click();
    await expect(part(page)).toContainText('Niemanden.');
    // The operator has given this one, see the fixture.
    await expect(page.locator('header').getByRole('link', { name: /^Berater/ })).toHaveAccessibleName('Berater (1 neuer Hinweis)');
    await page.getByRole('button', { name: /^Gelesen/ }).click();
    await expect(says(page)).toHaveText('Die Hinweise sind gelesen.');
    await expect(page.locator('header').getByRole('link', { name: /^Berater/ })).toHaveAccessibleName('Berater');
  });
});

test('a share can be refused and taken again, and after a while the page asks for a new login', async ({ page, browser, app, databaseUrl, login }, { project }) => {
  test.setTimeout(90_000);
  await login(page, PUSHER);
  await store(page, app.url, '10');
  await give(page, 'Wanda Wählerisch', 'Charakter', '5');
  const receiver = await visitor(browser, page, '203.0.113.90');
  await login(receiver, PICKY);
  await withoutOperator(databaseUrl);
  await receiver.goto(`${app.url}/konto/ki`);
  const taking = receiver.getByRole('region', { name: 'Für dich freigegeben' });
  await expect(taking).toContainText('Paul Aufdringlich');
  await good(receiver, 'taking');
  await shoot(receiver, 'geber-ablehnen', project.name);
  await taking.getByRole('button', { name: /^Ablehnen ?: Paul Aufdringlich/ }).click();
  await expect(says(receiver)).toContainText('Paul Aufdringlich ist abgelehnt.');
  await expect(says(receiver)).toBeFocused();
  await readable(receiver);
  await taking.getByRole('button', { name: /^Wieder zulassen ?: Paul Aufdringlich/ }).click();
  await expect(says(receiver)).toHaveText('Die Ablehnung ist zurückgenommen.');
  await expect(taking.getByRole('button', { name: /^Ablehnen ?: Paul Aufdringlich/ })).toBeVisible();

  const sql = postgres(databaseUrl, { max: 1 });
  await sql`update session set created_at = now() - interval '16 minutes' where character_id = ${PUSHER}`;
  // The page does not know it yet, so the answer has to say it.
  await page.getByLabel('US-Dollar im Monat').fill('20');
  await page.getByRole('button', { name: 'Betrag speichern' }).click();
  await expect(says(page)).toContainText('Dafür muss deine Anmeldung bei EVE frisch sein.');
  await good(page, 'stale');
  await shoot(page, 'geber-neu-anmelden', project.name);
  await page.getByRole('button', { name: 'Neu bei EVE anmelden' }).click();
  await page.getByRole('button', { name: 'Paul Aufdringlich' }).click();
  await expect(page).toHaveURL(`${app.url}/konto/ki`);
  await expect(page.getByRole('button', { name: 'Neu bei EVE anmelden' })).toHaveCount(0);

  await sql`update session set created_at = now() - interval '16 minutes' where character_id = ${PUSHER}`;
  await page.goto(`${app.url}/konto`);
  await page.getByLabel(/Tippe .*Paul Aufdringlich/).fill('Paul Aufdringlich');
  await page.getByRole('button', { name: /endgültig löschen/ }).click();
  await expect(page.getByRole('status')).toContainText('Es ist nichts geändert.');
  await good(page, 'account');
  await shoot(page, 'konto-neu-anmelden', project.name);
  await page.getByRole('button', { name: 'Neu bei EVE anmelden' }).click();
  await page.getByRole('button', { name: 'Paul Aufdringlich' }).click();
  await expect(page).toHaveURL(`${app.url}/konto`);
  // For the next run in this worker, which counts from the start.
  await sql`delete from account where id in (select account_id from character where id = any(${[PUSHER, PICKY]}))`;
  await sql.end();
});
