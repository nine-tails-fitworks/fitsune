import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import type { FakeAsset } from '../../tools/fake-eve/server.ts';
import { connect } from '../../src/lib/server/db.ts';
import { priceFits } from '../../src/lib/server/library/estimate.ts';
import { expect, openFilter, test, withLibrary } from './server.ts';
import { within } from '../limit.ts';

const [NIA, OTTO] = [90000731, 90000732];
const DRAKE = 24698;
/** What the invented Drake has, without its rigs. */
const DRAKE_PARTS = [[22291, 2], [1422, 1], [2048, 1], [3841, 2], [2281, 1], [12058, 1], [2410, 5]] as const;
const { sde } = initEngineFromFiles();
const skill = (name: string) => sde.typeByName(name)!.id;
const skills = (levels: Record<number, number>) =>
  Object.entries(levels).map(([id, level]) => ({ skill_id: Number(id), trained_skill_level: level, active_skill_level: level, skillpoints_in_skill: 1 }));

test.beforeAll(({ app, eve, data, databaseUrl }) => withLibrary({ app, eve, data, databaseUrl }));
test.beforeEach(async ({ page, eve }) => {
  const add = (id: number, name: string, levels: Record<number, number>, assets: FakeAsset[]) => {
    if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, implants: [], skills: skills(levels), assets });
  };
  const all5 = allSkills(sde, 5);
  add(NIA, 'Nia Testpilot', { ...all5, [skill('Heavy Assault Missiles')]: 4, [skill('Heavy Missile Specialization')]: 3, [skill('Missile Launcher Operation')]: 3 }, [
    { type_id: DRAKE }, ...DRAKE_PARTS.map(([type_id, quantity]) => ({ type_id, quantity })),
  ]);
  add(OTTO, 'Otto Testpilot', { [skill('Spaceship Command')]: 1 }, []);
  await page.route('https://images.evetech.net/**', (route) => route.abort());
});

const rows = (page: Page) => page.locator('tbody tr');
const row = (page: Page, ship: string) => rows(page).filter({ has: page.getByRole('link', { name: ship, exact: true }) });
const own = (page: Page) => page.getByRole('group', { name: 'Pilot und Bestand' });
const said = (page: Page) => page.getByRole('status').filter({ hasText: 'gerechnet' });
async function link(page: Page, app: { url: string }, name: string) {
  await page.goto(`${app.url}/crew`);
  await page.getByRole('button', { name: 'Alt verknüpfen' }).click();
  await page.getByRole('button', { name }).click();
  await page.waitForURL(/\/crew/);
}
/** Copies of the real ones, so that each of them can be calculated. */
async function more(databaseUrl: string, count: number) {
  const sql = connect(databaseUrl);
  await sql`insert into library_fit (fingerprint, ship_type_id, esf, parts, levels, dps, ehp, repair, speed, cap_stable, tank, fits_all5, mutated, build, seen, last_seen)
    select 'own ' || i, ship_type_id, esf, parts, levels, dps, ehp, repair, speed, cap_stable, tank, fits_all5, mutated, build, 1, current_date
    from generate_series(1, ${count}) i join (select *, row_number() over (order by fingerprint) as place from library_fit where fingerprint not like 'own %') fit on place = i % 8 + 1`;
  await sql`insert into library_sighting (fit_id, source, ref, day, activity) select id, 'killmail', '1', current_date, 'npc' from library_fit where fingerprint like 'own %'`;
  await priceFits(sql);
  await sql`vacuum analyze library_fit, library_sighting`;
  return async () => {
    await sql`delete from library_fit where fingerprint like 'own %'`;
    await sql.end();
  };
}

