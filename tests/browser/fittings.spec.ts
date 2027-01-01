import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { connect } from '../../src/lib/server/db.ts';
import type { FakeEve } from '../../tools/fake-eve/server.ts';
import { expect, test } from './server.ts';

const SHOTS = process.env.SHOTS;
test.use({ hasTouch: async ({}, use, info) => use(info.project.name === 'phone') });
const onPhone = () => test.info().project.name === 'phone';

const HULLS = [['Rifter', 587], ['Vexor', 626], ['Guardian', 11987], ['Raven', 638], ['Atron', 608], ['Venture', 32880], ['Thorax', 627], ['Merlin', 603]] as const;
const items = [{ type_id: 484, flag: 'HiSlot0', quantity: 1 }, { type_id: 2046, flag: 'LoSlot0', quantity: 1 }, { type_id: 185, flag: 'Cargo', quantity: 500 }];
const gameFits = (count: number, name = 'Spielfit') => Array.from({ length: count }, (_, i) => ({
  fitting_id: 1000 + i, name: i === 1 ? `${name} "<b>zwei" & ä` : `${name} ${i + 1}`, description: '', ship_type_id: HULLS[i % HULLS.length]![1] as number, items,
}));
let next = 0;
function pilot(eve: FakeEve, name: string, fittings = gameFits(3)): number {
  const id = (onPhone() ? 90_500_000 : 90_600_000) + test.info().retry * 1000 + ++next;
  eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, fittings });
  return id;
}
/** An account may read 60 fits a minute, so this many go straight into the database. */
async function own(databaseUrl: string, characterId: number, count: number) {
  const sql = connect(databaseUrl, 1);
  try {
    const [{ account_id }] = await sql<[{ account_id: string }]>`select account_id from character where id = ${characterId}`;
    for (let i = 0; i < count; i++) {
      const [ship, type] = HULLS[i % HULLS.length]!;
      const [{ id }] = await sql<[{ id: string }]>`insert into fit (account_id, name, ship_type_id, origin, updated_at) values (${account_id}, ${`Eigener Fit ${i + 1}`}, ${type}, 'text', now() - ${i} * interval '1 minute') returning id`;
      await sql`insert into fit_version (fit_id, number, ship_type_id, esf) values (${id}, 1, ${type}, ${`%esf/1\n${ship} "Eigener Fit ${i + 1}"\n\n125mm Gatling AutoCannon I\n`})`;
    }
  } finally {
    await sql.end();
  }
}
const game = (page: Page) => page.locator('#spiel');
const mine = (page: Page) => page.locator('#deine-fits');
const cardIn = (page: Page, name: string) => game(page).locator('.card').filter({ has: page.getByText(name, { exact: true }) });
const peek = (page: Page) => page.locator('.peek:popover-open');
async function check(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
const height = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight / innerHeight);
const asksFor = (page: Page) => {
  const asked: string[] = [];
  page.on('request', (request) => /\/pilot\/\d+\/fits$/.test(request.url()) && asked.push(request.url()));
  return asked;
};

