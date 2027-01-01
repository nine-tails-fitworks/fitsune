import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { factsOf, heatOf, workOn } from '../../src/lib/bench/facts.ts';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { calculateFit, importFit } from '../../src/lib/sim/engine.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { expect, openMenu, test, withoutDraft } from './server.ts';

// The buttons at a slot, its state and its overlay.

const { sde } = initEngineFromFiles();
const GUN = '425mm AutoCannon II';
const FIT = `[Sleipnir, Test]
Damage Control II
Gyrostabilizer II /offline

50MN Microwarpdrive II
Warp Scrambler II

${GUN}, Hail M
${GUN}, Hail M
Shield Command Burst II, Shield Harmonizing Charge
Shield Command Burst II, Active Shielding Charge
Skirmish Command Burst II, Evasive Maneuvers Charge

Medium Core Defense Field Extender II`;
/** Every place taken, on the only ship with so many. */
const FULL = `[Cockroach, voll]\n${'Damage Control II\n'.repeat(8)}\n${'10MN Afterburner II\n'.repeat(8)}\n${'650mm Artillery Cannon II, EMP M\n'.repeat(8)}\n${'Medium Core Defense Field Extender I\n'.repeat(3)}`;

const share = (page: Page) => tool(page, /^Auswahl: /);
const marks = (page: Page) => page.locator('.place.marked');
const isPhone = (page: Page) => page.viewportSize()!.width < 700;
const place = (page: Page, rack: string, number: number) =>
  page.getByRole('region', { name: rack, exact: true }).getByRole('button', { name: new RegExp(`^Platz ${number} `) });
const tools = (page: Page) => page.getByRole('toolbar');
const tool = (page: Page, name: string | RegExp) => tools(page).getByRole('button', { name });
const info = (page: Page) => page.getByRole('tooltip');
/** Points at the edge of it, because in the list the buttons lie over its middle. */
const point = (target: Locator) => target.hover({ position: { x: 14, y: 14 } });
const message = (page: Page) => page.locator('.tools [aria-live=polite] > p').first();
const box = async (target: Locator) => (await target.boundingBox())!;

async function open(page: Page, app: { url: string }, text: string) {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByRole('button', { name: /^DPS/ })).toBeVisible();
}

