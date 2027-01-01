import AxeBuilder from '@axe-core/playwright';
import type { Browser, Page } from '@playwright/test';
import postgres from 'postgres';
import { place, placeRoom } from '../server/room-cast.ts';
import { expect, openCards, test } from './server.ts';

const [OWNER, FRIEND] = [90000861, 90000862];
const SHOTS = process.env.SHOTS_DIR;

let sql: postgres.Sql;
test.beforeEach(async ({ eve, databaseUrl }) => {
  sql = postgres(databaseUrl, { max: 2, types: { bigint: { to: 20, from: [20], serialize: String, parse: Number } }, onnotice: () => {} }) as unknown as postgres.Sql;
  for (const [id, name] of [[OWNER, 'Konrad Testpilot'], [FRIEND, 'Selma Testpilot']] as const) {
    if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, fittings: [] });
  }
  await sql`delete from room`;
  await sql`delete from character where id between 90000861 and 90000899 or id >= 95000000`;
  await sql`delete from eve_group`;
});
test.afterEach(() => sql.end());

async function sound(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const target of await page.locator('main :is(button, input:not([type=checkbox]), label:has([type=checkbox]), select, summary):visible, main a.open').all()) {
    expect.soft((await target.boundingBox())!.height, await target.innerText()).toBeGreaterThanOrEqual(44);
  }
}
const status = (page: Page) => page.getByRole('status').first();
const card = (page: Page, name: string) => page.locator('.card').filter({ has: page.getByRole('heading', { name }) });
const secondPlayer = async (browser: Browser, page: Page, javaScriptEnabled = true) => (await browser.newContext({ viewport: page.viewportSize(), javaScriptEnabled })).newPage();

