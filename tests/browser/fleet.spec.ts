import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { HUBS } from '../../src/lib/market/places.ts';
import type { FakeEve } from '../../tools/fake-eve/server.ts';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import { CARACAL, CLAYMORE, GUARDIAN, HUGINN, SCIMITAR } from '../fleet-fits.ts';
import { expect, forgetPrices, test } from './server.ts';
import { within } from '../limit.ts';

const { sde } = initEngineFromFiles();
const FLEET_PILOT = 90000043;
const OTHER_PILOT = 90000042;
const region = (page: Page, name: string | RegExp) => page.getByRole('region', { name, exact: true });
const values = (page: Page) => region(page, 'Was die Flotte kann');
const row = (page: Page, name: string) => values(page).getByRole('row', { name: new RegExp(`^${name}`) });
const count = (page: Page, name: string) => page.getByRole('textbox', { name: `Anzahl von ${name}`, exact: true });
const KEY = 'fitsune.draft.flotte';

async function add(page: Page, text: string) {
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Dazunehmen' }).click();
  await expect(page.getByText(/ ist dabei\.$/)).toBeVisible();
  await expect(page.getByLabel(/^Fit als Text/)).toHaveValue('');
}
async function open(page: Page, app: { url: string }, ...texts: string[]) {
  await page.goto(`${app.url}/flotte`);
  for (const text of texts) await add(page, text);
}
const accessible = async (page: Page, name: string) => {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
  for (const target of await page.locator('main :is(button, summary, select, textarea, input:not([type=checkbox])):visible, main label:has([type=checkbox]):visible').all()) {
    const { width, height } = (await target.boundingBox())!;
    expect.soft(Math.min(width, height), `${name}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
  }
};
function newPilots(eve: FakeEve) {
  for (const [id, name] of [[FLEET_PILOT, 'Finn Testpilot'], [OTHER_PILOT, 'Gela Testpilot']] as const) {
    if (!eve.characters.some((character) => character.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}` });
  }
}
/** Stores a fit with tags, like the forms of the fittings do. */
async function store(page: Page, app: { url: string }, text: string, tags: string) {
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await page.evaluate(async (tags) => {
    const name = document.querySelector('h1')!.textContent!;
    await fetch('?/details', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ name, note: '', tags }) });
  }, tags);
}

test('without a login: pasted fits, counts by keyboard, both profiles, and what is not calculated', async ({ page, app }) => {
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('images.evetech.net') && !m.text().includes('ERR_FAILED') && problems.push(m.text()));
  await page.goto(app.url);
  await page.getByRole('navigation').getByRole('link', { name: 'Flotte' }).click();
  await expect(region(page, 'Nicht berechnet').getByRole('listitem')).toHaveCount(8);
  await accessible(page, 'empty');
  for (const text of [CARACAL, CLAYMORE, SCIMITAR]) await add(page, text);
  await expect(values(page).getByRole('columnheader')).toHaveText(['Wert', 'alle IV', 'alle V']);
  await expect(row(page, 'EHP, höchste')).toContainText(/EHP/);
  await expect(region(page, 'Boosts')).toContainText('Caracal');
  await expect(region(page, 'Boosts')).toContainText('ohne 27.110, mit 34.750 EHP');
  await expect(region(page, 'Boosts')).toContainText('Radius 65,8 km');
  await expect(region(page, 'Schiffe')).toContainText('alle V: 122 DPS · 34.750 EHP');
  const logistics = region(page, 'Logistik');
  await expect(logistics).toContainText('voll bis 32,2 km, halb bei 80,2 km (geschätzt)');
  await expect(logistics.getByRole('row', { name: /^Caracal/ })).toContainText('340 HP/s roh');
  await expect(logistics.getByRole('row', { name: /^Scimitar/ })).toContainText('0 HP/s roh');

  const dps = async () => Number((await row(page, 'DPS, alle Schiffe').getByRole('cell').last().innerText()).replace(/[^\d]/g, ''));
  const one = await dps();
  expect(one).toBeGreaterThan(0);
  await count(page, 'Caracal').focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('10');
  await page.keyboard.press('Enter');
  await expect(page.getByText('12 Schiffe, 3 verschiedene Fits')).toBeVisible();
  await expect.poll(dps).toBeGreaterThan(one * 9.9);
  await expect(count(page, 'Caracal')).toBeFocused();
  // Too many together, and nonsense: the number before stays.
  for (const wrong of ['255', '0', '1,5', 'x']) {
    await count(page, 'Caracal').fill(wrong);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'höchstens 256 Schiffe' })).toBeVisible();
    await expect(count(page, 'Caracal')).toHaveValue('10');
  }
  await count(page, 'Caracal').fill('9');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: '256' })).toHaveCount(0);

  await page.getByLabel(/^Fit als Text/).fill('[Gibt es nicht, x]');
  await page.getByRole('button', { name: 'Dazunehmen' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Unbekanntes Teil: Gibt es nicht' })).toBeVisible();
  await page.getByRole('button', { name: 'Claymore entfernen' }).click();
  await expect(region(page, 'Boosts')).toContainText('Kein Schiff der Flotte gibt Boosts.');
  await expect(page.getByRole('heading', { name: 'Schiffe' })).toBeFocused();
  await expect(page.locator('main')).not.toContainText(/gewinn|besieg/i);
  await accessible(page, 'fleet');
  expect(problems).toEqual([]);
});

