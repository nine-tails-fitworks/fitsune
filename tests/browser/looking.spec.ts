import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import type { FakeAsset, FakeEve } from '../../tools/fake-eve/server.ts';
import { expect, test, tool, withLibrary } from './server.ts';

/** Looking at one fit after the other: nothing stays open that nobody has changed. */
const SHOTS = process.env.SHOTS;
const NEW = 'fitsune.draft.neu';
const HOME = 1_048_000_000_001;
const [RIFTER, VEXOR, BADGER, MERLIN, IBIS] = [1, 2, 3, 4, 5].map((i) => 1_048_100_000_000 + i) as [number, number, number, number, number];
let next = 0;
/** Five ships at one place, and one at another. */
function pilot(eve: FakeEve, name: string): number {
  const id = (test.info().project.name === 'phone' ? 90_310_000 : 90_410_000) + test.info().retry * 1000 + ++next;
  const ship = (item_id: number, type_id: number, location_id = HOME): FakeAsset => ({ item_id, type_id, is_singleton: true, quantity: 1, location_id, location_type: location_id === HOME ? 'item' : 'station' });
  const inside = (location_id: number, location_flag: string, type_id: number): FakeAsset => ({ type_id, quantity: 1, location_id, location_type: 'item', location_flag, is_singleton: true });
  const assets = [
    ship(RIFTER, 587), inside(RIFTER, 'HiSlot0', 484), ship(VEXOR, 626), inside(VEXOR, 'LoSlot0', 2046), ship(BADGER, 648), ship(MERLIN, 603), ship(IBIS, 601, 60003760),
  ];
  eve.structures.set(HOME, { name: 'J1 - Schauhof', orders: [] });
  eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, assets });
  return id;
}
const card = (page: Page, name: string) => page.locator('.card').filter({ has: page.locator('.name', { hasText: name }) });
async function hangar(page: Page, app: { url: string }, query = '') {
  await page.goto(`${app.url}/hangar${query}`);
  await expect(card(page, 'Rifter').locator('.open')).toBeVisible();
  await page.waitForLoadState('networkidle');
}
const core = (page: Page) => page.getByRole('region', { name: 'Kernwerte' });
async function shows(page: Page, ship: string) {
  await expect(core(page)).toContainText(ship, { timeout: 30_000 });
  await expect(core(page).getByRole('button', { name: /^DPS/ })).toBeVisible();
}
async function open(page: Page, ship: string) {
  await card(page, ship).locator('.open').click();
  await shows(page, ship);
}
const drafts = (page: Page) => page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith('fitsune.draft.'))) as Record<string, string>);

test('ship after ship from the hangar is only looked at: no draft, no line, no question', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Schaula Schau'));
  await hangar(page, app);
  for (const ship of ['Rifter', 'Vexor', 'Badger', 'Merlin', 'Ibis']) {
    await open(page, ship);
    await page.waitForTimeout(600);
    expect(await drafts(page), ship).toEqual({});
    await expect(page.getByText(/Dein Entwurf/)).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.goBack();
    await expect(card(page, 'Rifter')).toBeVisible();
  }
});

