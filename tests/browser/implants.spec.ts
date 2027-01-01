import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { HUBS } from '../../src/lib/market/places.ts';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { expect, forgetPrices, test, withoutDraft } from './server.ts';
import { within } from '../limit.ts';

const { sde } = initEngineFromFiles();

const caracal = (systems: number, ...mids: string[]) => `[Caracal, x]\n${'Ballistic Control System II\n'.repeat(systems)}\n${mids.join('\n')}\n\n${'Heavy Missile Launcher II\n'.repeat(5)}`;
/** 4.5 MW over. */
const LITTLE = caracal(2, 'Large Shield Extender II', 'Large Shield Extender II', 'Medium Shield Extender II', '10MN Afterburner II');
const BOTH = caracal(4, '50MN Microwarpdrive II', '50MN Microwarpdrive II', 'Warp Scrambler II', 'Multispectrum Shield Hardener II');
const MUCH = `[Hurricane, x]\n${'800mm Steel Plates II\n'.repeat(4)}\n\n${'720mm Howitzer Artillery II\n'.repeat(4)}`;
const FIRST = "Zainou 'Gnome' Shield Upgrades SU-602";

const isPhone = (page: Page) => page.viewportSize()!.width < 700;
const box = async (part: Locator) => (await part.boundingBox())!;
const row = (page: Page, limit = 'powergrid') => page.locator(`.limits [data-over=${limit}]`);
const sign = (page: Page, limit = 'powergrid') => page.locator(`.names [data-over=${limit}]`);
const panel = (page: Page) => page.getByRole('dialog', { name: /^(Diese Implantate lösen es|Zwei zusammen lösen es|Kein Implantat reicht)$/ });
const offers = (page: Page) => panel(page).getByRole('listitem');
const worn = (page: Page, name: string) => page.locator('[data-place=implant]', { hasText: name });

let problems: string[];
test.beforeEach(async ({ page }) => {
  await withoutDraft(page);
  problems = [];
  page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

async function open(page: Page, app: { url: string }, text: string) {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByRole('button', { name: /^DPS/ })).toBeVisible();
}
const overlap = (a: Awaited<ReturnType<typeof box>>, b: typeof a) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('says in percent and in MW how much is too much, at the ring and in the table', async ({ page, app }) => {
  await open(page, app, LITTLE);
  await expect(row(page)).toHaveText(/^Powergrid 4,5\sMW zu viel \(0,6\s%\) −4,5 frei von 787,5\sMW$/);
  if (!isPhone(page)) await expect(sign(page)).toHaveAccessibleName(/^Powergrid 100,6\s%\s?, 0,6\s% zu viel$/);
  await expect(row(page, 'cpu')).toHaveCount(0);
  await open(page, app, '[Rifter, x]\n\n\n\n\n\nHobgoblin II x9');
  await expect(row(page, 'droneBay')).toHaveText(/^Drohnenhangar 45\sm³ zu viel −45 frei von 0\sm³$/);
});

test('pointing at it offers implants, the way to them does not close it, and a click puts one in', async ({ page, app }) => {
  test.skip(isPhone(page));
  await open(page, app, LITTLE);
  const slots = () => page.locator('.ring .place').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ x, y }) => `${x} ${y}`).join());
  const before = await slots();
  const from = await box(sign(page));
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await expect(offers(page).first()).toContainText(FIRST);
  await expect(offers(page).first()).toContainText(/Slot 6.*danach 0,7\sMW frei/s);
  await expect(offers(page)).toHaveCount(8);
  await expect(panel(page).getByRole('button', { name: /^Alle \d+ zeigen$/ })).toBeVisible();
  expect(overlap(await box(panel(page)), await box(sign(page)))).toBe(false);
  expect(await slots()).toBe(before);
  const to = await box(offers(page).first());
  await page.mouse.move(to.x + 20, to.y + 10, { steps: 12 });
  await page.waitForTimeout(500);
  await expect(panel(page)).toBeVisible();
  await page.mouse.down();
  await page.mouse.up();
  await expect(panel(page)).toHaveCount(0);
  await expect(row(page)).toHaveCount(0);
  await expect(sign(page)).toHaveCount(0);
  await expect(page.locator('.limits [data-limit=powergrid] button')).toBeFocused();
  await expect(worn(page, FIRST)).toHaveCount(1);
  await expect(page.locator('[aria-live]').filter({ hasText: `${FIRST} eingesetzt.` })).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(worn(page, FIRST)).toHaveCount(0);
  await expect(row(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rückgängig', exact: true })).toHaveAttribute('aria-disabled', 'true');
});

