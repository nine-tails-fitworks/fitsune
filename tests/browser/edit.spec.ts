import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import { expect, openMenu, test, withoutDraft } from './server.ts';

const { sde } = initEngineFromFiles();
const GUNS = '[Hurricane, Test]\n\n\n650mm Artillery Cannon II, EMP M\n650mm Artillery Cannon II, EMP M';

const bar = (page: Page) => page.getByRole('region', { name: 'Kernwerte' });
const value = async (page: Page, label: 'DPS' | 'Powergrid') => {
  // Over the limit the row says first how much is too much.
  const at = label === 'DPS' ? page.getByRole('button', { name: /^DPS: / }) : page.locator('[data-limit=powergrid] :is(button, .free)').last();
  const text = await at.innerText();
  return Number.parseFloat(text.replace('−', '-').replaceAll('.', '').replace(',', '.'));
};
const place = (page: Page, rack: string, number: number) =>
  page.getByRole('region', { name: rack, exact: true }).getByRole('button', { name: new RegExp(`^Platz ${number} `) });
const message = (page: Page) => page.locator('.tools [aria-live=polite] > p').first();
const dialog = (page: Page) => page.getByRole('dialog');
const field = (page: Page) => page.getByRole('combobox', { name: 'Suchen' });

async function open(page: Page, app: { url: string }, text: string) {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(bar(page).getByRole('button', { name: /^DPS/ })).toBeVisible();
}
/** With the keyboard, like all of these tests. */
async function press(target: Locator) {
  await target.focus();
  await target.page().keyboard.press('Enter');
}
async function find(page: Page, name: string) {
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(name);
}
async function insert(page: Page, target: Locator, name: string) {
  await press(target);
  await find(page, name);
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
}
/** Opens the menu of what is there and chooses from it. */
async function choose(page: Page, target: Locator, entry: string | RegExp) {
  await openMenu(target);
  await press(dialog(page).getByRole('button', { name: entry }).first());
}