const SHOTS = process.env['SHOTS'];
async function shoot(page: Page, name: string, phone: boolean) {
  if (!SHOTS) return;
  const before = page.viewportSize()!;
  await page.setViewportSize(phone ? { width: 360, height: 800 } : { width: 1366, height: 650 });
  await region(page, 'Logistik').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/${name}-${phone ? 360 : 1366}.png` });
  await page.setViewportSize(before);
}

test('the table of the logistics is sorted by each column, and with many ships it is filtered', async ({ page, app }, { project }) => {
  test.setTimeout(60_000);
  await open(page, app, CARACAL, CLAYMORE, SCIMITAR);
  const table = region(page, 'Logistik').getByRole('table');
  const names = () => table.locator('tbody th').evaluateAll((all) => all.map((one) => one.firstChild!.textContent!.trim()));
  const numbers = async () => (await table.locator('tbody td:last-child b').allInnerTexts()).map((text) => Number(text.replace(/\D/g, '')));
  await expect(table.locator('tbody tr')).toHaveCount(3);
  // Few rows need no filter.
  await expect(table.getByRole('button', { name: /filtern/ })).toHaveCount(0);
  const five = table.getByRole('columnheader', { name: /^alle V/ });
  await five.getByRole('button').click();
  await expect(five).toHaveAttribute('aria-sort', 'descending');
  const down = await numbers();
  expect(down).toEqual(down.toSorted((a, b) => b - a));
  await five.getByRole('button').press('Enter');
  await expect(five).toHaveAttribute('aria-sort', 'ascending');
  expect(await numbers()).toEqual(down.toReversed());
  await table.getByRole('button', { name: 'Repariertes Schiff' }).click();
  expect(await names()).toEqual(['Caracal', 'Claymore', 'Scimitar']);
  await accessible(page, 'sorted');
  await shoot(page, 'flotte-sortiert', project.name === 'phone');

  for (let i = 0; i < 9; i++) await add(page, `[Caracal, Nummer ${i}]\n\n${i % 2 ? 'Large Shield Extender II' : 'Multispectrum Shield Hardener II'}`);
  await expect(table.locator('tbody tr')).toHaveCount(12);
  await table.getByRole('button', { name: 'Repariertes Schiff filtern' }).click();
  await expect(page.getByRole('textbox', { name: 'enthält' })).toBeFocused();
  await page.keyboard.type('nummer');
  await expect(table.locator('tbody tr')).toHaveCount(9);
  await expect(table.getByRole('status')).toHaveText('9 von 12');
  if (project.name === 'phone') {
    const [inner, outer] = [(await table.boundingBox())!, (await region(page, 'Logistik').boundingBox())!];
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width - 12);
  }
  await accessible(page, 'filtered');
  await shoot(page, 'flotte-gefiltert', project.name === 'phone');
  await page.keyboard.press('Escape');
  await table.getByRole('button', { name: 'Alle zeigen' }).click();
  await expect(table.locator('tbody tr')).toHaveCount(12);
  await table.getByRole('button', { name: 'alle V filtern' }).click();
  await page.getByRole('textbox', { name: 'von', exact: true }).fill('1');
  await expect(table.locator('tbody tr')).toHaveCount(11);
  await page.getByRole('textbox', { name: 'bis', exact: true }).fill('0,5');
  await expect(table.getByRole('status')).toHaveText('0 von 12. Bei alle V ist „von“ größer als „bis“.');
  await page.getByRole('textbox', { name: 'bis', exact: true }).fill('');
  await page.getByRole('textbox', { name: 'von', exact: true }).fill('viel');
  await expect(page.getByRole('textbox', { name: 'von', exact: true })).toHaveAccessibleDescription('Das ist keine Zahl und filtert nichts.');
});

test('the ammunition of a ship is changed in the fleet, which keeps it and counts anew', async ({ page, app }) => {
  await open(page, app, '[Hurricane, Cane]\n\n\n425mm AutoCannon II, EMP M\n425mm AutoCannon II, EMP M\n425mm AutoCannon II', CLAYMORE, GUARDIAN);
  const ship = region(page, 'Schiffe').getByRole('listitem').filter({ hasText: 'Cane' });
  const dps = async () => Number((await row(page, 'DPS, alle Schiffe').getByRole('cell').last().innerText()).replace(/[^\d]/g, ''));
  const before = await dps();
  const summary = ship.getByText('Munition von Cane (Hurricane): EMP M, leer');
  await summary.click();
  await expect(ship).toContainText('Das ändert nur diese Flotte.');
  const ammo = (name: string) => ship.getByRole('combobox', { name: `${name} von Cane (Hurricane)`, exact: true });
  await expect(ammo('High-Slot 3: 425mm AutoCannon II')).toHaveValue('');
  // No charge of another size.
  await expect(ammo('2 × 425mm AutoCannon II').getByRole('option', { name: 'EMP L', exact: true })).toHaveCount(0);
  await accessible(page, 'ammo');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/fleet-ammo-${test.info().project.name}.png`, fullPage: true });

  await ammo('High-Slot 3: 425mm AutoCannon II').selectOption('EMP M');
  await expect(page.getByText('EMP M in High-Slot 3: 425mm AutoCannon II geladen.')).toBeAttached();
  await expect.poll(dps).toBeGreaterThan(before * 1.4);
  // All three are one group now.
  await expect(ship.locator('summary')).toBeFocused();
  const three = await dps();
  await ammo('3 × 425mm AutoCannon II').focus();
  await ammo('3 × 425mm AutoCannon II').selectOption('Hail M');
  await expect.poll(dps).toBeGreaterThan(three);
  await expect(ammo('3 × 425mm AutoCannon II')).toBeFocused();
  const hail = await dps();

  await page.reload();
  await expect(ship.locator('summary')).toContainText('Hail M');
  await expect.poll(dps).toBe(hail);
  // A burst gives something else with another charge.
  const boosts = region(page, 'Boosts');
  const old = await boosts.innerText();
  const claymore = region(page, 'Schiffe').getByRole('listitem').filter({ hasText: 'Claymore' });
  await claymore.locator('summary').click();
  await claymore.getByRole('combobox', { name: /^High-Slot 1: Shield Command Burst II/ }).selectOption('');
  await expect.poll(() => boosts.innerText()).not.toBe(old);
});

