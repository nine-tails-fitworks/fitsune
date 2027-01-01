import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test, withoutDraft } from './server.ts';

// From 1800 px on the columns right of the slots fold away.

test.skip(({ viewport }) => viewport!.width < 700);

const FIT = `[Hurricane, x]\n\n\n${'425mm AutoCannon II, EMP M\n'.repeat(3)}\n\n\nHobgoblin II x5\nWarrior II x5\n\nNanite Repair Paste x50`;
const NAMES = { values: 'Spalte Werte und Laderäume', target: 'Spalte Schaden gegen ein Ziel', ammo: 'Spalte Munition' } as const;
const ALL = ['values', 'target', 'ammo'] as const;
type Column = (typeof ALL)[number];
const PANELS = { values: '#panel-values', target: '#panel-target section', ammo: '#panel-ammo section' } as const;

const fold = (page: Page, column: Column) => page.getByRole('button', { name: new RegExp(`^${NAMES[column]}`) });
const part = (page: Page, column: Column) => page.locator(PANELS[column]).first();
const width = async (page: Page, column: Column) => (await part(page, column).boundingBox())!.width;
const gun = (page: Page) => page.getByRole('region', { name: 'High-Slots', exact: true }).getByRole('button', { name: /^Platz 2 / });

async function open(page: Page, app: { url: string }, text = FIT) {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
}
const isWide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.beforeEach(async ({ page }) => {
  await withoutDraft(page);
});

for (const size of [{ width: 1920, height: 950 }, { width: 2560, height: 1300 }]) {
  test(`each column folds to a strip and gives its room to the others, ${size.width} px`, async ({ page, app }) => {
    const shot = async (name: string) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/4-${name}-${size.width}.png` });
    await page.setViewportSize(size);
    await open(page, app);
    await shot('alle-offen');
    for (const column of ALL) {
      const others = ALL.filter((one) => one !== column);
      const before = await Promise.all(others.map((one) => width(page, one)));
      const button = fold(page, column);
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      const target = (await button.boundingBox())!;
      expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(button).toBeFocused();
      await expect(button).toHaveAttribute('aria-expanded', 'false');
      await expect(part(page, column)).toBeHidden();
      // The name stands there, and the strip is as high as the column.
      await expect(button).toContainText(NAMES[column].slice('Spalte '.length));
      const strip = (await button.boundingBox())!;
      expect(strip.width).toBe(44);
      expect(strip.height).toBeGreaterThan(600);
      for (const [i, one] of others.entries()) expect(await width(page, one), `${one} without ${column}`).toBeGreaterThan(before[i]! + 100);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      expect(await isWide(page)).toBe(true);
      await shot(`ohne-${column}`);
      // Anywhere on it.
      await page.mouse.click(strip.x + 20, strip.y + strip.height - 10);
      await expect(part(page, column)).toBeVisible();
      await expect(button).toBeFocused();
    }

    for (const column of ALL) await fold(page, column).click();
    for (const column of ALL) await expect(part(page, column)).toBeHidden();
    expect(await isWide(page)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await shot('alle-zu');
    await fold(page, 'target').click();
    await shot('nur-ziel');
    await fold(page, 'values').click();
    await fold(page, 'target').click();
    await shot('nur-werte');
    await fold(page, 'values').click();

    // This browser remembers it, and narrower windows have their tabs as before.
    await open(page, app);
    for (const column of ALL) await expect(part(page, column)).toBeHidden();
    await page.setViewportSize({ width: 1600, height: 800 });
    await expect(page.getByRole('tab')).toHaveCount(6);
    await expect(page.locator('#panel-values')).toBeVisible();
    for (const column of ALL) await expect(fold(page, column)).toBeHidden();
  });
}

test('what leads into a folded column opens it, and only what is in sight marks slots', async ({ page, app }) => {
  await page.setViewportSize({ width: 1920, height: 950 });
  await open(page, app);
  const marked = page.locator('.place.marked');
  await expect(marked).toHaveCount(3);
  for (const column of ALL) await fold(page, column).click();
  await expect(marked).toHaveCount(0);

  await gun(page).hover();
  await page.getByRole('button', { name: 'Munition wählen', exact: true }).click();
  await expect(part(page, 'ammo')).toBeVisible();
  await expect(part(page, 'target')).toBeHidden();
  await expect(page.getByRole('heading', { name: /^Munition für / })).toBeFocused();
  await expect(marked).toHaveCount(3);
  await expect(page.locator('#panel-ammo li')).not.toHaveCount(0);

  await fold(page, 'ammo').click();
  await gun(page).hover();
  await page.getByRole('button', { name: /^Auswahl: / }).click();
  await expect(part(page, 'ammo')).toBeVisible();
  await expect(marked).toHaveCount(1);

  // Undo goes to where something changes.
  await fold(page, 'values').click();
  await page.getByRole('region', { name: 'Drohnen', exact: true }).getByRole('button', { name: /Warrior II/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Entfernen' }).click();
  await fold(page, 'values').click();
  await page.getByRole('heading', { level: 1 }).click();
  await page.keyboard.press('Control+z');
  await expect(part(page, 'values')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Drohnen', exact: true }).getByRole('button', { name: /Warrior II/ })).toBeFocused();
});

test('what the page has opened by itself is folded again after loading, also when another column was folded since', async ({ page, app }) => {
  await page.setViewportSize({ width: 1920, height: 950 });
  await open(page, app);
  await fold(page, 'ammo').click();
  await gun(page).hover();
  await page.getByRole('button', { name: 'Munition wählen', exact: true }).click();
  await expect(part(page, 'ammo')).toBeVisible();
  await fold(page, 'target').click();
  await open(page, app);
  await expect(part(page, 'target')).toBeHidden();
  await expect(part(page, 'ammo')).toBeHidden();
  // Opened by hand it stays open.
  await fold(page, 'ammo').click();
  await open(page, app);
  await expect(part(page, 'ammo')).toBeVisible();
  await expect(part(page, 'target')).toBeHidden();
});

test('the strip says that something in it does not fit', async ({ page, app }) => {
  await page.setViewportSize({ width: 1920, height: 950 });
  await open(page, app, `[Rifter, x]\n\n\n${'650mm Artillery Cannon II, EMP M\n'.repeat(3)}`);
  await fold(page, 'values').click();
  await expect(page.getByRole('button', { name: `${NAMES.values}, passt noch nicht`, exact: true })).toContainText('!');
});
