import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import { expect, test, withoutDraft } from './server.ts';

// Characters of their own, because the skills of a character stay for all tests of a worker.
const CREW = [90000031, 90000032, 90000033, 90000034, 90000035, 90000036, 90000037, 90000038, 90000039] as const;
const HURRICANE = readReferenceFits().find(({ name }) => name === 'projectile-long-hurricane')!.text;
const SKILLS_ROUTE = 'GET /characters/{id}/skills';

const nameOf = (id: number) => `Crew ${id - 90000030} Testpilot`;
const status = (page: Page) => page.locator('.sync');
const card = (page: Page, id: number) => page.locator('.card').filter({ has: page.getByRole('heading', { name: nameOf(id) }) });
const own = (page: Page) => page.getByText(/^Skills: .* Implantate: .*\.$/);

test.beforeEach(async ({ page, eve }) => {
  await withoutDraft(page);
  for (const id of CREW) {
    if (!eve.characters.some((c) => c.id === id)) {
      eve.characters.push({ ...eve.characters[0]!, id, name: nameOf(id), owner: `owner-crew-${id}`, fittings: [
        { fitting_id: id, name: `Spielfit ${id - 90000030}`, description: '', ship_type_id: 587, items: [] },
      ] });
    }
  }
});

/** Holds the answer to the background request until the function it gives is called. */
async function heldSync(page: Page) {
  const { promise, resolve: release } = Promise.withResolvers<void>();
  await page.route('**/sync', async (route) => {
    await promise;
    await route.continue();
  });
  return release;
}
async function link(page: Page, app: { url: string }, id: number) {
  await page.goto(`${app.url}/crew`);
  await page.getByRole('button', { name: 'Alt verknüpfen' }).click();
  await page.getByRole('button', { name: nameOf(id) }).click();
  await page.waitForURL(`${app.url}/crew`);
}

test('the start page says what a login shares, and the skills come without a click or a reload', async ({ page, app, login }) => {
  await page.goto(app.url);
  await expect(page.getByRole('link', { name: 'Was gebe ich frei?' })).toBeInViewport();
  await page.getByRole('link', { name: 'Was gebe ich frei?' }).click();
  await expect(page.getByText(/^Beim Anmelden gibst du Fitsune alles auf einmal frei/)).toBeInViewport();
  const release = await heldSync(page);
  await login(page, CREW[0]);
  await expect(page.getByText(/^Beim Anmelden gibst du/)).toHaveCount(0);
  await page.goto(`${app.url}/crew`);
  await expect(status(page)).toContainText('laden');
  await expect(card(page, CREW[0])).toContainText('Noch kein Skillstand geladen.');
  // What somebody does meanwhile stays.
  const list = card(page, CREW[0]).locator('summary');
  await list.focus();
  await page.keyboard.press('Enter');
  release();
  await expect(card(page, CREW[0])).toContainText('4 Skills');
  await expect(status(page)).toContainText(/Stand|aktuell/);
  await expect(list).toBeFocused();
  await expect(page.getByRole('switch').first()).toBeVisible();
});

test('a group is switched off and on with the keyboard, and the focus stays', async ({ page, app, login }) => {
  await login(page, CREW[1]);
  await page.goto(`${app.url}/crew`);
  const mine = card(page, CREW[1]);
  await expect(mine).toContainText('4 Skills');
  await mine.locator('summary').click();
  const skills = page.getByRole('switch', { name: `Skills und Implantate für ${nameOf(CREW[1])}` });
  await expect(page.getByRole('switch')).toHaveCount(10);
  await expect(skills).toHaveAttribute('aria-checked', 'true');
  await skills.focus();
  await page.keyboard.press('Space');
  await expect(skills).toHaveAttribute('aria-checked', 'false');
  await expect(skills).toBeFocused();
  await expect(mine).toContainText('9 von 10 an');
  await expect(mine).toContainText('Killmails (noch nicht genutzt).');
  // axe does not report a text in the very colour of what is behind it.
  const colour = (element: Element) => getComputedStyle(element).color;
  expect(await skills.evaluate(colour)).toBe(await mine.evaluate(colour));
  await expect(mine).not.toContainText('4 Skills');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const button of await mine.getByRole('button').or(mine.getByRole('switch')).all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await page.keyboard.press('Space');
  await expect(skills).toHaveAttribute('aria-checked', 'true');
  // Fetched again by itself.
  await expect(mine).toContainText('4 Skills');
  await expect(skills).toBeFocused();
});