test('webs count against a fit only, and the role says who does the damage', async ({ page, app }) => {
  await open(page, app, CARACAL, HUGINN);
  await expect(page.getByRole('combobox', { name: 'Rolle von Caracal' })).toHaveValue('damage');
  await expect(page.getByRole('combobox', { name: 'Rolle von Huginn' })).toHaveValue('other');
  await page.getByRole('combobox', { name: 'Rolle von Huginn' }).selectOption('Tackle');
  await expect(row(page, 'davon Tackle \\(1\\)')).toBeVisible();
  const damage = region(page, 'Schaden gegen ein Ziel');
  await expect(damage.getByRole('img', { name: /^Kurve: DPS über Abstand/ })).toBeVisible();
  await expect(damage.getByRole('checkbox')).toHaveCount(0);
  await damage.getByRole('combobox', { name: 'Ziel', exact: true }).selectOption('Ein Fit');
  await damage.getByLabel('Fit des Ziels als Text').fill('[Vagabond, x]\n\n50MN Microwarpdrive II');
  await damage.getByRole('button', { name: 'Als Ziel nehmen' }).click();
  const arrives = async () => Number((await damage.locator('.arrives').innerText()).replace(/[^\d]/g, ''));
  await expect(damage.getByRole('checkbox', { name: /^Webs und Target Painter/ })).toBeVisible();
  const before = await arrives();
  await damage.getByRole('checkbox', { name: /^Webs und Target Painter/ }).check();
  await expect.poll(arrives).toBeGreaterThan(before);
  await expect(damage).toContainText('Alle schießen gleichzeitig auf dasselbe Ziel');
  await accessible(page, 'webs');
});

