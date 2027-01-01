import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect, openMenu, test, tool, withoutDraft } from './server.ts';

const FIT = '[Hurricane, Abyss]\nGyrostabilizer II\nGyrostabilizer II\n\nAbyssal Stasis Webifier\n\n425mm AutoCannon II, Hail M\n425mm AutoCannon II, Hail M\n\n\n\nHammerhead II x3';

const place = (page: Page, rack: string, number: number) =>
  page.getByRole('region', { name: rack, exact: true }).getByRole('button', { name: new RegExp(`^Platz ${number} `) });
const message = (page: Page) => page.locator('.tools [aria-live=polite] > p').first();
const dialog = (page: Page) => page.getByRole('dialog');
const row = (page: Page, label: string) => dialog(page).getByRole('listitem').filter({ hasText: label });
const button = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
const ship = (page: Page, label: string) => dialog(page).getByRole('region', { name: 'Schiff mit diesen Werten' }).locator('div').filter({ has: page.getByText(label, { exact: true }) });
const dps = async (page: Page) => (await page.getByRole('button', { name: /^DPS: / }).innerText()).replace(/\s+/g, ' ');

async function open(page: Page, app: { url: string }) {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(FIT);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByRole('button', { name: /^DPS: / })).toBeVisible();
}
async function press(target: Locator) {
  await target.focus();
  await target.page().keyboard.press('Enter');
}
async function choose(page: Page, target: Locator, entry: string) {
  await openMenu(target);
  await button(page, entry).click();
}

