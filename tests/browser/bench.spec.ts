import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { number } from '../../src/lib/bench/format.ts';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { importFit, importKnown, withImplants, withPilot } from '../../src/lib/sim/engine.ts';
import { allSkills, type SkillLevels } from '../../src/lib/sim/skills.ts';
import { computeStats, type FitStats } from '../../src/lib/sim/stats.ts';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import { expect, HANGAR_PILOT, openMenu, test, tool, unfold, withoutDraft } from './server.ts';

const MARA = 90000001;
const FITS = Object.fromEntries(readReferenceFits().map(({ name, text }) => [name, text]));
const HURRICANE = FITS['projectile-long-hurricane']!;
const HAWK = FITS['implants-boosters-hawk']!;

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const calculate = (text: string, skills: SkillLevels = all5, implants?: number[]) => {
  const fit = withPilot(importKnown(text, all5, sde).fit, all5, skills);
  return computeStats(implants ? withImplants(fit, implants, sde) : fit);
};
/** What the bar has to show, from the same functions as `npm run fit`. */
function core({ dps, ehp, repair, capacitor }: FitStats): string[] {
  const active = [repair.shieldBoost, repair.armor, repair.hull].map(({ effective }) => effective);
  const best = Math.max(...active) > 0 ? Math.max(...active) : repair.shieldPassive.effective;
  return [
    `${number(dps.total, 1)} DPS`,
    `${number(ehp)} EHP`,
    `${number(best, 1)} EHP/s`,
    capacitor.stable ? `${number(capacitor.stablePercent!, 1)} %` : `${number(capacitor.lastsSeconds!)} s`,
  ];
}

const bar = (page: Page) => page.getByRole('region', { name: 'Kernwerte' });
const shownCore = async (page: Page) => {
  const values = await bar(page).locator('dd:not(.more)').allInnerTexts();
  return values.map((value) => value.replaceAll(/\s+/g, ' ').trim());
};
const limits = (page: Page) => page.getByText(/ frei von /).allInnerTexts();
const live = (page: Page) => expect(bar(page).getByRole('button', { name: /^DPS/ })).toBeVisible();

async function paste(page: Page, text: string) {
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await live(page);
}
async function save(page: Page, app: { url: string }, text: string): Promise<string> {
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  return page.url();
}
/** The skills of Mara come by themselves. */
async function withSkills(page: Page, app: { url: string }) {
  await page.goto(`${app.url}/crew`);
  await expect(page.getByText(/Implantate\. Stand:/).first()).toBeVisible();
}
async function checkPage(page: Page, name: string) {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
}

let problems: string[];
test.beforeEach(async ({ page }) => {
  await withoutDraft(page);
  problems = [];
  page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
});

test('without a login the workbench shows every reference fit with the values of the command line', async ({ page, app }) => {
  test.setTimeout(120_000);
  await page.goto(`${app.url}/werkbank`);
  for (const [name, text] of Object.entries(FITS)) {
    await paste(page, text);
    expect(await shownCore(page), name).toEqual(core(calculate(text)));
    await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  }
  expect(problems).toEqual([]);
});

