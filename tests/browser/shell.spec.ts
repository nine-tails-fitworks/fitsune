import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './server.ts';

const MARA = 90000001;

test('the shell runs under the policy and calls nobody else', async ({ page, app }) => {
  const problems: string[] = [], hosts = new Set<string>();
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('request', (r) => hosts.add(new URL(r.url()).origin));
  // The start page may show pictures of EVE.
  await page.goto(`${app.url}/ueber`);
  await page.getByRole('link', { name: 'Werkbank' }).focus();
  expect(problems).toEqual([]);
  expect([...hosts]).toEqual([new URL(app.url).origin]);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('the browser of the tests finds no other computer', async ({ app, browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  // First a name that would lead to the app, so that a missing block shows without asking anybody.
  for (const url of [`http://other.localhost:${new URL(app.url).port}/`, 'https://images.evetech.net/types/587/render']) {
    await expect(page.goto(url), url).rejects.toThrow('ERR_NAME_NOT_RESOLVED');
  }
  await context.close();
});

test('moves between pages in the browser and announces them only to screen readers', async ({ page, app, login }) => {
  await login(page, MARA);
  const loads: string[] = [];
  page.on('request', (r) => r.isNavigationRequest() && loads.push(r.url()));
  for (const [link, path] of [['Werkbank', '/werkbank'], ['Bibliothek', '/bibliothek'], ['Fittings', '/fits'], ['Hangar', '/hangar'], ['Gruppen', '/gruppen'], ['Berater', '/berater'], ['Einkauf', '/einkauf'], ['Crew', '/crew'], ['Konto', '/konto']] as const) {
    await page.getByRole('navigation').getByRole('link', { name: link }).click();
    await expect(page).toHaveURL(app.url + path);
    await expect(page.getByRole('link', { name: link })).toHaveAttribute('aria-current', 'page');
    const announcer = page.locator('#svelte-announcer');
    await expect(announcer).toHaveText(await page.title());
    // Hidden by app.css alone, see vite.config.ts.
    expect(await announcer.boundingBox()).toMatchObject({ width: 1, height: 1 });
    expect((await new AxeBuilder({ page }).include('header').include('footer').analyze()).violations, path).toEqual([]);
  }
  expect(loads).toEqual([]);
});

test('the header holds ten entries and the note on one line, and is usable at 360', async ({ page, login }) => {
  test.skip(test.info().project.name === 'phone');
  await login(page, MARA);
  await expect(page.locator('nav a')).toHaveText(['Werkbank', 'Bibliothek', 'Flotte', 'Gruppen', 'Fittings', 'Hangar', /^Berater/, 'Einkauf', 'Crew', 'Konto']);
  await expect(page.locator('.fake')).toBeVisible();
  const boxes = () => page.locator('nav a').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON() as DOMRect));
  for (const width of [1366, 1920, 360]) {
    await page.setViewportSize({ width, height: 650 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width)).toBe(true);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/kopfzeile-10-${width}.png` });
    if (width === 360) {
      // The entries take two lines.
      expect(new Set((await boxes()).map(({ top }) => top)).size).toBe(2);
      for (const { left, right, width, height } of await boxes()) expect([left >= 0, right <= 360, width >= 44, height >= 44]).toEqual([true, true, true, true]);
      await page.getByRole('navigation').getByRole('link', { name: 'Gruppen' }).click();
      await expect(page).toHaveURL(/\/gruppen$/);
      continue;
    }
    expect((await page.locator('header').boundingBox())!.height, String(width)).toBeLessThanOrEqual(48);
    expect(new Set((await boxes()).map(({ top }) => top)).size, String(width)).toBe(1);
  }
});

test('in a window of medium width the header is one line, or two', async ({ page, login }) => {
  test.skip(test.info().project.name === 'phone');
  await login(page, MARA);
  for (const [width, most] of [[1280, 48], [1100, 48], [1024, 48], [947, 94], [768, 94], [640, 94]] as const) {
    await page.setViewportSize({ width, height: 800 });
    // Only the fake EVE has this note, and it takes room.
    await page.locator('.fake').evaluate((note: HTMLElement) => (note.style.display = 'none'));
    expect((await page.locator('header').boundingBox())!.height, String(width)).toBeLessThanOrEqual(most);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width)).toBe(true);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/kopfzeile-mittel-${width}.png` });
  }
  await expect(page.locator('.pilot p')).toHaveText(/^Angemeldet als /);
});

test('the longest name of a character never makes the page wider than the window', async ({ page, eve, login }) => {
  test.skip(test.info().project.name === 'phone');
  const id = 90_300_001 + test.info().retry;
  const name = 'Maximiliane Wolkenbruch-Sternenstaubs';
  expect(name).toHaveLength(37);
  eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}` });
  await login(page, id);
  const shown = page.locator('.pilot p');
  for (const note of ['', 'none']) {
    await page.locator('.fake').evaluate((element: HTMLElement, note) => (element.style.display = note), note);
    for (const width of [1000, 1199, 1200, 1240, 1280, 1366, 360]) {
      await page.setViewportSize({ width, height: 800 });
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width} ${note}`).toBeLessThanOrEqual(0);
      const button = (await page.getByRole('button', { name: 'Abmelden' }).boundingBox())!;
      const box = (await shown.boundingBox())!;
      expect.soft(box.x + box.width <= button.x || box.y + box.height <= button.y, `${width} ${note}`).toBe(true);
    }
  }
  // Cut off for the eye only.
  await expect(shown).toHaveText(`Angemeldet als ${name}`);
  await expect(shown).toHaveAttribute('title', name);
});

test('nothing private is left after the logout', async ({ page, login }) => {
  await login(page, MARA);
  await page.getByRole('link', { name: 'Crew' }).click();
  await expect(page.getByRole('heading', { name: /Mara Testpilot/ })).toBeVisible();
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Hangar' })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
  await expect(page.getByText('Mara Testpilot')).toHaveCount(0);
});

test('a session that ended elsewhere also leaves the header', async ({ page, app, login }) => {
  await login(page, MARA);
  await page.context().clearCookies();
  await page.getByRole('link', { name: 'Konto' }).click();
  await expect(page.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
  await expect(page).toHaveURL(`${app.url}/`);
  await expect(page.getByText('Mara Testpilot')).toHaveCount(0);
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('login, pages and logout work', async ({ page, login }) => {
    await login(page, MARA);
    await page.getByRole('link', { name: 'Crew' }).click();
    await expect(page.getByRole('heading', { name: 'Crew' })).toBeVisible();
    await page.getByRole('button', { name: 'Abmelden' }).click();
    await expect(page.getByRole('button', { name: 'Mit EVE anmelden' })).toBeVisible();
  });
});
