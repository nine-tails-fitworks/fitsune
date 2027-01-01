import { CARACAL, CLAYMORE, SCIMITAR } from '../fleet-fits.ts';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import { expect, test, withLibrary } from './server.ts';

// Takes the pictures of the README: PICTURES=docs/bilder npx playwright test --project=desktop browser.pictures.spec
const PICTURES = process.env.PICTURES;
test.skip(!PICTURES, 'Only when the README needs new pictures.');
test.use({ viewport: { width: 1366, height: 768 } });

test('the pictures of the README', async ({ page, app, eve, data, databaseUrl }) => {
  // No test gets the real icons, so each type has a plain hexagon in a colour of its own. Ships keep the drawing.
  await page.route(/^https:\/\/images\.evetech\.net\/types\/\d+\/icon/, (route) => {
    const hue = (Number(route.request().url().match(/types\/(\d+)/)![1]) * 47) % 360;
    return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path fill="hsl(${hue} 45% 55%)" stroke="hsl(${hue} 45% 80%)" stroke-width="3" d="M32 12l18 10v20L32 52 14 42V22z"/></svg>` });
  });
  await withLibrary({ app, eve, data, databaseUrl });
  const shoot = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${PICTURES}/${name}.png`, animations: 'disabled' });
  };

  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(`${readReferenceFits().find(({ name }) => name === 'projectile-long-hurricane')!.text.trim()}\n\n\nHobgoblin II x5`);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('button', { name: /^Kosten [\d.]/ })).toBeVisible();
  await shoot('werkbank');

  await page.goto(`${app.url}/bibliothek`);
  await expect(page.locator('tbody tr').first()).toBeVisible();
  await shoot('bibliothek');

  await page.goto(`${app.url}/flotte`);
  for (const text of [CARACAL, CLAYMORE, SCIMITAR]) {
    await page.getByLabel(/^Fit als Text/).fill(text);
    await page.getByRole('button', { name: 'Dazunehmen' }).click();
    await expect(page.getByLabel(/^Fit als Text/)).toHaveValue('');
  }
  await shoot('flotte');
});
