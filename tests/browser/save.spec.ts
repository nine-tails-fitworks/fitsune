import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { expect, openMenu, SAVE_PILOTS, test, tool } from './server.ts';

const { sde } = initEngineFromFiles();
const id = (name: string) => sde.typeByName(name)!.id;
const [ROLF, TINE, UTE, OLGA] = SAVE_PILOTS;
const GUN = '650mm Artillery Cannon II';
const GUNS = `[Hurricane, Schlacht]\n\n\n${GUN}, EMP M\n${GUN}, EMP M`;
type App = { url: string };

const place = (page: Page, rack: string, number: number) =>
  page.getByRole('region', { name: rack, exact: true }).getByRole('button', { name: new RegExp(`^Platz ${number} `) });
const low = (page: Page, number = 1) => place(page, 'Low-Slots', number);
const tools = (page: Page) => page.locator('.tools');
const message = (page: Page) => tools(page).locator('[aria-live=polite] > p').first();
const note = (page: Page) => tools(page).locator('.note');
const saving = (page: Page) => tools(page).getByRole('button', { name: 'Speichern' });
const undo = (page: Page) => tools(page).getByRole('button', { name: 'Rückgängig' });
/** Only there while what is shown comes from a draft. */
const discard = (page: Page) => tools(page).getByRole('button', { name: 'Entwurf verwerfen' });
/** Only there when something about the draft needs a decision. */
const notes = (page: Page) => page.getByRole('region', { name: 'Hinweise zum Entwurf' });
const dialog = (page: Page) => page.getByRole('dialog');
const live = (page: Page) => expect(page.getByRole('region', { name: 'Kernwerte' }).getByRole('button', { name: /^DPS/ })).toBeVisible();
const KEPT = /^Nicht gespeichert\. Entwurf von heute, \d\d:\d\d\.$/;

async function press(target: Locator) {
  await target.focus();
  await target.page().keyboard.press('Enter');
}
async function show(page: Page, app: App, text = GUNS) {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await live(page);
}
async function insert(page: Page, target: Locator, name: string) {
  await press(target);
  await expect(page.getByRole('combobox', { name: 'Suchen' })).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
}
/** Stores a fit through the fittings and opens its page. */
async function stored(page: Page, app: App, text = GUNS): Promise<string> {
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await live(page);
  return page.url();
}
const drafts = (page: Page) =>
  page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith('fitsune.draft.'))) as Record<string, string>);
const keys = async (page: Page) => Object.keys(await drafts(page));
/** Another tab of the same browser. */
async function tab(context: BrowserContext, url: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url);
  return page;
}
const versions = async (page: Page) => {
  await tool(page, 'Versionen');
  const list = await dialog(page).getByRole('link').allInnerTexts();
  await page.keyboard.press('Escape');
  return list;
};

let problems: string[];
test.beforeEach(async ({ context }) => {
  problems = [];
  // The tests stop the pictures. While a page changes, the browser names the page for that and not the picture, so the request itself is asked.
  context.on('console', (m) => m.type() === 'error' && !m.text().endsWith('net::ERR_FAILED') && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  context.on('requestfailed', (request) => request.failure()?.errorText === 'net::ERR_FAILED' && !request.url().startsWith('https://images.evetech.net') && problems.push(`stopped: ${request.url()}`));
  context.on('weberror', (error) => problems.push(String(error.error())));
});
test.afterEach(() => expect(problems).toEqual([]));

test('without a login a draft survives, and is saved after the login', async ({ page, app, eve }) => {
  await show(page, app);
  await insert(page, low(page), 'gyrostabilizer ii');
  await expect(note(page)).toHaveText(KEPT);
  await page.reload();
  await expect(low(page)).toContainText('Gyrostabilizer II');
  await expect(message(page)).toHaveText(/^Entwurf von heute, \d\d:\d\d geladen\.$/);
  await expect(note(page)).toHaveText(KEPT);
  await expect(discard(page)).toBeVisible();
  // Nothing takes the focus on its own.
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

  await press(saving(page));
  await expect(page.getByRole('dialog', { name: 'Zum Speichern anmelden' })).toContainText('Der Entwurf bleibt in diesem Browser. Nach der Anmeldung findest du ihn auf der Werkbank.');
  await dialog(page).getByRole('button', { name: 'Mit EVE anmelden' }).click();
  await page.getByRole('button', { name: eve.characters.find((c) => c.id === ROLF)!.name }).click();
  await page.getByText('Angemeldet als Rolf Testpilot').waitFor();
  await page.getByRole('link', { name: 'Werkbank' }).click();
  await expect(low(page)).toContainText('Gyrostabilizer II');

  await press(saving(page));
  const name = page.getByRole('dialog', { name: 'Neuen Fit speichern' }).getByRole('textbox', { name: 'Name' });
  await expect(name).toHaveValue('Schlacht');
  await expect(name).toBeFocused();
  // The server has the last word, and nothing is lost.
  await name.fill('x'.repeat(201));
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('alert')).toContainText('höchstens 200 Zeichen');
  // The browser writes the refusal down, too.
  expect(problems.splice(0)).toEqual([expect.stringContaining('400')]);
  expect(await keys(page)).toEqual(['fitsune.draft.neu']);
  await name.fill('Mein "Neuer", [1]');
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mein "Neuer", [1]');
  await live(page);
  await expect(low(page)).toContainText('Gyrostabilizer II');
  await expect(note(page)).toHaveText('Gespeichert als Version 1.');
  expect(await drafts(page)).toEqual({});
  await page.goto(`${app.url}/werkbank`);
  await expect(page.getByLabel(/^Fit als Text/)).toBeVisible();
});

test('the draft of another tab brings along that it is from a doctrine', async ({ page, app, login, context }) => {
  await login(page, ROLF);
  await show(page, app);
  await expect(note(page)).toHaveText(KEPT);
  const other = await tab(context, app.url);
  await other.evaluate(() => {
    const draft = JSON.parse(localStorage.getItem('fitsune.draft.neu')!);
    localStorage.setItem('fitsune.draft.neu', JSON.stringify({ ...draft, esf: '%esf/1\nRifter "Geliehen"\n\nDamage Control II\n', origin: 'doctrine' }));
  });
  await page.getByRole('dialog', { name: 'In einem anderen Tab geändert' }).getByRole('button', { name: 'Stand aus dem anderen Tab laden' }).click();
  await insert(page, low(page, 2), 'gyrostabilizer ii');
  await expect.poll(async () => JSON.parse((await drafts(page))['fitsune.draft.neu']!)).toMatchObject({ esf: expect.stringContaining('Gyrostabilizer II'), origin: 'doctrine' });
  const sent = page.waitForRequest(/\/fits\?\/create/);
  await press(saving(page));
  await press(dialog(page).getByRole('button', { name: 'Speichern' }));
  expect((await sent).postData()).toContain('doctrine');
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
});

test('an empty ship gets its own name', async ({ page, app, login }) => {
  await login(page, ROLF);
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel('Name des Schiffs').fill('rifter');
  await page.getByRole('button', { name: 'Rifter', exact: true }).click();
  await live(page);
  await press(saving(page));
  await expect(dialog(page).getByRole('textbox', { name: 'Name' })).toHaveValue('Rifter');
  await page.keyboard.press('Escape');
  await expect(saving(page)).toBeFocused();
});