test('the values are those of the own pilot, the same as in the workbench, and it says what is missing', async ({ page, app, login }) => {
  await login(page, NIA);
  await page.goto(`${app.url}/bibliothek`);
  await expect(said(page)).toContainText('8 von 8 Treffern gerechnet. Werte für Nia Testpilot');
  const sacrilege = row(page, 'Sacrilege');
  await expect(sacrilege).toContainText(/nein es fehlt .+ und noch 1/);
  await sacrilege.locator('summary').first().click();
  await expect(sacrilege.getByRole('listitem').filter({ hasText: /^Heavy Assault Missiles V$/ })).toBeVisible();
  await expect(row(page, 'Rifter').locator('.wide').first().locator('b')).toHaveText('ja');
  await expect(rows(page).getByText('Werte mit Alles V')).toHaveCount(0);
  const dps = (await sacrilege.locator('td', { hasText: 'DPS' }).locator('b').innerText()).trim();

  await sacrilege.getByRole('link', { name: 'Sacrilege', exact: true }).click();
  const bar = page.getByRole('region', { name: 'Kernwerte' }).getByRole('button', { name: /^DPS/ });
  const skills = page.getByRole('region', { name: 'Pilot' }).getByLabel('Skills');
  await expect(skills.locator('option:checked')).toHaveText('Nia Testpilot');
  await expect(bar).toContainText(dps);
  await skills.selectOption('all5');
  await expect(bar).not.toContainText(dps);

  // Without implants and with all skills at V it opens as it was chosen, too. A foreign pilot is nobody.
  await page.evaluate(() => localStorage.removeItem('fitsune.draft.neu'));
  await page.goto(`${app.url}/bibliothek?implants=none`);
  await expect(said(page)).toBeVisible();
  await expect(sacrilege.getByRole('link', { name: 'Sacrilege', exact: true })).toHaveAttribute('href', new RegExp(`&pilot=${NIA}&implants=none$`));
  await page.goto(`${app.url}/bibliothek?pilot=all5`);
  const href = await sacrilege.getByRole('link', { name: 'Sacrilege', exact: true }).getAttribute('href');
  expect(href).toMatch(/&pilot=all5$/);
  await page.goto(app.url + href!.replace('all5', '90000001'));
  await expect(skills.locator('option:checked')).toHaveText('Alles auf V');
});

test('only what the pilot can fly, and another pilot at once', async ({ page, app, login }) => {
  await login(page, NIA);
  await link(page, app, 'Otto Testpilot');
  await page.goto(`${app.url}/bibliothek`);
  await expect(said(page)).toBeVisible();
  const before = await rows(page).count();
  await openFilter(page, 'Fliegbar');
  await page.getByLabel('Kann ich fliegen').check();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(`${app.url}/bibliothek?fliegbar=ja`);
  await expect(row(page, 'Sacrilege')).toHaveCount(0);
  await expect(row(page, 'Rifter').locator('.wide').first().locator('b')).toHaveText('ja');
  expect(await rows(page).count()).toBeLessThan(before);
  await own(page).getByLabel('Skills von').selectOption({ label: 'Otto Testpilot' });
  await expect(page).toHaveURL(`${app.url}/bibliothek?fliegbar=ja&pilot=${OTTO}`);
  await expect(rows(page)).toHaveCount(0);
  await openFilter(page, 'Fliegbar');
  await page.getByLabel('Kann ich fliegen').uncheck();
  await page.keyboard.press('Escape');
  await expect(rows(page)).toHaveCount(8);
  await expect(row(page, 'Rifter')).toContainText(/nein es fehlt .+ und noch \d+/);
  await row(page, 'Rifter').locator('summary').first().click();
  await expect(row(page, 'Rifter').getByRole('listitem').filter({ hasText: 'Minmatar Frigate I' })).toBeVisible();
  await own(page).getByLabel('Skills von').selectOption('Alles auf V');
  await expect(page.getByText('Werte mit allen Skills auf V')).toBeVisible();
  await expect(row(page, 'Rifter').locator('.wide').first().locator('b')).toHaveText('ja');
});

