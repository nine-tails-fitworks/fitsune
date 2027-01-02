import AxeBuilder from '@axe-core/playwright';
import type { Browser, Page } from '@playwright/test';
import postgres from 'postgres';
import { place, placeGroups, placeRoom } from '../server/room-cast.ts';
import { expect, openCards, test } from './server.ts';

const [LEADER, MEMBER, HOSTILE, NIGHT, ALLIANCE] = [90000971, 90000972, 90000973, 98000001, 99000001];
const HOSTILE_NAME = '<b>Hans</b> <img src=x>';
const SHOTS = process.env.SHOTS_DIR;

let sql: postgres.Sql;
test.beforeEach(async ({ eve, databaseUrl }) => {
  sql = postgres(databaseUrl, { max: 2, types: { bigint: { to: 20, from: [20], serialize: String, parse: Number } }, onnotice: () => {} }) as unknown as postgres.Sql;
  for (const [id, name] of [[LEADER, 'Lotte Testpilot'], [MEMBER, 'Milo Testpilot'], [HOSTILE, HOSTILE_NAME]] as const) {
    if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, corporation: NIGHT, fittings: [] });
  }
  eve.corporations.find(({ id }) => id === NIGHT)!.ceo = LEADER;
  await sql`delete from room`;
  await sql`delete from character where id between 90000971 and 90000999 or id >= 95000000`;
  await sql`delete from eve_group`;
});
test.afterEach(async ({ eve }) => {
  eve.corporations.find(({ id }) => id === NIGHT)!.ceo = 90000001;
  await sql.end();
});

const status = (page: Page) => page.getByRole('status').first();
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
async function sound(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await fits(page)).toBe(true);
  for (const target of await page.locator('main button:visible, main a.open').all()) {
    expect.soft((await target.boundingBox())!.height, await target.innerText()).toBeGreaterThanOrEqual(44);
  }
}
const card = (page: Page, name: string) => page.locator('.card').filter({ has: page.getByRole('heading', { name }) });

