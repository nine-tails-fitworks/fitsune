import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import postgres from 'postgres';
import { expect, openFilter as filters, slowScripts, sortList, test, tool, withLibrary } from './server.ts';

const LIBRARY_PILOT = 90000721;
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test.beforeAll(({ app, eve, data, databaseUrl }) => withLibrary({ app, eve, data, databaseUrl }));
test.beforeEach(({ page }) => page.route('https://images.evetech.net/**', (route) => route.fulfill({ contentType: 'image/png', body: PIXEL })));

const rows = (page: Page) => page.locator('tbody tr');
const field = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true }).or(page.getByRole('textbox', { name, exact: true }));
const opened = (page: Page) => expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
const visible = (parts: Locator) =>
  parts.evaluateAll((all) => all.filter((one) => {
    const { top, bottom, left, right } = one.getBoundingClientRect();
    return top >= 0 && left >= 0 && right <= innerWidth && bottom <= document.querySelector('footer')!.getBoundingClientRect().top;
  }).length);

test('what is chosen before the scripts are there searches as soon as they are', async ({ page, app, eve, login }) => {
  if (!eve.characters.some(({ id }) => id === LIBRARY_PILOT)) eve.characters.push({ ...eve.characters[0]!, id: LIBRARY_PILOT, name: 'Bibi Testpilot', owner: 'owner-bibi' });
  await login(page, LIBRARY_PILOT);
  await slowScripts(page);
  await page.goto(`${app.url}/bibliothek`, { waitUntil: 'commit' });
  await expect(rows(page)).toHaveCount(8);
  await filters(page);
  const [group, hull] = [field(page, 'Schiffsklasse'), page.locator('input[type=checkbox][name=rumpf]')];
  await group.selectOption({ index: 1 });
  const value = await group.inputValue();
  await filters(page, 'EHP');
  await field(page, 'EHP von').fill('10.000');
  await filters(page, 'Bestand');
  await hull.check();
  for (const part of [`gruppe=${value}`, 'ehp=10000', 'rumpf=ja']) await expect(page).toHaveURL(new RegExp(part));
  // On a phone they are folded again.
  await filters(page);
  await expect(group).toHaveValue(value);
  await expect(hull).toBeChecked();
});

test('a choice searches by itself, and the address is a bookmark', async ({ page, app }) => {
  await page.goto(`${app.url}/bibliothek`);
  await expect(rows(page)).toHaveCount(8);
  await expect(rows(page).first()).toContainText('Sacrilege');
  await expect(rows(page).first()).toContainText('meist gegen NPCs in The Forge');
  await expect(rows(page).first()).toContainText(/8-mal/);
  await filters(page, 'Schiff und Einsatz');
  await field(page, 'Einsatz').focus();
  await field(page, 'Einsatz').selectOption('gegen NPCs');
  await expect(page).toHaveURL(`${app.url}/bibliothek?einsatz=npc`);
  await expect(rows(page)).toHaveCount(4);
  await expect(field(page, 'Einsatz')).toBeFocused();
  await filters(page, 'EHP');
  // Nobody has to send it: the click on something else does.
  await field(page, 'EHP von').fill('10.000');
  await sortList(page, 'EHP', 'EHP, hoch zuerst');
  await expect(page).toHaveURL(`${app.url}/bibliothek?einsatz=npc&ehp=10000&sort=ehp`);
  const ships = await rows(page).locator('th a').allTextContents();

  await page.goto(page.url());
  await expect(rows(page).locator('th a')).toHaveText(ships);
  await filters(page, 'Schiff und Einsatz');
  await expect(field(page, 'Einsatz')).toHaveValue('npc');
  await filters(page, 'EHP');
  await expect(field(page, 'EHP von')).toHaveValue('10000');
  await expect(page.locator('select[name=sort]')).toHaveValue('ehp');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Alle Filter weg' }).click();
  await expect(rows(page)).toHaveCount(8);
  // The order is no filter.
  await expect(page).toHaveURL(`${app.url}/bibliothek?sort=ehp`);
  await expect(page.locator('select[name=einsatz]')).toHaveValue('');
});