test('corporation and alliance are checked with a button', async ({ page, app, login }) => {
  await login(page, CREW[0]);
  await page.goto(`${app.url}/crew`);
  const mine = card(page, CREW[0]);
  await expect(mine).toContainText('Corporation noch nicht geprüft.');
  const check = page.getByRole('button', { name: 'Corp und Allianz prüfen' });
  expect((await check.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await check.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Corp und Allianz sind geprüft.' })).toBeVisible();
  await expect(mine).toContainText('Corporation: Attrappe Nachtschicht [NACHT]. Allianz: Attrappe Bündnis [BUND]. Geprüft:');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('the values of the workbench follow the skills that arrive', async ({ page, app, login }) => {
  const release = await heldSync(page);
  await login(page, CREW[2]);
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(HURRICANE);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  const dps = page.getByRole('region', { name: 'Kernwerte' }).getByRole('button', { name: /^DPS/ });
  await expect(dps).toBeVisible();
  const pilotTab = page.getByRole('tab', { name: /^Pilot/ });
  if (await pilotTab.count()) await pilotTab.click();
  const choice = page.getByRole('combobox', { name: 'Skills' });
  await choice.selectOption(nameOf(CREW[2]));
  await expect(page.getByText(`Für ${nameOf(CREW[2])} ist kein Skillstand da.`)).toBeVisible();
  const before = await dps.innerText();
  await choice.focus();
  release();
  await expect(own(page)).toContainText(`Skills: ${nameOf(CREW[2])}, Stand`);
  await expect(dps).not.toHaveText(before);
  await expect(choice).toBeFocused();
});

test('the fittings show the fits in the game by itself, for the chosen character', async ({ page, app, login }) => {
  await login(page, CREW[3]);
  await link(page, app, CREW[4]);
  await page.goto(`${app.url}/fits`);
  const game = page.locator('#spiel');
  const choice = game.getByRole('combobox', { name: 'Charakter' });
  // All of them together, until one is chosen.
  await expect(choice.locator('option:checked')).toHaveText('Alle Charaktere');
  await expect(game.locator('.card').filter({ hasText: 'Spielfit 4' })).toContainText(nameOf(CREW[3]));
  await expect(game.locator('.card').filter({ hasText: 'Spielfit 5' })).toContainText(nameOf(CREW[4]));
  await expect(game.getByRole('button', { name: 'Fits anzeigen' })).toHaveCount(0);
  await page.getByLabel(/^Fit als Text/).fill('angefangen');
  await choice.focus();
  await choice.selectOption(nameOf(CREW[4]));
  await expect(game.getByText('Spielfit 5', { exact: true })).toBeVisible();
  await expect(game.getByText('Spielfit 4', { exact: true })).toHaveCount(0);
  await expect(choice).toBeFocused();
  await expect(page.getByLabel(/^Fit als Text/)).toHaveValue('angefangen');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await game.getByRole('button', { name: '„Spielfit 5“ holen' }).click();
  await expect(game.getByText('„Spielfit 5“ ist geholt.')).toBeVisible();
  // The page stays, with what somebody was writing.
  await expect(page.getByLabel(/^Fit als Text/)).toHaveValue('angefangen');
});

test('new skills change nothing that somebody has done in the fittings', async ({ page, app, login }) => {
  await login(page, CREW[6]);
  await link(page, app, CREW[7]);
  await expect(card(page, CREW[7])).toContainText('4 Skills');
  const release = await heldSync(page);
  await page.goto(`${app.url}/fits`);
  // Something new for the sync that is held.
  await page.context().request.post(`${app.url}/crew?/switch`, { form: { character: String(CREW[6]), group: 'killmails', on: 'false' }, headers: { origin: app.url } });
  const game = page.locator('#spiel');
  await game.getByRole('combobox', { name: 'Charakter' }).selectOption(nameOf(CREW[7]));
  const take = game.getByRole('button', { name: '„Spielfit 8“ holen' });
  await page.getByLabel('Name, Schiff, Klasse oder Tag').fill('gesucht');
  await take.focus();
  const asked: string[] = [];
  page.on('request', (request) => request.url().endsWith('/fits') && asked.push(request.url()));
  const news = page.waitForResponse('**/__data.json*');
  release();
  await news;
  await expect(status(page)).toContainText(/Stand|aktuell/);
  await expect(take).toBeFocused();
  await expect(game.getByRole('combobox', { name: 'Charakter' }).locator('option:checked')).toHaveText(nameOf(CREW[7]));
  await expect(page.getByLabel('Name, Schiff, Klasse oder Tag')).toHaveValue('gesucht');
  expect(asked).toEqual([]);
});

test('a sync that fails rests for a minute, and one that is not finished calls nothing up to date', async ({ page, app, login }) => {
  let broken = true;
  let asked = 0;
  await login(page, CREW[8]);
  await expect(status(page)).toContainText(/Stand|aktuell/);
  await page.route('**/sync', async (route) => {
    asked++;
    if (broken) return route.abort();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), at: '2026-12-25T10:00:00.000Z', behind: true } });
  });
  await page.goto(`${app.url}/crew`);
  for (const name of ['Konto', 'Fittings', 'Crew']) {
    await page.getByRole('navigation').getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  }
  expect(asked).toBe(1);

  broken = false;
  await page.reload();
  await expect(status(page)).toContainText(`Skills nicht alle aktualisiert, ältester Stand ${new Date('2026-12-25T10:00:00Z').toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}`);
  await expect(status(page)).not.toContainText('Skills aktuell');
});