test('what is so with IV only, what is left out, and a distance too far are said', async ({ page, app }) => {
  // With all IV a pilot controls four of the five drones.
  await open(page, app, '[Vexor, Vexor]\n\n\n\n\nHammerhead I x5');
  await expect(values(page)).toContainText('Nur in der Spalte „alle IV“: Regelverstöße, so fliegt es im Spiel nicht: Vexor.');
  await page.getByRole('button', { name: 'Vexor entfernen' }).click();
  await add(page, '[Rodiva, Rodiva]\n\n\nHeavy Mutadaptive Remote Armor Repairer II');
  await add(page, '[Oneiros, Oneiros]\n\nRemote Sensor Booster II\n\nMedium Ancillary Remote Armor Repairer, Nanite Repair Paste\nMedium Remote Hull Repairer II');
  const logistics = region(page, 'Logistik');
  for (const text of ['Voll hochgefahren gerechnet, am Anfang ist es weniger: Rodiva.', 'Ohne die Pausen zum Nachladen gerechnet: Oneiros.', 'Reparatur der Hülle zählt in diesen Zahlen nicht. Sie haben: Oneiros.']) {
    await expect(logistics).toContainText(text);
  }
  await expect(values(page)).toContainText('Remote Tracking Computer) zählt nicht mit. Sie haben: Oneiros.');
  // A distance chosen for another fleet or in the workbench.
  await add(page, '[Raven, Raven]\n\n\nCruise Missile Launcher II, Scourge Fury Cruise Missile');
  const damage = region(page, 'Schaden gegen ein Ziel');
  await damage.getByRole('slider', { name: /^Abstand/ }).focus();
  await page.keyboard.press('End');
  await expect(damage).not.toContainText('Du hast');
  await page.getByRole('button', { name: 'Raven entfernen' }).click();
  await add(page, CARACAL);
  await expect(damage).toContainText(/Du hast [\d,.]+ km gewählt\. So weit reicht diese Flotte nicht/);
  await accessible(page, 'hints');
});

test('the costs are those of all ships, and at least that when a price is missing', async ({ page, app, eve, databaseUrl }) => {
  await forgetPrices(databaseUrl);
  const sell = (name: string, price: number) => {
    for (const { id, region } of HUBS) eve.orders.set(`${region} ${sde.typeByName(name)!.id}`, price ? [{ price, volume_remain: 1000, location_id: id }] : []);
  };
  for (const [name, price] of [['Vigil', 2_000_000], ['Co-Processor II', 1_000_000], ['Probe', 0]] as const) sell(name, price);
  await open(page, app, '[Vigil, Vigil]\nCo-Processor II');
  const costs = region(page, /^Kosten in /);
  await count(page, 'Vigil').fill('5');
  await page.keyboard.press('Enter');
  await expect(costs).toContainText(/15,0\sMio\. ISK/, { timeout: 15_000 });
  await expect(page.getByText(/3,00\sMio\. ISK je Schiff/)).toBeVisible();
  await expect(costs).not.toContainText('mindestens');
  await add(page, '[Probe, Probe]\nCo-Processor II');
  await expect(costs).toContainText(/mindestens\s*16,0\sMio\. ISK/, { timeout: 15_000 });
  await expect(page.getByText(/mindestens 1,00\sMio\. ISK je Schiff/)).toBeVisible();
});