test('500 fits in the game and 200 own ones are at most about two screens, and more come on a click', async ({ page, app, eve, login, databaseUrl }) => {
  const id = pilot(eve, 'Vera Viel', gameFits(500));
  await login(page, id);
  await own(databaseUrl, id, 200);
  for (const [width, high] of onPhone() ? [[360, 800]] : [[1920, 950], [1280, 800]]) {
    await page.setViewportSize({ width: width!, height: high! });
    await page.goto(`${app.url}/fits#spiel`);
    await expect(game(page).getByText('500 Fits', { exact: true })).toBeVisible();
    await expect(mine(page).locator('.card:visible')).toHaveCount(width === 360 ? 5 : 24);
    expect.soft(await height(page), `${width}`).toBeLessThanOrEqual(width === 360 ? 2.5 : 2);
    await check(page);
    if (!SHOTS) continue;
    const shot = (name: string) => page.screenshot({ path: `${SHOTS}/fittings-${name}-${width}.png` });
    await page.evaluate(() => scrollTo(0, 0));
    await shot('offen');
    await page.screenshot({ path: `${SHOTS}/fittings-ganz-${width}.png`, fullPage: true });
    await game(page).scrollIntoViewIfNeeded();
    await game(page).evaluate((one) => one.scrollIntoView());
    await shot('spiel');
    const card = cardIn(page, 'Spielfit 1');
    if (width === 360) await card.locator('.values').click();
    else await card.hover();
    await expect(peek(page)).toContainText('Mit Munition aus dem Frachtraum: EMP S.');
    await page.waitForTimeout(200);
    await shot('ueberblick');
    await page.keyboard.press('Escape');
    await game(page).locator(':scope > summary').click();
    await page.evaluate(() => scrollTo(0, 0));
    await shot('zu');
    // Unfolded, it looks for what is new.
    const again = page.waitForResponse(/\/pilot\/\d+\/fits$/);
    await game(page).locator(':scope > summary').click();
    await again;
  }
  const more = game(page).getByRole('link', { name: /^Mehr zeigen/ });
  await expect(more).toHaveText(`Mehr zeigen, es fehlen noch ${onPhone() ? 495 : 476}`, { useInnerText: true });
  const asked = asksFor(page);
  await more.click();
  await expect(game(page).locator('.card:visible')).toHaveCount(48);
  await mine(page).getByRole('link', { name: /^Mehr zeigen/ }).click();
  await expect(mine(page).locator('.card:visible')).toHaveCount(48);
  await expect(game(page).locator('.card:visible')).toHaveCount(48);
  expect(asked).toEqual([]);
});

test('folded nobody asks EVE, the choice is kept, and the link at the top unfolds', async ({ page, app, eve, login, databaseUrl }) => {
  const id = pilot(eve, 'Fanny Falt');
  await login(page, id);
  // Without own fits it is what somebody comes for.
  await page.goto(`${app.url}/fits`);
  await expect(game(page).locator('.card')).toHaveCount(3);
  await expect(game(page).locator('summary').first()).toContainText('Fanny Falt: 3 Fits, 3 neu');
  await own(databaseUrl, id, 1);
  // Another tab, because the one that is open stays as it was left.
  page = await page.context().newPage();
  const asked = asksFor(page);
  await page.goto(`${app.url}/fits`);
  await expect(mine(page).locator('.card')).toHaveCount(1);
  await page.waitForLoadState('networkidle');
  await expect(game(page)).not.toHaveAttribute('open');
  expect(asked).toEqual([]);
  await check(page);

  await page.getByRole('link', { name: 'Aus dem Spiel holen' }).click();
  await expect(game(page).locator('.card')).toHaveCount(3);
  await expect(game(page).locator('summary').first()).toBeInViewport();
  const summary = game(page).locator(':scope > summary');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(game(page)).not.toHaveAttribute('open');
  await expect(summary).toContainText('3 Fits, 3 neu');
  await page.keyboard.press('Enter');
  await expect(game(page)).toHaveAttribute('open');
  asked.length = 0;
  await page.goto(`${app.url}/fits`);
  await expect(game(page).locator('.card')).toHaveCount(3);
  await summary.click();
  asked.length = 0;
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(game(page)).not.toHaveAttribute('open');
  expect(asked).toEqual([]);
});