/** The three sizes that count. Only the wide project takes them all. */
async function shoot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  const usual = page.viewportSize()!;
  for (const [width, height] of test.info().project.name === 'desktop' ? [[1920, 950], [1366, 650]] as const : [[360, 800]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}.png` });
  }
  await page.setViewportSize(usual);
}

test('a region says what its rats do and what to shoot at them, and with few finds that they are few', async ({ page, app, databaseUrl }) => {
  const [DEKLEIN, GURISTAS, ELIMINATOR] = [10000035, 500010, 24145];
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    for (const [faction, type] of [[null, null], [GURISTAS, null], [GURISTAS, ELIMINATOR]] as const) await sql`insert into npc_seen (day, region_id, faction_id, type_id, kills) values (current_date - 1, ${DEKLEIN}, ${faction}, ${type}, 1234)`;
    await page.goto(`${app.url}/bibliothek?region=${DEKLEIN}`);
    await expect(page.locator('.rats')).toHaveText(/^\s*Ratten in Deklein, aus 1\.234 Killmails:\s+Guristas Pirates 100\s?% machen .*(Kinetisch|Thermisch) \d+\s?%.*, schieß (Kinetisch|Thermisch)/);
    await shoot(page, 'bibliothek-ratten');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.goto(`${app.url}/bibliothek?stufe=6`);
    await expect(page.locator('.rats')).toHaveText(/Ratten in T6: noch zu wenig Killmails/);
  } finally {
    await sql`delete from npc_seen where region_id = ${DEKLEIN}`;
    await sql.end();
  }
});

test.describe('the days', () => {
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const shown = (of: string) => of.split('-').reverse().join('.');
  const bar = (page: Page) => page.locator('.days');
  const button = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true });
  let sql: postgres.Sql;
  /** One more fit on an older day, as the worker brings it. */
  const bring = async (ago: number) => {
    await sql`insert into library_fit (fingerprint, ship_type_id, esf, parts, levels, dps, ehp, repair, speed, cap_stable, tank, fits_all5, mutated, build, seen, last_seen)
      select ${`day ${ago}`}, ship_type_id, esf, parts, levels, dps, ehp, repair, speed, cap_stable, tank, fits_all5, mutated, build, 1, ${day(ago)} from library_fit where fingerprint not like 'day %' limit 1`;
    await sql`insert into library_sighting (fit_id, source, ref, day, activity) select id, 'killmail', ${String(ago)}, ${day(ago)}, 'npc' from library_fit where fingerprint = ${`day ${ago}`}`;
    await sql`insert into library_day (day, count) values (${day(ago)}, 1)`;
  };
  const worker = (state: Record<string, string | number>) => sql`update library_archive set ${sql({ alive_at: new Date().toISOString(), ...state })}`;
  test.beforeEach(async ({ databaseUrl, eve }) => {
    sql = postgres(databaseUrl, { max: 1 });
    if (!eve.characters.some(({ id }) => id === LIBRARY_PILOT)) eve.characters.push({ ...eve.characters[0]!, id: LIBRARY_PILOT, name: 'Bibi Testpilot', owner: 'owner-bibi' });
  });
  test.afterEach(async () => {
    await sql`delete from library_fit where fingerprint like 'day %'`;
    await sql`delete from library_day where day < ${day(1)}`;
    await sql`update library_archive set wanted_from = null, reading = null, alive_at = null, keeps = true, day_seconds = null, resting = '{}'`;
    await sql.end();
  });

  test('a switch shows 24 hours, 7 days or 30 days, and the address and the other filters keep it', async ({ page, app }) => {
    await bring(3);
    await bring(20);
    await page.goto(`${app.url}/bibliothek`);
    await expect(rows(page)).toHaveCount(8);
    await expect(bar(page)).toContainText(shown(day(1)));
    await expect(bar(page)).not.toContainText('fehl');
    await expect(bar(page).getByRole('link', { name: '24 Stunden' })).toHaveAttribute('aria-current', 'true');
    await bar(page).getByRole('link', { name: '7 Tage' }).click();
    await expect(page).toHaveURL(`${app.url}/bibliothek?tage=7`);
    await expect(rows(page)).toHaveCount(9);
    await expect(bar(page).getByRole('link', { name: '7 Tage' })).toHaveAttribute('aria-current', 'true');
    await expect(bar(page).getByRole('link', { name: '7 Tage' })).toBeFocused();
    await expect(bar(page)).toContainText('5 von 7 Tagen fehlen.');
    await filters(page, 'Schiff und Einsatz');
    await field(page, 'Einsatz').selectOption('gegen NPCs');
    await expect(page).toHaveURL(`${app.url}/bibliothek?tage=7&einsatz=npc`);
    await page.keyboard.press('Escape');
    await expect(rows(page)).toHaveCount(5);
    await bar(page).getByRole('link', { name: '30 Tage' }).click();
    await expect(rows(page)).toHaveCount(6);
    await page.getByRole('link', { name: 'Alle Filter weg' }).click();
    await expect(page).toHaveURL(`${app.url}/bibliothek?tage=30`);
    await expect(rows(page)).toHaveCount(10);
    // A guest may not say what is loaded.
    await expect(bar(page).getByRole('button')).toHaveCount(0);
    await expect(bar(page)).toContainText('Angemeldet kannst du sie laden.');
  });

  test('missing days are loaded on demand, one after the other, until somebody stops it', async ({ page, app, login }) => {
    const problems: string[] = [];
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    await login(page, LIBRARY_PILOT);
    await page.goto(`${app.url}/bibliothek`);
    await expect(bar(page).getByLabel('Laufend aktuell halten')).toBeChecked();
    // Nothing is missing, so nobody has to know about the worker.
    await expect(bar(page)).not.toContainText('Worker');
    await shoot(page, '24-stunden');
    await bar(page).getByRole('link', { name: '7 Tage' }).click();
    await expect(bar(page)).toContainText('6 von 7 Tagen fehlen.');
    await expect(bar(page).getByRole('alert')).toContainText('npm run worker');
    await worker({});
    // Without a click of anybody.
    await expect(bar(page).getByRole('alert')).toHaveCount(0);
    await shoot(page, 'fehlende-tage');
    await button(page, 'Fehlende Tage laden').press('Enter');
    await expect(button(page, 'Anhalten')).toBeFocused();
    await expect(button(page, 'Fehlende Tage laden')).toHaveCount(0);
    await expect(bar(page)).toContainText('0 von 6 Tagen geladen. Gleich geht es los.');
    expect(await sql`select wanted_from::text as day from library_archive`).toEqual([{ day: day(7) }]);

    await worker({ reading: day(2), day_seconds: 52 });
    await expect(bar(page)).toContainText(`Gerade lädt der ${shown(day(2))}. Alles fertig in etwa 6 Minuten.`);
    await bring(2);
    await worker({ reading: day(3) });
    await expect(rows(page)).toHaveCount(9);
    await expect(bar(page)).toContainText('1 von 6 Tagen geladen.');
    await expect(bar(page)).not.toContainText('fehlen');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await shoot(page, 'laedt');
    await worker({ alive_at: new Date(Date.now() - 120_000).toISOString() });
    await expect(bar(page).getByRole('alert')).toContainText('Der Worker läuft nicht');
    await expect(button(page, 'Anhalten')).toBeVisible();
    await shoot(page, 'ohne-worker');
    await button(page, 'Anhalten').click();
    await expect(button(page, 'Fehlende Tage laden')).toBeVisible();
    expect(await sql`select wanted_from from library_archive`).toEqual([{ wanted_from: null }]);
    await expect(rows(page)).toHaveCount(9);
    expect(problems).toEqual([]);
  });

  test('"Laufend aktuell halten" is a switch of its own', async ({ page, app, login }) => {
    await login(page, LIBRARY_PILOT);
    await page.goto(`${app.url}/bibliothek?schiff=587`);
    const keeps = () => sql`select keeps from library_archive`;
    const box = bar(page).getByLabel('Laufend aktuell halten');
    for (const on of [false, true]) {
      await box.press('Space');
      await expect.poll(keeps).toEqual([{ keeps: on }]);
      await expect(box).toBeFocused();
      await expect(page).toHaveURL(`${app.url}/bibliothek?schiff=587`);
    }
  });

  test('it fits into every window, and every target is large enough', async ({ page, app, login }) => {
    await login(page, LIBRARY_PILOT);
    await sql`update library_archive set wanted_from = ${day(7)}, wanted_to = ${day(1)}, wanted_at = now()`;
    for (const width of [360, 768, 1100, 1366, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${app.url}/bibliothek?tage=30`);
      await expect(button(page, 'Anhalten')).toBeVisible();
      expect((await new AxeBuilder({ page }).analyze()).violations, `${width}`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}`).toBe(true);
      for (const target of await bar(page).locator('a, button, label').all()) expect.soft((await target.boundingBox())!.height, `${width}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
    }
  });
});

