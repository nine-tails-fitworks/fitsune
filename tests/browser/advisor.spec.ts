import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import postgres from 'postgres';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { find, propose, say, use } from '../advisor-turns.ts';
import { expect, test, tool, withLibrary } from './server.ts';

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const FREE_QUESTIONS = 10;
/** Where the pictures of the pages go, for somebody who wants to look at them. */
const SHOTS = process.env.SHOTS;
const [ASKER, READER, FLYER, BORROWER, TALKER] = [90000701, 90000702, 90000703, 90000704, 90000705];

test.beforeAll(async ({ app, eve, data, databaseUrl }) => {
  // With all skills the fits keep to the rules, so none of them is left out.
  const skills = Object.entries(allSkills(initEngineFromFiles().sde, 5)).map(([id, level]) => ({ skill_id: Number(id), trained_skill_level: level, active_skill_level: level, skillpoints_in_skill: 1 }));
  for (const [id, name] of [[ASKER, 'Kira Testpilot'], [READER, 'Liv Testpilot'], [FLYER, 'Mia Testpilot'], [BORROWER, 'Nora Testpilot'], [TALKER, 'Ona Testpilot']] as const) {
    if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, ...((id === ASKER || id === TALKER) && { skills }) });
  }
  await withLibrary({ app, eve, data, databaseUrl });
});
test.beforeEach(({ page }) => page.route('https://images.evetech.net/**', (route) => route.fulfill({ contentType: 'image/png', body: PIXEL })));

const good = async (page: Page, what: string) => {
  expect((await new AxeBuilder({ page }).analyze()).violations, what).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what).toBe(true);
};
/** The three sizes that count. Only the wide project takes them all. */
async function shoot(page: Page, name: string, project: string) {
  if (!SHOTS) return;
  const usual = page.viewportSize()!;
  for (const [width, height] of project === 'desktop' ? [[1920, 950], [1366, 650]] as const : [[360, 800]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: width === 360 });
  }
  await page.setViewportSize(usual);
}
/** What is in sight at the sizes that count. */
async function look(page: Page, name: string, project: string) {
  if (!SHOTS) return;
  const usual = page.viewportSize()!;
  for (const [width, height] of project === 'desktop' ? [[1920, 950], [1280, 720]] as const : [[360, 800]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `${SHOTS}/3-${name}-${width}.png`, fullPage: width === 360 });
  }
  await page.setViewportSize(usual);
}
async function agree(page: Page) {
  await page.getByRole('navigation').getByRole('link', { name: 'Berater' }).click();
  await expect(page.getByRole('heading', { name: 'Berater', level: 1 })).toBeVisible();
  await good(page, 'consent');
  await page.getByLabel('Ich bin mindestens 18 Jahre alt.').check();
  await page.getByRole('button', { name: 'Zustimmen und Berater einschalten' }).click();
  await expect(page.getByLabel('Deine Frage')).toBeVisible();
}
const long = 'Der Cruiser mit den Raketen hält Abstand und trifft auch kleine Ziele. Der andere bringt mehr Schaden, muss dafür aber nah heran.';

