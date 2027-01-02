import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import postgres from 'postgres';
import { RIFTER } from '../helpers.ts';
import { place, placeGroups, placeRoom } from '../server/room-cast.ts';
import { changeFit, expect, slowScripts, test, tool } from './server.ts';

const [LEADER, MEMBER, NIGHT] = [90000074, 90000075, 98000001];
const SHOTS = process.env.SHOTS_DIR;
const SECOND = '[Punisher, Zweite Wahl]\nDamage Control I';
const ROLLED = '[Rifter, Gewürfelt]\nGyrostabilizer II [1]\n\n[1] Gyrostabilizer II\n  Unstable Gyrostabilizer Mutaplasmid\n  cpu 27, damageMultiplier 1.12, speedMultiplier 0.88';
const HOSTILE = '<b>x</b> [Drake, y] https://example.org';

let sql: postgres.Sql;
let room = '';
test.beforeEach(async ({ eve, databaseUrl }) => {
  sql = postgres(databaseUrl, { max: 2, types: { bigint: { to: 20, from: [20], serialize: String, parse: Number } }, onnotice: () => {} }) as unknown as postgres.Sql;
  for (const [id, name] of [[LEADER, 'Leni Testpilot'], [MEMBER, 'Mirko Testpilot']] as const) {
    if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, corporation: NIGHT, fittings: [] });
  }
  eve.corporations.find(({ id }) => id === NIGHT)!.ceo = LEADER;
  await sql`delete from room`;
  await sql`delete from account where id in (select account_id from character where id between 90000074 and 90000075)`;
  await sql`delete from eve_group`;
  await placeGroups(sql as never);
  await sql`update eve_group set ceo_id = ${LEADER} where eve_id = ${NIGHT}`;
  await place(sql as never, LEADER, { name: 'Leni Testpilot' });
  await place(sql as never, MEMBER, { name: 'Mirko Testpilot' });
  await sql`update character set login_allowed = true where id in (${LEADER}, ${MEMBER})`;
  room = await placeRoom(sql as never, 'corporation', [LEADER, MEMBER]);
  await sql`update room set name = 'Nachtschicht'`;
});
test.afterEach(async ({ eve }) => {
  eve.corporations.find(({ id }) => id === NIGHT)!.ceo = 90000001;
  await sql.end();
});

const status = (page: Page) => page.getByRole('status').first();
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
async function sound(page: Page, name: string) {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
  for (const target of await page.locator('main button:visible, main summary:visible, main a.button:visible, main .links a:visible').all()) {
    expect.soft((await target.boundingBox())!.height, `${name}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
  }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${page.viewportSize()!.width}.png`, fullPage: true });
}
const press = async (page: Page, name: string | RegExp) => {
  await page.getByRole('button', { name }).focus();
  await page.keyboard.press('Enter');
};
/** A doctrine with these fits, open in the editor. */
async function begun(page: Page, url: string, name: string, text: string) {
  await page.goto(`${url}/gruppen/${room}`);
  await page.getByRole('textbox', { name: 'Neue Doktrin' }).fill(name);
  await press(page, 'Anlegen');
  await page.waitForURL(/\/doktrin\/[0-9a-f-]{36}\/bearbeiten$/);
  await expect(page.getByText('Das gehört danach der Gruppe und bleibt, auch wenn du gehst.')).toBeVisible();
  await page.getByRole('textbox', { name: /^Als Text/ }).fill(text);
  await press(page, 'Dazunehmen');
  await expect(status(page)).toContainText('dazugekommen');
}

