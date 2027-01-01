import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import { expect, openMenu, SAVE_PILOTS, test, withoutDraft } from './server.ts';

const { sde } = initEngineFromFiles();
const FITS = Object.fromEntries(readReferenceFits().map(({ name, text }) => [name, text]));
const GUN = '650mm Artillery Cannon II';
/** The only ship in the game data with 8 slots in each of the three racks. Nobody can fly it. */
const FULL = `[Cockroach, voll]\n${'Damage Control II\n'.repeat(8)}\n${'10MN Afterburner II\n'.repeat(8)}\n${`${GUN}, EMP M\n`.repeat(8)}\n${'Medium Core Defense Field Extender I\n'.repeat(3)}`;
/** From the game: two modules in the first high slot, and one in a ninth. */
const TOO_MANY = JSON.stringify({
  name: 'zu viel', description: '', ship_type_id: sde.typeByName('Hurricane')!.id,
  items: ['HiSlot0', 'HiSlot0', 'HiSlot7'].map((flag) => ({ type_id: sde.typeByName(GUN)!.id, flag, quantity: 1 })),
});
/** Long names, and without skills several reasons at once. */
const LONG = [
  '[Rifter, lang]',
  "Unit F-435454's Modified Omnidirectional Tracking Enhancer /offline", '',
  "Unit F-435454's Modified Omnidirectional Tracking Link /offline",
  "Unit P-343554's Modified Omnidirectional Tracking Link", '',
  'Cruise Missile Launcher II, Legion Mjolnir Auto-Targeting Cruise Missile /offline',
  'Capital Inductive Compact Remote Capacitor Transmitter', '',
  'Large Projectile Ambit Extension II',
].join('\n');

const view = (page: Page, name: 'Ring' | 'Liste') => page.getByRole('group', { name: 'Ansicht der Slots' }).getByRole('button', { name, exact: true });
const place = (page: Page, rack: string, number: number) =>
  page.getByRole('region', { name: rack, exact: true }).getByRole('button', { name: new RegExp(`^Platz ${number} `) });
const dialog = (page: Page) => page.getByRole('dialog');
const isPhone = (page: Page) => page.viewportSize()!.width < 700;

type Box = { x: number; y: number; width: number; height: number };
const middle = ({ x, y, width, height }: Box) => ({ x: x + width / 2, y: y + height / 2 });
const middleOf = async (target: Locator) => middle((await target.boundingBox())!);
/** The slots around the picture, in the order of the page. */
const seats = (page: Page) => page.locator('.ring li:not(.out) > .place');
const isRing = async (page: Page) => (await page.locator('.ring').evaluate((ring) => getComputedStyle(ring).display)) === 'block';

async function open(page: Page, app: { url: string }, text: string) {
  await page.goto(`${app.url}/werkbank`);
  await show(page, text);
}
async function show(page: Page, text: string) {
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(page.getByRole('button', { name: /^DPS/ })).toBeVisible();
}
/** All of them lie apart from each other, are large enough and take the click in their middle. */
async function checkSeats(page: Page, name: string) {
  const boxes = await Promise.all((await seats(page).all()).map(async (seat) => (await seat.boundingBox())!));
  for (const [i, box] of boxes.entries()) {
    expect.soft(Math.min(box.width, box.height), `${name}: size of ${i}`).toBeGreaterThanOrEqual(44);
    const [a, size] = [middle(box), box.width];
    // They are round, so the distance of the centres counts.
    for (const [j, other] of boxes.entries()) {
      if (j > i) expect.soft(Math.hypot(a.x - middle(other).x, a.y - middle(other).y), `${name}: ${i} and ${j}`).toBeGreaterThan(size);
    }
  }
  const covered = await seats(page).evaluateAll((all) =>
    all.filter((seat) => {
      seat.scrollIntoView({ block: 'center' });
      const { x, y, width, height } = seat.getBoundingClientRect();
      return !seat.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }).length,
  );
  expect(covered, `${name}: covered`).toBe(0);
  return boxes;
}