test('with the keyboard: found a circle, invite by a copied link, join, hand over and ban', async ({ page, context, app, login, browser }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await login(page, OWNER);
  await page.goto(`${app.url}/gruppen`);
  await sound(page);
  await page.getByLabel('Name').fill('Die Runde');
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/gruppen\/[0-9a-f-]{36}$/);
  // A new circle asks to invite somebody.
  await expect(page.getByRole('button', { name: 'Link erstellen' })).toBeVisible();
  await openCards(page);
  await page.getByRole('button', { name: 'Link erstellen' }).focus();
  await page.keyboard.press('Enter');
  const field = page.getByLabel(/^Neuer Link/);
  await expect(field).toHaveValue(/\/einladung\/[\w-]{43}$/);
  const link = await field.inputValue();
  await sound(page);
  await page.getByRole('button', { name: 'Link kopieren' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Der Link ist kopiert.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  const other = await secondPlayer(browser, page);
  // Not logged in: nothing about the circle.
  await other.goto(link);
  await expect(other.getByText('öffne den Link danach noch einmal')).toBeVisible();
  await expect(other.getByText('Die Runde')).toHaveCount(0);
  await sound(other);
  await login(other, FRIEND);
  await other.goto(link);
  await expect(other.getByText('Konrad Testpilot lädt dich in den Freundeskreis Die Runde ein.')).toBeVisible();
  await sound(other);
  await other.getByRole('button', { name: 'Mit Selma Testpilot mitmachen' }).focus();
  await other.keyboard.press('Enter');
  await other.waitForURL(/\/gruppen\/[0-9a-f-]{36}$/);
  await expect(other.getByRole('heading', { level: 1, name: 'Die Runde' })).toBeVisible();
  await expect(other.getByRole('heading', { name: 'Einladen' })).toHaveCount(0);
  await other.goto(link);
  await expect(other.getByText('Diese Einladung gilt nicht mehr.')).toBeVisible();

  await page.reload();
  await page.getByText('Leitung übergeben', { exact: true }).click();
  await page.getByRole('button', { name: 'Anbieten' }).click();
  await expect(status(page)).toContainText('Das Angebot steht.');
  await sound(page);
  await other.goto(`${app.url}/gruppen`);
  await sound(other);
  await card(other, 'Die Runde').getByRole('button', { name: /^Annehmen/ }).click();
  await expect(other.getByRole('heading', { name: 'Mitglieder (2)' })).toBeVisible();
  await expect(status(other)).toContainText('Der Kreis gehört jetzt dir.');
  await openCards(other);

  await other.getByRole('button', { name: /^Sperren ?: Konrad Testpilot$/ }).click();
  await expect(other.getByRole('heading', { name: 'Mitglieder (1)' })).toBeVisible();
  await page.goto(`${app.url}/gruppen`);
  await expect(page.getByText('Konrad Testpilot ist nicht mehr in Die Runde')).toBeVisible();
  await other.context().close();
});

test('without scripts: found, invite, join, leave, choose who leads and delete', async ({ page: scripted, app, login, browser }) => {
  const [page, other] = [await secondPlayer(browser, scripted, false), await secondPlayer(browser, scripted, false)];
  await login(page, OWNER);
  await login(other, FRIEND);
  await page.goto(`${app.url}/gruppen`);
  await page.getByLabel('Name').fill('<b>Runde</b> <img src=x>');
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await page.getByRole('button', { name: 'Link erstellen' }).click();
  await other.goto(await page.getByLabel(/^Neuer Link/).inputValue());
  await other.getByRole('button', { name: /mitmachen$/ }).click();
  for (const one of [page, other]) await expect(one.locator('main b, main img[src=x]')).toHaveCount(0);

  await page.goto(`${app.url}/gruppen`);
  await card(page, '<b>Runde').getByRole('button', { name: /^Verlassen/ }).click();
  await expect(card(page, '<b>Runde')).toContainText('Zurzeit leitet niemand.');
  await other.goto(`${app.url}/gruppen`);
  await expect(card(other, '<b>Runde')).toContainText('Zurzeit leitet niemand.');
  await expect(other.getByText('Wähle, mit welchem Charakter')).toHaveCount(0);
  // Nobody knows any more who has led: first the warning.
  await sql`update room set last_lead_id = null`;
  await page.goto(`${app.url}/gruppen`);
  await expect(page.getByRole('button', { name: /^Trotzdem übernehmen/ })).toBeHidden();
  await page.locator('summary').filter({ hasText: 'Leitung übernehmen' }).click();
  await expect(page.getByText('zeigt den anderen womöglich, dass er zu dem gehört, der zuletzt geleitet hat')).toBeVisible();
  await page.getByRole('button', { name: /^Trotzdem übernehmen/ }).click();
  await expect(page.getByRole('heading', { name: 'Mitglieder (2)' })).toBeVisible();

  await page.goto(`${app.url}/konto`);
  await expect(page.locator('.delete')).toContainText('<b>Runde</b>');
  await page.goBack();
  await page.locator('details.manage > summary').click();
  await page.getByText('Löschen', { exact: true }).click();
  await page.getByRole('button', { name: 'Kreis endgültig löschen' }).click();
  await expect(page).toHaveURL(`${app.url}/gruppen`);
  await other.reload();
  await expect(other.getByText('Selma Testpilot ist nicht mehr in <b>Runde</b>')).toBeVisible();
  for (const one of [page, other]) await one.context().close();
});

test('who leads next, and the links that are left after a ban', async ({ page, app, login }) => {
  await login(page, OWNER);
  const [{ account }] = (await sql`select account_id as account from character where id = ${OWNER}`) as unknown as [{ account: string }];
  await place(sql as never, 90000881, { account, name: 'Konrads Scout' });
  await place(sql as never, 90000882, { name: 'Pilot im Kreis' });
  const room = await placeRoom(sql as never, 'friends', [OWNER, 90000882], { account, lead: OWNER });
  await sql`update room set name = 'Die Runde'`;
  await sql`insert into invitation (room_id, token_hash) values (${room}, 'eins'), (${room}, 'zwei')`;
  const width = page.viewportSize()!.width;
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true }); };
  await page.goto(`${app.url}/gruppen/${room}`);
  await openCards(page);
  await page.getByRole('button', { name: /^Sperren ?: Pilot im Kreis$/ }).click();
  await expect(page.getByText('Pilot im Kreis ist gesperrt. Es sind noch 2 Einladungen offen.')).toBeVisible();
  await page.getByText('Mit einem anderen Charakter leiten').click();
  await expect(page.locator('main option')).toHaveText(['Konrads Scout (macht dann mit)']);
  await sound(page);
  await shot('kreis-gesperrt');

  await page.goto(`${app.url}/gruppen`);
  await card(page, 'Die Runde').getByRole('button', { name: /^Verlassen/ }).click();
  await expect(card(page, 'Die Runde').locator('option')).toHaveText(['Konrad Testpilot (hat zuletzt geleitet)']);
  await sound(page);
  await shot('gruppen-leitung');
  await sql`update room set last_lead_id = null`;
  await page.reload();
  await card(page, 'Die Runde').locator('summary').click();
  await expect(card(page, 'Die Runde').locator('option')).toHaveCount(2);
  await sound(page);
  await shot('gruppen-warnung');
});

