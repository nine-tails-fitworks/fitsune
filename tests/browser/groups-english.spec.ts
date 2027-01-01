// Groups, doctrines and the fleet for somebody who reads English.
import AxeBuilder from '@axe-core/playwright';
import type { Browser, Page } from '@playwright/test';
import postgres from 'postgres';
import { RIFTER } from '../helpers.ts';
import { place, placeGroups, placeRoom } from '../server/room-cast.ts';
import { inEnglish, noGerman } from './english.ts';
import { expect, openCards, test } from './server.ts';

const [LEADER, MEMBER, NIGHT] = [90000871, 90000872, 98000001];
const SHOTS = process.env.SHOTS_DIR;

let sql: postgres.Sql;
test.beforeEach(async ({ eve, databaseUrl }) => {
  sql = postgres(databaseUrl, { max: 2, types: { bigint: { to: 20, from: [20], serialize: String, parse: Number } }, onnotice: () => {} }) as unknown as postgres.Sql;
  for (const [id, name] of [[LEADER, 'Lena Testpilot'], [MEMBER, 'Marlon Testpilot']] as const) {
    if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, corporation: NIGHT, fittings: [] });
  }
  eve.corporations.find(({ id }) => id === NIGHT)!.ceo = LEADER;
  await sql`delete from room`;
  await sql`delete from account where id in (select account_id from character where id in (${LEADER}, ${MEMBER}))`;
  await sql`delete from eve_group`;
});
test.afterEach(async ({ eve }) => {
  eve.corporations.find(({ id }) => id === NIGHT)!.ceo = 90000001;
  await sql.end();
});

const status = (page: Page) => page.getByRole('status').first();
const secondPlayer = async (browser: Browser, page: Page) => (await browser.newContext({ viewport: page.viewportSize() })).newPage();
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

test('a circle of friends: found it, invite somebody, join, and what one shares', async ({ page, app, login, browser }) => {
  await login(page, LEADER);
  await inEnglish(page, app);
  await page.goto(`${app.url}/gruppen`);
  await expect(page.getByRole('heading', { level: 1, name: 'Groups' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Open group with Lena Testpilot/ }).first()).toBeVisible();
  await good(page, 'groups');
  await page.getByLabel('Name').fill('Tea Round');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.waitForURL(/\/gruppen\/[0-9a-f-]{36}$/);
  await openCards(page);
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(status(page)).toHaveText('The invitation is created. You see its link only now.');
  const link = await page.getByLabel(/^New link, valid until \d+ \w+ \d{4}/).inputValue();
  await good(page, 'circle');

  const other = await secondPlayer(browser, page);
  await login(other, MEMBER);
  await inEnglish(other, app);
  await other.goto(link);
  await expect(other.getByText('Lena Testpilot invites you to the circle of friends Tea Round.')).toBeVisible();
  await good(other, 'invitation');
  await other.getByRole('button', { name: 'Take part with Marlon Testpilot' }).click();
  await other.waitForURL(/\/gruppen\/[0-9a-f-]{36}$/);
  await other.getByRole('link', { name: 'What I share (1 on)' }).click();
  const fly = other.getByRole('switch', { name: 'Show “I can fly it”: Marlon Testpilot' });
  await expect(fly).toHaveAttribute('aria-checked', 'true');
  await fly.click();
  await expect(fly).toHaveAttribute('aria-checked', 'false');
  await fly.click();
  await expect(status(other)).toHaveText('FCs see this from now on.');
  await good(other, 'shares');
  // Used up: the same words as for one that never was.
  await other.goto(link);
  await expect(other.getByText('This invitation is no longer valid.')).toBeVisible();
  await noGerman(other);

  await page.reload();
  await expect(page.getByRole('region', { name: 'Entries' })).toContainText(/\d{1,2} \w+ \d{4} Marlon Testpilot takes part now\./);
  await page.getByRole('button', { name: /^Appoint FC/ }).click();
  await expect(page.getByRole('region', { name: 'Entries' })).toContainText('Lena Testpilot appointed Marlon Testpilot as FC.');
  await noGerman(page);
  await page.getByText('Delete', { exact: true }).click();
  await expect(page.getByText('This deletes the circle with everything in it for all members. It cannot be undone.')).toBeVisible();
  await page.getByRole('button', { name: 'Delete circle for good' }).click();
  await expect(page).toHaveURL(`${app.url}/gruppen`);
  await other.context().close();
});