test('a draft on the workbench is thrown away, brought back and left waiting', async ({ page, app }) => {
  await show(page, app);
  await insert(page, low(page), 'gyrostabilizer ii');
  await expect(note(page)).toHaveText(KEPT);
  await page.reload();
  await press(discard(page));
  await expect(page.getByRole('status').filter({ hasText: 'Der Entwurf ist verworfen.' })).toBeVisible();
  expect(await drafts(page)).toEqual({});
  await press(page.getByRole('button', { name: 'Zurückholen' }));
  await expect(low(page)).toContainText('Gyrostabilizer II');
  await expect(note(page)).toHaveText(KEPT);

  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  const waiting = page.getByRole('region', { name: 'Dein Entwurf' });
  await expect(waiting).toContainText('Er bleibt hier liegen, wenn du etwas anderes öffnest.');
  await page.getByLabel('Name des Schiffs').fill('rifter');
  await page.getByRole('button', { name: 'Rifter', exact: true }).click();
  await live(page);
  await page.waitForTimeout(700);
  expect(JSON.stringify(await drafts(page))).toContain('Hurricane');
  await expect(waiting).toContainText(/Dein Entwurf „Schlacht“ von heute, \d\d:\d\d liegt noch hier\./);
  await press(low(page));
  await page.keyboard.type('damage control ii');
  await page.keyboard.press('Enter');
  // Nothing goes without an answer.
  await press(page.getByRole('dialog', { name: 'Diesen Fit ändern?' }).getByRole('button', { name: 'Ändern' }));
  await expect(note(page)).toHaveText(KEPT);
  expect(JSON.stringify(await drafts(page))).toContain('Rifter');
});

test('a saved fit: the draft comes back, goes in one step, and saving changes nothing else', async ({ page, app, login }) => {
  await login(page, ROLF);
  await stored(page, app);
  await expect(note(page)).toHaveText('Gespeichert als Version 1.');
  await expect(saving(page)).toHaveAttribute('aria-disabled', 'true');
  await insert(page, low(page), 'gyrostabilizer ii');
  await expect(note(page)).toHaveText(KEPT);
  await page.reload();
  await expect(low(page)).toContainText('Gyrostabilizer II');
  await expect(discard(page)).toBeVisible();

  await press(discard(page));
  await expect(low(page)).toContainText('leer');
  await expect(message(page)).toHaveText('Entwurf verworfen. Du siehst wieder Version 1.');
  await expect(undo(page)).toBeFocused();
  await expect(discard(page)).toHaveCount(0);
  await expect.poll(() => drafts(page)).toEqual({});
  await page.keyboard.press('Enter');
  await expect(low(page)).toContainText('Gyrostabilizer II');
  await expect(note(page)).toHaveText(KEPT);

  // The chosen guns, the target and the place on the page stay.
  await page.getByRole('combobox', { name: 'Ziel', exact: true }).selectOption('frigate');
  await insert(page, low(page, 2), 'damage control ii');
  const loads: string[] = [];
  page.on('request', (r) => r.isNavigationRequest() && loads.push(r.url()));
  await saving(page).focus();
  const top = await page.evaluate(() => scrollY);
  await page.keyboard.press('Enter');
  await expect(message(page)).toHaveText('Gespeichert als Version 2.');
  await expect(note(page)).toHaveText('Gespeichert als Version 2.');
  await expect(saving(page)).toBeFocused();
  await expect(saving(page)).toHaveAttribute('aria-disabled', 'true');
  expect(Math.abs((await page.evaluate(() => scrollY)) - top)).toBeLessThan(40);
  await expect(page.getByRole('combobox', { name: 'Ziel', exact: true })).toHaveValue('frigate');
  expect(await drafts(page)).toEqual({});
  expect((await versions(page)).slice(0, 2)).toEqual(['Version 2', 'Version 1']);
  // The form for the text has the new state too.
  await expect(page.locator('#text')).toHaveValue(/Damage Control II/);
  await press(undo(page));
  await expect(low(page, 2)).toContainText('leer');
  await expect(note(page)).toHaveText(KEPT);
  await press(saving(page));
  await expect(message(page)).toHaveText('Gespeichert als Version 3.');
  expect(loads).toEqual([]);
  await page.reload();
  await live(page);
  await expect(low(page, 2)).toContainText('leer');
  await expect(low(page)).toContainText('Gyrostabilizer II');
  await expect(note(page)).toHaveText('Gespeichert als Version 3.');
  await expect(discard(page)).toHaveCount(0);
});

test('two tabs save: both versions are there, and the second one learns of the first', async ({ page, app, login, context }) => {
  await login(page, ROLF);
  const url = await stored(page, app);
  const other = await tab(context, url);
  await live(other);
  await insert(page, low(page), 'gyrostabilizer ii');
  await press(saving(page));
  await expect(message(page)).toHaveText('Gespeichert als Version 2.');
  await insert(other, low(other), 'damage control ii');
  await press(saving(other));
  await expect(message(other)).toHaveText('Inzwischen gibt es Version 2. Deine Änderung ist als Version 3 gespeichert.');
  await other.goto(`${url}?version=2`);
  await expect(low(other)).toContainText('Gyrostabilizer II');
  await other.goto(url);
  await expect(low(other)).toContainText('Damage Control II');
});

test('a draft that another tab has changed is not overwritten without a decision', async ({ page, app, login, context }) => {
  await login(page, ROLF);
  const url = await stored(page, app);
  await insert(page, low(page), 'gyrostabilizer ii');
  await expect(note(page)).toHaveText(KEPT);
  const other = await tab(context, url);
  await expect(low(other)).toContainText('Gyrostabilizer II');
  await insert(other, low(other, 2), 'damage control ii');
  await expect(note(other)).toHaveText(KEPT);

  const question = page.getByRole('dialog', { name: 'In einem anderen Tab geändert' });
  await expect(question).toBeVisible();
  const before = await drafts(page);
  await page.keyboard.press('Escape');
  await expect(note(page)).toHaveText('Nicht gespeichert. In einem anderen Tab geändert.');
  await insert(page, low(page, 3), 'nanofiber internal structure ii');
  await expect(question).toBeVisible();
  expect(await drafts(page)).toEqual(before);
  await question.getByRole('button', { name: 'Stand aus dem anderen Tab laden' }).click();
  await expect(low(page, 2)).toContainText('Damage Control II');
  await expect(low(page, 3)).toContainText('leer');
  await expect(question).toHaveCount(0);
  expect(await drafts(page)).toEqual(before);
  await press(undo(page));
  await expect(low(page, 3)).toContainText('Nanofiber');

  // That was a change, so now the other one is asked. It keeps its own.
  const asked = other.getByRole('dialog', { name: 'In einem anderen Tab geändert' });
  await expect(asked).toBeVisible();
  await asked.getByRole('button', { name: 'Diesen Stand behalten' }).click();
  await expect(note(other)).toHaveText(KEPT);
  await expect.poll(() => drafts(other)).toMatchObject({ [Object.keys(before)[0]!]: expect.stringContaining('Damage Control II') });
});

test('a draft on an older version is loaded and says so', async ({ page, app, login, context }) => {
  await login(page, ROLF);
  const url = await stored(page, app);
  await insert(page, low(page), 'gyrostabilizer ii');
  await expect(note(page)).toHaveText(KEPT);
  await page.close();
  // Saved on another device: this browser hears nothing of it.
  const other = await tab(context, app.url);
  await other.evaluate(async (path) => {
    await fetch(`${path}?/save`, { method: 'POST', body: new URLSearchParams({ text: '[Hurricane, x]\nDamage Control II', base: '1' }) });
  }, url);
  await other.goto(url);
  await expect(low(other)).toContainText('Gyrostabilizer II');
  await expect(notes(other)).toContainText('Dein Entwurf beruht auf Version 1. Inzwischen gibt es Version 2.');
  await press(saving(other));
  await expect(message(other)).toHaveText('Inzwischen gibt es Version 2. Deine Änderung ist als Version 3 gespeichert.');
  await expect(notes(other)).toHaveCount(0);
});

