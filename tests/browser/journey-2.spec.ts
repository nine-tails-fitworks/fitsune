import { find, propose, say, use } from '../advisor-turns.ts';
import { ADDRESS_HEADER } from '../server/harness.ts';
import { expect, test, withLibrary } from './server.ts';

const [OWNER, OTHER] = [90000711, 90000712];

test.beforeAll(async ({ app, eve, data, databaseUrl }) => {
  for (const [id, name] of [[OWNER, 'Nele Testpilot'], [OTHER, 'Ole Testpilot']] as const) {
    if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}` });
  }
  await withLibrary({ app, eve, data, databaseUrl });
});

test('from the library over the own pilot to a saved fit, a question and a saved fleet, and nobody else sees it', async ({ page, app, ai, login, browser }) => {
  test.setTimeout(120_000);
  await login(page, OWNER);

  await test.step('the library shows the values of the own pilot', async () => {
    await page.getByRole('navigation').getByRole('link', { name: 'Bibliothek' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'gerechnet' })).toContainText('Werte für Nele Testpilot');
  });

  await test.step('open a hit and save it', async () => {
    await page.locator('tbody').getByRole('link', { name: 'Drake', exact: true }).click();
    await expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
    await page.getByRole('button', { name: 'Speichern' }).click();
    const dialog = page.getByRole('dialog', { name: 'Neuen Fit speichern' });
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Geheime Drake');
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  });

  await test.step('ask the adviser', async () => {
    await page.getByRole('navigation').getByRole('link', { name: 'Berater' }).click();
    await page.getByLabel('Ich bin mindestens 18 Jahre alt.').check();
    await page.getByRole('button', { name: 'Zustimmen und Berater einschalten' }).click();
    ai.script([use(find()), say({ text: 'Diese drei ergänzen sich.', proposals: propose('F1', 'F2', 'F3') })]);
    await page.getByLabel('Deine Frage').fill('Geheime Frage nach einer Flotte');
    await page.getByRole('button', { name: 'Fragen', exact: true }).click();
    await expect(page.getByText('Diese drei ergänzen sich.')).toBeVisible({ timeout: 20_000 });
  });
  const answer = page.url();

  await test.step('save the fleet and look at it', async () => {
    await page.getByLabel('Tag für alle').fill('Geheimflotte');
    await page.getByRole('button', { name: 'Alle speichern' }).click();
    await page.getByRole('link', { name: 'In der Flotte ansehen' }).click();
    await page.waitForURL(/\/flotte/);
    await page.goto(`${app.url}/fits?q=Geheimflotte`);
    await expect(page.locator('main .card')).toHaveCount(3);
  });

  await test.step('another account sees nothing of it', async () => {
    const context = await browser.newContext({ extraHTTPHeaders: { [ADDRESS_HEADER]: '192.0.2.64' } });
    const other = await context.newPage();
    await other.route('https://images.evetech.net/**', (route) => route.abort());
    await login(other, OTHER);
    for (const path of ['/fits', '/berater', '/flotte?tag=Geheimflotte', '/konto']) {
      await other.goto(app.url + path);
      const text = await other.locator('main').innerText();
      for (const secret of ['Geheime Drake', 'Geheime Frage', 'Diese drei', 'Drake']) expect(text, path).not.toContain(secret);
    }
    expect((await other.goto(answer))!.status()).toBe(404);
    expect((await other.goto(`${answer}/stand`))!.status()).toBe(404);
    await context.close();
  });
});