test('what is asked for has to be reached by the pilot, and the list is sorted by its values', async ({ page, app, login }) => {
  await login(page, NIA);
  await page.goto(`${app.url}/bibliothek?sort=dps`);
  await expect(said(page)).toBeVisible();
  const values = async () => (await rows(page).locator('td:has(small:text-is("DPS")) b').allInnerTexts()).map((text) => Number(text.replace('.', '')));
  const sorted = await values();
  expect(sorted).toEqual(sorted.toSorted((a, b) => b - a));
  const drake = Number((await row(page, 'Drake').locator('td:has(small:text-is("DPS")) b').innerText()).replace('.', ''));
  // With all skills at V it has more.
  await page.goto(`${app.url}/bibliothek?schiff=${DRAKE}&dps=${drake + 1}`);
  await expect(page.getByText('Für Nia Testpilot bleibt kein Fit übrig.')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
});

test('sorted by what only the pilot has: what can be flown, and how much of it is there', async ({ page, app, login, databaseUrl }) => {
  await login(page, NIA);
  const yes = () => rows(page).locator('.wide:nth-child(2) b').allInnerTexts();
  await page.goto(`${app.url}/bibliothek?sort=fly`);
  await expect(said(page)).toBeVisible();
  const down = await yes();
  expect(down).toEqual(down.toSorted((a, b) => Number(b === 'ja') - Number(a === 'ja')));
  expect(new Set(down).size).toBe(2);
  await page.goto(`${app.url}/bibliothek?sort=-fly`);
  await expect(said(page)).toBeVisible();
  expect((await yes())[0]).toBe('nein');
  // Her stock is a Drake with most of its parts.
  await page.goto(`${app.url}/bibliothek`);
  await expect(row(page, 'Drake')).toContainText('8 von 10 Teilen');
  await page.goto(`${app.url}/bibliothek?sort=owned`);
  await expect(rows(page).first()).toContainText('8 von 10 Teilen');
  await page.goto(`${app.url}/bibliothek?sort=-owned`);
  await expect(rows(page).last()).toContainText('8 von 10 Teilen');
  await expect(said(page)).not.toContainText('häufigsten');

  const remove = await more(databaseUrl, 600);
  try {
    for (const [query, name] of [['sort=owned', 'Bestand'], ['sort=fly', 'Fliegbar'], ['sort=owned&pilot=all5', 'Bestand']] as const) {
      await page.goto(`${app.url}/bibliothek?${query}`);
      await expect(page.getByRole('status').filter({ hasText: `Nach „${name}“ sortiert sind nur die 500 häufigsten.` })).toBeVisible({ timeout: 30_000 });
    }
    await page.goto(`${app.url}/bibliothek?sort=-dps`);
    await expect(said(page)).toContainText('Gerechnet sind die ersten 500 von 608, nach DPS, niedrig zuerst bei allen Skills auf V.', { timeout: 30_000 });
  } finally {
    await remove();
  }
});

test('„bis“ holds for the values of the pilot, and it says what can be missing', async ({ page, app, login }) => {
  await login(page, NIA);
  await page.goto(`${app.url}/bibliothek?dpsbis=400`);
  await expect(said(page)).toContainText('Fits, die erst mit deinen Skills dazu passen, fehlen.');
  const shown = await rows(page).locator('td:has(small:text-is("DPS")) b').allInnerTexts();
  expect(shown.length).toBeGreaterThan(0);
  for (const text of shown) expect(Number(text.replace('.', ''))).toBeLessThanOrEqual(400);
});

test('500 hits in less than 5 s, and the page answers meanwhile', async ({ page, app, login, databaseUrl }) => {
  test.setTimeout(90_000);
  const remove = await more(databaseUrl, 3206);
  try {
    await login(page, NIA);
    await page.addInitScript(() => {
      const w = window as unknown as { gaps: [from: number, ms: number][] };
      w.gaps = [];
      let last = performance.now();
      const beat = () => {
        const now = performance.now();
        w.gaps.push([last, now - last]);
        last = now;
        setTimeout(beat, 5);
      };
      beat();
      // When the first and the last portion were there.
      new MutationObserver(() => {
        const text = document.querySelector('.says')?.textContent ?? '';
        const done = Number(/([\d.]+) von 3\.214/.exec(text)?.[1] ?? 0);
        if (done > 0 && !('first' in w)) Object.assign(w, { first: performance.now() });
        if (done === 500 && !('last' in w)) Object.assign(w, { last: performance.now() });
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.goto(`${app.url}/bibliothek`);
    await expect(said(page)).toContainText('Gerechnet sind die ersten 500 von 3.214, nach Häufigkeit.', { timeout: 30_000 });
    const { first, last, longest } = await page.evaluate(() => {
      const { first, last, gaps } = window as unknown as { first: number; last: number; gaps: [number, number][] };
      return { first, last, longest: Math.max(...gaps.filter(([from]) => from >= first && from <= last).map(([, ms]) => ms)) };
    });
    test.info().annotations.push({ type: 'measured', description: `${Math.round(last - first)} ms for 500 hits, longest wait ${Math.round(longest)} ms, all there ${Math.round(last)} ms after the start of the page` });
    console.log(test.info().annotations.at(-1)!.description);
    expect(last - first).toBeLessThan(process.env.CI ? 10_000 : 5000);
    expect(longest).toBeLessThan(within(200));
    await expect(rows(page)).toHaveCount(50);
    await page.getByRole('button', { name: '50 weitere zeigen' }).click();
    await expect(rows(page)).toHaveCount(100);
  } finally {
    await remove();
  }
});

test('another pilot, filter or page ends the run, and nothing of it comes late', async ({ page, app, login, databaseUrl }) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const remove = await more(databaseUrl, 1000);
  try {
    await login(page, NIA);
    await link(page, app, 'Otto Testpilot');
    await page.goto(`${app.url}/bibliothek`);
    const running = page.getByText(/ von 1\.008 Treffern gerechnet …/);
    await expect(running).toBeVisible();
    await own(page).getByLabel('Skills von').selectOption({ label: 'Otto Testpilot' });
    await expect(said(page)).toContainText('Gerechnet sind die ersten 500 von 1.008, nach Häufigkeit. Grenze die Suche ein, dann sind alle dabei. Werte für Otto Testpilot', { timeout: 25_000 });
    // Otto can fly none of them.
    await expect(rows(page).locator('.wide:nth-child(2) b', { hasText: 'ja' })).toHaveCount(0);

    await page.goto(`${app.url}/bibliothek`);
    await expect(running).toBeVisible();
    await openFilter(page, 'Schiff und Einsatz');
    await page.locator('select[name=schiff]').selectOption({ label: 'Rifter' });
    await expect(said(page)).toContainText(/^\s*12\d von 12\d Treffern gerechnet/);
    await expect(rows(page).filter({ hasNotText: 'Rifter' })).toHaveCount(0);

    await page.goto(`${app.url}/bibliothek`);
    await expect(running).toBeVisible();
    await page.getByRole('navigation').getByRole('link', { name: 'Flotte' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Flotte');
    // Each portion begins with a timer without a time. After the page has gone there are no more of them.
    await page.waitForTimeout(100);
    const portions = await page.evaluate(async () => {
      const real = window.setTimeout;
      let count = 0;
      window.setTimeout = ((...given: Parameters<typeof real>) => {
        if (given[1] === undefined) count++;
        return real(...given);
      }) as typeof real;
      await new Promise((go) => real(go, 400));
      window.setTimeout = real;
      return count;
    });
    expect(portions).toBeLessThan(2);
    expect(problems).toEqual([]);
  } finally {
    await remove();
  }
});

test('until they are calculated the values say that they are with all skills at V, also when that fails', async ({ page, app, login }) => {
  await login(page, NIA);
  await page.route('**/sde.dat', (route) => route.abort());
  await page.goto(`${app.url}/bibliothek`);
  await expect(page.getByText('Bis dahin stehen hier die Werte mit allen Skills auf V.')).toBeVisible();
  await expect(rows(page).getByText('Werte mit Alles V')).toHaveCount(8);
  await openFilter(page, 'Fliegbar');
  await page.getByLabel('Kann ich fliegen').check();
  await page.keyboard.press('Escape');
  await expect(page.getByText('„Kann ich fliegen“ wirkt nicht: Die Werte für deinen Piloten')).toBeVisible();
  await expect(rows(page)).toHaveCount(8);
  await page.unroute('**/sde.dat');
  await page.getByRole('button', { name: 'Noch einmal versuchen' }).click();
  await expect(page.getByText('„Kann ich fliegen“ wirkt')).toHaveCount(0);
  await expect(rows(page).getByText('Werte mit Alles V')).toHaveCount(0);
});

test('nothing says that the list is sorted by „Fliegbar“ before it is', async ({ page, app, login }) => {
  await login(page, NIA);
  const ships = () => page.locator('tbody th .ship > div > a:first-child').allTextContents();
  await page.goto(`${app.url}/bibliothek`);
  await expect(said(page)).toBeVisible();
  const usual = await ships();
  await page.route('**/sde.dat', (route) => route.abort());
  await page.goto(`${app.url}/bibliothek?sort=fly`);
  await expect(page.getByText('Nach „Fliegbar“ ist nicht sortiert: Die Werte für deinen Piloten lassen sich gerade nicht rechnen.')).toBeVisible();
  expect(await ships()).toEqual(usual);
  await expect(page.locator('.fold > summary')).toContainText('Häufigkeit, oft zuerst');
  if (test.info().project.name === 'desktop') {
    await expect(page.getByRole('columnheader', { name: /^Verloren/ })).toHaveAttribute('aria-sort', 'descending');
    await expect(page.locator('[aria-sort]')).toHaveCount(1);
  }
  await page.unroute('**/sde.dat');
  await page.getByRole('button', { name: 'Noch einmal versuchen' }).click();
  await expect(page.locator('.fold > summary')).toContainText('Fliegbar, fliegbare zuerst');
  await expect(page.getByText('Nach „Fliegbar“ ist')).toHaveCount(0);
  if (test.info().project.name === 'desktop') await expect(page.getByRole('columnheader', { name: /^Fliegbar/ })).toHaveAttribute('aria-sort', 'descending');
  expect(await ships()).not.toEqual(usual);
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('the list says that it is not sorted by „Fliegbar“, and by „Bestand“ it is', async ({ page, app, login }) => {
    await login(page, NIA);
    await page.goto(`${app.url}/bibliothek?sort=-fly`);
    await expect(page.getByText('Nach „Fliegbar“ ist noch nicht sortiert: Das geht erst, wenn dein Browser gerechnet hat.')).toBeVisible();
    await expect(page.locator('.fold > summary')).toContainText('Häufigkeit, oft zuerst');
    if (test.info().project.name === 'desktop') await expect(page.getByRole('columnheader', { name: /^Verloren/ })).toHaveAttribute('aria-sort', 'descending');
    await page.goto(`${app.url}/bibliothek?sort=owned`);
    await expect(rows(page).first()).toContainText('8 von 10 Teilen');
    if (test.info().project.name === 'desktop') await expect(page.getByRole('columnheader', { name: /^Bestand/ })).toHaveAttribute('aria-sort', 'descending');
    await expect(page.getByText('nicht sortiert')).toHaveCount(0);
  });
});

test('what is there of the parts, and what the rest costs', async ({ page, app, login }) => {
  await login(page, NIA);
  // The page asks for the stock by itself.
  await page.goto(`${app.url}/bibliothek`);
  const drake = row(page, 'Drake');
  await expect(drake).toContainText(/8 von 10 Teilen, Rest etwa [\d.]+ ISK/);
  await drake.getByText('8 von 10').click();
  await expect(drake.getByRole('listitem').filter({ hasText: /^3 × Medium / })).toBeVisible();
  await openFilter(page, 'Bestand');
  await page.getByLabel('Rumpf habe ich').check();
  await page.keyboard.press('Escape');
  await expect(rows(page)).toHaveCount(1);
  await openFilter(page, 'Bestand');
  await page.getByLabel('Alles habe ich').check();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Kein Fit passt zu allen Filtern.')).toBeVisible();
  await expect(page).toHaveURL(`${app.url}/bibliothek?rumpf=ja&alles=ja`);
  await openFilter(page, 'Bestand');
  await page.getByLabel('Rumpf habe ich').uncheck();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(`${app.url}/bibliothek?alles=ja`);
  await expect(page.getByText('Zusammengebaute Schiffe zählen nur mit „Verbautes zählt mit“.')).toBeVisible();
  await page.getByRole('link', { name: 'Alle Filter weg' }).click();
  await expect(page.locator('input[name=alles]')).not.toBeChecked();
  await expect(rows(page)).toHaveCount(8);
});

test('rows somebody has asked for stay when the stock arrives', async ({ page, app, login, databaseUrl }) => {
  const remove = await more(databaseUrl, 200);
  try {
    await login(page, NIA);
    let answer = () => {};
    const waits = new Promise<void>((go) => (answer = go));
    await page.route('**/bestand?**', async (route) => {
      await waits;
      const response = await route.fetch();
      // Another time than the page has, so that it asks for its data again.
      await route.fulfill({ response, json: { ...(await response.json()), at: new Date().toISOString() } });
    });
    await page.goto(`${app.url}/bibliothek`);
    await expect(said(page)).toBeVisible();
    await page.getByRole('button', { name: '50 weitere zeigen' }).click();
    await expect(rows(page)).toHaveCount(100);
    const again = page.waitForResponse((response) => response.url().includes('/bibliothek/__data.json'));
    answer();
    await again;
    await page.waitForTimeout(300);
    await expect(rows(page)).toHaveCount(100);
  } finally {
    await remove();
  }
});

test('a row that moves keeps the focus', async ({ page, app, login }) => {
  await login(page, NIA);
  await link(page, app, 'Otto Testpilot');
  const ships = () => page.locator('tbody th .ship > div > a:first-child').allTextContents();
  await page.goto(`${app.url}/bibliothek?sort=dps&pilot=all5`);
  const before = await ships();
  await page.goto(`${app.url}/bibliothek?sort=dps&pilot=${OTTO}`);
  await expect(said(page)).toBeVisible();
  const after = await ships();
  const moved = before.filter((ship, i) => after[i] !== ship);
  expect(moved.length).toBeGreaterThan(1);
  for (const ship of moved) {
    let answer = () => {};
    const waits = new Promise<void>((go) => (answer = go));
    await page.route('**/sde.dat', async (route) => {
      await waits;
      await route.continue();
    });
    await page.reload();
    const target = row(page, ship).getByRole('link', { name: ship, exact: true });
    await target.focus();
    answer();
    await expect(said(page)).toBeVisible();
    expect(await ships()).toEqual(after);
    await expect(target, ship).toBeFocused();
    await page.unroute('**/sde.dat');
  }
});

test('no turn: it says so and tries once more by itself', async ({ page, app, login, databaseUrl }) => {
  await login(page, NIA);
  await page.goto(`${app.url}/bibliothek`);
  await expect(row(page, 'Drake')).toContainText('8 von 10 Teilen');
  const sql = connect(databaseUrl);
  try {
    let other: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      // The search of another tab hangs, so this one waits for its turn.
      await tx`lock table library_fit in access exclusive mode`;
      other = page.request.get(`${app.url}/bibliothek?pilot=all5`);
      await expect.poll(async () => (await tx`select from pg_locks where not granted`).length).toBeGreaterThan(0);
      await openFilter(page, 'Fliegbar');
      await page.getByLabel('Kann ich fliegen').check();
      await page.keyboard.press('Escape');
      await expect(page.getByText('Gerade wird viel gesucht. Versuch es gleich noch einmal.')).toBeVisible();
    });
    await expect(rows(page).first()).toBeVisible();
    await expect(page.getByText('Gerade wird viel gesucht.')).toHaveCount(0);
    await other;
  } finally {
    await sql.end();
  }
});

test('accessible with a pilot, no wider than the window, and every target is large enough', async ({ page, app, login }) => {
  test.setTimeout(90_000);
  await login(page, NIA);
  await link(page, app, 'Otto Testpilot');
  for (const width of [360, 768, 1100, 1366, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${app.url}/bibliothek?pilot=${OTTO}`);
    await expect(said(page)).toBeVisible();
    await rows(page).first().locator('summary').first().click();
    expect((await new AxeBuilder({ page }).analyze()).violations, `${width}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}`).toBe(true);
    for (const target of await page.locator('.own :is(select, label), tbody :is(a, summary)').all()) expect.soft((await target.boundingBox())!.height, `${width}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
  }
});

for (const [width, height, hits] of [[1920, 950, 8], [1366, 650, 5]] as const) {
  test(`with a pilot at ${width} x ${height} everything is in sight, and only the list scrolls`, async ({ page, app, login, databaseUrl }) => {
    test.skip(test.info().project.name === 'phone');
    const remove = await more(databaseUrl, 60);
    try {
      await page.setViewportSize({ width, height });
      await login(page, NIA);
      await link(page, app, 'Otto Testpilot');
      for (const pilot of [NIA, OTTO]) {
        await page.goto(`${app.url}/bibliothek?pilot=${pilot}`);
        await expect(said(page)).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
        const seen = await page.evaluate(() => {
          const bottom = document.querySelector('footer')!.getBoundingClientRect().top;
          const inside = (selector: string) => [...document.querySelectorAll(selector)].filter((one) => {
            const box = one.getBoundingClientRect();
            return box.top >= 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= bottom;
          }).length;
          const list = document.querySelector('.list')!;
          return { rows: inside('tbody tr'), hidden: ['.own > *', '.fold form > button', '.fold form > label:not(.sort) > select', 'thead :is(a, button)'].filter((one) => inside(one) !== document.querySelectorAll(one).length), sideways: list.scrollWidth - list.clientWidth };
        });
        expect(seen).toMatchObject({ hidden: [], sideways: 0 });
        expect(seen.rows).toBeGreaterThanOrEqual(hits);
      }
    } finally {
      await remove();
    }
  });
}
