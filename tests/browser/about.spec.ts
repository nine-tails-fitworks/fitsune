import AxeBuilder from '@axe-core/playwright';
import { LEGAL } from '../../src/lib/legal.ts';
import { SOURCE } from '../../src/lib/source.ts';
import { expect, test } from './server.ts';

const SHOTS = process.env.SHOTS;
const PROFILES = [[/^Nine Tails Fitworks auf evewho/, 'https://evewho.com/corporation/98852071']] as const;

test('the page about Fitsune names its author, and thanks go to the corporation in the game', async ({ page, app, context }, { project }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const problems: string[] = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  await page.goto(app.url);
  const link = page.locator('footer').getByRole('link', { name: 'Über Fitsune' });
  if (project.name === 'phone') {
    // Its line has no room for the links.
    await expect(link).toBeHidden();
    await page.getByText(LEGAL.title, { exact: true }).click();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ueber-fuss-360.png` });
  }
  await expect(page.locator('footer').getByRole('link', { name: 'Datenschutz' })).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(`${app.url}/ueber`);
  await expect(page).toHaveTitle('Über Fitsune – Fitsune');
  const main = page.locator('main');
  for (const [name, href] of PROFILES) {
    const profile = main.getByRole('link', { name });
    await expect(profile).toHaveAttribute('href', href);
    await expect(profile).toHaveAttribute('target', '_blank');
    await expect(profile).toHaveAttribute('rel', 'noopener noreferrer');
  }
  const source = main.getByRole('link', { name: /^Quellcode dieser Kopie/ });
  await expect(source).toHaveAttribute('href', SOURCE);
  await expect(source).toHaveAttribute('target', '_blank');
  await expect(source).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(main).toContainText('freiwillig und bringt keine Vorteile');
  await expect(main).toContainText(LEGAL.full);
  await main.getByRole('button', { name: 'Name kopieren' }).click();
  await expect(main.getByRole('status')).toHaveText('Der Name ist kopiert.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Nine Tails Fitworks');
  for (const width of project.name === 'desktop' ? [1920, 1280, 768] : [360]) {
    await page.setViewportSize({ width, height: 800 });
    expect((await new AxeBuilder({ page }).analyze()).violations, String(width)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width)).toBe(true);
    for (const target of await main.locator('a, button, input').all()) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ueber-${width}.png`, fullPage: width === 360 });
  }
  expect(problems).toEqual([]);
});

test('the name is also copied where the browser refuses the clipboard, or where it has none without HTTPS', async ({ page, app, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(`${app.url}/ueber`);
  const copy = page.getByRole('button', { name: 'Name kopieren' });
  const name = await page.getByLabel('Name der Corporation').inputValue();
  for (const how of ['refused', 'none']) {
    await page.evaluate(() => navigator.clipboard.writeText('something else'));
    const read = await page.evaluateHandle(() => navigator.clipboard.readText.bind(navigator.clipboard));
    await page.evaluate((how) => {
      const value = how === 'none' ? undefined : { writeText: () => Promise.reject(new DOMException('no', 'NotAllowedError')) };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
    }, how);
    await copy.click();
    await expect(page.locator('main').getByRole('status')).toHaveText('Der Name ist kopiert.');
    expect(await read.evaluate((readText) => readText()), how).toBe(name);
    await page.reload();
  }
});
