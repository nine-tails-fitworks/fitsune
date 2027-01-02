import AxeBuilder from '@axe-core/playwright';
import { RIFTER } from '../helpers.ts';
import { expect, test } from './server.ts';

const SHOTS = process.env.SHOTS_DIR;
const PILOT = 90000001;

test('the second theme is chosen in the header or by a link, and every page can be read in it', async ({ page, app, login }) => {
  test.setTimeout(120_000);
  const wide = page.viewportSize()!.width;
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const wall = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const sound = async (name: string) => {
    expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target, failureSummary }) => `${target} ${failureSummary}`).join(' ')}`), name).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/theme-${name}-${wide}.png` });
  };
  await page.goto(`${app.url}/bibliothek?schiff=587`);
  expect([await theme(), await wall()]).toEqual(['werkstatt', 'rgb(22, 57, 59)']);
  const button = page.getByRole('button', { name: 'Design „Central“ anzeigen' });
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(page).toHaveURL(`${app.url}/bibliothek?schiff=587`);
  await expect(page.getByRole('button', { name: 'Design „Werkstatt“ anzeigen' })).toBeVisible();
  await expect.poll(wall).toBe('rgb(16, 19, 22)');
  expect(await theme()).toBe('central');
  await page.getByRole('button', { name: 'Design „Werkstatt“ anzeigen' }).click();
  await expect(button).toBeVisible();

  // As another site links to it. The address is clean afterwards, and a login changes nothing.
  await page.goto(`${app.url}/?theme=central`);
  await expect(page).toHaveURL(`${app.url}/`);
  expect(await theme()).toBe('central');
  await sound('gast');
  await login(page, PILOT);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(RIFTER);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  expect(await theme()).toBe('central');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await sound('fit');
  for (const path of ['', 'werkbank', 'bibliothek', 'flotte', 'gruppen', 'fits', 'hangar', 'berater', 'einkauf', 'crew', 'konto', 'ueber', 'datenschutz', 'gibt-es-nicht']) {
    await page.goto(`${app.url}/${path}`);
    await sound(path || 'start');
  }
});
