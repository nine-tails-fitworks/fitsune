import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import postgres from 'postgres';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { FLYABLE } from '../helpers.ts';
import { place, placeGroups, placeRoom } from '../server/room-cast.ts';
import { expect, test } from './server.ts';

const [LEADER, MEMBER, NIGHT, FIRST] = [90000076, 90000077, 98000001, 90000500];
const SHOTS = process.env.SHOTS_DIR;
const SCOPES = ['esi-skills.read_skills.v1', 'esi-assets.read_assets.v1'];
const HARD = '[Caracal, Große Wahl]\nDamage Control II\n\n\n\nHeavy Missile Launcher II, Scourge Fury Heavy Missile';
const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const id = (name: string) => sde.typeByName(name)!.id;

let sql: postgres.Sql;
let [room, doctrine] = ['', ''];
test.beforeEach(async ({ eve, databaseUrl }) => {
  sql = postgres(databaseUrl, { max: 2, types: { bigint: { to: 20, from: [20], serialize: String, parse: Number } }, onnotice: () => {} }) as unknown as postgres.Sql;
  for (const [id, name] of [[LEADER, 'Rike Testpilot'], [MEMBER, 'Milan Testpilot']] as const) {
    if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, corporation: NIGHT, fittings: [] });
  }
  eve.corporations.find(({ id }) => id === NIGHT)!.ceo = LEADER;
  await sql`delete from room`;
  await sql`delete from account where id in (select account_id from character where id between 90000074 and 90000077 or id between ${FIRST} and ${FIRST + 20})`;
  await sql`delete from eve_group`;
  await placeGroups(sql as never);
  await sql`update eve_group set ceo_id = ${LEADER} where eve_id = ${NIGHT}`;
  for (const [id, name] of [[LEADER, 'Rike Testpilot'], [MEMBER, 'Milan Testpilot']] as const) await place(sql as never, id, { name });
  await sql`update character set login_allowed = true where id in (${LEADER}, ${MEMBER})`;
  room = await placeRoom(sql as never, 'corporation', [LEADER, MEMBER]);
  await sql`update room set name = 'Nachtschicht'`;
  const [row] = await sql`insert into doctrine (room_id) values (${room}) returning id`;
  doctrine = row!.id as string;
  const [version] = await sql`insert into doctrine_version (doctrine_id, number, published_at, name) values (${doctrine}, 1, now(), 'Nachtflotte') returning id`;
  for (const [i, role] of ['logistics', 'damage'].entries()) {
    await sql`insert into doctrine_position (version_id, place, role, count, required) values (${version!.id}, ${i + 1}, ${role}, ${i + 2}, true)`;
  }
  const fits: [number, number, string, number, string][] = [[1, 1, 'Example', 587, FLYABLE], [2, 1, 'Große Wahl', 621, HARD], [2, 2, 'Example', 587, FLYABLE]];
  for (const [position, at, name, ship, esf] of fits) {
    await sql`insert into doctrine_fit (version_id, position, place, key, name, ship_type_id, esf) values (${version!.id}, ${position}, ${at}, gen_random_uuid(), ${name}, ${ship}, ${esf})`;
  }
});
test.afterEach(async ({ eve }) => {
  eve.corporations.find(({ id }) => id === NIGHT)!.ceo = 90000001;
  await sql.end();
});

