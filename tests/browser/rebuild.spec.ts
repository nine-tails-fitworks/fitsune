import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import type { FakeAsset } from '../../tools/fake-eve/server.ts';
import { expect, test, tool } from './server.ts';

const SHOTS = process.env.SHOTS;
const onPhone = () => test.info().project.name === 'phone';
const [RIFTER, GUN, EMP, AFTERBURNER, DAMAGE_CONTROL, RIG, LAUNCHER] = [587, 484, 185, 438, 2046, 31117, 499];

async function check(page: Page, name: string) {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
  for (const target of await page.locator('main :is(button, select, input, .links a):visible').all()) expect.soft((await target.boundingBox())!.height, `${name}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
  if (!SHOTS) return;
  const before = page.viewportSize()!;
  for (const [width, height] of onPhone() ? [[360, 800]] : [[1366, 768], [1920, 950]]) {
    await page.setViewportSize({ width: width!, height: height! });
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize(before);
}

test('from a ship in the hangar to another fit, and to the shopping list', async ({ page, app, eve, login }) => {
  const id = (onPhone() ? 90_500_000 : 90_600_000) + test.info().retry;
  const inside = (location_flag: string, type_id: number, quantity = 1): FakeAsset => ({ type_id, quantity, location_id: 1, location_type: 'item', location_flag, is_singleton: quantity === 1 });
  eve.characters.push({
    ...eve.characters[0]!, id, name: 'Uma Umbau', owner: `owner-${id}`, shipNames: { 1: 'Fuchsfeuer' },
    assets: [
      { item_id: 1, type_id: RIFTER, is_singleton: true }, inside('HiSlot0', GUN), inside('HiSlot1', GUN), inside('MedSlot0', AFTERBURNER), inside('LoSlot0', DAMAGE_CONTROL), inside('RigSlot0', RIG),
      inside('Cargo', EMP, 1000), { type_id: LAUNCHER, quantity: 1 },
    ],
  });
  await login(page, id);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Raketen]\nDamage Control I\nExpanded Cargohold II\n\n1MN Afterburner II\n\n125mm Gatling AutoCannon I\nLight Missile Launcher I\nLight Missile Launcher I\n\nSmall Hyperspatial Velocity Optimizer I\n\nEMP S x1500');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);

  await page.goto(`${app.url}/hangar`);
  await page.getByRole('link', { name: 'Umbauen Fuchsfeuer' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Umbauen: „Fuchsfeuer“ (Rifter)');
  await check(page, 'choose');
  await page.getByLabel('Umbauen auf').selectOption('Raketen');
  await page.getByRole('button', { name: 'Umbau zeigen' }).click();
  await expect(page.getByRole('region', { name: 'Ausbauen' })).toContainText('Rigs werden beim Ausbauen zerstört');
  await expect(page.getByRole('region', { name: 'Einbauen' })).toContainText('1 im Hangar hier (Uma Umbau), 1 fehlt');
  await expect(page.getByRole('region', { name: 'Was sich ändert' }).getByRole('row', { name: /^EHP/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Skillplan kopieren' })).toBeVisible();
  await check(page, 'guide');
  await page.getByRole('button', { name: 'Auf die Liste setzen' }).click();
  await page.waitForURL(/\/einkauf\?liste=/);
  await expect(page.locator('main')).toContainText('Light Missile Launcher I');

  // The same from the workbench with this ship.
  await page.goto(`${app.url}/werkbank?schiff=1`);
  await tool(page, 'Umbauen auf …');
  await page.waitForURL(/\/umbau\?schiff=1$/);
});

test('a fit gets a refit from a copy, and both ways are explained', async ({ page, app, eve, login }) => {
  const id = (onPhone() ? 90_510_000 : 90_610_000) + test.info().retry;
  eve.characters.push({ ...eve.characters[0]!, id, name: 'Rudi Refit', owner: `owner-${id}`, assets: [] });
  await login(page, id);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Beamer]\n125mm Gatling AutoCannon I\n125mm Gatling AutoCannon I');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  const main = page.url();
  await tool(page, 'Refits');
  await expect(page.getByText('Dieser Fit hat noch keinen Refit.')).toBeVisible();
  await page.getByLabel(/^Name, zum Beispiel/).fill('Long Range');
  await page.getByRole('button', { name: 'Refit anlegen' }).click();
  await page.waitForURL((url) => /\/fits\/[0-9a-f-]{36}$/.test(url.pathname) && url.href !== main);
  await tool(page, 'Fit als Text ändern');
  await page.getByRole('textbox', { name: /^Fit als Text/ }).fill('[Rifter, Long Range]\n280mm Howitzer Artillery I\n280mm Howitzer Artillery I');
  await page.getByRole('button', { name: 'Als neue Version speichern' }).click();
  await expect(page.getByText('Gespeichert als Version 2.').first()).toBeVisible();

  await page.goto(`${main}/refits`);
  const refit = page.getByRole('region', { name: 'Long Range' });
  await expect(refit).toContainText('Alles passt hinein.');
  await check(page, 'refits');
  await refit.getByRole('link', { name: 'Umbauen auf diesen Refit' }).click();
  await expect(page.getByRole('region', { name: 'Einbauen' })).toContainText('2 × 280mm Howitzer Artillery I');
  await page.getByRole('link', { name: 'Rückweg zeigen' }).click();
  await expect(page.getByRole('region', { name: 'Ausbauen' })).toContainText('2 × 280mm Howitzer Artillery I');
  await page.goto(`${app.url}/fits`);
  await expect(page.getByText('Refit von „Beamer“')).toBeVisible();
  await page.goto(`${main}/refits`);
  await refit.getByRole('button', { name: 'Vom Hauptfit lösen' }).click();
  await expect(page.getByText('Der Fit steht wieder für sich allein.')).toBeVisible();
  await expect(refit).toHaveCount(0);
});