test('with the own stock taken off, a ship still has its whole price', async ({ page, app, eve, login, databaseUrl }) => {
  await forgetPrices(databaseUrl);
  newPilots(eve);
  for (const [name, price] of [['Vigil', 2_000_000], ['Co-Processor II', 1_000_000], ['Probe', 500_000]] as const) {
    for (const { id, region } of HUBS) eve.orders.set(`${region} ${sde.typeByName(name)!.id}`, [{ price, volume_remain: 1000, location_id: id }]);
  }
  eve.characters.find(({ id }) => id === OTHER_PILOT)!.assets = [{ type_id: sde.typeByName('Co-Processor II')!.id, quantity: 9 }, { type_id: sde.typeByName('Probe')!.id, quantity: 9 }];
  await login(page, OTHER_PILOT);
  await open(page, app, '[Vigil, Vigil]\nCo-Processor II', '[Probe, Probe]\nCo-Processor II');
  const costs = region(page, /^Kosten in /);
  await expect(costs).toContainText(/4,50\sMio\. ISK/, { timeout: 15_000 });
  await expect(page.getByText(/3,00\sMio\. ISK je Schiff$/)).toBeVisible();
  await costs.getByLabel('Bestand abziehen').check();
  await expect(costs).toContainText(/2,00\sMio\. ISK/);
  await expect(page.getByText(/· 3,00\sMio\. ISK je Schiff, komplett$/)).toBeVisible();
  await expect(page.getByText(/· 1,50\sMio\. ISK je Schiff, komplett$/)).toBeVisible();
  // Also for what comes later, of which nothing has to be bought.
  await count(page, 'Probe').fill('2');
  await page.keyboard.press('Enter');
  await expect(costs).toContainText(/2,00\sMio\. ISK/);
  await expect(page.getByText(/· 1,50\sMio\. ISK je Schiff, komplett$/)).toBeVisible();
});

test('a ship that cannot be read stays in the list, and every sum says that it is missing', async ({ page, app }) => {
  await open(page, app, CARACAL);
  await page.evaluate((key) => {
    const draft = JSON.parse(localStorage.getItem(key)!);
    draft.ships.push({ esf: '%esf/1\nAltes Schiff "x"\n', name: 'Altbau', role: 'damage', count: 3 });
    localStorage.setItem(key, JSON.stringify(draft));
  }, KEY);
  await page.reload();
  const ships = region(page, 'Schiffe');
  await expect(ships.getByRole('listitem').filter({ hasText: 'Altbau' })).toContainText('Nicht berechnet: Unbekanntes Teil: Altes Schiff');
  for (const part of [values(page), ...['Schaden gegen ein Ziel', 'Logistik', 'Boosts'].map((name) => region(page, name))]) await expect(part).toContainText('ohne 3 × Altbau');
  await expect(page.locator('.more')).toContainText('ohne 3 × Altbau');
  await page.evaluate((key) => localStorage.setItem(key, '{"ships":7,"guest":true}'), KEY);
  await page.reload();
  await expect(page.getByText('Der Entwurf der Flotte ließ sich nicht lesen. Er ist gelöscht.')).toBeVisible();
});