const low = (page: Page, number = 1) => page.getByRole('region', { name: 'Low-Slots', exact: true }).getByRole('button', { name: new RegExp(`^Platz ${number} `) });
const tools = (page: Page) => page.locator('.tools');
const message = (page: Page) => tools(page).locator('[aria-live=polite] > p').first();
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const KEPT = /^Nicht gespeichert\. Entwurf von heute, \d\d:\d\d\.$/;
const note = (page: Page) => tools(page).locator('.note');
const line = (page: Page) => page.getByRole('region', { name: 'Dein Entwurf' });
const question = (page: Page) => page.getByRole('dialog', { name: 'Diesen Fit ändern?' });
const closing = (page: Page) => page.getByRole('dialog', { name: 'Werkbank schließen' });
const close = (page: Page) => press(button(page, 'Werkbank schließen'));
async function press(target: Locator) {
  await target.focus();
  await target.page().keyboard.press('Enter');
}
async function insert(page: Page, slot: Locator, name: string) {
  await press(slot);
  await expect(page.getByRole('combobox', { name: 'Suchen' })).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
}
async function check(page: Page, name: string) {
  await expect(page.locator('[aria-busy=true]')).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
  for (const target of await page.locator('.line button, dialog button, .tools button').all()) {
    const box = await target.boundingBox();
    if (box) expect(Math.min(box.width, box.height), `${name}: ${await target.innerText()}`).toBeGreaterThanOrEqual(43.99);
  }
}
/** In every width the owner and the players have. */
async function shoot(page: Page, name: string) {
  if (!SHOTS || test.info().project.name === 'phone') return;
  const before = page.viewportSize()!;
  for (const [width, height] of [[360, 800], [1024, 768], [1280, 800], [1920, 950]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
  }
  await page.setViewportSize(before);
}
/** A changed Rifter is the draft, and the hangar is open again. */
async function withDraft(page: Page, app: { url: string }) {
  await hangar(page, app);
  await open(page, 'Rifter');
  await insert(page, low(page), 'damage control ii');
  await expect(note(page)).toHaveText(KEPT);
  await expect(page).toHaveURL(`${app.url}/werkbank`);
  await page.goBack();
  await expect(card(page, 'Vexor')).toBeVisible();
}

test('the address keeps a fit that is only looked at, and the first change makes it the draft', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Adele Adresse'));
  await hangar(page, app);
  await open(page, 'Rifter');
  await expect(page).toHaveURL(`${app.url}/werkbank?schiff=${RIFTER}`);
  await expect(note(page)).toHaveText('');
  await expect(button(page, 'Entwurf verwerfen')).toHaveCount(0);
  // Another pilot is no change of the fit.
  if (await page.getByRole('tab', { name: 'Pilot' }).isVisible()) await page.getByRole('tab', { name: 'Pilot' }).click();
  await page.locator('#panel-pilot').getByRole('combobox', { name: 'Skills' }).selectOption('none');
  await page.waitForTimeout(600);
  expect(await drafts(page)).toEqual({});
  await page.reload();
  await shows(page, 'Rifter');
  expect(await drafts(page)).toEqual({});

  await insert(page, low(page), 'damage control ii');
  await expect(note(page)).toHaveText(KEPT);
  await expect(page).toHaveURL(`${app.url}/werkbank`);
  // Undone it is as it was there, and no draft any more.
  await press(button(page, 'Rückgängig'));
  await expect(page).toHaveURL(`${app.url}/werkbank?schiff=${RIFTER}`);
  expect(await drafts(page)).toEqual({});
  await expect(note(page)).toHaveText('');
  await press(button(page, 'Wiederholen'));
  await expect(note(page)).toHaveText(KEPT);

  await press(button(page, 'Entwurf verwerfen'));
  await expect(message(page)).toHaveText('Wieder wie im Hangar.');
  await expect(low(page)).toContainText('leer');
  await expect.poll(() => drafts(page)).toEqual({});
  await press(button(page, 'Rückgängig'));
  await expect(low(page)).toContainText('Damage Control II');
  await expect(note(page)).toHaveText(KEPT);
  await page.reload();
  await expect(low(page)).toContainText('Damage Control II');

  // Loaded again nobody knows how it was: it closes, and can come back.
  await press(button(page, 'Entwurf verwerfen'));
  await expect(page).toHaveURL(`${app.url}/hangar`);
  await expect(page.getByText('Dein Entwurf „Rifter“ ist verworfen.')).toBeVisible();
  expect(await drafts(page)).toEqual({});
  await check(page, 'thrown away');
  await shoot(page, 'entwurf-zurueckholen');
  await press(button(page, 'Zurückholen'));
  await shows(page, 'Rifter');
  await expect(low(page)).toContainText('Damage Control II');
  await expect(page.getByText(/ist verworfen/)).toHaveCount(0);
});

test('a changed draft lies there as one line, and ship after ship opens at once', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Zeno Zeile'));
  await withDraft(page, app);
  const before = await drafts(page);
  for (const ship of ['Vexor', 'Badger']) {
    await open(page, ship);
    await expect(line(page)).toContainText(/Dein Entwurf „Rifter“ von heute, \d\d:\d\d liegt noch hier\./);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    if (ship === 'Vexor') {
      await check(page, 'line');
      await shoot(page, 'entwurf-zeile');
      await page.reload();
      await shows(page, ship);
      await expect(line(page)).toBeVisible();
    }
    await page.goBack();
    await expect(card(page, 'Rifter')).toBeVisible();
  }
  expect(await drafts(page)).toEqual(before);

  await open(page, 'Merlin');
  await press(line(page).getByRole('button', { name: 'Verwerfen' }));
  await expect(line(page)).toContainText('Dein Entwurf „Rifter“ ist verworfen.');
  await expect(line(page).getByRole('button', { name: 'Zurückholen' })).toBeFocused();
  expect(await drafts(page)).toEqual({});
  await shows(page, 'Merlin');
  await page.keyboard.press('Enter');
  await expect(line(page)).toContainText('liegt noch hier');
  expect(await drafts(page)).toEqual(before);
  await press(line(page).getByRole('button', { name: 'Weiterbauen' }));
  await shows(page, 'Rifter');
  await expect(low(page)).toContainText('Damage Control II');
  await expect(line(page)).toHaveCount(0);
  await expect(page).toHaveURL(`${app.url}/werkbank`);
});