async function foldHow(page: Page) {
  const how = page.locator('details.how');
  await expect(how).toHaveAttribute('open');
  // Before the page has come to life nothing would remember it.
  await expect(async () => {
    if ((await how.getAttribute('open')) !== null) await how.locator('summary').click();
    await page.reload();
    await expect(how).not.toHaveAttribute('open', '', { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}

test('with the keyboard: open, join, appoint, dismiss and leave', async ({ page, app, login, browser }) => {
  await login(page, LEADER);
  await page.getByRole('navigation').getByRole('link', { name: 'Gruppen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Gruppen' })).toBeVisible();
  await expect(page.getByText(/kann Gruppen .* in der Datenbank lesen|Wer Fitsune betreibt/).first()).toBeVisible();
  await sound(page);
  await card(page, 'Corp').getByRole('button', { name: /^Gruppe öffnen mit Lotte/ }).focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/gruppen\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: 'Mitglieder (1)' })).toBeVisible();
  await openCards(page);

  const other = await secondPlayer(browser, page);
  await login(other, MEMBER);
  await other.goto(`${app.url}/gruppen`);
  // It takes part by itself. Whoever leaves stays out until the player lets it in again.
  await expect(card(other, 'Corp')).toContainText('Mitglied');
  await card(other, 'Corp').getByRole('button', { name: /^Verlassen/ }).click();
  await expect(card(other, 'Corp')).toContainText('Milo Testpilot liest mit. Niemand sieht den Namen.');
  await other.reload();
  await expect(card(other, 'Corp')).toContainText('Milo Testpilot liest mit. Niemand sieht den Namen.');
  await sound(other);
  await card(other, 'Corp').getByRole('button', { name: /^Mitmachen/ }).focus();
  await other.keyboard.press('Enter');
  await expect(status(other)).toContainText('Der Charakter macht jetzt mit.');
  await expect(card(other, 'Corp')).toContainText('Mitglied');
  await sound(other);

  await page.reload();
  const row = page.getByRole('listitem').filter({ hasText: 'Milo Testpilot' }).first();
  // What a role may do is said before it is given, to the pointer and to the keyboard.
  const tip = page.locator('.tip');
  await row.getByRole('button', { name: /^Moderator ernennen/ }).hover();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('Kümmert sich nur um die Leute, nicht um Doktrinen.');
  const [above, button] = [await tip.boundingBox(), await row.getByRole('button', { name: /^Moderator ernennen/ }).boundingBox()];
  expect(above!.y + above!.height).toBeLessThanOrEqual(button!.y);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rollen-${page.viewportSize()!.width}.png` });
  await sound(page);
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await row.getByRole('button', { name: /^Moderator ernennen/ }).focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(row.getByRole('button', { name: /^FC ernennen ?: Milo Testpilot$/ })).toBeFocused();
  await expect(tip).toContainText('Plant die Fits und sieht, wer sie fliegen kann.');
  await page.keyboard.press('Enter');
  const back = row.getByRole('button', { name: /^FC abberufen ?: Milo Testpilot$/ });
  await expect(back).toBeVisible();
  // The same button, so that the keyboard goes on from there.
  await expect(back).toBeFocused();
  await expect(back).toHaveAccessibleDescription(/ernannt von Lotte Testpilot$/);
  await expect(page.getByRole('region', { name: 'Einträge' })).toContainText('Milo Testpilot');
  await sound(page);
  await page.keyboard.press('Enter');
  await expect(row.getByRole('button', { name: /^FC ernennen ?: Milo Testpilot$/ })).toBeFocused();

  await other.reload();
  await card(other, 'Corp').getByRole('button', { name: /^Verlassen/ }).focus();
  await other.keyboard.press('Enter');
  await expect(card(other, 'Corp')).toContainText('liest mit');
  await other.context().close();
});

const secondPlayer = async (browser: Browser, page: Page) => (await browser.newContext({ viewport: page.viewportSize() })).newPage();

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('opening, joining, appointing and leaving work, and a hostile name is text', async ({ page, app, login, browser }) => {
    await login(page, LEADER);
    await page.goto(`${app.url}/gruppen`);
    await card(page, 'Corp').getByRole('button', { name: /^Gruppe öffnen/ }).click();
    await page.waitForURL(/\/gruppen\/[0-9a-f-]{36}$/);
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: page.viewportSize() });
    const other = await context.newPage();
    // Its name breaks no page, also not the one of the login.
    await other.goto(app.url);
    await other.getByRole('button', { name: 'Mit EVE anmelden' }).click();
    await other.getByRole('button', { name: 'Hans' }).click();
    await other.waitForURL((url) => url.href.startsWith(app.url));
    await other.goto(`${app.url}/gruppen`);
    await card(other, 'Corp').getByRole('button', { name: /^Verlassen/ }).click();
    await card(other, 'Corp').getByRole('button', { name: /^Mitmachen/ }).click();
    await expect(status(other)).toContainText('Der Charakter macht jetzt mit.');
    await page.reload();
    await expect(page.locator('main b, main img[src=x]')).toHaveCount(0);
    const members = page.locator('details.members > summary');
    await members.click();
    const row = page.getByRole('listitem').filter({ hasText: HOSTILE_NAME }).first();
    await row.getByRole('button', { name: /^Manager ernennen/ }).click();
    await members.click();
    await expect(row.getByRole('button', { name: /^Manager abberufen/ })).toBeVisible();
    await other.goto(`${app.url}/gruppen`);
    await expect(card(other, 'Corp')).toContainText('Doktrin-Manager');
    await expect(other.locator('main b, main img[src=x]')).toHaveCount(0);
    await card(other, 'Corp').getByRole('button', { name: /^Verlassen/ }).click();
    await expect(card(other, 'Corp')).toContainText('liest mit');
    await context.close();
  });
});

test('an ordinary group is seen without scrolling', async ({ page, app, login }) => {
  await placeGroups(sql as never);
  await sql`update eve_group set ceo_id = ${LEADER} where eve_id = ${NIGHT}`;
  await login(page, LEADER);
  await page.goto(`${app.url}/gruppen`);
  const [{ account }] = (await sql`select account_id as account from character where id = ${LEADER}`) as unknown as [{ account: string }];
  // Two alts of the leader, and seven others.
  await place(sql as never, 90000981, { account, name: 'Lottes Hauler' });
  await place(sql as never, 90000982, { account, name: 'Lottes Scout' });
  const others = Array.from({ length: 7 }, (_, i) => 90000983 + i);
  for (const [i, id] of others.entries()) await place(sql as never, id, { name: `Pilot Nummer ${i + 1}`, checked: i === 5 ? '30 hours' : '5 minutes' });
  await sql`update character set login_allowed = true where id = any(${others})`;
  const room = await placeRoom(sql as never, 'corporation', [LEADER, 90000981, ...others]);
  await sql`update room set name = 'Nachtschicht'`;
  await placeRoom(sql as never, 'alliance', [LEADER]);
  await sql`update room set name = 'Bündnis' where eve_id = ${ALLIANCE}`;
  await sql`insert into appointment (room_id, character_id, role, by_character_id) values (${room}, ${others[0]!}, 'fc', ${LEADER}), (${room}, ${others[0]!}, 'manager', ${LEADER}), (${room}, ${others[1]!}, 'fc', ${others[2]!})`;
  await sql`insert into room_log (room_id, kind, actor_id, subject_id, role) values (${room}, 'opened', ${LEADER}, null, null), (${room}, 'appointed', ${LEADER}, ${others[0]!}, 'fc'), (${room}, 'appointed', ${LEADER}, ${others[0]!}, 'manager')`;
  for (const id of others) await sql`insert into room_log (room_id, kind, actor_id) values (${room}, 'joined', ${id})`;
  const phone = page.viewportSize()!.width === 360;
  // How groups work is folded away once it was read, and stays so.
  await page.goto(`${app.url}/gruppen`);
  await sound(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gruppen-erklaerung-${page.viewportSize()!.width}.png`, fullPage: true });
  await foldHow(page);
  for (const size of phone ? [{ width: 360, height: 800 }] : [{ width: 1920, height: 950 }, { width: 1366, height: 650 }]) {
    await page.setViewportSize(size);
    for (const [name, path] of [['gruppen', '/gruppen'], ['gruppe', `/gruppen/${room}`]] as const) {
      await page.goto(app.url + path);
      if (name === 'gruppe') await expect(page.getByRole('button', { name: 'Alle Ernennungen von Pilot Nummer 3 beenden' })).toBeVisible();
      await sound(page);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${size.width}.png`, fullPage: phone });
      if (!phone) expect.soft(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), `${name} ${size.width}`).toBeLessThanOrEqual(0);
    }
  }
  await openCards(page);
  await sound(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gruppe-offen-${page.viewportSize()!.width}.png`, fullPage: true });
});