test('what is typed and chosen before the scripts are there stays', async ({ page, app, login }) => {
  await login(page, LEADER);
  await begun(page, app.url, 'Langsame Leitung', RIFTER);
  const editor = page.url().replace(/\?.*/, '');
  await slowScripts(page);
  await page.goto(editor, { waitUntil: 'commit' });
  const [count, role, required, note, text] = [page.getByRole('textbox', { name: 'Anzahl in Position 1, höchstens 256' }), page.getByRole('combobox', { name: 'Rolle von Position 1' }), page.getByRole('checkbox', { name: /^Pflicht/ }), page.getByRole('textbox', { name: 'Notiz', exact: true }), page.getByRole('textbox', { name: /^Als Text/ })];
  const was = await required.isChecked();
  await count.fill('5');
  await role.selectOption('Tackle');
  await required.setChecked(!was);
  await note.fill('Schon getippt');
  await text.fill(SECOND);
  // Svelte takes it away when the page comes to life.
  await expect(count).toHaveAttribute('value', '1');
  await expect(count).not.toHaveAttribute('value');
  await expect(count).toHaveValue('5');
  await expect(role.locator('option:checked')).toHaveText('Tackle');
  await expect(required).toBeChecked({ checked: !was });
  await expect(note).toHaveValue('Schon getippt');
  await expect(text).toHaveValue(SECOND);

  await page.goto(`${app.url}/fits`, { waitUntil: 'commit' });
  // The fits from the game have one, too, when they are there.
  const search = page.getByRole('searchbox').first();
  await search.fill('Rifter');
  await page.getByLabel(/^Fit als Text/).fill(SECOND);
  await expect(search).toHaveAttribute('value', '');
  await expect(search).not.toHaveAttribute('value');
  await expect(search).toHaveValue('Rifter');
  await expect(page.getByLabel(/^Fit als Text/)).toHaveValue(SECOND);
});