test('an empty ship can be chosen, and a text that is no fit is explained', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill('hallo');
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByRole('alert')).toContainText('Dieser Fit lässt sich nicht lesen');
  await page.getByLabel(/^Fit als Text/).fill('{"name":"x","description":"","ship_type_id":999999999,"items":[]}');
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByRole('alert')).toContainText('Unbekanntes Teil: 999999999');
  await page.getByLabel('Name des Schiffs').fill('gibt es nicht');
  await expect(page.getByText('Kein Schiff heißt so.')).toBeVisible();
  await page.getByLabel('Name des Schiffs').fill('rifter');
  await page.getByRole('button', { name: 'Rifter', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rifter');
  await expect(page.getByRole('region', { name: 'High-Slots' }).getByText('leer')).toHaveCount(3);
  await expect(page.getByText('51,3 frei von 51,3')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a pasted fitting from the game names what was not taken over, and the note stays', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  const items = [
    ['Damage Control II', 'LoSlot0', 1],
    ['Damage Control II', 'Invalid', 3],
    ['200mm AutoCannon II', 'HiSlot8', 1],
  ] as const;
  const fitting = { name: 'aus dem Spiel', description: '', ship_type_id: 587, items: items.map(([name, flag, quantity]) => ({ type_id: sde.typeByName(name)!.id, flag, quantity })) };
  await paste(page, JSON.stringify(fitting));
  const note = page.getByText('Nicht übernommen: 3x Damage Control II, 1x 200mm AutoCannon II.', { exact: true });
  await expect(note).toBeInViewport();
  // A screen reader reads it together with the group that gets the focus.
  const view = page.getByRole('group', { name: 'Dein Fit', exact: true });
  await expect(view).toBeFocused();
  await expect(view).toHaveAccessibleDescription(/^Nicht übernommen: 3x Damage Control II, 1x 200mm AutoCannon II\.$/);
  await checkPage(page, 'with the note');
  await openMenu(page.getByRole('region', { name: 'Low-Slots', exact: true }).getByRole('button', { name: /^Platz 1 / }));
  await page.getByRole('dialog').getByRole('button', { name: 'Entfernen' }).click();
  await expect(note).toBeVisible();
  // It can be closed, and the focus is not lost with it.
  // By key: a click of Playwright scrolls and presses within one picture, and hits the overlay of the slot where it was before the scrolling.
  await page.getByRole('button', { name: 'Schließen', exact: true }).press('Enter');
  await expect(note).toHaveCount(0);
  await expect(view).toBeFocused();
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await paste(page, '[Rifter, x] \nDamage Control II /OFFLINE\nGibt Es Nicht II\n \n\n200mm AutoCannon II, Fehlt S');
  await expect(page.getByText('Nicht übernommen: 1x Gibt Es Nicht II, 1x Fehlt S.', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Low-Slots', exact: true }).getByRole('button', { name: /^Platz 1 / })).toContainText('Damage Control II offline');
  // It is about that text and no other.
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await paste(page, '[Rifter, x]');
  await expect(page.getByText('Nicht übernommen')).toHaveCount(0);
  await expect(view).toHaveAccessibleDescription('');
  expect(problems).toEqual([]);
});

test('an outdated fit is refused on pasting with the words of the fittings', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  const fitting = (ship: string, name: string, flag: string) =>
    JSON.stringify({ name: 'x', description: '', ship_type_id: sde.typeByName(ship)!.id, items: [{ type_id: sde.typeByName(name)!.id, flag, quantity: 1 }] });
  const OLD = sde.type(30050)!.name;
  for (const [name, text] of [
    [OLD, fitting('Tengu', OLD, 'SubSystemSlot1')],
    ['Firbolg II', fitting('Thanatos', 'Firbolg II', 'DroneBay')],
  ] as const) {
    await page.getByLabel(/^Fit als Text/).fill(text);
    await page.getByRole('button', { name: 'Fit zeigen' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      `Dieser Fit ist veraltet: „${name}“ passt seit einer Änderung an EVE nicht mehr auf dieses Schiff. Baue ihn im Spiel neu und speichere ihn dort.`,
    );
    await expect(page.getByLabel(/^Fit als Text/)).toHaveValue(text);
  }
  expect(problems).toEqual([]);
});

test('a tactical destroyer from the list has the same values as a pasted one', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel('Name des Schiffs').fill('svipul');
  await page.getByRole('button', { name: 'Svipul', exact: true }).click();
  await live(page);
  await expect(page.getByRole('combobox', { name: 'Modus' }).locator('option:checked')).toHaveText('Svipul Defense Mode');
  expect(await shownCore(page)).toEqual(core(calculate('[Svipul, x]')));
  expect(problems).toEqual([]);
});

test('a fit the workbench cannot start with is explained', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Test]\n1MN Afterburner II');
  await page.evaluate(() => {
    const { every } = Array.prototype;
    // Only the workbench asks this of the items of a fit.
    Array.prototype.every = function (this: unknown[], ...args: Parameters<typeof every>) {
      if ((this[0] as { slot?: unknown } | undefined)?.slot) throw new Error('broken on purpose');
      return every.apply(this, args);
    } as typeof every;
  });
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByRole('alert')).toHaveText('Dein Browser kann diesen Fit nicht berechnen.');
  expect(problems.splice(0)).toEqual([expect.stringContaining('broken on purpose')]);
});

test('the browser takes over the values of the server without a jump', async ({ page, app, login }) => {
  await login(page, MARA);
  const url = await save(page, app, HURRICANE);
  const release = Promise.withResolvers<void>();
  await page.route('**/daten/**', async (route) => {
    await release.promise;
    await route.continue();
  });
  await page.goto(url);
  const boxes = () =>
    page.locator('main').evaluate((main) =>
      // The part about targets and the one for copying need the engine. They come last in their columns, so only the forms below move down.
      [...main.querySelectorAll('.core dd, .board li, .bench :is(dl, select, details)')].filter((element) => !element.closest('.late, .export')).map((element) => {
        const { x, y, height } = element.getBoundingClientRect();
        return [x, y, height].map(Math.round).join();
      }),
    );
  // The switch for the hints has come with the script, the engine has not.
  await expect(page.getByRole('button', { name: 'Hinweise ausschalten' })).toBeVisible();
  const [before, places] = [await shownCore(page), await boxes()];
  expect(before).toEqual(core(calculate(HURRICANE)));
  await expect(bar(page).getByRole('button')).toHaveCount(0);
  release.resolve();
  await live(page);
  expect(await shownCore(page)).toEqual(before);
  expect(await boxes()).toEqual(places);
  expect(problems).toEqual([]);
});