test('filters work alone and together without asking EVE, and holen changes only the card', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Holger Hol', gameFits(80)));
  await page.goto(`${app.url}/fits`);
  await expect(game(page).getByText('80 Fits', { exact: true })).toBeVisible();
  const asked = asksFor(page);
  const search = game(page).getByRole('searchbox');
  await search.fill('vexor cruiser');
  await expect(game(page).getByText('10 Fits', { exact: true })).toBeVisible();
  await search.fill('');
  await game(page).getByRole('combobox', { name: 'Kategorie', exact: true }).selectOption('Schaden');
  await game(page).getByText('+ Filter').click();
  await game(page).getByRole('combobox', { name: 'Schiffstyp', exact: true }).selectOption('Frigate');
  await expect(game(page).getByText('+ Filter')).toHaveCount(0);
  await expect(game(page).getByRole('combobox', { name: 'Schiffstyp', exact: true })).toBeFocused();
  await game(page).getByRole('combobox', { name: 'Gruppieren', exact: true }).selectOption('Schiffstyp');
  await expect(game(page).getByRole('heading', { level: 3 })).toHaveText(/^Frigate 20/);
  await game(page).getByLabel('Nur neue').check();
  await check(page);

  const first = game(page).locator('.card').first();
  const name = await first.locator('.name').innerText();
  await first.getByRole('button', { name: `„${name}“ holen` }).focus();
  const before = await page.evaluate(() => scrollY);
  await page.keyboard.press('Enter');
  await expect(game(page).getByRole('status')).toContainText(`„${name}“ ist geholt.`);
  await expect(game(page).getByText('19 Fits', { exact: true })).toBeVisible();
  await expect(game(page).locator('.card .open').first()).toBeFocused();
  expect(Math.abs((await page.evaluate(() => scrollY)) - before)).toBeLessThan(250);
  await expect(game(page).getByRole('combobox', { name: 'Gruppieren', exact: true })).toHaveValue('klasse');
  await expect(mine(page).locator('.card')).toHaveCount(1);
  await game(page).getByLabel('Nur neue').uncheck();
  await expect(cardIn(page, name)).toContainText('✓ schon geholt');
  await expect(cardIn(page, name).getByRole('button', { name: /holen$/ })).toHaveCount(0);
  await check(page);
  await game(page).getByRole('link', { name: 'Filter Schiffstyp entfernen' }).click();
  await expect(game(page).getByText('+ Filter')).toBeFocused();
  expect(asked).toEqual([]);

  // Back from the own fit everything is as it was left, and a new visit knows it too.
  await game(page).getByLabel('Nur neue').check();
  await game(page).getByLabel('Nur neue').uncheck();
  await cardIn(page, name).locator('.open').click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await page.goBack();
  await expect(game(page).getByRole('combobox', { name: 'Kategorie', exact: true })).toHaveValue('damage');
  await expect(cardIn(page, name)).toContainText('schon geholt');
  await page.reload();
  // Whoever uses the computer next finds nothing about the player.
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toMatch(/Holger|Spielfit|90[56]00/);
  await page.goto(`${app.url}/fits#spiel`);
  await expect(cardIn(page, name)).toContainText('schon geholt');
});

test('the box has what the workbench has, and a click opens a fit from the game without saving it', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Bodo Box'));
  await page.goto(`${app.url}/fits`);
  const card = cardIn(page, 'Spielfit 1');
  if (onPhone()) await card.getByRole('button', { name: 'Werte: Spielfit 1' }).click();
  else await card.hover();
  await expect(peek(page)).toContainText('Mit Skills und Implantaten von Bodo Box.');
  const values = await peek(page).locator('dd').evaluateAll((all) => all.map((one) => one.firstChild!.textContent!.trim()));
  await check(page);
  await page.keyboard.press('Escape');
  await card.locator('.open').click();
  await expect(page.getByRole('region', { name: 'Kernwerte' })).toBeVisible({ timeout: 30_000 });
  const core = (await page.locator('main').innerText()).replaceAll(/\s/g, ' ');
  // Its guns are empty there. The box counts with the ammunition of the cargo hold, and says so.
  for (const value of values.slice(1, -1)) expect(core).toContain(value.replaceAll(/\s/g, ' '));
  await page.getByRole('button', { name: 'Werkbank schließen' }).click();
  await expect(page).toHaveURL(`${app.url}/fits`);
  await expect(mine(page)).toContainText('Du hast noch keine Fits.');
  await expect(game(page).getByText('Spielfit "<b>zwei" & ä', { exact: true })).toBeVisible();
});

test('whoever logs in next finds nothing that was typed', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Paula Privat', gameFits(20)));
  await page.goto(`${app.url}/hangar`);
  await page.getByRole('searchbox').first().fill('Geheimname');
  await page.getByRole('link', { name: 'Fittings' }).first().click();
  await page.locator('#text').fill('Geheimname im Text');
  await mine(page).waitFor();
  await page.getByRole('searchbox').first().fill('Geheimname');
  await game(page).getByText('+ Filter').click();
  await game(page).getByRole('combobox', { name: 'Schiffstyp', exact: true }).selectOption('Frigate');
  await game(page).getByRole('searchbox').fill('Geheimname');
  await page.getByRole('link', { name: 'Hangar' }).first().click();
  await expect(page).toHaveURL(/hangar$/);
  // In this visit the search is as it was left.
  await page.goBack();
  await expect(game(page).getByRole('searchbox')).toHaveValue('Geheimname');
  await page.goForward();
  await expect(page).toHaveURL(/hangar$/);
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
  const stored = () => page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(await stored()).not.toMatch(/Geheim|Frigate/);
  await login(page, pilot(eve, 'Quirin Quer', gameFits(20)));
  const seen = new Set<string>();
  for (let i = 0; i < 12 && !(seen.has('/fits') && seen.has('/hangar')); i++) {
    await page.goBack();
    await page.waitForLoadState('networkidle');
    const { host, pathname } = new URL(page.url());
    if (host !== new URL(app.url).host) continue;
    seen.add(pathname);
    const values = await page.locator('input, textarea').evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value).join());
    expect(values, page.url()).not.toContain('Geheim');
    expect(await stored(), page.url()).not.toMatch(/Geheim|Frigate/);
  }
  expect(seen).toContain('/fits');
});