/** Square like those of EVE, with a line along its edge that a cut picture would lose. */
const RENDER = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><path fill="#124" stroke="#fc4" stroke-width="6" d="M3 3h122v122H3z"/><path stroke="#fff" stroke-width="8" d="M10 118 118 10M50 50l28 28"/></svg>';

test('every ship is shown whole: library, hangar and fittings', async ({ page, app, eve, login }) => {
  const id = test.info().project.name === 'phone' ? 90_300_001 : 90_300_002;
  eve.characters.push({ ...eve.characters[0]!, id, name: 'Paula Ganzbild', owner: `owner-${id}`, assets: [{ type_id: 587, quantity: 1, location_id: 60003760, location_type: 'station', is_singleton: true }] });
  await login(page, id);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill('[Rifter, Ganz]');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  for (const [isDrawn, pictures] of [[false, 'img[src*="/render?"]'], [true, 'svg.ship']] as const) {
    await page.route('https://images.evetech.net/**', (route) => (isDrawn ? route.abort() : route.fulfill({ contentType: 'image/svg+xml', body: RENDER })));
    for (const path of ['bibliothek', 'hangar', 'fits']) {
      await page.goto(`${app.url}/${path}`);
      const first = page.locator('main').locator(pictures).first();
      await expect(first, path).toBeVisible();
      if (!isDrawn) await expect.poll(() => first.evaluate((picture) => (picture as HTMLImageElement).naturalWidth), path).toBe(128);
      const cut = await page.locator('main').locator(pictures).evaluateAll((all) => all.filter((picture) => {
        const [own, frame] = [picture, picture.parentElement!].map((one) => one.getBoundingClientRect()) as [DOMRect, DOMRect];
        const isInside = own.top >= frame.top - 0.5 && own.bottom <= frame.bottom + 0.5 && own.left >= frame.left - 0.5 && own.right <= frame.right + 0.5;
        const isWhole = picture.tagName !== 'IMG' || getComputedStyle(picture).objectFit === 'contain' || Math.abs(own.width - own.height) < 1;
        return own.width < 30 || !isInside || !isWhole;
      }).length);
      expect(cut, `${path}, ${isDrawn ? 'drawn' : 'picture'}`).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
      if (process.env.SHOTS && !isDrawn) await page.screenshot({ path: `${process.env.SHOTS}/1-bilder-${path}-${page.viewportSize()!.width}.png` });
    }
  }
});