test('an open tab asks again only while a character was never loaded', async ({ page, app, login }) => {
  await login(page, CREW[8]);
  await expect(status(page)).toContainText(/Stand|aktuell/);
  await page.clock.install();
  let [asked, more] = [0, true];
  await page.route('**/sync', async (route) => {
    asked++;
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), more, behind: true } });
  });
  await page.goto(`${app.url}/crew`);
  await expect(status(page)).toContainText('nicht alle aktualisiert');
  more = false;
  await page.clock.fastForward(61_000);
  await expect.poll(() => asked).toBe(2);
  await expect(status(page)).toContainText('nicht alle aktualisiert');
  await page.clock.fastForward(600_000);
  await expect(status(page)).toContainText('nicht alle aktualisiert');
  expect(asked).toBe(2);
});

test('an older answer about the pilot does not replace a newer one', async ({ page, app, login }) => {
  await login(page, CREW[8]);
  await page.clock.install();
  // Each sync says that there is something new.
  let syncs = 0;
  await page.route('**/sync', (route) => route.fulfill({ json: { stamp: `s${++syncs}`, at: null, failed: false, more: true, behind: true } }));
  await page.route('**/__data.json*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/"([0-9a-f]{32}|s\d+)"/, `"s${syncs}"`) });
  });
  const pilot = (level: number) => ({ name: nameOf(CREW[8]), skills: { 3300: level, 3301: level, 3302: level, 3310: level, 3312: level }, implants: [], clones: [], fetchedAt: '2026-12-25T10:00:00.000Z', stale: false });
  const { promise, resolve: free } = Promise.withResolvers<void>();
  let loads = 0;
  await page.route('**/pilot/*', async (route) => {
    const mine = ++loads;
    if (mine === 2) await promise;
    await route.fulfill({ json: pilot(mine === 3 ? 5 : 0) });
  });
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, x]\n\n\n200mm AutoCannon II, Hail S');
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  const dps = page.getByRole('region', { name: 'Kernwerte' }).getByRole('button', { name: /^DPS/ });
  await expect(dps).toBeVisible();
  const pilotTab = page.getByRole('tab', { name: /^Pilot/ });
  if (await pilotTab.count()) await pilotTab.click();
  await page.getByRole('combobox', { name: 'Skills' }).selectOption(nameOf(CREW[8]));
  await expect(own(page)).toBeVisible();
  const unskilled = await dps.innerText();
  await page.clock.fastForward(61_000);
  await expect.poll(() => loads).toBe(2);
  await page.clock.fastForward(61_000);
  await expect.poll(() => loads).toBe(3);
  await expect(dps).not.toHaveText(unskilled);
  const skilled = await dps.innerText();
  const late = page.waitForResponse('**/pilot/*');
  free();
  await late;
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
  await expect(dps).toHaveText(skilled);
});

