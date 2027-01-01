import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { LEGAL } from '../../src/lib/legal.ts';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import type { FakeEve } from '../../tools/fake-eve/server.ts';
import { BUILD } from '../server/game-data.ts';
import { expect, openMenu, test, withoutDraft } from './server.ts';

// What has to be in sight at once, at the usual sizes of a browser window.
const HURRICANE = `${readReferenceFits().find(({ name }) => name === 'projectile-long-hurricane')!.text.trim()}\n\n\nHobgoblin II x5`;
const costs = (page: Page) => region(page, /^Kosten in /);
const FULL_SCREEN = { width: 1920, height: 950 };
const LAPTOPS = [{ width: 1536, height: 730 }, { width: 1366, height: 650 }, { width: 1600, height: 770 }, { width: 1745, height: 865 }];
const PANELS = ['Werte', 'Munition', 'Ziel', 'Kosten', 'Laderäume', 'Pilot'] as const;
const LAYOUT_PILOT = 90000021;
const TABS_PILOT = 90000027;

// The sizes are part of what is tested here.
test.skip(({ viewport }) => viewport!.width < 700);

const region = (page: Page, name: string | RegExp) => page.getByRole('region', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) });
const seats = (page: Page) => page.locator('.ring li:not(.out) > .place');
const place = (page: Page, rack: string, at: number) => region(page, rack).getByRole('button', { name: new RegExp(`^Platz ${at} `) });

/** The line at the lower edge of every window. */
const FOOT = 24;

/** Completely in the first window, without scrolling, and not below the line. */
async function inside(part: Locator, name: string) {
  const { width, height } = part.page().viewportSize()!;
  const box = await part.boundingBox();
  expect.soft(box, name).not.toBeNull();
  if (!box) return;
  expect.soft(box.x, `${name}: left`).toBeGreaterThanOrEqual(0);
  expect.soft(box.y, `${name}: top`).toBeGreaterThanOrEqual(0);
  expect.soft(box.x + box.width, `${name}: right`).toBeLessThanOrEqual(width);
  expect.soft(box.y + box.height, `${name}: bottom`).toBeLessThanOrEqual(height - FOOT);
}
const extra = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
const accessible = async (page: Page, name: string) => {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
};

async function open(page: Page, app: { url: string }, text = HURRICANE) {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
}
/** What is in sight at every size with the ring. */
async function always(page: Page) {
  await inside(page.getByRole('heading', { level: 1 }), 'name');
  const core = region(page, 'Kernwerte');
  for (const value of ['DPS', 'EHP', 'Reparatur', 'Capacitor']) await inside(core.getByRole('button', { name: new RegExp(`^${value}:`) }), value);
  for (const free of ['CPU', 'Powergrid', 'Kalibrierung']) await inside(page.getByRole('button', { name: new RegExp(`^${free}: .* frei von `) }), free);
  await expect(seats(page)).toHaveCount(20);
  for (const [i, seat] of (await seats(page).all()).entries()) {
    await inside(seat, `slot ${i}`);
    const { width, height } = (await seat.boundingBox())!;
    expect.soft(Math.min(width, height), `slot ${i}`).toBeGreaterThanOrEqual(44);
  }
  const sign = page.getByRole('button', { name: /^Kosten [\d.]/ });
  await expect(sign).toHaveAttribute('title', /^Kosten in Jita: [\d.,]+(\sMio\.)? ISK, alle Teile verfügbar$/);
  await inside(sign, 'costs');
  for (const name of ['Rückgängig', 'Wiederholen', 'Speichern']) await inside(page.getByRole('button', { name }), name);
}

test.beforeEach(async ({ page }) => {
  await withoutDraft(page);
});

test('in a full screen window the whole workbench is in sight', async ({ page, app }) => {
  await page.setViewportSize(FULL_SCREEN);
  await open(page, app);
  await always(page);
  const [ammo, damage] = [region(page, /^Munition/), region(page, 'Schaden gegen ein Ziel')];
  await inside(damage.getByRole('img'), 'curve');
  // With the fields of an own target the curve is what the panel scrolls to.
  await page.getByRole('combobox', { name: 'Ziel', exact: true }).selectOption('Eigene Werte');
  await expect(ammo.getByRole('listitem')).toHaveCount(9);
  for (const [i, sort] of (await ammo.getByRole('listitem').all()).entries()) await inside(sort, `ammunition ${i}`);
  await inside(ammo.getByRole('button', { name: 'Munition entladen' }), 'unload');
  for (const field of ['Signatur in m', 'Exp in %', 'Abstand in km']) await inside(damage.getByRole('textbox', { name: field }), field);
  await inside(damage.getByRole('slider', { name: 'Abstand' }), 'distance');
  await inside(damage.locator('.arrives'), 'what arrives');
  for (const name of ['Skills', 'Implantate']) await inside(page.getByRole('combobox', { name }), name);
  await inside(region(page, 'Drohnen'), 'drones');
  for (const group of await page.locator('.values h3').all()) await inside(group, await group.innerText());
  await inside(costs(page).getByRole('group', { name: 'Handelsplatz wählen und vergleichen' }), 'trade hubs');
  await expect(page.getByRole('tab')).toHaveCount(0);
  expect(await extra(page)).toBeLessThanOrEqual(0);
});