test('a note that is being written while the engine loads keeps its text, the focus and its place', async ({ page, app, login }) => {
  await login(page, HANGAR_PILOT);
  const url = await save(page, app, HURRICANE);
  const release = Promise.withResolvers<void>();
  await page.route('**/daten/**', async (route) => {
    await release.promise;
    await route.continue();
  });
  await page.goto(url);
  await expect(page.getByRole('button', { name: 'Hinweise ausschalten' })).toBeVisible();
  await tool(page, 'Name, Notiz und Tags');
  const note = page.getByRole('textbox', { name: 'Notiz' });
  await note.click();
  await page.keyboard.type('Erst die ');
  const before = (await note.boundingBox())!.y;
  release.resolve();
  await live(page);
  await expect(page.getByRole('region', { name: /^Munition/ })).toHaveAttribute('aria-busy', 'false');
  await expect(note).toBeFocused();
  await page.keyboard.type('Schilde.');
  await expect(note).toHaveValue('Erst die Schilde.');
  expect(Math.abs((await note.boundingBox())!.y - before)).toBeLessThanOrEqual(2);
  expect(problems).toEqual([]);
});

test('another pilot changes the values without another page, like on the server', async ({ page, app, eve, login }) => {
  // Implants that count, but not all of those in the fit. A pilot of its own, because fetched ones stay for an hour.
  const [first] = importFit(HAWK, all5).fit.items.filter(({ slot }) => slot.type === 'implant');
  const pilot = 90000041;
  eve.characters.push({ ...eve.characters[0]!, id: pilot, name: 'Isa Testpilot', owner: 'owner-isa', implants: [first!.type_id] });
  await login(page, pilot);
  await withSkills(page, app);
  const url = await save(page, app, HAWK);
  await live(page);
  const loads: string[] = [];
  page.on('request', (r) => r.isNavigationRequest() && loads.push(r.url()));
  const all = await shownCore(page);
  await page.getByRole('combobox', { name: 'Skills' }).selectOption('Isa Testpilot');
  await expect(page.getByText(/^Skills: Isa Testpilot, Stand .* Implantate: vom Piloten\.$/)).toBeVisible();
  const shown = async () => [...(await shownCore(page)), ...(await limits(page))];
  const seen = new Map([['', await shown()]]);
  expect(seen.get('')!.slice(0, 4)).not.toEqual(all);
  // The four of the bar, CPU and powergrid at least.
  expect(seen.get('')!.length).toBeGreaterThanOrEqual(6);
  for (const [value, text] of [['fit', 'aus dem Fit'], ['none', 'keine']] as const) {
    await page.getByRole('combobox', { name: 'Implantate' }).selectOption(value);
    await expect(page.getByText(new RegExp(`^Skills: Isa.*Implantate: ${text}\\.$`))).toBeVisible();
    seen.set(value, await shown());
  }
  expect(new Set([...seen.values()].map(String)).size).toBe(3);
  expect(loads).toEqual([]);
  expect(page.url()).toBe(url);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).not.toMatch(/Isa|3300|skills/i);

  // The server gives the same for the same choice, before the engine has a say.
  await page.route('**/daten/**', (route) => route.abort());
  for (const [implants, values] of seen) {
    await page.goto(`${url}?pilot=${pilot}&implants=${implants}`);
    expect(await shown(), implants).toEqual(values);
  }
});

test('skills that do not load leave the choice as it was, and missing ones are named', async ({ page, app, login }) => {
  await login(page, MARA);
  await save(page, app, HURRICANE);
  await live(page);
  const before = await shownCore(page);
  const skills = page.getByRole('combobox', { name: 'Skills' });
  await page.route('**/pilot/*', (route) => route.abort());
  await skills.selectOption('Mara Testpilot');
  await expect(page.getByRole('alert')).toContainText('Der Skillstand ließ sich nicht laden.');
  await expect(skills).toHaveValue('all5');
  await page.unroute('**/pilot/*');
  await page.route('**/pilot/*', (route) => route.fulfill({ status: 404, json: { message: 'x' } }));
  await skills.selectOption('Mara Testpilot');
  await expect(page.getByText('Für Mara Testpilot ist kein Skillstand da.')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await shownCore(page)).toEqual(before);
  await skills.selectOption('none');
  const missing = page.getByRole('region', { name: 'Fehlende Skills' });
  // Folded at first: a list of many skills would push the values away.
  await expect(missing.getByRole('listitem').first()).toBeHidden();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/skills-folded-${test.info().project.name}.png` });
  await missing.getByText(/^Fehlende Skills: \d+$/).click();
  await expect(missing.getByText(/Medium Artillery Specialization/)).toBeVisible();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.url });
  await missing.getByRole('button', { name: 'Skillplan kopieren' }).click();
  await expect(missing.getByRole('status')).toHaveText('Kopiert.');
  expect((await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/).slice(0, 2)).toEqual(['Spaceship Command 1', 'Spaceship Command 2']);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/skillplan-${test.info().project.name}.png`, fullPage: true });
  expect(await shownCore(page)).toEqual(core(calculate(HURRICANE, {})));
});