test('a fit that is gone from the game says so and goes, and the text belongs to its character', async ({ page, app, eve, login }) => {
  const id = pilot(eve, 'Gerda Gone', gameFits(2));
  await login(page, id);
  await page.route(/\/importGame/, (route) => route.fulfill({ status: 404, json: { type: 'error', status: 404, error: { message: 'Diesen Fit gibt es im Spiel nicht mehr.' } } }), { times: 1 });
  await page.goto(`${app.url}/fits`);
  await cardIn(page, 'Spielfit 1').getByRole('button', { name: /holen$/ }).focus();
  await page.keyboard.press('Enter');
  await expect(game(page).getByRole('status')).toContainText('„Spielfit 1“ gibt es im Spiel nicht mehr.');
  await expect(game(page).locator('.card')).toHaveCount(1);
  await expect(game(page).locator('.card .open')).toBeFocused();
  // The last one under "Nur neue": what is left is the box for it.
  await game(page).getByLabel('Nur neue').check();
  await game(page).getByRole('button', { name: /holen$/ }).focus();
  await page.keyboard.press('Enter');
  await expect(game(page).getByRole('status')).toContainText('ist geholt.');
  await expect(game(page).getByLabel('Nur neue')).toBeFocused();
  await game(page).getByRole('combobox', { name: 'Charakter' }).evaluate((one) => one.dispatchEvent(new Event('change', { bubbles: true })));
  await expect(game(page).getByRole('status')).not.toContainText('ist geholt.');
});

test('"Mehr zeigen" keeps the focus, and with its last click the first new fit has it', async ({ page, app, eve, login, databaseUrl }) => {
  const id = pilot(eve, 'Mona Mehr', gameFits(60));
  await login(page, id);
  await own(databaseUrl, id, 60);
  await page.goto(`${app.url}/fits#spiel`);
  await expect(game(page).getByText('60 Fits', { exact: true })).toBeVisible();
  for (const list of [mine(page), game(page)]) {
    const more = list.getByRole('link', { name: /^Mehr zeigen/ });
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(list.locator('.card:visible')).toHaveCount(48);
    await expect(more).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(list.locator('.card:visible')).toHaveCount(60);
    await expect(more).toHaveCount(0);
    await expect(list.locator('.card .open').nth(48)).toBeFocused();
  }
});

test('groups of own fits fold away and stay so', async ({ page, app, eve, login, databaseUrl }) => {
  const id = pilot(eve, 'Gitta Gruppe');
  await login(page, id);
  await own(databaseUrl, id, 3);
  await page.goto(`${app.url}/fits?gruppe=kategorie`);
  await page.waitForLoadState('networkidle');
  const head = mine(page).locator('h3 button').first();
  await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await expect(mine(page).locator('section').filter({ has: page.locator('h3 button') }).first().locator('.card').first()).toBeHidden();
  await page.reload();
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await check(page);
});

test('a click that opens another tab leaves the focus of this one alone', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Tina Tabklick', gameFits(60)));
  await page.goto(`${app.url}/fits`);
  await page.waitForLoadState('networkidle');
  await page.getByRole('link', { name: 'Aus dem Spiel holen' }).click();
  await expect(page).toHaveURL(/#spiel$/);
  const more = page.locator('#spiel').getByRole('link', { name: /^Mehr zeigen/ });
  const count = await page.locator('#spiel .card').count();
  const [tab] = await Promise.all([page.context().waitForEvent('page'), more.click({ modifiers: ['ControlOrMeta'] })]);
  await tab.close();
  await expect(page.locator('#spiel .card')).toHaveCount(count);
  // The next answer is no answer to that click.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.goBack();
  await expect(page).toHaveURL(`${app.url}/fits`);
  await page.waitForTimeout(300);
  await expect(page.locator('#spiel .card :focus')).toHaveCount(0);
});

