// The adviser in English: the consent, a question, its answer, the page about AI shares and the panel on the workbench.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { AI_KEYS, rework } from '../../tools/fake-ai/server.ts';
import { find, say, use } from '../advisor-turns.ts';
import { inEnglish, noGerman } from './english.ts';
import { expect, test, withLibrary, withoutDraft } from './server.ts';

const SHOTS = process.env.SHOTS_DIR;
const [ASKER, GIVER, WORKER] = [90000751, 90000752, 90000753];
const ASK = 'POST /v1/messages';
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const RIFTER = `[Rifter, Little one]
Damage Control II
Gyrostabilizer II

5MN Microwarpdrive II

200mm AutoCannon II, EMP S
200mm AutoCannon II, EMP S`;

test.beforeAll(async ({ app, eve, data, databaseUrl }) => {
  const skills = Object.entries(allSkills(initEngineFromFiles().sde, 5)).map(([id, level]) => ({ skill_id: Number(id), trained_skill_level: level, active_skill_level: level, skillpoints_in_skill: 1 }));
  for (const [id, name] of [[ASKER, 'Ada Testpilot'], [GIVER, 'Gil Testpilot'], [WORKER, 'Will Testpilot']] as const) {
    if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, skills });
  }
  await withLibrary({ app, eve, data, databaseUrl });
});
test.beforeEach(({ page }) => page.route('https://images.evetech.net/**', (route) => route.fulfill({ contentType: 'image/png', body: PIXEL })));
test.afterEach(({ ai }) => void ai.answers.delete(ASK));