let problems: string[];
test.beforeEach(async ({ page }) => {
  await withoutDraft(page);
  problems = [];
  page.on('console', (m) => m.type() === 'error' && !m.location().url.startsWith('https://images.evetech.net') && problems.push(m.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

test('a computer starts with the ring and remembers the choice, a phone has only the list', async ({ page, app }) => {
  await open(page, app, FITS['projectile-long-hurricane']!);
  if (isPhone(page)) {
    expect(await isRing(page)).toBe(false);
    await expect(view(page, 'Ring')).toHaveCount(0);
    // To be seen, not only to be read out.
    expect((await place(page, 'High-Slots', 1).getByText(GUN).boundingBox())!.width).toBeGreaterThan(100);
    return;
  }
  await expect(view(page, 'Ring')).toHaveAttribute('aria-pressed', 'true');
  expect(await isRing(page)).toBe(true);
  await view(page, 'Liste').click();
  await expect(view(page, 'Liste')).toHaveAttribute('aria-pressed', 'true');
  await expect(view(page, 'Ring')).toHaveAttribute('aria-pressed', 'false');
  expect(await isRing(page)).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('fitsune.board'))).toBe('list');
  await page.reload();
  await show(page, FITS['projectile-long-hurricane']!);
  expect(await isRing(page)).toBe(false);
  await view(page, 'Ring').click();
  expect(await isRing(page)).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('fitsune.board'))).toBe('ring');
});

test('a browser that stores nothing can switch all the same', async ({ page, app }) => {
  test.skip(isPhone(page));
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('blocked'); } }));
  await open(page, app, '[Rifter, x]');
  expect(await isRing(page)).toBe(true);
  await view(page, 'Liste').click();
  expect(await isRing(page)).toBe(false);
});

test('at every width there is a ring with room for its slots, or the list without a switch', async ({ page, app }) => {
  test.skip(isPhone(page));
  test.setTimeout(90_000);
  await open(page, app, FULL);
  const rings: number[] = [];
  for (const width of [360, 500, 600, 660, 760, 890, 901, 950, 999, 1000, 1009, 1024, 1080, 1199, 1200, 1280, 1366, 1599, 1600, 1799, 1800, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const ring = await isRing(page);
    await expect(view(page, 'Ring'), String(width)).toHaveCount(ring ? 1 : 0);
    if (ring) {
      rings.push(width);
      await checkSeats(page, String(width));
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width)).toBe(true);
    if (width < 1000) continue;
    // Beside it the values and the ammunition still have the room they have on a phone.
    const beside = await page.locator(width < 1800 ? '.bench > .side' : '.rest').evaluate((column) => {
      const { right, width } = column.getBoundingClientRect();
      const wide = [...column.querySelectorAll('*')].filter((one) => one.getBoundingClientRect().right > right + 1 && one.getClientRects().length > 0);
      return { width, wide: wide.map((one) => `${one.tagName} ${one.className}`) };
    });
    expect(beside.width, String(width)).toBeGreaterThanOrEqual(width < 1800 ? 300 : 290);
    expect(beside.wide, String(width)).toEqual([]);
  }
  // From the first width with a ring on there is no gap.
  expect(rings).toEqual([600, 660, 760, 890, 901, 950, 999, 1000, 1009, 1024, 1080, 1199, 1200, 1280, 1366, 1599, 1600, 1799, 1800, 1920]);
});

test('all 27 slots lie around the ship, each rack at its side and in its order', async ({ page, app }) => {
  test.skip(isPhone(page));
  await open(page, app, FULL);
  expect(await checkSeats(page, 'full')).toHaveLength(27);
  const centre = await middleOf(page.locator('.ring .centre'));
  const at = async (rack: string, number: number) => {
    const { x, y } = await middleOf(place(page, rack, number));
    return { x: x - centre.x, y: y - centre.y };
  };
  for (const [rack, count] of [['High-Slots', 8], ['Mid-Slots', 8], ['Low-Slots', 8], ['Rigs', 3]] as const) {
    let before: { x: number; y: number } | null = null;
    for (let i = 1; i <= count; i++) {
      const { x, y } = await at(rack, i);
      const [side, along] = { 'High-Slots': [-y, x], 'Mid-Slots': [x, y], 'Low-Slots': [y, x], Rigs: [-x, y] }[rack] as [number, number];
      expect.soft(side, `${rack} ${i}`).toBeGreaterThan(Math.abs(along));
      // From left to right, or from top to bottom.
      if (before) expect.soft(along, `${rack} ${i}`).toBeGreaterThan(rack === 'Mid-Slots' || rack === 'Rigs' ? before.y : before.x);
      before = { x, y };
    }
  }
  // The keyboard goes through them in the same order as in the list.
  const order = await page.locator('.board :is(.place, .add, .tile)').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset['place']));
  expect([...new Set(order)]).toEqual(['high', 'medium', 'low', 'rig', 'fighter_tube', 'drone_bay', 'fighter_bay', 'implant', 'booster', 'cargo']);
  // Nothing is drawn twice.
  expect(await page.locator('[data-place=high]').count()).toBe(8);
});