test('the circle of a stranger who has invited the whole corporation stands apart, is hidden and shown again', async ({ page, app, login }) => {
  await login(page, FRIEND);
  await page.goto(`${app.url}/gruppen`);
  const owner = await place(sql as never, 90000892, { name: 'Fremder Pilot' });
  const room = await placeRoom(sql as never, 'friends', [90000892], { account: owner, lead: 90000892 });
  await sql`update room set name = 'Kommt alle <b>her</b>' where id = ${room}`;
  await sql`insert into room_guest (room_id, kind, eve_id, name) select ${room}, 'corporation', corporation_id, 'x' from character where id = ${FRIEND}`;
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${page.viewportSize()!.width}.png`, fullPage: true }); };
  await page.reload();
  const strange = card(page, 'Einladungen an deine Corp oder Allianz');
  await expect(strange).toContainText('Das kann jeder Fremde tun.');
  await expect(card(page, 'Kommt alle')).toHaveCount(0);
  await sound(page);
  await shot('gruppen-fremd');
  await strange.getByRole('button', { name: /^Ausblenden/ }).focus();
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('Die Gruppe ist ausgeblendet. An deinen Rechten ändert das nichts.');
  // Its button is gone.
  await expect(status(page)).toBeFocused();
  await expect(strange).not.toContainText('Das kann jeder Fremde tun.');
  await strange.locator('summary').click();
  await sound(page);
  await shot('gruppen-ausgeblendet');
  await strange.getByRole('button', { name: /^Wieder anzeigen/ }).click();
  await expect(strange).toHaveCount(0);
  await expect(card(page, 'Kommt alle <b>her</b>').getByRole('button', { name: /^Ausblenden/ })).toBeVisible();
  await sound(page);
  await shot('gruppen-bekannt');
});

test('an ordinary circle is seen without scrolling', async ({ page, app, login }) => {
  await login(page, OWNER);
  await page.goto(`${app.url}/gruppen`);
  const [{ account }] = (await sql`select account_id as account from character where id = ${OWNER}`) as unknown as [{ account: string }];
  await place(sql as never, 90000881, { account, name: 'Konrads Scout' });
  const others = Array.from({ length: 7 }, (_, i) => 90000883 + i);
  for (const [i, id] of others.entries()) await place(sql as never, id, { name: `Pilot Nummer ${i + 1}` });
  const room = await placeRoom(sql as never, 'friends', [OWNER, ...others], { account, lead: OWNER });
  await sql`update room set name = 'Die Runde vom Dienstag'`;
  await sql`insert into appointment (room_id, character_id, role, by_character_id) values (${room}, ${others[0]!}, 'fc', ${OWNER}), (${room}, ${others[0]!}, 'manager', ${OWNER})`;
  await sql`insert into invitation (room_id, token_hash) values (${room}, 'eins')`;
  const [asked] = (await sql`insert into account default values returning id`) as unknown as [{ id: string }];
  await place(sql as never, 90000891, { account: asked.id, name: 'Vorsitz' });
  const offered = await placeRoom(sql as never, 'friends', [90000891, OWNER], { account: asked.id, lead: 90000891 });
  await sql`update room set name = 'Angebotener Kreis', offered_to = ${OWNER} where id = ${offered}`;
  await placeRoom(sql as never, 'friends', [90000881], { account, lead: OWNER });
  const phone = page.viewportSize()!.width === 360;
  await page.setViewportSize(phone ? { width: 360, height: 740 } : { width: 1366, height: 650 });
  await page.goto(`${app.url}/gruppen`);
  // Read once.
  await expect(async () => {
    if ((await page.locator('details.how').getAttribute('open')) !== null) await page.locator('details.how summary').click();
    await page.reload();
    await expect(page.locator('details.how')).not.toHaveAttribute('open', '', { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await sound(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gruppen-angebot-${phone ? 360 : 1366}.png`, fullPage: true });
  await sql`delete from room where id <> ${room}`;
  for (const size of phone ? [{ width: 360, height: 740 }] : [{ width: 1920, height: 950 }, { width: 1366, height: 650 }]) {
    await page.setViewportSize(size);
    for (const [name, path] of [['gruppen-kreis', '/gruppen'], ['kreis', `/gruppen/${room}`], ['konto', '/konto'], ['einladung', '']] as const) {
      if (name === 'einladung') {
        await page.goto(`${app.url}/gruppen/${room}`);
        await openCards(page);
        await sound(page);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/kreis-offen-${size.width}.png`, fullPage: phone });
        await page.getByRole('button', { name: 'Link erstellen' }).click();
        const link = await page.getByLabel(/^Neuer Link/).inputValue();
        await sound(page);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/kreis-link-${size.width}.png`, fullPage: phone });
        for (const summary of await page.locator('details.window > summary').all()) await summary.click();
        await page.goto(link);
      } else await page.goto(app.url + path);
      await sound(page);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${size.width}.png`, fullPage: phone });
      if (!phone && name !== 'konto') expect.soft(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), `${name} ${size.width}`).toBe(true);
    }
  }
});

test('a double click offers the lead only to the member that was chosen, also on a slow line', async ({ page, app, login }) => {
  await login(page, OWNER);
  await page.goto(`${app.url}/gruppen`);
  await page.getByLabel('Name').fill('Zwei zur Wahl');
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/gruppen\/[0-9a-f-]{36}$/);
  const room = page.url().split('/').at(-1)!;
  for (const [id, name] of [[90000863, 'Erste Wahl'], [90000864, 'Zweite Wahl']] as const) {
    await place(sql as never, id);
    await sql`update character set name = ${name} where id = ${id}`;
    await sql`insert into membership (room_id, character_id) values (${room}, ${id})`;
  }
  await page.reload();
  await openCards(page);
  await page.getByText('Leitung übergeben', { exact: true }).click();
  await page.locator('form[action="?/offer"] select').selectOption('Zweite Wahl');
  // The answer comes at once, the new data of the page later.
  await page.route('**/__data.json*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  const offers: string[] = [];
  page.on('request', (request) => void (request.method() === 'POST' && request.url().includes('/offer') && offers.push(request.postData() ?? '')));
  const offer = page.getByRole('button', { name: 'Anbieten' });
  await Promise.all([page.waitForResponse((response) => response.url().includes('/offer')), offer.click()]);
  await page.waitForTimeout(150);
  await offer.click();
  await expect(page.getByText('Angeboten an')).toContainText('Zweite Wahl');
  expect(offers).toHaveLength(1);
});