test('wherever somebody decides about it, the page says what is granted and how it ends', async ({ page, app, login }) => {
  const END = 'Abschalten gilt nur in Fitsune. Bei EVE endet die Freigabe erst mit „Alle Freigaben bei EVE beenden“.';
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, x]');
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog')).toContainText(END);
  await page.keyboard.press('Escape');
  // From the button in the head it is one click away.
  await page.getByRole('banner').getByRole('link', { name: 'Was gebe ich frei?' }).click();
  const text = page.locator('#freigabe');
  await expect(text).toBeInViewport({ ratio: 1 });
  await expect(text).toContainText(END);
  for (const thing of ['Fits lesen und ins Spiel schreiben', 'Verträge', 'Wegpunkte']) await expect(text).toContainText(thing);

  await login(page, CREW[8]);
  await page.goto(`${app.url}/crew`);
  await expect(page.locator('#grant')).toContainText(END);
  for (const thing of ['Fits', 'schreiben', 'Verträge', 'Wegpunkte']) await expect(page.locator('#grant')).toContainText(thing);
  await page.locator('.card summary').click();
  await expect(page.locator('.card')).toContainText('Meldest du diesen Charakter wieder an, gibst du bei EVE wieder alles frei. Was hier aus ist, bleibt aus.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('without EVE the last state stays, with one request a page', async ({ page, app, eve, login }) => {
  const repair = eve.fail(SKILLS_ROUTE, 503);
  try {
    await login(page, CREW[5]);
    await expect(status(page)).toContainText(/nicht laden|fehlen/);
    let asked = 0;
    page.on('request', (request) => request.url().endsWith('/sync') && asked++);
    await page.goto(`${app.url}/crew`);
    await expect(status(page)).toContainText(/nicht laden|fehlen/);
    await expect(card(page, CREW[5])).toContainText('Noch kein Skillstand geladen.');
    // Links within the page do not ask again within a minute.
    await page.getByRole('link', { name: 'Konto' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Konto');
    expect(asked).toBe(1);
  } finally {
    repair();
  }
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('skills, switches and the fits in the game work with their buttons', async ({ page, app, login }) => {
    await login(page, CREW[3]);
    await page.goto(`${app.url}/crew`);
    await page.getByRole('button', { name: 'Skills laden' }).click();
    const mine = card(page, CREW[3]);
    await expect(mine).toContainText('4 Skills');
    await mine.locator('summary').click();
    await page.getByRole('switch', { name: `Killmails für ${nameOf(CREW[3])}` }).click();
    await expect(page.getByText('Ausgeschaltet: Killmails.')).toBeVisible();
    // The list is open again.
    await expect(page.getByRole('switch', { name: `Killmails für ${nameOf(CREW[3])}` })).toHaveAttribute('aria-checked', 'false');
    await page.goto(`${app.url}/fits`);
    // Folded away once there are own fits.
    if (!(await page.locator('#spiel').evaluate((one: HTMLDetailsElement) => one.open))) await page.locator('#spiel > summary').click();
    await page.getByRole('button', { name: 'Fits anzeigen' }).click();
    await expect(page.locator('#spiel').getByText('Spielfit 4', { exact: true })).toBeVisible();
  });
});