test('where nothing is found, each filter can be taken away', async ({ page, app }) => {
  await page.goto(`${app.url}/bibliothek?schiff=587&dps=999999`);
  await expect(page.getByText('Kein Fit passt zu allen Filtern.')).toBeVisible();
  await shoot(page, 'bibliothek-nichts');
  await expect(page.locator('.nothing')).toContainText('Nimm oben einen Filter weg.');
  await page.getByRole('link', { name: 'DPS ab 999.999 wegnehmen' }).click();
  await expect(page).toHaveURL(`${app.url}/bibliothek?schiff=587`);
  await expect(rows(page)).toHaveCount(1);
});

test('back from a fit the list is as it was left', async ({ page, app, eve, databaseUrl, login }) => {
  if (!eve.characters.some(({ id }) => id === LIBRARY_PILOT)) eve.characters.push({ ...eve.characters[0]!, id: LIBRARY_PILOT, name: 'Bibi Testpilot', owner: 'owner-bibi' });
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`insert into library_fit (fingerprint, ship_type_id, esf, parts, levels, dps, ehp, repair, speed, cap_stable, tank, fits_all5, mutated, build, seen, last_seen)
    select 'back ' || i, 587, E'%esf/1\nRifter "a"', '[]', '{}', i, 1, 1, 1, false, 'shield', false, true, 1, 1, current_date from generate_series(1, 120) i`;
  await sql`insert into library_sighting (fit_id, source, ref, day, activity) select id, 'killmail', '1', current_date, 'npc' from library_fit where fingerprint like 'back %'`;
  try {
    await login(page, LIBRARY_PILOT);
    await page.goto(`${app.url}/bibliothek`);
    await expect(page.getByText('128 von 128 Treffern gerechnet.')).toBeVisible();
    await shoot(page, 'bibliothek');
    await page.getByRole('button', { name: '50 weitere zeigen' }).click();
    await expect(rows(page)).toHaveCount(100);
    const link = rows(page).nth(80).getByRole('link').first();
    await link.scrollIntoViewIfNeeded();
    const scrolled = () => page.evaluate(() => Math.max(document.querySelector('.list')!.scrollTop, scrollY));
    expect(await scrolled()).toBeGreaterThan(1000);
    // The same hit at the same height.
    const [href, height] = [await link.getAttribute('href'), (await link.boundingBox())!.y];
    await link.press('Enter');
    await expect(page).toHaveURL(/werkbank/);
    await opened(page);
    await page.goBack();
    // The address of the fit gave way to that of the draft, so it is one step.
    await expect(page).toHaveURL(`${app.url}/bibliothek`);
    await expect(rows(page)).toHaveCount(100);
    await expect(page.getByText('128 von 128 Treffern gerechnet.')).toBeVisible();
    const same = page.locator(`.list a[href="${href}"]`);
    await expect.poll(async () => Math.abs((await same.boundingBox())!.y - height)).toBeLessThan(2);
    // A screen reader moves the focus without a key or a press. The list stays there when the values come.
    let answer = () => {};
    const waits = new Promise<void>((go) => (answer = go));
    await page.route('**/sde.dat', async (route) => {
      await waits;
      await route.continue();
    });
    await page.reload();
    await expect.poll(scrolled).toBeGreaterThan(1000);
    const other = rows(page).nth(5).getByRole('link').first();
    await other.evaluate((element) => element.focus());
    await expect(other).toBeInViewport();
    answer();
    await expect(page.getByText('128 von 128 Treffern gerechnet.')).toBeVisible();
    await expect(other).toBeFocused();
    await expect(other).toBeInViewport();
    await page.unroute('**/sde.dat');
    // Another search begins at the top.
    await sortList(page, 'DPS', 'DPS, hoch zuerst');
    await expect(page).toHaveURL(/sort=dps/);
    await expect(rows(page).first()).toContainText('Thorax');
    await expect.poll(() => page.evaluate(() => document.querySelector('.list')!.scrollTop)).toBe(0);
  } finally {
    await sql`delete from library_fit where fingerprint like 'back %'`;
    await sql.end();
  }
});

test('the class narrows the ships, and takes away one of another class', async ({ page, app }) => {
  await page.goto(`${app.url}/bibliothek?schiff=587`);
  await expect(rows(page)).toHaveCount(1);
  await filters(page, 'Schiff und Einsatz');
  await expect(field(page, 'Schiff')).toHaveValue('587');
  await page.keyboard.press('Escape');
  await field(page, 'Schiffsklasse').selectOption('Cruiser');
  await expect(page).toHaveURL(`${app.url}/bibliothek?gruppe=26`);
  await expect(rows(page)).toHaveCount(4);
  await filters(page, 'Schiff und Einsatz');
  await expect(field(page, 'Schiff').getByRole('option', { name: 'Rifter', exact: true })).toHaveCount(0);
  await expect(field(page, 'Schiff').getByRole('option', { name: 'Vexor', exact: true })).toHaveCount(1);
});