let problems: string[];
test.beforeEach(async ({ page }) => {
  await withoutDraft(page);
  problems = [];
  page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

test('with the mouse the state goes round at its button, forward and back, and nothing moves', async ({ page, app }) => {
  await open(page, app, FIT);
  const gun = place(page, 'High-Slots', 1);
  await expect(tools(page)).toHaveCount(0);
  await point(gun);
  await expect(tools(page).getByRole('button')).toHaveText(['', '', '1×', '', '', '']);
  const turn = tool(page, /^Zustand:/);
  const at = await box(turn);
  for (const [state, button] of [['überhitzt', 'left'], ['offline', 'left'], ['online', 'left'], ['aktiv', 'left'], ['online', 'right'], ['offline', 'right'], ['überhitzt', 'right'], ['aktiv', 'right']] as const) {
    await turn.click({ button });
    await expect(turn).toHaveAccessibleName(`Zustand: ${state}, weiterschalten`);
    await expect(message(page)).toHaveText(`${GUN} in High-Slot 1 ist jetzt ${state}.`);
    await expect(gun).toContainText(state);
    expect(await box(turn)).toEqual(at);
  }
  await turn.click({ modifiers: ['Shift'] });
  await expect(gun).toContainText('online, nicht aktiv');
  // Only this one, not the other gun.
  await expect(place(page, 'High-Slots', 2)).toContainText('aktiv');
  // Large enough, and apart from each other.
  const all = await Promise.all((await tools(page).getByRole('button').all()).map(box));
  for (const [i, a] of all.entries()) {
    expect(Math.min(a.width, a.height)).toBeGreaterThanOrEqual(24);
    for (const b of all.slice(i + 1)) expect(a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1).toBe(true);
  }
  // Away from the slot they go.
  await page.getByRole('link', { name: 'Fitsune' }).first().hover();
  // A real pointer goes on moving. The one move of the line above can come while the page still scrolls there.
  await page.mouse.move(3, 3);
  await expect(tools(page)).toHaveCount(0);
  await expect(info(page)).toHaveCount(0);
});

test('a passive module is only on or off, a rig has no state to choose, and a refused state is skipped with its reason', async ({ page, app }) => {
  await open(page, app, FIT);
  const low = place(page, 'Low-Slots', 1);
  await point(low);
  await tool(page, /^Zustand:/).click();
  await expect(low).toContainText('offline');
  await tool(page, /^Zustand:/).click();
  await expect(low).toContainText('online');
  await expect(message(page)).toHaveText('Damage Control II in Low-Slot 1 ist jetzt online.');
  await point(place(page, 'Rigs', 1));
  await expect(tools(page).getByRole('button')).toHaveCount(3);
  await expect(tool(page, /^Zustand:/)).toHaveCount(0);
  const burst = place(page, 'High-Slots', 5);
  await expect(burst).toContainText('offline');
  await point(burst);
  await tool(page, /^Zustand:/).click();
  await expect(burst).toContainText('offline');
  await expect(message(page)).toHaveText(/^Skirmish Command Burst II in High-Slot 5 bleibt offline\. Schiff erlaubt 2 × Command Burst online\.$/);
});

test('with the keyboard the buttons are one stop, the arrows go through them, and the focus stays', async ({ page, app }) => {
  await open(page, app, FIT);
  const gun = place(page, 'High-Slots', 1);
  await gun.focus();
  await page.keyboard.press('Tab');
  const turn = tool(page, /^Zustand:/);
  await expect(turn).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(turn).toHaveAccessibleName('Zustand: offline, weiterschalten');
  await expect(turn).toBeFocused();
  await page.keyboard.press('Shift+Enter');
  await expect(turn).toHaveAccessibleName('Zustand: überhitzt, weiterschalten');
  for (const [key, name] of [['ArrowDown', 'Munition wählen'], ['ArrowRight', 'Auswahl: nur High-Slot 1'], ['ArrowRight', 'Ersetzen'], ['End', 'Mehr'], ['ArrowRight', /^Zustand/], ['ArrowLeft', 'Mehr'], ['ArrowUp', 'Entfernen']] as const) {
    await page.keyboard.press(key);
    await expect(tool(page, name), key).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(place(page, 'High-Slots', 2)).toBeFocused();
  await expect(tools(page)).toHaveCount(1);
  await page.keyboard.press('Shift+Tab');
  await expect(gun).toBeFocused();

  await place(page, 'High-Slots', 2).focus();
  await page.keyboard.press('Delete');
  await expect(place(page, 'High-Slots', 2)).toContainText('leer');
  await expect(place(page, 'High-Slots', 2)).toBeFocused();
  await expect(message(page)).toHaveText(`${GUN} aus High-Slot 2 entfernt. Hail M ist auch raus.`);
  // On an empty one there is nothing to remove.
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Control+z');
  await expect(place(page, 'High-Slots', 2)).toContainText(GUN);
  await page.keyboard.press('Backspace');
  await expect(place(page, 'High-Slots', 2)).toContainText('leer');
});

test('a click leads to the ammunition, to another module, or to the search for an empty slot', async ({ page, app }) => {
  await open(page, app, FIT);
  await place(page, 'High-Slots', 4).click();
  await expect(page.getByRole('heading', { name: 'Munition für High-Slot 4: Shield Command Burst II' })).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // From the buttons too, and each does what it says.
  await point(place(page, 'High-Slots', 3));
  await tool(page, 'Munition wählen').click();
  await expect(page.getByRole('heading', { name: 'Munition für High-Slot 3: Shield Command Burst II' })).toBeFocused();
  await place(page, 'Low-Slots', 1).click();
  await expect(page.getByRole('dialog', { name: 'Low-Slot 1: Damage Control II ersetzen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await place(page, 'Low-Slots', 3).click();
  await expect(page.getByRole('dialog', { name: 'Low-Slot 3: Modul einsetzen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await point(place(page, 'Low-Slots', 1));
  await tool(page, 'Ersetzen').click();
  await expect(page.getByRole('dialog', { name: 'Low-Slot 1: Damage Control II ersetzen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await point(place(page, 'Low-Slots', 1));
  await tool(page, 'Entfernen').click();
  await expect(place(page, 'Low-Slots', 1)).toContainText('leer');
  await expect(place(page, 'Low-Slots', 1)).toBeFocused();
  // All of one kind at once is in the menu.
  await openMenu(place(page, 'High-Slots', 1));
  await page.getByRole('dialog').getByRole('button', { name: 'überhitzt', exact: true }).click();
  await openMenu(place(page, 'High-Slots', 1));
  await page.getByRole('dialog').getByRole('button', { name: 'Alle 2 gleichen auf „überhitzt“ schalten' }).click();
  await expect(place(page, 'High-Slots', 2)).toContainText('überhitzt');
  await expect(message(page)).toHaveText(`2 × ${GUN}: jetzt überhitzt.`);
});

test('the overlay tells what the engine says about this very module, on hover and on focus, and Escape closes it', async ({ page, app }) => {
  await open(page, app, FIT);
  const { fit } = importFit(FIT, allSkills(sde, 5));
  const calc = calculateFit(fit);
  for (const [rack, slot, name] of [['High-Slots', 1, GUN], ['High-Slots', 3, 'Shield Command Burst II'], ['Mid-Slots', 1, '50MN Microwarpdrive II'], ['Mid-Slots', 2, 'Warp Scrambler II'], ['Low-Slots', 1, 'Damage Control II'], ['Rigs', 1, 'Medium Core Defense Field Extender II']] as const) {
    await point(place(page, rack, slot));
    await expect(info(page)).toContainText(name);
    const index = fit.items.findIndex(({ type_id }) => sde.type(type_id)!.name === name);
    const heat = heatOf(fit, calc, index);
    workOn(heat, Infinity);
    const facts = [...factsOf(fit, calc, sde, index), ...heat.lines];
    expect(facts.length).toBeGreaterThan(1);
    await expect(info(page).locator('dl > div')).toHaveText(facts.map(({ label, value, charge }) => (charge ? new RegExp(`^${label}${value.replace('.', '\\.')}\\s*${charge.name}`) : `${label}${value}`)));
  }
  await expect(place(page, 'Rigs', 1)).toHaveAccessibleDescription(/Schildpunkte/);
  await page.keyboard.press('Escape');
  await expect(info(page)).toHaveCount(0);
  // The buttons are still there, and at another slot it comes again.
  await expect(tools(page)).toHaveCount(1);
  await place(page, 'High-Slots', 5).focus();
  await expect(info(page)).toContainText('offline: Schiff erlaubt 2 × Command Burst online');
  await place(page, 'High-Slots', 6).focus();
  await expect(info(page)).toContainText('leer');
  // Both guns together are the damage of the ship.
  await place(page, 'High-Slots', 1).focus();
  const dps = Number((await info(page).locator('dl > div', { hasText: /^DPS/ }).innerText()).replace(/[^\d,]/g, '').replace(',', '.'));
  const all = Number((await page.getByRole('button', { name: /^DPS: / }).innerText()).replace(/[^\d,]/g, '').replace(',', '.'));
  expect(Math.abs(dps * 2 - all)).toBeLessThan(0.2);
});

for (const [width, height] of [[1920, 950], [1366, 650], [1009, 720], [960, 475]] as const) {
  test(`the overlay stays in the window and off the slot and its buttons, ${width} x ${height}`, async ({ page, app }) => {
    test.skip(isPhone(page));
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, app, FULL);
    for (const seat of await page.locator('.ring li:not(.out) > .place').all()) {
      await seat.focus();
      await expect(info(page)).toBeVisible();
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const over = await box(info(page));
      const name = await seat.innerText();
      expect.soft(over.x, name).toBeGreaterThanOrEqual(0);
      expect.soft(over.y, name).toBeGreaterThanOrEqual(0);
      expect.soft(over.x + over.width, name).toBeLessThanOrEqual(width);
      expect.soft(over.y + over.height, name).toBeLessThanOrEqual(height);
      for (const own of [seat, ...(await tools(page).getByRole('button').all())]) {
        const one = await box(own);
        const apart = one.x + one.width <= over.x || over.x + over.width <= one.x || one.y + one.height <= over.y || over.y + over.height <= one.y;
        expect.soft(apart, `${name}: ${await own.getAttribute('title')}`).toBe(true);
        // What is to be pressed lies on top. In a low window it comes into sight with the focus.
        if (height < 600) await own.focus();
        const covered = await own.evaluate((button) => {
          const { x, y, width, height } = button.getBoundingClientRect();
          return !button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        });
        expect.soft(covered, `${name}: ${await own.getAttribute('title')} is covered`).toBe(false);
      }
    }
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

test('while the values load the overlay says so and has its size already, and it says when they do not come', async ({ page, app }) => {
  let answer = () => {};
  const waits = new Promise<void>((go) => (answer = go));
  let [isBroken, isMended] = [false, false];
  await page.route('**/_app/**/*.js', async (route) => {
    const response = await route.fetch();
    // The part of the scripts that knows the values, by the attributes for resistances.
    if (!(await response.text()).includes('271,274,273,272')) return route.fulfill({ response });
    if (isBroken && !isMended) return route.abort();
    await waits;
    return route.fulfill({ response });
  });
  await open(page, app, FIT);
  await point(place(page, 'High-Slots', 1));
  await expect(info(page)).toContainText('lädt …');
  const before = await box(info(page));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/overlay-laedt-${page.viewportSize()!.width}.png` });
  answer();
  await expect(info(page)).toContainText('DPS');
  await expect(info(page)).not.toContainText('lädt …');
  expect(await box(info(page))).toEqual(before);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/overlay-da-${page.viewportSize()!.width}.png` });

  isBroken = true;
  await open(page, app, FIT);
  await point(place(page, 'High-Slots', 1));
  await expect(info(page)).toContainText('Was es bewirkt, ließ sich nicht laden.');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/overlay-fehlt-${page.viewportSize()!.width}.png` });
  // The next change tries again.
  isMended = true;
  await tool(page, /^Zustand:/).click();
  await expect(message(page)).toContainText('ist jetzt überhitzt');
  await point(place(page, 'High-Slots', 1));
  await expect(info(page)).toContainText('DPS');
  problems = [];
});

test('a press on the overlay closes it and hits nothing below it, and one from the keyboard goes through', async ({ page, app }) => {
  // With a finger see below.
  test.skip(isPhone(page));
  await open(page, app, FULL);
  // Wherever it stands, something of the page lies below it.
  for (const [rack, slot] of [['High-Slots', 1], ['Low-Slots', 2], ['Rigs', 1]] as const) {
    await place(page, rack, slot).focus();
    await expect(info(page)).toBeVisible();
    const { x, y, width, height } = await box(info(page));
    await page.mouse.click(x + width / 2, y + height / 2);
    await expect(info(page)).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(tools(page)).toHaveCount(1);
    await expect(place(page, rack, slot)).toBeFocused();
  }
  await place(page, 'High-Slots', 2).focus();
  await expect(info(page)).toBeVisible();
  await tool(page, 'Entfernen').press('Enter');
  await expect(place(page, 'High-Slots', 2)).toContainText('leer');
});

test('Delete empties the slot with the focus, also while the pointer is on another one', async ({ page, app }) => {
  test.skip(isPhone(page));
  await open(page, app, FULL);
  await place(page, 'High-Slots', 1).focus();
  await point(place(page, 'High-Slots', 3));
  await expect(tools(page)).toHaveAccessibleName('Knöpfe für High-Slot 3');
  await page.keyboard.press('Delete');
  await expect(place(page, 'High-Slots', 1)).toContainText('leer');
  await expect(place(page, 'High-Slots', 3)).not.toContainText('leer');
});

test('a pointer that rests does not count when the page moves under it', async ({ page, app }) => {
  test.skip(isPhone(page));
  await page.setViewportSize({ width: 1009, height: 500 });
  await open(page, app, FULL);
  await point(place(page, 'High-Slots', 1));
  await place(page, 'Rigs', 1).focus();
  await expect(tools(page)).toHaveAccessibleName('Knöpfe für Rig-Platz 1');
  for (let i = 0; i < 6; i++) await page.evaluate(() => scrollBy(0, 40));
  await page.waitForTimeout(400);
  await expect(tools(page)).toHaveAccessibleName('Knöpfe für Rig-Platz 1');
});

for (const size of [{ width: 1920, height: 950 }, { width: 1366, height: 650 }]) {
  test(`the overlay leaves CPU and powergrid in sight, and the arcs have a name and a number, ${size.width} x ${size.height}`, async ({ page, app }) => {
    test.skip(isPhone(page));
    await page.setViewportSize(size);
    await open(page, app, FULL);
    const limits = await box(page.locator('.limits'));
    for (const seat of await page.locator('.ring li:not(.out) > .place').all()) {
      await seat.focus();
      await expect(info(page)).toBeVisible();
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const over = await box(info(page));
      const apart = limits.x + limits.width <= over.x || limits.y + limits.height <= over.y || over.y + over.height <= limits.y;
      expect.soft(apart, await seat.innerText()).toBe(true);
    }
    const names = page.locator('.names > *');
    const share = String.raw`(\d[\d.]*\s%|[\d.]+,\d\s%,\s+[\d.]+,\d\s% zu viel)`;
    await expect(names).toHaveText(['CPU', 'Powergrid', 'Kalibrierung'].map((name) => new RegExp(`^${name} ${share}$`)));
    const board = await box(page.locator('.ring').locator('..'));
    for (const name of await names.all()) {
      const one = await box(name);
      expect.soft(one.x).toBeGreaterThanOrEqual(board.x);
      expect.soft(one.x + one.width).toBeLessThanOrEqual(board.x + board.width);
      expect.soft(one.y + one.height).toBeLessThanOrEqual(board.y + board.height);
      // Nothing lies over its edges, like the bar above.
      expect.soft(await name.evaluate((it) => {
        const { left, top, bottom, width } = it.getBoundingClientRect();
        return [top + 1, bottom - 1].every((y) => it.contains(document.elementFromPoint(left + width / 2, y)));
      }), await name.innerText()).toBe(true);
    }
    // As dark as the limits.
    const floor = await page.locator('.limits').evaluate((limits) => getComputedStyle(limits).backgroundColor);
    for (const name of await page.locator('.names > :not(.over)').all()) await expect.soft(name).toHaveCSS('background-color', floor);
  });
}

test('every state has a sign of its own, the same in ring, list and overlay, and they are explained', async ({ page, app }) => {
  await open(page, app, '[Hurricane, x]\nDamage Control II\n\nWarp Scrambler II /offline\nWarp Disruptor II\n\n425mm AutoCannon II, EMP M\nCovert Ops Cloaking Device II');
  const signs = (at: Locator) => at.locator('.sign').evaluateAll((all) => all.map((sign) => [...sign.classList].find((name) => name !== 'sign' && !name.startsWith('svelte'))));
  for (const view of isPhone(page) ? [null] : ['Ring', 'Liste']) {
    if (view) await page.getByRole('button', { name: view, exact: true }).click();
    for (const [rack, slot, expected] of [['Low-Slots', 1, ['passive']], ['Mid-Slots', 1, ['offline']], ['Mid-Slots', 2, ['active']], ['High-Slots', 1, ['active']], ['High-Slots', 2, ['problem', 'online']]] as const) {
      expect(await signs(place(page, rack, slot))).toEqual(expected);
      await expect(place(page, rack, slot).locator('.sign').last()).toBeVisible();
      await place(page, rack, slot).focus();
      expect((await signs(info(page))).toSorted()).toEqual([...expected].toSorted());
    }
  }
  // The overlay of the slot is still there, and does not take the press.
  const explain = page.getByRole('button', { name: 'Zeichen erklären' });
  await explain.scrollIntoViewIfNeeded();
  await expect(info(page)).toBeVisible();
  await expect.poll(async () => {
    const [a, b] = [await box(info(page)), await box(explain)];
    return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  }).toBe(false);
  await explain.click();
  await expect(page.getByRole('dialog', { name: 'Zeichen und Bedienung' })).toContainText('überhitzt');
  expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
});

test('a siege module that is off says so below the cargo hold, and one click switches it on and off', async ({ page, app }) => {
  await open(page, app, '[Naglfar, x]\n\n\nSiege Module II\nQuad 800mm Repeating Cannon II, Hail XL');
  const dps = async () => Number((await page.getByRole('button', { name: /^DPS: / }).innerText()).replace(/[^\d,]/g, '').replace(',', '.'));
  const before = await dps();
  const way = (name: string) => page.locator('.limits').getByRole('button', { name: `Siege Module II ${name}` });
  const [off, on] = [way('aus Einschalten'), way('an Ausschalten')];
  await expect(off).toBeVisible();
  // Right below the cargo hold.
  const cargo = (await page.locator('.limits dt').filter({ hasText: 'Frachtraum' }).boundingBox())!;
  const below = (await off.boundingBox())!;
  expect(below.y).toBeGreaterThan(cargo.y);
  expect(below.y - cargo.y).toBeLessThan(90);
  await expect(place(page, 'High-Slots', 1)).toContainText('online, nicht aktiv');
  for (let round = 0; round < 2; round++) {
    await off.click();
    await expect(off).toHaveCount(0);
    await expect(message(page)).toHaveText('Siege Module II in High-Slot 1 ist jetzt aktiv.');
    expect(await dps()).toBeGreaterThan(before * 5);
    await expect(on).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(off).toBeFocused();
    await expect(message(page)).toHaveText('Siege Module II in High-Slot 1 ist jetzt online.');
    expect(await dps()).toBe(before);
  }
  expect((await new AxeBuilder({ page }).include('.limits').analyze()).violations).toEqual([]);
  if (process.env.SHOTS) {
    for (const [width, height] of isPhone(page) ? [[360, 800]] : [[1920, 950], [1280, 720]]) {
      await page.setViewportSize({ width: width!, height: height! });
      await page.screenshot({ path: `${process.env.SHOTS}/siege-${width}.png` });
    }
  }
});

test('near powergrid it is said what is missing with every module online', async ({ page, app }) => {
  await open(page, app, `[Rifter, x]\n\n\n${'650mm Artillery Cannon II /offline\n'.repeat(2)}`);
  await expect(page.getByText(/^Mit allen Modulen online: Powergrid [\d,]+\sMW zu wenig\.$/)).toBeVisible();
  await expect(page.locator('.tools')).not.toContainText('Das passt noch nicht');
  await expect(page.getByText(/Alles passt|Slots belegt/)).toHaveCount(0);
});

test('a turret that takes no ammunition has nothing to choose for it', async ({ page, app }) => {
  await open(page, app, '[Venture, x]\n\n\nMiner II\nMiner II');
  await point(place(page, 'High-Slots', 1));
  await expect(tool(page, /^Zustand:/)).toBeVisible();
  await expect(share(page)).toHaveCount(0);
});

test('from one of two weapons that are loaded alike the first press chooses all three, and that they differ is said', async ({ page, app }) => {
  await open(page, app, `[Hurricane, x]\n\n\n${GUN}, EMP M\n${GUN}, EMP M\n${GUN}, Fusion M`);
  const panel = page.locator('#panel-ammo');
  await expect(panel).not.toContainText('verschieden');
  await point(place(page, 'High-Slots', 1));
  await expect(share(page)).toHaveAccessibleName('Auswahl: alle 3 gleichen');
  await share(page).click();
  await expect(marks(page)).toHaveCount(3);
  await expect(panel.getByText('Geladen: verschieden')).toBeVisible();
});

test('the values come at once and the heat after them, in the room that was kept for it', async ({ page, app }) => {
  await open(page, app, `[Hurricane, x]\n\nLarge Shield Extender II\nWarp Scrambler II /overload\n\n${`${GUN}, EMP M\n`.repeat(3)}`);
  await point(place(page, 'Rigs', 1));
  type Seen = { text: string; width: number; height: number };
  await page.evaluate(() => {
    const seen: Seen[] = ((window as unknown as { seen: Seen[] }).seen = []);
    new MutationObserver(() => {
      const info = document.querySelector<HTMLElement>('.info');
      if (info) seen.push({ text: info.innerText, width: info.offsetWidth, height: info.offsetHeight });
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const taken = (label: string) => page.evaluate((label) => (window as unknown as { seen: Seen[] }).seen.splice(0).filter(({ text }) => text.includes(label)), label);
  for (const [rack, slot, value, label] of [['High-Slots', 2, 'DPS', 'Überhitzt hielte es'], ['Mid-Slots', 1, 'Schildpunkte', 'Hitze der Nachbarn'], ['Mid-Slots', 2, 'Reichweite', 'Überhitzt hält es']] as const) {
    await point(place(page, rack, slot));
    await expect(info(page)).toContainText(label);
    await expect(info(page)).not.toContainText('wird gerechnet');
    const seen = await taken(label);
    expect(seen[0]!.text, label).toContain(value);
    expect(seen[0]!.text, label).toContain('wird gerechnet');
    expect(seen.map(({ width, height }) => `${width} x ${height}`), label).toEqual(seen.map(() => `${seen[0]!.width} x ${seen[0]!.height}`));
  }
  // Nothing on the page tells it a second time.
  await expect(page.locator('[role=status], [aria-live]').filter({ hasText: /Überhitzt|Hitze/ })).toHaveCount(0);
  // Seen again for the same fit it is there at once.
  await point(place(page, 'High-Slots', 2));
  await expect(info(page)).toContainText('Zyklen (');
  expect((await taken('Überhitzt hielte es')).filter(({ text }) => text.includes('wird gerechnet'))).toEqual([]);
});

test('beside the slot stands how long an overheated module lasts, and what heat does to the one next to it', async ({ page, app }) => {
  await open(page, app, `[Hurricane, x]\n\nLarge Shield Extender II\nWarp Scrambler II /overload\n\n${`${GUN}, EMP M\n`.repeat(3)}`);
  const shots = async (name: string) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/3-${name}-${page.viewportSize()!.width}.png` });
  const span = /etwa \d+ bis \d+ Zyklen \([\d.]+ bis [\d.]+ (s|min)\)/;
  await point(place(page, 'High-Slots', 2));
  await expect(info(page).locator('dl > div', { hasText: 'Überhitzt hielte es' })).toContainText(span);
  await shots('hielte');
  await tool(page, /^Zustand:/).click();
  await expect(message(page)).toContainText('ist jetzt überhitzt');
  await point(place(page, 'High-Slots', 2));
  await expect(info(page).locator('dl > div', { hasText: 'Überhitzt hält es' })).toContainText(span);
  await shots('haelt');
  await point(place(page, 'Mid-Slots', 1));
  await expect(info(page).locator('dl > div', { hasText: 'Hitze der Nachbarn' })).toContainText(/brennt|hält in mehr als 9 von 10/);
  await shots('nachbar');
});

for (const view of ['Ring', 'Liste'] as const) {
  test(`in the view ${view} one weapon or all alike are chosen at the slot, in both directions and as in the panel`, async ({ page, app }) => {
    test.skip(isPhone(page) && view === 'Ring');
    await open(page, app, `[Hurricane, x]\n\n\n${`${GUN}, EMP M\n`.repeat(3)}Heavy Missile Launcher II`);
    if (!isPhone(page)) await page.getByRole('button', { name: view, exact: true }).click();
    const panel = page.getByRole('group', { name: 'Wie viele laden?' });
    const pressed = (name: string, is: boolean) => expect(panel.getByRole('button', { name })).toHaveAttribute('aria-pressed', String(is));
    const charge = (name: string) => page.locator('#panel-ammo li').getByRole('button', { name: new RegExp(`^${name}`) });
    await point(place(page, 'High-Slots', 2));
    await expect(marks(page)).toHaveCount(3);
    await expect(share(page)).toHaveAccessibleName('Auswahl: nur High-Slot 2');
    await share(page).click();
    await expect(marks(page)).toHaveCount(1);
    await expect(marks(page)).toHaveAttribute('data-slot', '1');
    await pressed('nur High-Slot 2', true);
    await expect(share(page)).toHaveAccessibleName('Auswahl: alle 3 gleichen');
    await expect(share(page)).toBeFocused();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/2-${view}-einer-${page.viewportSize()!.width}.png` });
    // The keyboard goes back, and forward again.
    await page.keyboard.press('Enter');
    await expect(marks(page)).toHaveCount(3);
    await pressed('alle 3 gleichen', true);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/2-${view}-alle-${page.viewportSize()!.width}.png` });
    await page.keyboard.press('Enter');
    // The way to the ammunition keeps the choice, and what the panel changes the slot knows.
    await tool(page, 'Munition wählen').click();
    await pressed('nur High-Slot 2', true);
    await panel.getByRole('button', { name: 'alle 3 gleichen' }).click();
    await point(place(page, 'High-Slots', 2));
    await expect(share(page)).toHaveAccessibleName('Auswahl: nur High-Slot 2');
    await share(page).click();
    // With the keyboard: on a phone the values lie over it, and the first press only closes them.
    await page.getByRole('button', { name: /^Alle \d+ Sorten zeigen$/ }).press('Enter');
    await charge('Fusion M').click();
    await expect(place(page, 'High-Slots', 2)).toContainText('Fusion M');
    await expect(place(page, 'High-Slots', 1)).toContainText('EMP M');

    // With something else in it there is still a way back to all, and it loads all, also with what the first one has.
    await point(place(page, 'High-Slots', 2));
    await expect(share(page)).toHaveAccessibleName('Auswahl: alle 3 gleichen');
    await share(page).click();
    await expect(marks(page)).toHaveCount(3);
    await pressed('alle 3 gleichen', true);
    await expect(page.locator('#panel-ammo li').getByText('geladen')).toHaveCount(0);
    // With the keyboard for the same reason as above.
    await charge('EMP M').press('Enter');
    for (const slot of [1, 2, 3]) await expect(place(page, 'High-Slots', slot)).toContainText('EMP M');
    // Undo leaves them chosen, and unloading reaches all of them.
    await page.keyboard.press('Control+z');
    await expect(place(page, 'High-Slots', 2)).toContainText('Fusion M');
    await expect(marks(page)).toHaveCount(3);
    await page.getByRole('button', { name: 'Munition entladen' }).click();
    for (const slot of [1, 2, 3]) await expect(place(page, 'High-Slots', slot)).toContainText('keine Munition geladen');
    await expect(message(page)).toHaveText(`Munition aus 3 × ${GUN} entladen.`);
    await page.keyboard.press('Control+z');

    // The way to the ammunition of another slot takes those with the same charge. That is neither one nor all.
    await point(place(page, 'High-Slots', 1));
    await tool(page, 'Munition wählen').click();
    await expect(marks(page)).toHaveCount(2);
    await pressed('alle 3 gleichen', false);
    await pressed('nur High-Slot 1', false);
    // One of its kind has nothing to switch.
    await point(place(page, 'High-Slots', 4));
    await expect(tool(page, 'Munition wählen')).toBeVisible();
    await expect(share(page)).toHaveCount(0);
  });
}

for (const [width, height] of [[1920, 950], [1366, 650], [1009, 720], [960, 475], [600, 900]] as const) {
  for (const hasTouch of [false, true]) {
    test.describe(hasTouch ? 'by finger' : 'by mouse', () => {
      test.use({ hasTouch, viewport: { width, height } });
      test(`six buttons stay in the ring and off every slot, ${width} x ${height}`, async ({ page, app }) => {
        test.skip(test.info().project.name === 'phone');
        await open(page, app, FULL);
        for (let slot = 1; slot <= 8; slot++) {
          await place(page, 'High-Slots', slot).focus();
          await expect(tools(page).getByRole('button')).toHaveCount(6);
          const [[ring], own, seats] = await Promise.all([page.locator('.ring'), tools(page).getByRole('button'), page.locator('.ring li:not(.out) > .place')].map((all) =>
            all.evaluateAll((them) => them.map((it) => it.getBoundingClientRect().toJSON() as { left: number; right: number; top: number; bottom: number })))) as [DOMRect[], DOMRect[], DOMRect[]];
          for (const [i, a] of own.entries()) {
            const name = `slot ${slot}, button ${i}`;
            expect.soft(a.left >= ring!.left && a.right <= ring!.right && a.top >= ring!.top && a.bottom <= ring!.bottom, `${name} in the ring`).toBe(true);
            for (const b of [...seats, ...own.slice(i + 1)]) expect.soft(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1, `${name} is apart`).toBe(true);
          }
        }
      });
    });
  }
}

test.describe('with a finger', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('a tap chooses the slot and opens nothing, and its buttons are large', async ({ page, app }) => {
    await open(page, app, FIT);
    const gun = place(page, 'High-Slots', 1);
    await expect(tools(page)).toHaveCount(0);
    await gun.tap();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(info(page)).toContainText(GUN);
    const over = await box(info(page));
    for (const button of await tools(page).getByRole('button').all()) {
      const one = await box(button);
      expect(Math.min(one.width, one.height)).toBeGreaterThanOrEqual(44);
      expect(one.x).toBeGreaterThanOrEqual(0);
      expect(one.x + one.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(one.x + one.width <= over.x || over.x + over.width <= one.x || one.y + one.height <= over.y || over.y + over.height <= one.y).toBe(true);
    }
    await tool(page, /^Zustand:/).tap();
    await expect(gun).toContainText('überhitzt');
    await expect(tools(page)).toHaveCount(1);
    await expect(tools(page).getByRole('button')).toHaveCount(6);
    await share(page).tap();
    await expect(marks(page)).toHaveCount(1);
    await share(page).tap();
    await expect(marks(page)).toHaveCount(2);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/2-finger-${page.viewportSize()!.width}.png` });
    await place(page, 'High-Slots', 2).tap();
    await expect(tools(page)).toHaveAccessibleName('Knöpfe für High-Slot 2');
    await tool(page, 'Entfernen').tap();
    await expect(place(page, 'High-Slots', 2)).toContainText('leer');
    await place(page, 'High-Slots', 2).tap();
    await expect(page.getByRole('dialog', { name: 'High-Slot 2: Modul einsetzen' })).toBeVisible();
    await page.keyboard.press('Escape');
    // Elsewhere closes it.
    await place(page, 'High-Slots', 1).tap();
    await page.getByText(/^EVE-Build/).tap();
    await expect(tools(page)).toHaveCount(0);
  });
});
