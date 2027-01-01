import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { catalogOf } from '../../src/lib/bench/catalog.ts';
import { number, tidy } from '../../src/lib/bench/format.ts';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { calculateFit, importFit } from '../../src/lib/sim/engine.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { statsFrom } from '../../src/lib/sim/stats.ts';
import { angularSpeed, dpsAgainst, targetFromFit, TARGETS } from '../../src/lib/sim/target.ts';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import { compareCharges } from '../compare-charges.ts';
import { expect, HANGAR_PILOT, openMenu, test, tool, withoutDraft } from './server.ts';
import { within } from '../limit.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const FITS = Object.fromEntries(readReferenceFits().map(({ name, text }) => [name, text]));
const HURRICANE = FITS['projectile-long-hurricane']!;
const GUN = '650mm Artillery Cannon II';
const read = (text: string) => importFit(text, all5).fit;
const id = (name: string) => sde.typeByName(name)!.id;

const ammo = (page: Page) => page.getByRole('region', { name: /^Munition/ });
const damage = (page: Page) => page.getByRole('region', { name: 'Schaden gegen ein Ziel' });
const sorts = (page: Page) => ammo(page).getByRole('listitem').getByRole('button');
const sort = (page: Page, name: string) => sorts(page).filter({ hasText: new RegExp(`^\\s*${name}\\s`) });
const arrives = (page: Page) => damage(page).locator('.arrives dd').first();
const message = (page: Page) => page.locator('.tools [aria-live=polite] > p').first();
const place = (page: Page, rack: string, at: number) =>
  page.getByRole('region', { name: rack, exact: true }).getByRole('button', { name: new RegExp(`^Platz ${at} `) });
const km = (page: Page) => damage(page).getByRole('textbox', { name: 'Abstand in km' });
const target = (page: Page) => damage(page).getByRole('combobox', { name: 'Ziel', exact: true });

async function open(page: Page, app: { url: string }, text: string) {
  await page.goto(`${app.url}/werkbank`);
  await show(page, text);
}
async function show(page: Page, text: string) {
  await page.getByLabel('Fit als Text (EFT').fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(ammo(page)).toHaveAttribute('aria-busy', 'false');
}
async function setKm(page: Page, value: string) {
  await km(page).fill(value);
  await km(page).press('Enter');
}
/** Names and numbers of the list, as the functions of the comparison give them. */
function expected(text: string, module: string, distance: number, from = TARGETS.cruiser) {
  const fit = read(text);
  const group = fit.items.flatMap(({ type_id }, i) => (type_id === id(module) ? [i] : []));
  return compareCharges(fit, group, catalogOf(sde).chargesFor(id(module)), from, distance).map(
    ({ typeId, dps }) => `${sde.type(typeId)!.name}: ${number(dps, 1)} DPS`,
  );
}
const listed = (page: Page) =>
  sorts(page).evaluateAll((all) =>
    all.map((button) => `${button.querySelector('.name')!.firstChild!.textContent!.trim()}: ${button.querySelector('b')!.textContent}`),
  );

