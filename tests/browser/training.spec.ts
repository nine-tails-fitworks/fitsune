import AxeBuilder from '@axe-core/playwright';
import { expect, test, tool } from './server.ts';

const onPhone = () => test.info().project.name === 'phone';
const ZEALOT = `[Zealot, Zu schwer]\n1600mm Rolled Tungsten Compact Plates\nHeat Sink II\n\n10MN Afterburner II\n\n${'Heavy Pulse Laser II\n'.repeat(5)}`;

test('the menu has a skill plan: what is missing to fly, what makes the powergrid enough, and all from zero', async ({ page, app, eve, login }) => {
  const id = (onPhone() ? 90_520_000 : 90_620_000) + test.info().retry;
  eve.characters.push({ ...eve.characters[0]!, id, name: 'Lena Lern', owner: `owner-${id}` });
  await login(page, id);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.url });
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(ZEALOT);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);

  await tool(page, 'Skillplan');
  const window = page.getByRole('dialog', { name: 'Skillplan' });
  await expect(window).toContainText('Wähle unter „Pilot“ einen Charakter');
  await expect(window.getByRole('button', { name: 'Skillplan kopieren' })).toHaveCount(1);
  await page.keyboard.press('Escape');

  if (onPhone() && !(await page.getByRole('combobox', { name: 'Skills' }).isVisible())) await page.getByRole('tab', { name: 'Pilot' }).click();
  await page.getByRole('combobox', { name: 'Skills' }).selectOption('Lena Lern');
  await expect(page.getByText(/^Skills: Lena Lern/)).toBeVisible();
  await tool(page, 'Skillplan');
  const own = window.getByRole('region', { name: 'Für Lena Lern' });
  await expect(own).toContainText('Heavy Assault Cruisers I');
  await expect(own).toContainText('Damit CPU, Powergrid und der Rest reichen:');
  await expect(own).toContainText('Advanced Weapon Upgrades V');
  expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/training-${test.info().project.name}.png` });
  await own.getByRole('button', { name: /^Skillplan kopieren/ }).click();
  await expect(own.getByRole('status')).toHaveText('Kopiert.');
  expect((await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/)).toContain('Advanced Weapon Upgrades 5');
});
