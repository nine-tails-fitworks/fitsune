import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, HANGAR_PILOT, test, withoutDraft } from './server.ts';

// Drones, implants, boosters and cargo: tiles beside the ring, lines in the list and where nobody can point.
const CARGO = [
  'Antimatter Charge M x4', 'Caldari Navy Antimatter Charge M x8560', 'Nanite Repair Paste x55', 'Optimal Range Script x1', 'Scan Resolution Script x1', 'Shadow Iridium Charge M x976',
  'Shadow Tungsten Charge M x792', 'Tracking Speed Script x1', 'Void M x2000', 'Null M x1500', 'Cap Booster 50 x12', 'Mobile Depot x1',
];
const FULL = `[Vexor, Voller Laderaum]
Damage Control II
Drone Damage Amplifier II

10MN Afterburner II

250mm Railgun II, Antimatter Charge M



Hammerhead II x5
Hornet EC-300 x5


High-grade Snake Alpha
High-grade Snake Beta
Inherent Implants 'Noble' Repair Systems RS-605

Standard Blue Pill Booster
Standard Drop Booster


${CARGO.join('\n')}`;
const AMMO = ['EMP', 'Fusion', 'Phased Plasma', 'Titanium Sabot', 'Depleted Uranium', 'Nuclear', 'Proton', 'Carbonized Lead'].flatMap((name) => ['S', 'M', 'L'].map((size) => `${name} ${size} x10`));

const hold = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const tip = (page: Page) => page.locator('#panel-holds .tip');

async function open(page: Page, app: { url: string }, text = FULL) {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
  const tab = page.getByRole('tab', { name: /^Laderäume/ });
  if (await tab.count()) await tab.click();
}
/** How many parts the holds have, and which of them are not in sight. */
const seen = (page: Page) =>
  page.locator('#panel-holds').evaluate((panel) => {
    const parts = [...panel.querySelectorAll('h3, .add, .tile')];
    return {
      count: parts.length,
      covered: parts.flatMap((part) => {
        const { left, right, top, bottom } = part.getBoundingClientRect();
        const there = [[left + 3, top + 3], [right - 3, bottom - 3]].every(([x, y]) => part.contains(document.elementFromPoint(x!, y!)));
        return there ? [] : [part.textContent];
      }),
    };
  });

/** Where each of them is. */
const tiles = (page: Page) => page.locator('#panel-holds .tile').evaluateAll((all) => all.map((tile) => tile.getBoundingClientRect()).map(({ x, y }) => `${x} ${y + scrollY}`));

test.beforeEach(({ page }) => withoutDraft(page));