test('reading by itself, a moderator, and a ban by name and from the list', async ({ page, app, login, browser }) => {
  await placeGroups(sql as never);
  await sql`update eve_group set ceo_id = ${LEADER} where eve_id = ${NIGHT}`;
  const room = await placeRoom(sql as never, 'corporation', []);
  await sql`update room set name = 'Nachtschicht'`;
  await login(page, LEADER);
  await page.goto(`${app.url}/gruppen/${room}`);
  await expect(page.getByRole('heading', { name: 'Mitglieder (1)' })).toBeVisible();
  await openCards(page);

  const other = await secondPlayer(browser, page);
  await login(other, MEMBER);
  await other.goto(`${app.url}/gruppen`);
  await card(other, 'Nachtschicht').getByRole('button', { name: /^Verlassen/ }).click();
  await expect(card(other, 'Nachtschicht')).toContainText('liest mit');
  await card(other, 'Nachtschicht').getByRole('link', { name: /^Ansehen/ }).click();
  await expect(other.getByText('Du liest hier mit. Niemand sieht deinen Namen.')).toBeVisible();
  await expect(other.getByText(/sehen Leitung, Moderatoren und Doktrin-Manager den Namen/)).toBeVisible();
  await sound(other);
  // Nobody sees who only reads.
  await page.reload();
  await expect(page.getByRole('button', { name: /Milo Testpilot$/ })).toHaveCount(0);
  await other.getByRole('button', { name: /^Mitmachen/ }).focus();
  await other.keyboard.press('Enter');
  await expect(status(other)).toContainText('Der Charakter macht jetzt mit.');

  await page.reload();
  await page.getByRole('button', { name: /^Moderator ernennen ?: Milo Testpilot$/ }).click();
  await expect(page.getByRole('button', { name: /^Moderator abberufen ?: Milo Testpilot$/ })).toBeVisible();
  // A further character without a login is counted, and only who has a role stays in the list.
  const list = page.locator('details.members');
  await sql`update account set main_character_id = null where main_character_id = ${MEMBER}`;
  await page.reload();
  await expect(list).toContainText('Milo Testpilot');
  await sql`update account set main_character_id = ${MEMBER} where id = (select account_id from character where id = ${MEMBER})`;
  await place(sql as never, 90000099, { name: 'Stiller Alt' });
  await sql`insert into membership (room_id, character_id) values (${room}, 90000099)`;
  await page.reload();
  await expect(list).toContainText('Dazu macht 1 Charakter mit, mit dem sich niemand anmelden kann.');
  await expect(list).not.toContainText('Stiller Alt');
  await sql`delete from membership where character_id = 90000099`;
  // Folded away it stays so.
  await expect(async () => {
    if ((await list.getAttribute('open')) !== null) await list.locator('summary').first().click();
    await page.reload();
    await expect(list).not.toHaveAttribute('open', '', { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await list.locator('summary').first().click();
  await expect(list.getByText('Milo Testpilot', { exact: true })).toBeVisible();
  await sound(page);
  await other.reload();
  await expect(other.getByRole('heading', { name: 'Mitglieder (2)' })).toBeVisible();
  await openCards(other);
  await expect(other.getByRole('button', { name: /ernennen|^Sperren/ })).toHaveCount(0);
  const bans = (one: Page) => one.locator('details').filter({ hasText: /^Sperren \(/ });
  await bans(other).locator('summary').click();
  await bans(other).getByLabel('Genauer Name in EVE').fill(HOSTILE_NAME);
  await other.keyboard.press('Enter');
  await bans(other).getByRole('button', { name: /^Sperren/ }).click();
  await expect(bans(other).getByRole('status')).toHaveText(`${HOSTILE_NAME} ist gesperrt.`);
  await expect(other.locator('main b, main img[src=x]')).toHaveCount(0);
  await expect(bans(other).getByRole('listitem')).toContainText('von Milo Testpilot');
  await sound(other);

  // The lead bans the moderator, from the list.
  await page.reload();
  await page.getByRole('button', { name: /^Sperren ?: Milo Testpilot$/ }).click();
  await expect(bans(page).getByRole('status')).toHaveText('Milo Testpilot ist gesperrt.');
  await expect(page.getByRole('heading', { name: 'Mitglieder (1)' })).toBeVisible();
  await sound(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gruppe-sperren-${page.viewportSize()!.width}.png`, fullPage: true });
  expect((await other.reload())!.status()).toBe(404);
  await other.goto(`${app.url}/gruppen`);
  await expect(card(other, 'Nachtschicht')).toContainText('Für Milo Testpilot ist diese Gruppe gesperrt.');
  await expect(card(other, 'Nachtschicht').getByRole('button')).toHaveCount(0);
  await sound(other);
  if (SHOTS) await other.screenshot({ path: `${SHOTS}/gruppen-gesperrt-${page.viewportSize()!.width}.png`, fullPage: true });
  await bans(page).getByRole('button', { name: /^Aufheben ?: Milo Testpilot$/ }).click();
  await expect(bans(page).getByRole('status')).toHaveText('Die Sperre ist aufgehoben.');
  await other.reload();
  await expect(card(other, 'Nachtschicht')).toContainText('Mitglied');
  await other.context().close();
});