test('only the first change beside a draft asks, and each answer does what it says', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Fritz Frage'));
  await withDraft(page, app);
  const before = await drafts(page);
  await open(page, 'Vexor');
  await insert(page, low(page, 2), 'nanofiber internal structure ii');
  await expect(question(page)).toContainText(/Dein Entwurf „Rifter“ von heute, \d\d:\d\d ist dann weg\./);
  await check(page, 'question');
  await shoot(page, 'entwurf-frage');
  for (const cancel of ['Escape', 'button']) {
    if (cancel === 'button') await insert(page, low(page, 2), 'nanofiber internal structure ii');
    await expect(question(page)).toBeVisible();
    if (cancel === 'Escape') await page.keyboard.press('Escape');
    else await press(question(page).getByRole('button', { name: 'Abbrechen' }));
    await expect(question(page)).toHaveCount(0);
    await expect(low(page, 2)).toContainText('leer');
    await expect(message(page)).toHaveText('Nichts geändert. Dein Entwurf „Rifter“ bleibt.');
    expect(await drafts(page)).toEqual(before);
    await expect(line(page)).toContainText('liegt noch hier');
  }

  // First saved: a refusal loses nothing.
  await insert(page, low(page, 2), 'nanofiber internal structure ii');
  await page.route('**/fits?/create', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ type: 'failure', status: 400, data: '[{"message":1},"Das geht nicht."]' }) }), { times: 1 });
  await press(question(page).getByRole('button', { name: 'Entwurf „Rifter“ zuerst speichern' }));
  await expect(question(page).getByRole('alert')).toHaveText('Das geht nicht.');
  expect(await drafts(page)).toEqual(before);
  await press(question(page).getByRole('button', { name: 'Entwurf „Rifter“ zuerst speichern' }));
  await expect(question(page)).toHaveCount(0);
  await expect(message(page)).toHaveText('„Rifter“ ist jetzt in deinen Fittings.');
  await expect(note(page)).toHaveText(KEPT);
  await expect(low(page, 2)).toContainText('Nanofiber');
  await expect(line(page)).toHaveCount(0);
  expect((await drafts(page))[NEW]).toContain('Vexor');
  await page.goto(`${app.url}/fits`);
  await card(page, 'Rifter').locator('.open').click();
  await expect(low(page)).toContainText('Damage Control II');

  await hangar(page, app);
  await open(page, 'Merlin');
  await insert(page, low(page), 'damage control ii');
  await press(question(page).getByRole('button', { name: 'Ändern' }));
  await expect(note(page)).toHaveText(KEPT);
  expect((await drafts(page))[NEW]).toContain('Merlin');
  await expect(line(page)).toHaveCount(0);
});