let problems: string[];
test.beforeEach(async ({ page }) => {
  await withoutDraft(page);
  problems = [];
  page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

test('unknown values can be set with the keyboard, and undo takes them back', async ({ page, app }) => {
  await open(page, app);
  const web = place(page, 'Mid-Slots', 1);
  await choose(page, web, 'Abyss-Werte ändern');
  await expect(dialog(page)).toContainText(/Unbekannte Werte stehen hier wie bei .+\. Was du nicht änderst, bleibt unbekannt\./);
  expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
  await dialog(page).getByRole('combobox', { name: 'Grundmodul' }).selectOption({ label: 'Stasis Webifier II' });
  await dialog(page).getByRole('combobox', { name: 'Mutaplasmid' }).selectOption({ label: 'Unstable Stasis Webifier Mutaplasmid' });

  const speed = row(page, 'Tempo');
  await speed.getByRole('textbox').fill('-65,5');
  await expect(speed).toContainText('▲ +9,2 % besser');
  const slider = speed.getByRole('slider', { name: 'Tempo, Regler' });
  await expect(slider).toHaveAttribute('aria-valuetext', '−65,5 %');
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(speed.getByRole('textbox')).toHaveValue('−66');
  await speed.getByRole('textbox').fill('-90');
  await expect(speed).toContainText('Außerhalb der Grenzen');
  // What is no number is not applied.
  await speed.getByRole('textbox').fill('viel');
  await button(page, 'Übernehmen').click();
  await expect(speed).toContainText('Bitte eine Zahl eingeben.');
  await expect(speed.getByRole('textbox')).toBeFocused();
  await speed.getByRole('textbox').fill('-65,5');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(message(page)).toHaveText('Abyssal Stasis Webifier: neue Abyss-Werte.');
  await expect(web).toBeFocused();
  await expect(page.getByText('Mit angenommenen Werten gerechnet')).toHaveCount(0);

  // The window finds the values again, and with them a mutaplasmid that could have made them.
  await choose(page, web, 'Abyss-Werte ändern');
  await expect(row(page, 'Tempo').getByRole('textbox')).toHaveValue('−65,5');
  await expect(dialog(page).getByRole('combobox', { name: 'Grundmodul' }).locator('option:checked')).toHaveText('Stasis Webifier II');
  await button(page, 'Abbrechen').click();
  await page.keyboard.press('Control+z');
  await expect(page.getByText(/Mit angenommenen Werten gerechnet/).first()).toBeAttached();
});

test('who only looks changes nothing, one value alone leaves the rest unknown, and a chosen module is known', async ({ page, app }) => {
  await open(page, app);
  const web = place(page, 'Mid-Slots', 1);
  const base = () => dialog(page).getByRole('combobox', { name: 'Grundmodul' });
  await expect(web).toContainText('gerechnet wie');
  await choose(page, web, 'Abyss-Werte ändern');
  await expect(base().locator('option:checked')).toHaveText(/^unbekannt \(wie .+\)$/);
  await button(page, 'Übernehmen').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(web).toContainText('gerechnet wie');
  await expect(page.getByRole('button', { name: /^Rückgängig/ })).toBeDisabled();

  await choose(page, web, 'Abyss-Werte ändern');
  const range = row(page, 'Reichweite').getByRole('textbox');
  await range.fill('500.000');
  await button(page, 'Übernehmen').click();
  await expect(row(page, 'Reichweite')).toContainText('Nicht eindeutig: 500 oder 500000?');
  await range.fill('10.500');
  await button(page, 'Übernehmen').click();
  await expect(web).toContainText('unbekannte Werte wie');
  await expect(page.getByText(/Mit angenommenen Werten gerechnet/).first()).toBeAttached();

  await choose(page, web, 'Abyss-Werte ändern');
  await expect(range).toHaveValue('10.500');
  await base().selectOption({ label: 'Stasis Webifier I' });
  await expect(dialog(page)).toContainText('Werte, die du nicht änderst, werden als die von Stasis Webifier I gespeichert.');
  await expect(range).toHaveValue('10.500');
  await button(page, 'Übernehmen').click();
  await expect(web).not.toContainText('unbekannte Werte');
  await expect(page.getByText('Mit angenommenen Werten gerechnet')).toHaveCount(0);
});

test('a fit with known values is copied for the game first, and with the values below', async ({ page, app, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.url });
  await open(page, app);
  const forms = () => dialog(page).getByRole('heading', { level: 3 }).allTextContents();
  const copies = async () => {
    await tool(page, 'Fit kopieren');
    await expect(dialog(page)).toBeVisible();
  };
  await copies();
  expect(await forms()).toEqual(['EFT', 'DNA', 'esf/1']);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await choose(page, place(page, 'Low-Slots', 1), 'Mutieren …');
  await button(page, 'Bestmöglich').click();
  await button(page, 'Übernehmen').click();
  await expect(message(page)).toHaveText('Gyrostabilizer II zu Abyssal Gyrostabilizer mutiert.');
  await copies();
  expect(await forms()).toEqual(['EFT fürs Spiel', 'EFT mit Abyss-Werten', 'DNA', 'esf/1']);
  const form = (name: string) => dialog(page).getByRole('region', { name, exact: true });
  await expect(form('EFT fürs Spiel')).toContainText('Es fehlt: Mutationswerte.');
  await expect(form('EFT mit Abyss-Werten')).toContainText('Es fehlt nichts.');
  const clipboard = () => page.evaluate(async () => (await navigator.clipboard.readText()).replaceAll('\r\n', '\n'));
  await form('EFT fürs Spiel').getByRole('button').click();
  await expect.poll(clipboard).toMatch(/^\[Hurricane, Abyss\]\nGyrostabilizer II\nGyrostabilizer II\n/);
  await form('EFT mit Abyss-Werten').getByRole('button').click();
  await expect.poll(clipboard).toMatch(/\n\[1\] Gyrostabilizer II\n/);
});

test('ordinary modules are mutated together, the ship follows at once, and the mutation can go again', async ({ page, app }) => {
  await open(page, app);
  const before = await dps(page);
  const gyro = place(page, 'Low-Slots', 1);
  await choose(page, gyro, 'Mutieren …');
  await button(page, 'Bestmöglich').click();
  await expect(ship(page, 'DPS')).toContainText('besser');
  const one = await ship(page, 'DPS').innerText();
  await button(page, 'alle 2 gleichen').click();
  await expect(ship(page, 'DPS')).not.toHaveText(one);
  expect(await dps(page)).toBe(before);
  await button(page, 'Grundwerte').click();
  await expect(ship(page, 'DPS')).not.toContainText('besser');
  await button(page, 'Bestmöglich').click();
  await button(page, 'Übernehmen').click();
  await expect(message(page)).toHaveText('2 × Gyrostabilizer II zu Abyssal Gyrostabilizer mutiert.');
  await expect(place(page, 'Low-Slots', 2)).toContainText('Abyssal Gyrostabilizer');
  expect(await dps(page)).not.toBe(before);

  await choose(page, gyro, 'Abyss-Werte ändern');
  await button(page, 'alle 2 gleichen').click();
  await button(page, 'Mutation entfernen').click();
  await expect(message(page)).toHaveText('Mutation entfernt, jetzt 2 × Gyrostabilizer II.');
  expect(await dps(page)).toBe(before);
});

test('drones are mutated as a stack, and what cannot be mutated does not offer it', async ({ page, app }) => {
  await open(page, app);
  await openMenu(place(page, 'High-Slots', 1));
  await expect(button(page, 'Ersetzen')).toBeVisible();
  await expect(button(page, 'Mutieren …')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await press(page.getByRole('region', { name: 'Drohnen', exact: true }).getByRole('button', { name: /3 × Hammerhead II/ }));
  await button(page, 'Mutieren …').click();
  await expect(button(page, 'nur dieses')).toHaveCount(0);
  // Without a change of the values, too.
  await button(page, 'Übernehmen').click();
  await expect(message(page)).toHaveText('3 × Hammerhead II zu Medium Mutated Drone mutiert.');
});

test('stacks are counted by their drones, and on a low screen the core values make room for the sliders', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill('[Vexor, Drohnen]\n\n\n\n\nHeavy Mutated Drone x5');
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await press(page.getByRole('region', { name: 'Drohnen', exact: true }).getByRole('button', { name: /3 × Heavy Mutated Drone/ }));
  await button(page, 'Abyss-Werte ändern').click();
  await expect(button(page, 'nur dieser Stapel')).toBeVisible();
  await expect(button(page, 'alle 5 gleichen')).toBeVisible();
  const position = () => dialog(page).locator('dl').first().evaluate((element) => getComputedStyle(element).position);
  await page.setViewportSize({ width: 780, height: 800 });
  expect(await position()).toBe('sticky');
  await page.setViewportSize({ width: 780, height: 360 });
  expect(await position()).toBe('static');
});