let problems: string[];
test.beforeEach(async ({ page }) => {
  await withoutDraft(page);
  problems = [];
  page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

test('an empty place is filled with nothing but the keyboard, and the damage rises', async ({ page, app }) => {
  await open(page, app, GUNS);
  const before = await value(page, 'DPS');
  const low = place(page, 'Low-Slots', 3);
  await bar(page).getByRole('button').last().focus();
  for (let i = 0; i < 60 && !(await low.evaluate((element) => element === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(low).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Low-Slot 3: Modul einsetzen' })).toBeVisible();
  await find(page, 'gyro');
  await page.keyboard.press('ArrowDown');
  await expect(dialog(page).getByRole('option', { selected: true })).toHaveText('Gyrostabilizer I');
  await page.keyboard.press('ArrowUp');
  await expect(dialog(page).getByRole('option', { selected: true })).toHaveText('Gyrostabilizer II');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(low).toContainText('Gyrostabilizer II');
  await expect(low).toBeFocused();
  await expect(message(page)).toHaveText('Gyrostabilizer II in Low-Slot 3 eingesetzt.');
  expect(await value(page, 'DPS')).toBeGreaterThan(before);
  // The places before it are still empty.
  await expect(place(page, 'Low-Slots', 1)).toContainText('leer');
});

test('the list of steps goes back and forward several of them at once', async ({ page, app }) => {
  await open(page, app, '[Hurricane, Test]');
  const names = ['Damage Control II', 'Gyrostabilizer II', 'Nanofiber Internal Structure II'];
  for (const [i, name] of names.entries()) await insert(page, place(page, 'Low-Slots', i + 1), name);
  const back = page.getByRole('button', { name: 'Letzte Schritte zeigen' });
  const list = page.getByRole('group', { name: 'Letzte Schritte zeigen' });
  await back.focus();
  await page.keyboard.press('Enter');
  await expect(list.getByRole('listitem')).toHaveText([
    'Nanofiber Internal Structure II in Low-Slot 3 eingesetzt',
    'Gyrostabilizer II in Low-Slot 2 eingesetzt',
    'Damage Control II in Low-Slot 1 eingesetzt',
  ]);
  await expect(list).toContainText('1 Schritt rückgängig machen');
  await expect(list.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(list).toContainText('2 Schritte rückgängig machen');
  await expect(list.locator('.marked')).toHaveCount(2);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(list).toBeHidden();
  await expect(back).toBeFocused();
  await expect(message(page)).toHaveText('2 Schritte rückgängig gemacht, zurück bis vor: Gyrostabilizer II in Low-Slot 2 eingesetzt.');
  await expect(place(page, 'Low-Slots', 1)).toContainText(names[0]!);
  await expect(place(page, 'Low-Slots', 2)).not.toContainText(names[1]!);
  const forward = page.getByRole('group', { name: 'Zurückgenommene Schritte zeigen' });
  await page.getByRole('button', { name: 'Zurückgenommene Schritte zeigen' }).click();
  await expect(forward.getByRole('listitem')).toHaveText([/^Gyrostabilizer II/, /^Nanofiber/]);
  await forward.getByRole('button', { name: /^Nanofiber/ }).click();
  await expect(place(page, 'Low-Slots', 3)).toContainText(names[2]!);
  await page.getByRole('button', { name: 'Zurückgenommene Schritte zeigen' }).click();
  await expect(forward).toContainText('Nichts zurückgenommen.');
  await page.keyboard.press('Escape');
  await expect(forward).toBeHidden();
});

test('undo with the keys while the list of steps is open marks no more than there is', async ({ page, app }) => {
  await open(page, app, '[Hurricane, Test]');
  for (const [i, name] of ['Damage Control II', 'Gyrostabilizer II'].entries()) await insert(page, place(page, 'Low-Slots', i + 1), name);
  const list = page.getByRole('group', { name: 'Letzte Schritte zeigen' });
  await press(page.getByRole('button', { name: 'Letzte Schritte zeigen' }));
  await expect(list.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(list).toContainText('2 Schritte rückgängig machen');
  await page.keyboard.press('Control+z');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('1 Schritt rückgängig machen');
  await expect(list.locator('.marked')).toHaveCount(1);
  await expect(list.getByRole('button')).toHaveAttribute('tabindex', '0');
});

test('a name with a full stop stays in one piece in steps and messages', async ({ page, app }) => {
  await open(page, app, '[Hurricane, Noir. Eins]\n\n\n425mm AutoCannon II, EMP M');
  const back = page.getByRole('button', { name: 'Letzte Schritte zeigen' });
  const list = page.getByRole('group', { name: 'Letzte Schritte zeigen' });
  const seen = page.locator('.tools [aria-live=polite] > p[aria-hidden=true]');
  const rogue = "Eifyr and Co. 'Rogue' Navigation NN-603";
  await insert(page, page.getByRole('button', { name: 'Implantat hinzufügen' }), rogue);
  await expect(message(page)).toHaveText(`${rogue} eingesetzt.`);
  // In sight is only what else has happened.
  await expect(seen).toHaveCount(0);
  await press(back);
  await expect(list.getByRole('listitem')).toHaveText([`${rogue} eingesetzt`]);
  await page.keyboard.press('Escape');
  // What else has happened is still said, but it is not the name of the step.
  await insert(page, place(page, 'High-Slots', 2), '425mm autocannon ii');
  await expect(message(page)).toHaveText('425mm AutoCannon II in High-Slot 2 eingesetzt. EMP M ist geladen wie bei den anderen.');
  await expect(seen).toHaveText('EMP M ist geladen wie bei den anderen.');
  await press(back);
  await expect(list.getByRole('listitem')).toHaveText(['425mm AutoCannon II in High-Slot 2 eingesetzt', `${rogue} eingesetzt`]);
  await list.getByRole('button').last().click();
  await expect(message(page)).toHaveText(`2 Schritte rückgängig gemacht, zurück bis vor: ${rogue} eingesetzt.`);
});

test('removing can be undone and done again, by keys and by buttons', async ({ page, app }) => {
  await open(page, app, `[Hurricane, Test]\nGyrostabilizer II\n\n\n650mm Artillery Cannon II, EMP M`);
  const low = place(page, 'Low-Slots', 1);
  const before = await value(page, 'DPS');
  await choose(page, low, 'Entfernen');
  await expect(low).toContainText('leer');
  await expect(low).toBeFocused();
  await expect(message(page)).toHaveText('Gyrostabilizer II aus Low-Slot 1 entfernt.');
  expect(await value(page, 'DPS')).toBeLessThan(before);
  await place(page, 'High-Slots', 1).focus();
  for (const [key, filled] of [['Control+z', true], ['Control+y', false], ['Control+z', true], ['Control+Shift+Z', false]] as const) {
    await page.keyboard.press(key);
    await expect(low, key).toContainText(filled ? 'Gyrostabilizer II' : 'leer');
    await expect(low, key).toBeFocused();
    await expect(message(page)).toHaveText(`${filled ? 'Rückgängig gemacht' : 'Wiederholt'}: Gyrostabilizer II aus Low-Slot 1 entfernt.`);
  }
  const undo = page.getByRole('button', { name: 'Rückgängig' });
  const redo = page.getByRole('button', { name: 'Wiederholen' });
  await press(undo);
  await expect(low).toContainText('Gyrostabilizer II');
  expect(await value(page, 'DPS')).toBe(before);
  // Stays, so that it can be pressed again.
  await expect(undo).toBeFocused();
  await expect(undo).toHaveAttribute('aria-disabled', 'true');
  await press(redo);
  await expect(low).toContainText('leer');
  await expect(redo).toHaveAttribute('aria-disabled', 'true');
});

test('in a text field Ctrl+Z belongs to the text', async ({ page, app }) => {
  await open(page, app, GUNS);
  const low = place(page, 'Low-Slots', 1);
  await insert(page, low, 'gyrostabilizer ii');
  await press(place(page, 'Low-Slots', 2));
  await find(page, 'damage');
  await page.keyboard.press('Control+z');
  await expect(field(page)).not.toHaveValue('damage');
  await page.keyboard.press('Escape');
  await expect(place(page, 'Low-Slots', 2)).toBeFocused();
  await expect(low).toContainText('Gyrostabilizer II');
});

test('a module is overheated and cooled down, and only states it can have are offered', async ({ page, app }) => {
  await open(page, app, `${GUNS}\n\nMedium Core Defense Field Extender I`);
  const gun = place(page, 'High-Slots', 1);
  const before = await value(page, 'DPS');
  await openMenu(gun);
  await expect(dialog(page).getByRole('group', { name: 'Zustand' }).getByRole('button')).toHaveText(['offline', 'online', 'aktiv', 'überhitzt']);
  await expect(dialog(page).getByRole('button', { name: 'aktiv', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await press(dialog(page).getByRole('button', { name: 'überhitzt', exact: true }));
  await expect(gun).toContainText('überhitzt');
  await expect(gun).toBeFocused();
  await expect(message(page)).toHaveText('650mm Artillery Cannon II in High-Slot 1 ist jetzt überhitzt.');
  expect(await value(page, 'DPS')).toBeGreaterThan(before);
  // Choosing what is already so is no change to undo.
  await choose(page, gun, 'überhitzt');
  await expect(dialog(page)).toHaveCount(0);
  await expect(gun).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(gun).not.toContainText('überhitzt');
  await page.keyboard.press('Control+y');
  await choose(page, gun, 'aktiv');
  await expect(gun).not.toContainText('überhitzt');
  expect(await value(page, 'DPS')).toBe(before);
  await insert(page, place(page, 'Low-Slots', 1), 'gyrostabilizer ii');
  await openMenu(place(page, 'Low-Slots', 1));
  await expect(dialog(page).getByRole('group', { name: 'Zustand' }).getByRole('button')).toHaveText(['offline', 'online']);
  await page.keyboard.press('Escape');
  await openMenu(place(page, 'Rigs', 1));
  await expect(dialog(page).getByRole('group', { name: 'Zustand' })).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: /Munition|laden/ })).toHaveCount(0);
});

test('five drones are put into the bay and launched, and the last one is taken out again', async ({ page, app }) => {
  await open(page, app, '[Vexor, Test]');
  const drones = page.getByRole('region', { name: 'Drohnen', exact: true });
  const add = drones.getByRole('button', { name: 'Drohne hinzufügen' });
  await press(add);
  await find(page, 'hammerhead ii');
  await expect(page.getByRole('textbox', { name: 'Anzahl' })).toHaveValue('5');
  await page.keyboard.press('Enter');
  const stack = drones.getByRole('button', { name: /Hammerhead II/ });
  await expect(stack).toContainText('gestartet');
  await expect(stack).toBeFocused();
  await expect(message(page)).toHaveText('5 × Hammerhead II in den Drohnenhangar gelegt. 5 gestartet.');
  expect(await value(page, 'DPS')).toBeGreaterThan(100);
  await choose(page, stack, 'zurückholen');
  await expect(stack).toContainText('im Hangar');
  expect(await value(page, 'DPS')).toBe(0);
  await choose(page, stack, 'starten');
  await expect(stack).toContainText('gestartet');
  await expect(stack).toBeFocused();
  await expect(message(page)).toHaveText('5 × Hammerhead II gestartet.');
  expect(await value(page, 'DPS')).toBeGreaterThan(100);
  await choose(page, stack, 'zurückholen');
  await expect(stack).toContainText('im Hangar');
  await choose(page, stack, 'Entfernen');
  await expect(stack).toHaveCount(0);
  await expect(add).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(stack).toBeFocused();
});

test('the same change twice in a row is said twice, with the new total', async ({ page, app }) => {
  await open(page, app, '[Vexor, Test]');
  const add = page.getByRole('button', { name: 'Drohne hinzufügen' });
  await insert(page, add, 'hammerhead ii');
  await expect(message(page)).toHaveText('5 × Hammerhead II in den Drohnenhangar gelegt. 5 gestartet.');
  await insert(page, add, 'hammerhead ii');
  await expect(message(page)).toHaveText('5 × Hammerhead II in den Drohnenhangar gelegt, jetzt 10 Stück.');
  // A screen reader says what is new in the page, so the same words need a new element.
  const low = place(page, 'Low-Slots', 1);
  await insert(page, low, 'damage control ii');
  const replace = async () => {
    await choose(page, low, 'Ersetzen');
    await find(page, 'damage control ii');
    await page.keyboard.press('Enter');
    await expect(message(page)).toHaveText('Damage Control II in Low-Slot 1 eingesetzt, Damage Control II ist raus.');
  };
  await replace();
  const said = await message(page).elementHandle();
  await replace();
  expect(await said!.evaluate((element) => element.isConnected)).toBe(false);
});

test('a part of the drones is launched in one step, and docked again', async ({ page, app }) => {
  await open(page, app, '[Vexor, Test]');
  const drones = page.getByRole('region', { name: 'Drohnen', exact: true });
  await press(drones.getByRole('button', { name: 'Drohne hinzufügen' }));
  await find(page, 'hammerhead ii');
  await page.getByRole('textbox', { name: 'Anzahl' }).fill('10');
  await page.keyboard.press('Enter');
  const docked = drones.getByRole('button', { name: /Hammerhead II.*im Hangar/s });
  const launched = drones.getByRole('button', { name: /Hammerhead II.*gestartet/s });
  await expect(launched).toContainText('5 × Hammerhead II');
  await expect(docked).toContainText('5 × Hammerhead II');
  await choose(page, launched, 'zurückholen');
  await expect(docked).toContainText('10 × Hammerhead II');
  await press(docked);
  const launch = dialog(page).getByRole('textbox', { name: 'Wie viele starten?' });
  // All the pilot can control.
  await expect(launch).toHaveValue('5');
  await expect(launch).toHaveAccessibleDescription('Mehr als 5 können Schiff und Pilot jetzt nicht steuern.');
  for (const wrong of ['0', '11', 'x']) {
    await launch.fill(wrong);
    await page.keyboard.press('Enter');
    await expect(dialog(page).getByRole('alert'), wrong).toHaveText('Gib eine ganze Zahl von 1 bis 10 ein.');
    await expect(launch).toBeFocused();
    await expect(launch).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog(page).getByRole('textbox', { name: 'Anzahl' })).not.toHaveAttribute('aria-invalid');
  }
  await launch.fill('3');
  await page.keyboard.press('Enter');
  await expect(docked).toContainText('7 × Hammerhead II');
  await expect(launched).toContainText('3 × Hammerhead II');
  await expect(launched).toBeFocused();
  await expect(message(page)).toHaveText('3 × Hammerhead II gestartet.');
  await press(docked);
  await expect(launch).toHaveValue('2');
  await press(dialog(page).getByRole('button', { name: 'Starten' }));
  await expect(launched).toContainText('5 × Hammerhead II');
  await press(docked);
  await expect(launch).toHaveAccessibleDescription('Schiff und Pilot können jetzt keine weiteren steuern.');
  await page.keyboard.press('Escape');
  // The page hears a few milliseconds later that the window is closed.
  await expect(page.locator('dialog')).toHaveCount(0);

  await press(launched);
  const recall = dialog(page).getByRole('textbox', { name: 'Wie viele zurückholen?' });
  await expect(recall).toHaveValue('5');
  await recall.fill('1');
  await page.keyboard.press('Enter');
  await expect(launched).toContainText('4 × Hammerhead II');
  await expect(docked).toContainText('6 × Hammerhead II');
  await expect(docked).toBeFocused();
  await expect(message(page)).toHaveText('1 × Hammerhead II in den Hangar geholt.');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(launched).toHaveCount(0);
  await expect(docked).toContainText('10 × Hammerhead II');
});

test('undo by key goes to the stack that has changed, or to what is there instead', async ({ page, app }) => {
  // Five of them come launched, so there are two stacks of one kind.
  await open(page, app, '[Vexor, Test]\n\n\n\n\nHammerhead II x7');
  const stacks = page.getByRole('region', { name: 'Drohnen', exact: true }).getByRole('button', { name: /Hammerhead II/ });
  await press(stacks.last());
  await dialog(page).getByRole('textbox', { name: 'Anzahl' }).fill('3');
  await page.keyboard.press('Enter');
  await expect(stacks.last()).toBeFocused();
  for (const [key, count] of [['Control+z', 2], ['Control+y', 3]] as const) {
    await place(page, 'High-Slots', 1).focus();
    await page.keyboard.press(key);
    await expect(stacks).toContainText(['5 × Hammerhead II', `${count} × Hammerhead II`]);
    await expect(stacks.last(), key).toBeFocused();
  }
  // Implants that do not count are shown, but cannot be opened.
  for (const name of ['high-grade snake alpha', 'high-grade snake beta']) await insert(page, page.getByRole('button', { name: 'Implantat hinzufügen' }), name);
  await page.getByRole('combobox', { name: 'Implantate' }).selectOption('none');
  await place(page, 'High-Slots', 1).focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button', { name: 'Implantate aus dem Fit nehmen' })).toBeFocused();
});

test('a wrong number changes nothing and says why', async ({ page, app }) => {
  await open(page, app, '[Vexor, Test]\n\n\n\n\nHammerhead II x5');
  const stack = page.getByRole('region', { name: 'Drohnen', exact: true }).getByRole('button', { name: /Hammerhead II/ });
  await press(stack);
  const amount = dialog(page).getByRole('textbox', { name: 'Anzahl' });
  await expect(amount).toHaveValue('5');
  for (const wrong of ['', '0', '-1', '1,5', 'fünf', '99999999999']) {
    await amount.fill(wrong);
    await page.keyboard.press('Enter');
    await expect(dialog(page).getByRole('alert'), wrong).toHaveText('Gib eine ganze Zahl von 1 bis 4.294.967.295 ein.');
    await expect(amount).toBeFocused();
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
  }
  await amount.fill('3');
  await page.keyboard.press('Enter');
  await expect(stack).toContainText('3 × Hammerhead II');
  await expect(message(page)).toHaveText('Hammerhead II: jetzt 3 Stück.');
  // The same in the search.
  await press(page.getByRole('button', { name: 'Drohne hinzufügen' }));
  await find(page, 'hammerhead ii');
  await page.getByRole('textbox', { name: 'Anzahl' }).fill('x');
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('alert')).toContainText('Gib eine ganze Zahl');
  await page.getByRole('textbox', { name: 'Anzahl' }).fill('4');
  await page.keyboard.press('Enter');
  await expect(stack).toHaveCount(2);
  // Together with the two in the bay it would be too many.
  await press(page.getByRole('button', { name: 'Drohne hinzufügen' }));
  await find(page, 'hammerhead ii');
  await page.getByRole('textbox', { name: 'Anzahl' }).fill('4294967295');
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('alert')).toHaveText('Zusammen mit denen, die schon da sind, sind das zu viele.');
  await page.keyboard.press('Escape');
  await expect(stack).toContainText(['5 × Hammerhead II', '2 × Hammerhead II']);
});

test('too much powergrid is a negative number and a broken rule in words, and nothing is prevented', async ({ page, app }) => {
  await open(page, app, '[Rifter, Test]');
  const mid = place(page, 'Mid-Slots', 1);
  await insert(page, mid, '50mn microwarpdrive ii');
  await expect(mid).toContainText('50MN Microwarpdrive II');
  expect(await value(page, 'Powergrid')).toBeLessThan(0);
  await expect(page.getByRole('region', { name: 'Das passt noch nicht' })).toContainText('Powergrid reicht nicht');
  // In sight at the changed place too, also on a phone.
  const said = page.locator('.tools').getByText(/Das passt noch nicht: Powergrid reicht nicht: 165\sMW gebraucht, 51,3\sMW da/);
  await expect(said).toBeInViewport({ ratio: 1 });
  await expect(mid).toBeInViewport({ ratio: 1 });
  await insert(page, place(page, 'Low-Slots', 1), '1600mm steel plates ii');
  await expect(page.locator('.tools')).toContainText('Das passt noch nicht: Powergrid reicht nicht');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.tools')).not.toContainText('Das passt noch nicht');
});

test('what does not fit is there with the reason, and can be put in all the same', async ({ page, app }) => {
  await open(page, app, `[Hurricane, Test]\n\n\n${'650mm Artillery Cannon II\n'.repeat(6)}`);
  const high = place(page, 'High-Slots', 7);
  await press(high);
  await find(page, '650mm artillery cannon ii');
  await expect(dialog(page).getByRole('option').first()).toContainText('kein freier Turret-Slot');
  await field(page).fill('covert ops cloaking device ii');
  await expect(dialog(page).getByRole('option').first()).toContainText('nicht für dieses Schiff');
  await field(page).fill('gibt es nicht');
  await expect(dialog(page).getByRole('option')).toHaveCount(0);
  await expect(dialog(page)).toContainText('Nichts gefunden.');
  await page.keyboard.press('Enter');
  await field(page).fill('covert ops cloaking device ii');
  await page.keyboard.press('Enter');
  await expect(high).toContainText('Covert Ops Cloaking Device II');
  await expect(high).toContainText('passt nicht auf dieses Schiff');

  await press(page.getByRole('button', { name: 'Drohne hinzufügen' }));
  await find(page, 'ogre ii');
  await page.getByRole('textbox', { name: 'Anzahl' }).fill('1');
  await expect(dialog(page).getByRole('option').first()).toHaveText('Ogre II');
  await page.keyboard.press('Enter');
  await press(page.getByRole('button', { name: 'Drohne hinzufügen' }));
  await find(page, 'ogre ii');
  await expect(dialog(page).getByRole('option').first()).toContainText('Drohnenhangar voll');
});

test('all free slots are filled in one step from the search, and copied into from the menu', async ({ page, app }) => {
  await open(page, app, '[Hurricane, Test]\n\n\n425mm AutoCannon II, Hail M');
  await press(place(page, 'High-Slots', 7));
  await find(page, '425mm autocannon ii');
  const all = dialog(page).getByRole('checkbox', { name: 'in alle 6 freien Slots' });
  await all.focus();
  await page.keyboard.press('Space');
  await expect(all).toHaveAccessibleDescription(/Turret-Slots/);
  expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
  await page.keyboard.press('Enter');
  // Six turrets, the last slot stays free for something else.
  await expect(message(page)).toHaveText('5 × 425mm AutoCannon II in High-Slots eingesetzt. Hail M ist geladen wie bei den anderen.');
  await expect(place(page, 'High-Slots', 7)).toContainText('Hail M');
  await expect(place(page, 'High-Slots', 7)).toBeFocused();
  await expect(place(page, 'High-Slots', 6)).toContainText('leer');

  await insert(page, place(page, 'Low-Slots', 2), 'gyro');
  await choose(page, place(page, 'Low-Slots', 2), 'In die 5 freien Slots kopieren');
  await expect(message(page)).toHaveText('5 × Gyrostabilizer II in Low-Slots eingesetzt.');
  for (let slot = 1; slot <= 6; slot++) await expect(place(page, 'Low-Slots', slot)).toContainText('Gyrostabilizer II');
  await page.keyboard.press('Control+z');
  await expect(place(page, 'Low-Slots', 1)).toContainText('leer');
  // One free slot has nothing to fill.
  await press(place(page, 'High-Slots', 6));
  await expect(dialog(page).getByRole('checkbox')).toHaveCount(0);
});

test('a ship without a bay says so at the drones', async ({ page, app }) => {
  await open(page, app, '[Rifter, Test]');
  await press(page.getByRole('button', { name: 'Drohne hinzufügen' }));
  await find(page, 'hobgoblin ii');
  await expect(dialog(page).getByRole('option').first()).toContainText('kein Drohnenhangar');
});

test('replacing counts the place as free, and the charge stays', async ({ page, app }) => {
  await open(page, app, `[Hurricane, Test]\n${'Gyrostabilizer I\n'.repeat(6)}\n\n${'650mm Artillery Cannon I, EMP M\n'.repeat(6)}`);
  const gun = place(page, 'High-Slots', 6);
  await choose(page, gun, 'Ersetzen');
  await expect(page.getByRole('dialog', { name: 'High-Slot 6: 650mm Artillery Cannon I ersetzen' })).toBeVisible();
  await find(page, '650mm artillery cannon ii');
  await expect(dialog(page).getByRole('option').first()).toHaveText('650mm Artillery Cannon II');
  await page.keyboard.press('Enter');
  await expect(gun).toContainText('650mm Artillery Cannon II');
  await expect(gun).toContainText('EMP M');
  await expect(gun).toBeFocused();
  await expect(message(page)).toHaveText('650mm Artillery Cannon II in High-Slot 6 eingesetzt, 650mm Artillery Cannon I ist raus.');
  await choose(page, place(page, 'Low-Slots', 6), 'Ersetzen');
  await find(page, 'damage control ii');
  await expect(dialog(page).getByRole('option').first()).toHaveText('Damage Control II');
  await page.keyboard.press('Escape');
  await expect(place(page, 'Low-Slots', 6)).toBeFocused();
});

test('what is gone with a module is said: its charge and its mutation', async ({ page, app }) => {
  await open(page, app, GUNS);
  const gun = place(page, 'High-Slots', 1);
  await choose(page, gun, 'Ersetzen');
  await find(page, 'heavy missile launcher ii');
  await page.keyboard.press('Enter');
  await expect(message(page)).toHaveText('Heavy Missile Launcher II in High-Slot 1 eingesetzt, 650mm Artillery Cannon II ist raus. EMP M ist auch raus.');
  await choose(page, place(page, 'High-Slots', 2), 'Entfernen');
  await expect(message(page)).toHaveText('650mm Artillery Cannon II aus High-Slot 2 entfernt. EMP M ist auch raus.');

  await open(page, app, readReferenceFits().find(({ name }) => name === 'mutated-abaddon')!.text);
  const mid = place(page, 'Mid-Slots', 1);
  await choose(page, mid, 'Ersetzen');
  await find(page, '500mn microwarpdrive ii');
  await page.keyboard.press('Enter');
  const gone = 'Die mutierten Werte von 500MN Abyssal Microwarpdrive sind weg.';
  await expect(message(page)).toHaveText(`500MN Microwarpdrive II in Mid-Slot 1 eingesetzt, 500MN Abyssal Microwarpdrive ist raus. ${gone}`);
  await page.keyboard.press('Control+z');
  await choose(page, mid, 'Entfernen');
  await expect(message(page)).toHaveText(`500MN Abyssal Microwarpdrive aus Mid-Slot 1 entfernt. ${gone}`);
});

test('of two modules in one place only the chosen one is replaced or removed', async ({ page, app }) => {
  const items = ['650mm Artillery Cannon II', 'Heavy Missile Launcher II'].map((name) => ({ type_id: sde.typeByName(name)!.id, flag: 'HiSlot0', quantity: 1 }));
  await open(page, app, JSON.stringify({ name: 'doppelt', description: '', ship_type_id: sde.typeByName('Hurricane')!.id, items }));
  const both = place(page, 'High-Slots', 1);
  await expect(both).toContainText(['650mm Artillery Cannon II', 'Heavy Missile Launcher II']);
  await choose(page, both.last(), 'Ersetzen');
  await find(page, '720mm howitzer artillery ii');
  await page.keyboard.press('Enter');
  await expect(both).toContainText(['650mm Artillery Cannon II', '720mm Howitzer Artillery II']);
  await expect(both.last()).toBeFocused();
  await choose(page, both.first(), 'Entfernen');
  await expect(both).toContainText(['720mm Howitzer Artillery II']);
  await page.keyboard.press('Control+z');
  await expect(both).toContainText(['650mm Artillery Cannon II', '720mm Howitzer Artillery II']);
  await expect(both.first()).toBeFocused();
});

test('a module that another one excludes says why it is not active', async ({ page, app }) => {
  await open(page, app, '[Hurricane, Test]\n\n10MN Afterburner II');
  const mid = place(page, 'Mid-Slots', 2);
  await insert(page, mid, '50mn microwarpdrive ii');
  await expect(message(page)).toHaveText('50MN Microwarpdrive II in Mid-Slot 2 eingesetzt. Es ist nur online: Schiff erlaubt 1 × Propulsion Module aktiv.');
  await expect(mid).toContainText('online, nicht aktiv');
  await expect(mid).toContainText('Schiff erlaubt 1 × Propulsion Module aktiv');
  // Switched on, it takes the place of the other one, in one step.
  await choose(page, mid, 'aktiv');
  await expect(message(page)).toHaveText('50MN Microwarpdrive II in Mid-Slot 2 ist jetzt aktiv. Dafür ist 10MN Afterburner II nur noch online: Es läuft nur ein Antrieb.');
  await expect(place(page, 'Mid-Slots', 1)).toContainText('online, nicht aktiv');
  await page.keyboard.press('Control+z');
  await expect(place(page, 'Mid-Slots', 1)).not.toContainText('online');
  await expect(mid).toContainText('online, nicht aktiv');
  await insert(page, place(page, 'High-Slots', 1), 'prototype cloaking device i');
  await expect(message(page)).toHaveText('Prototype Cloaking Device I in High-Slot 1 eingesetzt. Es ist online, aber noch nicht aktiv.');
});

test('a command burst that has been held back is offered as soon as one more may run', async ({ page, app }) => {
  const burst = 'Shield Command Burst II';
  await open(page, app, `[Claymore, Test]\n\n\n${burst}\n${burst}`);
  const third = place(page, 'High-Slots', 3);
  await insert(page, third, burst);
  await expect(message(page)).toHaveText(`${burst} in High-Slot 3 eingesetzt. Es ist offline: Schiff erlaubt 2 × Command Burst online.`);
  await expect(third).toContainText('Schiff erlaubt 2 × Command Burst online');
  const hints = page.getByRole('region', { name: 'Hinweise der Füchsin' });
  await expect(hints).not.toContainText('dürfte jetzt');
  await insert(page, place(page, 'Rigs', 1), 'medium command processor i');
  await expect(third).toContainText('offline');
  await expect(hints).toContainText(`${burst} in High-Slot 3 läuft nicht, dürfte jetzt aber.`);
  await hints.getByRole('button', { name: 'Einschalten', exact: true }).click();
  await expect(message(page)).toHaveText(`${burst} in High-Slot 3 ist jetzt aktiv.`);
  await expect(third).not.toContainText('offline');
  await expect(hints).not.toContainText('dürfte jetzt');
  // The button is gone with its hint. What it has switched has the focus.
  await expect(third).toBeFocused();
});

test('what another module has held back is offered when that one is gone', async ({ page, app }) => {
  const burst = 'Shield Command Burst II';
  await open(page, app, `[Drake, Test]\n\n\n${burst}\n${burst}`);
  const hints = page.getByRole('region', { name: 'Hinweise der Füchsin' });
  await expect(hints).not.toContainText('dürfte jetzt');
  await choose(page, place(page, 'High-Slots', 1), 'Entfernen');
  await expect(hints).toContainText(`${burst} in High-Slot 2 läuft nicht, dürfte jetzt aber.`);
  await page.keyboard.press('Control+z');
  await expect(hints).not.toContainText('dürfte jetzt');
});

test('a message says what a new module does not do like the others', async ({ page, app }) => {
  const burst = 'Shield Command Burst II';
  await open(page, app, `[Drake, Test]\n\n\n${burst}`);
  await choose(page, place(page, 'High-Slots', 1), 'In die 6 freien Slots kopieren');
  await expect(message(page)).toHaveText(`6 × ${burst} in High-Slots eingesetzt. Davon laufen 6 nicht: Schiff erlaubt 1 × Command Burst online.`);

  await open(page, app, '%esf/1\nHurricane "x"\n\n\n425mm AutoCannon II :EMP M !heat\n425mm AutoCannon II :Hail M\n');
  await insert(page, place(page, 'High-Slots', 3), '425mm autocannon ii');
  await expect(message(page)).toHaveText('425mm AutoCannon II in High-Slot 3 eingesetzt. EMP M ist geladen wie in High-Slot 1.');

  await choose(page, place(page, 'High-Slots', 1), 'Ersetzen');
  await find(page, 'salvager i');
  await page.keyboard.press('Enter');
  await expect(message(page)).toContainText('Salvager I lässt sich nicht überhitzen und ist nur aktiv.');
});

test('fighters are launched into a tube and called back', async ({ page, app }) => {
  await open(page, app, '[Thanatos, Test]');
  const bay = page.getByRole('region', { name: 'Fighter im Hangar', exact: true });
  await press(bay.getByRole('button', { name: 'Fighter hinzufügen' }));
  await find(page, 'firbolg ii');
  await page.getByRole('textbox', { name: 'Anzahl' }).fill('9');
  await page.keyboard.press('Enter');
  const stack = bay.getByRole('button', { name: /Firbolg II/ });
  await expect(message(page)).toHaveText('9 × Firbolg II in den Fighter-Hangar gelegt. 9 gestartet.');
  await expect(place(page, 'Fighter-Startrohre', 1)).toContainText('6 × Firbolg II');
  await expect(place(page, 'Fighter-Startrohre', 2)).toContainText('3 × Firbolg II');
  expect(await value(page, 'DPS')).toBeGreaterThan(100);
  await choose(page, place(page, 'Fighter-Startrohre', 2), 'zurückholen');
  await choose(page, place(page, 'Fighter-Startrohre', 1), 'zurückholen');
  await expect(stack).toContainText('9 × Firbolg II');
  expect(await value(page, 'DPS')).toBe(0);
  await press(stack);
  await expect(dialog(page).getByRole('group', { name: 'Zustand' })).toHaveCount(0);
  await press(dialog(page).getByRole('button', { name: /^Startrohr 2/ }));
  const tube = place(page, 'Fighter-Startrohre', 2);
  await expect(tube).toContainText('6 × Firbolg II');
  await expect(tube).toBeFocused();
  await expect(message(page)).toHaveText('6 × Firbolg II aus Startrohr 2 gestartet.');
  await expect(stack).toContainText('3 × Firbolg II');
  expect(await value(page, 'DPS')).toBeGreaterThan(100);
  // An empty tube offers what is in the bay.
  await openMenu(place(page, 'Fighter-Startrohre', 1));
  await press(dialog(page).getByRole('button', { name: /Firbolg II/ }));
  await expect(place(page, 'Fighter-Startrohre', 1)).toContainText('3 × Firbolg II');
  await expect(stack).toHaveCount(0);
  await expect(place(page, 'Fighter-Startrohre', 3)).toHaveText(/leer\s*starten/);
  // With an empty bay it searches, and what is chosen starts at once.
  await insert(page, place(page, 'Fighter-Startrohre', 3), 'templar ii');
  await expect(place(page, 'Fighter-Startrohre', 3)).toContainText('6 × Templar II');
  await choose(page, tube, 'zurückholen');
  await expect(tube).toContainText('leer');
  await expect(tube).toBeFocused();
  await expect(stack).toContainText('6 × Firbolg II');
  await expect(message(page)).toHaveText('6 × Firbolg II aus Startrohr 2 in den Hangar geholt.');
});

test('implants, boosters, cargo and mode are changed at their places', async ({ page, app }) => {
  await open(page, app, '[Svipul, Test]');
  const hold = (name: string) => page.getByRole('region', { name, exact: true });
  await insert(page, page.getByRole('button', { name: 'Implantat hinzufügen' }), "eifyr and co. 'gunslinger' small projectile");
  await insert(page, page.getByRole('button', { name: 'Implantat hinzufügen' }), 'low-grade snake alpha');
  await expect(hold('Implantate').getByRole('button', { name: /Snake Alpha/ })).toBeFocused();
  await insert(page, page.getByRole('button', { name: 'Implantat hinzufügen' }), 'high-grade snake alpha');
  await expect(message(page)).toHaveText('High-grade Snake Alpha eingesetzt, Low-grade Snake Alpha ist raus.');
  await insert(page, page.getByRole('button', { name: 'Booster hinzufügen' }), 'standard blue pill booster');
  await expect(hold('Booster').getByRole('button', { name: /Blue Pill/ })).toBeFocused();
  await press(page.getByRole('button', { name: 'Fracht hinzufügen' }));
  await find(page, 'emp s');
  await expect(dialog(page).getByRole('option').first()).toHaveText('EMP S');
  await page.getByRole('textbox', { name: 'Anzahl' }).fill('2000');
  await page.keyboard.press('Enter');
  await expect(hold('Fracht')).toContainText('2.000 × EMP S');
  await expect(message(page)).toHaveText('2.000 × EMP S in die Fracht gelegt.');
  await press(hold('Fracht').getByRole('button', { name: /EMP S/ }));
  await expect(dialog(page).getByRole('group', { name: 'Zustand' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  const mode = page.getByRole('combobox', { name: 'Modus' });
  const ehp = () => page.getByRole('button', { name: /^EHP: / }).innerText();
  await mode.selectOption('Svipul Defense Mode');
  const defended = await ehp();
  await mode.focus();
  await mode.selectOption('Svipul Propulsion Mode');
  await expect(message(page)).toHaveText('Modus: Svipul Propulsion Mode.');
  await expect(mode).toBeFocused();
  expect(await ehp()).not.toBe(defended);
  await mode.focus();
  await page.keyboard.press('Control+z');
  await expect(mode.locator('option:checked')).toHaveText('Svipul Defense Mode');
  expect(await ehp()).toBe(defended);
});

test('with other implants than those of the fit the page says that these do not count', async ({ page, app }) => {
  await open(page, app, '[Rifter, Test]');
  const implants = page.getByRole('region', { name: 'Implantate', exact: true });
  await insert(page, page.getByRole('button', { name: 'Implantat hinzufügen' }), 'high-grade snake alpha');
  await page.getByRole('combobox', { name: 'Implantate' }).selectOption('none');
  await expect(implants).toContainText('Gerade zählen keine Implantate. Die im Fit kannst du erst ändern, wenn sie zählen.');
  await expect(implants.getByRole('button')).toHaveText(['Implantate aus dem Fit nehmen']);
  await press(implants.getByRole('button'));
  await expect(implants).toContainText('High-grade Snake Alpha');
  await expect(page.getByRole('button', { name: 'Implantat hinzufügen' })).toBeFocused();
});

test('a fit with as many parts as possible takes no more, and says so', async ({ page, app }) => {
  const items = sde.typesInCategory(8).filter(({ published }) => published).slice(0, 512).map(({ id }) => ({ type_id: id, flag: 'Cargo', quantity: 1 }));
  await open(page, app, JSON.stringify({ name: 'voll', description: '', ship_type_id: 587, items }));
  await press(place(page, 'Low-Slots', 1));
  await find(page, 'damage control ii');
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('alert')).toHaveText('Der Fit ist voll: Mehr als 512 Teile gehen nicht. Entferne erst etwas.');
  await page.keyboard.press('Escape');
  await expect(place(page, 'Low-Slots', 1)).toContainText('leer');
});

test('a change that cannot be calculated leaves the fit as it was, and says so', async ({ page, app }) => {
  await open(page, app, '[Rifter, Test]');
  const mid = place(page, 'Mid-Slots', 1);
  await insert(page, mid, '1mn afterburner ii');
  await page.keyboard.press('Control+z');
  // Only the words about a broken rule ask for numbers in this way.
  await page.evaluate(() => {
    const { toLocaleString } = Number.prototype;
    Number.prototype.toLocaleString = function (language, options) {
      if (options?.signDisplay) return toLocaleString.call(this, language, options);
      throw new Error('broken on purpose');
    };
    Object.assign(window, { repair: () => (Number.prototype.toLocaleString = toLocaleString) });
  });
  await press(mid);
  await find(page, '50mn microwarpdrive ii');
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('alert')).toHaveText('Das hat nicht geklappt. Der Fit ist wie vorher.');
  await page.keyboard.press('Escape');
  await expect(mid).toContainText('leer');
  expect(problems.splice(0)).toEqual([expect.stringContaining('broken on purpose')]);
  await page.evaluate(() => (window as unknown as { repair: () => void }).repair());
  // It is no step, and what was undone before can still be done again.
  await expect(page.getByRole('button', { name: 'Rückgängig' })).toHaveAttribute('aria-disabled', 'true');
  await mid.focus();
  await page.keyboard.press('Control+y');
  await expect(mid).toContainText('1MN Afterburner II');
});

test('search, menu and board are accessible and fit the screen', async ({ page, app }) => {
  await open(page, app, '[Thanatos, Test]\nDamage Control II\n\n\n\n\nHammerhead II x5\n\nFirbolg II x27\n\nEMP S x10');
  const check = async (name: string) => {
    expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
    const inside = await dialog(page).count();
    for (const target of await page.locator(`${inside ? 'dialog' : 'main'} :is(button, select, summary, input:not([type=checkbox]), label:has([type=checkbox]), [role=option]):visible`).all()) {
      const { width, height } = (await target.boundingBox())!;
      expect.soft(Math.min(width, height), `${name}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
    }
    if (inside) expect((await dialog(page).boundingBox())!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  };
  await check('board');
  await press(place(page, 'Low-Slots', 2));
  await expect(field(page)).toHaveAttribute('aria-expanded', 'true');
  await check('search without words');
  await find(page, 'e');
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowDown');
  const active = dialog(page).getByRole('option', { selected: true });
  expect(await field(page).getAttribute('aria-activedescendant')).toBe(await active.getAttribute('id'));
  await expect(active).toBeInViewport({ ratio: 1 });
  await check('search');
  await field(page).fill('gibt es nicht');
  await expect(field(page)).toHaveAttribute('aria-expanded', 'false');
  await check('nothing found');
  await page.keyboard.press('Escape');
  for (const [name, target] of [
    ['module', place(page, 'Low-Slots', 1)],
    ['drones', page.getByRole('button', { name: /^(?!Alternativen).*Hammerhead II/ })],
    ['fighters', page.getByRole('region', { name: 'Fighter im Hangar', exact: true }).getByRole('button', { name: /Firbolg II/ })],
  ] as const) {
    await press(target);
    await check(name);
    await page.keyboard.press('Escape');
    await expect(target).toBeFocused();
  }
});

test('the core values are new in less than 100 ms, as the median of 20 changes', async ({ page, app }, info) => {
  await open(page, app, `[Hurricane, Test]\n${'Gyrostabilizer II\n'.repeat(5)}\n10MN Afterburner II\n\n${'650mm Artillery Cannon II, EMP M\n'.repeat(6)}`);
  const low = place(page, 'Low-Slots', 6);
  const core = page.locator('.core');
  // A slow browser may write the numbers in several steps, so a change is done when all of them are there.
  const settled = async (not = '') => {
    let last = not;
    await expect.poll(async () => {
      const before = last;
      last = (await core.textContent())!;
      return last !== not && last === before;
    }, { intervals: [500] }).toBe(true);
    return last;
  };
  const without = await settled();
  await insert(page, low, 'gyrostabilizer ii');
  const filled = await settled(without);
  await choose(page, low, 'Entfernen');
  await expect.poll(() => core.textContent()).toBe(without);
  await page.evaluate(() => {
    const times: number[] = [];
    const measured = { times, wanted: '' };
    const core = document.querySelector('.core')!;
    let pressed = 0;
    addEventListener('keydown', () => (pressed = performance.now()), true);
    // A task after the next frame: the new numbers are on the screen then.
    new MutationObserver(() => {
      if (core.textContent !== measured.wanted) return;
      const from = pressed;
      measured.wanted = '';
      requestAnimationFrame(() => setTimeout(() => times.push(performance.now() - from)));
    }).observe(core, { subtree: true, characterData: true, childList: true });
    Object.assign(window, { measured });
  });
  type Measured = { measured: { times: number[]; wanted: string } };
  const times = () => page.evaluate(() => (window as unknown as Measured).measured.times);
  const want = (text: string) => page.evaluate((wanted) => void ((window as unknown as Measured).measured.wanted = wanted), text);
  for (let i = 0; i < 10; i++) {
    await want(filled);
    await insert(page, low, 'gyrostabilizer ii');
    await expect.poll(async () => (await times()).length).toBe(2 * i + 1);
    await want(without);
    await choose(page, low, 'Entfernen');
    await expect.poll(async () => (await times()).length).toBe(2 * i + 2);
  }
  const sorted = (await times()).sort((a, b) => a - b);
  const median = (sorted[9]! + sorted[10]!) / 2;
  info.annotations.push({ type: 'median', description: `${median.toFixed(1)} ms, longest ${sorted.at(-1)!.toFixed(1)} ms` });
  console.log(`${info.project.name}: median ${median.toFixed(1)} ms, longest ${sorted.at(-1)!.toFixed(1)} ms`);
  // The computers of GitHub are shared: the same code took 90 ms there once and 130 ms the next time.
  expect(median).toBeLessThan(process.env.CI ? 200 : 100);
});
