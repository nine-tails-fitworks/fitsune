import { expect, test } from './server.ts';

test('a tab of an older Fitsune loads itself again with the next page, once', async ({ page, app, login }) => {
  await login(page, 90000001);
  await page.goto(`${app.url}/fits`, { waitUntil: 'networkidle' });
  let loads = 0;
  page.on('request', (request) => void (loads += Number(request.isNavigationRequest())));
  await page.getByRole('link', { name: 'Crew' }).click();
  await expect(page).toHaveURL(/\/crew$/);
  await page.waitForLoadState('networkidle');
  expect(loads).toBe(0);

  await page.route('**/__data.json*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'x-sveltekit-version': 'newer' } });
  });
  await page.getByRole('link', { name: 'Hangar' }).click();
  await expect.poll(() => loads).toBe(1);
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/\/hangar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Hangar' })).toBeVisible();
  expect(loads).toBe(1);
});