test('an old version neither loads nor touches the draft of the newest one', async ({ page, app, login }) => {
  await login(page, ROLF);
  const url = await stored(page, app);
  await insert(page, low(page), 'gyrostabilizer ii');
  await press(saving(page));
  await expect(message(page)).toHaveText('Gespeichert als Version 2.');
  await insert(page, low(page, 2), 'damage control ii');
  await expect(note(page)).toHaveText(KEPT);
  const before = await drafts(page);
  await page.goto(`${url}?version=1`);
  await live(page);
  await expect(low(page)).toContainText('leer');
  await insert(page, low(page), 'nanofiber internal structure ii');
  await expect(note(page)).toHaveText('Nicht gespeichert. Von einer alten Version bleibt kein Entwurf.');
  await page.waitForTimeout(700);
  expect(await drafts(page)).toEqual(before);
  await press(saving(page));
  await expect(message(page)).toHaveText('Inzwischen gibt es Version 2. Deine Änderung ist als Version 3 gespeichert.');
  // From here on it is the newest, and the page goes on with it.
  await expect(page).toHaveURL(url);
  await expect(page.getByText('Du siehst die alte Version')).toHaveCount(0);
  expect(await drafts(page)).toEqual(before);
  await press(undo(page));
  await expect(low(page)).toContainText('leer');
  await expect(dialog(page)).toContainText('In diesem Browser liegt ein anderer Entwurf');
});

test('a damaged draft is thrown away and the page works', async ({ page, app, login }) => {
  await login(page, ROLF);
  const url = await stored(page, app);
  for (const damaged of ['{', JSON.stringify({ esf: '%esf/1\nRifter "x"\n\nGone Module I\n', base: 1, at: 1 })]) {
    await page.evaluate(([key, text]) => localStorage.setItem(key!, text!), [`fitsune.draft.${url.split('/').at(-1)}`, damaged]);
    await page.reload();
    await live(page);
    await expect(message(page)).toHaveText('Ein Entwurf ließ sich nicht lesen. Er ist gelöscht.');
    await expect(note(page)).toHaveText('Gespeichert als Version 1.');
    expect(await drafts(page)).toEqual({});
  }
  await page.evaluate(() => localStorage.setItem('fitsune.draft.neu', 'x'));
  await page.goto(`${app.url}/werkbank`);
  await expect(page.getByText('Ein Entwurf ließ sich nicht lesen. Er ist gelöscht.')).toBeVisible();
  await expect(page.getByLabel(/^Fit als Text/)).toBeVisible();
});

test('an outdated draft opens, says so and stays', async ({ page, app }) => {
  // Not what the workbench writes: its own format has no place for such a part.
  const esf = JSON.stringify({ name: 'Alt', description: '', ship_type_id: id('Tengu'), items: [{ type_id: 30050, flag: 'SubSystemSlot1', quantity: 1 }] });
  await page.goto(app.url);
  await page.evaluate((text) => localStorage.setItem('fitsune.draft.neu', text), JSON.stringify({ esf, base: null, at: Date.now(), guest: true }));
  const before = await drafts(page);
  await page.goto(`${app.url}/werkbank`);
  await live(page);
  await expect(notes(page).getByRole('alert')).toContainText('Dieser Fit ist veraltet: „OLD Tengu Electronics');
  await page.waitForTimeout(600);
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await expect(page.getByRole('button', { name: 'Weiterbauen' })).toBeVisible();
  expect(await drafts(page)).toEqual(before);
});

for (const [name, block] of [
  ['full', () => void (Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); })],
  ['forbidden', () => void Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('no', 'SecurityError'); } })],
] as const) {
  test(`with a storage that is ${name} the workbench works and says once that no draft is kept`, async ({ page, app }) => {
    await page.addInitScript(block);
    await show(page, app);
    await expect(message(page)).toHaveText('Dieser Browser behält keinen Entwurf. Speichere, bevor du die Seite verlässt.');
    await insert(page, low(page), 'gyrostabilizer ii');
    await expect(message(page)).toHaveText('Gyrostabilizer II in Low-Slot 1 eingesetzt.');
    await expect(note(page)).toHaveText('Nicht gespeichert. Dieser Browser behält keinen Entwurf.');
    await page.waitForTimeout(700);
    await expect(message(page)).toHaveText('Gyrostabilizer II in Low-Slot 1 eingesetzt.');
    // No promise that the draft stays.
    await press(saving(page));
    await expect(dialog(page)).toContainText('Kopiere den Fit vorher als Text');
    await expect(dialog(page)).not.toContainText('Der Entwurf bleibt');
  });
}

test('a change is kept when the page goes at once', async ({ page, app }) => {
  await show(page, app);
  await insert(page, low(page), 'gyrostabilizer ii');
  await page.reload();
  await expect(low(page)).toContainText('Gyrostabilizer II');
});