test('a question goes from the consent to the answer, with the keyboard, and is deleted again', async ({ page, ai, app, login }, { project }) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await login(page, ASKER);
  await agree(page);
  await expect(page.getByText(`noch ${FREE_QUESTIONS} von ${FREE_QUESTIONS} Fragen im`)).toBeVisible();
  await page.getByRole('link', { name: 'Ich bin FC und möchte eine Flotte von Cruisern.' }).click();
  await expect(page.getByLabel('Deine Frage')).toHaveValue('Ich bin FC und möchte eine Flotte von Cruisern.');
  await good(page, 'form');
  await shoot(page, 'frage', project.name);

  ai.script([
    { ...use(find({ sort: 'ehp' })), delayMs: 5000 },
    { ...say({
      text: `${long} <a href="https://evil.example">Klick hier</a> oder https://evil.example`,
      pro: ['Beide Fits sind oft geflogen.', 'Die meisten Teile gibt es in Jita.'], contra: ['Gegen Logis reicht der Schaden nicht.'], unproven: ['Wie gut deine Leute fliegen.'],
      proposals: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'].map((ref, i) => ({ ref, role: i % 2 ? 'Tank' : 'Schaden', reason: 'Hält viel aus und passt zu den anderen.' })),
    }), delayMs: 5000 },
  ]);
  await page.getByRole('button', { name: 'Fragen', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/berater\/[0-9a-f-]{36}$/);
  const status = page.locator('main [role=status]');
  const steps = page.getByRole('log', { name: 'Was der Berater tut' }).getByRole('listitem');
  // During the first call to the AI, in which no tool runs.
  await expect(steps).toHaveText(['Bereitet deine Frage vor', 'Denkt über deine Frage nach']);
  const clock = page.getByRole('timer');
  const seconds = async () => Number(/seit (\d+) Sekunde/.exec(await clock.innerText())![1]);
  const first = await seconds();
  await expect.poll(seconds).toBeGreaterThan(first);
  await good(page, 'running');
  await expect(steps).toHaveText(['Bereitet deine Frage vor', 'Denkt über deine Frage nach', 'Sucht geflogene Fits', 'Denkt über das Ergebnis nach'], { timeout: 15_000 });
  await expect(steps.last()).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('main')).toContainText(/Schritt 4, \d+ Fits gerechnet\./);
  await shoot(page, 'laeuft', project.name);
  // It comes by itself and is read out.
  await expect(status).toHaveText(/Die Antwort ist da\./, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Nicht belegt' })).toBeVisible();
  await expect(page.getByText('Einschätzung der KI, die Werte in den Karten sind gerechnet')).toBeVisible();
  // Text only.
  await expect(page.getByText('<a href="https://evil.example">Klick hier</a>')).toBeVisible();
  await expect(page.locator('a[href*="evil.example"]')).toHaveCount(0);
  const cards = page.getByRole('region', { name: 'Vorschläge' }).locator('.card');
  await expect(cards).toHaveCount(6);
  await good(page, 'answer');
  await shoot(page, 'antwort', project.name);
  for (const target of await page.locator('main a:visible, main button:visible, main input:not([type=hidden])').all()) {
    if (await target.evaluate((one) => one.closest('p.small') !== null)) continue;
    expect.soft((await target.boundingBox())!.height, await target.innerText()).toBeGreaterThanOrEqual(44);
  }

  if (SHOTS) for (const [width, height] of project.name === 'desktop' ? [[1920, 950], [1366, 650]] as const : []) {
    await page.setViewportSize({ width, height });
    await page.getByRole('region', { name: 'Vergleich' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/vergleich-${width}.png` });
  }
  if (project.name === 'desktop') {
    const table = page.getByRole('region', { name: 'Vergleich' }).getByRole('table');
    const dps = async () => (await table.locator('tbody td:nth-child(6)').allInnerTexts()).map((text) => Number(text.replace(/\D/g, '')));
    await table.getByRole('button', { name: 'DPS' }).click();
    await expect(table.getByRole('columnheader', { name: 'DPS' })).toHaveAttribute('aria-sort', 'descending');
    const down = await dps();
    expect(down).toHaveLength(6);
    expect(down).toEqual(down.toSorted((a, b) => b - a));
    if (SHOTS) await table.screenshot({ path: `${SHOTS}/berater-sortiert.png` });
  }
  await page.getByLabel('Schiffe je Fit').fill('25');
  await page.keyboard.press('Enter');
  await page.waitForURL(/anzahl=25$/);
  await expect(page.getByRole('region', { name: 'Vergleich' })).toContainText('Preis für 25');

  await cards.first().getByRole('button', { name: /^In die Fittings/ }).click();
  await expect(status).toHaveText('Der Fit liegt in deinen Fittings.');
  await expect(cards.first().getByRole('link', { name: /^In den Fittings öffnen/ })).toBeVisible();
  await page.getByLabel('Tag für alle').fill('Freitagsflotte');
  await page.getByRole('button', { name: 'Alle speichern' }).click();
  await expect(status).toContainText('mit dem Tag „Freitagsflotte“');
  await good(page, 'saved');
  await status.getByRole('link', { name: 'In der Flotte ansehen' }).click();
  await expect(page.locator('main')).toContainText('6 verschiedene Fits');

  await page.goto(`${app.url}/berater`);
  await expect(page.getByText(`noch ${FREE_QUESTIONS - 1} von ${FREE_QUESTIONS} Fragen`)).toBeVisible();
  await expect(page.locator('.mine .ships')).toContainText('Drake, ');
  await good(page, 'answers');
  await shoot(page, 'frage-antworten', project.name);
  await page.getByRole('link', { name: /^Ich bin FC .* fertig$/ }).click();
  await page.getByRole('button', { name: 'Gespräch löschen' }).click();
  await page.waitForURL(`${app.url}/berater`);
  await expect(page.getByRole('link', { name: /^Ich bin FC .* fertig$/ })).toHaveCount(0);
  await expect(page.getByText(`noch ${FREE_QUESTIONS - 1} von ${FREE_QUESTIONS} Fragen`)).toBeVisible();
  expect(problems).toEqual([]);
});

test('a saved fit leads to the question about it, and a failure says what to do', async ({ page, ai, app, login }) => {
  test.setTimeout(60_000);
  await login(page, FLYER);
  await agree(page);
  await page.goto(`${app.url}/fits`);
  await page.getByRole('textbox', { name: /^Fit als Text/ }).fill('[Rifter, Meine Rifter]\nDamage Control II');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
  await tool(page, 'Zu diesem Fit fragen');
  await page.waitForURL(/\/berater\?fit=/);
  await expect(page.locator('select[name=fit] option:checked')).toHaveText('Meine Rifter');
  await page.getByLabel('Deine Frage').fill('Was ist daran schlecht?');
  ai.script([{ content: [], stop_reason: 'refusal' }]);
  await page.getByRole('button', { name: 'Fragen', exact: true }).click();
  await expect(page.locator('main [role=status]')).toContainText('Darauf antwortet der Berater nicht.', { timeout: 15_000 });
  await expect(page.getByRole('link', { name: 'Meine Rifter' })).toBeVisible();
  await good(page, 'refused');
});

test('beside the button it says whether the fit is from a doctrine, and it changes with the fit', async ({ page, app, databaseUrl, login }) => {
  await login(page, BORROWER);
  await agree(page);
  for (const name of ['Eigene Rifter', 'Geliehene Rifter']) {
    await page.goto(`${app.url}/fits`);
    await page.getByRole('textbox', { name: /^Fit als Text/ }).fill(`[Rifter, ${name}]\nDamage Control II`);
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  }
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`update fit set origin = 'doctrine' where id = ${page.url().split('/').at(-1)!}`;
  await sql.end();
  const says = page.getByText('Dieser Fit stammt aus einer Doktrin.');
  await expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
  await tool(page, 'Zu diesem Fit fragen');
  await page.waitForURL(/\/berater\?fit=/);
  await expect(says).toBeVisible();
  const [text, button] = [await says.boundingBox(), await page.getByRole('button', { name: 'Fragen', exact: true }).boundingBox()];
  expect(Math.abs(text!.y - button!.y)).toBeLessThan(90);
  await good(page, 'doctrine');
  await page.locator('select[name=fit]').selectOption('Eigene Rifter');
  await expect(says).toHaveCount(0);
  await page.locator('select[name=fit]').selectOption('Geliehene Rifter');
  await expect(says).toBeVisible();
});

test('while it runs: sending shows it, a server that is silent or has forgotten the question is told, and motion can be off', async ({ page, ai, app, login }) => {
  test.setTimeout(60_000);
  await login(page, FLYER);
  await page.goto(`${app.url}/berater`);
  const adult = page.getByLabel('Ich bin mindestens 18 Jahre alt.');
  await expect(adult.or(page.getByLabel('Deine Frage'))).toBeVisible();
  if (await adult.isVisible()) await agree(page);
  await page.getByLabel('Deine Frage').fill('Was fliege ich heute?');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  ai.script([{ ...say({ text: 'Nimm das erste.' }), delayMs: 12_000 }]);
  let send = () => {};
  const held = new Promise<void>((resolve) => { send = resolve; });
  await page.route(/\/berater\?/, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Fragen', exact: true }).click();
  await expect(page.getByText('Deine Frage ist unterwegs.')).toBeVisible();
  await good(page, 'sent');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gesendet-${page.viewportSize()!.width}.png` });
  send();
  await page.waitForURL(/\/berater\/[0-9a-f-]{36}$/);
  const clock = page.getByRole('timer');
  const log = page.getByRole('log');
  await expect(clock).toContainText('Der Berater arbeitet seit');
  expect(await page.locator('.progress > .fox').evaluate((fox) => getComputedStyle(fox).animationName)).toBe('none');
  const early = await clock.innerText();
  await expect(clock).not.toHaveText(early);

  await page.route('**/stand', (route) => route.abort());
  await expect(log).toContainText('Der Stand lässt sich gerade nicht laden.');
  await expect(clock).toHaveText(/^Zuletzt gemeldet hat er sich \d+ Sekunden? nach deiner Frage\.$/);
  const stopped = await clock.innerText();
  await page.waitForTimeout(1500);
  await expect(clock).toHaveText(stopped);
  await good(page, 'lost');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/stumm-${page.viewportSize()!.width}.png` });

  await page.unroute('**/stand');
  await page.route('**/stand', (route) => route.fulfill({ json: { state: 'running', progress: null, ms: 9000 } }));
  await expect(log).toContainText('Der Berater arbeitet nicht mehr an dieser Frage.');
  await expect(clock).toHaveCount(0);
  await good(page, 'gone');

  await page.unroute('**/stand');
  await expect(page.getByText('Nimm das erste.')).toBeVisible({ timeout: 20_000 });
});

test('while it runs: a session that is over leads to the start page', async ({ page, ai, app, login }) => {
  await login(page, FLYER);
  await page.goto(`${app.url}/berater`);
  const adult = page.getByLabel('Ich bin mindestens 18 Jahre alt.');
  await expect(adult.or(page.getByLabel('Deine Frage'))).toBeVisible();
  if (await adult.isVisible()) await agree(page);
  await page.getByLabel('Deine Frage').fill('Was fliege ich morgen?');
  ai.script([{ ...say({ text: 'Nimm das erste.' }), delayMs: 5000 }]);
  await page.getByRole('button', { name: 'Fragen', exact: true }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await page.context().clearCookies();
  await page.waitForURL((url) => url.pathname === '/');
});

test('a follow-up goes on with the answer, and a second window keeps what was typed', async ({ page, ai, app, login }, { project }) => {
  test.setTimeout(120_000);
  await login(page, TALKER);
  await agree(page);
  await page.getByLabel('Deine Frage').fill('Welche Cruiser passen zusammen?');
  const cards = (count: number) => Array.from({ length: count }, (_, i) => ({ ref: `F${i + 1}`, role: i % 2 ? 'Tank' : 'Schaden', reason: 'Passt zu den anderen.' }));
  ai.script([use(find()), say({ text: long, pro: ['Oft geflogen.'], proposals: cards(3) })]);
  await page.getByRole('button', { name: 'Fragen', exact: true }).click();
  await page.waitForURL(/\/berater\/[0-9a-f-]{36}$/);
  const first = page.url();
  const field = page.getByLabel('Deine Nachfrage');
  const send = page.getByRole('button', { name: 'Nachfragen', exact: true });
  await expect(page.getByText(long)).toBeVisible({ timeout: 20_000 });
  // From the answer to the field, with the keyboard.
  const jump = page.getByRole('link', { name: 'Nachfragen' });
  await jump.focus();
  await page.keyboard.press('Enter');
  await expect(field).toBeInViewport();
  const [answer, asks, sends] = [await page.getByText(long).boundingBox(), await field.boundingBox(), await send.boundingBox()];
  expect(asks!.y).toBeGreaterThan(answer!.y);
  expect(sends!.width).toBeLessThan(180);
  // Beside the cards, and not below them.
  if (project.name === 'desktop') expect(asks!.x + asks!.width).toBeLessThan((await page.locator('.card').first().boundingBox())!.x);
  await expect(page.getByText('Eine KI antwortet, kein Mensch. Sie erfährt auch, mit welchen Implantaten gerechnet wird. Eine Frage kostet höchstens 0,50\u00a0US-Dollar.')).toBeVisible();
  await page.getByText('Was geht an die KI?').click();
  await expect(page.getByText('Lass Namen und Geheimnisse weg.')).toBeVisible();
  await good(page, 'what goes');
  await page.getByText('Was geht an die KI?').click();
  await page.getByRole('button', { name: 'mehr Tank' }).click();
  await expect(field).toHaveValue('Ich möchte mehr Tank.');
  await expect(field).toBeFocused();
  await expect(page.getByText('noch 9 von 10 Fragen')).toBeVisible();
  await good(page, 'follow-up');
  await look(page, 'nachfragen', project.name);

  const other = await page.context().newPage();
  await other.route('https://images.evetech.net/**', (route) => route.fulfill({ contentType: 'image/png', body: PIXEL }));
  await other.goto(first);
  await other.getByLabel('Deine Nachfrage').fill('Aus dem zweiten Fenster');

  ai.script([{ ...say({ text: 'So hält er mehr aus.', proposals: [{ ref: 'F1', role: 'Tank', reason: 'Hält viel aus.' }] }), delayMs: 6000 }]);
  await send.click();
  await page.waitForURL((url) => url.href !== first);
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(field).toBeHidden();
  await other.getByRole('button', { name: 'Nachfragen', exact: true }).click();
  await expect(other.locator('main [role=status]').first()).toContainText('Deine letzte Frage läuft noch.');
  await expect(other.getByLabel('Deine Nachfrage')).toHaveValue('Aus dem zweiten Fenster');
  await other.close();

  await expect(page.getByText('So hält er mehr aus.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('So hält er mehr aus.')).toBeInViewport();
  await expect(field).toHaveValue('');
  const before = page.getByRole('region', { name: 'Davor in diesem Gespräch' });
  await expect(before.getByText(long)).toBeHidden();
  await good(page, 'talk');
  await look(page, 'gespraech', project.name);
  await before.locator('summary').first().focus();
  await page.keyboard.press('Enter');
  await expect(before.getByText(long)).toBeVisible();
  await good(page, 'earlier');
  // A card of the earlier answer.
  await before.getByRole('button', { name: /^In die Fittings/ }).first().click();
  await expect(page.locator('main [role=status]').first()).toHaveText('Der Fit liegt in deinen Fittings.');
  // To its values of now: that answer is in sight, and the keyboard goes on there.
  await before.getByRole('link', { name: 'Mit Werten und Preisen von jetzt' }).click();
  await page.waitForURL((url) => url.href.startsWith(`${first}#`));
  await expect(before.locator('summary').first()).toBeInViewport();
  await page.keyboard.press('Tab');
  expect(await before.locator('details').first().evaluate((details) => details.contains(document.activeElement))).toBe(true);
  await page.goto(first);
  await expect(before.getByText(long)).toBeVisible();
  await expect(before.locator('.card dl')).toHaveCount(3);
  await before.scrollIntoViewIfNeeded();
  await good(page, 'opened');
  await look(page, 'davor', project.name);
  await page.goto(`${app.url}/berater`);
  await expect(page.getByRole('link', { name: /^Welche Cruiser passen zusammen\?.* 2 Fragen, fertig$/ })).toHaveCount(1);
  await look(page, 'liste', project.name);
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('asking and reading work', async ({ page, ai, login }) => {
    await login(page, READER);
    await page.getByRole('navigation').getByRole('link', { name: 'Berater' }).click();
    await page.getByLabel('Ich bin mindestens 18 Jahre alt.').check();
    await page.getByRole('button', { name: 'Zustimmen und Berater einschalten' }).click();
    ai.script([{ ...use(find()), delayMs: 1000 }, say({ text: 'Nimm das erste.', proposals: propose('F1', 'F2') })]);
    await page.getByLabel('Deine Frage').fill('Was fliege ich heute?');
    await page.getByRole('button', { name: 'Fragen', exact: true }).click();
    await page.waitForURL(/\/berater\/[0-9a-f-]{36}$/);
    await expect(async () => {
      await page.getByRole('link', { name: 'Stand neu laden' }).click({ timeout: 1000 }).catch(() => {});
      await expect(page.getByText('Nimm das erste.')).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.locator('main dl')).toHaveCount(2);
    await page.getByRole('button', { name: /^In die Fittings/ }).first().click();
    await expect(page.getByText('Der Fit liegt in deinen Fittings.')).toBeVisible();
    await page.getByRole('button', { name: 'Alle speichern' }).click();
    await expect(page.getByText('mit dem Tag „Berater“')).toBeVisible();
  });
});

test('what is typed before the scripts are there stays', async ({ page, app, login }) => {
  await login(page, READER);
  let load = () => {};
  const held = new Promise<void>((resolve) => { load = resolve; });
  await page.route('**/_app/**/*.js', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`${app.url}/berater`, { waitUntil: 'commit' });
  const adult = page.getByLabel('Ich bin mindestens 18 Jahre alt.');
  await expect(adult.or(page.getByLabel('Deine Frage'))).toBeVisible();
  if (await adult.isVisible()) {
    await adult.check();
    await page.getByRole('button', { name: 'Zustimmen und Berater einschalten' }).click({ noWaitAfter: true });
  }
  await page.getByLabel('Deine Frage').fill('Schon getippt');
  load();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  await expect(page.getByLabel('Deine Frage')).toHaveValue('Schon getippt');
});
