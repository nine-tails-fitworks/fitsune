import { randomInt } from 'node:crypto';
import type { Browser, Page } from '@playwright/test';
import postgres from 'postgres';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { FLYABLE } from '../helpers.ts';
import { ADDRESS_HEADER } from '../server/harness.ts';
import { changeFit, expect, openCards, test, tool } from './server.ts';

/** A corporation of its own: other specs change those of the fake EVE. */
const [CORP, OTHER_CORP] = [98000701, 98000003];
const PILOTS = { director: [90000751, 'Dirk Testpilot'], manager: [90000752, 'Moni Testpilot'], fc: [90000753, 'Falk Testpilot'], able: [90000754, 'Jana Testpilot'], unable: [90000755, 'Nils Testpilot'], ceo: [90000756, 'Celia Testpilot'] } as const;
type Who = keyof typeof PILOTS;
const DOCTRINE = 'Freitagsdoktrin';

let sql: postgres.Sql;
test.beforeAll(({ eve, databaseUrl }) => {
  sql = postgres(databaseUrl, { max: 1, types: { bigint: { to: 20, from: [20], serialize: String, parse: Number } } }) as unknown as postgres.Sql;
  eve.corporations.push({ id: CORP, name: 'Reisecorp', ticker: 'REISE', ceo: PILOTS.ceo[0] });
  for (const [who, [id, name]] of Object.entries(PILOTS)) eve.characters.push({ ...eve.characters[0]!, id, name, owner: `owner-${id}`, corporation: CORP, director: who === 'director', fittings: [] });
});
test.afterAll(() => sql?.end());

const ids = Object.values(PILOTS).map(([id]) => id as number);
/** As if everything EVE has said about these pilots had been said earlier. */
async function later(by: string) {
  await sql`update character set affiliation_checked_at = affiliation_checked_at - ${by}::interval, corporation_since = corporation_since - ${by}::interval, owner_confirmed_at = owner_confirmed_at - ${by}::interval where id = any(${ids})`;
  await sql`update character_data set expires_at = expires_at - ${by}::interval, fetched_at = fetched_at - ${by}::interval,
    data = case when data->>'since' is null then data else jsonb_build_object('since', (data->>'since')::timestamptz - ${by}::interval) end where character_id = any(${ids}) and kind = 'director'`;
  await sql`update eve_group set checked_at = checked_at - ${by}::interval`;
}
const corp = (page: Page) => page.locator('.card').filter({ has: page.getByRole('heading', { name: /^Reisecorp/ }) });
const status = (page: Page) => page.getByRole('status').first();
const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name }).click();

