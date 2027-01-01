import AxeBuilder from '@axe-core/playwright';
import { expect, test, withoutDraft } from './server.ts';

const OWNER = 90000057;
const LONG = `<b>${'Sehr langer Name '.repeat(5)}</b>`;

test('the implants of a jump clone count as soon as it is chosen, and another pilot starts with the worn ones', async ({ page, app, eve, login }) => {
  if (!eve.characters.some(({ id }) => id === OWNER)) {
    eve.characters.push({
      ...eve.characters[0]!, id: OWNER, name: 'Klon Testpilot', owner: 'owner-clone', implants: [],
      clones: [
        // Zainou 'Gypsy' CPU Management EE-603: 3 % more CPU.
        { jump_clone_id: 1, name: LONG, location_id: 60008494, location_type: 'station', implants: [13216] },
        { jump_clone_id: 2, location_id: 1_045_000_000_041, location_type: 'structure', implants: [] },
      ],
    });
  }
  await withoutDraft(page);
  await login(page, OWNER);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Klone]');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 950 });
  const pilot = page.getByRole('region', { name: 'Pilot' });
  const [skills, implants] = [pilot.getByLabel('Skills'), pilot.getByLabel('Implantate')];
  const cpu = page.getByText(/frei von [\d.,]+\stf/).first();
  // With the engine every choice counts at once.
  await expect(pilot.getByRole('button', { name: 'Berechnen' })).toBeHidden();
  await skills.selectOption({ label: 'Klon Testpilot' });
  await expect(implants.locator('optgroup option')).toHaveText([/^<b>Sehr langer Name .*\(1 Implantat\)$/, 'Struktur ohne Zugang (keine Implantate)']);
  const worn = await cpu.innerText();
  await implants.selectOption('clone:1');
  await expect(pilot).toContainText('Implantate: Klon „<b>Sehr langer');
  await expect(cpu).not.toHaveText(worn);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (page.viewportSize()!.width === 1920) expect((await pilot.boundingBox())!.y + (await pilot.boundingBox())!.height).toBeLessThanOrEqual(920);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await implants.selectOption('clone:2');
  await expect(cpu).toHaveText(worn);
  await implants.selectOption('clone:1');
  await skills.selectOption('all5');
  await expect(implants).toHaveValue('');
  await expect(implants.locator('optgroup')).toHaveCount(0);
});