test('from the empty room to a doctrine that is copied, bought, flown and opened', async ({ page, app, login, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.url });
  const clipboard = () => page.evaluate(async () => (await navigator.clipboard.readText()).replaceAll('\r\n', '\n'));
  await login(page, LEADER);
  await begun(page, app.url, 'Nachtflotte', `${RIFTER}\n\n${SECOND}\n\n[Nichtsschiff, kaputt]`);
  await expect(status(page)).toContainText('2 Fits sind dazugekommen.');
  await expect(status(page)).toContainText('[Nichtsschiff, kaputt]');
  await page.getByRole('textbox', { name: 'Anzahl in Position 1, höchstens 256' }).fill('10');
  await page.getByRole('combobox', { name: 'Rolle von Position 1' }).selectOption('Schaden');
  await page.getByText('Notiz zu Example').click();
  await page.getByRole('textbox', { name: 'Notiz zu Example' }).fill('Bleib nah dran.');
  await page.getByRole('textbox', { name: 'Notiz', exact: true }).fill('Erste Zeile\nZweite Zeile');
  await press(page, 'Entwurf speichern');
  await expect(status(page)).toContainText('Der Entwurf ist gespeichert.');
  await expect(page.getByRole('textbox', { name: 'Anzahl in Position 1, höchstens 256' })).toHaveValue('10');
  await expect(page.getByRole('combobox', { name: 'Rolle von Position 1' })).toHaveValue('damage');
  await sound(page, 'doktrin-bearbeiten');
  // As an alternative of the first one.
  await page.getByRole('combobox', { name: 'Zweite Wahl gehört zu' }).selectOption('Position 1');
  await page.getByRole('textbox', { name: 'Was ist anders?' }).fill('Los geht es.');
  await press(page, 'Speichern und veröffentlichen');
  await expect(status(page)).toContainText('Version 1 ist veröffentlicht.');

  await page.getByRole('link', { name: 'Ansehen' }).click();
  await expect(page.getByRole('heading', { name: 'Fits für 10 Schiffe' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Schaden · 10 Schiffe']);
  const fit = page.locator('details.fit').first();
  await expect(fit.getByText('Bleib nah dran.')).toBeHidden();
  await fit.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(fit.getByText('Bleib nah dran.')).toBeVisible();
  await sound(page, 'doktrin');
  await press(page, /^EFT kopieren ?: Rifter, Example/);
  await expect.poll(clipboard).toMatch(/^\[Rifter, Example\]\nDamage Control I/);
  await press(page, 'Alle Fits kopieren (EFT)');
  await expect.poll(clipboard).toMatch(/^\[Rifter, Example\][^]*\[Punisher, Zweite Wahl\]/);
  await press(page, 'Einkaufsliste kopieren (Multibuy)');
  await expect.poll(clipboard).toMatch(/^Rifter 10\n[^]*200mm AutoCannon I 20/);
  await press(page, 'Auf die Liste setzen');
  await page.waitForURL(/\/einkauf\?liste=/);
  await expect(page.getByText('200mm AutoCannon I').first()).toBeVisible();

  await page.goto(`${app.url}/gruppen/${room}`);
  await expect(card(page, 'Doktrinen')).toContainText('10×');
  await expect(card(page, 'Doktrinen').getByRole('img', { name: 'Rifter' })).toBeVisible();
  await sound(page, 'gruppe-doktrinen');
  await page.getByRole('link', { name: 'Nachtflotte' }).click();
  await page.waitForURL(/\/doktrin\/[0-9a-f-]{36}$/);
  const address = page.url();
  await page.getByRole('link', { name: 'Flotte ansehen' }).click();
  await expect(page.getByText('10 Schiffe, 1 Fit')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('combobox', { name: 'Rolle von Example' })).toHaveValue('damage');
  await expect(page).toHaveURL(`${app.url}/flotte`);

  // Nothing waits on the workbench, then something does.
  await page.goto(address);
  await page.locator('details.fit summary').first().click();
  await page.getByRole('link', { name: /^In der Werkbank öffnen ?: Rifter/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Example' })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/werkbank\?doktrin=/);
  await changeFit(page);
  await expect(page).toHaveURL(`${app.url}/werkbank`);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('fitsune.draft.neu'))).toContain('Example');
  // Loaded again it still knows, and so do the fittings when it is saved.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Example' })).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => localStorage.getItem('fitsune.draft.neu'))).toContain('"origin":"doctrine"');
  await page.goto(address);
  await page.locator('details.fit summary').nth(1).click();
  await page.getByRole('link', { name: /^In der Werkbank öffnen ?: Punisher/ }).click();
  await expect(page.getByRole('region', { name: 'Dein Entwurf' })).toContainText('Example', { timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'Zweite Wahl' })).toBeVisible();
  // Still the one from before.
  expect(await page.evaluate(() => localStorage.getItem('fitsune.draft.neu'))).toContain('Example');
  await page.getByRole('button', { name: 'Werkbank schließen' }).click();
  await expect(page).toHaveURL(address);
});

test('a fit with mutated modules is copied for the game without their values, and with them beside it', async ({ page, app, login, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.url });
  const clipboard = () => page.evaluate(async () => (await navigator.clipboard.readText()).replaceAll('\r\n', '\n'));
  await login(page, LEADER);
  await begun(page, app.url, 'Abyss', `${ROLLED}\n\n${SECOND}`);
  await press(page, 'Speichern und veröffentlichen');
  await expect(status(page)).toContainText('Version 1 ist veröffentlicht.');
  await page.getByRole('link', { name: 'Ansehen' }).click();
  await expect(page.getByText('Der EFT fürs Spiel kennt keine Abyss-Werte').last()).toBeVisible();
  await press(page, 'Alle Fits kopieren (EFT fürs Spiel)');
  await expect.poll(clipboard).toMatch(/^\[Rifter, Gewürfelt\]\nGyrostabilizer II\n[^[]*(\[Empty[^[]*)*\[Punisher, Zweite Wahl\]/);
  await press(page, 'Alle Fits kopieren (EFT mit Abyss-Werten)');
  await expect.poll(clipboard).toMatch(/\n\[1\] Gyrostabilizer II\n[^]*\[Punisher, Zweite Wahl\]/);
  await page.locator('details.fit').first().locator('summary').click();
  await sound(page, 'doktrin-abyss');
  await press(page, /^EFT fürs Spiel kopieren ?: Rifter, Gewürfelt/);
  await expect.poll(clipboard).not.toMatch(/\[1\]/);
  await press(page, /^EFT mit Abyss-Werten kopieren ?: Rifter, Gewürfelt/);
  await expect.poll(clipboard).toMatch(/\n\[1\] Gyrostabilizer II\n/);
  // The other fit has none, and its button is the one there always was.
  await expect(page.getByRole('button', { name: /^EFT kopieren ?: Punisher, Zweite Wahl/, includeHidden: true })).toBeAttached();
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('writing, publishing, reading and deleting work, two editors do not write over each other, and hostile text is text', async ({ page, app, login, browser }) => {
    test.setTimeout(120_000);
    await login(page, LEADER);
    await begun(page, app.url, HOSTILE, RIFTER);
    const editor = page.url();
    const second = await page.context().newPage();
    await second.goto(editor);
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill(HOSTILE);
    await page.getByRole('textbox', { name: 'Name von Example' }).fill(HOSTILE);
    await page.getByRole('textbox', { name: 'Notiz', exact: true }).fill(HOSTILE);
    await page.getByRole('textbox', { name: 'Was ist anders?' }).fill(HOSTILE);
    await page.getByRole('button', { name: 'Speichern und veröffentlichen' }).click();
    await expect(status(page)).toContainText('Version 1 ist veröffentlicht.');

    await second.getByRole('textbox', { name: 'Notiz', exact: true }).fill('meine Eingabe');
    await second.getByRole('button', { name: 'Entwurf speichern' }).click();
    await expect(status(second)).toContainText('wurde inzwischen geändert');
    await expect(second.getByRole('textbox', { name: 'Notiz', exact: true })).toHaveValue('meine Eingabe');
    await second.getByRole('button', { name: 'Entwurf speichern' }).click();
    await expect(status(second)).toContainText('Der Entwurf ist gespeichert.');

    const context = await browser.newContext({ javaScriptEnabled: false, viewport: page.viewportSize() });
    const member = await context.newPage();
    await login(member, MEMBER);
    await member.goto(`${app.url}/gruppen/${room}`);
    await expect(member.getByRole('button', { name: 'Anlegen' })).toHaveCount(0);
    await member.getByRole('link', { name: HOSTILE }).click();
    await expect(member.getByRole('heading', { level: 1 })).toHaveText(HOSTILE);
    await expect(member.getByText('meine Eingabe')).toHaveCount(0);
    await expect(member.getByRole('link', { name: 'Bearbeiten' })).toHaveCount(0);
    await expect(member.locator('main b, main a[href*="example.org"]')).toHaveCount(0);
    await member.getByRole('link', { name: 'Alle Fits kopieren (EFT)' }).click();
    const eft = (await member.locator('body').innerText()).trim();
    expect(eft.split('\n')[0]).toBe('[Rifter, <b>x</b> (Drake, y) https://example.org]');
    expect(eft.match(/^\[/gm)).toHaveLength(1);
    const address = editor.replace('/bearbeiten', '');
    expect((await member.goto(editor))!.status()).toBe(404);
    await member.goto(address);
    await member.getByRole('button', { name: 'Auf die Liste setzen' }).click();
    await member.waitForURL(/\/einkauf\?liste=/);

    await page.goto(address);
    await expect(page.getByText('Es gibt einen Entwurf, der noch nicht veröffentlicht ist.')).toBeVisible();
    await page.getByRole('button', { name: 'Nur noch FCs zeigen' }).click();
    await expect(status(page)).toContainText('Das gilt ab sofort.');
    expect((await member.goto(address))!.status()).toBe(404);
    await page.getByText('Löschen', { exact: true }).click();
    await page.getByRole('button', { name: 'Doktrin löschen' }).click();
    await page.waitForURL(`${app.url}/gruppen/${room}`);
    await page.getByText('Gelöscht (1)').click();
    await page.getByRole('button', { name: /^Zurückholen/ }).click();
    await expect(status(page)).toContainText('Die Doktrin ist wieder da.');
    await expect(card(page, 'Protokoll')).toContainText('Leni Testpilot hat eine Doktrin wiederhergestellt.');

    // One that nobody else has ever seen is gone for good, and the page says so before.
    await begun(page, app.url, 'Nur ein Entwurf', RIFTER);
    await page.goto(page.url().replace('/bearbeiten', ''));
    await page.getByText('Löschen', { exact: true }).click();
    await expect(page.getByText('Das löscht den Entwurf endgültig.')).toBeVisible();
    await page.getByRole('button', { name: 'Entwurf endgültig löschen' }).click();
    await page.waitForURL(`${app.url}/gruppen/${room}`);
    await expect(page.getByText(/^Gelöscht/)).toHaveCount(0);
    await expect(page.getByText('Nur ein Entwurf')).toHaveCount(0);
    await context.close();
  });
});

test('a big doctrine at every width', async ({ page, app, login }) => {
  test.setTimeout(120_000);
  await login(page, LEADER);
  await begun(page, app.url, 'Große Flotte mit einem Namen, der länger ist als die meisten', Array.from({ length: 12 }, (_, i) => RIFTER.replace('Example', `Rifter Nummer ${i + 1}`)).join('\n\n'));
  const editor = page.url();
  await page.getByRole('button', { name: 'Speichern und veröffentlichen' }).click();
  await expect(status(page)).toContainText('Version 1 ist veröffentlicht.');
  for (const size of page.viewportSize()!.width === 360 ? [{ width: 360, height: 800 }] : [{ width: 1920, height: 950 }, { width: 1366, height: 650 }]) {
    await page.setViewportSize(size);
    if (size.width === 1920) {
      await page.goto(editor);
      expect((await page.getByRole('textbox', { name: 'Name von Rifter Nummer 12' }).boundingBox())!.y).toBeLessThan(900);
      await page.goto(editor.replace('/bearbeiten', ''));
      expect((await page.locator('details.fit').last().boundingBox())!.y).toBeLessThan(850);
    }
    await page.goto(editor);
    // With the names of the longest number, none is cut.
    const cut = await page.getByRole('textbox', { name: /^Name von Rifter/ }).evaluateAll((all) => (all as HTMLInputElement[]).filter((input) => input.scrollWidth > input.clientWidth).map(({ value }) => value));
    expect(cut, String(size.width)).toEqual([]);
    await page.mouse.wheel(0, 5000);
    await expect(page.getByRole('button', { name: 'Entwurf speichern' })).toBeInViewport({ ratio: 1 });
    for (const [name, path] of [['gross-bearbeiten', editor], ['gross', editor.replace('/bearbeiten', '')], ['gross-gruppe', `${app.url}/gruppen/${room}`]] as const) {
      await page.goto(path);
      await sound(page, name);
    }
  }
});

test('the page with the fittings has those of the group, filtered by where they come from', async ({ page, app, login }) => {
  await login(page, LEADER);
  await begun(page, app.url, 'Abendflotte', `${RIFTER}\n\n${SECOND}`);
  await press(page, 'Speichern und veröffentlichen');
  await expect(status(page)).toContainText('Version 1 ist veröffentlicht.');
  await page.context().clearCookies();
  await login(page, MEMBER);
  await page.goto(`${app.url}/fits`);
  const cards = page.locator('#deine-fits .card');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('Doktrin Abendflotte, Nachtschicht');
  await page.locator('#neu textarea').fill('[Vexor, Eigener]');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await page.goto(`${app.url}/fits`);
  await expect(cards).toHaveCount(3);
  const source = page.getByRole('combobox', { name: 'Herkunft', exact: true });
  await expect(source.locator('option')).toHaveText(['Alle', 'Eigene (1)', 'Corporation (2)']);
  await source.selectOption('corp');
  await expect(page).toHaveURL(/herkunft=corp/);
  await expect(cards).toHaveCount(2);
  await sound(page, 'fittings-corp');
  await page.getByRole('combobox', { name: 'Gruppieren', exact: true }).first().selectOption('herkunft');
  await expect(page.locator('#deine-fits .title')).toHaveText(/Nachtschicht/);
  await page.goto(`${app.url}/fits?gruppe=herkunft`);
  await expect(page.locator('#deine-fits .title')).toHaveCount(2);
  await sound(page, 'fittings-herkunft');
  const shared = cards.filter({ hasText: 'Zweite Wahl' });
  const values = page.waitForResponse(/\/fits\/[0-9a-f-]{36}\/werte$/);
  await shared.locator('.open').focus();
  expect((await values).status()).toBe(200);
  await shared.locator('.open').click();
  await expect(page).toHaveURL(/\/werkbank\?doktrin=/);
  await expect(page.getByText('Zweite Wahl').first()).toBeVisible();
});

test('own fits are found by typing, and a file of the game adds its fits', async ({ page, app, login }) => {
  await login(page, LEADER);
  for (const fit of ['[Vexor, Ratte]', '[Rifter, Jäger]', '[Punisher, Panzer]']) {
    await page.goto(`${app.url}/fits`);
    await page.locator('#neu textarea').fill(fit);
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  }
  await begun(page, app.url, 'Gefiltert', RIFTER);
  const own = page.getByRole('group', { name: 'Aus deinen Fittings' });
  const search = own.getByRole('searchbox', { name: 'Fittings filtern' });
  await expect(own.getByRole('checkbox')).toHaveCount(3);
  await own.getByRole('checkbox', { name: 'Ratte (Vexor)' }).check();
  await search.fill('rifter jäg');
  await expect(own.getByRole('status')).toHaveText('1 von 3 Fittings. Was angekreuzt ist, bleibt zu sehen.');
  await expect(own.getByRole('checkbox')).toHaveCount(2);
  await own.getByRole('checkbox', { name: 'Jäger (Rifter)' }).check();
  await sound(page, 'doktrin-filter');
  // Enter does not send the form.
  const editor = page.url();
  await search.press('Enter');
  await expect(search).toHaveValue('rifter jäg');
  expect(page.url()).toBe(editor);

  const file = page.getByLabel(/^Als Datei aus dem Spiel/);
  const xml = (text: string) => ({ name: 'fits.xml', mimeType: 'text/xml', buffer: Buffer.from(text) });
  await file.setInputFiles(xml(' '.repeat(500_001)));
  expect(await file.evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(false);
  await file.setInputFiles(xml('<fittings><fitting name="Aus der Datei"><description value=""/><shipType value="Punisher"/><hardware slot="low slot 0" type="Damage Control I"/></fitting></fittings>'));
  expect(await file.evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(true);
  await press(page, 'Dazunehmen');
  await expect(status(page)).toContainText('3 Fits sind dazugekommen.');
  for (const name of ['Ratte', 'Jäger', 'Aus der Datei']) await expect(page.getByRole('textbox', { name: `Name von ${name}`, exact: true })).toBeVisible();
});

test('a fit brings its refits into a doctrine, and its pilots see them and the way there and back', async ({ page, app, login, browser }) => {
  test.setTimeout(90_000);
  await login(page, LEADER);
  // Left over when this runs once more.
  await sql`delete from fit where account_id = (select account_id from character where id = ${LEADER})`;
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Beamer]\n125mm Gatling AutoCannon I\n125mm Gatling AutoCannon I');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await page.goto(`${page.url()}/refits`);
  await page.getByLabel(/^Name, zum Beispiel/).fill('Long Range');
  await page.getByRole('button', { name: 'Refit anlegen' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await tool(page, 'Fit als Text ändern');
  await page.getByRole('textbox', { name: /^Fit als Text/ }).fill('[Rifter, Long Range]\n280mm Howitzer Artillery I\n280mm Howitzer Artillery I');
  await page.getByRole('button', { name: 'Als neue Version speichern' }).click();
  await expect(page.getByText('Gespeichert als Version 2.').first()).toBeVisible();

  await begun(page, app.url, 'Mit Umbau', SECOND);
  const editor = page.url().replace(/\?.*/, '');
  await page.getByRole('checkbox', { name: 'Beamer (Rifter)', exact: true }).check();
  await press(page, 'Dazunehmen');
  await expect(status(page)).toContainText('1 Fit ist dazugekommen.');
  await expect(page.getByText('Refit: Long Range')).toBeVisible();
  await sound(page, 'refits-editor');
  await press(page, 'Speichern und veröffentlichen');
  await expect(status(page)).toContainText('Version 1 ist veröffentlicht.');

  // A member, who has none of these fits.
  const other = await (await browser.newContext({ viewport: page.viewportSize() })).newPage();
  await login(other, MEMBER);
  await other.goto(editor.replace('/bearbeiten', ''));
  const row = other.locator('summary').filter({ hasText: 'Beamer' });
  await expect(row).toContainText('+ 1 Refit');
  await row.click();
  await expect(other.getByRole('heading', { name: '1 Refit' })).toBeVisible();
  await expect(other.getByRole('button', { name: /^EFT kopieren.*Long Range/ })).toBeVisible();
  await sound(other, 'refits-doktrin');
  await other.getByRole('link', { name: /^Umbau dorthin ?: Rifter, Long Range$/ }).click();
  await expect(other.getByRole('region', { name: 'Einbauen' })).toContainText('2 × 280mm Howitzer Artillery I');
  await expect(other.getByLabel('Umbauen auf')).toContainText('Long Range (Refit von „Beamer“) (Mit Umbau, Nachtschicht)');
  await other.getByRole('link', { name: 'Rückweg zeigen' }).click();
  await expect(other.getByRole('region', { name: 'Ausbauen' })).toContainText('2 × 280mm Howitzer Artillery I');
  await other.getByRole('link', { name: 'Jetzigen Stand öffnen' }).click();
  await expect(other).toHaveURL(/\/werkbank\?doktrin=/);
  await other.context().close();

  await page.goto(editor);
  await page.getByRole('checkbox', { name: 'Beamer ohne Refits' }).check();
  await press(page, 'Entwurf speichern');
  await expect(status(page)).toContainText('Der Entwurf ist gespeichert.');
  await expect(page.getByText('Refit: Long Range')).toHaveCount(0);
});