test('a corporation from its empty room to a doctrine without a name', async ({ app, eve, browser, login }, { project }) => {
  test.skip(project.name === 'phone', 'The same steps. The pages of each have their own tests at 360 px.');
  test.setTimeout(300_000);
  const pages = Object.fromEntries(await Promise.all((Object.keys(PILOTS) as Who[]).map(async (who) => [who, await player(browser)]))) as Record<Who, Page>;
  const { director, manager, fc, able, unable, ceo } = pages;
  const name = (who: Who) => PILOTS[who][1];
  let [room, doctrine, copy] = ['', '', ''];

  await test.step('six players sign in, each with an account of their own', async () => {
    for (const who of Object.keys(PILOTS) as Who[]) await login(pages[who], PILOTS[who][0]);
    expect(await sql`select distinct account_id from character where id = any(${ids})`).toHaveLength(6);
  });

  await test.step('a director opens the room, and nobody else can, also not a director whom EVE has named only now', async () => {
    await director.goto(`${app.url}/gruppen`);
    await expect(async () => {
      await director.reload();
      await expect(corp(director)).toContainText(`Ob ${name('director')} Direktor ist, prüft Fitsune noch.`, { timeout: 500 });
    }).toPass({ timeout: 20_000 });
    await expect(director.getByRole('button', { name: /^Gruppe öffnen/ })).toHaveCount(0);
    await fc.goto(`${app.url}/gruppen`);
    await expect(corp(fc)).toContainText('Der CEO oder ein Direktor kann sie öffnen.');
    await expect(fc.getByRole('button', { name: /^Gruppe öffnen/ })).toHaveCount(0);
    await later('2 hours');
    await expect(async () => {
      await director.reload();
      await director.getByRole('button', { name: /^Gruppe öffnen mit Dirk/ }).click({ timeout: 500 });
    }).toPass({ timeout: 20_000 });
    await director.waitForURL(/\/gruppen\/[0-9a-f-]{36}$/);
    room = director.url();
  });

  await test.step('the others take part with their first visit, and four show nothing of what they can fly', async () => {
    for (const who of ['manager', 'fc', 'able', 'unable', 'ceo'] as const) {
      // Everybody of the corporation reads it already.
      expect((await pages[who].goto(room))!.status(), who).toBe(200);
      await pages[who].goto(`${app.url}/gruppen`);
      await expect(corp(pages[who]).getByRole('button', { name: /^Verlassen/ })).toBeVisible();
    }
    for (const one of [manager, fc, ceo, director]) {
      await one.goto(`${room}?freigaben`);
      const fly = one.getByRole('switch', { name: /^„Kann ich fliegen“ zeigen/ });
      await fly.click();
      await expect(fly).toHaveAttribute('aria-checked', 'false');
    }
    await director.goto(room);
  });

  await test.step('the director appoints an FC and a manager', async () => {
    await director.reload();
    await expect(director.getByRole('heading', { name: 'Mitglieder (6)' })).toBeVisible();
    await openCards(director);
    await press(director, /^FC ernennen ?: Falk/);
    await expect(director.getByRole('button', { name: /^FC abberufen ?: Falk/ })).toBeVisible();
    await press(director, /^Manager ernennen ?: Moni/);
    await expect(director.getByRole('button', { name: /^Manager abberufen ?: Moni/ })).toBeVisible();
  });

  await test.step('the FC makes a draft of two fits with a tag, which no member sees', async () => {
    for (const fit of ['Erste Wahl', 'Zweite Wahl']) await store(fc, app.url, FLYABLE.replace(/^\[Rifter, .*\]/, `[Rifter, ${fit}]`), 'Freitag');
    await fc.goto(room);
    await fc.getByRole('textbox', { name: 'Neue Doktrin' }).fill(DOCTRINE);
    await press(fc, 'Anlegen');
    await fc.waitForURL(/\/bearbeiten$/);
    doctrine = fc.url().replace('/bearbeiten', '');
    await fc.getByRole('combobox', { name: 'Alle mit dem Tag' }).selectOption('Freitag');
    await press(fc, 'Dazunehmen');
    await expect(status(fc)).toContainText('2 Fits sind dazugekommen.');
    // What is typed before the scripts are there is written over.
    await fc.waitForLoadState('networkidle');
    await fc.getByRole('textbox', { name: 'Anzahl in Position 1, höchstens 256' }).fill('5');
    await press(fc, 'Entwurf speichern');
    await expect(status(fc)).toContainText('Der Entwurf ist gespeichert.');
    await expect(fc.getByRole('button', { name: 'Speichern und veröffentlichen' })).toHaveCount(0);
    await able.goto(room);
    await expect(able.getByText(DOCTRINE)).toHaveCount(0);
    expect((await able.goto(doctrine))!.status()).toBe(404);
  });

  await test.step('the manager publishes it', async () => {
    await manager.goto(`${doctrine}/bearbeiten`);
    await press(manager, 'Speichern und veröffentlichen');
    await expect(status(manager)).toContainText('Version 1 ist veröffentlicht.');
  });

  await test.step('two members see what they can fly, and both show it without doing anything', async () => {
    const { sde } = initEngineFromFiles();
    await expect.poll(async () => (await sql`select from character_data where character_id = any(${[PILOTS.able[0], PILOTS.unable[0]]}) and kind = 'skills'`).length, { timeout: 20_000 }).toBe(2);
    for (const [who, skills] of [['able', allSkills(sde, 5)], ['unable', {}]] as const) {
      await sql`update character_data set data = ${sql.json(skills)}, expires_at = now() + interval '1 hour' where character_id = ${PILOTS[who][0]} and kind = 'skills'`;
    }
    await able.goto(doctrine);
    await expect(able.locator('details.fit').first()).toContainText('kannst du fliegen', { timeout: 60_000 });
    await expect(able.getByRole('region', { name: 'Wer kann das fliegen' })).toHaveCount(0);
    // Both ways into the fittings remember where the fit is from, also after a reload.
    const origin = async () => (await sql`select origin from fit where id = ${able.url().split('/').at(-1)!}`)[0]!.origin;
    await able.locator('details.fit summary').first().click();
    await able.getByRole('button', { name: /^In die Fittings kopieren/ }).click();
    await able.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    expect(await origin()).toBe('doctrine');
    copy = able.url();
    await able.goto(doctrine);
    await able.locator('details.fit summary').first().click();
    await able.getByRole('link', { name: /^In der Werkbank öffnen/ }).first().click();
    await expect(able.getByRole('region', { name: 'Kernwerte' }).getByRole('button', { name: /^DPS/ })).toBeVisible({ timeout: 30_000 });
    await changeFit(able);
    await expect.poll(() => able.evaluate(() => localStorage.getItem('fitsune.draft.neu')), { timeout: 20_000 }).toContain('doctrine');
    await able.reload();
    await able.getByRole('button', { name: 'Speichern', exact: true }).click();
    await able.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
    await able.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    expect(await origin()).toBe('doctrine');
    await unable.goto(doctrine);
    await expect(unable.locator('details.fit').first()).toContainText(/Skills? feh/, { timeout: 60_000 });
    await fc.goto(doctrine);
    for (const page of [able, unable]) {
      await page.goto(`${room}?freigaben`);
      await expect(page.getByRole('switch', { name: /^„Kann ich fliegen“ zeigen/ })).toHaveAttribute('aria-checked', 'true');
    }
  });

  await test.step('the FC sees yes and no, and nothing after it is switched off', async () => {
    await fc.reload();
    const overview = fc.getByRole('region', { name: 'Wer kann das fliegen' });
    await expect(overview).toContainText('1 von 2 kann das fliegen', { timeout: 60_000 });
    await overview.locator('li summary').first().click();
    await expect(overview.getByRole('row', { name: 'Jana Testpilot ja nicht freigegeben' }).first()).toBeVisible();
    await expect(overview.getByRole('row', { name: 'Nils Testpilot nein nicht freigegeben' }).first()).toBeVisible();
    await expect(overview).not.toContainText(/Moni|Dirk|Celia/);
    await unable.getByRole('switch', { name: /^„Kann ich fliegen“ zeigen/ }).click();
    await expect(status(unable)).toContainText('Die Antworten dazu sind gelöscht.');
    await fc.reload();
    await expect(overview).toContainText('1 von 1 kann das fliegen');
    await expect(overview).not.toContainText('Nils');
  });

  await test.step('the FC looks at it as a fleet', async () => {
    await fc.getByRole('link', { name: 'Flotte ansehen' }).click();
    await expect(fc.getByText('6 Schiffe, 2 verschiedene Fits')).toBeVisible({ timeout: 30_000 });
  });

  await test.step('a copy from the doctrine goes on by link, says nothing about the doctrine, and ends', async () => {
    await able.goto(copy);
    const fit = (await able.getByRole('heading', { level: 1 }).textContent())!;
    await tool(able, 'Link zum Teilen');
    await press(able, 'Link erstellen');
    const link = await able.getByLabel(/^Neuer Link/).inputValue();
    const guest = await player(browser);
    for (const path of [link, link.replace('/teilen/', '/werkbank?teilen=')]) {
      const response = (await guest.goto(path))!;
      expect(response.status()).toBe(200);
      expect(await response.text()).not.toMatch(new RegExp(`${DOCTRINE}|Reisecorp|Jana|Falk|doctrine:"|"doctrine"`));
      await expect(guest.getByRole('heading', { level: 1, name: fit })).toBeVisible({ timeout: 30_000 });
    }
    // For the guest it is a fit from a link, not one of a doctrine.
    await changeFit(guest);
    await expect.poll(() => guest.evaluate(() => localStorage.getItem('fitsune.draft.neu'))).toContain(fit);
    expect(await guest.evaluate(() => localStorage.getItem('fitsune.draft.neu'))).not.toContain('doctrine');
    await able.getByRole('dialog').getByRole('button', { name: 'Beenden' }).click();
    await expect(able.getByRole('dialog').getByRole('alert')).toContainText('Der Link ist beendet');
    for (const path of [link, link.replace('/teilen/', '/werkbank?teilen=')]) expect((await guest.goto(path))!.status()).toBe(404);
    await guest.context().close();
  });

  await test.step('the director moves to another corporation, and everything is 404', async () => {
    const [fit] = await sql`select doctrine_fit.id from doctrine_fit join doctrine_version on doctrine_version.id = version_id where doctrine_id = ${doctrine.split('/').at(-1)!} and number = 1`;
    const paths = [room, `${room}?freigaben`, doctrine, `${doctrine}/bearbeiten`, `${doctrine}/text`, `${doctrine}/stand`, `${app.url}/werkbank?doktrin=${fit!.id}`, `${app.url}/flotte?doktrin=${doctrine.split('/').at(-1)}`];
    const answers = async (page: Page) => Promise.all(paths.map(async (path) => (await page.request.get(path)).status()));
    expect(await answers(director)).toEqual(paths.map(() => 200));
    eve.move(PILOTS.director[0], OTHER_CORP);
    // EVE says it at most an hour later, and until then Fitsune does not ask again.
    await later('61 minutes');
    await director.goto(`${app.url}/gruppen`);
    await expect(async () => {
      await director.reload();
      await expect(director.getByText('Dirk Testpilot ist nicht mehr in Reisecorp (Corp).')).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 20_000 });
    expect(await answers(director)).toEqual(paths.map(() => 404));
    expect((await manager.goto(doctrine))!.status()).toBe(200);
  });

  await test.step('the FC deletes the account, and the doctrine stays without a name', async () => {
    await fc.goto(`${app.url}/konto`);
    await fc.getByLabel(/^Tippe zur Bestätigung/).fill(name('fc'));
    await press(fc, 'Konto endgültig löschen');
    await expect.poll(async () => (await sql`select from character where id = ${PILOTS.fc[0]}`).length).toBe(0);
    await manager.goto(doctrine);
    await expect(manager.getByRole('heading', { level: 1, name: DOCTRINE })).toBeVisible();
    await expect(manager.locator('details.fit')).toHaveCount(2);
    // The CEO has not used any right until now, and leads all the same.
    await ceo.goto(room);
    await openCards(ceo);
    await expect(ceo.getByRole('region', { name: 'Einträge' })).toContainText('hat (Charakter entfernt) zum FC ernannt');
    for (const page of [manager, ceo]) for (const path of [room, doctrine]) {
      await page.goto(path);
      expect(await page.content(), path).not.toContain('Falk');
    }
  });
  await Promise.all(Object.values(pages).map((page) => page.context().close()));
});

/** A computer of its own, with an address of its own. */
async function player(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ extraHTTPHeaders: { [ADDRESS_HEADER]: Array.from({ length: 4 }, () => randomInt(1, 224)).join('.') } });
  await context.route('https://images.evetech.net/**', (route) => route.abort());
  return context.newPage();
}

/** Stores a fit with a tag, like the forms of the fittings do. */
async function store(page: Page, url: string, text: string, tags: string) {
  await page.goto(`${url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await press(page, 'Speichern');
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(async (tags) => {
    const name = document.querySelector('h1')!.textContent!;
    await fetch('?/details', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ name, note: '', tags }) });
  }, tags);
}