/** Lets requests for skills wait until the function it gives is called, and then they fail. */
async function heldPilot(page: Page) {
  const { promise, resolve: release } = Promise.withResolvers<void>();
  await page.route('**/pilot/*', async (route) => {
    await promise;
    await route.abort();
  });
  return async () => {
    const failed = page.waitForEvent('requestfailed', (r) => r.url().includes('/pilot/'));
    release();
    await failed;
    await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
  };
}

test('when the skills do not load at first, the values of the server stay, and it can be tried again', async ({ page, app, login }) => {
  await login(page, MARA);
  await withSkills(page, app);
  const url = await save(page, app, HURRICANE);
  await page.route('**/pilot/*', (route) => route.abort());
  await page.goto(`${url}?pilot=${MARA}`);
  const before = await shownCore(page);
  expect(before).not.toEqual(core(calculate(HURRICANE)));
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Der Skillstand ließ sich nicht laden.');
  expect(await shownCore(page)).toEqual(before);
  await expect(alert).toContainText('Du siehst die Werte vom Server.');
  await expect(page.getByRole('combobox', { name: 'Skills' })).toHaveValue(String(MARA));
  await expect(page.getByText(/^Skills: Mara Testpilot/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Berechnen' })).toBeVisible();
  await page.unroute('**/pilot/*');
  await alert.getByRole('button', { name: 'Noch einmal versuchen' }).click();
  await live(page);
  await expect(alert).toHaveCount(0);
  expect(await shownCore(page)).toEqual(before);
  await expect(page.getByRole('combobox', { name: 'Skills' })).toBeFocused();
});

test('trying again loads the pilot that was asked for, not the one the server shows', async ({ page, app, login }) => {
  await login(page, MARA);
  await withSkills(page, app);
  const url = await save(page, app, HURRICANE);
  const { promise: engine, resolve: release } = Promise.withResolvers<void>();
  await page.route('**/daten/**', async (route) => {
    await engine;
    await route.continue();
  });
  await page.route('**/pilot/*', (route) => route.abort());
  await page.goto(url);
  const skills = page.getByRole('combobox', { name: 'Skills' });
  // The button comes with the script.
  await expect(page.getByRole('button', { name: 'Hinweise ausschalten' })).toBeVisible();
  await skills.selectOption('Mara Testpilot');
  release();
  const retry = page.getByRole('alert').getByRole('button', { name: 'Noch einmal versuchen' });
  await expect(retry).toBeVisible();
  await expect(skills).toHaveValue('all5');
  await page.unroute('**/pilot/*');
  await retry.click();
  await live(page);
  await expect(skills).toHaveValue(String(MARA));
  await expect(page.getByText(/^Skills: Mara Testpilot/)).toBeVisible();
  await expect(skills).toBeFocused();
});

test('the note about skills that did not load goes away with the fit it was about', async ({ page, app, login }) => {
  await login(page, MARA);
  const url = await save(page, app, HURRICANE);
  await tool(page, 'Fit als Text ändern');
  await page.locator('#text').fill('[Rifter, neu]');
  await page.getByRole('button', { name: 'Als neue Version speichern' }).click();
  await expect(page.getByText('Gespeichert als Version 2.')).toBeVisible();
  // The same text again, so that only the address says that it is another version.
  await tool(page, 'Versionen');
  await page.getByRole('button', { name: 'Version 1 wiederherstellen' }).click();
  await page.goto(url);
  await live(page);
  const alert = page.getByRole('alert');
  for (const [version, ship] of [[1, 'Hurricane'], [2, 'Rifter']] as const) {
    await page.route('**/pilot/*', (route) => route.abort());
    await page.getByRole('combobox', { name: 'Skills' }).selectOption('Mara Testpilot');
    await expect(alert).toContainText('Es bleibt bei der Wahl davor.');
    await page.unroute('**/pilot/*');
    if (!(await page.getByRole('link', { name: `Version ${version}`, exact: true }).isVisible())) await tool(page, 'Versionen');
    await page.getByRole('link', { name: `Version ${version}`, exact: true }).click();
    await expect(page.locator('.title p')).toHaveText(ship);
    await expect(page).toHaveURL(new RegExp(`version=${version}$`));
    await expect(alert).toHaveCount(0);
    await live(page);
  }
});

/** The outdated answer has left the form as it is, and the next choice counts from there. */
async function expectUntouched(page: Page, pilot: string, values: string[]) {
  const skills = page.getByRole('combobox', { name: 'Skills' });
  await expect(skills).toHaveValue(pilot);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Implantate' }).selectOption('none');
  await expect(page.getByText(/Implantate: keine\.$/)).toBeVisible();
  await expect(skills).toHaveValue(pilot);
  expect(await shownCore(page)).toEqual(values);
}

for (const [when, query] of [['while the workbench starts', `?pilot=${MARA}`], ['after two choices in a row', '']] as const) {
  test(`skills that fail late change nothing any more, ${when}`, async ({ page, app, login }) => {
    await login(page, MARA);
    const url = await save(page, app, HURRICANE);
    const skills = page.getByRole('combobox', { name: 'Skills' });
    const fail = await heldPilot(page);
    const asked = page.waitForRequest('**/pilot/*');
    await page.goto(url + query);
    if (!query) {
      await live(page);
      await skills.selectOption('Mara Testpilot');
    }
    await asked;
    await skills.selectOption('none');
    await live(page);
    await fail();
    await expectUntouched(page, 'none', core(calculate(HURRICANE, {})));
  });
}

test('skills that fail late change nothing at another fit in the same workbench', async ({ page, app, login }) => {
  await login(page, MARA);
  const url = await save(page, app, HURRICANE);
  await tool(page, 'Fit als Text ändern');
  await page.locator('#text').fill('[Rifter, neu]');
  await page.getByRole('button', { name: 'Als neue Version speichern' }).click();
  await expect(page.getByText('Gespeichert als Version 2.')).toBeVisible();
  await page.goto(url);
  await live(page);
  const fail = await heldPilot(page);
  const asked = page.waitForRequest('**/pilot/*');
  await page.getByRole('combobox', { name: 'Skills' }).selectOption('Mara Testpilot');
  await asked;
  await tool(page, 'Versionen');
  await page.getByRole('link', { name: 'Version 1', exact: true }).click();
  await expect(page.locator('.title p')).toHaveText('Hurricane');
  await live(page);
  await fail();
  await expectUntouched(page, 'all5', core(calculate(HURRICANE)));
});

/** Chooses Mara, whose skills wait until the function it gives is called. */
async function latePilot(page: Page) {
  const { promise, resolve: release } = Promise.withResolvers<void>();
  await page.route('**/pilot/*', async (route) => {
    await promise;
    await route.continue();
  });
  const asked = page.waitForRequest('**/pilot/*');
  await page.getByRole('combobox', { name: 'Skills' }).selectOption('Mara Testpilot');
  await asked;
  return release;
}

test('an open search follows the skills that arrive, and what is chosen in it stays', async ({ page, app, login }) => {
  await login(page, MARA);
  await withSkills(page, app);
  // Mara lacks the skill that makes room for more than 75 of them.
  await save(page, app, '[Thanatos, x]\n\n\n\nFirbolg II x80');
  await live(page);
  const release = await latePilot(page);
  await page.getByRole('button', { name: 'Fighter hinzufügen' }).click();
  await page.keyboard.type('firbolg');
  const chosen = page.getByRole('dialog').getByRole('option', { selected: true });
  await page.keyboard.press('ArrowDown');
  const name = await chosen.innerText();
  expect(name).not.toContain('voll');
  release();
  await expect(chosen).toContainText('Fighter-Hangar voll');
  await expect(chosen).toContainText(name);
});

test('taking the implants of the fit keeps the pilot whose skills are still loading', async ({ page, app, login }) => {
  await login(page, MARA);
  await withSkills(page, app);
  await save(page, app, HAWK);
  await live(page);
  await page.getByRole('combobox', { name: 'Implantate' }).selectOption('none');
  const release = await latePilot(page);
  await page.getByRole('button', { name: 'Implantate aus dem Fit nehmen' }).click();
  release();
  await expect(page.getByText(/^Skills: Mara Testpilot, Stand .* Implantate: aus dem Fit\.$/)).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Skills' })).toHaveValue(String(MARA));
});

test('what the numbers in the bar mean is on the page at every width', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  const phone = page.viewportSize()!.width < 760;
  for (const [text, repair, capacitor, stability, volley] of [
    [HURRICANE, 'Schild lädt', 'Cap stabil', 'stabil bei 76,2 %', '1.257'],
    [FITS['t3-destroyer-svipul']!, 'Rep Panzer', 'Cap leer in', 'leer nach 995 s', '1.129'],
  ] as const) {
    await paste(page, text);
    await unfold(page);
    await expect.soft(page.locator('.values dl').getByText(stability)).toBeVisible();
    const total = page.locator('.values dl > div').filter({ has: page.getByText('Alpha', { exact: true }) });
    await expect.soft(total).toContainText(volley);
    if (phone) for (const word of [repair, capacitor]) await expect.soft(bar(page).locator('dt').filter({ hasText: word })).toBeVisible();
    await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  }
});

test('the focus on an overloaded value is easy to see', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await paste(page, '[Rifter, zu viel]\n\n50MN Microwarpdrive I');
  const value = page.locator('.limits').getByRole('button', { name: /^Powergrid/ });
  await page.getByRole('button', { name: /^CPU/ }).focus();
  await page.keyboard.press('Tab');
  await expect(value).toBeFocused();
  // Dark on the coral, and inside of it.
  await expect(value).toHaveCSS('outline-color', 'rgb(35, 21, 25)');
  await expect(value).toHaveCSS('outline-offset', '-3px');
});