test('a row leads to the workbench and to zKillboard, which hears nothing of this page', async ({ page, app }) => {
  await page.goto(`${app.url}/bibliothek?schiff=24698`);
  const row = rows(page).first();
  const link = row.getByRole('link', { name: 'Neuester Verlust dieses Fits bei zKillboard: Drake' });
  await expect(link).toHaveAttribute('href', 'https://zkillboard.com/kill/4003/');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  if (test.info().project.name === 'desktop') await expect(page.getByRole('status')).toContainText('Preise geschätzt');
  await row.getByRole('link', { name: 'Drake', exact: true }).click();
  await opened(page);
  await expect(page.getByRole('region', { name: 'Kernwerte' })).toContainText('Drake');
  await expect(page.getByText(/Aus der Bibliothek: 4-mal verloren, zuletzt am \d\d\.\d\d\.\d{4}, meist gegen NPCs in The Forge\./).first()).toBeAttached();
  // Its address keeps it until it is changed. Then it is the draft.
  await expect(page).toHaveURL(/\/werkbank\?bibliothek=/);
  await page.reload();
  await opened(page);
  expect(await page.evaluate(() => localStorage.getItem('fitsune.draft.neu'))).toBeNull();
  // It has no empty slot.
  await page.getByRole('region', { name: 'Low-Slots', exact: true }).getByRole('button', { name: /^Platz 1 / }).focus();
  await page.keyboard.press('Delete');
  await expect(page).toHaveURL(`${app.url}/werkbank`);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('fitsune.draft.neu'))).toContain('Drake');
  await page.reload();
  await opened(page);
  await expect(page.getByRole('region', { name: 'Kernwerte' })).toContainText('Drake');
});