for (const size of LAPTOPS) {
  test(`at ${size.width} x ${size.height} ring and one panel are in sight, the others one click away`, async ({ page, app }) => {
    await page.setViewportSize(size);
    await open(page, app);
    await always(page);
    await expect(page.getByRole('tab')).toHaveText(PANELS.map((name) => new RegExp(`^${name}`)));
    for (const [name, part] of [
      ['Munition', region(page, /^Munition/).getByRole('button', { name: 'Munition entladen' })],
      ['Ziel', region(page, 'Schaden gegen ein Ziel').locator('.arrives')],
      ['Kosten', costs(page).getByRole('listitem').nth(2)],
      ['Werte', page.locator('.values h3').last()],
      ['Laderäume', region(page, 'Drohnen')],
      ['Pilot', page.getByRole('combobox', { name: 'Skills' })],
    ] as const) {
      await tab(page, name).click();
      await inside(tab(page, name), name);
      await inside(part, `${name}: its part`);
      await expect(page.getByRole('tabpanel')).toHaveCount(1);
      await expect(page.getByRole('tabpanel', { name: new RegExp(`^${name}`) })).toBeVisible();
      await accessible(page, name);
    }
  });
}

test('the ship is never cut, whatever the fit is called', async ({ page, app }) => {
  const ship = region(page, 'Kernwerte').getByText('Hurricane', { exact: true });
  for (const name of ['Neu', 'Artillerie gegen Schlachtschiffe mit sehr viel Abstand und noch mehr Geduld']) {
    for (const size of [FULL_SCREEN, ...LAPTOPS, { width: 800, height: 900 }]) {
      await page.setViewportSize(size);
      await open(page, app, `[Hurricane, ${name}]`);
      await inside(ship, `${name} at ${size.width}`);
      expect.soft(await ship.evaluate((p) => p.scrollWidth <= p.clientWidth), `${name} at ${size.width}`).toBe(true);
    }
  }
  await accessible(page, 'long name');
  // On a phone only the longest give way, and the largest numbers do not run into each other.
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, app, '[Avatar, Artillerie gegen Schlachtschiffe mit sehr viel Abstand]');
  const avatar = region(page, 'Kernwerte').getByText('Avatar', { exact: true });
  expect(await avatar.evaluate((p) => p.scrollWidth <= p.clientWidth)).toBe(true);
  const [ehp, repair] = await Promise.all(['EHP', 'Reparatur'].map((name) => region(page, 'Kernwerte').getByRole('button', { name: new RegExp(`^${name}:`) }).boundingBox()));
  expect(ehp!.x + ehp!.width + 8).toBeLessThanOrEqual(repair!.x);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('with a draft and a large ship the head has room for the ship, the costs and all buttons', async ({ page, app, eve, login }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  const url = await openStored(page, app, eve, login, '[Megathron Federate Issue, Artillerie gegen Schlachtschiffe mit sehr viel Abstand]\n\n\n425mm Railgun II, Spike L');
  await openMenu(place(page, 'High-Slots', 1));
  await page.getByRole('dialog').getByRole('button', { name: 'Entfernen' }).click();
  await expect(page.locator('.note')).toHaveText(/Entwurf von heute/);
  await page.goto(url);
  const ship = region(page, 'Kernwerte').getByText('Megathron Federate Issue', { exact: true });
  const parts = [ship, ...(await region(page, 'Kernwerte').getByRole('button').all()), page.getByRole('button', { name: 'Entwurf verwerfen' }), page.getByRole('button', { name: 'Werkbank schließen' })];
  await expect(page.getByRole('button', { name: 'Entwurf verwerfen' })).toBeVisible();
  for (const width of [760, 1000, 1199, 1200, 1366, 1600, 1799, 1800, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    expect.soft(await ship.evaluate((p) => p.scrollWidth - p.clientWidth), `ship at ${width}`).toBeLessThanOrEqual(0);
    if (width === 1000) await page.screenshot({ path: 'test-results/ship.png' });
    for (const [i, part] of parts.entries()) await inside(part, `${i} at ${width}`);
    // One label does not run into the next.
    const labels = await page.locator('.core dt, .core .sign .name').evaluateAll((all) => all.filter((one) => getComputedStyle(one).clipPath === 'none' && getComputedStyle(one).display !== 'none').map((one) => [one.getBoundingClientRect().left, one.getBoundingClientRect().right] as const));
    expect(labels.length).toBeGreaterThanOrEqual(3);
    for (const [i, [left]] of labels.entries()) if (i) expect.soft(left, `label ${i} at ${width}`).toBeGreaterThanOrEqual(labels[i - 1]![1]);
    await expect(ship).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveAttribute('title', /sehr viel Abstand$/);
  }
});

test('the names of the tabs are whole words in one row', async ({ page, app }) => {
  await open(page, app);
  for (const width of [1024, 1100, 1199, 1200, 1280, 1366, 1500, 1799]) {
    for (const height of [720, 950]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(100);
      const tabs = await page.getByRole('tab').evaluateAll((all) => all.map((one) => {
        const words = document.createRange();
        words.selectNodeContents(one);
        return { name: one.textContent!.trim(), top: Math.round(one.getBoundingClientRect().top), lines: new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size, right: one.getBoundingClientRect().right, cut: one.scrollWidth > one.clientWidth };
      }));
      expect(tabs.length).toBe(6);
      expect.soft(new Set(tabs.map(({ top }) => top)).size, `rows at ${width}x${height}`).toBe(1);
      expect.soft(tabs.filter(({ lines, cut, right }) => lines > 1 || cut || right > width), `${width}x${height}`).toEqual([]);
    }
  }
});

test('the tabs are used with the keyboard and remembered', async ({ page, app }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  await open(page, app);
  await tab(page, 'Werte').focus();
  for (const [key, name] of [['ArrowRight', 'Munition'], ['End', 'Pilot'], ['ArrowRight', 'Werte'], ['ArrowLeft', 'Pilot'], ['Home', 'Werte'], ['ArrowRight', 'Munition'], ['ArrowRight', 'Ziel']] as const) {
    await page.keyboard.press(key);
    await expect(tab(page, name), key).toBeFocused();
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
  }
  // One stop for all of them, and then what is in the panel: first its help.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Was das Diagramm zeigt' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('combobox', { name: 'Ziel', exact: true })).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem('fitsune.panel'))).toBe('target');
  await open(page, app);
  await expect(tab(page, 'Ziel')).toHaveAttribute('aria-selected', 'true');
});

test('no tab hides what has changed or what does not fit', async ({ page, app }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  await open(page, app, '[Vexor, zu viel]\n\n\n650mm Artillery Cannon II, EMP M\n\n\nHammerhead II x5');
  // The menu of a module leads to its ammunition, undo to the place that has changed.
  await tab(page, 'Laderäume').click();
  await region(page, 'Drohnen').getByRole('button', { name: /Hammerhead II/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Entfernen' }).click();
  await openMenu(place(page, 'High-Slots', 1));
  await page.getByRole('dialog').getByRole('button', { name: 'Munition wählen' }).click();
  await expect(tab(page, 'Munition')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: /^Munition für High-Slot \d: / })).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(region(page, 'Drohnen').getByRole('button', { name: /Hammerhead II/ })).toBeFocused();
  // Only what somebody has chosen is remembered.
  expect(await page.evaluate(() => localStorage.getItem('fitsune.panel'))).toBe('holds');

  await page.getByRole('button', { name: 'Drohne hinzufügen' }).click();
  await page.keyboard.type('ogre ii');
  await page.getByRole('textbox', { name: 'Anzahl' }).fill('20');
  await page.keyboard.press('Enter');
  await tab(page, 'Munition').click();
  await expect(tab(page, 'Werte')).toHaveAccessibleName(/passt noch nicht/);
  await expect(page.locator('.head')).toContainText('Das passt noch nicht: Drohnenhangar reicht nicht');
  await inside(page.locator('.head .problem'), 'violation');
});

test('after a change nothing moves, and nothing with the focus lies below the head or the line', async ({ page, app }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  await open(page, app);
  const top = async () => (await seats(page).first().boundingBox())!.y;
  const before = await top();
  await openMenu(place(page, 'High-Slots', 1));
  await page.getByRole('dialog').getByRole('button', { name: 'Ersetzen' }).click();
  await page.keyboard.type('Capital Inductive Compact Remote Capacitor Transmitter');
  await page.keyboard.press('Enter');
  await expect(page.locator('.head')).toContainText('eingesetzt');
  expect(await top()).toBe(before);
  await page.getByRole('button', { name: 'Speichern' }).focus();
  for (let i = 0; i < 70; i++) {
    await page.keyboard.press('Tab');
    const [name, hidden] = await page.evaluate(() => {
      const element = document.activeElement!;
      const { x, y, width, height } = element.getBoundingClientRect();
      return [element.textContent, element !== document.body && !element.closest('.head, footer') && !!document.elementFromPoint(x + width / 2, y + height / 2)?.closest('.head, footer')] as const;
    });
    expect(hidden, name ?? '').toBe(false);
  }
});

/** Logs in and opens the page of a stored fit. */
async function openStored(page: Page, app: { url: string }, eve: FakeEve, login: (page: Page, id: number) => Promise<void>, text = HURRICANE) {
  if (!eve.characters.some(({ id }) => id === TABS_PILOT)) {
    eve.characters.push({ ...eve.characters[0]!, id: TABS_PILOT, name: 'Rita Testpilot', owner: 'owner-rita' });
  }
  await login(page, TABS_PILOT);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  await expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
  return page.url();
}
const lastPanel = (page: Page) => page.evaluate(() => localStorage.getItem('fitsune.panel'));

test('a pilot whose skills do not load brings up its tab, and the others say what they wait for', async ({ page, app, eve, login }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  const url = await openStored(page, app, eve, login);
  await tab(page, 'Ziel').click();
  await page.route('**/pilot/*', (route) => route.abort());
  await page.goto(`${url}?pilot=${TABS_PILOT}`);
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Der Skillstand ließ sich nicht laden.');
  await expect(tab(page, 'Pilot')).toHaveAttribute('aria-selected', 'true');
  expect(await lastPanel(page)).toBe('target');
  await tab(page, 'Munition').click();
  await expect(page.getByRole('tabpanel')).toHaveText('Das rechnet dein Browser, sobald der Skillstand da ist. Mehr dazu unter „Pilot“.');
  await tab(page, 'Pilot').click();
  await page.unroute('**/pilot/*');
  await alert.getByRole('button', { name: 'Noch einmal versuchen' }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Skills' })).toBeFocused();
  await tab(page, 'Munition').click();
  await expect(region(page, /^Munition/)).toBeVisible();

  // The same when nothing is stored about the pilot.
  await page.route('**/pilot/*', (route) => route.fulfill({ status: 404, json: { message: 'x' } }));
  await page.goto(`${url}?pilot=${TABS_PILOT}`);
  await expect(page.getByText('Für Rita Testpilot ist kein Skillstand da.')).toBeVisible();
  await expect(tab(page, 'Pilot')).toHaveAttribute('aria-selected', 'true');
  expect(await lastPanel(page)).toBe('ammo');
});

test('a fit is changed and saved beside the tabs, and nothing moves', async ({ page, app, eve, login }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  const url = await openStored(page, app, eve, login);
  await tab(page, 'Laderäume').click();
  const save = page.locator('.tools').getByRole('button', { name: 'Speichern' });
  const places = async () => [(await seats(page).first().boundingBox())!, (await tab(page, 'Pilot').boundingBox())!];
  const before = await places();
  await openMenu(place(page, 'High-Slots', 1));
  await page.getByRole('dialog').getByRole('button', { name: 'Entfernen' }).click();
  await expect(page.locator('.note')).toHaveText(/^Nicht gespeichert\. Entwurf von heute/);
  await always(page);
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.tools')).toContainText('Gespeichert als Version 2.');
  await expect(save).toBeFocused();
  await expect(tab(page, 'Laderäume')).toHaveAttribute('aria-selected', 'true');
  expect(await places()).toEqual(before);
  expect(page.url()).toBe(url);
});

test('without any values there is only the tab that has something', async ({ page, app, eve, data, login }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  const url = await openStored(page, app, eve, login);
  await tab(page, 'Werte').click();
  try {
    await data.use('fehlt');
    await page.goto(url);
    await expect(page.getByRole('tab')).toHaveText(['Pilot']);
    await expect(tab(page, 'Pilot')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('combobox', { name: 'Skills' })).toBeVisible();
    await tab(page, 'Pilot').press('ArrowRight');
    await expect(tab(page, 'Pilot')).toBeFocused();
    await accessible(page, 'no values');
  } finally {
    await data.use('14.0.0');
  }
  await page.goto(url);
  await expect(page.getByRole('tab')).toHaveCount(6);
  await expect(tab(page, 'Werte')).toHaveAttribute('aria-selected', 'true');
});

test('the other panels do not flash while the page starts, also with less motion', async ({ page, app, eve, login }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  const url = await openStored(page, app, eve, login);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/*.js', (route) => route.abort());
  await page.goto(url);
  const waits = await page.locator('.panel:not(.shown)').evaluateAll((all) => all.map((panel) => getComputedStyle(panel).animationName));
  expect(waits.length).toBeGreaterThan(0);
  for (const name of waits) expect(name).toContain('wait');
});

test('panels are hidden only once the page runs, and then nothing moves', async ({ page, app, eve, login }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  const url = await openStored(page, app, eve, login);
  const parts = [page.getByRole('combobox', { name: 'Skills' }), region(page, 'Drohnen'), page.locator('.values h3').first()];
  for (const name of ['Werte', 'Munition'] as const) {
    await tab(page, name).click();
    const { promise, resolve: run } = Promise.withResolvers<void>();
    await page.route('**/*.js', async (route) => {
      await promise;
      await route.continue();
    });
    await page.addInitScript(() => {
      const moved = ((window as never as { moved: string[] }).moved = [] as string[]);
      type Shift = { sources: { node: Element | null; previousRect: DOMRect; currentRect: DOMRect }[] };
      const text = ({ node, previousRect: a, currentRect: b }: Shift['sources'][number]) =>
        `${node?.className} ${node?.textContent?.trim().slice(0, 30)}: ${a.x},${a.y} ${a.width}x${a.height} > ${b.x},${b.y} ${b.width}x${b.height}`;
      new PerformanceObserver((list) => {
        // Beside the slots. Elsewhere it is the fonts and the words that come from the engine.
        for (const entry of list.getEntries()) moved.push(...(entry as never as Shift).sources.filter(({ node }) => node?.parentElement?.closest('.side')).map(text));
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(url, { waitUntil: 'commit' });
    if (name === 'Werte') {
      // The scripts do not come: everything is there, one below the other.
      for (const part of parts) await expect(part).toBeVisible();
      await expect(page.getByRole('tab')).toHaveCount(0);
      await accessible(page, 'not running');
    }
    run();
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    await expect(page.locator('[aria-busy]')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => (window as never as { moved: string[] }).moved), name).toEqual([]);
    await page.unroute('**/*.js');
  }
});

for (const size of [{ width: 960, height: 475 }, { width: 800, height: 900 }]) {
  test(`at ${size.width} x ${size.height} the focus goes down the page and never back up`, async ({ page, app }) => {
    await page.setViewportSize(size);
    await open(page, app);
    await region(page, 'Kernwerte').getByRole('button').first().focus();
    let before = await page.evaluate(() => scrollY);
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const [now, text] = await page.evaluate(() => [scrollY, document.activeElement!.textContent] as const);
      // The slots go around in a ring, so there it is a little.
      expect(now, text ?? '').toBeGreaterThanOrEqual(before - 100);
      before = now;
    }
  });
}

for (const size of [FULL_SCREEN, LAPTOPS[1]!, { width: 900, height: 1300 }, { width: 960, height: 475 }]) {
  test(`at ${size.width} x ${size.height} the heading of the ammunition is never below the head or the line`, async ({ page, app }) => {
    await page.setViewportSize(size);
    await open(page, app, '[Rifter, klein]\n\n\n200mm AutoCannon II, EMP S\n\n\nWarrior II x5\nHobgoblin II x5\nHornet II x5\nAcolyte II x5');
    if (size === LAPTOPS[1]) await tab(page, 'Munition').click();
    const heading = page.getByRole('heading', { name: /^Munition für High-Slot \d: / });
    const move = () => region(page, /^Munition/).evaluate((section, height) => {
      const { top } = section.getBoundingClientRect();
      return [scrollY + top - 40, scrollY + top + 60 - height] as const;
    }, size.height);
    for (const at of [0, 1] as const) {
      await openMenu(place(page, 'High-Slots', 1));
      // The heading just below the upper edge, or just above the lower one.
      await page.evaluate((y) => scrollTo(0, y), (await move())[at]);
      await page.getByRole('dialog').getByRole('button', { name: 'Munition wählen' }).click();
      await expect(heading).toBeFocused();
      const [top, bottom, from, to] = await page.evaluate(() => {
        const { top, bottom } = document.activeElement!.getBoundingClientRect();
        const bar = document.querySelector('.tools')!;
        const low = bar.getBoundingClientRect().height > 0 && getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect().top : innerHeight;
        const head = document.querySelector('.head')!.getBoundingClientRect().bottom || document.querySelector('.core')!.getBoundingClientRect().bottom;
        return [top, bottom, head, Math.min(low, document.querySelector('footer')!.getBoundingClientRect().top)] as const;
      });
      expect.soft(top, `${at}: head`).toBeGreaterThanOrEqual(from);
      expect.soft(bottom, `${at}: line`).toBeLessThanOrEqual(to);
    }
  });
}

test('the word on a button never breaks on a phone, whatever stands beside it', async ({ page, app, eve, login }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const url = await openStored(page, app, eve, login);
  await openMenu(place(page, 'High-Slots', 1));
  await page.getByRole('dialog').getByRole('button', { name: 'Entfernen' }).click();
  await expect(page.locator('.note')).toHaveText(/Entwurf von heute/);
  await page.goto(url);
  await expect(page.getByRole('button', { name: 'Entwurf verwerfen' })).toBeVisible();
  for (const width of [320, 360, 390, 412, 600, 1000, 1200, 1366, 1600]) {
    await page.setViewportSize({ width, height: 800 });
    const lines = await page.locator('.buttons button .word:visible').evaluateAll((all) => all.map((word) => {
      const text = document.createRange();
      const words = word.firstChild!;
      return [...words.textContent!.matchAll(/\S+/g)].map(({ 0: word, index }) => {
        text.setStart(words, index);
        text.setEnd(words, index + word.length);
        return new Set([...text.getClientRects()].map(({ top }) => top)).size;
      });
    }));
    expect(lines.flat(), `${width}`).toEqual(lines.flat().map(() => 1));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}`).toBe(true);
    const bar = (await page.locator(width < 1000 ? '.tools' : '.head').boundingBox())!;
    const last = (await page.getByRole('button', { name: 'Entwurf verwerfen' }).boundingBox())!;
    expect(last.x + last.width, `${width}`).toBeLessThanOrEqual(bar.x + bar.width);
  }
});

test('the buttons in the head are signs with a name, and saving keeps its word where there is room', async ({ page, app }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  await open(page, app);
  const word = page.getByRole('button', { name: 'Speichern' }).locator('.word');
  for (const [width, there] of [[1366, true], [1920, true], [1200, false], [1024, false]] as const) {
    await page.setViewportSize({ width, height: 768 });
    await expect(word, `${width}`).toBeVisible({ visible: there });
    for (const name of ['Rückgängig', 'Letzte Schritte zeigen', 'Wiederholen', 'Zurückgenommene Schritte zeigen', 'Speichern', 'Werkzeuge']) {
      const button = page.getByRole('button', { name, exact: true });
      await inside(button, `${name} at ${width}`);
      await expect(button).toHaveAttribute('title', new RegExp(`^${name}`));
    }
  }
});

test('long words in the head leave the tabs alone, and can be read in full', async ({ page, app }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  const hull = 'Capital Inductive Compact Remote Capacitor Transmitter';
  await open(page, app, `[Hurricane, zu viel]\n${`${hull}\n`.repeat(4)}\n\n${`${hull}\n`.repeat(4)}\n\nOgre II x40`);
  await openMenu(place(page, 'High-Slots', 1).first());
  await page.getByRole('dialog').getByRole('button', { name: 'Ersetzen' }).click();
  await page.keyboard.type(hull);
  await page.keyboard.press('Enter');
  await expect(page.locator('.head')).toContainText('eingesetzt');
  for (const size of [{ width: 1024, height: 768 }, ...LAPTOPS.toReversed()]) {
    await page.setViewportSize(size);
    const words = (await page.locator('.words > div').boundingBox())!;
    expect(words.y + words.height, `${size.width}`).toBeLessThanOrEqual((await tab(page, 'Munition').boundingBox())!.y);
    for (const text of await page.locator('.words p:not(:empty, .hidden)').all()) await expect(text).toHaveAttribute('title', (await text.textContent())!.trim());
  }
  // Somebody who sets the letters further apart has a line that does not fit. In the narrowest window with a single one, and without a mouse as well.
  await page.locator('.words').evaluate((words) => (words.style.letterSpacing = '0.25em'));
  await page.setViewportSize({ width: 1200, height: 650 });
  const more = page.getByRole('button', { name: 'mehr: ganze Meldung lesen' });
  const target = await more.evaluate((button) => {
    const { height, width } = getComputedStyle(button, '::after');
    return [parseFloat(width), parseFloat(height)];
  });
  expect(Math.min(...target)).toBeGreaterThanOrEqual(44);
  await accessible(page, 'long words');
  const said = (await page.locator('.words [aria-live] p:not([aria-hidden])').allTextContents()).filter(Boolean);
  await more.focus();
  await page.keyboard.press('Enter');
  const all = page.getByRole('dialog', { name: 'Ganze Meldung' });
  for (const text of said) await expect(all.getByText(text, { exact: true })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(all).toHaveCount(0);
  await expect(more).toBeFocused();
  await tab(page, 'Werte').click();
  await expect(page.getByRole('region', { name: 'Das passt noch nicht' })).toBeVisible();
});

test('short words in the head have no button for more', async ({ page, app }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  await open(page, app);
  await openMenu(place(page, 'High-Slots', 1));
  await page.getByRole('dialog').getByRole('button', { name: 'Entfernen' }).click();
  await expect(page.locator('.head')).toContainText('entfernt');
  await expect(page.getByRole('button', { name: /^mehr/ })).toHaveCount(0);
});

test('turning a tablet keeps the name that is being typed', async ({ page, app, eve, login }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openStored(page, app, eve, login);
  await open(page, app);
  await page.getByRole('button', { name: 'Speichern' }).click();
  const name = page.getByRole('dialog', { name: 'Neuen Fit speichern' }).getByRole('textbox', { name: 'Name' });
  await name.fill('Halb getippt');
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(page.locator('.head .tools')).toHaveCount(0);
  await expect(name).toHaveValue('Halb getippt');
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator('.head .tools')).toHaveCount(1);
  await expect(name).toHaveValue('Halb getippt');
});

test('the short names of the core values are explained, on pointing and on a click', async ({ page, app }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  await open(page, app);
  for (const [name, sentence] of [['Reparatur', /Schild .* von selbst/], ['Capacitor', /Energiespeicher/]] as const) {
    const value = region(page, 'Kernwerte').getByRole('button', { name: new RegExp(`^${name}:`) });
    await expect(region(page, 'Kernwerte').getByTitle(sentence)).toContainText((await value.textContent())!);
    await value.click();
    await expect(page.getByRole('dialog').getByText(sentence)).toBeVisible();
    await page.keyboard.press('Escape');
  }
});

test('lists of fits and characters show many at once', async ({ page, app, eve, login }) => {
  test.setTimeout(90_000);
  const names = ['Lena', 'Mio', 'Nuri', 'Olaf', 'Paul', 'Quin'].map((name) => `${name} Testpilot`);
  for (const [i, name] of names.entries()) eve.characters.push({ ...eve.characters[0]!, id: LAYOUT_PILOT + i, name, owner: `owner-layout-${i}` });
  await login(page, LAYOUT_PILOT);
  await page.goto(`${app.url}/fits`);
  await page.evaluate(async () => {
    for (let i = 1; i <= 25; i++) {
      await fetch('/fits?/create', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ text: `[Hurricane, Artillerie gegen Schlachtschiffe ${i}]` }) });
    }
  });
  const visible = (parts: Locator) =>
    parts.evaluateAll((all) => all.filter((one) => {
      const { top, bottom, left, right } = one.getBoundingClientRect();
      return top >= 0 && left >= 0 && bottom <= document.querySelector('footer')!.getBoundingClientRect().top && right <= innerWidth;
    }).length);
  const windows = [[FULL_SCREEN, 20, 6], [LAPTOPS[1]!, 8, 3]] as const;
  for (const [size, fits] of windows) {
    await page.setViewportSize(size);
    await page.goto(`${app.url}/fits`);
    expect.soft(await visible(page.locator('#deine-fits .card')), `fits at ${size.width}`).toBeGreaterThanOrEqual(fits);
    await inside(page.getByRole('searchbox').first(), 'search');
    await inside(page.locator('#neu button').first(), 'new fit');
    await inside(page.getByRole('link', { name: 'Aus dem Spiel holen' }), 'import');
  }
  for (const name of names.slice(1)) {
    await page.goto(`${app.url}/crew`);
    await page.getByRole('button', { name: 'Alt verknüpfen' }).click();
    await page.getByRole('button', { name }).click();
    await page.waitForURL(`${app.url}/crew`);
  }
  for (const [size, , characters] of windows) {
    await page.setViewportSize(size);
    await page.goto(`${app.url}/crew`);
    expect.soft(await visible(page.locator('.card')), `characters at ${size.width}`).toBeGreaterThanOrEqual(characters);
  }
  await accessible(page, 'crew');
});

test('the banner is on the start page only, and flat', async ({ page, app }) => {
  await page.setViewportSize(FULL_SCREEN);
  await page.goto(app.url);
  expect((await page.locator('.hall').boundingBox())!.height).toBeLessThanOrEqual(260);
  await page.goto(`${app.url}/werkbank`);
  await expect(page.locator('.hall')).toHaveCount(0);
  await open(page, app);
  await expect(page.locator('.hall')).toHaveCount(0);
});

test('build and legal notice are one slim line at the lower edge of every window', async ({ page, app }) => {
  const line = page.locator('footer');
  const more = page.getByText(LEGAL.title, { exact: true });
  const full = page.getByText(LEGAL.full);
  const slim = async () => {
    const box = (await line.boundingBox())!;
    const { width, height } = page.viewportSize()!;
    expect(box).toEqual({ x: 0, y: height - FOOT, width, height: FOOT });
    // Nothing of it is cut off or lies over something else. The links of a phone open above it.
    const parts = await line.locator(':scope > :visible').evaluateAll((all, top) => all.map((one) => one.getBoundingClientRect()).filter((rect) => rect.top >= top).map(({ left, right }) => [left, right] as const), height - FOOT);
    for (const [i, [left, right]] of parts.entries()) {
      expect(left).toBeGreaterThanOrEqual(i ? parts[i - 1]![1] : 0);
      expect(right).toBeLessThanOrEqual(width);
    }
  };
  await open(page, app);
  await expect(line).toContainText(`EVE-Build ${BUILD}`);
  for (const [size, text] of [[FULL_SCREEN, LEGAL.line], [LAPTOPS[1]!, LEGAL.line], [{ width: 360, height: 800 }, LEGAL.short], [{ width: 320, height: 800 }, LEGAL.short]] as const) {
    await page.setViewportSize(size);
    await slim();
    await expect(line.getByText(text)).toBeVisible();
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(full).toBeInViewport({ ratio: 1 });
    await slim();
    await accessible(page, `${size.width}`);
    await page.keyboard.press('Enter');
    await expect(full).toBeHidden();
  }
  // The buttons at the lower edge of a phone stand above it, and so does the end of the page.
  const save = (await page.locator('.tools').boundingBox())!;
  expect(save.y + save.height).toBeLessThanOrEqual(800 - FOOT);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const last = (await page.locator('main').boundingBox())!;
  // The page is a fraction of a pixel higher than the way it can be scrolled.
  expect(Math.round(last.y + last.height)).toBeLessThanOrEqual(800 - FOOT);
});

test('the list of the slots scrolls in itself, and the page does not', async ({ page, app }) => {
  await page.setViewportSize(FULL_SCREEN);
  await open(page, app);
  await page.getByRole('button', { name: 'Liste', exact: true }).click();
  await expect(place(page, 'High-Slots', 1)).toBeVisible();
  expect(await extra(page)).toBeLessThanOrEqual(0);
  await inside(costs(page), 'costs');
  await place(page, 'Rigs', 1).focus();
  await inside(place(page, 'Rigs', 1), 'the last slot');
});

const FITS = Object.fromEntries(readReferenceFits().map(({ name, text }) => [name, text]));
/** With the most slots a strategic cruiser can have beside each other. */
const TENGU = '[Tengu, x]\n\n\n\n\nTengu Core - Augmented Graviton Reactor\nTengu Defensive - Covert Reconfiguration\nTengu Offensive - Accelerated Ejection Bay\nTengu Propulsion - Chassis Optimization';
const PROBLEM = '[Hurricane, zu viel]\nDamage Control II\nDamage Control II\n\nLarge Shield Extender II\nLarge Shield Extender II\n\n720mm Howitzer Artillery II\n720mm Howitzer Artillery II\n720mm Howitzer Artillery II\n720mm Howitzer Artillery II\n720mm Howitzer Artillery II\n720mm Howitzer Artillery II /offline';
for (const size of [FULL_SCREEN, ...LAPTOPS, { width: 1280, height: 720 }, { width: 1440, height: 745 }]) {
  test(`at ${size.width} x ${size.height} the page scrolls for no ship`, async ({ page, app }) => {
    await page.setViewportSize(size);
    for (const [name, fit] of Object.entries({ hurricane: HURRICANE, loki: FITS['t3-cruiser-loki']!, problem: PROBLEM, lack: '[Rifter, x]\n\n\n650mm Artillery Cannon II, EMP M\n650mm Artillery Cannon II /offline', svipul: '[Svipul, x]', empty: '[Rifter, x]', raven: '[Raven, x]', titan: '[Avatar, x]', leviathan: '[Leviathan, x]', tengu: TENGU, carrier: '[Thanatos, x]' })) {
      await open(page, app, fit);
      await expect(seats(page).first()).toBeVisible();
      expect.soft(await extra(page), name).toBeLessThanOrEqual(0);
      for (const [i, part] of (await page.locator('.ring li:not(.out) :is(.place, .number), .names > *').all()).entries()) await inside(part, `${name}: ${i}`);
    }
  });
}

test('in a low window eight slots in a rack do not touch, and nothing of the lowest is covered', async ({ page, app }) => {
  await page.setViewportSize(LAPTOPS[1]!);
  for (const [name, fit] of Object.entries({ loki: FITS['t3-cruiser-loki']!, leviathan: `[Leviathan, x]\n${'Capital Armor Plates I\n'.repeat(5)}`, tengu: TENGU, rokh: '[Rokh, x]', most: '[Cockroach, x]' })) {
    await open(page, app, fit);
    const round = await page.locator('.ring li:not(.out) > .place').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ x, y, width }) => ({ x: x + width / 2, y: y + width / 2, r: width / 2 })));
    const gaps = round.flatMap((a, i) => round.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r));
    expect.soft(Math.min(...gaps), name).toBeGreaterThanOrEqual(2);
    for (const sign of await page.locator('.ring li:not(.out) .sign').all()) await inside(sign, `${name}: sign`);
    const lows = region(page, 'Low-Slots');
    const title = (await lows.getByRole('heading').boundingBox())!;
    for (const number of await lows.locator('.number').all()) {
      const { x, y, width } = (await number.boundingBox())!;
      if (x + width > title.x && x < title.x + title.width) expect.soft(y - title.y - title.height, name).toBeGreaterThanOrEqual(0);
    }
  }
});