test('the room for the bar ends with the workbench', async ({ page, app }) => {
  const padding = () => page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingTop);
  await page.goto(`${app.url}/werkbank`);
  await paste(page, HURRICANE);
  expect(await padding()).toMatch(/px$/);
  await page.getByRole('link', { name: 'Fitsune', exact: true }).click();
  await expect(page).toHaveURL(`${app.url}/`);
  expect(await padding()).toBe('auto');
});

test('a value says where it comes from, by keyboard too', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await paste(page, HURRICANE);
  const dps = bar(page).getByRole('button', { name: /^DPS/ });
  await dps.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: /^DPS: 249,4\sDPS$/ });
  await expect(dialog).toContainText('6× 650mm Artillery Cannon II');
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Surgical Strike 5 (Skill)' })).toContainText('+15 %');
  await checkPage(page, 'dialog');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(dps).toBeFocused();
  await unfold(page);
  await page.getByRole('button', { name: /^Tempo/ }).click();
  await expect(page.getByRole('dialog')).toContainText('10MN Afterburner II');
  await page.getByRole('dialog').getByRole('button', { name: 'Schließen' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the groups of values fold to the most important ones, each with its unit, and it is remembered', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await paste(page, `${HURRICANE}\n\n\nHobgoblin II x5`);
  if (await page.getByRole('tab').count()) await page.getByRole('tab', { name: 'Werte' }).click();
  const group = (name: string) => page.locator('.values h3').getByRole('button', { name: new RegExp(`^${name}`) });
  for (const [name, brief] of [
    ['Capacitor', /Stabilität: stabil bei [\d,]+\s%/],
    ['Schaden', /DPS: [\d.,]+\sDPS.*Alpha: [\d.]+\sHP/],
    ['Resistenz', /Schild, Resistenz gegen gemischten Schaden: \d+\s%.*Panzer, .*: \d+\s%.*Hülle, .*: \d+\s%/],
    ['Reparatur', /Schild, passiv: [\d,]+\sEHP\/s/],
    ['Zielerfassung', /Reichweite: [\d,]+\skm.*Scan-Auflösung: \d+\smm/],
    ['Navigation', /Tempo: [\d.]+\sm\/s.*Align-Zeit: [\d,]+\ss/],
    ['Drohnen', /Drohnen im All: 5 von 5.*Drohnenreichweite: [\d,]+\skm/],
  ] as const) {
    await expect(group(name)).toHaveAttribute('aria-expanded', 'false');
    expect.soft((await group(name).textContent())!.replaceAll(/\s+/g, ' '), name).toMatch(brief);
  }
  await checkPage(page, 'folded');
  // The head of the group stays where it is.
  await group('Schaden').scrollIntoViewIfNeeded();
  const top = async () => (await group('Schaden').boundingBox())!.y;
  const before = await top();
  await group('Schaden').press('Enter');
  await expect(group('Schaden')).toHaveAttribute('aria-expanded', 'true');
  await expect(group('Schaden')).toBeFocused();
  expect(await top()).toBeCloseTo(before, 0);
  await expect(page.locator('.values dl > div').filter({ hasText: 'DPS nach Art' })).toContainText(/Exp\s[\d,]+.*DPS$/);
  await expect(page.locator('.values').getByText('Alpha:', { exact: false }).filter({ visible: true })).toHaveCount(0);
  await unfold(page, /^Resistenz/);
  await expect(page.getByRole('button', { name: /^Panzer, EHP: [\d.]+ EHP/ })).toBeVisible();
  // Every number that is no count says its unit.
  const units = /\s(DPS|HP|EHP|EHP\/s|HP\/s|GJ|GJ\/s|m|m\/s|km|mm|s|t|AU\/s|%|Punkte|m³\/s)\b|\s%|von/;
  await unfold(page);
  for (const row of await page.locator('.values dl > div').all()) {
    const text = (await row.innerText()).replaceAll(/\s+/g, ' ');
    if (!/^(Ziele zugleich|Trägheit)|–$/.test(text)) expect.soft(text).toMatch(units);
  }
  await checkPage(page, 'unfolded');
  await group('Capacitor').click();
  await page.reload();
  await paste(page, HURRICANE);
  await expect(group('Capacitor')).toHaveAttribute('aria-expanded', 'false');
  await expect(group('Schaden')).toHaveAttribute('aria-expanded', 'true');
});