/** 17 more: the first 11 share, and the last 4 of them can fly everything. */
async function crowd() {
  for (let i = 0; i < 17; i++) {
    const id = FIRST + i;
    await place(sql as never, id, { name: `Pilot ${String(i + 1).padStart(2, '0')}` });
    await sql`insert into membership (room_id, character_id, share_fly, share_ready) values (${room}, ${id}, ${i < 11}, ${i < 11 && i % 2 === 0})`;
    await sql`insert into character_token (character_id, ciphertext, key_id, scopes) values (${id}, 'x', 'k1', ${SCOPES})`;
    await sql`insert into character_data (character_id, kind, data, expires_at) values (${id}, 'skills', ${sql.json(i > 6 ? all5 : {})}, now()), (${id}, 'assets', '{}', now())`;
  }
}
const region = (page: Page, name: string | RegExp) => page.getByRole('region', { name });
async function sound(page: Page, name: string) {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
  for (const target of await page.locator('main button:visible, main summary:visible, main a.button:visible, main .links a:visible').all()) {
    expect.soft((await target.boundingBox())!.height, `${name}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
  }
  if (!SHOTS) return;
  const size = page.viewportSize()!;
  for (const { width, height } of size.width > 1000 ? [size, { width: 1366, height: 650 }] : [size]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
    await page.screenshot({ path: `${SHOTS}/${name}-${width}-ganz.png`, fullPage: true });
  }
  await page.setViewportSize(size);
}

test('an FC sees who can fly it as soon as it is calculated, and only of those who share', async ({ page, app, login }) => {
  test.setTimeout(120_000);
  await crowd();
  await login(page, LEADER);
  // One bad answer does not end the asking.
  let refused = 0;
  await page.route('**/stand', (route) => (refused++ === 0 ? route.fulfill({ status: 503, body: '' }) : route.continue()));
  await page.goto(`${app.url}/doktrin/${doctrine}`);
  const card = region(page, 'Wer kann das fliegen');
  await expect(card).toContainText(/Logistik: .*4 von 11 können das fliegen/, { timeout: 60_000 });
  await expect(card).toContainText('8 haben nichts freigegeben');
  await expect(card).not.toContainText('Wird berechnet');
  expect(refused).toBeGreaterThan(1);
  await expect(card.getByText('Alle Daten sind aus der Woche ab Montag')).toBeVisible();
  await expect(card.getByText(/^Pilot 01/)).toHaveCount(0);
  await card.locator('li summary').first().focus();
  await page.keyboard.press('Enter');
  // Who can fly it comes first, and the week is not said again.
  const table = card.locator('li details').first().getByRole('table').first();
  const rows = table.locator('tbody tr');
  await expect(rows).toHaveCount(11);
  const cells = (row: number) => rows.nth(row).locator('th, td');
  await expect(cells(0)).toHaveText(['Pilot 08', 'ja', '–nicht freigegeben']);
  await expect(cells(1)).toHaveText(['Pilot 09', 'ja', 'nein']);
  await expect(cells(4)).toHaveText(['Pilot 01', 'nein', 'nein']);
  await expect(card).not.toContainText('Pilot 12');
  // Each column sorts.
  await table.getByRole('button', { name: 'Charakter', exact: true }).click();
  await expect(cells(0)).toHaveText(['Pilot 01', 'nein', 'nein']);
  // A long name is cut, and whole when one points at it.
  const long = rows.first().getByRole('rowheader');
  await expect(long).toHaveAttribute('title', 'Pilot 01');
  expect(await long.evaluate((one) => getComputedStyle(one).textOverflow)).toBe('ellipsis');
  await sound(page, 'wer-kann-fliegen');
  await table.getByRole('button', { name: 'Fliegen filtern' }).click();
  await page.getByLabel('enthält').filter({ visible: true }).fill('nein');
  await sound(page, 'wer-kann-fliegen-filter');
  await expect(rows).toHaveCount(7);

  // Everything but the fits folds, and stays folded.
  const cards = ['Wer kann das fliegen', 'Mitnehmen', /^Neu in Version/, 'Verwalten'];
  for (const name of cards) await region(page, name).locator('summary').first().click();
  await page.reload();
  for (const name of cards) await expect(region(page, name).locator('.in')).toBeHidden();
  await expect(page.getByRole('region', { name: /^Fits/ }).locator('.fit').first()).toBeVisible();
  await sound(page, 'doktrin-zugeklappt');
  await region(page, 'Mitnehmen').locator('summary').first().click();
  await page.reload();
  await expect(region(page, 'Mitnehmen').locator('.in')).toBeVisible();
  await expect(region(page, 'Verwalten').locator('.in')).toBeHidden();
});

test('a member switches with the keyboard, sees what FCs see, and switches it off again', async ({ page, app, login, browser }) => {
  test.setTimeout(120_000);
  await login(page, MEMBER);
  await page.goto(`${app.url}/gruppen/${room}`);
  await page.getByRole('link', { name: 'Meine Freigaben (aus)' }).click();
  const fly = page.getByRole('switch', { name: '„Kann ich fliegen“ zeigen: Milan Testpilot' });
  const ready = page.getByRole('switch', { name: '„Habe ich bereit“ zeigen: Milan Testpilot' });
  await expect(fly).toHaveAttribute('aria-checked', 'false');
  await expect(ready).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText('Viele Antworten zusammen verraten mehr')).toBeVisible();
  await fly.focus();
  await page.keyboard.press('Enter');
  await expect(fly).toHaveAttribute('aria-checked', 'true');
  await expect(fly).toBeFocused();
  await expect(ready).toHaveAttribute('aria-checked', 'false');
  const lines = region(page, 'Milan Testpilot').getByRole('listitem');
  await expect(lines).toHaveCount(3);
  await expect(lines.first()).toContainText('fliegen: unbekannt, bereit: nicht freigegeben');

  // The FC opens it, and then there are answers.
  const other = await browser.newContext();
  const fc = await other.newPage();
  await login(fc, LEADER);
  await fc.goto(`${app.url}/doktrin/${doctrine}`);
  await expect(region(fc, 'Wer kann das fliegen')).toContainText('1 hat nichts freigegeben', { timeout: 30_000 });
  await expect(region(fc, 'Wer kann das fliegen')).not.toContainText('Wird berechnet', { timeout: 30_000 });
  await other.close();
  await page.reload();
  await expect(lines.first()).toContainText(/fliegen: (ja|nein), bereit: nicht freigegeben/);
  await expect(lines.first()).toContainText('Rifter, Example');
  await page.getByText('In den letzten 30 Tagen gefragt (1)').click();
  await expect(page.getByText(/^Nachtflotte, \d\d\.\d\d\., 3 Fits$/)).toBeVisible();
  await sound(page, 'meine-freigaben');
  await fly.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').first()).toContainText('Die Antworten dazu sind gelöscht.');
  expect(await sql`select from readiness`).toHaveLength(0);

  // Beside leaving there is a way to end it all at once.
  await fly.click();
  await expect(fly).toHaveAttribute('aria-checked', 'true');
  await page.goto(`${app.url}/gruppen`);
  await expect(page.getByRole('button', { name: /^Verlassen\b.* mit Milan Testpilot$/ })).toBeVisible();
  await sound(page, 'nichts-mehr-zeigen');
  await page.getByRole('button', { name: /^Nichts mehr zeigen\b.*, Milan Testpilot$/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').first()).toContainText('FCs sehen von diesem Charakter nichts mehr.');
  await expect(page.getByRole('button', { name: /^Nichts mehr zeigen/ })).toHaveCount(0);
  expect(await sql`select from membership where share_fly or share_ready`).toHaveLength(0);
});

test('the own state: what is missing, the best choice, the rest on a list, and nothing of it goes to the server', async ({ page, app, login }) => {
  test.setTimeout(120_000);
  await login(page, MEMBER);
  // The skills of the fake EVE are few. They come first, or they would replace these.
  await expect.poll(async () => (await sql`select from character_data where character_id = ${MEMBER} and kind = 'skills'`).length, { timeout: 20_000 }).toBe(1);
  await sql`insert into character_data (character_id, kind, data, expires_at) values (${MEMBER}, 'skills', ${sql.json({ ...all5, [id('Heavy Missiles')]: 3, [id('Caldari Cruiser')]: 0 })}, now() + interval '1 hour')
    on conflict (character_id, kind) do update set data = excluded.data, expires_at = excluded.expires_at`;
  const sent: string[] = [];
  page.on('request', (request) => {
    const { pathname, search } = new URL(request.url());
    sent.push(`${request.method()} ${pathname}${search} ${request.postData() ?? ''}`);
  });
  await page.goto(`${app.url}/doktrin/${doctrine}`);
  // Damage comes first, whatever the order of the positions.
  const fits = page.locator('details.fit');
  await expect(fits.nth(2)).toContainText('kannst du fliegen', { timeout: 60_000 });
  await expect(fits.nth(0)).toContainText('2 Skills fehlen');
  await expect(fits.nth(1)).toContainText('kannst du fliegen, beste Wahl');
  await expect(page.getByText('Implantate aus dem Fit')).toBeVisible();
  await expect(region(page, 'Wer kann das fliegen')).toHaveCount(0);
  await fits.nth(0).locator('summary').first().focus();
  await page.keyboard.press('Enter');
  await expect(fits.nth(0).getByText('Dir fehlt zum Fliegen:')).toBeVisible();
  await expect(fits.nth(0).getByText('Heavy Missiles V (du hast III)')).toBeVisible();
  await expect(fits.nth(0).getByRole('heading', { name: /^Kosten in/ })).toBeVisible();
  await sound(page, 'eigener-stand');
  // Asked for by address alone, but for the prices of the parts.
  for (const line of sent) expect(line).toMatch(/^(GET [^? ]+(\?[a-z0-9=&,-]+)? $|POST \/(preise|sync) )/);
  for (const line of sent) expect(line).not.toMatch(/Heavy Missiles|canFly|missing/i);

  await fits.nth(2).locator('summary').first().click();
  await expect(fits.nth(0)).not.toHaveAttribute('open');
  await fits.nth(2).getByRole('button', { name: /Teile auf die Einkaufsliste/ }).click();
  await page.waitForURL(/\/einkauf\?liste=/);
  await expect(page.getByText('200mm AutoCannon I').first()).toBeVisible();
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('the switches work', async ({ page, app, login }) => {
    await login(page, MEMBER);
    await page.goto(`${app.url}/gruppen/${room}?freigaben`);
    const ready = page.getByRole('switch', { name: /^„Habe ich bereit“/ });
    await ready.click();
    await expect(ready).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('heading', { name: 'Meine Freigaben' })).toBeVisible();
    expect(await sql`select share_fly, share_ready from membership where character_id = ${MEMBER}`).toEqual([{ share_fly: false, share_ready: true }]);
    await ready.click();
    await expect(ready).toHaveAttribute('aria-checked', 'false');
  });
});