test('leaving it closes it, and one that only passes by opens nothing', async ({ page, app }) => {
  test.skip(isPhone(page));
  await open(page, app, LITTLE);
  await row(page).hover();
  await expect(panel(page)).toBeVisible();
  await page.mouse.move(700, 5);
  await expect(panel(page)).toHaveCount(0);
  const { x, y } = await box(row(page));
  await page.mouse.move(x + 20, y + 20);
  await page.mouse.move(x + 20, y + 300);
  await page.waitForTimeout(400);
  await expect(panel(page)).toHaveCount(0);
  // Closed with Escape it stays closed while the pointer rests there.
  await row(page).hover();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.move(x + 25, y + 22);
  await page.waitForTimeout(400);
  await expect(panel(page)).toHaveCount(0);
});

for (const [name, fit, waits, heads] of [
  ['both values', BOTH, 'Sucht noch Implantate, die beides lösen …', ['Zwei zusammen lösen CPU und Powergrid', 'Einzeln lösen sie nur Powergrid']],
  ['one value', LITTLE, 'Jedes Implantat wird mit dem ganzen Fit durchgerechnet …', []],
] as const) {
  test(`with ${name} over nothing moves that is already shown`, async ({ page, app }) => {
    await open(page, app, fit);
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    // Looked at in the page, because the way to the test takes longer than the calculation.
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { seen });
      const look = () => {
        const box = document.querySelector('[role=dialog][popover]');
        if (box) seen.push([...box.querySelectorAll('li')].map((li) => {
          const { y, height } = li.getBoundingClientRect();
          return `${[...li.querySelectorAll('b')].map((name) => name.textContent).join(' + ')} ${Math.round(y)} ${Math.round(height)}`;
        }).join('|') || box.querySelector('[role=status]:not(.hidden)')!.textContent);
        requestAnimationFrame(look);
      };
      look();
    });
    await row(page).focus();
    await expect(offers(page).first()).toBeVisible({ timeout: 20_000 });
    // Looked at before and after the prices are there.
    await expect(offers(page).filter({ hasText: 'ISK' }).first()).toBeVisible({ timeout: 20_000 });
    await expect(offers(page).filter({ hasText: 'Preis lädt' })).toHaveCount(0, { timeout: 20_000 });
    await page.waitForTimeout(500);
    const seen = [...new Set(await page.evaluate(() => (window as unknown as { seen: string[] }).seen))];
    // The sentence, and then the whole answer at once.
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(waits);
    await expect(panel(page).getByRole('heading', { level: 4 })).toHaveText([...heads]);
  });
}

test('a slow way over the row below does not change what the window is about', async ({ page, app }) => {
  test.skip(isPhone(page));
  await open(page, app, BOTH);
  for (const at of [0, 1]) {
    await page.mouse.move(700, 5);
    await expect(panel(page)).toHaveCount(0);
    const from = await box(row(page, 'cpu'));
    const start = { x: from.x + 40, y: from.y + from.height / 2 };
    await page.mouse.move(start.x, start.y);
    await expect(offers(page).nth(at)).toBeVisible();
    // Straight there in 900 ms, over the row of the powergrid.
    const to = await box(offers(page).nth(at));
    for (let i = 1; i <= 30; i++) {
      await page.mouse.move(start.x + ((to.x + 20 - start.x) * i) / 30, start.y + ((to.y + to.height / 2 - start.y) * i) / 30);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(400);
    await expect(panel(page)).toContainText('CPU: ');
  }
  // Who rests there means it.
  await row(page).hover();
  await expect(panel(page)).toContainText('Powergrid: ');
});

test('when the limit is kept again the focus goes to its value', async ({ page, app }) => {
  await open(page, app, LITTLE);
  await row(page).focus();
  await offers(page).first().getByRole('button').click();
  await page.keyboard.press('Control+z');
  await row(page).focus();
  await expect(offers(page)).toHaveCount(8);
  await page.keyboard.press('Control+y');
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('.limits [data-limit=powergrid] button')).toBeFocused();
});