test('what is given to others and what is mined are values too', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  for (const [text, group, rows] of [
    ['[Osprey, Hilfe]\n\n\nMedium Remote Shield Booster II', 'Reparatur', [/Schild.*[1-9][\d,]* HP\/s/]],
    ['[Venture, Erz]\n\n\nMiner I', 'Bergbau', [/[\d,]+ m³\/s/, /[\d.]+ m³\/h/]],
    ['[Rifter, leer]', 'Navigation', [/Warp.*[\d,]+ AU\/s/, /Masse.*[\d.]+ t/, /Trägheit.*[\d,]+/]],
    ['[Rifter, leer]', 'Zielerfassung', [/Sensorstärke.*[\d,]+ Punkte/]],
  ] as const) {
    await paste(page, text);
    await unfold(page, new RegExp(`^${group}`));
    const shown = (await page.locator('.values section').filter({ has: page.getByRole('button', { name: new RegExp(`^${group}`) }) }).locator('.body').innerText()).replaceAll(/\s+/g, ' ');
    for (const row of rows) expect.soft(shown, text).toMatch(row);
    await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  }
});

test('name and core values stay in sight', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await paste(page, HURRICANE);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport({ ratio: 1 });
  for (const value of await bar(page).locator('dd:not(.more)').all()) await expect(value).toBeInViewport({ ratio: 1 });
});