for (const size of [{ width: 1920, height: 950 }, { width: 1366, height: 650 }]) {
  test.describe(`at ${size.width} x ${size.height}`, () => {
    test.skip(({ viewport }) => viewport!.width < 700);
    test.use({ viewport: size });

    test('drones, implants, boosters and twelve kinds of cargo are in sight without scrolling', async ({ page, app }) => {
      await open(page, app);
      const { count, covered } = await seen(page);
      expect(count).toBe(4 + 4 + 19);
      expect(covered).toEqual([]);
      for (const target of await page.locator('#panel-holds button').all()) {
        const { width, height } = (await target.boundingBox())!;
        expect.soft(Math.min(width, height), await target.innerText()).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
      await expect(hold(page, 'Drohnen')).toContainText('5 von 5 im All');
      await expect(hold(page, 'Fracht')).toContainText(/[\d,]+ von 480\sm³/);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });

    test('with more than has room the panel scrolls in itself, and its edge says so', async ({ page, app }) => {
      await open(page, app, `${FULL}\n${AMMO.join('\n')}`);
      const last = hold(page, 'Fracht').locator('.tile').last();
      // The shade stays at the lower edge until the end of the panel covers it.
      const edge = () => page.locator('#panel-holds').evaluate((panel) => {
        const [shade, end] = ['.shade', '.end'].map((name) => panel.querySelector(name)!.getBoundingClientRect());
        return shade!.bottom <= innerHeight - 20 && end!.top - shade!.top > 2;
      });
      expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
      expect(await edge()).toBe(true);
      await last.focus();
      await page.mouse.move(size.width < 1500 ? 1200 : 1050, size.height - 120);
      await page.mouse.wheel(0, 5000);
      await expect.poll(edge).toBe(false);
      const box = (await last.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(size.height - 24);
    });
  });
}

test('with the keyboard every tile says what it is, moves nothing and opens its menu', async ({ page, app }) => {
  await open(page, app);
  const before = await tiles(page);
  const drones = hold(page, 'Drohnen');
  await drones.getByRole('button', { name: 'Drohne hinzufügen' }).focus();
  for (const [name, state, sign] of [['5 × Hammerhead II', 'gestartet', 'active'], ['5 × Hornet EC-300', 'im Hangar', 'docked']] as const) {
    await page.keyboard.press('Tab');
    const tile = drones.getByRole('button', { name: `${name} ${state}` });
    await expect(tile).toBeFocused();
    await expect(tip(page)).toBeVisible();
    await expect(tip(page)).toContainText(name);
    await expect(tip(page)).toContainText(state);
    await expect(tile.locator(`.sign.${sign}`)).toBeVisible();
  }
  expect(await tiles(page)).toEqual(before);
  await page.keyboard.press('Escape');
  await expect(tip(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  const menu = page.getByRole('dialog');
  await expect(menu).toContainText('Hornet EC-300');
  await expect(tip(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(drones.getByRole('button', { name: /Hornet/ })).toBeFocused();
});

test('pointing at a tile shows its name, quantity and what is wrong with it', async ({ page, app }) => {
  // Both boosters want the same place.
  await open(page, app, FULL.replace('Standard Drop Booster', 'Standard Exile Booster'));
  await hold(page, 'Fracht').getByRole('button', { name: /^8\.560 ×/ }).hover();
  await expect(tip(page)).toHaveText(/^\s*8\.560 × Caldari Navy Antimatter Charge M\s*$/);
  const booster = hold(page, 'Booster').getByRole('button', { name: /Exile/ });
  await expect(booster.locator('.sign.problem')).toBeVisible();
  await booster.hover();
  await expect(tip(page)).toContainText('der Platz ist schon belegt');
  await page.mouse.move(2, 2);
  await expect(tip(page)).toHaveCount(0);
});

test('a large quantity stays on one line in its tile', async ({ page, app }) => {
  await open(page, app, '[Rifter, x]\n\n\n\n\n\n\nEMP S x99999\nFusion S x200000\nNuclear S x1230000\nProton S x12300000\nPhased Plasma S x4294000000');
  const counts = await hold(page, 'Fracht').locator('.count').evaluateAll((all) => all.map((count) => {
    const [own, tile] = [count.getBoundingClientRect(), count.closest('.tile')!.getBoundingClientRect()];
    return { text: count.textContent, lines: Math.round(count.scrollHeight / parseFloat(getComputedStyle(count).lineHeight)), inside: own.left >= tile.left + 1 && own.right <= tile.right };
  }));
  expect(counts).toHaveLength(5);
  for (const { text, lines, inside } of counts) expect([text, lines, inside]).toEqual([text, 1, true]);
});

test('a group without parts is one line', async ({ page, app }) => {
  await open(page, app, '[Rifter, Test]');
  for (const name of ['Drohnen', 'Implantate', 'Booster', 'Fracht']) expect((await hold(page, name).boundingBox())!.height, name).toBeLessThanOrEqual(46);
});

test('a saved fit that is only read says the names of its tiles too, and moves nothing when the engine takes over', async ({ page, app, login }) => {
  await login(page, HANGAR_PILOT);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(FULL);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  const { promise, resolve: run } = Promise.withResolvers<void>();
  await page.route('**/daten/**', async (route) => {
    await promise;
    await route.continue();
  });
  await page.reload();
  const tab = page.getByRole('tab', { name: /^Laderäume/ });
  if (await tab.count()) await tab.click();
  const drones = hold(page, 'Drohnen');
  await expect(drones.getByRole('button')).toHaveCount(0);
  await drones.locator('.tile').last().hover();
  await expect(tip(page)).toContainText('5 × Hornet EC-300');
  await page.mouse.move(2, 2);
  await page.locator('h1').first().click();
  for (let i = 0; i < 80 && !(await tip(page).count()); i++) await page.keyboard.press('Tab');
  await expect(tip(page)).toContainText('5 × Hammerhead II');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  const before = await tiles(page);
  run();
  await expect(drones.getByRole('button', { name: 'Drohne hinzufügen' })).toBeVisible();
  expect(await tiles(page)).toEqual(before);
});

/** Of every part: whether its whole name can be read, and how high its line is. */
const names = (page: Page) =>
  page.locator('#panel-holds .tile').evaluateAll((all) =>
    all.map((tile) => {
      const text = document.createRange();
      text.selectNodeContents(tile.querySelector('.name')!);
      const [name, line] = [text.getBoundingClientRect(), tile.getBoundingClientRect()];
      const shown = getComputedStyle(tile.querySelector('.text')!).clipPath === 'none';
      return { readable: shown && name.left >= line.left && name.right <= line.right && name.bottom <= line.bottom && line.right <= innerWidth, height: Math.round(line.height) };
    }),
  );

test('in the list there is one low line for each part, with its name', async ({ page, app }) => {
  // A narrow window has no choice.
  test.skip(page.viewportSize()!.width < 700);
  await open(page, app);
  await page.getByRole('group', { name: 'Ansicht der Slots' }).getByRole('button', { name: 'Liste' }).click();
  await expect.poll(async () => (await names(page)).every(({ readable }) => readable)).toBe(true);
  const lines = await names(page);
  expect(lines).toHaveLength(19);
  for (const { height } of lines.slice(0, 2)) expect(height).toBeLessThanOrEqual(32);
  await hold(page, 'Drohnen').getByRole('button', { name: /Hornet/ }).focus();
  await expect(tip(page)).toBeHidden();
  // Two beside each other where there is room.
  await page.setViewportSize({ width: 1366, height: 650 });
  await page.getByRole('tab', { name: /^Laderäume/ }).click();
  const [first, second] = [await hold(page, 'Fracht').locator('.tile').first().boundingBox(), await hold(page, 'Fracht').locator('.tile').nth(1).boundingBox()];
  expect(second!.y).toBe(first!.y);
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 740 } });
  test('the names are there without a tap, in lines that can be hit', async ({ page, app }) => {
    await open(page, app);
    const lines = await names(page);
    expect(lines).toHaveLength(19);
    for (const { readable, height } of lines) {
      expect(readable).toBe(true);
      expect(height).toBeGreaterThanOrEqual(44);
    }
    await expect(hold(page, 'Drohnen').getByText('im Hangar')).toBeVisible();
    await hold(page, 'Drohnen').getByRole('button', { name: /Hornet/ }).tap();
    await expect(page.getByRole('dialog')).toContainText('Hornet EC-300');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});