test('when the limit is kept again while the window still loads, its value has the focus and nothing opens', async ({ page, app }) => {
  await open(page, app, LITTLE);
  await page.getByRole('tab', { name: /^Laderäume/ }).click({ timeout: 1000 }).catch(() => {});
  await page.getByRole('button', { name: 'Implantat hinzufügen' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type(FIRST);
  await page.keyboard.press('Enter');
  await expect(row(page)).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(row(page)).toBeVisible();
  const { promise, resolve: load } = Promise.withResolvers<void>();
  let asked = 0;
  await page.route((url) => url.pathname.startsWith('/_app/'), async (route) => {
    asked++;
    await promise;
    await route.continue();
  });
  await row(page).focus();
  await expect.poll(() => asked).toBeGreaterThan(0);
  await page.keyboard.press('Control+y');
  const value = page.locator('.limits [data-limit=powergrid] button');
  await expect(value).toBeFocused();
  load();
  await page.waitForTimeout(500);
  await expect(value).toBeFocused();
  await expect(panel(page)).toHaveCount(0);
});

test('from inside the window the focus goes to the value too when the limit is kept again', async ({ page, app }) => {
  await open(page, app, LITTLE);
  await row(page).focus();
  await offers(page).first().getByRole('button').click();
  await page.keyboard.press('Control+z');
  await row(page).focus();
  await offers(page).nth(1).getByRole('button').focus();
  await page.keyboard.press('Control+y');
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('.limits [data-limit=powergrid] button')).toBeFocused();
});

test('says why none is enough when what helps breaks the other limit', async ({ page, app }) => {
  const tight = caracal(4, ...Array<string>(3).fill('Large Shield Extender II'), ...Array<string>(2).fill('Multispectrum Shield Hardener II'));
  const set = [1, 2, 3, 4].map((n) => `Genolution Core Augmentation CA-${n}`);
  for (const [worn, said] of [[set, 'Was hier hilft, bringt dafür CPU über die Grenze.'], [[], 'Nicht mitgezählt ist, was dafür CPU über die Grenze bringt.']] as const) {
    await open(page, app, `${tight}\n\n\n\n${[...worn, "Zainou 'Gypsy' CPU Management EE-606"].join('\n')}`);
    await row(page).focus();
    await expect(panel(page)).toContainText(said);
  }
});

test('in a low window the fox leaves the limits free when both values are over', async ({ page, app }) => {
  test.skip(isPhone(page));
  await page.setViewportSize({ width: 1366, height: 650 });
  await open(page, app, BOTH);
  const fox = page.locator('.says');
  await expect(fox.getByRole('button', { name: /^Weiter/ })).toBeVisible();
  await expect(fox.getByRole('button')).toHaveCount(3);
  const limits = await box(page.locator('.limits'));
  expect((await box(fox)).y).toBeGreaterThanOrEqual(limits.y + limits.height);
  for (const button of await fox.getByRole('button').all()) expect((await box(button)).height).toBeGreaterThanOrEqual(44);
});

test('cargo over its limit still says where the value comes from, and the frame of the focus covers no letters', async ({ page, app }) => {
  await open(page, app, '[Rifter, x]\n\n\n\n\n\n\nLarge Shield Extender II x99');
  const cargo = page.locator('.limits').getByRole('button', { name: /^Frachtraum .* zu viel .*, zeigen, woher der Wert kommt$/ });
  await cargo.focus();
  await expect(panel(page)).toHaveCount(0);
  const { inner, words } = await cargo.evaluate((button) => {
    const own = button.getBoundingClientRect();
    const all = [...button.querySelectorAll('.label, .free')].map((part) => {
      const range = document.createRange();
      range.selectNodeContents(part);
      return range.getBoundingClientRect();
    });
    return { inner: [own.left + 3, own.right - 3], words: [Math.min(...all.map(({ left }) => left)), Math.max(...all.map(({ right }) => right))] };
  });
  expect(words[0]).toBeGreaterThanOrEqual(inner[0]!);
  expect(words[1]).toBeLessThanOrEqual(inner[1]!);
  // The words stand where those of the row above do.
  const above = await page.locator('.limits [data-limit=droneBandwidth], .limits [data-limit=calibration]').last().locator('dd').evaluate((dd) => dd.getBoundingClientRect().right);
  if (!isPhone(page)) expect(Math.abs(words[1]! - above)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog').getByRole('heading', { name: /^Frachtraum: / })).toBeVisible();
});

test('an answer belongs to the fit it was asked for', async ({ page, app }) => {
  await open(page, app, BOTH);
  await row(page).focus();
  await expect(offers(page).first()).toBeVisible();
  await expect(panel(page)).not.toContainText('ersetzt');
  await row(page, 'cpu').focus();
  await offers(page).filter({ hasText: 'EE-602' }).getByRole('button').click();
  await expect(row(page, 'cpu')).toHaveCount(0);
  await row(page).focus();
  await expect(offers(page).filter({ hasText: "ersetzt Zainou 'Gypsy' CPU Management EE-602" }).first()).toBeVisible();
});

test('by keyboard: the focus opens it, Tab goes into it, Escape comes back, Enter puts one in', async ({ page, app }) => {
  await open(page, app, LITTLE);
  await row(page).focus();
  await expect(offers(page)).toHaveCount(8);
  await page.keyboard.press('Tab');
  await expect(offers(page).first().getByRole('button')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(row(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await panel(page).getByRole('button', { name: /^Alle \d+ zeigen$/ }).press('Enter');
  await expect(offers(page)).toHaveCount(12);
  await expect(offers(page).nth(8).getByRole('button')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row(page)).toHaveCount(0);
  await expect(page.locator('.limits [data-limit=powergrid] button')).toBeFocused();
});

test('when no implant is enough it says what is missing and what else helps', async ({ page, app }) => {
  await open(page, app, MUCH);
  await row(page).focus();
  await expect(panel(page)).toHaveAccessibleName('Kein Implantat reicht');
  await expect(panel(page)).toContainText(/Es fehlen auch mit den besten zwei noch 268,4\sMW\./);
  await expect(panel(page)).toContainText('Schalte ein Modul offline oder ersetze es');
});

test('with both over, what solves both stands first, and the hint of the fox leads there', async ({ page, app }) => {
  await open(page, app, BOTH);
  await page.getByRole('region', { name: 'Hinweise der Füchsin' }).getByRole('button', { name: 'Implantate zeigen' }).focus();
  await expect(panel(page)).toContainText('CPU: ');
  const pairs = offers(page).filter({ hasText: 'löst CPU und Powergrid' });
  await expect(pairs).toHaveCount(5);
  await expect(panel(page).getByRole('heading', { name: 'Zwei zusammen lösen CPU und Powergrid' })).toBeVisible();
  await expect(pairs.first().locator('.part')).toHaveCount(2);
  await expect(offers(page).first()).toContainText('löst CPU und Powergrid');
  await pairs.first().getByRole('button').click();
  await expect(page.locator('.limits [data-over]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Rückgängig', exact: true }).click();
  await expect(page.locator('.limits [data-over]')).toHaveCount(2);
});

test('implants that do not count are only shown, with the way to those of the fit', async ({ page, app }) => {
  await open(page, app, LITTLE);
  if (await page.getByRole('tab', { name: 'Pilot' }).count()) await page.getByRole('tab', { name: 'Pilot' }).click();
  await page.getByRole('combobox', { name: 'Implantate' }).selectOption('none');
  await row(page).focus();
  await expect(offers(page)).toHaveCount(8);
  await expect(offers(page).getByRole('button')).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Implantate aus dem Fit nehmen' }).press('Enter');
  await expect(offers(page).getByRole('button')).toHaveCount(8);
});

test('the way to where the value comes from is still there', async ({ page, app }) => {
  await open(page, app, LITTLE);
  await row(page).focus();
  await panel(page).getByRole('button', { name: 'Woher der Wert kommt' }).press('Enter');
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Powergrid: 792 von 787,5' })).toBeVisible();
});

for (const size of [{ width: 1920, height: 950 }, { width: 1366, height: 650 }, { width: 1024, height: 800 }, { width: 360, height: 740 }]) {
  test(`stands in the window and beside its sign, and is accessible, ${size.width} x ${size.height}`, async ({ page, app }) => {
    test.skip(isPhone(page) !== size.width < 700);
    await page.setViewportSize(size);
    await open(page, app, BOTH);
    for (const trigger of await page.locator('[data-over]:visible').all()) {
      await trigger.focus();
      await expect(offers(page).first()).toBeVisible();
      const [own, at] = [await box(panel(page)), await box(trigger)];
      expect.soft(overlap(own, at)).toBe(false);
      expect.soft(Math.min(own.x, own.y, size.width - own.x - own.width, size.height - own.y - own.height)).toBeGreaterThanOrEqual(0);
      expect.soft(own.height).toBeGreaterThan(200);
      expect.soft(Math.min(at.width, at.height)).toBeGreaterThanOrEqual(44);
    }
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('never holds up the page for long, also on a slow computer', async ({ page, app }) => {
  await open(page, app, BOTH);
  await page.evaluate(() => {
    const long: number[] = [];
    Object.assign(window, { long });
    new PerformanceObserver((list) => long.push(...list.getEntries().map(({ duration }) => duration))).observe({ type: 'longtask' });
  });
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await row(page).focus();
  await expect(offers(page).first()).toBeVisible({ timeout: 30_000 });
  await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  expect(Math.max(0, ...(await page.evaluate(() => (window as unknown as { long: number[] }).long)))).toBeLessThan(within(200));
});

test('each implant has its price at the chosen place, or says why not, in the order of before', async ({ page, app, eve, login, databaseUrl }) => {
  await forgetPrices(databaseUrl);
  const owner = 90000079;
  if (!eve.characters.some(({ id }) => id === owner)) eve.characters.push({ ...eve.characters[0]!, id: owner, name: 'Kopf Testpilot', owner: 'owner-head' });
  await open(page, app, LITTLE);
  await row(page).focus();
  await expect(offers(page)).toHaveCount(8);
  const names = await offers(page).locator('b').allTextContents();
  await page.keyboard.press('Escape');
  const idOf = (name: string) => sde.typeByName(name)!.id;
  names.forEach((name, i) => {
    for (const { id, region } of HUBS) eve.orders.set(`${region} ${idOf(name)}`, i === 2 ? [] : [{ price: (9 - i) * 1_000_000, volume_remain: 5, location_id: id }]);
  });
  // Those of the first visit are stored.
  await forgetPrices(databaseUrl);
  eve.characters.find(({ id }) => id === owner)!.assets = [{ type_id: idOf(names[1]!), quantity: 1 }];
  await login(page, owner);
  // One answer that has nothing for one of them.
  await page.route('**/preise', async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    for (const place of answer.places) for (const item of place.items) if (item.type === idOf(names[3]!)) Object.assign(item, { state: 'unknown', found: 0, total: 0 });
    await route.fulfill({ response, json: answer });
  });
  await open(page, app, LITTLE);
  await row(page).focus();
  await expect(panel(page)).toContainText('Preise in Jita');
  await expect(offers(page).nth(0)).toContainText(/9,00\sMio\. ISK/);
  await expect(offers(page).nth(1)).toContainText('hast du schon');
  await expect(offers(page).nth(1)).not.toContainText('ISK');
  await expect(offers(page).nth(2)).toContainText('nicht zu haben');
  await expect(offers(page).nth(3)).toContainText('Preis unbekannt');
  await expect(offers(page).nth(4)).toContainText(/5,00\sMio\. ISK/);
  expect(await offers(page).locator('b').allTextContents()).toEqual(names);
  eve.orders.clear();
});

test('when the window cannot be loaded it says so, once, and on a click again', async ({ page, app }) => {
  await open(page, app, LITTLE);
  const cut = (url: URL) => url.pathname.startsWith('/_app/');
  await page.route(cut, (route) => route.abort());
  await row(page).focus();
  const alert = page.getByRole('dialog').getByRole('alert');
  await expect(alert).toContainText('Das ließ sich nicht laden.');
  await page.keyboard.press('Escape');
  await expect(alert).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(alert).toHaveCount(0);
  await row(page).click();
  await expect(alert).toBeVisible();
  problems = problems.filter((text) => !/ERR_FAILED|dynamically imported/.test(text));
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true });
  test('a tap opens it, one beside it closes it, and one on an implant puts it in', async ({ page, app }) => {
    await open(page, app, LITTLE);
    await row(page).tap();
    await expect(offers(page)).toHaveCount(8);
    await page.locator('h2, h1').first().dispatchEvent('pointerdown', { pointerType: 'touch', bubbles: true });
    await expect(panel(page)).toHaveCount(0);
    await row(page).tap();
    await offers(page).first().getByRole('button').tap();
    await expect(row(page)).toHaveCount(0);
  });
});