test('a tag becomes a fleet, which survives a reload, but no logout and no other account', async ({ page, app, eve, login }) => {
  newPilots(eve);
  await login(page, FLEET_PILOT);
  await store(page, app, CARACAL, 'heimat, dps');
  await store(page, app, SCIMITAR, 'heimat');
  await store(page, app, GUARDIAN, 'andere');
  await page.goto(`${app.url}/fits`);
  await accessible(page, 'fittings');
  await page.getByRole('combobox', { name: 'Tag', exact: true }).selectOption('heimat');
  await page.getByRole('button', { name: 'Als Flotte öffnen' }).click();
  await expect(page.getByText('2 Schiffe, 2 verschiedene Fits')).toBeVisible();
  await expect(page).toHaveURL(`${app.url}/flotte`);
  await expect(page.getByRole('combobox', { name: 'Rolle von Scimitar' })).toHaveValue('logistics');
  await count(page, 'Caracal').fill('7');
  await page.keyboard.press('Enter');
  // An own character flies one of them, with its own skills in both columns.
  await page.getByRole('combobox', { name: 'Skills für Caracal' }).selectOption('Finn Testpilot');
  await expect(page.getByText('Mit den Skills und Implantaten dieses Charakters.')).toBeVisible({ timeout: 15_000 });
  const own = ['eigene Skills, sonst alle IV', 'eigene Skills, sonst alle V'];
  await expect(values(page).getByRole('columnheader')).toHaveText(['Wert', ...own]);
  await expect(region(page, 'Logistik').getByRole('columnheader')).toHaveText(['Repariertes Schiff', ...own]);
  await expect(region(page, 'Schaden gegen ein Ziel').getByRole('combobox', { name: 'Skills für die Kurve' }).getByRole('option')).toHaveText(own);
  await expect(region(page, 'Logistik')).toContainText('Reichweite der Logis (eigene Skills, sonst alle V)');
  await expect(region(page, 'Schiffe')).toContainText('eigene Skills: ');
  await expect.poll(async () => new Set(await row(page, 'EHP, niedrigste').getByRole('cell').allInnerTexts()).size).toBe(1);
  await page.getByRole('combobox', { name: 'Aus deinen Fittings' }).selectOption('Guardian (Guardian)');
  await expect(page.getByText('9 Schiffe, 3 verschiedene Fits')).toBeVisible();
  await expect(values(page)).toContainText('Gemischter Tank. Panzer: Guardian. Schild: Scimitar, Caracal.');
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).not.toMatch(/Finn|skills/);

  await page.reload();
  await expect(count(page, 'Caracal')).toHaveValue('7');
  await expect(page.getByRole('combobox', { name: 'Skills für Caracal' })).toHaveValue(String(FLEET_PILOT));
  await accessible(page, 'with characters');

  // Another tag does not take it away without asking.
  await page.goto(`${app.url}/flotte?tag=andere`);
  await expect(page.getByText('Soll „andere“ mit 1 Fit sie ersetzen?')).toBeVisible();
  await expect(count(page, 'Caracal')).toHaveValue('7');
  await page.getByRole('button', { name: 'Bei dieser Flotte bleiben' }).click();
  await expect(count(page, 'Caracal')).toHaveValue('7');
  await page.goto(`${app.url}/flotte?tag=andere`);
  await page.getByRole('button', { name: 'Durch „andere“ ersetzen' }).click();
  await expect(page.getByText('1 Schiff, 1 Fit')).toBeVisible();
  await page.goto(`${app.url}/flotte?tag=nichts`);
  await expect(page.getByText('Keiner deiner Fits hat den Tag „nichts“.')).toBeVisible();

  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Mit EVE anmelden' }).first()).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
  await login(page, FLEET_PILOT);
  await open(page, app, CARACAL);
  // Without a page in between that has seen the logout.
  await page.context().clearCookies();
  await login(page, OTHER_PILOT);
  await page.goto(`${app.url}/flotte`);
  await expect(page.getByText('Füge den ersten Fit als Text ein oder nimm einen aus deinen Fittings.')).toBeVisible();
  await expect(region(page, 'Schiffe').getByRole('listitem')).toHaveCount(0);
});