/** At the size of a laptop and on a phone: nothing is German, everything is accessible and nothing sticks out. */
async function sound(page: Page, name: string) {
  if (page.viewportSize()!.width >= 400) await page.setViewportSize({ width: 1280, height: 800 });
  await noGerman(page);
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/adviser-${name}-${page.viewportSize()!.width}.png`, fullPage: true });
}
const unfold = (page: Page) => page.locator('details').evaluateAll((all) => all.forEach((one) => one.setAttribute('open', '')));
/** The page after the login may still load, and that stops the first try. */
const visit = (page: Page, url: string) => expect(() => page.goto(url)).toPass();
async function agree(page: Page, url: string) {
  await visit(page, `${url}/berater`);
  await expect(page.getByRole('heading', { level: 1, name: 'Adviser' })).toBeVisible();
  await sound(page, 'consent');
  await page.getByLabel('I am at least 18 years old.').check();
  await page.getByRole('button', { name: 'Agree and switch on the adviser' }).click();
  await expect(page.getByLabel('Your question')).toBeVisible();
}

test('a question is asked, answered and followed up in English', async ({ page, ai, app, login }) => {
  test.setTimeout(120_000);
  await login(page, ASKER);
  await inEnglish(page, app);
  await agree(page, app.url);
  await expect(page.getByText(/\d+ of 10 questions left in \w+/)).toBeVisible();
  await page.getByRole('link', { name: 'I am an FC and want a fleet of cruisers.' }).click();
  await expect(page.getByLabel('Your question')).toHaveValue('I am an FC and want a fleet of cruisers.');
  await sound(page, 'form');

  const answer = { text: 'The first ship keeps its distance. The other one brings more damage.', pro: ['Both are flown often.'], contra: ['Against logistics the damage is too low.'], proposals: ['F1', 'F2', 'F3'].map((ref) => ({ ref, role: 'damage', reason: 'Withstands a lot.' })) };
  ai.script([{ ...use(find({ sort: 'ehp' })), delayMs: 3000 }, { ...say(answer), delayMs: 5000 }]);
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await page.waitForURL(/\/berater\/[0-9a-f-]{36}$/);
  const steps = page.getByRole('log', { name: 'What the adviser is doing' }).getByRole('listitem');
  await expect(steps.nth(2)).toHaveText('Searches flown fits', { timeout: 15_000 });
  await sound(page, 'running');
  await expect(page.locator('main [role=status]')).toHaveText(/The answer is there\./, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'What speaks for it' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Proposals' }).locator('.card')).toHaveCount(3);
  await sound(page, 'answer');
  await page.getByRole('button', { name: 'Save all' }).click();
  await expect(page.locator('main [role=status]')).toContainText('with the tag “Adviser”');

  ai.script([{ content: [{ type: 'text', text: '?' }] }, { content: [{ type: 'text', text: '?' }] }]);
  await page.getByLabel('Your follow-up question').fill('Is there a cheaper way?');
  await page.getByRole('button', { name: 'Follow up' }).click();
  await expect(page.getByText('The AI did not give a usable answer.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Earlier in this conversation' })).toBeVisible();
  await sound(page, 'follow-up');
  await page.goto(`${app.url}/berater`);
  await sound(page, 'questions');
});

test('a key is saved, shared and deleted in English', async ({ page, app, login }) => {
  test.setTimeout(90_000);
  await login(page, GIVER);
  await inEnglish(page, app);
  await visit(page, `${app.url}/konto/ki`);
  await expect(page.getByRole('heading', { level: 1, name: 'AI shares' })).toBeVisible();
  await unfold(page);
  await sound(page, 'shares-empty');
  const says = page.locator('p[role=status]:not(:empty)');
  await page.getByRole('combobox', { name: 'Provider' }).selectOption('anthropic');
  await page.locator('section[aria-labelledby=key]').getByLabel('Key', { exact: true }).fill(AI_KEYS.anthropic);
  await page.getByRole('button', { name: 'Check and save' }).click();
  await expect(says).toHaveText('Your key is saved.');
  await page.getByLabel('US dollars per month').fill('1,2.50');
  await page.getByRole('button', { name: 'Save amount' }).click();
  await expect(says).toContainText('Enter at least');
  await page.getByLabel('US dollars per month').fill('12.50');
  await page.getByRole('button', { name: 'Save amount' }).click();
  await expect(says).toHaveText('The amount is saved.');
  const part = page.getByRole('region', { name: 'Your key for others' });
  await part.getByLabel('Exact name in EVE').fill('Ada Testpilot');
  await part.getByRole('button', { name: 'Search' }).click();
  await expect(says).toHaveText('Found: the character Ada Testpilot.');
  await part.locator('.found').getByLabel('Questions per person per month').fill('1000');
  await part.locator('.found').getByRole('button', { name: /^Share/ }).click();
  await expect(says).toHaveText('Ada Testpilot may now ask at your expense, 1,000 questions per person per month.');
  await unfold(page);
  await sound(page, 'shares');
  await part.getByRole('button', { name: /^Revoke/ }).click();
  await expect(says).toContainText('Do you want to end the share for Ada Testpilot?');
  await page.waitForTimeout(1100);
  await part.getByRole('button', { name: /^Yes, revoke/ }).click();
  await expect(says).toContainText('The share for Ada Testpilot is revoked.');
  await page.getByRole('button', { name: 'Delete key' }).click();
  await expect(says).toContainText('Do you want to delete your key?');
  await page.waitForTimeout(1100);
  await page.getByRole('button', { name: 'Yes, delete' }).click();
  await expect(says).toContainText('Your key is deleted.');
});

test('a fit is changed with the adviser beside the workbench in English', async ({ page, ai, app, login }) => {
  test.setTimeout(120_000);
  await withoutDraft(page);
  await login(page, WORKER);
  await inEnglish(page, app);
  await agree(page, app.url);
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit as text/).fill(RIFTER);
  await page.getByRole('button', { name: 'Show fit' }).click();
  await page.getByRole('button', { name: 'Rebuild with the adviser' }).click();
  const panel = page.getByRole('region', { name: 'Rebuild with the adviser' });
  await panel.getByRole('button', { name: 'more EM resistance' }).click();
  await expect(panel.getByLabel('What should be different?')).toHaveValue('I want more EM resistance.');
  await sound(page, 'work-open');
  ai.answers.set(ASK, (body) => ({ ...rework(body)!, delayMs: 1000 }));
  await panel.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(panel.getByRole('timer')).toContainText('The adviser has been working for');
  const card = panel.getByRole('article').first();
  await expect(card).toContainText('In: + EM Coating II', { timeout: 25_000 });
  await expect(panel).toContainText('This is the fake AI. It always swaps only one part.');
  await sound(page, 'work-answer');
  await card.getByRole('button', { name: /^Apply/ }).click();
  await expect(card).toContainText('Is on the workbench');
  await expect(page.locator('.tools [aria-live=polite] > p').first()).toContainText('Proposal 1 of the adviser applied.');
});