test('a strategic cruiser shows its subsystems at the left, below the rigs', async ({ page, app }) => {
  await open(page, app, FITS['t3-cruiser-loki']!);
  for (let i = 1; i <= 4; i++) await expect(place(page, 'Subsysteme', i)).toContainText('Loki');
  if (isPhone(page)) return;
  await checkSeats(page, 'loki');
  const centre = await middleOf(page.locator('.ring .centre'));
  let above = (await middleOf(place(page, 'Rigs', 3))).y;
  for (let i = 1; i <= 4; i++) {
    const { x, y } = await middleOf(place(page, 'Subsysteme', i));
    expect(x).toBeLessThan(centre.x);
    expect(y).toBeGreaterThan(above);
    above = y;
  }
});

test('modules without a slot stand below the ring with their message, and can be opened', async ({ page, app }) => {
  await open(page, app, TOO_MANY);
  const extra = page.locator('.ring li.out > button');
  await expect(extra).toContainText(['kein Platz dafür am Schiff', 'der Platz ist schon belegt']);
  // Its name says so in both views.
  await expect(extra.last()).toHaveAccessibleName(/^Platz 1 650mm.*kein Platz dafür am Schiff/);
  if (!isPhone(page)) {
    await checkSeats(page, 'too many');
    const ring = await seats(page).evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON() as Box));
    const card = (await extra.last().boundingBox())!;
    expect(card.y).toBeGreaterThan(Math.max(...ring.map(({ y, height }) => y + height)));
    await expect(extra.last().getByText('kein Platz dafür am Schiff')).toBeVisible();
    expect(card.height).toBeGreaterThanOrEqual(44);
    // The page says in which rack it is.
    expect(await page.locator('#rack-high + ol').evaluate((list) => getComputedStyle(list, '::before').content)).toContain('High-Slots');
  }
  await openMenu(extra.last());
  await expect(dialog(page)).toContainText('kein Platz dafür am Schiff');
  await dialog(page).getByRole('button', { name: 'Entfernen' }).click();
  await expect(extra).toHaveCount(1);
  await expect(place(page, 'High-Slots', 1)).toBeFocused();
});

test('more slots than the ring has room for stand below it', async ({ page, app }) => {
  test.skip(isPhone(page));
  // Subsystems of one kind add up. The game does not allow it, a text can say it.
  const offensive = ['Projectile Scoping Array', 'Launcher Efficiency Configuration', 'Support Processor'].map((name) => `Loki Offensive - ${name}`);
  await open(page, app, `[Loki, x]\n\n\n\n\n${offensive.join('\n')}`);
  const high = page.getByRole('region', { name: 'High-Slots', exact: true });
  expect(await high.locator('.place').count()).toBeGreaterThan(8);
  await expect(high.locator('li:not(.out)')).toHaveCount(8);
  await checkSeats(page, 'double');
});

for (const name of ['Ring', 'Liste'] as const) {
  test(`in the view ${name} a slot is filled, opened and emptied, and keeps the focus`, async ({ page, app }) => {
    test.skip(isPhone(page) && name === 'Ring');
    await open(page, app, `[Hurricane, Test]\n\n\n${GUN}, EMP M`);
    if (!isPhone(page)) await view(page, name).click();
    const low = place(page, 'Low-Slots', 2);
    await low.click();
    await expect(page.getByRole('combobox', { name: 'Suchen' })).toBeFocused();
    await page.keyboard.type('gyrostabilizer ii');
    await page.keyboard.press('Enter');
    await expect(low).toContainText('Gyrostabilizer II');
    await expect(low).toBeFocused();
    await expect(low).toHaveAccessibleName(/^Platz 2 Gyrostabilizer II online$/);
    await expect(place(page, 'High-Slots', 1)).toHaveAccessibleName(/^Platz 1 650mm Artillery Cannon II EMP M aktiv$/);
    await expect(place(page, 'High-Slots', 2)).toHaveAccessibleName(/^Platz 2 leer einsetzen$/);
    await page.keyboard.press('Delete');
    await expect(low).toContainText('leer');
    await expect(low).toBeFocused();
  });

  test(`the view ${name} is accessible`, async ({ page, app }) => {
    test.skip(isPhone(page) && name === 'Ring');
    for (const text of [FULL, '[Rifter, leer]', FITS['t3-cruiser-loki']!, FITS['mutated-abaddon']!, TOO_MANY]) {
      await open(page, app, text);
      if (!isPhone(page)) await view(page, name).click();
      expect((await new AxeBuilder({ page }).analyze()).violations, text).toEqual([]);
      if (name === 'Liste') continue;
      await seats(page).first().focus();
      await expect(page.getByRole('tooltip')).toBeVisible();
      expect((await new AxeBuilder({ page }).analyze()).violations, `${text}, with the overlay`).toEqual([]);
    }
  });
}