test('closing leads back to the hangar as it was left, and asks only when something is not saved', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Clara Close'));
  await hangar(page, app, '?gruppe=klasse&q=schauhof');
  const address = page.url();
  await open(page, 'Vexor');
  await shoot(page, 'entwurf-ansehen');
  await close(page);
  await expect(page).toHaveURL(address);
  await expect(page.getByRole('searchbox')).toHaveValue('schauhof');
  // It went back and is no new page.
  await page.goForward();
  await shows(page, 'Vexor');

  // Also after a reload, and loaded in a tab of its own.
  await page.reload();
  await shows(page, 'Vexor');
  await close(page);
  await expect(page).toHaveURL(address);
  const alone = await page.context().newPage();
  await alone.goto(`${app.url}/werkbank?schiff=${VEXOR}`);
  await shows(alone, 'Vexor');
  await close(alone);
  await expect(alone).toHaveURL(`${app.url}/hangar`);
  await alone.close();

  await open(page, 'Vexor');
  await insert(page, low(page, 2), 'nanofiber internal structure ii');
  await expect(note(page)).toHaveText(KEPT);
  await close(page);
  await expect(closing(page)).toContainText('„Vexor“ ist nicht gespeichert.');
  await check(page, 'closing');
  await shoot(page, 'entwurf-schliessen');
  await page.keyboard.press('Escape');
  await expect(closing(page)).toHaveCount(0);
  await expect(low(page, 2)).toContainText('Nanofiber');
  await expect(button(page, 'Werkbank schließen')).toBeFocused();
  await page.keyboard.press('Enter');
  await press(closing(page).getByRole('button', { name: 'Als Entwurf liegen lassen' }));
  await expect(page).toHaveURL(address);
  expect((await drafts(page))[NEW]).toContain('Nanofiber');
  await expect(page.getByText(/Entwurf/)).toHaveCount(0);

  // The draft still knows where its fit is from, wherever it is opened again.
  await page.getByRole('link', { name: 'Crew' }).click();
  await expect(page).toHaveURL(/\/crew$/);
  await page.getByRole('link', { name: 'Werkbank' }).click();
  await shows(page, 'Vexor');
  await close(page);
  await press(closing(page).getByRole('button', { name: 'Verwerfen' }));
  await expect(page).toHaveURL(address);
  await expect(page.getByText('Dein Entwurf „Vexor“ ist verworfen.')).toBeVisible();
  await expect(card(page, 'Vexor')).toBeVisible();
  expect(await drafts(page)).toEqual({});
  await press(button(page, 'Zurückholen'));
  await shows(page, 'Vexor');
  await expect(low(page, 2)).toContainText('Nanofiber');

  await close(page);
  await press(closing(page).getByRole('button', { name: 'Speichern' }));
  await page.getByRole('dialog', { name: 'Neuen Fit speichern' }).getByRole('textbox', { name: 'Name' }).fill('Aus dem Schauhof');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(address);
  expect(await drafts(page)).toEqual({});
  await page.goto(`${app.url}/fits`);
  await expect(card(page, 'Aus dem Schauhof')).toBeVisible();
});

