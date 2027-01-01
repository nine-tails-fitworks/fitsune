import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { catalogOf } from '../../src/lib/bench/catalog.ts';
import { percent } from '../../src/lib/bench/format.ts';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { importFit } from '../../src/lib/sim/engine.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { TARGETS } from '../../src/lib/sim/target.ts';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import { compareCharges } from '../compare-charges.ts';
import { COMPARE_PILOT, expect, test, tool, withoutDraft } from './server.ts';

const { sde } = initEngineFromFiles();
const HURRICANE = readReferenceFits().find(({ name }) => name === 'projectile-long-hurricane')!.text;
const GUN = '650mm Artillery Cannon II';
const id = (name: string) => sde.typeByName(name)!.id;
/** One hint: it needs too much powergrid. */
const POWER = '[Hurricane, x]\n\n500MN Microwarpdrive II\n500MN Microwarpdrive II';
const BROKEN = `[Rifter, zu viel]\n${'Damage Control II\n'.repeat(3)}\n50MN Microwarpdrive II\nLarge Shield Extender II\nLarge Shield Extender II\n\n${'Heavy Neutron Blaster II\n'.repeat(4)}`;

let problems: string[];
test.beforeEach(async ({ page }) => {
  await withoutDraft(page);
  problems = [];
  page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

async function check(page: Page, name: string) {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
  for (const target of await page.locator('main :is(button, select, summary, .links a, label:has([type=checkbox])):visible').all()) {
    const { width, height } = (await target.boundingBox())!;
    expect.soft(Math.min(width, height), `${name}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
  }
}

test.describe('two fits', () => {
  /** Gives the id. */
  async function save(page: Page, app: { url: string }, text: string): Promise<string> {
    await page.goto(`${app.url}/fits`);
    await page.getByLabel(/^Fit als Text/).fill(text);
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    return page.url().split('/').at(-1)!;
  }
  const row = (page: Page, name: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });

  test('the menu of the tools takes a click while the page starts', async ({ page, app, login }) => {
    await login(page, COMPARE_PILOT);
    const fit = await save(page, app, '[Rifter, Menü]');
    // The scripts come late, as with a slow line.
    await page.route('**/*.js', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.continue().catch(() => {});
    });
    await page.goto(`${app.url}/fits/${fit}`, { waitUntil: 'commit' });
    await page.getByRole('button', { name: 'Werkzeuge', exact: true }).click();
    const menu = page.getByRole('group', { name: 'Werkzeuge' });
    await expect(menu).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('button', { name: 'Speichern' })).toBeVisible();
    await expect(menu).toBeVisible();
  });

  test('the page stands still when the menu of the tools opens', async ({ page, app }) => {
    await page.goto(`${app.url}/werkbank`);
    await page.getByLabel(/^Fit als Text/).fill('[Rifter, x]');
    await page.getByRole('button', { name: 'Fit zeigen' }).click();
    const button = page.getByRole('button', { name: 'Werkzeuge', exact: true });
    await expect(button).toBeVisible();
    for (const down of [0, 60, 120]) {
      await page.evaluate((y) => {
        scrollTo(0, y);
        const at = [scrollY];
        Object.assign(window, { at });
        addEventListener('scroll', () => at.push(scrollY));
      }, down);
      // Not button.click(), which scrolls by itself.
      const { x, y, width: wide, height } = (await button.boundingBox())!;
      await page.mouse.click(x + wide / 2, y + height / 2);
      await expect(page.getByRole('group', { name: 'Werkzeuge' }).getByRole('button').first()).toBeFocused();
      await page.waitForTimeout(200);
      const at = await page.evaluate(() => (window as unknown as { at: number[] }).at);
      expect([...new Set(at)], `from ${down}`).toEqual([at[0]]);
      await page.keyboard.press('Escape');
    }
  });

  test('the focus stays with the menu of the tools when the window grows and its entry goes', async ({ page, app, login }) => {
    test.skip(page.viewportSize()!.width < 1000);
    await login(page, COMPARE_PILOT);
    await page.goto(`${app.url}/fits/${await save(page, app, '[Rifter, breiter]')}`);
    await page.setViewportSize({ width: 1100, height: 800 });
    const button = page.getByRole('button', { name: 'Werkzeuge', exact: true });
    await button.click();
    await expect(page.getByRole('button', { name: 'Mit einem anderen Fit vergleichen' })).toBeFocused();
    await page.setViewportSize({ width: 1300, height: 800 });
    await expect(button).toBeFocused();
  });

  test('are chosen from the page of one, compared without the engine, and can be swapped', async ({ page, app, login }) => {
    await login(page, COMPARE_PILOT);
    const other = await save(page, app, '[Rifter, Kleiner Rifter]\nDamage Control II\n\n1MN Afterburner II');
    const own = await save(page, app, HURRICANE.replace(/^\[Hurricane, [^\]]*\]/, '[Hurricane, Große Artillerie]'));
    if (page.viewportSize()!.width < 1000) await tool(page, 'Mit einem anderen Fit vergleichen');
    else await page.getByRole('link', { name: 'Mit einem anderen Fit vergleichen' }).click();
    const [a, b] = [page.getByRole('combobox', { name: 'Fit A' }), page.getByRole('combobox', { name: 'Fit B' })];
    await expect(a).toHaveValue(own);
    await expect(b).toHaveValue('');
    await check(page, 'choice');
    const engine: string[] = [];
    page.on('request', (request) => /\/daten\/|\.wasm/.test(request.url()) && engine.push(request.url()));
    await b.selectOption({ label: 'Kleiner Rifter (Rifter)' });
    await page.getByRole('button', { name: 'Vergleichen' }).click();
    await expect(page).toHaveURL(`${app.url}/vergleich?a=${own}&b=${other}`);
    await expect(page.getByRole('heading', { name: 'Fit A: Große Artillerie' })).toBeVisible();
    await expect(row(page, 'Signatur').getByRole('cell').last()).toHaveText(/^−[\d.]+ m, besser$/);
    await expect(row(page, 'DPS').getByRole('cell').last()).toHaveText('−249,4 DPS, schlechter');
    await expect(page.getByRole('table').first().getByRole('columnheader')).toHaveText(['Kernwerte', 'Fit A', 'Fit B', 'Unterschied']);
    await check(page, 'two ships');
    expect(engine).toEqual([]);

    const same = page.getByRole('cell', { name: 'gleich', exact: true });
    expect(await same.count()).toBeGreaterThan(0);
    const only = page.getByRole('checkbox', { name: 'Nur Unterschiede zeigen' });
    await only.focus();
    await page.keyboard.press('Space');
    await expect(same).toHaveCount(0);
    await expect(row(page, 'Signatur')).toBeVisible();

    await page.getByRole('link', { name: 'A und B tauschen' }).click();
    await expect(page).toHaveURL(`${app.url}/vergleich?a=${other}&b=${own}`);
    await expect(row(page, 'Signatur').getByRole('cell').last()).toHaveText(/^\+[\d.]+ m, schlechter$/);
    await page.getByRole('link', { name: 'Zum Fit' }).first().click();
    await expect(page).toHaveURL(`${app.url}/fits/${other}`);
  });

  test.describe('without scripts', () => {
    test.use({ javaScriptEnabled: false });
    test('are chosen, compared for another pilot and filtered', async ({ page, app, login }) => {
      await login(page, COMPARE_PILOT);
      const a = await save(page, app, '[Rifter, Mit Kanone]\n\n\n200mm AutoCannon II, EMP S');
      const b = await save(page, app, '[Rifter, Ohne Kanone]');
      await page.goto(`${app.url}/fits`);
      await page.getByRole('link', { name: 'Zwei Fits vergleichen' }).click();
      await page.getByRole('combobox', { name: 'Fit A' }).selectOption(a);
      await page.getByRole('combobox', { name: 'Fit B' }).selectOption(b);
      await page.getByRole('button', { name: 'Vergleichen' }).click();
      await expect(page.getByText('Beide Fits sind gleich gerechnet. Skills: alle auf V.')).toBeVisible();
      await expect(page.getByText('1 × 200mm AutoCannon II', { exact: true })).toBeVisible();
      await page.getByRole('combobox', { name: 'Skills' }).selectOption('none');
      await page.getByRole('button', { name: 'Berechnen' }).click();
      await expect(page).toHaveURL(/a=.*&b=.*&pilot=none/);
      await expect(page.getByText('Beide Fits sind gleich gerechnet. Skills: keine.')).toBeVisible();
      await page.getByRole('checkbox', { name: 'Nur Unterschiede zeigen' }).check();
      await expect(row(page, 'Signatur')).toBeHidden();
      await expect(row(page, 'DPS')).toBeVisible();
      await page.getByRole('link', { name: 'Anderen Fit B wählen' }).click();
      await expect(page.getByRole('combobox', { name: 'Fit A' })).toHaveValue(a);
      await page.getByRole('combobox', { name: 'Fit B' }).selectOption(a);
      await page.getByRole('button', { name: 'Vergleichen' }).click();
      await expect(page).toHaveURL(new RegExp(`a=${a}&b=${a}&pilot=none`));
      await expect(page.getByText('Bei den Werten gibt es keinen Unterschied.')).toBeVisible();
    });
  });
});

test.describe('the fox', () => {
  const fox = (page: Page) => page.getByRole('region', { name: 'Hinweise der Füchsin' });
  const bar = (page: Page) => page.getByRole('region', { name: 'Kernwerte' });
  /** Without a hint only the switch is there. */
  const NONE = /^\s*Hinweise ausschalten\s*$/;

  async function show(page: Page, app: { url: string }, text: string) {
    await page.goto(`${app.url}/werkbank`);
    await page.getByLabel(/^Fit als Text/).fill(text);
    await page.getByRole('button', { name: 'Fit zeigen' }).click();
    await expect(page.locator('#panel-ammo section')).toHaveAttribute('aria-busy', 'false');
    // Where one panel is there, the one with the ammunition.
    if (await page.getByRole('tab').count()) await page.getByRole('tab', { name: 'Munition' }).click();
  }
  async function setKm(page: Page, value: string) {
    const km = page.getByRole('textbox', { name: 'Abstand in km' });
    await km.fill(value);
    await km.press('Enter');
  }
  /** What the comparison of the workbench says about the guns of the Hurricane. */
  function expected(km: number) {
    const { fit } = importFit(HURRICANE, allSkills(sde, 5));
    const guns = fit.items.flatMap(({ type_id }, i) => (type_id === id(GUN) ? [i] : []));
    const sorts = compareCharges(fit, guns, catalogOf(sde).chargesFor(id(GUN)), TARGETS.cruiser, km * 1000);
    const now = sorts.find(({ typeId }) => typeId === id('Tremor M'))!;
    return { best: sde.type(sorts[0]!.typeId)!.name, gain: sorts[0]!.dps / now.dps - 1 };
  }

  const tip = (page: Page) => page.getByRole('group', { name: 'Bessere Munition' });
  const target = async (page: Page) => void ((await page.getByRole('tab').count()) && (await page.getByRole('tab', { name: 'Ziel' }).click()));

  test('better ammunition stands at the target, and one click loads it into all weapons alike', async ({ page, app }) => {
    await show(page, app, HURRICANE);
    await target(page);
    const { best, gain } = expected(10);
    await expect(tip(page)).toContainText(best);
    await expect(tip(page)).toContainText(`+${percent(gain)} DPS`);
    await expect(tip(page)).toContainText('statt Tremor M, gegen Kreuzer, steht auf 10 km');
    await expect(tip(page)).toContainText('Exp');
    await expect(fox(page)).toContainText(NONE);
    await check(page, 'ammunition');
    const load = tip(page).getByRole('button', { name: 'In 6 Geschütze laden' });
    await load.focus();
    const before = (await tip(page).boundingBox())!;
    await page.keyboard.press('Enter');
    await expect(page.getByRole('region', { name: 'High-Slots' }).getByRole('button', { name: best })).toHaveCount(6);
    await expect(tip(page)).toContainText('Keine andere Munition bringt gegen dieses Ziel deutlich mehr.');
    // Its button is gone, and nothing has moved.
    await expect(tip(page)).toBeFocused();
    // The page scrolls in whole pixels.
    expect(Math.abs((await tip(page).boundingBox())!.y - before.y)).toBeLessThan(1);
    await setKm(page, '40');
    await expect(tip(page)).toContainText(' auf 40 km');
    await page.keyboard.press('Escape');
    // One step for all six.
    await page.getByRole('button', { name: 'Rückgängig', exact: true }).click();
    await expect(page.getByRole('region', { name: 'High-Slots' }).getByRole('button', { name: 'Tremor M' })).toHaveCount(6);
  });

  test('says what breaks the fit first, and one hint after the other by keyboard', async ({ page, app }) => {
    await show(page, app, BROKEN);
    await expect(fox(page)).toContainText(/Dir fehlen [\d.,]+ tf CPU\./);
    await fox(page).getByRole('button', { name: 'Weiter (1 von 3)' }).focus();
    await page.keyboard.press('Enter');
    await expect(fox(page)).toContainText(/Dir fehlen [\d.,]+ MW Powergrid\./);
    await expect(fox(page).getByRole('button', { name: 'Weiter (2 von 3)' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(fox(page)).toContainText('High-Slots: 1 Modul zu viel.');
    await page.keyboard.press('Enter');
    await expect(fox(page)).toContainText('tf CPU.');
    await check(page, 'broken');
  });

  test('keeps the focus when the second hint goes away', async ({ page, app }) => {
    // Too much powergrid. The booster takes too much CPU as soon as it is on, and undoing that leaves one hint again.
    await show(page, app, '[Rifter, Test]\n\n50MN Microwarpdrive II\nX-Large Shield Booster II /offline');
    await expect(fox(page)).toContainText('MW Powergrid.');
    await page.getByRole('region', { name: 'Mid-Slots' }).getByRole('button', { name: /^Platz 2 / }).focus();
    await page.getByRole('toolbar').getByRole('button', { name: /^Zustand/ }).press('Enter');
    const next = fox(page).getByRole('button', { name: 'Weiter (1 von 2)' });
    await next.focus();
    await page.keyboard.press('Control+z');
    await expect(next).toHaveCount(0);
    await expect(fox(page).getByRole('button', { name: 'Hinweise ausschalten' })).toBeFocused();
  });

  test('says nothing about an empty ship, and names missing skills', async ({ page, app }) => {
    await show(page, app, '[Hurricane, leer]');
    await expect(fox(page)).toContainText(NONE);
    await page.getByRole('combobox', { name: 'Skills' }).selectOption('none');
    await expect(fox(page)).toContainText(/Für diesen Fit fehl(t|en) \d+ Skills?\./);
  });

  test('stands at the slots, or before the part about targets where all is one column', async ({ page, app }) => {
    await show(page, app, POWER);
    await expect(fox(page)).toContainText('MW Powergrid.');
    const box = async (part: ReturnType<Page['locator']>) => (await part.boundingBox())!;
    const board = page.getByRole('region', { name: 'Module', exact: true });
    const wide = page.viewportSize()!.width >= 1000;
    await expect(board.locator('.says')).toHaveCount(wide ? 1 : 0);
    const [hint, slots, damage] = [await box(fox(page)), await box(board.locator('.board')), await box(page.getByRole('region', { name: 'Schaden gegen ein Ziel' }))];
    if (wide) {
      // Beside the ring and below the limits, over neither of them.
      const limits = await box(board.locator('.limits'));
      expect(hint.y).toBeGreaterThanOrEqual(limits.y + limits.height);
      const seats = await board.locator('.ring li:not(.out) > .place').evaluateAll((all) => all.map((seat) => seat.getBoundingClientRect()).map(({ left, bottom }) => ({ left, bottom })));
      for (const seat of seats) expect(seat.left >= hint.x + hint.width || seat.bottom <= hint.y).toBe(true);
    } else {
      expect(hint.y).toBeGreaterThanOrEqual(slots.y + slots.height);
    }
    if (!wide) expect(hint.y + hint.height).toBeLessThanOrEqual(damage.y);
    const fig = await box(fox(page).locator('.fox'));
    expect(fig.width).toBeLessThanOrEqual(64);
    // Nothing of the hint takes room when there is none.
    await show(page, app, HURRICANE);
    await expect(fox(page)).toHaveText(NONE);
    expect((await box(fox(page))).height).toBeLessThanOrEqual(50);
  });

  const DRAKE = (more = '') => `[Drake, Test]\n\n\n${'Heavy Missile Launcher II, Nova Heavy Missile\n'.repeat(6)}${more}`;
  test('the tip stands last at the target and is as high as its words, and the diagram is in sight without it and with it', async ({ page, app }) => {
    // 16 visits of the workbench, about 1 s each here and several times that at GitHub.
    test.setTimeout(120_000);
    const { width } = page.viewportSize()!;
    const damage = page.getByRole('region', { name: 'Schaden gegen ein Ziel' });
    const long = `[Raven, Test]\n\n\n${"Mizuro's Modified Cruise Missile Launcher, Legion Mjolnir Auto-Targeting Cruise Missile\n".repeat(4)}Heavy Missile Launcher II, Scourge Heavy Missile`;
    const sizes = width > 360 ? [{ width: 1920, height: 950 }, { width: 1800, height: 950 }, { width: 1366, height: 650 }, { width: 1100, height: 800 }] : [{ width: 360, height: 800 }];
    for (const size of sizes) {
      await page.setViewportSize(size);
      for (const [name, fit] of Object.entries({ drake: DRAKE(), 'two kinds': DRAKE('Rocket Launcher II, Scourge Rage Rocket'), hurricane: HURRICANE, long })) {
        await show(page, app, fit);
        await target(page);
        const at = `${name} at ${size.width}`;
        const fits = async () => {
          const [all, room] = await tip(page).evaluate((box) => [box.scrollHeight, box.clientHeight] as const);
          expect.soft(all, at).toBeLessThanOrEqual(room);
          const [box, section, table, curve] = await Promise.all([tip(page), damage, damage.locator('summary').last(), damage.getByRole('img')].map(async (part) => (await part.boundingBox())!));
          expect.soft(box!.y, at).toBeGreaterThanOrEqual(table!.y + table!.height);
          expect.soft(section!.y + section!.height - box!.y - box!.height, at).toBeLessThanOrEqual(12);
          // Above the end of its column, which is 8 px above the line at the lower edge.
          if (size.width >= 1800) expect.soft(curve!.y + curve!.height, at).toBeLessThanOrEqual(size.height - 24 - 8);
          return curve!.y;
        };
        await expect(tip(page).getByRole('button')).toBeVisible();
        const before = await fits();
        if (name === 'long') continue;
        if (name !== 'hurricane') await expect(tip(page)).toContainText('Dread Guristas Scourge Heavy Missile');
        await tip(page).getByRole('button').press('Enter');
        await expect(tip(page)).toContainText(name === 'two kinds' ? 'Heavy Missile Launcher II: Keine andere Munition' : /^\s*Keine andere Munition/);
        // One line, two with the name of the weapon. But on a phone the ammunition stands below it and must not move.
        if (size.width >= 1000) expect.soft((await tip(page).boundingBox())!.height, at).toBeLessThanOrEqual(name === 'two kinds' ? 70 : 56);
        if (size.width >= 1800) {
          await page.locator('#panel-target').evaluate((panel) => panel.scrollTo(0, 0));
          // Here scroll bars take no room, so a sideways jump would not show.
          await expect(page.locator('#panel-target')).toHaveCSS('scrollbar-gutter', 'stable');
          expect.soft(await fits(), at).toBe(before);
        }
      }
      if (size.width >= 1800) expect.soft(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
    }
  });

  test('better ammunition that only a skill is missing for is named with that', async ({ page, app }) => {
    await show(page, app, '[Rifter, Test]\n\n\n200mm AutoCannon II, Republic Fleet EMP S');
    await page.getByRole('combobox', { name: 'Skills' }).selectOption('none');
    await target(page);
    await expect(tip(page)).toContainText(/fehlen dir Skills/);
    await expect(tip(page)).not.toContainText('Keine andere Munition');
  });

  const top = (page: Page) =>
    page.getByRole('region', { name: 'High-Slots' }).evaluate((element) => Math.round(element.getBoundingClientRect().top + scrollY));

  test('never moves the board, and a tip moves nothing at the target, however long the names are', async ({ page, app }) => {
    const { width } = page.viewportSize()!;
    if (width > 360) await page.setViewportSize({ width: 1024, height: 900 });
    await show(page, app, '[Raven, leer]');
    await expect(fox(page)).toContainText(NONE);
    const place = await top(page);
    const same = async (name: string) => {
      expect.soft(await top(page), name).toBe(place);
    };
    // The same ship, or the board starts somewhere else.
    await show(page, app, `[Raven, zu viel]\n${'Damage Control II\n'.repeat(6)}\n${'X-Large Shield Booster II\n'.repeat(8)}\n${'Cruise Missile Launcher II\n'.repeat(8)}`);
    await expect(fox(page).getByRole('button', { name: /^Weiter/ })).toBeVisible();
    await same('more than one hint');

    const launcher = "Mizuro's Modified Cruise Missile Launcher";
    await show(page, app, `[Raven, zwei Gruppen]\n\n\n${`${launcher}, Legion Mjolnir Auto-Targeting Cruise Missile\n`.repeat(4)}Heavy Missile Launcher II, Scourge Heavy Missile`);
    if (width > 360) await page.getByRole('tab', { name: 'Ziel' }).click();
    await page.getByRole('combobox', { name: 'Ziel', exact: true }).selectOption('fit');
    await page.getByLabel('Fit des Ziels als Text').fill(`[Megathron, ${'Mein Wunschziel '.repeat(8)}]`);
    await page.getByRole('button', { name: 'Als Ziel nehmen' }).click();
    await expect(tip(page)).toContainText('Legion ');
    // Every name is there in full.
    await expect(tip(page)).toContainText(`${launcher}: statt Legion Mjolnir Auto-Targeting Cruise Missile, gegen ${'Mein Wunschziel '.repeat(8).trim()} auf `);
    await same('long names');
    await check(page, 'long names');
    const slider = page.getByRole('slider', { name: 'Abstand' });
    const field = page.getByRole('textbox', { name: 'Abstand in km' });
    await slider.focus();
    const at = (await field.boundingBox())!.y;
    for (const key of ['Home', 'PageUp', 'PageUp', 'PageUp', 'PageUp', 'ArrowRight', 'End']) {
      await page.keyboard.press(key);
      await same(key);
      expect.soft((await field.boundingBox())!.y, key).toBe(at);
    }
  });

  test('moves nothing when the page starts to run', async ({ page, app, login }) => {
    if (page.viewportSize()!.width > 360) await page.setViewportSize({ width: 1024, height: 900 });
    await login(page, COMPARE_PILOT);
    await page.goto(`${app.url}/fits`);
    await page.getByLabel(/^Fit als Text/).fill(POWER);
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    const release = Promise.withResolvers<void>();
    await page.route(/\.js$/, async (route) => {
      await release.promise;
      await route.continue();
    });
    await page.goto(page.url(), { waitUntil: 'commit' });
    await expect(page.getByRole('region', { name: 'High-Slots' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Rückgängig' })).toHaveCount(0);
    await expect(fox(page)).toHaveCount(0);
    const before = await top(page);
    release.resolve();
    await expect(fox(page)).toContainText('MW Powergrid.');
    expect(await top(page)).toBe(before);
  });

  test.describe('without scripts', () => {
    test.use({ javaScriptEnabled: false });
    test('leaves no empty box', async ({ page, app, login }) => {
      await login(page, COMPARE_PILOT);
      await page.goto(`${app.url}/fits`);
      await page.getByLabel(/^Fit als Text/).fill(HURRICANE);
      await page.getByRole('button', { name: 'Speichern' }).click();
      await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
      await expect(bar(page)).toBeVisible();
      await expect(page.locator('.says')).toBeHidden();
    });
  });

  test('is silent when switched off, also after loading again, until switched on', async ({ page, app }) => {
    await show(page, app, POWER);
    await fox(page).getByRole('button', { name: 'Hinweise ausschalten' }).focus();
    await page.keyboard.press('Enter');
    const on = page.getByRole('button', { name: 'Hinweise einschalten' });
    await expect(on).toBeFocused();
    await expect(page.getByText('MW Powergrid.')).toHaveCount(0);
    await check(page, 'off');
    expect(await page.evaluate(() => localStorage.getItem('fitsune.hints'))).toBe('off');
    await show(page, app, POWER);
    await expect(on).toBeVisible();
    await expect(page.getByText('MW Powergrid.')).toHaveCount(0);
    await on.click();
    await expect(fox(page)).toContainText('MW Powergrid.');
    await show(page, app, POWER);
    await expect(fox(page)).toContainText('MW Powergrid.');
  });

  test('can be switched off where the browser keeps nothing', async ({ page, app }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('blocked'); } });
    });
    await show(page, app, POWER);
    await fox(page).getByRole('button', { name: 'Hinweise ausschalten' }).click();
    await expect(page.getByRole('button', { name: 'Hinweise einschalten' })).toBeVisible();
    await expect(page.getByText('MW Powergrid.')).toHaveCount(0);
  });
});