test('another tab that changes the fleet is noticed', async ({ page, app, context }) => {
  await open(page, app, CARACAL);
  const other = await context.newPage();
  await other.goto(`${app.url}/flotte`);
  await expect(count(other, 'Caracal')).toBeVisible();
  await count(other, 'Caracal').fill('4');
  await other.keyboard.press('Enter');
  await expect(page.getByText('Die Flotte ist in einem anderen Tab geändert worden.')).toBeVisible();
  await page.getByRole('button', { name: 'Stand aus dem anderen Tab laden' }).click();
  await expect(count(page, 'Caracal')).toHaveValue('4');
});

test('twenty different ships are there within a second, and never hold up the page for long', async ({ page, app }, { project }) => {
  test.skip(project.name === 'phone', 'the same work on the same computer');
  const ships = [...readReferenceFits().map(({ text }) => text).filter((text) => text.startsWith('[')).slice(0, 17), CLAYMORE, SCIMITAR, GUARDIAN];
  expect(ships).toHaveLength(20);
  await open(page, app, ...ships.slice(0, 19));
  // With the last one the form goes.
  await page.getByLabel(/^Fit als Text/).fill(ships[19]!);
  await page.getByRole('button', { name: 'Dazunehmen' }).click();
  await expect(page.getByText('Mehr als 20 verschiedene Fits und 256 Schiffe gehen nicht.')).toBeVisible();
  await page.evaluate(() => {
    const tasks = ((window as never as { tasks: number[] }).tasks = [] as number[]);
    new PerformanceObserver((list) => tasks.push(...list.getEntries().map(({ duration }) => duration))).observe({ entryTypes: ['longtask'] });
  });
  const took = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('input.count')!;
    const table = document.querySelector('.values table')!;
    const changed = new Promise((resolve) => new MutationObserver(resolve).observe(table, { subtree: true, characterData: true, childList: true }));
    const start = performance.now();
    input.value = '9';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await changed;
    return performance.now() - start;
  });
  await page.waitForTimeout(500);
  const tasks = await page.evaluate(() => (window as never as { tasks: number[] }).tasks);
  test.info().annotations.push({ type: 'measured', description: `${Math.round(took)} ms, longest task ${Math.round(Math.max(0, ...tasks))} ms` });
  console.log(`fleet of 20: ${Math.round(took)} ms, tasks ${tasks.map(Math.round)} ms`);
  expect(took).toBeLessThan(within(1000));
  // The tests run on the slow cores: what took 94 to 105 ms on a fast one takes 183 to 192 ms there. So this is about 160 ms on a fast one.
  expect(Math.max(0, ...tasks)).toBeLessThan(within(300));
});

for (const size of [{ width: 1920, height: 950 }, { width: 1366, height: 650 }]) {
  test(`at ${size.width} x ${size.height} ships, sums and the target are in sight`, async ({ page, app }, { project }) => {
    test.skip(project.name === 'phone', 'the size is part of the test');
    await page.setViewportSize(size);
    await open(page, app, CARACAL, CLAYMORE, SCIMITAR);
    await page.evaluate(() => scrollTo(0, 0));
    const seen = [region(page, 'Schiffe').getByRole('listitem').nth(2), row(page, 'DPS, alle Schiffe'), row(page, 'EHP, höchste')];
    if (size.width === 1920) seen.push(region(page, 'Schaden gegen ein Ziel').getByRole('img'), row(page, 'Warp, schnellster'));
    for (const [i, part] of seen.entries()) {
      const box = (await part.boundingBox())!;
      expect.soft(box.y + box.height, `${i}`).toBeLessThanOrEqual(size.height - 24);
    }
    await accessible(page, String(size.width));
  });
}

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('the page says what it needs', async ({ page, app }) => {
    await page.goto(`${app.url}/flotte`);
    expect(await (await page.request.get(`${app.url}/flotte`, { headers: { 'accept-language': 'de' } })).text()).toContain('<noscript><p>Die Flotte rechnet dein Browser.');
    await expect(page.getByRole('heading', { name: 'Nicht berechnet' })).toBeVisible();
  });
});