test('a saved fit closes to where it was opened, and a fit begun here to the fittings', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Sina Saved'));
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Hier begonnen]');
  await press(button(page, 'Fit zeigen'));
  await expect(note(page)).toHaveText(KEPT);
  await close(page);
  await press(closing(page).getByRole('button', { name: 'Speichern' }));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${app.url}/fits`);

  await page.goto(`${app.url}/fits?q=begonnen`);
  await page.waitForLoadState('networkidle');
  await card(page, 'Hier begonnen').locator('.open').click();
  await shows(page, 'Rifter');
  await close(page);
  await expect(page).toHaveURL(`${app.url}/fits?q=begonnen`);
  await card(page, 'Hier begonnen').locator('.open').click();
  await insert(page, low(page), 'damage control ii');
  await expect(note(page)).toHaveText(KEPT);
  await close(page);
  await press(closing(page).getByRole('button', { name: 'Verwerfen' }));
  await expect(page).toHaveURL(`${app.url}/fits?q=begonnen`);
  // The address is there before the page, which then takes the focus.
  await expect(card(page, 'Hier begonnen')).toBeVisible();
  await press(button(page, 'Zurückholen'));
  await expect(low(page)).toContainText('Damage Control II');
  await close(page);
  await press(closing(page).getByRole('button', { name: 'Speichern' }));
  await expect(page).toHaveURL(`${app.url}/fits?q=begonnen`);
  await card(page, 'Hier begonnen').locator('.open').click();
  await expect(note(page)).toHaveText('Gespeichert als Version 2.');
});

test('what somebody just wanted to open never goes from the start page', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Stella Start'));
  await withDraft(page, app);
  await open(page, 'Vexor');
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  const looked = page.getByRole('region', { name: 'Zuletzt angesehen' });
  await expect(looked).toBeVisible();
  await expect(line(page)).toContainText('„Rifter“ von heute');
  await check(page, 'start page');
  await shoot(page, 'entwurf-startseite');
  await press(button(page, 'Entwurf verwerfen'));
  await expect(page.getByText('Der Entwurf ist verworfen.')).toBeVisible();
  await press(looked.getByRole('button', { name: '„Vexor“ öffnen' }));
  await shows(page, 'Vexor');
  await expect(line(page)).toHaveCount(0);
  await expect(page).toHaveURL(`${app.url}/werkbank?schiff=${VEXOR}`);
  // The link in the header leads to where it is.
  await page.getByRole('link', { name: 'Werkbank' }).click();
  await page.waitForTimeout(500);
  await shows(page, 'Vexor');
  await expect(page).toHaveURL(`${app.url}/werkbank?schiff=${VEXOR}`);
});

test('the link in the header keeps the fit with its steps, and how it was in the hangar', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Kai Kopfzeile'));
  await hangar(page, app);
  await open(page, 'Rifter');
  await insert(page, low(page), 'damage control ii');
  await insert(page, low(page, 2), 'nanofiber internal structure ii');
  await expect(note(page)).toHaveText(KEPT);
  await press(button(page, 'Rückgängig'));
  const header = page.getByRole('link', { name: 'Werkbank' });
  await header.click();
  await page.waitForTimeout(500);
  await press(button(page, 'Wiederholen'));
  await expect(low(page, 2)).toContainText('Nanofiber');
  await press(button(page, 'Rückgängig'));
  await press(button(page, 'Entwurf verwerfen'));
  await expect(message(page)).toHaveText('Wieder wie im Hangar.');
  // At once, and not only after a while.
  await page.reload();
  await shows(page, 'Rifter');
  await expect(low(page)).toContainText('leer');
});

test('the link in the header leaves no trace: back shows the ship again, and once more the hangar', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Hanna Rueckweg'));
  await hangar(page, app);
  await open(page, 'Vexor');
  await page.getByRole('link', { name: 'Werkbank' }).click();
  await page.waitForTimeout(500);
  await page.getByRole('link', { name: 'Crew' }).click();
  await expect(page).toHaveURL(/\/crew$/);
  await page.goBack();
  await shows(page, 'Vexor');
  await page.goBack();
  await expect(card(page, 'Vexor')).toBeVisible();
});

test('who loads the page again right after a change is not asked, and finds the draft', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Emil Eilig'));
  await hangar(page, app);
  await open(page, 'Vexor');
  const asked: string[] = [];
  page.on('dialog', (dialog) => (asked.push(dialog.type()), void dialog.accept()));
  await low(page).focus();
  await page.keyboard.press('Delete');
  await page.reload();
  await shows(page, 'Vexor');
  expect(asked).toEqual([]);
  // The browser loads the address from before the change.
  await press(line(page).getByRole('button', { name: 'Weiterbauen' }));
  await expect(note(page)).toHaveText(KEPT);
  await expect(low(page)).toContainText('leer');
});

test('who stays when the browser asks can sign out with the next click', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Anna Abgemeldet'));
  await page.addInitScript(() => void (Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }));
  await hangar(page, app);
  await open(page, 'Vexor');
  await insert(page, low(page, 2), 'nanofiber internal structure ii');
  await expect(note(page)).toHaveText('Nicht gespeichert. Dieser Browser behält keinen Entwurf.');
  const asked: string[] = [];
  page.on('dialog', (dialog) => (asked.push(dialog.type()), void (asked.length === 1 ? dialog.dismiss() : dialog.accept())));
  const out = button(page, 'Abmelden');
  await out.click({ noWaitAfter: true });
  await expect.poll(() => asked).toEqual(['beforeunload']);
  await page.waitForTimeout(500);
  await expect(low(page, 2)).toContainText('Nanofiber');
  await out.click({ noWaitAfter: true });
  await expect.poll(() => asked).toEqual(['beforeunload', 'beforeunload']);
  await expect(out).toHaveCount(0);
});

test('a draft that is the ship as it stands in the hangar goes when that is saved', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Gleich Gesinnt'));
  await withDraft(page, app);
  await page.evaluate((key) => {
    const draft = JSON.parse(localStorage.getItem(key)!) as { esf: string };
    localStorage.setItem(key, JSON.stringify({ ...draft, esf: draft.esf.replace(/^Damage Control II\r?\n/m, '') }));
  }, NEW);
  expect((await drafts(page))[NEW]).not.toContain('Damage Control');
  await open(page, 'Rifter');
  await expect(line(page)).toHaveCount(0);
  await press(button(page, 'Speichern'));
  await page.getByRole('dialog').getByRole('textbox', { name: 'Name' }).fill('Wie im Hangar');
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  expect(await drafts(page)).toEqual({});
});

test('a change that no browser keeps is not lost without a question', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Nora Nichts'));
  await page.addInitScript(() => void (Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }));
  await hangar(page, app);
  await open(page, 'Vexor');
  await insert(page, low(page, 2), 'nanofiber internal structure ii');
  await expect(note(page)).toHaveText('Nicht gespeichert. Dieser Browser behält keinen Entwurf.');
  await page.getByRole('link', { name: 'Werkbank' }).click();
  await page.waitForTimeout(500);
  await expect(low(page, 2)).toContainText('Nanofiber');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  for (const way of ['link', 'back', 'tool']) {
    if (way === 'link') await page.getByRole('link', { name: 'Crew' }).click();
    else if (way === 'back') await page.evaluate(() => history.back());
    else await tool(page, 'Anderen Fit oder anderes Schiff wählen');
    await expect(closing(page), way).toContainText('„Vexor“ ist nicht gespeichert.');
    await page.keyboard.press('Escape');
    await expect(closing(page)).toHaveCount(0);
    await expect(low(page, 2)).toContainText('Nanofiber');
    await expect(page).toHaveURL(`${app.url}/werkbank?schiff=${VEXOR}`);
  }
  await page.getByRole('link', { name: 'Crew' }).click();
  await press(closing(page).getByRole('button', { name: 'Verwerfen' }));
  await expect(page).toHaveURL(/\/crew$/);
});

test('a draft whose place could not be taken stays when the change is thrown away', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Vera Voll'));
  await withDraft(page, app);
  const before = await drafts(page);
  await open(page, 'Vexor');
  await page.evaluate(() => void (Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }));
  await insert(page, low(page, 2), 'nanofiber internal structure ii');
  await press(question(page).getByRole('button', { name: 'Ändern' }));
  await expect(note(page)).toHaveText('Nicht gespeichert. Dieser Browser behält keinen Entwurf.');
  await close(page);
  await press(closing(page).getByRole('button', { name: 'Verwerfen' }));
  await expect(page).toHaveURL(`${app.url}/hangar`);
  await expect(page.getByText(/ist verworfen/)).toHaveCount(0);
  expect(await drafts(page)).toEqual(before);
});

test('a draft that cannot be brought back says so, and can be tried again', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Zita Zurueck'));
  await hangar(page, app);
  await open(page, 'Vexor');
  await insert(page, low(page, 2), 'nanofiber internal structure ii');
  await expect(note(page)).toHaveText(KEPT);
  await close(page);
  await press(closing(page).getByRole('button', { name: 'Verwerfen' }));
  await expect(page).toHaveURL(`${app.url}/hangar`);
  await page.evaluate(() => {
    const usual = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    Object.assign(window, { free: () => void (Storage.prototype.setItem = usual) });
  });
  await press(button(page, 'Zurückholen'));
  await expect(page.getByRole('status').filter({ hasText: 'Das hat nicht geklappt.' })).toBeVisible();
  await expect(page.getByText(/liegt inzwischen ein anderer Entwurf/)).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { free: () => void }).free());
  await press(button(page, 'Zurückholen'));
  await shows(page, 'Vexor');
  await expect(low(page, 2)).toContainText('Nanofiber');
});

test('on a phone the bar of a fit that is only looked at has one line, and no button stands alone', async ({ page, app, eve, login }) => {
  test.skip(test.info().project.name !== 'phone');
  await login(page, pilot(eve, 'Pia Phone'));
  await hangar(page, app);
  await open(page, 'Vexor');
  const lines = await tools(page).locator('button:visible').evaluateAll((all) => [...new Set(all.map((one) => Math.round(one.getBoundingClientRect().top)))]);
  expect(lines).toHaveLength(1);
  await check(page, 'bar');
  // Changed, there is one button more, and the last one stands beside the words.
  await insert(page, low(page, 2), 'nanofiber internal structure ii');
  await expect(note(page)).toHaveText(KEPT);
  const leave = (await button(page, 'Werkbank schließen').boundingBox())!;
  const words = (await note(page).boundingBox())!;
  expect(leave.y).toBeLessThan(words.y + words.height);
  expect(words.y).toBeLessThan(leave.y + leave.height);
  await check(page, 'bar of a changed fit');
});

test('two tabs: a draft of the other one shows as the line, and one that goes asks nobody any more', async ({ page, app, eve, login, context }) => {
  await login(page, pilot(eve, 'Tilo Tabs'));
  await hangar(page, app);
  await open(page, 'Vexor');
  const other = await context.newPage();
  await other.goto(`${app.url}/werkbank?schiff=${RIFTER}`);
  await shows(other, 'Rifter');
  expect(await drafts(page)).toEqual({});
  await insert(other, low(other), 'damage control ii');
  await expect(note(other)).toHaveText(KEPT);
  await expect(line(page)).toContainText('„Rifter“');
  await expect(note(page)).toHaveText('');
  const before = await drafts(page);

  await insert(page, low(page, 2), 'nanofiber internal structure ii');
  await expect(question(page)).toBeVisible();
  expect(await drafts(page)).toEqual(before);
  await press(button(other, 'Rückgängig'));
  await expect(question(page)).toHaveCount(0);
  await expect(note(page)).toHaveText(KEPT);
  expect((await drafts(page))[NEW]).toContain('Nanofiber');
  // The other one is as it was opened, so it only gets the line.
  await expect(line(other)).toContainText('„Vexor“');
  await expect(other.getByRole('dialog')).toHaveCount(0);
  await insert(other, low(other), 'damage control ii');
  await press(question(other).getByRole('button', { name: 'Ändern' }));
  await expect(note(other)).toHaveText(KEPT);
  // Here it was a draft: now it is the question about the other tab.
  await expect(page.getByRole('dialog', { name: 'In einem anderen Tab geändert' })).toBeVisible();
  expect((await drafts(page))[NEW]).toContain('Rifter');
});

test('when the browser keeps nothing, looking says nothing and closing does not promise a draft', async ({ page, app, eve, login }) => {
  await login(page, pilot(eve, 'Otto Ohne'));
  await page.addInitScript(() => void (Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }));
  await hangar(page, app);
  await open(page, 'Vexor');
  await page.waitForTimeout(600);
  await expect(message(page)).toHaveText('');
  await expect(note(page)).toHaveText('');
  await insert(page, low(page, 2), 'nanofiber internal structure ii');
  await expect(note(page)).toHaveText('Nicht gespeichert. Dieser Browser behält keinen Entwurf.');
  await expect(page).toHaveURL(`${app.url}/werkbank?schiff=${VEXOR}`);
  await close(page);
  await expect(closing(page)).toContainText('Als Entwurf kann dieser Stand nicht liegen bleiben.');
  await expect(closing(page).getByRole('button', { name: 'Als Entwurf liegen lassen' })).toHaveCount(0);
  await press(closing(page).getByRole('button', { name: 'Verwerfen' }));
  await expect(page).toHaveURL(`${app.url}/hangar`);
  await expect(page.getByText(/ist verworfen/)).toHaveCount(0);
});

test('a guest looks at fits of the library, keeps one for the login, and closes a fit of their own', async ({ page, app, eve, data, databaseUrl }) => {
  await withLibrary({ app, eve, data, databaseUrl });
  const list = `${app.url}/bibliothek?schiff=24698`;
  await page.goto(list);
  const drake = page.getByRole('link', { name: 'Drake', exact: true }).first();
  await drake.click();
  await shows(page, 'Drake');
  await page.waitForTimeout(600);
  expect(await drafts(page)).toEqual({});
  await close(page);
  await expect(page).toHaveURL(list);
  await drake.click();
  await shows(page, 'Drake');
  // Nobody comes back to it by its address after the login, so now it is a draft.
  await press(button(page, 'Speichern'));
  await expect(page.getByRole('dialog', { name: 'Zum Speichern anmelden' })).toContainText('Der Entwurf bleibt in diesem Browser.');
  expect((await drafts(page))[NEW]).toContain('Drake');
  await page.keyboard.press('Escape');
  await press(button(page, 'Entwurf verwerfen'));
  await expect.poll(() => drafts(page)).toEqual({});
  await expect(page).toHaveURL(/bibliothek=/);

  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel('Name des Schiffs').fill('rifter');
  await press(button(page, 'Rifter'));
  await shows(page, 'Rifter');
  await expect(note(page)).toHaveText(KEPT);
  await close(page);
  await press(closing(page).getByRole('button', { name: 'Als Entwurf liegen lassen' }));
  await press(line(page).getByRole('button', { name: 'Weiterbauen' }));
  await close(page);
  await press(closing(page).getByRole('button', { name: 'Verwerfen' }));
  await expect(page.getByLabel('Name des Schiffs')).toBeVisible();
  await press(button(page, 'Zurückholen'));
  await shows(page, 'Rifter');
});