test('mutation, overheating and mode survive draft, saving and loading', async ({ page, app, login }) => {
  await login(page, OLGA);
  await stored(page, app, '%esf/1\nAbaddon "Mutant"\n\n500MN Microwarpdrive II +Decayed {capacitorNeed 322.625, cpu 88.125, power 1615.625, signatureRadiusBonus 480.937, speedFactor 519.562}\n');
  const drive = place(page, 'Mid-Slots', 1);
  await openMenu(drive);
  await dialog(page).getByRole('button', { name: 'überhitzt' }).click();
  await expect(note(page)).toHaveText(KEPT);
  await page.reload();
  await expect(drive).toContainText('überhitzt');
  await press(saving(page));
  await expect(message(page)).toHaveText('Gespeichert als Version 2.');
  await page.reload();
  await expect(drive).toContainText('überhitzt');
  await expect(drive).toContainText('mutiert');
  await expect(page.locator('#text')).toHaveValue(/Decayed \{capacitorNeed 322\.625, cpu 88\.125.*!heat/s);
  await tool(page, 'Gespeicherte Version als EFT');
  await expect(page.getByText('EFT kann nicht alles aus diesem Fit speichern. Es fehlt: Mutationswerte, Überhitzung von Modulen.')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Fit im Format EFT', exact: true })).not.toContainText('[1]');
  await expect(page.getByRole('group', { name: 'Fit im Format EFT mit Abyss-Werten' })).toContainText('[1] 500MN Microwarpdrive II');

  await stored(page, app, '%esf/1\nSvipul "Modus" /Defense\n');
  await page.getByRole('combobox', { name: /Modus/ }).selectOption('Svipul Propulsion Mode');
  await press(saving(page));
  await expect(message(page)).toHaveText('Gespeichert als Version 2.');
  await page.reload();
  await expect(page.getByRole('combobox', { name: /Modus/ }).locator('option:checked')).toHaveText('Svipul Propulsion Mode');
});

test('what was not taken over stays named with the draft until somebody closes it', async ({ page, app, login }) => {
  const gone = 'Nicht übernommen: 1x Gibt Es Nicht II.';
  const said = page.getByText(gone, { exact: true });
  await show(page, app, '[Rifter, Rest]\nDamage Control II\nGibt Es Nicht II');
  await expect(note(page)).toHaveText(KEPT);
  await page.reload();
  await expect(place(page, 'Low-Slots', 1)).toContainText('Damage Control II');
  await expect(said).toBeVisible();
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await press(page.getByRole('button', { name: 'Weiterbauen' }));
  await expect(said).toBeVisible();
  // Also after the login of a guest.
  await login(page, OLGA);
  await page.goto(`${app.url}/werkbank`);
  await expect(said).toBeVisible();
  await expect(note(page)).toHaveText(KEPT);
  await press(page.getByRole('button', { name: 'Entwurf verwerfen' }));
  await press(page.getByRole('button', { name: 'Zurückholen' }));
  await expect(said).toBeVisible();
  await expect(note(page)).toHaveText(KEPT);
  await press(page.getByRole('button', { name: 'Schließen', exact: true }));
  await expect.poll(async () => (await drafts(page))['fitsune.draft.neu']).not.toContain('Gibt Es Nicht');
  await page.reload();
  await expect(place(page, 'Low-Slots', 1)).toContainText('Damage Control II');
  await expect(said).toHaveCount(0);
});

test('a text with two running drives says which one is only online', async ({ page, app }) => {
  await show(page, app, '%esf/1\nCaracal "x"\n\n50MN Microwarpdrive II\n10MN Afterburner II\n');
  await expect(message(page)).toHaveText('Es läuft nur ein Antrieb: 10MN Afterburner II ist nur online.');
  await expect(place(page, 'Mid-Slots', 2)).toContainText('online, nicht aktiv');
});

test('what cannot be stored is named, and only a decision stores the rest', async ({ page, app, login }) => {
  await login(page, OLGA);
  const items = [GUN, '425mm AutoCannon II'].map((name) => ({ type_id: id(name), flag: 'HiSlot0', quantity: 1 }));
  await show(page, app, JSON.stringify({ name: 'Doppelt', description: '', ship_type_id: id('Hurricane'), items }));
  await expect(notes(page)).toContainText(`Der Entwurf behält nicht alles. Es fehlt: ${GUN} in High-Slot 1.`);
  await expect(page.getByRole('button', { name: new RegExp(`^(?!Alternativen).*${GUN}`) })).toHaveCount(1);
  await press(saving(page));
  const question = page.getByRole('dialog', { name: 'Nicht alles lässt sich speichern' });
  await expect(question.getByRole('listitem')).toHaveText([`${GUN} in High-Slot 1`]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: new RegExp(`^(?!Alternativen).*${GUN}`) })).toHaveCount(1);
  await press(saving(page));
  await press(question.getByRole('button', { name: 'Ohne diese Teile speichern' }));
  await press(page.getByRole('dialog', { name: 'Neuen Fit speichern' }).getByRole('button', { name: 'Speichern' }));
  await page.waitForURL(/\/fits\//);
  await live(page);
  await expect(place(page, 'High-Slots', 1)).toContainText('425mm AutoCannon II');
});

test('when the server refuses or does not answer, nothing is lost', async ({ page, app, login }) => {
  await login(page, OLGA);
  const url = await stored(page, app);
  await insert(page, low(page), 'gyrostabilizer ii');
  const answer = (status: number, body: string) =>
    page.route('**/fits/*?/save', (route) => route.fulfill({ status, contentType: 'application/json', body }), { times: 1 });
  await answer(200, JSON.stringify({ type: 'failure', status: 400, data: '[{"message":1},"Das geht nicht."]' }));
  await press(saving(page));
  await expect(message(page)).toHaveText('Nicht gespeichert. Das geht nicht.');
  await expect(note(page)).toHaveText(/^Speichern hat nicht geklappt\. Entwurf von heute, \d\d:\d\d\.$/);
  await answer(503, 'nothing to read');
  await press(saving(page));
  await expect(message(page)).toHaveText('Nicht gespeichert. Der Server hat nicht klar geantwortet. Vielleicht ist der Fit trotzdem gespeichert: Lade die Seite neu und sieh nach.');
  problems.length = 0;
  // Ended on another device.
  await page.context().clearCookies();
  await press(saving(page));
  await expect(message(page)).toHaveText('Nicht gespeichert. Du bist nicht mehr angemeldet. Kopiere den Fit als Text, bevor du die Seite verlässt: Danach ist der Entwurf weg.');
  await expect(low(page)).toContainText('Gyrostabilizer II');
  expect(await keys(page)).toEqual([`fitsune.draft.${url.split('/').at(-1)}`]);
  // The next page without a session leaves nothing.
  await page.goto(app.url);
  await expect(page.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  // The page may have asked for the stock just when the session ended: it is sent to the login, and takes no redirect for an answer.
  problems = problems.filter((problem) => !problem.startsWith(`stopped: ${app.url}/bestand?`));
});

const WAYS: [string, (page: Page, app: App) => Promise<void>][] = [
  ['the logout', (page) => page.locator('form[action$="/auth/logout"]').evaluate((form: HTMLFormElement) => form.requestSubmit())],
  [
    'the end of all sessions',
    async (page, app) => {
      await page.goto(`${app.url}/konto`);
      await page.getByRole('button', { name: 'Alle Sitzungen beenden' }).click();
    },
  ],
  [
    'the end of the account',
    async (page, app) => {
      await page.goto(`${app.url}/konto`);
      await page.getByLabel(/^Tippe zur Bestätigung/).fill('Tine Testpilot');
      await page.getByRole('button', { name: 'Konto endgültig löschen' }).click();
    },
  ],
];
for (const [way, leave] of WAYS) {
  test(`after ${way} nothing is left, also not from other tabs`, async ({ page, app, login, context }) => {
    await login(page, TINE);
    const url = await stored(page, app);
    // So that there is a page of the account to go back to.
    const other = await tab(context, `${app.url}/konto`);
    await other.goto(url);
    await live(other);
    await insert(other, low(other), 'gyrostabilizer ii');
    await expect(note(other)).toHaveText(KEPT);
    const bench = await tab(context, `${app.url}/werkbank`);
    await bench.getByLabel(/^Fit als Text/).fill(GUNS);
    await bench.getByRole('button', { name: 'Fit zeigen' }).click();
    await expect(note(bench)).toHaveText(KEPT);
    await page.reload();
    await live(page);
    await expect(low(page)).toContainText('Gyrostabilizer II');
    expect((await keys(page)).toSorted()).toEqual([`fitsune.draft.${url.split('/').at(-1)}`, 'fitsune.draft.neu'].toSorted());
    // Text and version and time, and nothing about anybody.
    for (const text of Object.values(await drafts(page))) expect(Object.keys(JSON.parse(text)).toSorted()).toEqual(['at', 'base', 'esf']);
    // This one has not been kept yet when the session ends.
    await other.bringToFront();
    await insert(other, low(other, 2), 'damage control ii');
    await leave(page, app);
    await expect(page.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
    // The other tabs notice by themselves.
    await expect(other).toHaveURL(`${app.url}/`);
    await expect(bench.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
    await expect(bench.getByLabel(/^Fit als Text/)).toBeVisible();
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
    for (const left of [page, other]) {
      await left.goBack().catch(() => undefined);
      await expect(left.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
      await expect(left.getByText('Gyrostabilizer II')).toHaveCount(0);
    }
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
    // Another tab may have asked for the stock just then: it is sent to the login, and the page takes no redirect for an answer.
    problems = problems.filter((problem) => !problem.startsWith(`stopped: ${app.url}/bestand?`));
  });
}

test('what a guest began belongs to the account once it is changed there', async ({ page, app, login }) => {
  await show(page, app);
  await expect(note(page)).toHaveText(KEPT);
  expect(JSON.parse((await drafts(page))['fitsune.draft.neu']!)).toMatchObject({ guest: true, base: null });
  await login(page, ROLF);
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
  // Not changed while logged in, so it is still nobody's.
  expect(await keys(page)).toEqual(['fitsune.draft.neu']);
  await login(page, ROLF);
  await page.goto(`${app.url}/werkbank`);
  await insert(page, low(page), 'gyrostabilizer ii');
  await expect.poll(async () => (await drafts(page))['fitsune.draft.neu']).toContain('Gyrostabilizer II');
  expect((await drafts(page))['fitsune.draft.neu']).not.toContain('guest');
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
  await expect.poll(() => drafts(page)).toEqual({});
});

test('a page that the browser brings back as it was left is loaded again when the login is another one', async ({ page, app, login }) => {
  await login(page, ROLF);
  await stored(page, app);
  // Playwright turns the real cache for this off, so the event is made here.
  const back = () => page.evaluate(() => void dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.evaluate(() => void Object.assign(window, { sameLoad: true }));
  await back();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => 'sameLoad' in window)).toBe(true);
  await page.evaluate(() => localStorage.removeItem('fitsune.login'));
  await page.context().clearCookies();
  await Promise.all([page.waitForURL(`${app.url}/`), back()]);
  await expect(page.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
});

test('a second account never sees a draft of the first, also without a logout between them', async ({ page, app, login, context }) => {
  // This tab still offers the login when the first one is already in.
  const late = await tab(context, app.url);
  await login(page, ROLF);
  await show(page, app);
  await insert(page, low(page), 'gyrostabilizer ii');
  await expect(note(page)).toHaveText(KEPT);
  await page.close();
  // As if that tab had heard nothing: the form of its header, sent now.
  await late.evaluate(() => {
    const form = document.createElement('form');
    form.method = 'post';
    form.action = '/auth/login';
    document.body.append(form);
    form.submit();
  });
  await late.getByRole('button', { name: 'Tine Testpilot' }).click();
  await late.getByText('Angemeldet als Tine Testpilot').waitFor();
  await expect.poll(() => drafts(late)).toEqual({});
  await late.goto(`${app.url}/werkbank`);
  await expect(late.getByLabel(/^Fit als Text/)).toBeVisible();
  await expect(late.getByText('Gyrostabilizer II')).toHaveCount(0);
});

test('skills and implants of a pilot never reach the storage', async ({ page, app, login, eve }) => {
  eve.characters.find((c) => c.id === ROLF)!.implants = [id('High-grade Snake Alpha')];
  await login(page, ROLF);
  await page.goto(`${app.url}/crew`);
  await expect(page.getByText(/Implantate\. Stand:/).first()).toBeVisible();
  await stored(page, app);
  await page.getByRole('combobox', { name: 'Skills' }).selectOption('Rolf Testpilot');
  await expect(page.getByText(/^Skills: Rolf Testpilot, Stand .* Implantate: vom Piloten\.$/)).toBeVisible();
  await insert(page, low(page), 'gyrostabilizer ii');
  await expect(note(page)).toHaveText(KEPT);
  const all = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(all).toContain('Gyrostabilizer II');
  expect(all).not.toMatch(/Snake|Rolf|skills|90000012/i);
});

test('three command bursts hold three charges, also after a reload and in the copied text', async ({ page, app, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.url });
  await show(page, app, `[Sleipnir, Bursts]\n\n\n${'Shield Command Burst II\n'.repeat(3)}`);
  const charges = ['Shield Harmonizing Charge', 'Active Shielding Charge', 'Shield Extension Charge'];
  for (const [i, charge] of charges.entries()) {
    await press(place(page, 'High-Slots', i + 1));
    await expect(page.getByRole('heading', { name: `Munition für High-Slot ${i + 1}: Shield Command Burst II` })).toBeFocused();
    await press(page.getByRole('region', { name: /^Munition/ }).getByRole('button', { name: charge }));
  }
  await expect(note(page)).toHaveText(KEPT);
  await page.reload();
  for (const [i, charge] of charges.entries()) await expect(place(page, 'High-Slots', i + 1)).toContainText(charge);
  await tool(page, 'Fit kopieren');
  await press(page.getByRole('button', { name: 'EFT kopieren' }));
  await expect(page.getByRole('status').filter({ hasText: 'EFT ist kopiert.' })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  // The ship lets only two of them run.
  const lines = charges.map((charge, i) => `Shield Command Burst II, ${charge}${i === 2 ? ' /offline' : ''}`);
  expect(text.match(/Shield Command Burst II, .+/g)?.map((line) => line.trim())).toEqual(lines);
});

test('a fit is copied in three forms, and what is missing stands there first', async ({ page, app, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.url });
  await show(page, app, '%esf/1\nEnyo "Heiß"\n\n4x Light Neutron Blaster II :Void S !heat\n');
  await tool(page, 'Fit kopieren');
  const form = (name: string) => page.getByRole('region', { name, exact: true });
  await expect(form('EFT')).toContainText('Es fehlt: Überhitzung von Modulen.');
  await expect(form('DNA')).toContainText('Es fehlt: der Name des Fits, welche Munition geladen ist (sie liegt dann im Frachtraum), Überhitzung von Modulen.');
  await expect(form('esf/1')).toContainText('Es fehlt nichts.');
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  for (const [name, start] of [['EFT', '[Enyo, Heiß]'], ['DNA', `${id('Enyo')}:${id('Light Neutron Blaster II')};4:`], ['esf/1', '%esf/1']] as const) {
    await press(form(name).getByRole('button', { name: `${name} kopieren` }));
    await expect(page.getByRole('status').filter({ hasText: `${name} ist kopiert.` })).toBeVisible();
    expect((await clipboard()).startsWith(start), name).toBe(true);
  }
  expect(await clipboard()).toContain('!heat');
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
    document.execCommand = () => false;
  });
  await press(form('EFT').getByRole('button', { name: 'EFT kopieren' }));
  await expect(page.getByRole('status').filter({ hasText: 'Dein Browser erlaubt das Kopieren nicht. Der Text ist markiert: Kopiere ihn mit Strg+C.' })).toBeVisible();
  const field = form('EFT').getByRole('textbox');
  await expect(field).toBeFocused();
  expect(await field.evaluate((element: HTMLTextAreaElement) => element.value.slice(element.selectionStart, element.selectionEnd))).toContain('[Enyo, Heiß]');
});

test('the parts of the page that use the saved version say so while there are changes', async ({ page, app, login }) => {
  await login(page, OLGA);
  await stored(page, app);
  const warning = 'Deine letzten Änderungen sind nicht gespeichert und fehlen hier. Es gilt Version 1.';
  const says = async (there: boolean) => {
    for (const name of ['Fit als Text ändern', 'Gespeicherte Version als EFT', 'Ins Spiel schreiben']) {
      await tool(page, name);
      await expect(page.getByRole('dialog', { name }).getByText(warning)).toHaveCount(there ? 1 : 0);
      await page.keyboard.press('Escape');
    }
  };
  await says(false);
  await insert(page, low(page), 'gyrostabilizer ii');
  await says(true);
  await press(saving(page));
  await expect(message(page)).toHaveText('Gespeichert als Version 2.');
  await tool(page, 'Ins Spiel schreiben');
  await expect(dialog(page)).not.toContainText('nicht gespeichert');
  await page.keyboard.press('Escape');
  // What the server has written there is the version before.
  await page.getByRole('button', { name: 'Werkzeuge', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Fit löschen', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Gespeicherte Version als EFT' })).toHaveCount(0);
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('a fit is saved as text and names its version', async ({ page, app, login }) => {
    await login(page, OLGA);
    await page.goto(`${app.url}/fits`);
    await page.getByLabel(/^Fit als Text/).fill(GUNS);
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    await expect(page.locator('input[name=base]').first()).toHaveValue('1');
    await page.locator('summary', { hasText: 'Fit als Text ändern' }).click();
    await page.locator('#text').fill('[Hurricane, x]\nDamage Control II');
    await page.getByRole('button', { name: 'Als neue Version speichern' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Gespeichert als Version 2.' })).toBeVisible();
  });
});

test('all of it is accessible, and the bar is no higher than before', async ({ page, app, login }) => {
  const check = async (name: string) => {
    expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
    for (const button of await page.locator('.tools button, dialog button, .draft button, .export button').all()) {
      const box = await button.boundingBox();
      if (box) expect(Math.min(box.width, box.height), `${name}: ${await button.innerText()}`).toBeGreaterThanOrEqual(43.99);
    }
  };
  await show(page, app);
  await press(saving(page));
  await expect(dialog(page)).toBeVisible();
  await check('login');
  await page.keyboard.press('Escape');
  await login(page, OLGA);
  await stored(page, app);
  await insert(page, low(page), 'gyrostabilizer ii');
  await expect(note(page)).toHaveText(KEPT);
  await expect(message(page)).toHaveText('Gyrostabilizer II in Low-Slot 1 eingesetzt.');
  // From 1000 px on the buttons are a part of the head.
  const wide = page.viewportSize()!.width >= 1000;
  const { height } = (await (wide ? page.locator('.head') : tools(page)).boundingBox())!;
  expect(height).toBeLessThanOrEqual(wide ? 95 : 145);
  await page.reload();
  await expect(discard(page)).toBeVisible();
  await tool(page, 'Fit kopieren');
  await check('draft and export');
  await page.goto(`${app.url}/werkbank`);
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await expect(page.getByRole('button', { name: 'Weiterbauen' })).toBeVisible();
  await check('start');
});

test.describe('who owns a draft', () => {
  // About storage and tabs, not about the layout.
  test.skip(({ viewport }) => viewport!.width < 700);
  const NEW = 'fitsune.draft.neu';
  /** Holds the answers to this action back until it is called. */
  async function slow(page: Page, action: string): Promise<() => void> {
    let go!: () => void;
    const open = new Promise<void>((resolve) => (go = resolve));
    await page.route((url) => url.search.startsWith(`?/${action}`), async (route) => {
      const response = await route.fetch({ maxRedirects: 0 });
      await open;
      await route.fulfill({ response }).catch(() => undefined);
    });
    return go;
  }
  async function rifter(page: Page) {
    await tool(page, 'Anderen Fit oder anderes Schiff wählen');
    await page.getByLabel('Name des Schiffs').fill('rifter');
    await page.getByRole('button', { name: 'Rifter', exact: true }).click();
    await live(page);
  }
  async function nameIt(page: Page, name: string) {
    await press(saving(page));
    await dialog(page).getByRole('textbox', { name: 'Name' }).fill(name);
    await page.keyboard.press('Enter');
  }

  for (const whose of ['the account', 'a guest'] as const) {
    test(`naming and saving a fit nobody has edited leaves the waiting draft of ${whose} alone`, async ({ page, app, login }) => {
      if (whose === 'the account') await login(page, UTE);
      await show(page, app);
      await insert(page, low(page), 'gyrostabilizer ii');
      await expect(note(page)).toHaveText(KEPT);
      if (whose === 'a guest') await login(page, UTE);
      const before = await drafts(page);
      expect(before[NEW]).toContain('Gyrostabilizer II');
      if (whose === 'a guest') await page.goto(`${app.url}/werkbank`);
      await rifter(page);
      const go = await slow(page, 'create');
      await nameIt(page, 'Leer');
      // Longer than a draft waits.
      await page.waitForTimeout(700);
      expect(await drafts(page)).toEqual(before);
      go();
      await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
      await expect(note(page)).toHaveText('Gespeichert als Version 1.');
      expect(await drafts(page)).toEqual(before);
    });
  }

  test('without a login an unedited fit beside a waiting draft is not promised to stay', async ({ page, app }) => {
    await show(page, app);
    await expect(note(page)).toHaveText(KEPT);
    const before = await drafts(page);
    await rifter(page);
    await press(saving(page));
    await expect(dialog(page)).toContainText('Hier liegt noch ein anderer Entwurf, und nur einer hat Platz.');
    expect(await drafts(page)).toEqual(before);
  });

  test('a change during the first save goes along to the new fit', async ({ page, app, login }) => {
    await login(page, UTE);
    await show(page, app);
    const go = await slow(page, 'create');
    await nameIt(page, 'Langsam');
    await page.keyboard.press('Escape');
    await insert(page, low(page), 'gyrostabilizer ii');
    await expect.poll(async () => (await drafts(page))[NEW]).toContain('Gyrostabilizer II');
    go();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    await expect(low(page)).toContainText('Gyrostabilizer II');
    await expect(discard(page)).toBeVisible();
    await expect(notes(page)).toHaveCount(0);
    await expect(note(page)).toHaveText(KEPT);
    const kept = await drafts(page);
    expect(Object.keys(kept)).toEqual([`fitsune.draft.${page.url().split('/').at(-1)}`]);
    expect(JSON.parse(Object.values(kept)[0]!)).toMatchObject({ base: 1 });
    await press(saving(page));
    await expect(message(page)).toHaveText('Gespeichert als Version 2.');
    expect(await drafts(page)).toEqual({});
  });

  test('when the browser keeps no draft the page stays with a change made during the first save', async ({ page, app, login }) => {
    await login(page, UTE);
    await show(page, app);
    const go = await slow(page, 'create');
    await nameIt(page, 'Langsam');
    await page.keyboard.press('Escape');
    await page.evaluate(() => void (Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }));
    await insert(page, low(page), 'gyrostabilizer ii');
    go();
    await expect(note(page)).toHaveText('Nicht gespeichert. Dieser Browser behält keinen Entwurf.');
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(`${app.url}/werkbank`);
    await expect(low(page)).toContainText('Gyrostabilizer II');
    // The same fit gets the next version, and no second fit comes up.
    await press(saving(page));
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    await expect(note(page)).toHaveText('Gespeichert als Version 2.');
    await expect(low(page)).toContainText('Gyrostabilizer II');
  });

  for (const how of ['while the question is open', 'after Escape'] as const) {
    test(`the other draft goes ${how}, and the own state is a draft again`, async ({ page, app, login, context }) => {
      await login(page, UTE);
      const url = await stored(page, app);
      await insert(page, low(page), 'gyrostabilizer ii');
      await expect(note(page)).toHaveText(KEPT);
      const other = await tab(context, url);
      await insert(other, low(other, 2), 'damage control ii');
      const question = page.getByRole('dialog', { name: 'In einem anderen Tab geändert' });
      await expect(question).toBeVisible();
      if (how === 'after Escape') await page.keyboard.press('Escape');
      await press(saving(other));
      // Its message already tells of the draft that is back here.
      await expect(note(other)).toHaveText('Gespeichert als Version 2.');
      await expect(question).toHaveCount(0);
      await expect(message(page)).toHaveText('Der andere Entwurf ist nicht mehr da: gespeichert oder verworfen. Dein Stand hier ist wieder der Entwurf.');
      await expect(note(page)).toHaveText(KEPT);
      const [kept] = Object.values(await drafts(page));
      expect(JSON.parse(kept!)).toMatchObject({ base: 1, esf: expect.not.stringContaining('Damage Control II') });
      await press(saving(page));
      await expect(message(page)).toHaveText('Inzwischen gibt es Version 2. Deine Änderung ist als Version 3 gespeichert.');
    });
  }

  test('loading the other draft never silently keeps the own state', async ({ page, app, login, context }) => {
    await login(page, UTE);
    const url = await stored(page, app);
    await insert(page, low(page), 'gyrostabilizer ii');
    await expect(note(page)).toHaveText(KEPT);
    const other = await tab(context, url);
    await insert(other, low(other, 2), 'damage control ii');
    await expect(page.getByRole('dialog', { name: 'In einem anderen Tab geändert' })).toBeVisible();
    // Gone in this very moment: a tab hears nothing of what it does itself.
    await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('fitsune.draft.')) localStorage.removeItem(key); });
    await page.getByRole('button', { name: 'Stand aus dem anderen Tab laden' }).click();
    await expect(message(page)).toHaveText('Der andere Entwurf ist nicht mehr da: gespeichert oder verworfen. Dein Stand hier ist wieder der Entwurf.');
    await expect(note(page)).toHaveText(KEPT);
    expect(Object.values(await drafts(page))[0]).toContain('Gyrostabilizer II');
  });

  test('a draft brought back after it was thrown away still knows its version', async ({ page, app, login }) => {
    await login(page, UTE);
    const url = await stored(page, app);
    await insert(page, low(page), 'gyrostabilizer ii');
    await expect(note(page)).toHaveText(KEPT);
    await page.evaluate(async (path) => {
      await fetch(`${path}?/save`, { method: 'POST', body: new URLSearchParams({ text: '[Hurricane, x]\nDamage Control II', base: '1' }) });
    }, url);
    await page.reload();
    await press(discard(page));
    await expect(message(page)).toHaveText('Entwurf verworfen. Du siehst wieder Version 2.');
    await page.waitForTimeout(700);
    await press(undo(page));
    await expect(note(page)).toHaveText(KEPT);
    expect(JSON.parse(Object.values(await drafts(page))[0]!)).toMatchObject({ base: 1 });
    await press(saving(page));
    await expect(message(page)).toHaveText('Inzwischen gibt es Version 2. Deine Änderung ist als Version 3 gespeichert.');
  });

  test('saving on the bench replaces the text below only while nobody has typed there', async ({ page, app, login }) => {
    await login(page, UTE);
    await stored(page, app);
    await insert(page, low(page), 'gyrostabilizer ii');
    await press(saving(page));
    await expect(message(page)).toHaveText('Gespeichert als Version 2.');
    await expect(page.locator('#text')).toHaveValue(/Gyrostabilizer II/);
    await tool(page, 'Fit als Text ändern');
    await page.locator('#text').fill('[Hurricane, x]\nNanofiber Internal Structure II');
    await page.keyboard.press('Escape');
    await insert(page, low(page, 2), 'damage control ii');
    await press(saving(page));
    await expect(message(page)).toHaveText('Gespeichert als Version 3.');
    await expect(page.locator('#text')).toHaveValue('[Hurricane, x]\nNanofiber Internal Structure II');
    // It was typed when version 2 was the newest.
    await tool(page, 'Fit als Text ändern');
    await page.getByRole('button', { name: 'Als neue Version speichern' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Inzwischen gibt es Version 3. Deine Änderung ist als Version 4 gespeichert.' })).toBeVisible();
  });

  test('a late answer does not take somebody away who has left the workbench', async ({ page, app, login }) => {
    await login(page, UTE);
    await show(page, app);
    const go = await slow(page, 'create');
    await nameIt(page, 'Spät');
    await page.keyboard.press('Escape');
    await tool(page, 'Anderen Fit oder anderes Schiff wählen');
    await expect(page.getByLabel('Name des Schiffs')).toBeVisible();
    const answered = page.waitForResponse((response) => response.url().includes('?/create'));
    go();
    await answered;
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(`${app.url}/werkbank`);
    await expect(page.getByLabel('Name des Schiffs')).toBeVisible();
    // It is saved, so it is no draft any more.
    expect(await drafts(page)).toEqual({});
  });

  test('an answer after the page of the fit is gone still clears the draft up', async ({ page, app, login }) => {
    await login(page, TINE);
    await stored(page, app);
    await insert(page, low(page), 'gyrostabilizer ii');
    await expect(note(page)).toHaveText(KEPT);
    const go = await slow(page, 'save');
    await press(saving(page));
    await page.getByRole('link', { name: 'Werkbank' }).click();
    await expect(page.getByLabel('Name des Schiffs')).toBeVisible();
    go();
    await expect.poll(() => drafts(page)).toEqual({});
    await expect(page).toHaveURL(`${app.url}/werkbank`);
  });

  test('two tabs with the same fit and another base do not answer each other', async ({ page, app, login, context }) => {
    await context.addInitScript(() => {
      const { setItem } = Storage.prototype;
      Object.assign(window, { writes: 0 });
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('fitsune.draft.')) (window as unknown as { writes: number }).writes++;
        setItem.call(this, key, value);
      };
    });
    const writes = (on: Page) => on.evaluate(() => (window as unknown as { writes: number }).writes);
    await login(page, TINE);
    const url = await stored(page, app);
    const other = await tab(context, url);
    await insert(other, low(other), 'gyrostabilizer ii');
    await insert(other, low(other, 2), 'damage control ii');
    await press(saving(other));
    await expect(message(other)).toHaveText('Gespeichert als Version 2.');
    await press(undo(other));
    await expect(note(other)).toHaveText(KEPT);
    await insert(page, low(page), 'gyrostabilizer ii');
    await expect(note(page)).toHaveText(KEPT);
    const before = [await writes(page), await writes(other)];
    await page.waitForTimeout(1500);
    expect([await writes(page), await writes(other)]).toEqual(before);
    expect(before[0]).toBe(0);
    await expect(dialog(page)).toHaveCount(0);
    expect(JSON.parse(Object.values(await drafts(page))[0]!)).toMatchObject({ base: 2 });
    // An edit still asks.
    await insert(page, low(page, 3), 'damage control ii');
    await expect(other.getByRole('dialog', { name: 'In einem anderen Tab geändert' })).toBeVisible();
  });

  test('a late answer reaches the workbench that goes on with the draft', async ({ page, app, login }) => {
    await login(page, TINE);
    await show(page, app);
    const go = await slow(page, 'create');
    await nameIt(page, 'Weiter');
    await page.keyboard.press('Escape');
    await tool(page, 'Anderen Fit oder anderes Schiff wählen');
    await page.getByRole('button', { name: 'Weiterbauen' }).click();
    await expect(note(page)).toHaveText(KEPT);
    go();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    await expect(note(page)).toHaveText('Gespeichert als Version 1.');
    expect(await drafts(page)).toEqual({});
  });

  test('a late answer leaves a draft alone that has been changed since', async ({ page, app, login }) => {
    await login(page, TINE);
    await show(page, app);
    const go = await slow(page, 'create');
    await nameIt(page, 'Weiter');
    await page.keyboard.press('Escape');
    await tool(page, 'Anderen Fit oder anderes Schiff wählen');
    await page.getByRole('button', { name: 'Weiterbauen' }).click();
    await insert(page, low(page), 'gyrostabilizer ii');
    await expect(note(page)).toHaveText(KEPT);
    const before = await drafts(page);
    go();
    await page.waitForTimeout(700);
    await expect(page).toHaveURL(`${app.url}/werkbank`);
    await expect(note(page)).toHaveText(KEPT);
    expect(await drafts(page)).toEqual(before);
  });

  test('the start view stops offering a draft that has been saved', async ({ page, app, login }) => {
    await login(page, TINE);
    await show(page, app);
    const go = await slow(page, 'create');
    await nameIt(page, 'Spät');
    await page.keyboard.press('Escape');
    await tool(page, 'Anderen Fit oder anderes Schiff wählen');
    await expect(page.getByRole('button', { name: 'Weiterbauen' })).toBeVisible();
    go();
    await expect(page.getByRole('button', { name: 'Weiterbauen' })).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'Gespeichert als Version 1.' })).toBeVisible();
    expect(await drafts(page)).toEqual({});
  });

  test('each workbench goes on saving its own fit, whatever order the answers come in', async ({ page, app, login }) => {
    await login(page, TINE);
    await show(page, app);
    const go: (() => void)[] = [];
    await page.route((url) => url.search.startsWith('?/create'), async (route) => {
      const response = await route.fetch({ maxRedirects: 0 });
      await new Promise<void>((resolve) => go.push(resolve));
      await route.fulfill({ response });
    });
    await nameIt(page, 'Erster');
    await page.keyboard.press('Escape');
    await rifter(page);
    await nameIt(page, 'Zweiter');
    await page.keyboard.press('Escape');
    await expect.poll(() => go.length).toBe(2);
    // So that the second one stays here with its change.
    await page.evaluate(() => void (Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }));
    await press(low(page));
    await page.keyboard.type('damage control ii');
    await page.keyboard.press('Enter');
    await press(page.getByRole('dialog', { name: 'Diesen Fit ändern?' }).getByRole('button', { name: 'Ändern' }));
    go[1]!();
    await expect(note(page)).toHaveText('Nicht gespeichert. Dieser Browser behält keinen Entwurf.');
    const answered = page.waitForResponse((response) => response.url().includes('?/create'));
    go[0]!();
    await answered;
    await page.waitForTimeout(300);
    await press(saving(page));
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zweiter');
    await expect(low(page)).toContainText('Damage Control II');
  });

  test('without any draft the workbench waits for a late answer before another fit comes', async ({ page, app, login }) => {
    await page.addInitScript(() => void (Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }));
    await login(page, TINE);
    await show(page, app);
    const go = await slow(page, 'create');
    await nameIt(page, 'Hurricane-Fit');
    await page.keyboard.press('Escape');
    // Only here is the fit until the answer has come, so the workbench waits for it.
    await tool(page, 'Anderen Fit oder anderes Schiff wählen');
    await page.waitForTimeout(500);
    await expect(note(page)).toHaveText('Wird gespeichert …');
    go();
    await expect(page.getByLabel('Name des Schiffs')).toBeVisible();
    await page.getByLabel('Name des Schiffs').fill('rifter');
    await page.getByRole('button', { name: 'Rifter', exact: true }).click();
    await live(page);
    await expect(page).toHaveURL(`${app.url}/werkbank`);
    await expect(note(page)).toHaveText('Nicht gespeichert. Dieser Browser behält keinen Entwurf.');
    // It is still a new fit of its own.
    await nameIt(page, 'Rifter-Fit');
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rifter-Fit');
    await expect(note(page)).toHaveText('Gespeichert als Version 1.');
  });

  test('a half-typed name stays when the draft of another tab goes', async ({ page, app, login, context }) => {
    await login(page, TINE);
    await show(page, app);
    await expect(note(page)).toHaveText(KEPT);
    const other = await tab(context, `${app.url}/werkbank`);
    await expect(note(other)).toHaveText(KEPT);
    await press(saving(page));
    const name = dialog(page).getByRole('textbox', { name: 'Name' });
    await name.fill('Halb');
    await insert(other, low(other), 'gyrostabilizer ii');
    await expect(note(page)).toHaveText('Nicht gespeichert. In einem anderen Tab geändert.');
    await nameIt(other, 'Fertig');
    await other.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    await expect(note(page)).toHaveText(KEPT);
    await expect(name).toHaveValue('Halb');
  });

  test('a tab that hears too late of another draft still writes its own again', async ({ page, app, login, context }) => {
    // Holds back what the tab hears, as a busy one would.
    await page.addInitScript(() => {
      const held: StorageEvent[] = [];
      const state = Object.assign(window, { hold: false, hear: () => {
        state.hold = false;
        for (const { key, oldValue, newValue } of held.splice(0)) dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue }));
      } });
      addEventListener('storage', (event) => {
        if (!state.hold) return;
        held.push(event);
        event.stopImmediatePropagation();
      }, true);
    });
    await login(page, TINE);
    const url = await stored(page, app);
    await insert(page, low(page), 'gyrostabilizer ii');
    await expect(note(page)).toHaveText(KEPT);
    const other = await tab(context, url);
    await expect(low(other)).toContainText('Gyrostabilizer II');
    await page.evaluate(() => void Object.assign(window, { hold: true }));
    await insert(other, low(other, 2), 'damage control ii');
    await expect(note(other)).toHaveText(KEPT);
    await press(saving(other));
    await expect(note(other)).toHaveText('Gespeichert als Version 2.');
    expect(await drafts(page)).toEqual({});
    await page.evaluate(() => (window as unknown as { hear: () => void }).hear());
    await expect(message(page)).toHaveText('Der andere Entwurf ist nicht mehr da: gespeichert oder verworfen. Dein Stand hier ist wieder der Entwurf.');
    await expect(note(page)).toHaveText(KEPT);
    expect(JSON.parse(Object.values(await drafts(page))[0]!)).toMatchObject({ base: 1, esf: expect.not.stringContaining('Damage Control II') });
  });

  test('a draft that another tab has thrown away does not come back', async ({ page, app, login, context }) => {
    await login(page, TINE);
    const url = await stored(page, app);
    await insert(page, low(page), 'gyrostabilizer ii');
    await expect(note(page)).toHaveText(KEPT);
    const other = await tab(context, url);
    await press(discard(other));
    await expect(note(page)).toHaveText('Nicht gespeichert.');
    await page.waitForTimeout(700);
    expect(await drafts(page)).toEqual({});
  });

  test('a fit that is deleted takes its draft along', async ({ page, app, login }) => {
    await login(page, TINE);
    await stored(page, app);
    await insert(page, low(page), 'gyrostabilizer ii');
    await expect(note(page)).toHaveText(KEPT);
    // This one still waits to be written down.
    await insert(page, low(page, 2), 'damage control ii');
    await tool(page, 'Fit löschen');
    await dialog(page).getByRole('button', { name: 'Fit löschen' }).click();
    await page.waitForURL(`${app.url}/fits`);
    await page.waitForTimeout(700);
    expect(await drafts(page)).toEqual({});
  });
});
