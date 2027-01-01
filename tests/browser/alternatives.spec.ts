import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { HUBS } from '../../src/lib/market/places.ts';
import { candidates } from '../../src/lib/market/alternatives.ts';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import type { Prices } from '../../src/lib/market/price.ts';
import type { FakeEve } from '../../tools/fake-eve/server.ts';
import { expect, forgetPrices, openMenu, test, withoutDraft } from './server.ts';
import { within } from '../limit.ts';

const { sde } = initEngineFromFiles();
const id = (name: string) => sde.typeByName(name)!.id;
const OWNER = 90000071;
const FIT = `[Hurricane, Lücken]
Gyrostabilizer II
Damage Control II

10MN Afterburner II
Large Shield Extender II

425mm AutoCannon II, Hail M
425mm AutoCannon II, Hail M
425mm AutoCannon II, Hail M


Hobgoblin II x5`;
const GUN = '425mm AutoCannon II';

function sell(eve: FakeEve, name: string | number, price: number, count = 100_000) {
  for (const { id: location_id, region } of HUBS) {
    eve.orders.set(`${region} ${typeof name === 'number' ? name : id(name)}`, count === 0 ? [] : [{ price, volume_remain: count, min_volume: 1, location_id }]);
  }
}
/** Everything of the fit is there but the guns and the extender, and of their alternatives only these. */
function market(eve: FakeEve) {
  for (const gone of [GUN, 'Large Shield Extender II']) for (const type of [id(gone), ...candidates(sde, id(gone))]) sell(eve, type, 0, 0);
  for (const name of ['Hurricane', 'Gyrostabilizer II', 'Damage Control II', '10MN Afterburner II', 'Hail M', 'Hobgoblin II']) sell(eve, name, 1_000_000);
  sell(eve, 'Republic Fleet 425mm Autocannon', 30_000_000);
  sell(eve, '220mm Vulcan AutoCannon II', 1_200_000);
  sell(eve, '425mm AutoCannon I', 90_000);
  sell(eve, 'Republic Fleet Large Shield Extender', 20_000_000);
}
const panel = (page: Page) => page.getByRole('region', { name: /^Kosten in / });
const sign = (page: Page) => page.getByRole('region', { name: 'Kernwerte' }).getByRole('button', { name: /^(Kosten|Rest)/ });
const dialog = (page: Page) => page.getByRole('dialog');
const offer = (page: Page, name: string) => dialog(page).getByRole('listitem').filter({ has: page.getByRole('button', { name: `${name} einsetzen`, exact: true }) });
const guns = (page: Page, name: string) => page.getByRole('region', { name: 'High-Slots', exact: true }).getByRole('button', { name: new RegExp(name) });
async function open(page: Page, app: { url: string }, text: string) {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(sign(page)).toBeVisible();
}
const accessible = async (page: Page, name: string) => {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
  for (const target of await dialog(page).locator('button:visible, summary:visible').all()) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
};
/** For the report, at the sizes players have. */
async function shoot(page: Page, name: string) {
  const dir = process.env['SHOTS'];
  if (!dir) return;
  const before = page.viewportSize()!;
  for (const [width, height] of before.width < 500 ? [[360, 740]] as const : ([[1920, 950], [1280, 720]] as const)) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${dir}/${name}-${width}x${height}.png` });
  }
  await page.setViewportSize(before);
}

test.beforeEach(async ({ page, databaseUrl }, { title }) => {
  await forgetPrices(databaseUrl);
  // These load a page again to find the draft.
  if (!title.includes('loaded again')) await withoutDraft(page);
});

// The fake EVE is the same for the tests of other files, and there everything is to be had.
test.afterEach(async ({ eve, databaseUrl }) => {
  eve.orders.clear();
  await forgetPrices(databaseUrl);
});

test('a missing part offers what can take its place, and one click puts it in as one step', async ({ page, app, eve }) => {
  market(eve);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await sign(page).click();
  const way = panel(page).getByRole('button', { name: `Alternativen zu ${GUN}`, exact: true });
  await expect(way).toHaveText('Alternativen');
  await shoot(page, 'kosten');
  await way.click();
  await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText(`Alternativen zu 3 × ${GUN}`);
  await expect(dialog(page).getByRole('status')).toHaveText(/^\d+ passen/);
  await expect(dialog(page).getByRole('region', { name: 'Jetzt' })).toContainText('kein passendes Angebot');
  // The part is not there, so what is there comes first, and of that the versions of the part.
  await expect(dialog(page).getByRole('button', { name: 'sofort da' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog(page).getByText('Sortiert, sobald alle Preise da sind.')).toHaveCount(0, { timeout: 15_000 });
  const rows = dialog(page).getByRole('list').first().getByRole('listitem');
  await expect(rows.nth(0)).toContainText('Variante');
  await expect(rows.nth(2)).toContainText('220mm Vulcan AutoCannon II');
  await expect(rows.nth(2)).not.toContainText('Variante');
  // More of the ammunition the fit has already, in the price, too.
  await expect(rows.nth(2)).toContainText(/Dazu brauchst du \d+ statt \d+ × Hail M: [\d.]+ ISK/);
  const fleet = offer(page, 'Republic Fleet 425mm Autocannon');
  await expect(fleet).toContainText(/90\.000\.000 ISK\s*je 30\.000\.000 ISK\s*3 von 3 verfügbar/);
  await expect(fleet).toContainText(/DPS\s*[+−][\d,]+ DPS\s*(besser|schlechter)/);
  await expect(fleet).toContainText(/EHP\s*gleich/);
  await expect(offer(page, '425mm AutoCannon I')).toContainText('nimmt Hail M nicht, die Munition kommt raus');
  await shoot(page, 'alternativen');
  await accessible(page, 'alternatives');
  // The cheapest first, once all prices are there.
  await dialog(page).getByRole('button', { name: 'günstigste' }).click();
  await expect(dialog(page).getByText('Sortiert, sobald alle Preise da sind.')).toHaveCount(0, { timeout: 15_000 });
  await expect(dialog(page).getByRole('list').first().getByRole('listitem').first()).toContainText('425mm AutoCannon I');
  // The second click of a double one is not for the slot that was behind the window.
  await page.evaluate(() => {
    const clicks = ((window as never as { behind: number[] }).behind = [] as number[]);
    document.addEventListener('click', ({ target, detail }) => (target as Element).closest('dialog') || clicks.push(detail));
  });
  await fleet.getByRole('button').dblclick({ delay: 60 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as never as { behind: number[] }).behind)).toEqual([]);
  await expect(dialog(page)).toHaveCount(0);
  await expect(guns(page, 'Republic Fleet 425mm Autocannon')).toHaveCount(3);
  await expect(page.getByText(`3 × Republic Fleet 425mm Autocannon statt ${GUN} eingesetzt.`).first()).toBeAttached();
  await expect(sign(page)).toHaveAttribute('title', /1 Teil fehlt/);
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  await page.keyboard.press('Control+z');
  await expect(guns(page, GUN)).toHaveCount(3);
});

test('all gaps are filled at once, each swap is said before, and one undo takes it back', async ({ page, app, eve }) => {
  market(eve);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  // A version of the part, though another gun is cheaper.
  await expect(dialog(page)).toContainText(`3 × Republic Fleet 425mm Autocannon statt ${GUN}`, { timeout: 20_000 });
  await expect(dialog(page)).toContainText('1 × Republic Fleet Large Shield Extender statt Large Shield Extender II');
  await expect(dialog(page)).toContainText('So ändert sich der ganze Fit');
  await shoot(page, 'luecken');
  await accessible(page, 'gaps');
  // Nothing has changed yet.
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await dialog(page).getByRole('button', { name: 'Alle 2 Teile tauschen' }).click();
  await expect(sign(page)).toHaveAttribute('title', /alle Teile verfügbar/);
  await expect(page.getByText(/^Lücken gefüllt: /).first()).toBeAttached();
  await shoot(page, 'gefuellt');
  await page.keyboard.press('Control+z');
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await expect(guns(page, GUN)).toHaveCount(3);
});

test('a gun and its ammunition are both missing: both are replaced together, and the ammunition goes into the new guns', async ({ page, app, eve }) => {
  market(eve);
  for (const type of [id('Hail M'), ...candidates(sde, id('Hail M'), [id(GUN)])]) sell(eve, type, 0, 0);
  for (const type of [id('220mm Vulcan AutoCannon II'), id('Republic Fleet 425mm Autocannon')]) sell(eve, type, 0, 0);
  sell(eve, 'EMP M', 200);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /3 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page)).toContainText(`3 × 425mm AutoCannon I statt ${GUN}`, { timeout: 30_000 });
  await expect(dialog(page)).toContainText(/\d+ × EMP M statt Hail M/);
  await shoot(page, 'luecken-munition');
  await dialog(page).getByRole('button', { name: 'Alle 3 Teile tauschen' }).click();
  await expect(sign(page)).toHaveAttribute('title', /alle Teile verfügbar/);
  await expect(guns(page, '425mm AutoCannon I(?!I)')).toHaveCount(3);
  await expect(guns(page, 'EMP M')).toHaveCount(3);
});

const line = (page: Page, name: string | RegExp) => dialog(page).getByRole('listitem').filter({ has: page.getByRole('checkbox', { name }) });
const box = (page: Page, name: string | RegExp) => dialog(page).getByRole('checkbox', { name });
/** What is left to say about the choice. */
const said = (page: Page) => dialog(page).locator('#gaps-said');

test('of several gaps only the chosen ones are filled, and nothing is asked for again', async ({ page, app, eve }) => {
  market(eve);
  for (const name of ['Republic Fleet 425mm Autocannon', '425mm AutoCannon I']) sell(eve, name, 0, 0);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Alle 2 Teile tauschen' })).toBeVisible({ timeout: 30_000 });
  // More ammunition for the new guns stands with them.
  await expect(line(page, /220mm Vulcan/)).toContainText(/Hail M/);
  await expect(dialog(page).getByRole('listitem')).toHaveCount(2);
  await expect(dialog(page)).toContainText(/kostet in Jita (?!20\.000\.000)/);
  let asked = 0;
  page.on('request', (request) => void (request.url().endsWith('/preise') && asked++));
  // With the keyboard, and the focus stays.
  await box(page, /220mm Vulcan/).focus();
  await page.keyboard.press('Space');
  const one = dialog(page).getByRole('button', { name: 'Das eine Teil tauschen' });
  await expect(one).toHaveAttribute('aria-disabled', 'false');
  await expect(box(page, /220mm Vulcan/)).toBeFocused();
  await expect(box(page, /220mm Vulcan/)).not.toBeChecked();
  await expect(dialog(page)).toContainText('kostet in Jita 20.000.000 ISK');
  await expect(said(page)).toHaveText('1 von 2 gewählt. Der Ersatz kostet in Jita 20.000.000 ISK.');
  await expect(dialog(page).locator('.changes')).toContainText('DPS gleich');
  await expect(dialog(page).getByRole('listitem')).toHaveCount(2);
  await accessible(page, 'one chosen');
  await box(page, /Shield Extender/).uncheck();
  await expect(said(page)).toHaveText('Es ist nichts ausgewählt. Setz mindestens ein Häkchen.');
  const none = dialog(page).getByRole('button', { name: 'Teile tauschen', exact: true });
  await expect(none).toHaveAttribute('aria-disabled', 'true');
  await none.click({ force: true });
  await expect(dialog(page)).toHaveCount(1);
  await accessible(page, 'none chosen');
  await box(page, /Shield Extender/).check();
  await expect(one).toHaveAttribute('aria-disabled', 'false');
  expect(asked).toBe(0);
  await one.click();
  await expect(sign(page)).toHaveAttribute('title', /1 Teil fehlt/);
  await expect(guns(page, GUN)).toHaveCount(3);
  await page.keyboard.press('Control+z');
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
});

test('without the new ammunition the gun that needs it does not go, and that is said', async ({ page, app, eve }) => {
  market(eve);
  for (const type of [id('Hail M'), ...candidates(sde, id('Hail M'), [id(GUN)])]) sell(eve, type, 0, 0);
  for (const type of [id('220mm Vulcan AutoCannon II'), id('Republic Fleet 425mm Autocannon')]) sell(eve, type, 0, 0);
  sell(eve, 'EMP M', 200);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /3 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Alle 3 Teile tauschen' })).toBeVisible({ timeout: 30_000 });
  await expect(line(page, /425mm AutoCannon I /)).toContainText('425mm AutoCannon I nimmt Hail M nicht. Das geht nur zusammen mit dem Ersatz für die Munition.');
  await expect(line(page, /EMP M/)).toContainText('Ohne diese Munition geht 425mm AutoCannon I nicht.');
  await shoot(page, 'auswahl-alle');
  await box(page, /EMP M/).uncheck();
  await expect(said(page)).toHaveText(`Ohne das Abgewählte geht es hier nicht für ${GUN}. Wähle das auch ab oder das andere wieder dazu.`, { timeout: 30_000 });
  await expect(dialog(page).getByRole('button', { name: '2 von 3 Teilen tauschen' })).toHaveAttribute('aria-disabled', 'true');
  await expect(dialog(page).getByRole('listitem')).toHaveCount(3);
  await shoot(page, 'auswahl-geht-nicht');
  await accessible(page, 'not without the ammunition');
  // The ammunition alone goes into the old guns.
  await box(page, /EMP M/).check();
  await box(page, /425mm AutoCannon I /).uncheck();
  const two = dialog(page).getByRole('button', { name: '2 von 3 Teilen tauschen' });
  await expect(two).toHaveAttribute('aria-disabled', 'false', { timeout: 30_000 });
  await expect(said(page)).toHaveText(/^\s*2 von 3 gewählt\. /);
  await shoot(page, 'auswahl-zwei');
  await two.click();
  await expect(sign(page)).toHaveAttribute('title', /1 Teil fehlt/);
  await expect(guns(page, 'EMP M')).toHaveCount(3);
  await expect(guns(page, GUN)).toHaveCount(3);
});

test('what does not go without the rest is looked for once more, and that is said', async ({ page, app, eve }) => {
  market(eve);
  for (const type of [id('Hail M'), ...candidates(sde, id('Hail M'), [id(GUN)])]) sell(eve, type, 0, 0);
  sell(eve, 'Republic Fleet 425mm Autocannon', 0, 0);
  sell(eve, 'EMP M', 200);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /3 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(box(page, /425mm AutoCannon I /)).toBeChecked({ timeout: 30_000 });
  await box(page, /EMP M/).uncheck();
  await expect(line(page, /220mm Vulcan AutoCannon II/)).toContainText('Neu gesucht: 425mm AutoCannon I geht nicht ohne das, was du abgewählt hast.', { timeout: 30_000 });
  await expect(said(page)).toContainText('Neu gesucht, weil es ohne das Abgewählte sonst nicht geht: 220mm Vulcan AutoCannon II.');
  await expect(box(page, /EMP M/)).toBeFocused();
  await shoot(page, 'auswahl-neu-gesucht');
  await accessible(page, 'looked for once more');
  // With the ammunition it is the first one again.
  await box(page, /EMP M/).check();
  await expect(box(page, /425mm AutoCannon I /)).toBeChecked();
  await expect(dialog(page).getByRole('button', { name: 'Alle 3 Teile tauschen' })).toHaveAttribute('aria-disabled', 'false');
});

test('when EVE does not answer nothing is claimed, and it can be asked once more', async ({ page, app, eve }) => {
  market(eve);
  const others = new Set([GUN, 'Large Shield Extender II'].flatMap((name) => candidates(sde, id(name))));
  let isDown = true;
  await page.route('**/preise', async (route) => {
    const response = await route.fetch();
    const answer = (await response.json()) as Prices;
    if (isDown) {
      for (const place of answer.places) {
        if (!place.items.some(({ type }) => others.has(type))) continue;
        [place.pending, place.why] = [false, 'eve'];
        place.items = place.items.map(({ type }) => ({ type, state: 'unknown', found: 0, total: 0 }));
      }
    }
    await route.fulfill({ response, json: answer });
  });
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page)).toContainText(/Ob es dafür Ersatz gibt, ist gerade nicht bekannt: .*Large Shield Extender II/, { timeout: 30_000 });
  await expect(dialog(page)).not.toContainText('keinen Ersatz');
  await expect(dialog(page)).toContainText('EVE antwortet gerade nicht.');
  await expect(dialog(page)).toContainText('Das kann bis zu einer Minute dauern.');
  await shoot(page, 'unbekannt');
  await accessible(page, 'unknown');
  isDown = false;
  await dialog(page).getByRole('button', { name: 'Noch einmal fragen' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Alle 2 Teile tauschen' })).toBeVisible({ timeout: 30_000 });
  // The page may be asking for the next prices already, and the end of the test would take that answer away from the route.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('after too many questions it says when it goes on', async ({ page, app, eve }) => {
  market(eve);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await page.route('**/preise', (route) => route.fulfill({ status: 429, headers: { 'retry-after': '120' }, json: {} }));
  await sign(page).click();
  await panel(page).getByRole('button', { name: `Alternativen zu ${GUN}`, exact: true }).click();
  await expect(dialog(page)).toContainText(/Um \d\d:\d\d Uhr geht es von selbst weiter\./, { timeout: 15_000 });
});

test('what does something else stands apart, and only the added one is paid', async ({ page, app, eve }) => {
  for (const name of ['Rorqual', 'Shield Command Burst II', 'Skirmish Command Burst II', 'Shield Command Burst I']) sell(eve, name, 1_000_000);
  await open(page, app, '[Rorqual, Anderes]\n\n\nShield Command Burst II\nShield Command Burst I');
  await sign(page).click();
  await panel(page).locator('details').evaluate((details: HTMLDetailsElement) => (details.open = true));
  await panel(page).getByRole('button', { name: 'Alternativen zu Shield Command Burst II', exact: true }).click();
  const apart = dialog(page).getByRole('region', { name: 'Macht etwas anderes' });
  await expect(apart).toContainText('Skirmish Command Burst II');
  await expect(apart).not.toContainText('Shield Command Burst I');
  const plain = offer(page, 'Shield Command Burst I');
  await expect(plain).toContainText('Variante');
  await expect(plain).toContainText(/1\.000\.000 ISK.*2 von 2 verfügbar.*Im Fit sind schon 1, zusammen brauchst du 2\./s, { timeout: 15_000 });
  await apart.scrollIntoViewIfNeeded();
  await shoot(page, 'macht-anderes');
});

test('without anything on the market the reason is said, and nothing can be swapped', async ({ page, app, eve }) => {
  market(eve);
  for (const gone of [GUN, 'Large Shield Extender II']) for (const type of candidates(sde, id(gone))) sell(eve, type, 0, 0);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page).getByRole('status')).toHaveText('Für die fehlenden Teile gibt es hier keinen Ersatz, der passt und zu haben ist.', { timeout: 30_000 });
  await expect(dialog(page).getByRole('button', { name: /tauschen/ })).toHaveCount(0);
  // The second time everything is known at once.
  await dialog(page).getByRole('button', { name: 'Schließen' }).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page).getByRole('status')).toHaveText(/keinen Ersatz/, { timeout: 10_000 });
});

test('only one slot, from its menu, and what does not fit stands apart with the amount', async ({ page, app, eve }) => {
  market(eve);
  await open(page, app, readReferenceFits().find(({ name }) => name === 'projectile-short-rifter')!.text);
  await expect(guns(page, '200mm AutoCannon II').first()).toBeVisible();
  await openMenu(guns(page, '200mm AutoCannon II').first());
  await dialog(page).getByRole('button', { name: 'Alternativen', exact: true }).click();
  await expect(dialog(page).getByRole('button', { name: 'nur High-Slot 1' })).toHaveAttribute('aria-pressed', 'true');
  await dialog(page).getByRole('button', { name: /^alle \d$/ }).click();
  await expect(dialog(page).getByRole('region', { name: /passen nicht$/ })).toContainText(/Powergrid: [\d,]+\sMW zu wenig/);
  await dialog(page).getByRole('region', { name: /passen nicht$/ }).scrollIntoViewIfNeeded();
  await shoot(page, 'passt-nicht');
  await dialog(page).getByRole('button', { name: 'nur High-Slot 1' }).click();
  await offer(page, '200mm AutoCannon I').getByRole('button').click();
  await expect(guns(page, '200mm AutoCannon I(?!I)')).toHaveCount(1);
});

for (const [name, way] of [['alternatives', `Alternativen zu ${GUN}`], ['the gaps', 'Lücken füllen']] as const) {
  test(`the window of ${name} says when it cannot be loaded, and opens after the page was loaded again`, async ({ page, app, eve }) => {
    market(eve);
    await open(page, app, FIT);
    await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
    await sign(page).click();
    const button = panel(page).getByRole('button', { name: way, exact: true });
    const cut = (url: URL) => url.pathname.startsWith('/_app/');
    await page.route(cut, (route) => route.abort());
    await button.click();
    await expect(dialog(page).getByRole('alert')).toHaveText('Das ließ sich nicht laden. Prüfe deine Verbindung und lade die Seite neu. Dein Entwurf bleibt.');
    await accessible(page, 'not loaded');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    // It is true the second time as well.
    await button.click();
    await expect(dialog(page).getByRole('alert')).toBeVisible();
    await page.unroute(cut);
    await dialog(page).getByRole('button', { name: 'Seite neu laden' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/, { timeout: 15_000 });
    await sign(page).click();
    await button.click();
    await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText(name === 'alternatives' ? `Alternativen zu 3 × ${GUN}` : /^Lücken füllen/);
    await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  });
}

test('own stock and missing skills of the pilot are shown', async ({ page, app, eve, login }) => {
  market(eve);
  if (!eve.characters.some((c) => c.id === OWNER)) {
    eve.characters.push({ ...eve.characters[0]!, id: OWNER, name: 'Ersatz Testpilot', owner: 'owner-spare', assets: [{ type_id: id('425mm AutoCannon I'), quantity: 3 }] });
  }
  await login(page, OWNER);
  await open(page, app, FIT);
  await page.getByLabel('Skills').selectOption({ label: 'Ersatz Testpilot' }).catch(async () => {
    await page.getByRole('tab', { name: 'Pilot' }).click();
    await page.getByLabel('Skills').selectOption({ label: 'Ersatz Testpilot' });
  });
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await sign(page).click();
  await expect(panel(page).getByText(/Dir fehlt: /).first()).toBeAttached();
  await panel(page).getByRole('button', { name: `Alternativen zu ${GUN}`, exact: true }).click();
  await expect(offer(page, '425mm AutoCannon I')).toContainText(/Hast du: 3 /, { timeout: 15_000 });
  await expect(dialog(page).getByText(/Dir fehlt: .*Specialization \d/).first()).toBeAttached();
  await shoot(page, 'bestand-skills');
  await accessible(page, 'stock');
});

test('a gap for which the pilot only lacks a skill says which one', async ({ page, app, eve, login }) => {
  market(eve);
  for (const name of ['Republic Fleet 425mm Autocannon', '425mm AutoCannon I']) sell(eve, name, 0, 0);
  if (!eve.characters.some((c) => c.id === OWNER + 2)) eve.characters.push({ ...eve.characters[0]!, id: OWNER + 2, name: 'Lernt Testpilot', owner: 'owner-learns' });
  await login(page, OWNER + 2);
  await open(page, app, FIT);
  await page.getByLabel('Skills').selectOption({ label: 'Lernt Testpilot' }).catch(async () => {
    await page.getByRole('tab', { name: 'Pilot' }).click();
    await page.getByLabel('Skills').selectOption({ label: 'Lernt Testpilot' });
  });
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page)).toContainText(new RegExp(`Für ${GUN} gäbe es hier 220mm Vulcan AutoCannon II, aber dir fehlt: .*Specialization \\d`), { timeout: 30_000 });
  await expect(dialog(page)).not.toContainText(new RegExp(`keinen Ersatz.*${GUN}`));
});

test('with the own stock taken off, a part the account has only some of is still missing', async ({ page, app, eve, login }) => {
  market(eve);
  const some = OWNER + 1;
  if (!eve.characters.some((c) => c.id === some)) {
    eve.characters.push({ ...eve.characters[0]!, id: some, name: 'Halber Testpilot', owner: 'owner-half', assets: [{ type_id: id(GUN), quantity: 2 }] });
  }
  await login(page, some);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByText('Bestand abziehen').click();
  await expect(panel(page)).toContainText(`1 × ${GUN}`, { timeout: 15_000 });
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Alle 2 Teile tauschen' })).toBeVisible({ timeout: 30_000 });
  await expect(dialog(page)).not.toContainText('Das hast du schon');
});

const FLEET = 'Republic Fleet 425mm Autocannon';
/** The guns and the extender are missing, and there is one answer to each. */
function twoAnswers(eve: FakeEve) {
  market(eve);
  for (const name of ['220mm Vulcan AutoCannon II', '425mm AutoCannon I']) sell(eve, name, 0, 0);
  sell(eve, 'Hail M', 1);
}
/** What the panel says in all, in millions. */
const inAll = async (page: Page) => {
  await expect(sign(page)).toHaveAttribute('title', /ISK/);
  const [, amount] = /([\d,]+)\sMio/.exec((await sign(page).getAttribute('title'))!)!;
  return Number(amount!.replace(',', '.'));
};
for (const [i, [what, name, count, taken, whole]] of ([
  ['two of the three new guns', FLEET, 2, 50, 110],
  ['all of the old guns', GUN, 3, 20, 20],
  ['all three new guns', FLEET, 3, 20, 110],
] as const).entries()) {
  for (const [on, costs] of [[true, taken], [false, whole]] as const) {
    test(`with ${what} in the own stock, which is ${on ? '' : 'not '}taken off, the gaps cost ${costs} million, and so does the panel`, async ({ page, app, eve, login }) => {
      twoAnswers(eve);
      const owner = 90000085 + i;
      if (!eve.characters.some((c) => c.id === owner)) eve.characters.push({ ...eve.characters[0]!, id: owner, name: `Lager ${i} Testpilot`, owner: `owner-gaps-${i}`, assets: [{ type_id: id(name), quantity: count }, { type_id: id('Damage Control II') }] });
      await login(page, owner);
      await open(page, app, FIT);
      await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
      await sign(page).click();
      const use = panel(page).getByLabel('Bestand abziehen');
      if (on) await use.check();
      if (on && name === GUN) await expect(sign(page)).toHaveAttribute('title', /1 Teil fehlt/);
      const before = await inAll(page);
      if (name === FLEET) {
        await panel(page).getByRole('button', { name: `Alternativen zu ${GUN}`, exact: true }).click();
        await expect(offer(page, FLEET)).toContainText(on ? (count === 2 ? /30\.000\.000 ISK.*Hast du: 2 / : /^(?!.*90\.000\.000).*Hast du: 3 /s) : /90\.000\.000 ISK.*Hast du: /s, { timeout: 15_000 });
        await page.keyboard.press('Escape');
      }
      await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
      const all = dialog(page).getByRole('button', { name: /tauschen$/ });
      await expect(all).toBeVisible({ timeout: 30_000 });
      await expect(dialog(page)).toContainText(new RegExp(`kostet in Jita ${costs}\\.000\\.000 ISK`));
      if (name === GUN && !on) await expect(dialog(page)).toContainText(`Das hast du schon, es bleibt: ${GUN}.`);
      await all.click();
      await expect(sign(page)).toHaveAttribute('title', name === GUN && !on ? /1 Teil fehlt/ : /alle Teile verfügbar/);
      expect(Math.abs((await inAll(page)) - before - costs)).toBeLessThan(0.6);
    });
  }
}

test('the sum of the gaps says that it is more when something of it cannot be had', async ({ page, app, eve }) => {
  twoAnswers(eve);
  // No other ammunition anywhere.
  for (const { id } of sde.typesInCategory(8)) sell(eve, id, 0, 0);
  sell(eve, FLEET, 0, 0);
  // They hold more of the ammunition, of which there is too little already.
  sell(eve, '220mm Vulcan AutoCannon II', 1_200_000);
  sell(eve, 'Hail M', 1000, 50);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /3 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Alle 2 Teile tauschen' })).toBeVisible({ timeout: 30_000 });
  await expect(dialog(page)).toContainText('Der Ersatz kostet in Jita etwa 23.720.000 ISK.');
});

test('a window that was opened before the own stock is there says so, and works it out once more', async ({ page, app, eve, login }) => {
  test.setTimeout(90_000);
  twoAnswers(eve);
  await login(page, 90000001);
  const stock = { assets: [{ character: 'Lager', type: id(GUN), quantity: 3, place: 'station:60003760', fitted: false, copy: false, assembled: false }], places: {}, at: new Date().toISOString(), pending: false, naming: false, loading: [], without: [] };
  // First no answer, then one that knows nothing yet, then the stock.
  let answer: object | null = null;
  await page.route('**/bestand?*', (route) => (answer ? route.fulfill({ json: answer }) : route.fulfill({ status: 500, body: '{}' })));
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page)).toContainText('Dein Bestand lädt …');
  await expect(dialog(page).getByRole('button', { name: 'Alle 2 Teile tauschen' })).toBeVisible({ timeout: 30_000 });
  answer = { ...stock, assets: [], at: null, pending: true };
  await page.waitForResponse((response) => response.url().includes('/bestand?') && response.ok(), { timeout: 40_000 });
  await expect(dialog(page)).toContainText('Dein Bestand lädt …');
  answer = stock;
  await expect(dialog(page).getByRole('button', { name: 'Das eine Teil tauschen' })).toBeVisible({ timeout: 60_000 });
  await expect(dialog(page)).toContainText('Neu gerechnet mit deinem Bestand.');
  await expect(dialog(page)).toContainText(`Das hast du schon, es bleibt: ${GUN}.`);
  await expect(dialog(page)).not.toContainText('Dein Bestand lädt …');
  await accessible(page, 'worked out once more');
});

const GYROS = ['Gyrostabilizer I', 'Counterbalanced Compact Gyrostabilizer', 'Gyrostabilizer II'];
/** Three gaps, and the same part is the only answer to each. */
async function threeGyros(page: Page, app: { url: string }, eve: FakeEve, orders: [price: number, remain: number, min: number][] = [[10_000_000, 100_000, 1]]) {
  for (const type of new Set(GYROS.flatMap((name) => [id(name), ...candidates(sde, id(name))]))) sell(eve, type, 0, 0);
  sell(eve, 'Hurricane', 1_000_000);
  for (const { id: location_id, region } of HUBS) eve.orders.set(`${region} ${id('Republic Fleet Gyrostabilizer')}`, orders.map(([price, volume_remain, min_volume]) => ({ price, volume_remain, min_volume, location_id })));
  await open(page, app, `[Hurricane, G]\n${GYROS.join('\n')}`);
  await expect(sign(page)).toHaveAttribute('title', /3 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Alle 3 Teile tauschen' })).toBeVisible({ timeout: 30_000 });
}

test('one answer to three gaps: each row has its own amount and price, and together they are the sum', async ({ page, app, eve }) => {
  await threeGyros(page, app, eve);
  const rows = dialog(page).getByRole('listitem');
  for (const row of await rows.all()) await expect(row).toContainText(/1 × .*[^.\d]10\.000\.000 ISK\s*1 von 1 verfügbar/s);
  await expect(dialog(page)).toContainText('kostet in Jita 30.000.000 ISK');
  await dialog(page).getByRole('checkbox').first().uncheck();
  await expect(dialog(page).getByRole('button', { name: '2 von 3 Teilen tauschen' })).toHaveAttribute('aria-disabled', 'false');
  // The exact price of two comes a moment later.
  await expect(dialog(page)).toContainText('kostet in Jita 20.000.000 ISK', { timeout: 15_000 });
  for (const row of await rows.all()) await expect(row).toContainText(/1 × .*[^.\d]10\.000\.000 ISK\s*1 von 1 verfügbar/s);
  await shoot(page, 'auswahl-gleicher-ersatz');
});

test('in a pause less of what is there can be chosen, with about its price', async ({ page, app, eve }) => {
  await threeGyros(page, app, eve);
  await page.route('**/preise', (route) => route.fulfill({ status: 429, headers: { 'retry-after': '600' }, json: {} }));
  await dialog(page).getByRole('checkbox').first().uncheck();
  await expect(dialog(page)).toContainText(/Um \d\d:\d\d Uhr geht es von selbst weiter\./, { timeout: 15_000 });
  await expect(dialog(page).getByRole('button', { name: '2 von 3 Teilen tauschen' })).toHaveAttribute('aria-disabled', 'false');
  await expect(dialog(page)).toContainText('kostet in Jita etwa 20.000.000 ISK');
  await expect(dialog(page).getByRole('listitem').nth(1)).toContainText('etwa 10.000.000 ISK');
  await dialog(page).getByRole('checkbox').nth(1).uncheck();
  await expect(dialog(page).getByRole('button', { name: 'Das eine Teil tauschen' })).toHaveAttribute('aria-disabled', 'false');
  await expect(dialog(page)).toContainText('kostet in Jita 10.000.000 ISK');
});

test('when the exact answer is that there is less than was guessed, the choice is worked out once more', async ({ page, app, eve }) => {
  await threeGyros(page, app, eve, [[10_000_000, 3, 3], [90_000_000, 1, 1]]);
  await dialog(page).getByRole('checkbox').first().uncheck();
  await expect(said(page)).toContainText('Der Ersatz braucht mehr, als es hier gibt: 2 × Republic Fleet Gyrostabilizer.', { timeout: 15_000 });
  await expect(dialog(page).getByRole('button', { name: '2 von 3 Teilen tauschen' })).toHaveAttribute('aria-disabled', 'true');
});

test('a row that is not chosen says one amount', async ({ page, app, eve }) => {
  market(eve);
  for (const type of [id('Hail M'), ...candidates(sde, id('Hail M'), [id(GUN)])]) sell(eve, type, 0, 0);
  for (const name of ['425mm AutoCannon I', FLEET]) sell(eve, name, 0, 0);
  sell(eve, 'EMP M', 200);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /3 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Alle 3 Teile tauschen' })).toBeVisible({ timeout: 30_000 });
  await expect(line(page, /EMP M/)).toContainText(/480 × EMP M.*96\.000 ISK\s*480 von 480/s);
  await box(page, /EMP M/).uncheck();
  await expect(line(page, /EMP M/)).toContainText(/360 × EMP M.*72\.000 ISK\s*360 von 360/s);
});

test('new guns are asked for without the ammunition, and in a pause the next choice does not wait for them', async ({ page, app, eve }) => {
  market(eve);
  for (const type of [id('Hail M'), ...candidates(sde, id('Hail M'), [id(GUN)])]) sell(eve, type, 0, 0);
  for (const name of ['220mm Vulcan AutoCannon II', FLEET]) sell(eve, name, 0, 0);
  sell(eve, 'EMP M', 200);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /3 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Alle 3 Teile tauschen' })).toBeVisible({ timeout: 30_000 });
  await page.route('**/preise', (route) => route.fulfill({ status: 429, headers: { 'retry-after': '600' }, json: {} }));
  await box(page, /EMP M/).uncheck();
  await expect(dialog(page)).toContainText(/Um \d\d:\d\d Uhr geht es von selbst weiter\./, { timeout: 15_000 });
  // Nobody knows, so nothing is claimed.
  await expect(said(page)).not.toContainText('geht es hier nicht');
  await box(page, /EMP M/).check();
  await box(page, /425mm AutoCannon I /).uncheck();
  await expect(dialog(page).getByRole('button', { name: '2 von 3 Teilen tauschen' })).toHaveAttribute('aria-disabled', 'false');
});

test('a choice that could not be worked out is no end: the next one is', async ({ page, app, eve }) => {
  twoAnswers(eve);
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Alle 2 Teile tauschen' })).toBeVisible({ timeout: 30_000 });
  // Putting in the second gun goes through this.
  await page.evaluate(() => {
    const real = Array.prototype.with;
    Array.prototype.with = function () {
      Array.prototype.with = real;
      throw new Error('for the test');
    };
  });
  await box(page, /Shield Extender/).uncheck();
  await expect(said(page)).toHaveText('Das ließ sich nicht berechnen.');
  await expect(dialog(page).getByRole('button', { name: 'Das eine Teil tauschen' })).toHaveAttribute('aria-disabled', 'true');
  await box(page, /Shield Extender/).check();
  await box(page, /Shield Extender/).uncheck();
  await expect(dialog(page).getByRole('button', { name: 'Das eine Teil tauschen' })).toHaveAttribute('aria-disabled', 'false');
});

test('a gap that was left out stays out when the own stock fills the others, and the focus stays in the window', async ({ page, app, eve, login }) => {
  test.setTimeout(90_000);
  twoAnswers(eve);
  await login(page, 90000001);
  const stock = { assets: [{ character: 'Lager', type: id(GUN), quantity: 3, place: 'station:60003760', fitted: false, copy: false, assembled: false }], places: {}, at: new Date().toISOString(), pending: false, naming: false, loading: [], without: [] };
  let answer: object | null = null;
  await page.route('**/bestand?*', (route) => (answer ? route.fulfill({ json: answer }) : route.fulfill({ status: 500, body: '{}' })));
  await open(page, app, FIT);
  await expect(sign(page)).toHaveAttribute('title', /2 Teile fehlen/);
  await sign(page).click();
  await panel(page).getByRole('button', { name: 'Lücken füllen' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Alle 2 Teile tauschen' })).toBeVisible({ timeout: 30_000 });
  await box(page, /Shield Extender/).uncheck();
  await expect(dialog(page).getByRole('button', { name: 'Das eine Teil tauschen' })).toHaveAttribute('aria-disabled', 'false');
  answer = stock;
  await expect(dialog(page)).toContainText('Neu gerechnet mit deinem Bestand.', { timeout: 60_000 });
  await expect(dialog(page)).toContainText(`Das hast du schon, es bleibt: ${GUN}.`, { timeout: 30_000 });
  await expect(box(page, /Shield Extender/)).not.toBeChecked();
  await expect(box(page, /Shield Extender/)).toBeFocused();
  await expect(dialog(page).getByRole('button', { name: 'Teile tauschen', exact: true })).toHaveAttribute('aria-disabled', 'true');
  // Chosen again it goes, and the box does not vanish under the hand.
  await box(page, /Shield Extender/).check();
  await expect(box(page, /Shield Extender/)).toBeFocused();
  await expect(dialog(page).getByRole('button', { name: 'Das eine Teil tauschen' })).toHaveAttribute('aria-disabled', 'false');
});

for (const [name, part] of [['capital-naglfar', 'Capital Armor Repairer II'], ['laser-long-apocalypse', 'Mega Pulse Laser II'], ['cruise-typhoon', 'Cruise Missile Launcher II']] as const) {
  test(`${name}: 40 candidates in time, and nothing holds the page up for 200 ms, or 350 ms four times slower`, async ({ page, app }) => {
    test.skip(page.viewportSize()!.width < 500, 'The same work.');
    const { text } = readReferenceFits().find((fit) => fit.name === name)!;
    await open(page, app, text);
    const weapon = text.split('\n').map((line) => line.split(',')[0]!).find((line) => line === part) ?? text.split('\n').map((line) => line.split(',')[0]!).findLast((line) => /Laser II|Launcher II|Cannon II/.test(line))!;
    const session = await page.context().newCDPSession(page);
    await sign(page).click();
    await panel(page).locator('details').evaluate((details: HTMLDetailsElement) => (details.open = true));
    for (const rate of [1, 4]) {
      await session.send('Emulation.setCPUThrottlingRate', { rate });
      await page.waitForTimeout(1500);
      await page.evaluate(() => {
        const tasks = ((window as never as { tasks: number[] }).tasks = [] as number[]);
        new PerformanceObserver((list) => list.getEntries().forEach(({ duration }) => tasks.push(Math.round(duration)))).observe({ type: 'longtask' });
      });
      const start = Date.now();
      await panel(page).getByRole('button', { name: `Alternativen zu ${weapon}`, exact: true }).click();
      await expect(dialog(page).getByRole('status')).toHaveText(/passen/, { timeout: 20_000 });
      const took = Date.now() - start;
      await page.waitForTimeout(1500);
      const tasks = await page.evaluate(() => (window as never as { tasks: number[] }).tasks);
      console.log(`${name}, ${weapon}, ${rate}x: ${took} ms, long tasks ${tasks.join(' ') || 'none'}`);
      if (rate === 1) expect(took).toBeLessThan(within(1500));
      // Drawing the 40 rows is one task. On the slow cores, slowed down four times more, it took 210 to 291 ms, and in part 1 212 to 242.
      expect(Math.max(0, ...tasks)).toBeLessThan(within(rate === 1 ? 200 : 350));
      await dialog(page).getByRole('button', { name: 'Schließen' }).click();
    }
  });
}