test('the menu says what a phone cannot point at: ammunition, mutation and problems', async ({ page, app }) => {
  await open(page, app, `[Hurricane, Test]\n\n\n${GUN}, EMP M\nCovert Ops Cloaking Device II`);
  await openMenu(place(page, 'High-Slots', 1));
  await expect(dialog(page)).toContainText('EMP M');
  await page.keyboard.press('Escape');
  await openMenu(place(page, 'High-Slots', 2));
  await expect(dialog(page)).toContainText('passt nicht auf dieses Schiff');
  await page.keyboard.press('Escape');
  await open(page, app, FITS['mutated-abaddon']!);
  await openMenu(place(page, 'Mid-Slots', 1));
  await expect(dialog(page)).toContainText('mutiert');
});

test('a ship without slots says so', async ({ page, app }) => {
  test.skip(isPhone(page));
  await open(page, app, '[Capsule, x]');
  await expect(page.locator('.ring .centre')).toContainText('Dieses Schiff hat keine Slots.');
});

test('what the ship has to offer stands on dark ground, one row each, and over no slot', async ({ page, app }) => {
  test.skip(isPhone(page));
  await open(page, app, FITS['mutated-abaddon']!);
  for (const [width, height] of [[1920, 950], [1366, 650], [1200, 800]] as const) {
    await page.setViewportSize({ width, height });
    const name = `at ${width}`;
    const limits = page.locator('.limits');
    await expect(limits, name).toHaveCSS('background-color', 'rgb(15, 43, 45)');
    const rows = await limits.locator('dl > div').evaluateAll((all) =>
      all.map((row) => [row, row.querySelector('dt')!, row.querySelector('dd')!].map((one) => one.getBoundingClientRect()).map(({ top, bottom, left, right }) => ({ top, bottom, left, right }))),
    );
    expect(rows.length, name).toBeGreaterThanOrEqual(6);
    for (const [i, [row, label, value]] of rows.entries()) {
      expect.soft(label!.bottom, `${name}: ${i}`).toBeGreaterThan(value!.top);
      expect.soft(label!.right, `${name}: ${i}`).toBeLessThanOrEqual(value!.left);
      if (i) expect.soft(row!.top, `${name}: ${i}`).toBeGreaterThanOrEqual(rows[i - 1]![0]!.bottom);
    }
    const ground = (await limits.boundingBox())!;
    for (const seat of await seats(page).all()) expect.soft((await seat.boundingBox())!.x, name).toBeGreaterThanOrEqual(ground.x + ground.width);
  }
});

test('the server sends the ring without styles in the page, and nothing moves when the page starts', async ({ page, app, login }) => {
  await login(page, SAVE_PILOTS[2]);
  await page.goto(`${app.url}/fits`);
  await page.getByLabel(/^Fit als Text/).fill(FITS['mutated-abaddon']!);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
  const { promise, resolve: startPage } = Promise.withResolvers<void>();
  await page.route('**/*.js', async (route) => {
    await promise;
    await route.continue();
  });
  await page.goto(page.url(), { waitUntil: 'commit' });
  await expect(page.locator('.board .place').first()).toBeVisible();
  expect(await page.content()).not.toContain(' style=');
  await page.evaluate(() => document.fonts.ready);
  const boxes = () => page.locator('.board').evaluateAll((boards) => boards.flatMap((board) => [board, ...board.querySelectorAll('li, h3')]).map((one) => {
    const { x, y, width, height } = one.getBoundingClientRect();
    return [x, y, width, height].map(Math.round).join();
  }));
  const before = await boxes();
  expect(await isRing(page)).toBe(!isPhone(page));
  await expect(view(page, 'Ring')).toHaveCount(0);
  startPage();
  await expect(page.getByRole('button', { name: /^DPS/ })).toBeVisible();
  expect(await boxes()).toEqual(before);
  await expect(view(page, 'Ring')).toHaveCount(isPhone(page) ? 0 : 1);
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('the slots are a list, because nothing would tell the names in a ring', async ({ page, app, login }) => {
    await login(page, SAVE_PILOTS[2]);
    await page.goto(`${app.url}/fits`);
    await page.getByLabel(/^Fit als Text/).fill(`[Hurricane, x]\n\n\n${GUN}`);
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForURL(/\/fits\/[0-9a-f-]{36}$/);
    const name = page.getByRole('region', { name: 'High-Slots' }).getByText(GUN);
    expect((await name.boundingBox())!.width).toBeGreaterThan(100);
    await expect(view(page, 'Ring')).toHaveCount(0);
  });
});