test('special fits are complete, accessible and fit the screen', async ({ page, app }) => {
  // Seven ships and eight times axe: 12 seconds here, and a runner of GitHub is several times slower.
  test.setTimeout(90_000);
  await page.goto(`${app.url}/werkbank`);
  await checkPage(page, 'start');
  const cases: [string, [string, ...(string | RegExp)[]]][] = [
    [FITS['t3-destroyer-svipul']!, ['Modus']],
    [FITS['t3-cruiser-loki']!, ['Subsysteme', 'Loki Core - Augmented Nuclear Reactor']],
    [FITS['mutated-abaddon']!, ['mutiert']],
    [FITS['light-drones-tristan']!, ['Drohnen', 'gestartet', /^\d+ × \w/]],
    ['[Thanatos, Träger]\n\n\n\nFirbolg II x27', ['Alpha und Schadensart nicht berechnet: Firbolg II.', 'Fighter-Startrohre']],
    ['[Rifter, zu viel]\n\n50MN Microwarpdrive I', ['Das passt noch nicht', 'Powergrid reicht nicht']],
    ['{"name":"x","description":"","ship_type_id":587,"items":[{"type_id":47793,"flag":"MedSlot0","quantity":1}]}', ['Mit angenommenen Werten gerechnet: X-Large Abyssal Shield Booster (wie X-Large C5-L Compact Shield Booster).', 'Abyss-Modul, gerechnet wie X-Large C5-L Compact Shield Booster']],
  ];
  for (const [text, words] of cases) {
    await paste(page, text);
    await unfold(page);
    for (const word of words) await expect(page.getByText(word).first(), String(word)).toBeVisible();
    await checkPage(page, words[0]);
    // One call for all of them: they are dozens for each ship.
    const small = await page.locator('main :is(button, select, summary):visible').evaluateAll((all) =>
      all.filter((one) => Math.min(one.getBoundingClientRect().width, one.getBoundingClientRect().height) < 44).map((one) => (one as HTMLElement).innerText));
    expect.soft(small, words[0]).toEqual([]);
    await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  }
  expect(problems).toEqual([]);
});

