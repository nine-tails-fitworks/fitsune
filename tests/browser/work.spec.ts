import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { check, propose, say, use } from '../advisor-turns.ts';
import { rework } from '../../tools/fake-ai/server.ts';
import { expect, test, withoutDraft } from './server.ts';

const SHOTS = process.env.SHOTS;
const [WORKER, COMER] = [90000741, 90000742];
const RIFTER = `[Rifter, Geheimer Name]
Damage Control II
Gyrostabilizer II

5MN Microwarpdrive II
Warp Scrambler II

200mm AutoCannon II, EMP S
200mm AutoCannon II, EMP S
200mm AutoCannon II, EMP S`;
const ASK = 'POST /v1/messages';

test.beforeAll(({ eve }) => {
  const skills = Object.entries(allSkills(initEngineFromFiles().sde, 5)).map(([id, level]) => ({ skill_id: Number(id), trained_skill_level: level, active_skill_level: level, skillpoints_in_skill: 1 }));
  for (const [id, name] of [[WORKER, 'Wera Testpilot'], [COMER, 'Xenia Testpilot']] as const) {
    if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, skills });
  }
});
test.afterEach(({ ai }) => void ai.answers.delete(ASK));

const good = async (page: Page, what: string) => {
  expect((await new AxeBuilder({ page }).analyze()).violations, what).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what).toBe(true);
};
async function look(page: Page, name: string, project: string) {
  if (!SHOTS) return;
  const usual = page.viewportSize()!;
  for (const [width, height] of project === 'desktop' ? [[1920, 950], [1280, 720]] as const : [[360, 800]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/4-${name}-${width}.png` });
  }
  await page.setViewportSize(usual);
}
const opener = (page: Page) => page.getByRole('button', { name: 'Mit dem Berater umbauen' });
const panel = (page: Page) => page.getByRole('region', { name: 'Mit dem Berater umbauen' });
const field = (page: Page) => panel(page).getByLabel('Was soll anders werden?');
const lows = (page: Page) => page.getByRole('region', { name: 'Low-Slots', exact: true });
const said = (page: Page) => page.locator('.tools [aria-live=polite] > p').first();
const card = (page: Page, n: number) => panel(page).getByRole('article').nth(n);

test('a fit is reworked step by step beside the workbench', async ({ page, ai, app, login }, { project }) => {
  test.setTimeout(150_000);
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('ERR_FAILED') && problems.push(m.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
  const paste = async () => {
    await page.goto(`${app.url}/werkbank`);
    await page.getByLabel(/^Fit als Text/).fill(RIFTER);
    await page.getByRole('button', { name: 'Fit zeigen' }).click();
    await expect(lows(page)).toContainText('Gyrostabilizer II');
  };
  // For a guest there is no adviser.
  await paste();
  await expect(opener(page)).toHaveCount(0);
  await withoutDraft(page);
  await login(page, WORKER);
  await paste();
  if (project.name === 'desktop') {
    // Above the tabs, however long the panel below them is.
    const usual = page.viewportSize()!;
    for (const width of [1024, 1280]) {
      await page.setViewportSize({ width, height: 720 });
      for (const name of ['Kosten', 'Werte']) {
        await page.getByRole('tab', { name }).click();
        await page.evaluate(() => scrollTo(0, 0));
        await expect(opener(page), `${width} ${name}`).toBeInViewport({ ratio: 1 });
      }
    }
    await page.setViewportSize(usual);
  }
  await opener(page).click();
  await expect(panel(page).getByRole('heading', { name: 'Mit dem Berater umbauen' })).toBeFocused();
  await expect(panel(page)).toContainText('musst du lesen und bestätigen, was an die KI geht');
  await good(page, 'no consent');
  await panel(page).getByRole('link', { name: 'Berater einschalten' }).click();
  await page.getByLabel('Ich bin mindestens 18 Jahre alt.').check();
  await page.getByRole('button', { name: 'Zustimmen und Berater einschalten' }).click();
  await expect(page.getByLabel('Deine Frage')).toBeVisible();

  await paste();
  await opener(page).click();
  await panel(page).getByRole('button', { name: 'mehr EM-Resistenz' }).click();
  await expect(field(page)).toHaveValue('Ich möchte mehr EM-Resistenz.');
  await expect(field(page)).toBeFocused();
  await good(page, 'open');
  await look(page, 'frage', project.name);

  ai.answers.set(ASK, (body) => ({ ...rework(body)!, delayMs: 1500 }));
  await panel(page).getByRole('button', { name: 'Fragen', exact: true }).click();
  await expect(panel(page).getByRole('timer')).toBeVisible();
  await good(page, 'running');
  await look(page, 'arbeitet', project.name);
  await expect(card(page, 1)).toBeVisible({ timeout: 25_000 });
  const [sent] = ai.requests.filter(({ route }) => route === ASK).slice(-1);
  expect(sent!.body).not.toContain('Geheimer');
  await expect(card(page, 0)).toContainText('Raus: − Gyrostabilizer II');
  await expect(card(page, 0)).toContainText('Rein: + EM Coating II');
  await expect(card(page, 0)).toContainText('DPS');
  await expect(card(page, 0)).toContainText('EM');
  // Nothing has changed on the bench by itself.
  await expect(lows(page)).toContainText('Gyrostabilizer II');
  await good(page, 'answer');
  await look(page, 'antwort', project.name);

  await card(page, 0).getByRole('button', { name: 'Übernehmen' }).click();
  await expect(lows(page)).toContainText('EM Coating II');
  await expect(lows(page)).not.toContainText('Gyrostabilizer II');
  await expect(said(page)).toContainText('Vorschlag 1 des Beraters übernommen.');
  await expect(card(page, 0)).toContainText('Liegt auf der Werkbank');
  // From here the next proposal is near.
  await expect(card(page, 0).getByRole('heading')).toBeFocused();
  await expect(card(page, 0).getByRole('heading')).toBeInViewport();
  await expect(card(page, 1)).toContainText('Raus: − EM Coating II');
  await expect(panel(page)).toBeVisible();
  if (project.name === 'desktop') {
    // The ring and the core values stay beside it.
    await expect(page.getByRole('region', { name: 'Kernwerte' })).toBeInViewport();
    await expect(lows(page)).toBeInViewport();
  }
  await good(page, 'taken');
  await look(page, 'uebernommen', project.name);

  await page.locator('.tools').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(lows(page)).toContainText('Gyrostabilizer II');
  await expect(card(page, 0).getByRole('button', { name: 'Übernehmen' })).toBeVisible();
  // Its prices are there since it was on the bench.
  await expect(card(page, 0)).toContainText(/Preis: [\d.,]+ ISK (mehr|weniger) in Jita/);
  // Changed in between: it says so.
  await expect(panel(page).getByText('nicht mehr der Fit von deiner Frage')).toHaveCount(0);
  await card(page, 1).getByRole('button', { name: 'Übernehmen' }).click();
  await expect(card(page, 1)).toContainText('Liegt auf der Werkbank');
  await lows(page).getByRole('button', { name: /^Platz 1 / }).focus();
  await page.keyboard.press('Delete');
  await expect(panel(page).getByText('nicht mehr der Fit von deiner Frage')).toBeVisible();
  await expect(card(page, 0)).toContainText('Rein: + Damage Control II, + EM Coating II');

  // The talk goes on with the fit as it is now.
  const count = ai.requests.length;
  await field(page).fill('Und jetzt mehr Tank');
  await panel(page).getByRole('button', { name: 'Fragen', exact: true }).click();
  await expect(panel(page)).toContainText('Sie hat bekommen, was davor in diesem Gespräch steht.', { timeout: 25_000 });
  const shown = JSON.parse(ai.requests.slice(count).filter(({ route }) => route === ASK)[1]!.body) as { messages: { content: { type: string; content: string }[] }[] };
  const result = shown.messages.flatMap(({ content }) => content).find(({ type }) => type === 'tool_result')!.content;
  expect(result).not.toContain('Damage Control');
  await expect(panel(page).getByRole('link', { name: 'Ganzes Gespräch mit 2 Fragen' })).toBeVisible();

  // Closed and opened again, saved, and loaded again it is still there.
  await panel(page).getByRole('button', { name: 'Berater schließen' }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel(page)).toContainText('Und jetzt mehr Tank');
  await page.locator('.tools').getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog').getByLabel('Name')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await expect(panel(page)).toContainText('Und jetzt mehr Tank');
  await page.reload();
  await expect(panel(page)).toContainText('Und jetzt mehr Tank');

  // From the page of the adviser back to the workbench with a proposal and the same talk.
  await panel(page).getByRole('link', { name: 'Ganzes Gespräch mit 2 Fragen' }).click();
  await expect(page.getByText('zum Fit auf der Werkbank')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Noch einmal fragen' })).toHaveCount(0);
  await good(page, 'talk page');
  await look(page, 'gespraech', project.name);
  await page.getByRole('link', { name: /^Damit weiterarbeiten/ }).first().click();
  await expect(lows(page)).toContainText('EM Coating II');
  await expect(panel(page)).toContainText('Und jetzt mehr Tank');
  await expect(card(page, 0)).toContainText('Liegt auf der Werkbank');
  await page.getByRole('button', { name: 'Werkbank schließen' }).click();
  await expect(page).toHaveURL(/\/berater\/[0-9a-f-]{36}$/);
  expect(problems).toEqual([]);
});

test('between the tabs and columns the adviser gives its place back', async ({ page, app, login }, { project }) => {
  test.skip(project.name === 'phone');
  await login(page, WORKER);
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(RIFTER);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  const ammo = page.locator('#panel-ammo');
  await expect(ammo).toBeVisible();
  await opener(page).click();
  await expect(panel(page)).toBeVisible();
  await expect(ammo).toBeHidden();
  await panel(page).getByRole('button', { name: 'Berater schließen' }).click();
  await expect(ammo).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await opener(page).click();
  await expect(page.getByRole('tab', { name: 'Berater' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Werte' }).click();
  await expect(panel(page)).toBeHidden();
  await page.getByRole('tab', { name: 'Berater' }).click();
  await expect(panel(page)).toBeVisible();
  await panel(page).getByRole('button', { name: 'Berater schließen' }).click();
  await expect(page.getByRole('tab', { name: 'Berater' })).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Werte' })).toHaveAttribute('aria-selected', 'true');
});

test('from the page of the adviser: another ship is named, changes by hand are told, and the talk stays with its fit', async ({ page, ai, app, login }, { project }) => {
  test.setTimeout(150_000);
  await login(page, COMER);
  await page.goto(`${app.url}/berater`);
  await page.getByLabel('Ich bin mindestens 18 Jahre alt.').check();
  await page.getByRole('button', { name: 'Zustimmen und Berater einschalten' }).click();
  ai.script([
    use(check({ hull: 'Rifter' }, { action: 'add', part: 'Damage Control II' }), check({ hull: 'Thorax' }, { action: 'add', part: 'Damage Control II' })),
    say({ text: 'Zwei Schiffe.', proposals: propose('F1', 'F2').map((one, i) => ({ ...one, role: ['klein', 'mehr Schaden'][i]! })) }),
  ]);
  await page.getByLabel('Deine Frage').fill('Welches Schiff passt zu mir?');
  await page.getByRole('button', { name: 'Fragen', exact: true }).click();
  await page.getByRole('link', { name: /^Damit weiterarbeiten/ }).first().click({ timeout: 25_000 });
  await expect(card(page, 0)).toContainText('Liegt auf der Werkbank');
  await expect(card(page, 1).getByRole('heading')).toHaveText('Vorschlag 2: Thorax, anderes Schiff');
  await expect(card(page, 1)).toContainText('mehr Schaden');
  const byHand = panel(page).getByText('Du hast den Fit auf der Werkbank geändert');
  await expect(byHand).toHaveCount(0);
  await lows(page).getByRole('button', { name: /^Platz 1 / }).focus();
  await page.keyboard.press('Delete');
  await expect(byHand).toBeVisible();
  await card(page, 1).scrollIntoViewIfNeeded();
  await look(page, 'anderes-schiff', project.name);

  await card(page, 1).getByRole('button', { name: 'Übernehmen' }).click();
  await expect(card(page, 1)).toContainText('Liegt auf der Werkbank');
  await expect(card(page, 0).getByRole('heading')).toHaveText('Vorschlag 1: Rifter, anderes Schiff');
  await expect(byHand).toHaveCount(0);
  await expect(said(page)).toContainText('das Schiff ist jetzt: Thorax');
  const core = page.getByRole('region', { name: 'Kernwerte' });
  await expect(core).toContainText('Thorax');
  await expect(core).not.toContainText('Rifter');
  await good(page, 'another ship');

  // Another pilot than that of the question.
  const other = panel(page).getByText('Du hast inzwischen einen anderen Piloten');
  await expect(other).toHaveCount(0);
  if (await page.getByRole('tab', { name: 'Pilot' }).isVisible()) await page.getByRole('tab', { name: 'Pilot' }).click();
  await page.locator('#panel-pilot').getByRole('combobox', { name: 'Skills' }).selectOption('none');
  await expect(other).toBeVisible();

  // The same draft goes on, with what was typed.
  await field(page).fill('noch nicht gefragt');
  await page.getByRole('button', { name: 'Werkzeuge' }).click();
  await page.getByRole('button', { name: 'Anderen Fit oder anderes Schiff wählen' }).click();
  await page.getByRole('button', { name: 'Weiterbauen' }).click();
  await expect(card(page, 1)).toContainText('Liegt auf der Werkbank');
  await expect(field(page)).toHaveValue('noch nicht gefragt');
  await page.locator('.tools').getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog').getByLabel('Name')).toHaveValue('Thorax');
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await expect(card(page, 1)).toContainText('Liegt auf der Werkbank');
  await expect(field(page)).toHaveValue('noch nicht gefragt');

  // Whoever reads something else when the answer comes stays there.
  ai.answers.set(ASK, (body) => ({ ...rework(body)!, delayMs: 1500 }));
  await panel(page).getByRole('button', { name: 'Fragen', exact: true }).click();
  await expect(panel(page).getByRole('timer')).toBeVisible();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(300);
  const topOf = () => page.locator('#panel-ammo, #panel-target').first().evaluate((element) => element.getBoundingClientRect().top);
  const before = await topOf();
  await expect(card(page, 1)).toBeVisible({ timeout: 25_000 });
  expect(Math.abs((await topOf()) - before)).toBeLessThan(5);
});

test('the talk stays with the draft, whatever is looked at beside it', async ({ page, ai, app, login }) => {
  test.setTimeout(150_000);
  await login(page, COMER);
  await page.goto(`${app.url}/berater`);
  // The test before may have done it.
  const age = page.getByLabel('Ich bin mindestens 18 Jahre alt.');
  await expect(age.or(page.getByLabel('Deine Frage'))).toBeVisible();
  if (await age.isVisible()) {
    await age.check();
    await page.getByRole('button', { name: 'Zustimmen und Berater einschalten' }).click();
  }
  ai.script([
    use(check({ hull: 'Rifter' }, { action: 'add', part: 'Damage Control II' }), check({ hull: 'Thorax' }, { action: 'add', part: 'Damage Control II' })),
    say({ text: 'Zwei Schiffe.', proposals: propose('F1', 'F2').map((one, i) => ({ ...one, role: ['klein', 'mehr Schaden'][i]! })) }),
  ]);
  await page.getByLabel('Deine Frage').fill('Welches Schiff passt zu mir?');
  await page.getByRole('button', { name: 'Fragen', exact: true }).click();
  const proposals = page.getByRole('link', { name: /^Damit weiterarbeiten/ });
  await expect(proposals).toHaveCount(2, { timeout: 25_000 });
  const talk = page.url();
  const core = page.getByRole('region', { name: 'Kernwerte' });
  const line = page.getByRole('region', { name: 'Dein Entwurf' });

  // A draft without a talk gets none from the fit beside it.
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(RIFTER);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.locator('.tools .note')).toContainText('Entwurf von heute');
  await page.goto(talk);
  await proposals.nth(1).click();
  await expect(core).toContainText('Thorax');
  await expect(card(page, 1)).toContainText('Liegt auf der Werkbank');
  await line.getByRole('button', { name: 'Weiterbauen' }).click();
  await expect(core).toContainText('Rifter');
  await expect(lows(page)).toContainText('Gyrostabilizer II');
  await expect(panel(page)).toHaveCount(0);

  // The talk comes along when its fit takes the place of the draft.
  await page.goto(talk);
  await proposals.nth(1).click();
  await expect(card(page, 1)).toContainText('Liegt auf der Werkbank');
  await field(page).fill('noch nicht gefragt');
  await lows(page).getByRole('button', { name: /^Platz 1 / }).focus();
  await page.keyboard.press('Delete');
  await page.getByRole('dialog', { name: 'Diesen Fit ändern?' }).getByRole('button', { name: 'Ändern' }).click();
  await expect(page.locator('.tools .note')).toContainText('Entwurf von heute');
  await expect(field(page)).toHaveValue('noch nicht gefragt');

  // Looking at something else costs nothing.
  await page.goto(talk);
  await proposals.nth(0).click();
  await expect(core).toContainText('Rifter');
  await expect(line).toContainText('Thorax');
  await page.getByRole('button', { name: 'Werkbank schließen' }).click();
  await expect(page).toHaveURL(talk);
  await expect(proposals).toHaveCount(2);
  await page.getByRole('link', { name: 'Werkbank' }).first().click();
  await expect(core).toContainText('Thorax');
  await expect(card(page, 1)).toContainText('Vorschlag 2');
  await expect(panel(page).getByText('Du hast den Fit auf der Werkbank geändert')).toBeVisible();

  // Also when the page is loaded again.
  await page.reload();
  await expect(card(page, 1)).toContainText('Vorschlag 2');
});

test('without a connection the adviser can be closed, and comes when it is back', async ({ page, app, login }) => {
  await login(page, COMER);
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(RIFTER);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(lows(page)).toContainText('Gyrostabilizer II');
  await page.context().setOffline(true);
  await opener(page).click();
  const problem = page.getByRole('alert').filter({ hasText: 'ließ sich nicht laden' });
  await expect(problem).toBeFocused();
  await page.locator('#panel-work').getByRole('button', { name: 'Schließen' }).click();
  await expect(problem).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
  await opener(page).click();
  await expect(problem).toBeVisible();
  await page.context().setOffline(false);
  await expect(panel(page).getByRole('heading', { name: 'Mit dem Berater umbauen' })).toBeVisible();
});