test('reading, bans and whole corps in English', async ({ page, app, login, browser }) => {
  await login(page, LEADER);
  await inEnglish(page, app);
  await page.goto(`${app.url}/gruppen`);
  await page.getByLabel('Name').fill('Tea Round');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.waitForURL(/\/gruppen\/[0-9a-f-]{36}$/);
  const room = page.url();
  const guests = page.locator('details').filter({ hasText: /^Whole corps and alliances/ });
  await guests.locator('summary').click();
  await guests.getByLabel('Exact name in EVE').fill('attrappe nachtschicht');
  await page.keyboard.press('Enter');
  await guests.getByRole('button', { name: /^Invite/ }).click();
  await expect(guests.getByRole('status')).toHaveText('Attrappe Nachtschicht is invited. Its characters can read here from now on.');
  await good(page, 'circle-guests');

  const other = await secondPlayer(browser, page);
  await login(other, MEMBER);
  await inEnglish(other, app);
  await other.goto(`${app.url}/gruppen`);
  await expect(other.getByText('Any stranger can do that.')).toBeVisible();
  await good(other, 'groups-reader');
  await other.getByRole('button', { name: /^Hide ?: Tea Round$/ }).click();
  await expect(status(other)).toHaveText('The group is hidden. Your rights stay the same.');
  await other.getByText('1 hidden group', { exact: true }).click();
  await good(other, 'groups-hidden');
  await other.goto(room);
  await expect(other.getByText('You can read here. Nobody sees your name.')).toBeVisible();
  await good(other, 'group-reader');
  await other.getByRole('button', { name: /^Take part/ }).click();
  await expect(status(other)).toHaveText('The character now takes part.');

  await page.reload();
  await openCards(page);
  const bans = page.locator('details').filter({ hasText: /^Bans/ });
  await bans.locator('summary').click();
  await bans.getByLabel('Exact name in EVE').fill('Nobody At All');
  await page.keyboard.press('Enter');
  await expect(bans.getByRole('status')).toHaveText('EVE knows nothing with exactly the name “Nobody At All”. Check the spelling.');
  await page.getByRole('button', { name: /^Ban ?: Marlon/ }).click();
  await expect(bans.getByRole('status')).toHaveText('Marlon Testpilot is banned.');
  await expect(page.getByRole('region', { name: 'Entries' })).toContainText('Lena Testpilot banned Marlon Testpilot.');
  await good(page, 'circle-bans');
  expect((await other.goto(room))!.status()).toBe(404);
  await other.context().close();
});

test('a doctrine: write it, publish it and look at it', async ({ page, app, login }) => {
  await placeGroups(sql as never);
  await sql`update eve_group set ceo_id = ${LEADER} where eve_id = ${NIGHT}`;
  await place(sql as never, LEADER, { name: 'Lena Testpilot' });
  await sql`update character set login_allowed = true where id = ${LEADER}`;
  const room = await placeRoom(sql as never, 'corporation', [LEADER]);
  await sql`update room set name = 'Night Shift'`;
  await login(page, LEADER);
  await inEnglish(page, app);
  await page.goto(`${app.url}/gruppen/${room}`);
  await page.getByRole('textbox', { name: 'New doctrine' }).fill('Night Fleet');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Edit Night Fleet' })).toBeVisible();
  await page.getByRole('textbox', { name: /^As text/ }).fill(`${RIFTER}\n\n[1] What is this\none line`);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(status(page)).toContainText('1 fit was added.');
  const count = page.getByRole('textbox', { name: 'Number in position 1, at most 256' });
  await count.evaluate((input) => input.removeAttribute('maxlength'));
  await count.fill('999');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(status(page)).toHaveText('The number must be a whole number from 1 to 256.');
  // Svelte takes it away when the page comes to life.
  await expect(count).not.toHaveAttribute('value');
  await count.fill('10');
  await page.getByRole('combobox', { name: 'Role of position 1' }).selectOption('Damage');
  await good(page, 'doctrine-edit');
  await page.getByRole('button', { name: 'Save and publish' }).click();
  await expect(status(page)).toHaveText('Version 1 is published.');
  await page.getByRole('link', { name: 'View' }).click();
  await expect(page.getByRole('heading', { name: 'Fits for 10 ships' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Damage · 10 ships']);
  await expect(page.getByRole('heading', { name: 'Who can fly this' })).toBeVisible();
  await expect(page.getByLabel('Pilot')).toBeVisible();
  await expect(page.getByText(/^Version 1 from \d+ \w+ \d{4}/)).toBeVisible();
  await good(page, 'doctrine');
});

test('the fleet without a login', async ({ page, app }) => {
  await inEnglish(page, app);
  await page.goto(`${app.url}/flotte`);
  await expect(page.getByRole('heading', { level: 1, name: 'Fleet' })).toBeVisible();
  await page.getByLabel(/^Fit as text/).fill(RIFTER);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText(/ is in\.$/)).toBeVisible();
  const number = page.getByRole('textbox', { name: /^Number of/ });
  // More than there can be, written like in English.
  await number.fill('1,500');
  await number.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Enter a whole number from 1.' })).toBeVisible();
  await number.fill('20');
  await number.press('Enter');
  await expect(page.getByText('20 ships, 1 fit')).toBeVisible();
  await expect(page.getByRole('region', { name: 'What the fleet can do' }).getByRole('row', { name: /^DPS, all ships/ })).toContainText(/\d DPS/);
  // The target and the costs belong to the workbench.
  await good(page, 'fleet', '.ships, .values > :first-child, .more > section, .missing');
});