test('when the engine does not load, the values of the server stay with a note', async ({ page, app, login }) => {
  await login(page, MARA);
  const url = await save(page, app, HURRICANE);
  await page.route('**/daten/**', (route) => route.abort());
  await page.goto(url);
  await expect(page.getByText('Der Rechenkern ließ sich nicht laden. Die Werte hier hat der Server berechnet.')).toBeVisible();
  expect(await shownCore(page)).toEqual(core(calculate(HURRICANE)));
  // The form asks the server then.
  await page.getByRole('combobox', { name: 'Skills' }).selectOption('none');
  await page.getByRole('button', { name: 'Berechnen' }).click();
  await expect(page).toHaveURL(/pilot=none/);
  await expect(page.getByText('Skills: keine.')).toBeVisible();
  expect(await shownCore(page)).toEqual(core(calculate(HURRICANE, {})));
  await page.unroute('**/daten/**');
  await page.getByRole('button', { name: 'Noch einmal versuchen' }).click();
  await live(page);
  expect(await shownCore(page)).toEqual(core(calculate(HURRICANE, {})));
});

test('the forms below the workbench work, and their answers are in sight', async ({ page, app, login }) => {
  await login(page, MARA);
  await save(page, app, HURRICANE);
  await live(page);
  await checkPage(page, 'fit');
  await tool(page, 'Name, Notiz und Tags');
  await page.getByLabel('Name', { exact: true }).fill('Umbenannt');
  await page.getByRole('button', { name: 'Angaben speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toBeInViewport();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Umbenannt');
  await tool(page, 'Fit als Text ändern');
  await page.locator('#text').fill('kein Fit');
  await page.getByRole('button', { name: 'Als neue Version speichern' }).click();
  // The window is open again, with what was typed and why it is refused.
  await expect(page.getByRole('dialog', { name: 'Fit als Text ändern' }).getByRole('alert')).toContainText('lässt sich nicht lesen');
  await expect(page.locator('#text')).toHaveValue('kein Fit');
  await expect(page.locator('#text')).toBeVisible();
  await page.keyboard.press('Escape');
  for (const name of ['Fit als Text ändern', 'Gespeicherte Version als EFT', 'Name, Notiz und Tags', 'Versionen', 'Ins Spiel schreiben', 'Fit löschen']) {
    await tool(page, name);
    await expect(page.getByRole('dialog', { name })).toBeVisible();
    await checkPage(page, name);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Werkzeuge', exact: true })).toBeFocused();
  }
  await tool(page, 'Fit löschen');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Fit löschen' })).toHaveClass(/danger/);
});

test('a link to the current address loads the fit once', async ({ page, app, login }) => {
  await login(page, MARA);
  await save(page, app, HURRICANE);
  await live(page);
  await page.goto(`${page.url()}?version=1`);
  await live(page);
  await tool(page, 'Versionen');
  const loads: string[] = [];
  page.on('request', (r) => r.url().includes('__data.json') && loads.push(r.url()));
  await page.getByRole('link', { name: 'Version 1', exact: true }).click();
  await expect.poll(() => loads.length).toBe(1);
  await page.waitForLoadState('networkidle');
  expect(loads).toHaveLength(1);
  await live(page);
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('a fit has its values, its modules and the form for its text', async ({ page, app, login }) => {
    await login(page, MARA);
    const url = await save(page, app, HURRICANE);
    expect(await shownCore(page)).toEqual(core(calculate(HURRICANE)));
    await expect(page.getByRole('region', { name: 'High-Slots' }).getByText('650mm Artillery Cannon II')).toHaveCount(6);
    await expect(page.getByText('lädt …')).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Skills' }).selectOption('none');
    await page.getByRole('button', { name: 'Berechnen' }).click();
    expect(await shownCore(page)).toEqual(core(calculate(HURRICANE, {})));
    await page.goto(url);
    await page.locator('summary', { hasText: 'Fit als Text ändern' }).click();
    await page.locator('#text').fill('[Rifter, neu]');
    await page.getByRole('button', { name: 'Als neue Version speichern' }).click();
    await expect(page.getByText('Gespeichert als Version 2.')).toBeVisible();
    expect(await shownCore(page)).toEqual(core(calculate('[Rifter, neu]')));
    expect(await page.content()).not.toContain(' style=');
  });

  test('the workbench says that building needs scripts', async ({ page, app }) => {
    await page.goto(`${app.url}/werkbank`);
    // The browser of the test only stops scripts, and hides what a real one without them shows.
    expect(await (await page.request.get(`${app.url}/werkbank`, { headers: { 'accept-language': 'de' } })).text()).toMatch(/<noscript>.*<p>Zum Bauen braucht die Werkbank JavaScript\./s);
    await expect(page.getByText('lädt …')).toHaveCount(0);
    await expect(page.locator('main :is(button, textarea)')).toHaveCount(0);
  });
});