test('an unsaved draft is not lost to a fit from the game', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Dirk Draft'));
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill('[Punisher, Mein Entwurf]\nDamage Control I');
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByRole('region', { name: 'Kernwerte' })).toBeVisible({ timeout: 30_000 });
  await page.goto(`${app.url}/fits`);
  await cardIn(page, 'Spielfit 1').locator('.open').click();
  await expect(page.locator('main')).toContainText('125mm Gatling AutoCannon I', { timeout: 30_000 });
  await page.getByRole('region', { name: 'Dein Entwurf' }).getByRole('button', { name: 'Weiterbauen' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Mein Entwurf');
});

test('own fits are filtered by the address, and the ways into it still work', async ({ page, app, eve, login, databaseUrl }) => {
  const id = pilot(eve, 'Emma Eigen');
  await login(page, id);
  await own(databaseUrl, id, 40);
  await page.goto(`${app.url}/fits?schiff=587`);
  await expect(mine(page).locator('.card')).toHaveCount(5);
  await page.goto(`${app.url}/fits?q=vexor`);
  await expect(mine(page).locator('.card')).toHaveCount(5);
  await page.getByRole('link', { name: 'Alle Fits zeigen' }).click();
  await expect(mine(page).locator('.card')).toHaveCount(24);
  await page.locator('select[name=gruppe]').selectOption('Kategorie');
  await expect(page).toHaveURL(/gruppe=kategorie/);
  await expect(mine(page).getByRole('heading', { level: 3 }).first()).toHaveText(/^Schaden 25/);
  const head = page.getByRole('search').first();
  await head.getByText('+ Filter').click();
  await head.getByRole('combobox', { name: 'Schiffstyp', exact: true }).selectOption('Cruiser');
  await expect(page).toHaveURL(/typ=/);
  await expect(mine(page).locator('.card').first()).toBeVisible();
  await check(page);
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('the fits in the game are shown, filtered and fetched', async ({ page, app, eve, login }) => {
    await login(page, pilot(eve, 'Otto Ohne'));
    await page.goto(`${app.url}/fits`);
    await page.getByRole('button', { name: 'Fits anzeigen' }).click();
    await expect(game(page).locator('.card')).toHaveCount(3);
    await game(page).getByRole('searchbox').fill('vexor');
    await page.getByRole('button', { name: 'Fits anzeigen' }).click();
    await expect(game(page).locator('.card')).toHaveCount(1);
    await game(page).getByRole('button', { name: /holen$/ }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  });
});

test('the file that the game exports gives its fits, and the page stays in order with it', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Fiona File'));
  await page.goto(`${app.url}/fits`);
  await page.getByText('Fits von Corp oder Allianz').click();
  const buffer = Buffer.from(`<?xml version="1.0" ?><fittings>${['Eins', 'Zwei'].map((name) => `<fitting name="${name}"><description value=""/><shipType value="Rifter"/><hardware slot="low slot 0" type="Damage Control II"/></fitting>`).join('')}<fitting name="Drei"><shipType value="Nichts"/></fitting></fittings>`);
  await page.getByLabel(/^XML-Datei/).setInputFiles({ name: 'allianz.xml', mimeType: 'text/xml', buffer });
  await page.getByLabel(/^Tag für alle/).fill('Allianz');
  await check(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/datei-${page.viewportSize()!.width}.png`, fullPage: true });
  await page.getByRole('button', { name: 'Datei hochladen' }).click();
  await expect(page.getByText('2 Fits sind geholt.')).toBeVisible();
  await expect(page.getByText('Drei: Dieses Schiff kennt Fitsune nicht.')).toBeVisible();
  await expect(mine(page).locator('.card')).toHaveCount(2);
  await expect(mine(page).locator('.card').first()).toContainText('Tags: Allianz');
  await check(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/datei-danach-${page.viewportSize()!.width}.png`, fullPage: true });
});