let problems: string[];
test.beforeEach(async ({ page }) => {
  await withoutDraft(page);
  problems = [];
  page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

test('all sorts are compared at the distance, and a click loads one into all guns', async ({ page, app }) => {
  await open(page, app, HURRICANE);
  await expect(page.getByRole('heading', { name: `Munition für 6 × ${GUN}` })).toBeVisible();
  await setKm(page, '40');
  const all = expected(HURRICANE, GUN, 40_000);
  // The eight best, and always the loaded one.
  await expect(sorts(page)).toHaveCount(9);
  expect(await listed(page)).toEqual(all.filter((sort, i) => i < 8 || sort.startsWith('Tremor M')));
  await expect(sort(page, 'Tremor M')).toHaveAttribute('aria-pressed', 'true');
  await expect(sort(page, 'Tremor M')).toContainText('geladen');
  await expect(arrives(page)).toHaveText('253,1 DPS');

  await ammo(page).getByRole('button', { name: `Alle ${all.length} Sorten zeigen` }).click();
  expect((await listed(page)).toSorted()).toEqual(all.toSorted());
  const best = ammo(page).getByRole('button', { name: 'Nur die besten zeigen' });
  await expect(best).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(sorts(page)).toHaveCount(9);
  await expect(ammo(page).getByRole('button', { name: `Alle ${all.length} Sorten zeigen` })).toBeFocused();
  await page.keyboard.press('Enter');
  const curve = damage(page).locator('path.line');
  const before = await curve.getAttribute('d');
  const quake = sort(page, 'Quake M');
  await quake.focus();
  await page.keyboard.press('Enter');
  await expect(quake).toHaveAttribute('aria-pressed', 'true');
  await expect(quake).toBeFocused();
  await expect(sort(page, 'Tremor M')).toHaveAttribute('aria-pressed', 'false');
  await expect(message(page)).toHaveText(`Quake M in 6 × ${GUN} geladen.`);
  for (let i = 1; i <= 6; i++) await expect(place(page, 'High-Slots', i)).toContainText('Quake M');
  await expect(curve).not.toHaveAttribute('d', before!);
  await expect(arrives(page)).toHaveText('182,8 DPS');
  // One step for all guns. The focus is not taken away from the list.
  await page.keyboard.press('Control+z');
  await expect(sort(page, 'Tremor M')).toHaveAttribute('aria-pressed', 'true');
  await expect(place(page, 'High-Slots', 6)).toContainText('Tremor M');
  await expect(quake).toBeFocused();
  await expect(page.getByRole('button', { name: 'Rückgängig' })).toHaveAttribute('aria-disabled', 'true');
});

test('of two groups only the chosen one is loaded, and its menu leads there', async ({ page, app }) => {
  await open(page, app, '[Hurricane, Two]\n\n\n650mm Artillery Cannon II, EMP M\n650mm Artillery Cannon II, EMP M\n425mm AutoCannon II, EMP M');
  const groups = ammo(page).getByRole('combobox', { name: 'Welche Module?' });
  await expect(groups.getByRole('option')).toHaveText([`2 × ${GUN} (EMP M)`, 'High-Slot 3: 425mm AutoCannon II (EMP M)']);
  await openMenu(place(page, 'High-Slots', 3));
  await page.getByRole('dialog').getByRole('button', { name: 'Munition wählen' }).click();
  const heading = page.getByRole('heading', { name: 'Munition für High-Slot 3: 425mm AutoCannon II' });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(ammo(page)).toHaveAttribute('aria-busy', 'false');
  await ammo(page).getByRole('button', { name: /^Alle \d+ Sorten zeigen$/ }).click();
  await sort(page, 'Hail M').click();
  await expect(place(page, 'High-Slots', 3)).toContainText('Hail M');
  await expect(place(page, 'High-Slots', 1)).toContainText('EMP M');
  await expect(message(page)).toHaveText('Hail M in High-Slot 3: 425mm AutoCannon II geladen.');
  const unload = ammo(page).getByRole('button', { name: 'Munition entladen' });
  await unload.click();
  await expect(message(page)).toHaveText('Hail M aus High-Slot 3: 425mm AutoCannon II entladen.');
  await expect(place(page, 'High-Slots', 3)).toContainText('keine Munition geladen');
  await expect(unload).toBeFocused();
  await expect(unload).toHaveAttribute('aria-disabled', 'true');
  await expect(heading).toBeVisible();
});

test('the chosen guns stay together, even when others have the same charge', async ({ page, app }) => {
  await open(page, app, `[Hurricane, Test]\n\n\n${GUN}, EMP M\n${GUN}, EMP M\n${GUN}, Quake M`);
  const groups = ammo(page).getByRole('combobox', { name: 'Welche Module?' });
  const heading = (which: string) => page.getByRole('heading', { name: `Munition für ${which} ${GUN}` });
  const loaded = async (...names: string[]) => {
    for (const [i, name] of names.entries()) await expect(place(page, 'High-Slots', i + 1)).toContainText(name);
  };
  await groups.selectOption({ label: `High-Slot 3: ${GUN} (Quake M)` });
  await ammo(page).getByRole('button', { name: /^Alle \d+/ }).click();
  await sort(page, 'EMP M').click();
  await loaded('EMP M', 'EMP M', 'EMP M');
  await expect(heading('High-Slot 3:')).toBeVisible();
  await expect(groups.getByRole('option')).toHaveText([`2 × ${GUN} (EMP M)`, `High-Slot 3: ${GUN} (EMP M)`]);
  await sort(page, 'Tremor M').click();
  await loaded('EMP M', 'EMP M', 'Tremor M');
  for (const charge of ['EMP M', 'Quake M']) {
    await page.keyboard.press('Control+z');
    await loaded('EMP M', 'EMP M', charge);
    await expect(heading('High-Slot 3:')).toBeVisible();
    await expect(sort(page, charge)).toHaveAttribute('aria-pressed', 'true');
  }

  // The others are chosen, and one of them goes.
  await groups.selectOption({ label: `2 × ${GUN} (EMP M)` });
  await openMenu(place(page, 'High-Slots', 1));
  await page.getByRole('dialog').getByRole('button', { name: 'Entfernen' }).click();
  await expect(heading('High-Slot 2:')).toBeVisible();
  await expect(groups.locator('option:checked')).toHaveText(`High-Slot 2: ${GUN} (EMP M)`);
  await sort(page, 'Tremor M').click();
  await loaded('leer', 'Tremor M', 'Quake M');
  // The menu of a module takes all that are the same now.
  await sort(page, 'Quake M').click();
  await expect(heading('High-Slot 2:')).toBeVisible();
  await openMenu(place(page, 'High-Slots', 3));
  await page.getByRole('dialog').getByRole('button', { name: 'Munition wählen' }).click();
  await expect(heading('2 ×')).toBeVisible();
});

test('after one of the chosen guns is replaced, the others stay chosen', async ({ page, app }) => {
  await open(page, app, `[Hurricane, Test]\n\n\n${GUN}, EMP M\n${GUN}, EMP M\n425mm AutoCannon II, EMP M`);
  const groups = ammo(page).getByRole('combobox', { name: 'Welche Module?' });
  await groups.selectOption({ label: `2 × ${GUN} (EMP M)` });
  const replace = async (slot: number) => {
    await openMenu(place(page, 'High-Slots', slot));
    await page.getByRole('dialog').getByRole('button', { name: 'Ersetzen' }).click();
    await page.keyboard.type('425mm autocannon ii');
    await page.keyboard.press('Enter');
  };
  await replace(1);
  await expect(page.getByRole('heading', { name: `Munition für High-Slot 2: ${GUN}` })).toBeVisible();
  await expect(groups.getByRole('option')).toHaveText(['2 × 425mm AutoCannon II (EMP M)', `High-Slot 2: ${GUN} (EMP M)`]);
  // With the last of them gone it is what took its place, with all that are the same.
  await replace(2);
  await expect(page.getByRole('heading', { name: 'Munition für 3 × 425mm AutoCannon II' })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('heading', { name: `Munition für High-Slot 2: ${GUN}` })).toBeVisible();
});

test('three command bursts take three charges, and a single gun one of its own', async ({ page, app }) => {
  const burst = 'Shield Command Burst II';
  const charges = ['Shield Harmonizing Charge', 'Active Shielding Charge', 'Shield Extension Charge'];
  await open(page, app, `[Claymore, x]\n\n\n${burst}\n${burst}\n${burst}\nHeavy Missile Launcher II\nHeavy Missile Launcher II\n\nMedium Command Processor I`);
  const share = ammo(page).getByRole('group', { name: 'Wie viele laden?' });
  const marked = page.locator('.place.marked');
  const from = async (slot: number) => {
    await openMenu(place(page, 'High-Slots', slot));
    await page.getByRole('dialog').getByRole('button', { name: 'Munition wählen' }).click();
  };
  for (const [i, charge] of charges.entries()) {
    await from(i + 1);
    await expect(page.getByRole('heading', { name: `Munition für High-Slot ${i + 1}: ${burst}` })).toBeFocused();
    await expect(share).toHaveCount(0);
    await expect(marked).toHaveCount(1);
    await expect(marked).toHaveAttribute('data-slot', String(i));
    await sort(page, charge).click();
    await expect(message(page)).toHaveText(`${charge} in High-Slot ${i + 1}: ${burst} geladen.`);
  }
  for (const [i, charge] of charges.entries()) await expect(place(page, 'High-Slots', i + 1)).toContainText(charge);

  await from(5);
  await expect(share.getByRole('button', { name: 'alle 2 gleichen' })).toHaveAttribute('aria-pressed', 'true');
  await expect(marked).toHaveCount(2);
  await share.getByRole('button', { name: 'nur High-Slot 5' }).click();
  await expect(marked).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Munition für High-Slot 5: Heavy Missile Launcher II' })).toBeVisible();
  await ammo(page).getByRole('button', { name: /^Alle \d+ Sorten zeigen$/ }).click();
  await sort(page, 'Scourge Heavy Missile').click();
  await expect(place(page, 'High-Slots', 5)).toContainText('Scourge Heavy Missile');
  await expect(place(page, 'High-Slots', 4)).toContainText('keine Munition geladen');
  await page.keyboard.press('Control+z');
  // Alike again, and still the one that was chosen.
  await expect(share.getByRole('button', { name: 'nur High-Slot 5' })).toHaveAttribute('aria-pressed', 'true');
  await share.getByRole('button', { name: 'alle 2 gleichen' }).click();
  await sort(page, 'Scourge Heavy Missile').click();
  for (const slot of [4, 5]) await expect(place(page, 'High-Slots', slot)).toContainText('Scourge Heavy Missile');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('the buttons with undo stay in sight beside the comparison and cover nothing', async ({ page, app }) => {
  await open(page, app, HURRICANE);
  // From 1000 px on they are a part of the head, below that a bar at the lower edge.
  const wide = page.viewportSize()!.width >= 1000;
  const [upper, lower] = wide ? ['.head', 'footer'] : ['.core', '.tools'];
  await sorts(page).nth(3).click();
  await expect(message(page)).toContainText('geladen');
  await expect(page.getByRole('button', { name: 'Rückgängig' })).toBeInViewport({ ratio: 1 });
  const covered = () =>
    page.evaluate(([upper, lower]) => {
      const { bottom, top } = document.activeElement!.getBoundingClientRect();
      return bottom > document.querySelector(lower!)!.getBoundingClientRect().top || top < document.querySelector(upper!)!.getBoundingClientRect().bottom;
    }, [upper, lower]);
  await target(page).focus();
  const last = ammo(page).getByRole('button', { name: 'Munition entladen' });
  for (let i = 0; i < 40 && !(await last.evaluate((button) => button === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
    expect(await covered(), await page.evaluate(() => document.activeElement!.textContent)).toBe(false);
  }
  await expect(last).toBeFocused();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  expect((await ammo(page).boundingBox())!.y + (await ammo(page).boundingBox())!.height).toBeLessThanOrEqual((await page.locator(lower!).boundingBox())!.y);
});

test('a comparison that fails says so and shows no old numbers', async ({ page, app }) => {
  await open(page, app, HURRICANE);
  // Only the comparison calculates in a timer.
  await page.evaluate(() => {
    const [timer, get] = [window.setTimeout, Map.prototype.get];
    window.setTimeout = ((run: () => void, ms?: number) =>
      timer(() => {
        Map.prototype.get = () => {
          Map.prototype.get = get;
          throw new Error('broken on purpose');
        };
        try {
          run();
        } finally {
          Map.prototype.get = get;
        }
      }, ms)) as typeof window.setTimeout;
  });
  await sorts(page).first().click();
  await expect(ammo(page).getByRole('status')).toHaveText('Der Vergleich ließ sich nicht rechnen.');
  // The pressed button is gone.
  await expect(ammo(page).getByRole('heading')).toBeFocused();
  await expect(ammo(page)).toHaveAttribute('aria-busy', 'false');
  await expect(sorts(page)).toHaveCount(0);
  expect(problems.splice(0).join()).toContain('broken on purpose');
});

test('the filter keeps the loaded sort in sight', async ({ page, app }) => {
  await open(page, app, HURRICANE);
  const kind = (name: string) => ammo(page).getByRole('group', { name: 'Welche Sorten?' }).getByRole('button', { name });
  await kind('T2').click();
  await kind('Fraktion').click();
  await expect(kind('T2')).toHaveAttribute('aria-pressed', 'false');
  await expect(sort(page, 'Tremor M')).toContainText('T2, geladen');
  await expect(sort(page, 'Quake M')).toHaveCount(0);
  for (const button of await sorts(page).all()) await expect(button).toContainText(/T1|geladen/);
  await kind('T1').click();
  await expect(sorts(page)).toHaveCount(1);
  await expect(ammo(page)).toContainText('Alle anderen Sorten sind ausgeblendet.');
});

test('nothing offers more sorts when all of them are there', async ({ page, app }) => {
  await open(page, app, `[Hurricane, Test]\n\n\n${GUN}, Quake M`);
  // Too far for the loaded one, so it is the last of the nine that pass.
  await setKm(page, '60');
  for (const name of ['T2', 'Fraktion']) await ammo(page).getByRole('button', { name, exact: true }).click();
  await expect(sorts(page)).toHaveCount(9);
  await expect(sorts(page).last()).toContainText('Quake M');
  await expect(ammo(page).getByRole('button', { name: /^Alle \d+/ })).toHaveCount(0);
});

test('own values change the target, wrong ones change nothing and say why', async ({ page, app }) => {
  await open(page, app, HURRICANE);
  await target(page).selectOption('Eigene Werte');
  const field = (name: string) => damage(page).getByRole('textbox', { name });
  await expect(field('Signatur in m')).toHaveValue('130');
  await setKm(page, '5');
  await sort(page, 'Quake M').click();
  const before = Number.parseFloat((await arrives(page).innerText()).replace(',', '.'));
  await field('EM in %').fill('90');
  await field('EM in %').press('Enter');
  await expect(damage(page).getByRole('status')).toHaveText('Eigene Werte: Signatur 130 m, Tempo 0 m/s, Resistenzen: EM 90 %.');
  const resist = { em: 0.9, thermal: 0, kinetic: 0, explosive: 0 };
  await ammo(page).getByRole('button', { name: /^Alle \d+/ }).click();
  expect((await listed(page)).toSorted()).toEqual(expected(HURRICANE, GUN, 5000, { ...TARGETS.cruiser, resist }).toSorted());
  for (const [name, text, why] of [
    ['Signatur in m', '0', 'Signatur in m: Gib eine Zahl von 1 bis 100.000 ein. Es bleibt beim alten Wert.'],
    ['Tempo in m/s', '', 'Tempo in m/s: Gib eine Zahl von 0 bis 100.000 ein. Es bleibt beim alten Wert.'],
    ['Exp in %', '101', 'Exp in %: Gib eine Zahl von 0 bis 100 ein. Es bleibt beim alten Wert.'],
  ] as const) {
    await field(name).fill(text);
    await field(name).press('Tab');
    await expect(damage(page).getByRole('alert')).toHaveText(why);
    await expect(field(name)).toHaveAttribute('aria-invalid', 'true');
    await expect(damage(page).getByRole('status')).toContainText('Signatur 130 m, Tempo 0 m/s, Resistenzen: EM 90 %.');
    await field(name).fill('50');
    await field(name).press('Tab');
    await expect(damage(page).getByRole('alert')).toHaveCount(0);
    await field(name).fill(name.startsWith('Sig') ? '130' : '0');
    await field(name).press('Tab');
  }
  expect(before).toBeGreaterThan(0);
  await setKm(page, '5000');
  await expect(damage(page).getByRole('alert')).toContainText('Gib eine Zahl von 0 bis ');
  await expect(damage(page).getByRole('slider', { name: 'Abstand' })).toHaveAttribute('aria-valuetext', '5 km');
});

test('target and distance stay when the fit changes, and the slider works with the keyboard', async ({ page, app }) => {
  await open(page, app, HURRICANE);
  await target(page).selectOption('Schlachtschiff, steht');
  await setKm(page, '40');
  const slider = damage(page).getByRole('slider', { name: 'Abstand' });
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '41 km');
  await expect(km(page)).toHaveValue('41');
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await show(page, FITS['rockets-kestrel']!);
  await expect(target(page).locator('option:checked')).toHaveText('Schlachtschiff, steht');
  await expect(damage(page)).toContainText('Du hast 41 km gewählt. So weit reicht dieser Fit nicht');
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await show(page, HURRICANE);
  await expect(km(page)).toHaveValue('41');
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('Schlacht');
});

test('after a change to a slower target the transversal is still in its diagram', async ({ page, app }) => {
  await open(page, app, HURRICANE);
  await target(page).selectOption('Eigene Werte');
  const speed = damage(page).getByRole('textbox', { name: 'Tempo in m/s' });
  await speed.fill('1000');
  await speed.press('Enter');
  const across = damage(page).getByRole('textbox', { name: 'Transversal in m/s' });
  const slider = damage(page).getByRole('slider', { name: 'Transversal' });
  await slider.focus();
  await page.keyboard.press('End');
  await expect(across).toHaveValue('2.000');
  await speed.fill('100');
  await speed.press('Enter');
  await expect(across).toHaveValue('2.000');
  await damage(page).getByRole('button', { name: 'über Transversal' }).click();
  for (const one of [slider, damage(page).getByRole('slider', { name: 'Linie im Diagramm' })]) {
    await expect(one).toHaveAttribute('max', '2000');
    await expect(one).toHaveValue('2000');
  }
});

test('the transversal counts for guns, and the diagram shows damage over it, too', async ({ page, app }) => {
  await open(page, app, HURRICANE);
  await target(page).selectOption('Schlachtschiff mit Afterburner');
  const { speed } = TARGETS.battleshipAb;
  const across = damage(page).getByRole('textbox', { name: 'Transversal in m/s' });
  const fit = read(HURRICANE);
  const calc = calculateFit(fit);
  const at = (transversal: number) => `${number(dpsAgainst(fit, calc, { ...TARGETS.battleshipAb, transversal }, 10_000), 1)} DPS`;
  // Starts with the full speed of the target, as if there were no such value.
  const full = damage(page).getByRole('button', { name: 'volles Tempo quer' });
  await expect(full).toHaveAttribute('aria-pressed', 'true');
  await expect(across).toHaveValue(tidy(speed));
  await expect(arrives(page)).toHaveText(at(speed));
  await across.fill('30');
  await across.press('Enter');
  await expect(arrives(page)).toHaveText(at(30));
  await expect(damage(page)).toContainText(`${number(angularSpeed(calc, { ...TARGETS.battleshipAb, transversal: 30 }, 10_000), 4)} rad/s`);
  // No missiles on board, so nothing is said about them.
  await expect(damage(page).getByText(/^Raketen rechnen mit dem Tempo/)).toHaveCount(0);

  const line = damage(page).getByRole('slider', { name: 'Linie im Diagramm' });
  await line.focus();
  await page.keyboard.press('ArrowRight');
  await expect(damage(page).getByRole('slider', { name: 'Abstand' })).toHaveAttribute('aria-valuetext', '11 km');
  await damage(page).getByRole('button', { name: 'über Transversal' }).click();
  await expect(damage(page).getByRole('img', { name: /^Kurve: DPS über Transversal auf 11 km/ })).toContainText('volles Tempo quer');
  await line.focus();
  await page.keyboard.press('Home');
  await expect(across).toHaveValue('0');
  // With the mouse: to the middle of the diagram.
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 22, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  const most = Number(await line.getAttribute('max'));
  expect(Math.abs(Number(await line.inputValue()) - most / 2)).toBeLessThanOrEqual(most / 20);
  // Faster than the target itself is possible, more than any ship is not.
  await across.fill('5000');
  await across.press('Enter');
  await expect(line).toHaveAttribute('max', '5000');
  await across.fill('100001');
  await across.press('Enter');
  await expect(damage(page).getByRole('alert')).toContainText('Gib eine Zahl von 0 bis 100.000 ein.');
  await full.click();
  await expect(arrives(page)).toHaveText(`${number(dpsAgainst(fit, calc, TARGETS.battleshipAb, 11_000), 1)} DPS`);
  // Another target, another start.
  await target(page).selectOption('Kreuzer, steht');
  await expect(across).toHaveValue('0');

  const help = damage(page).getByRole('button', { name: 'Was das Diagramm zeigt' });
  await help.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Beste Entfernung: Dort kommt am meisten an.')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByText('Beste Entfernung: Dort kommt am meisten an.')).toBeHidden();
  await expect(help).toBeFocused();

  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await show(page, FITS['rockets-kestrel']!);
  await expect(damage(page).getByText('Raketen rechnen mit dem Tempo des Ziels, nicht mit der Transversal.')).toBeVisible();
});

test('a fit is the target, pasted without a login', async ({ page, app }) => {
  await open(page, app, HURRICANE);
  await setKm(page, '10');
  await target(page).selectOption('Ein Fit');
  await expect(damage(page).getByRole('combobox', { name: 'Einer deiner Fits' })).toHaveCount(0);
  await expect(damage(page)).toContainText('Noch gilt das Ziel davor: Kreuzer, steht.');
  const text = damage(page).getByLabel('Fit des Ziels als Text');
  await text.fill('[Gibt Es Nicht II, x]');
  await damage(page).getByRole('button', { name: 'Als Ziel nehmen' }).click();
  await expect(damage(page).getByRole('alert')).toHaveText('Unbekanntes Teil: Gibt Es Nicht II');
  await expect(damage(page).getByRole('status')).toContainText('Kreuzer, steht:');
  const abaddon = FITS['armor-buffer-abaddon']!;
  await text.fill(`${abaddon.trim()}\n\nGibt Es Nicht II x1`);
  await damage(page).getByRole('button', { name: 'Als Ziel nehmen' }).click();
  await expect(damage(page).getByRole('alert')).toHaveText('Nicht übernommen: 1x Gibt Es Nicht II.');
  await expect(damage(page)).toContainText('Beim Ziel zählen alle Skills auf V.');
  const [me, other] = [read(HURRICANE), read(abaddon)];
  const calc = calculateFit(other);
  for (const [name, layer] of [['Schild', 'shield'], ['Panzer', 'armor'], ['Hülle', 'hull']] as const) {
    await damage(page).getByRole('combobox', { name: 'Welche Schicht wird beschossen?' }).selectOption(name);
    const dps = dpsAgainst(me, calculateFit(me), targetFromFit(statsFrom(other, calc), calc, layer), 10_000);
    await expect(arrives(page), name).toHaveText(`${number(dps, 1)} DPS`);
  }
});

test('with a login the own fits are offered as targets', async ({ page, app, login }) => {
  await login(page, HANGAR_PILOT);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Mein Ziel]\nDamage Control II');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await page.route('**/ziel', (route) => route.fulfill({ status: 503 }), { times: 1 });
  await target(page).selectOption('Ein Fit');
  await expect(damage(page).getByRole('alert').first()).toContainText('Deine Fits ließen sich nicht laden.');
  await damage(page).getByRole('button', { name: 'Noch einmal versuchen' }).click();
  // The button is gone, and the focus must not be lost with it.
  await expect(damage(page).getByRole('combobox', { name: 'Einer deiner Fits' })).toBeFocused();
  expect(problems.splice(0)).toHaveLength(2);
  await damage(page).getByRole('combobox', { name: 'Einer deiner Fits' }).selectOption({ label: 'Mein Ziel (Rifter)' });
  await expect(damage(page).getByRole('status')).toContainText('Mein Ziel:');

  // A fit that does not load can be chosen again. One that is gone leaves the list.
  const fits = damage(page).getByRole('combobox', { name: 'Einer deiner Fits' });
  const mine = { label: 'Mein Ziel (Rifter)' };
  await page.route('**/ziel/*', (route) => route.fulfill({ status: 503 }), { times: 1 });
  await fits.selectOption('');
  await fits.selectOption(mine);
  await expect(damage(page).getByRole('alert')).toHaveText('Der Fit ließ sich nicht laden. Versuche es noch einmal.');
  await expect(fits).toHaveValue('');
  await fits.selectOption(mine);
  await expect(damage(page).getByRole('alert')).toHaveText('');
  await expect(fits).not.toHaveValue('');
  await fits.selectOption('');
  await page.route('**/ziel/*', (route) => route.fulfill({ status: 404 }), { times: 1 });
  await page.route('**/ziel', (route) => route.fulfill({ json: [] }), { times: 1 });
  await fits.selectOption(mine);
  await expect(damage(page).getByRole('alert')).toHaveText('Diesen Fit gibt es nicht mehr.');
  await expect(damage(page)).toContainText('Du hast noch keinen Fit gespeichert.');
  // The list had the focus and is gone.
  await expect(target(page)).toBeFocused();
  expect(problems.splice(0).length).toBeGreaterThan(0);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('Mein Ziel');
});

test('what cannot be ranked is said, and loaded all the same', async ({ page, app }) => {
  await open(page, app, '[Hurricane, Test]\n\nSensor Booster II\n\nMedium EMP Smartbomb II\n\n\n\nHammerhead II x5');
  await expect(damage(page)).toContainText('Nicht gegen Ziel berechnet: Medium EMP Smartbomb II.');
  await expect(arrives(page)).not.toHaveText('nicht berechnet');
  await expect(damage(page).locator('.arrives')).toContainText('unvollständig');
  await expect(page.getByRole('heading', { name: 'Munition für Mid-Slot 1: Sensor Booster II' })).toBeVisible();
  // One kind only, so there is nothing to choose.
  await expect(ammo(page).getByRole('group', { name: 'Welche Sorten?' })).toHaveCount(0);
  await expect(ammo(page)).toContainText('Diese Ladungen machen keinen Schaden.');
  await expect(ammo(page)).not.toContainText('DPS');
  await sort(page, 'Targeting Range Script').click();
  await expect(place(page, 'Mid-Slots', 1)).toContainText('Targeting Range Script');

  // The big ones first, all of them at once.
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await show(page, '[Hurricane, Test]\n\nHeavy Capacitor Booster II');
  await expect(ammo(page).getByRole('listitem')).toHaveCount(18);
  await expect(ammo(page).getByRole('button', { name: /Sorten zeigen/ })).toHaveCount(0);
  await expect(ammo(page).getByRole('listitem').nth(2)).toContainText('Navy Cap Booster 800');

  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await show(page, FITS['medium-drones-vexor']!);
  await expect(damage(page)).toContainText('Drohnen sind geschätzt');
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await show(page, '[Manticore, Test]\n\n\nBomb Launcher I, Scorch Bomb');
  await expect(sort(page, 'Scorch Bomb')).toContainText('nicht gegen Ziel berechnet');
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await show(page, '[Rifter, Leer]');
  await expect(ammo(page)).toContainText('Kein eingebautes Modul nimmt Munition.');
  await expect(damage(page)).toContainText('Dieser Fit hat gerade nichts, dessen Schaden sich gegen ein Ziel rechnen lässt.');
  // Not calculated must not look like nothing.
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await show(page, '[Thanatos, Test]\n\n\n\nFirbolg II x9');
  await expect(arrives(page)).toHaveText('nicht berechnet');
  // Each word in one piece.
  expect(await arrives(page).evaluate((dd) => {
    const text = [...dd.childNodes].find((node) => node.textContent!.includes('berechnet'))!;
    const word = document.createRange();
    word.setStart(text, text.textContent!.indexOf('berechnet'));
    word.setEnd(text, text.textContent!.indexOf('berechnet') + 9);
    return word.getClientRects().length;
  })).toBe(1);
  await expect(damage(page).getByRole('img')).toHaveCount(0);
});

test('of two choices in a row the last one counts', async ({ page, app }) => {
  await open(page, app, HURRICANE);
  await ammo(page).getByRole('button', { name: /^Alle \d+/ }).click();
  await ammo(page).evaluate((section) => {
    const button = (name: string) => [...section.querySelectorAll('li button')].find((one) => one.textContent!.trim().startsWith(name)) as HTMLElement;
    button('Quake M').click();
    requestAnimationFrame(() => requestAnimationFrame(() => button('EMP M').click()));
  });
  await expect(sort(page, 'EMP M')).toHaveAttribute('aria-pressed', 'true');
  await expect(ammo(page)).toHaveAttribute('aria-busy', 'false');
  expect((await listed(page)).toSorted()).toEqual(expected(HURRICANE, GUN, 10_000).toSorted());
  await expect(ammo(page).locator('[aria-pressed=true]').filter({ hasText: 'geladen' })).toHaveCount(1);
});

test('target, curve and comparison are accessible and fit the screen', async ({ page, app }) => {
  await open(page, app, HURRICANE);
  const check = async (name: string) => {
    expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
    for (const target of await page.locator('main :is(button, select, summary, input, textarea):visible').all()) {
      const { width, height } = (await target.boundingBox())!;
      expect.soft(Math.min(width, height), `${name}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
    }
  };
  await damage(page).getByText('Kurve als Tabelle').click();
  await expect(damage(page).getByRole('row')).toHaveCount(11);
  await check('ready target');
  await target(page).selectOption('Eigene Werte');
  await damage(page).getByRole('textbox', { name: 'Signatur in m' }).fill('x');
  await page.keyboard.press('Tab');
  await check('own values');
  await target(page).selectOption('Ein Fit');
  await check('fit');
});

test('the comparison does not hold up the core values', async ({ page, app }, info) => {
  await open(page, app, HURRICANE);
  await ammo(page).getByRole('button', { name: /^Alle \d+/ }).click();
  await page.evaluate(() => {
    const [core, whole]: [number[], number[]] = [[], []];
    let pressed = 0;
    let isNew = false;
    addEventListener('click', () => ([pressed, isNew] = [performance.now(), true]), true);
    new MutationObserver(() => {
      // Once for each change: a slow browser may write the numbers in two steps.
      if (!isNew) return;
      const from = pressed;
      isNew = false;
      requestAnimationFrame(() => setTimeout(() => core.push(performance.now() - from)));
    }).observe(document.querySelector('.core')!, { subtree: true, characterData: true, childList: true });
    new MutationObserver(([change]) => {
      if ((change!.target as Element).getAttribute('aria-busy') === 'false') whole.push(performance.now() - pressed);
    }).observe(document.querySelector('[aria-busy]')!, { attributeFilter: ['aria-busy'] });
    Object.assign(window, { core, whole });
  });
  type Times = { core: number[]; whole: number[] };
  const done = () => page.evaluate(() => [(window as unknown as Times).core.length, (window as unknown as Times).whole.length]);
  for (let i = 0; i < 20; i++) {
    await sort(page, i % 2 ? 'Tremor M' : 'Quake M').click();
    await expect.poll(done).toEqual([i + 1, i + 1]);
  }
  const median = async (name: 'core' | 'whole') => {
    const sorted = (await page.evaluate((key) => (window as unknown as Times)[key], name)).sort((a, b) => a - b);
    return [(sorted[9]! + sorted[10]!) / 2, sorted.at(-1)!] as const;
  };
  const [core, whole] = [await median('core'), await median('whole')];
  console.log(`${info.project.name}: core values ${core[0].toFixed(1)} ms (longest ${core[1].toFixed(1)}), comparison ${whole[0].toFixed(1)} ms (longest ${whole[1].toFixed(1)})`);
  expect(core[0]).toBeLessThan(within(100));
  expect(whole[0]).toBeLessThan(within(1000));
});