test('a fit opens beside a draft that waits, and the draft is still there afterwards', async ({ page, app }) => {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill('[Punisher, Mein Werk]');
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await opened(page);
  const draft = () => page.evaluate(() => localStorage.getItem('fitsune.draft.neu'));
  await expect.poll(draft).toContain('Mein Werk');

  await page.goto(`${app.url}/bibliothek?schiff=24698`);
  await rows(page).first().getByRole('link', { name: 'Drake', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Dein Entwurf' })).toContainText('Mein Werk');
  await opened(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await expect(page.getByRole('region', { name: 'Kernwerte' })).toContainText('Drake');
  // As long as the other draft is there, the address keeps the fit.
  await page.waitForTimeout(600);
  await page.reload();
  await opened(page);
  await expect(page.getByRole('region', { name: 'Kernwerte' })).toContainText('Drake');
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await expect(page.getByRole('region', { name: 'Dein Entwurf' })).toContainText('Mein Werk');
  expect(await draft()).toContain('Mein Werk');
  await page.getByRole('button', { name: 'Weiterbauen' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Mein Werk');
});

test('a fit of the library is saved with its origin', async ({ page, app, eve, databaseUrl, login }) => {
  if (!eve.characters.some(({ id }) => id === LIBRARY_PILOT)) eve.characters.push({ ...eve.characters[0]!, id: LIBRARY_PILOT, name: 'Bibi Testpilot', owner: 'owner-bibi' });
  await page.goto(`${app.url}/bibliothek?schiff=587`);
  await rows(page).first().getByRole('link', { name: 'Rifter', exact: true }).click();
  await opened(page);
  // Whoever has to log in to save it finds it as the draft, which keeps where it is from.
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('dialog')).toContainText('Der Entwurf bleibt in diesem Browser.');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('fitsune.draft.neu'))).toContain('Rifter');
  await page.reload();
  await opened(page);
  // Also after the login of a guest.
  await login(page, LIBRARY_PILOT);
  await page.goto(`${app.url}/werkbank`);
  await opened(page);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByRole('dialog', { name: 'Neuen Fit speichern' }).getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  const sql = postgres(databaseUrl, { max: 1 });
  expect((await sql`select origin from fit where id = ${page.url().split('/').at(-1)!}`)[0]).toEqual({ origin: 'library' });
  await sql.end();
});

test('a word in place of a number is refused at its field until it is right', async ({ page, app }) => {
  await page.goto(`${app.url}/bibliothek`);
  await filters(page, 'EHP');
  await field(page, 'EHP von').fill('viel');
  await field(page, 'EHP von').press('Enter');
  await expect(field(page, 'EHP von')).toHaveAccessibleDescription(/kann Fitsune nicht lesen/);
  await expect(field(page, 'EHP von')).toHaveValue('viel');
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Nicht gesucht');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await field(page, 'EHP von').fill('10k');
  await field(page, 'EHP von').press('Enter');
  await expect(page).toHaveURL(`${app.url}/bibliothek?ehp=10000`);
  await expect(rows(page).first()).toBeVisible();
  await expect(page.locator('input[name=ehp]')).toHaveValue('10000');
});

test('refused numbers: a phone unfolds the filters, elsewhere they are named and each is one click away from gone', async ({ page, app }) => {
  if (test.info().project.name === 'desktop') await page.setViewportSize({ width: 1366, height: 650 });
  await page.goto(`${app.url}/bibliothek?dps=x&ehpbis=y&preis=50`);
  if (test.info().project.name === 'phone') await expect(field(page, 'DPS von')).toBeVisible();
  else expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
  await page.getByRole('link', { name: 'DPS ab „x“ wegnehmen' }).click();
  await expect(page).toHaveURL(`${app.url}/bibliothek?preis=50&ehpbis=y`);
  await page.getByRole('link', { name: 'EHP bis „y“ wegnehmen' }).click();
  await expect(rows(page).first()).toBeVisible();
});

test('the Enter key asks once', async ({ page, app }) => {
  await page.goto(`${app.url}/bibliothek`);
  await filters(page, 'EHP');
  const asked: string[] = [];
  page.on('request', (request) => request.url().includes('__data.json') && asked.push(request.url()));
  await field(page, 'EHP von').pressSequentially('10.000');
  await field(page, 'EHP von').press('Enter');
  await expect(page).toHaveURL(`${app.url}/bibliothek?ehp=10000`);
  await page.waitForTimeout(500);
  // The first answer leads to the short form of the address.
  expect(asked.filter((url) => url.includes('10.000'))).toHaveLength(1);
});

test.describe('the heads of the columns', () => {
  test.beforeEach(() => test.skip(test.info().project.name === 'phone'));
  const head = (page: Page, name: string) => page.getByRole('columnheader', { name: new RegExp(`^${name}`) });
  /** What a column shows from top to bottom, as numbers. */
  const values = async (page: Page, column: number) =>
    (await rows(page).locator(`:scope > :nth-child(${column})`).locator('b').allInnerTexts()).map((text) => Number(text.replace(/[^\d,]/g, '').replace(',', '.')) * (text.includes('Mio') ? 1e6 : 1));

  test('one click sorts by a column, the next one the other way round, and the keyboard does the same', async ({ page, app }) => {
    await page.goto(`${app.url}/bibliothek`);
    await expect(head(page, 'Verloren')).toHaveAttribute('aria-sort', 'descending');
    for (const [i, name] of ['DPS', 'EHP', 'Reparatur', 'Tempo'].entries()) {
      await head(page, name).getByRole('link').click();
      await expect(head(page, name)).toHaveAttribute('aria-sort', 'descending');
      const down = await values(page, i + 2);
      expect(down, name).toEqual(down.toSorted((a, b) => b - a));
      await head(page, name).getByRole('link').press('Enter');
      await expect(head(page, name)).toHaveAttribute('aria-sort', 'ascending');
      await expect(head(page, name).getByRole('link')).toBeFocused();
      const up = await values(page, i + 2);
      expect(up, name).toEqual(up.toSorted((a, b) => a - b));
    }
    await expect(page.locator('[aria-sort]')).toHaveCount(1);
    await head(page, 'Preis').getByRole('link').click();
    await expect(head(page, 'Preis')).toHaveAttribute('aria-sort', 'ascending');
    await expect(page).toHaveURL(`${app.url}/bibliothek?sort=price`);
    await shoot(page, 'sortiert');
    await head(page, 'Schiff').getByRole('link').click();
    await expect(page).toHaveURL(`${app.url}/bibliothek?sort=ship`);
    const ships = await rows(page).locator('th .ship > div > a:first-child').allTextContents();
    expect(ships).toEqual(ships.toSorted((a, b) => a.localeCompare(b, 'en')));
    // A guest has no columns that need a pilot, and an address with them does nothing.
    await page.goto(`${app.url}/bibliothek?sort=owned`);
    await expect(head(page, 'Verloren')).toHaveAttribute('aria-sort', 'descending');
    await expect(head(page, 'Bestand')).toHaveCount(0);
  });

  test('a filter opens at its column, by keyboard too, and closes when it is applied', async ({ page, app }) => {
    await page.setViewportSize({ width: 1366, height: 650 });
    await page.goto(`${app.url}/bibliothek`);
    const button = head(page, 'DPS').getByRole('button');
    await button.press('Enter');
    const box = page.getByRole('group', { name: 'DPS' });
    await expect(field(page, 'DPS von')).toBeFocused();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    // Right below its button.
    const [near, at] = [(await box.boundingBox())!, (await button.boundingBox())!];
    expect(Math.abs(near.y - (at.y + at.height))).toBeLessThan(8);
    expect(near.x).toBeLessThan(at.x + at.width);
    expect(near.x + near.width).toBeGreaterThan(at.x);
    await shoot(page, 'filter-offen');
    await page.keyboard.press('Escape');
    await expect(box).toBeHidden();
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(field(page, 'DPS von')).toBeFocused();
    await page.keyboard.type('0,1k');
    await page.keyboard.press('Tab');
    // Leaving a field applies it, and the box stays for the other one.
    await expect(page).toHaveURL(`${app.url}/bibliothek?dps=100`);
    await expect(field(page, 'DPS bis')).toBeFocused();
    await page.keyboard.type('250');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${app.url}/bibliothek?dps=100&dpsbis=250`);
    await expect(box).toBeHidden();
    await expect(head(page, 'DPS').getByRole('button', { name: 'DPS filtern, aktiv' })).toBeFocused();
    const shown = await values(page, 2);
    expect(shown.length).toBeGreaterThan(0);
    for (const dps of shown) expect(dps >= 100 && dps <= 250, `${dps}`).toBe(true);
    // Those at the right edge stay inside the window.
    await head(page, 'Verloren').getByRole('button').click();
    const last = (await page.getByRole('group', { name: 'Verloren' }).boundingBox())!;
    expect(last.x + last.width).toBeLessThanOrEqual(1366);
  });

  test('what is written and not yet applied goes along with a click on a head', async ({ page, app }) => {
    await page.goto(`${app.url}/bibliothek`);
    await filters(page, 'Tempo');
    await field(page, 'Tempo bis (m/s)').fill('500');
    await head(page, 'EHP').getByRole('link').click();
    await expect(page).toHaveURL(`${app.url}/bibliothek?tempobis=500&sort=ehp`);
  });
});

test('active filters are in sight, each goes with one click and all with one', async ({ page, app }) => {
  await page.goto(`${app.url}/bibliothek?einsatz=npc&dps=50&dpsbis=5000&tank=shield&preisab=0,1&sort=-ehp`);
  const active = page.locator('.active').getByRole('listitem');
  await expect(active).toHaveText([/^Einsatz gegen NPCs/, /^DPS 50 bis 5\.000/, /^Preis ab 0,1 Mio\. ISK/, /^Tank Schild/, 'Alle Filter weg']);
  await shoot(page, 'filter-aktiv');
  if (test.info().project.name === 'phone') {
    await filters(page);
    await shoot(page, 'filter-offen');
  }
  // The focus goes on with the next one.
  await page.getByRole('link', { name: 'DPS 50 bis 5.000 wegnehmen' }).press('Enter');
  await expect(page.getByRole('link', { name: 'Preis ab 0,1 Mio. ISK wegnehmen' })).toBeFocused();
  await expect(page).toHaveURL(`${app.url}/bibliothek?einsatz=npc&tank=shield&preisab=0%2C1&sort=-ehp`);
  const next = test.info().project.name === 'phone' ? page.getByRole('region', { name: 'Treffer' }) : page.getByRole('columnheader', { name: /^EHP/ }).getByRole('link');
  await page.getByRole('link', { name: 'Tank Schild wegnehmen' }).press('Enter');
  await expect(page).toHaveURL(`${app.url}/bibliothek?einsatz=npc&preisab=0%2C1&sort=-ehp`);
  await expect(next).toBeFocused();
  await page.getByRole('link', { name: 'Alle Filter weg' }).press('Enter');
  await expect(page).toHaveURL(`${app.url}/bibliothek?sort=-ehp`);
  await expect(next).toBeFocused();
  await expect(active).toHaveCount(0);
  await expect(rows(page)).toHaveCount(8);
  await page.goto(`${app.url}/bibliothek?dps=500&dpsbis=300`);
  await expect(page.getByRole('status')).toContainText('Bei DPS ist „von“ größer als „bis“.');
});

test('a shown value as „von“ and „bis“ finds the fit that shows it', async ({ page, app }) => {
  await page.goto(`${app.url}/bibliothek`);
  await expect(rows(page)).toHaveCount(8);
  const all = await rows(page).evaluateAll((lines) => lines.map((line) => [...line.querySelectorAll('td')].flatMap((cell) => cell.querySelector('b')?.textContent ?? []).slice(0, 5)));
  const ships = await rows(page).locator('.ship > div > a:first-child').allTextContents();
  for (const [i, [dps, ehp, repair, speed, price]] of all.entries()) {
    const millions = price!.includes('Mio') ? price!.split('\u00a0')[0]! : String(Number(price!.replaceAll('.', '')) / 1e6).replace('.', ',');
    const query = new URLSearchParams({ dps: dps!, dpsbis: dps!, ehp: ehp!, ehpbis: ehp!, rep: repair!, repbis: repair!, tempo: speed!, tempobis: speed!, preisab: millions, preis: millions });
    await page.goto(`${app.url}/bibliothek?${query}`);
    await expect(rows(page).locator('.ship > div > a:first-child'), `${query}`).toHaveText([ships[i]!]);
  }
});

test('accessible, no wider than the window, and every target is large enough', async ({ page, app }) => {
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  for (const width of [360, 768, 1100, 1366, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    for (const query of ['', '?dps=999999']) {
      await page.goto(`${app.url}/bibliothek${query}`);
      await filters(page);
      await page.getByText('Was die Angaben bedeuten').click();
      expect((await new AxeBuilder({ page }).analyze()).violations, `${width}${query}`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}`).toBe(true);
      for (const target of await page.locator('form[role=search] :is(select, input, button), .says a, .says summary, thead :is(a, button)').filter({ visible: true }).all()) expect.soft((await target.boundingBox())!.height, `${width}: ${await target.innerText()}`).toBeGreaterThanOrEqual(44);
      for (const target of await page.locator('tbody a').all()) expect.soft((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  }
  expect(problems).toEqual([]);
});

test('with the keyboard: a filter, then the first fit', async ({ page, app }) => {
  await page.goto(`${app.url}/bibliothek`);
  await filters(page, 'Preis');
  await field(page, 'Preis bis (Mio. ISK)').focus();
  await page.keyboard.type('2,5');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/preis=2%2C5$/);
  await expect(page.locator('input[name=preis]:focus, [popovertarget=filter-price]:focus')).toHaveCount(1);
  await expect(page.getByRole('status')).toContainText(/Fits?\./);
  await rows(page).first().getByRole('link').first().focus();
  await page.keyboard.press('Enter');
  await opened(page);
});

for (const [width, height, hits] of [[1920, 950, 8], [1366, 650, 5]] as const) {
  test(`at ${width} x ${height} filters and hits are in sight, and the page does not scroll`, async ({ page, app, eve, databaseUrl, login }) => {
    test.skip(test.info().project.name === 'phone');
    // More rows than any window has.
    const sql = postgres(databaseUrl, { max: 1 });
    await sql`insert into library_fit (fingerprint, ship_type_id, esf, parts, levels, dps, ehp, repair, speed, cap_stable, tank, fits_all5, mutated, build, seen, last_seen)
      select 'more ' || i, 24698, '%esf/1', '[]', '{}', i, 1234567, 1234, 12345, false, 'shield', false, true, 1, 1, current_date from generate_series(1, 60) i on conflict do nothing`;
    await sql`insert into library_sighting (fit_id, source, ref, day, activity) select id, 'killmail', '1', current_date, 'npc' from library_fit where fingerprint like 'more %' on conflict do nothing`;
    try {
      if (!eve.characters.some(({ id }) => id === LIBRARY_PILOT)) eve.characters.push({ ...eve.characters[0]!, id: LIBRARY_PILOT, name: 'Bibi Testpilot', owner: 'owner-bibi' });
      await page.setViewportSize({ width, height });
      await login(page, LIBRARY_PILOT);
      await page.goto(`${app.url}/bibliothek`);
      await expect(rows(page)).toHaveCount(50);
      expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
      const fields = page.locator('form[role=search] :is(select, input, button)').filter({ visible: true });
      await expect(fields).toHaveCount(5);
      expect(await visible(fields)).toBe(await fields.count());
      expect(await visible(page.locator('nav a, header button'))).toBe(await page.locator('nav a, header button').count());
      expect(await visible(rows(page))).toBeGreaterThanOrEqual(hits);
      // The last one is reached by scrolling the list alone, and the names of the columns stay.
      await rows(page).last().getByRole('link').first().focus();
      expect(await page.evaluate(() => scrollY)).toBe(0);
      expect(await visible(page.locator('thead th'))).toBe(10);
    } finally {
      await sql`delete from library_fit where fingerprint like 'more %'`;
      await sql.end();
    }
  });
}

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('the days are chosen, loaded and kept current with buttons', async ({ page, app, eve, databaseUrl, login }) => {
    if (!eve.characters.some(({ id }) => id === LIBRARY_PILOT)) eve.characters.push({ ...eve.characters[0]!, id: LIBRARY_PILOT, name: 'Bibi Testpilot', owner: 'owner-bibi' });
    const sql = postgres(databaseUrl, { max: 1 });
    const state = async () => (await sql`select keeps, wanted_from is not null as wanted from library_archive`)[0];
    try {
      await login(page, LIBRARY_PILOT);
      await page.goto(`${app.url}/bibliothek?schiff=587`);
      await page.getByRole('link', { name: '7 Tage' }).click();
      await page.getByRole('button', { name: 'Fehlende Tage laden' }).click();
      await expect(page).toHaveURL(`${app.url}/bibliothek?tage=7&schiff=587`);
      expect(await state()).toEqual({ keeps: true, wanted: true });
      await page.getByRole('button', { name: 'Anhalten' }).click();
      await page.getByLabel('Laufend aktuell halten').uncheck();
      await page.getByRole('button', { name: 'Übernehmen' }).click();
      await expect(page).toHaveURL(`${app.url}/bibliothek?tage=7&schiff=587`);
      expect(await state()).toEqual({ keeps: false, wanted: false });
      await filters(page, 'Schiff und Einsatz');
      await field(page, 'Einsatz').selectOption('gegen NPCs');
      await page.getByRole('button', { name: 'Suchen' }).click();
      await expect(page).toHaveURL(`${app.url}/bibliothek?tage=7&schiff=587&einsatz=npc`);
    } finally {
      await sql`update library_archive set keeps = true, wanted_from = null`;
      await sql.end();
    }
  });

  test('the search works with its button', async ({ page, app }) => {
    await page.goto(`${app.url}/bibliothek`);
    await expect(rows(page)).toHaveCount(8);
    await sortList(page, 'Preis', 'Preis, günstig zuerst');
    if (test.info().project.name === 'phone') await page.getByRole('button', { name: 'Suchen' }).click();
    await expect(page).toHaveURL(`${app.url}/bibliothek?sort=price`);
    await filters(page, 'EHP');
    await field(page, 'EHP bis').fill('1000k');
    await field(page, 'EHP bis').press('Enter');
    await expect(page).toHaveURL(`${app.url}/bibliothek?ehpbis=1000000&sort=price`);
    await page.getByRole('link', { name: 'EHP bis 1.000.000 wegnehmen' }).click();
    await filters(page, 'Schiff und Einsatz');
    await field(page, 'Einsatz').selectOption('gegen Spieler');
    await page.getByRole('button', { name: 'Suchen' }).click();
    await expect(page).toHaveURL(`${app.url}/bibliothek?einsatz=pvp&sort=price`);
    await expect(rows(page)).toHaveCount(4);
    await expect(rows(page).first()).toContainText('gegen Spieler in The Forge');
    await page.goto(`${app.url}/bibliothek?schiff=24698`);
    await rows(page).first().getByRole('link', { name: 'Drake', exact: true }).click();
    // The fit stands there as text.
    await expect(page.locator('pre')).toContainText('Drake "');
    await expect(page.locator('pre')).toContainText('Damage Control II');
  });
});
