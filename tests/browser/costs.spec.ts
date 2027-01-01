import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import postgres from 'postgres';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { HUBS } from '../../src/lib/market/places.ts';
import type { FakeEve } from '../../tools/fake-eve/server.ts';
import { within } from '../limit.ts';
import { expect, forgetPrices, slowScripts, test, tool, withoutDraft } from './server.ts';

const { sde } = initEngineFromFiles();
const id = (name: string) => sde.typeByName(name)!.id;
const ORDERS = 'GET /markets/{id}/orders';

/** The same price for this part at every hub, `least` of them there. `not` has none. */
function sell(eve: FakeEve, name: string, price: number, { count = 1000, not = '', min = 1 } = {}) {
  for (const { id: location_id, region, system } of HUBS) {
    eve.orders.set(`${region} ${id(name)}`, system === not ? [] : [{ price, volume_remain: count, min_volume: min, location_id }]);
  }
}
const panel = (page: Page) => page.getByRole('region', { name: /^Kosten in / });
const sign = (page: Page) => page.getByRole('region', { name: 'Kernwerte' }).getByRole('button', { name: /^(Kosten|Rest)/ });
const hub = (page: Page, name: string) => panel(page).getByRole('group', { name: 'Handelsplatz wählen und vergleichen' }).getByRole('button', { name: new RegExp(`^${name} `) });
const again = (page: Page) => panel(page).getByRole('button', { name: 'Preise neu laden' });
const position = (page: Page, name: string) => panel(page).getByRole('listitem').filter({ hasText: name });
/** What was asked for: place and types. */
function watch(page: Page): { place: string; types: number[] }[] {
  const asked: { place: string; types: number[] }[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname !== '/preise') return;
    const { places, items } = request.postDataJSON() as { places: string[]; items: { type: number }[] };
    asked.push({ place: places[0]!, types: items.map(({ type }) => type) });
  });
  return asked;
}
async function open(page: Page, app: { url: string }, text: string) {
  await page.goto(`${app.url}/werkbank`);
  await page.getByLabel(/^Fit als Text/).fill(text);
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  await expect(sign(page)).toBeVisible();
}
async function unfold(page: Page) {
  const fold = panel(page).locator('details');
  if (!(await fold.evaluate((details: HTMLDetailsElement) => details.open))) await fold.locator('summary').click();
}
/** Lets the time pass until it has asked for the stock 9 times and no longer asks by itself. A slow computer answers late. */
async function untilItEnds(page: Page, asked: () => number) {
  await expect.poll(async () => {
    await page.clock.runFor(61_000);
    return asked();
  }, { timeout: within(20_000) }).toBeGreaterThanOrEqual(9);
}
const accessible = async (page: Page, name: string) => {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name).toBe(true);
};

test.beforeEach(async ({ page, databaseUrl }) => {
  await forgetPrices(databaseUrl);
  await withoutDraft(page);
});

test('without a login every part has its price, and the hubs are compared', async ({ page, app, eve }) => {
  sell(eve, 'Vigil', 500_000.5);
  sell(eve, '125mm Gatling AutoCannon II', 1_250_000, { not: 'Amarr' });
  sell(eve, 'Barrage S', 100.25);
  sell(eve, 'Co-Processor II', 400_000, { count: 1 });
  await open(page, app, '[Vigil, x]\nCo-Processor II\n\n\n125mm Gatling AutoCannon II, Barrage S\n125mm Gatling AutoCannon II, Barrage S');
  // In the head without a click.
  await expect(sign(page)).toHaveAttribute('title', /^Kosten in Jita: 3,4\d\sMio\. ISK, alle Teile verfügbar$/);
  await expect(sign(page)).toHaveAccessibleName(/^Kosten 3,4\d\sMio\..*, zeigen, was die Teile kosten$/);
  await expect(sign(page)).toBeInViewport({ ratio: 1 });
  await sign(page).click();
  await expect(panel(page).getByRole('heading')).toBeFocused();
  await expect(panel(page).getByRole('heading')).toBeInViewport({ ratio: 1 });
  await expect(position(page, '125mm Gatling AutoCannon II')).toHaveText(/2 × 125mm Gatling AutoCannon II\s*2\.500\.000 ISK\s*2 von 2 verfügbar\s*je 1\.250\.000 ISK/);
  await expect(position(page, 'Vigil')).toContainText('500.001 ISK');
  await expect(position(page, 'Barrage S')).toContainText('je 100,25 ISK');
  // The dearest first.
  await expect(panel(page).getByRole('listitem').first()).toContainText('125mm Gatling AutoCannon II');
  await expect(panel(page)).toContainText('Preise von eben');
  await expect(panel(page)).toContainText(/Genau 3\.4\d\d\.\d{3} ISK\./);

  await hub(page, 'Hek').scrollIntoViewIfNeeded();
  await expect(hub(page, 'Hek')).toContainText('alles da');
  await expect(hub(page, 'Amarr')).toHaveAttribute('title', /^Kosten in Amarr: mindestens 9\d\d\.\d{3} ISK, 1 Teil fehlt$/);
  await accessible(page, 'complete');

  // Another hub with the keyboard, and it is read out once.
  await hub(page, 'Amarr').focus();
  await page.keyboard.press('Enter');
  await expect(hub(page, 'Amarr')).toHaveAttribute('aria-pressed', 'true');
  await expect(hub(page, 'Amarr')).toBeFocused();
  await expect(panel(page).getByRole('status')).toHaveText(/^Kosten in Amarr: mindestens .* ISK, 1 Teil fehlt\.\s*$/);
  await expect(sign(page)).toHaveAttribute('title', /^Kosten in Amarr: mindestens .*1 Teil fehlt/);
  await expect(sign(page)).toContainText('! 1 fehlt');
  await expect(panel(page).getByRole('listitem').first()).toHaveText(/2 × 125mm Gatling AutoCannon II\s*!\s*kein passendes Angebot/);
  await expect(panel(page)).not.toContainText('Genau');
  await accessible(page, 'one missing');
  for (const target of await panel(page).locator('button:visible, summary:visible, label:visible').all()) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await open(page, app, '[Vigil, x]');
  await expect(sign(page)).toHaveAttribute('title', /^Kosten in Amarr/);
});

test('only some there, or only for those who buy more', async ({ page, app, eve }) => {
  sell(eve, 'Merlin', 300_000);
  sell(eve, 'Light Neutron Blaster II', 2_000_000, { count: 1 });
  sell(eve, 'Null S', 100, { count: 100_000, min: 50_000 });
  await open(page, app, '[Merlin, x]\n\n\nLight Neutron Blaster II, Null S\nLight Neutron Blaster II, Null S\nLight Neutron Blaster II, Null S');
  await expect(sign(page)).toHaveAttribute('title', /etwa 6,30\sMio\. ISK, ohne 1 Teil ganz ohne Angebot, 2 Teile fehlen/);
  await expect(position(page, 'Light Neutron Blaster II')).toContainText('nur 1 von 3 verfügbar, es fehlen 2');
  await expect(position(page, 'Null S')).toContainText('kein passendes Angebot');
  // The rows are what is there, so they are less than the total.
  await expect(panel(page).locator('.total')).toContainText('Fehlende Stücke sind mitgerechnet.');
  // The word for an estimate has room in every sum.
  const before = page.viewportSize()!;
  for (const [width, height] of before.width < 700 ? [[360, 740]] as const : [[1366, 650], [1920, 950]] as const) {
    await page.setViewportSize({ width, height });
    if (width < 1500) await sign(page).click();
    await expect(hub(page, 'Hek')).toContainText('etwa');
    for (const target of [sign(page), hub(page, 'Jita'), hub(page, 'Hek')]) {
      expect(await target.evaluate((one) => [...one.querySelectorAll('b, i, small, .value')].every((part) => part.getBoundingClientRect().right <= one.getBoundingClientRect().right)), `${width}`).toBe(true);
    }
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/kosten-etwa-${width}.png` });
  }
  await page.setViewportSize(before);
  // What is missing can be read on a phone, and the place in the head where there is room.
  if (page.viewportSize()!.width < 700) {
    for (const part of ['.name', '.there']) expect((await position(page, 'Light Neutron Blaster II').locator(part).boundingBox())!.width, part).toBeGreaterThan(150);
    await accessible(page, 'phone');
  } else {
    const place = sign(page).locator('.more');
    await expect(place).toBeVisible();
    expect(await place.evaluate((one) => one.scrollWidth - one.clientWidth)).toBeLessThanOrEqual(0);
  }
});

test('after a change only new parts are asked for, once, and the number never jumps to nothing', async ({ page, app, eve }) => {
  for (const name of ['Punisher', 'Small Armor Repairer II', 'Heat Sink II', 'Reactor Control Unit II']) sell(eve, name, 1_000_000);
  const asked = watch(page);
  await open(page, app, '[Punisher, x]\nSmall Armor Repairer II');
  await expect(sign(page)).toHaveAttribute('title', /2,00\sMio\. ISK, alle/);
  await panel(page).getByRole('group').scrollIntoViewIfNeeded().catch(() => undefined);
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  const before = asked.length;
  await page.evaluate(() => {
    const values = ((window as never as { values: string[] }).values = [] as string[]);
    const value = document.querySelector('.sign .value')!;
    new MutationObserver(() => values.push(value.textContent!)).observe(value, { subtree: true, characterData: true, childList: true });
  });
  const add = async (slot: number, name: string) => {
    await page.getByRole('region', { name: 'Low-Slots', exact: true }).getByRole('button', { name: new RegExp(`^Platz ${slot} `) }).click();
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await add(2, 'Heat Sink II');
  await add(3, 'Reactor Control Unit II');
  await expect(sign(page)).toHaveAttribute('title', /4,00\sMio\. ISK, alle/);
  const jita = asked.slice(before).filter(({ place }) => place === 'station:60003760').flatMap(({ types }) => types);
  expect(jita.toSorted()).toEqual([id('Heat Sink II'), id('Reactor Control Unit II')].toSorted());
  // Undo is known already.
  const known = asked.filter(({ place }) => place === 'station:60003760').length;
  await page.keyboard.press('Control+z');
  await expect(sign(page)).toHaveAttribute('title', /3,00\sMio\. ISK, alle/);
  await page.waitForTimeout(800);
  expect(asked.filter(({ place }) => place === 'station:60003760')).toHaveLength(known);
  for (const value of await page.evaluate(() => (window as never as { values: string[] }).values)) expect(value).toMatch(/^[234],00\sMio\.\sISK$/);
  // Nobody has asked for it, so nothing of it is read out.
  await expect(panel(page).getByRole('status')).toHaveText('');
});

test('until a new part has its price the head says that it loads, and nothing about what can be had', async ({ page, app, eve }) => {
  for (const name of ['Punisher', 'Small Armor Repairer II', 'Heat Sink II']) sell(eve, name, 1_000_000);
  await open(page, app, '[Punisher, x]\nSmall Armor Repairer II');
  await expect(sign(page)).toHaveAttribute('title', /2,00\sMio\. ISK, alle/);
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  await page.route('**/preise', async (route) => (await held, await route.continue()));
  const before = await sign(page).boundingBox();
  await page.getByRole('region', { name: 'Low-Slots', exact: true }).getByRole('button', { name: /^Platz 2 / }).click();
  await page.keyboard.type('Heat Sink II');
  await page.keyboard.press('Enter');
  await expect(sign(page)).toHaveAttribute('title', /^Kosten in Jita: 2,00\sMio\. ISK, die Preise laden …$/);
  await expect(sign(page)).toContainText('lädt …');
  await expect(panel(page)).not.toContainText('verfügbar.');
  await expect(hub(page, 'Jita')).toContainText('2,00');
  await expect(hub(page, 'Jita')).not.toContainText('alles da');
  const { width, height } = (await sign(page).boundingBox())!;
  expect({ width, height }).toEqual({ width: before!.width, height: before!.height });
  go();
  await expect(sign(page)).toHaveAttribute('title', /3,00\sMio\. ISK, alle/);
  await expect(sign(page)).not.toContainText('lädt');
});

test('without a net the prices come as soon as it is back', async ({ page, app, eve, context }) => {
  for (const name of ['Punisher', 'Small Armor Repairer II', 'Heat Sink II']) sell(eve, name, 1_000_000);
  await open(page, app, '[Punisher, x]\nSmall Armor Repairer II');
  await expect(sign(page)).toHaveAttribute('title', /2,00\sMio\. ISK, alle/);
  await context.setOffline(true);
  await page.getByRole('region', { name: 'Low-Slots', exact: true }).getByRole('button', { name: /^Platz 2 / }).click();
  await page.keyboard.type('Heat Sink II');
  await page.keyboard.press('Enter');
  await expect(panel(page)).toContainText('Die Preise ließen sich nicht laden.');
  // Now the next try is 10 s away.
  await page.waitForTimeout(8500);
  await context.setOffline(false);
  await expect(sign(page)).toHaveAttribute('title', /3,00\sMio\. ISK, alle/, { timeout: 4000 });
});

test('another fit on the same page keeps the known prices, and never shows the total of the one before', async ({ page, app, eve }) => {
  for (const name of ['Probe', 'Signal Amplifier II', 'Inertial Stabilizers II']) sell(eve, name, 1_000_000);
  await open(page, app, '[Probe, x]\nSignal Amplifier II');
  await expect(sign(page)).toHaveAttribute('title', /2,00\sMio\. ISK, alle/);
  const asked = watch(page);
  await tool(page, 'Anderen Fit oder anderes Schiff wählen');
  await page.getByLabel(/^Fit als Text/).fill('[Probe, y]\nInertial Stabilizers II\nInertial Stabilizers II');
  await page.getByRole('button', { name: 'Fit zeigen' }).click();
  // The ship is known already.
  await expect(sign(page)).toHaveAttribute('title', /mindestens 1,00\sMio\. ISK, die Preise laden …/, { timeout: 400 });
  await expect(sign(page)).toHaveAttribute('title', /3,00\sMio\. ISK, alle/);
  expect(asked.filter(({ place }) => place === 'station:60003760').map(({ types }) => types)).toEqual([[id('Inertial Stabilizers II')]]);
});

test('what EVE is slow with comes by itself', async ({ page, app, eve }) => {
  sell(eve, 'Tristan', 1_000_000);
  eve.delayMs = 4000;
  try {
    const asked = watch(page);
    await open(page, app, '[Tristan, x]');
    await expect(sign(page)).toHaveAttribute('title', /die Preise laden/);
    await expect(sign(page)).toHaveAttribute('title', /1,00\sMio\. ISK, alle/, { timeout: 15_000 });
    expect(asked.filter(({ place }) => place === 'station:60003760').length).toBe(2);
  } finally {
    eve.delayMs = 0;
  }
});

test('mutated modules have no price, and implants count on request', async ({ page, app, eve }) => {
  sell(eve, 'Hawk', 1_000_000);
  sell(eve, 'High-grade Crystal Alpha', 50_000_000);
  const asked = watch(page);
  await open(page, app, '{"name":"x","description":"","ship_type_id":11379,"items":[{"type_id":47793,"flag":"MedSlot0","quantity":1}]}');
  await expect(sign(page)).toHaveAttribute('title', /mindestens 1,00\sMio\. ISK, 1 Teil ohne Preis/);
  await expect(position(page, 'Abyssal')).toContainText('Mutierte Module gibt es nicht am Markt, nur über Verträge.');
  await expect(position(page, 'Abyssal')).not.toContainText(/\d ISK/);
  expect(asked.flatMap(({ types }) => types)).not.toContain(47793);

  await open(page, app, '[Hawk, x]\n\n\n\n\nHigh-grade Crystal Alpha');
  await expect(sign(page)).toHaveAttribute('title', /1,00\sMio\. ISK, alle/);
  expect(asked.flatMap(({ types }) => types)).not.toContain(id('High-grade Crystal Alpha'));
  if (page.viewportSize()!.width > 1000) await sign(page).click();
  await panel(page).getByRole('checkbox', { name: '1 Implantat oder Booster mitrechnen' }).check();
  await expect(sign(page)).toHaveAttribute('title', /51,0\sMio\. ISK, alle/);
});

test('undo by key works right after a click on a checkbox', async ({ page, app, eve }) => {
  sell(eve, 'Hawk', 1_000_000);
  await open(page, app, '[Hawk, x]\n\n\n\n\nHigh-grade Crystal Alpha');
  const tab = page.getByRole('tab', { name: /^Laderäume/ });
  if (await tab.count()) await tab.click();
  const implant = page.getByRole('region', { name: 'Implantate', exact: true }).getByRole('button', { name: /Crystal Alpha/ });
  await page.getByRole('region', { name: 'Booster', exact: true }).getByRole('button').click();
  await page.keyboard.type('standard blue pill booster');
  await page.keyboard.press('Enter');
  const booster = page.getByRole('region', { name: 'Booster', exact: true }).getByRole('button', { name: /Blue Pill/ });
  await expect(booster).toHaveCount(1);
  if (page.viewportSize()!.width > 1000) await sign(page).click();
  await panel(page).getByRole('checkbox', { name: /Implantat/ }).click();
  await page.keyboard.press('Control+z');
  await expect(booster).toHaveCount(0);
  await expect(implant).toHaveCount(1);
});

for (const [status, words] of [[500, 'Die Preise ließen sich nicht laden.'], [413, 'Die Preise ließen sich nicht laden.'], [429, 'Das waren zu viele Abfragen in kurzer Zeit.']] as const) {
  test(`an answer ${status} is no price and no missing part`, async ({ page, app, eve }) => {
    sell(eve, 'Incursus', 1_000_000);
    await page.route('**/preise', (route) => route.fulfill({ status, headers: { 'retry-after': '4' }, json: { message: 'x' } }));
    await open(page, app, '[Incursus, x]');
    await expect(panel(page)).toContainText(`${words} Fitsune fragt gleich von selbst noch einmal.`);
    await expect(sign(page)).not.toHaveAttribute('title', /fehl|[1-9] ISK|\b0 ISK/);
    await unfold(page);
    await expect(position(page, 'Incursus')).toContainText('Preis unbekannt');
    await expect(sign(page)).toContainText('unbekannt');
    await expect(position(page, 'Incursus')).not.toContainText(/Angebot|ISK/);
    await accessible(page, `${status}`);
    await page.unroute('**/preise');
    await expect(sign(page)).toHaveAttribute('title', /1,00\sMio\. ISK, alle/, { timeout: 15_000 });
    await expect(panel(page)).not.toContainText(words);
  });
}

for (const [why, words] of [
  ['eve', 'EVE antwortet gerade nicht. Die Teile kann es trotzdem geben.'],
  ['limit', 'Das waren zu viele Preisabfragen. In spätestens 15 Minuten geht es weiter.'],
  ['type', 'Für manche Teile kennt Fitsune hier keinen Markt.'],
] as const) {
  test(`the panel says why a price is unknown: ${why}`, async ({ page, app }) => {
    const items = [{ type: id('Atron'), state: 'unknown', found: 0, total: 0 }];
    await page.route('**/preise', (route) => route.fulfill({ json: { places: [{ id: 'x', name: 'x', at: null, pending: false, why, items }] } }));
    await open(page, app, '[Atron, x]');
    // Nothing else is said.
    await expect(panel(page).getByText(words)).toHaveText(new RegExp(`^${words}\\s*$`));
    await expect(again(page)).toBeEnabled();
    await expect(sign(page)).toContainText('unbekannt');
  });
}

test('in a laptop window the costs are one tab, and the head leads there', async ({ page, app, eve }) => {
  test.skip(page.viewportSize()!.width < 700);
  await page.setViewportSize({ width: 1366, height: 650 });
  sell(eve, 'Slasher', 1_000_000);
  const asked = watch(page);
  await open(page, app, '[Slasher, x]');
  await expect(sign(page)).toHaveAttribute('title', /1,00\sMio\. ISK, alle/);
  await expect(sign(page)).toBeInViewport({ ratio: 1 });
  // Nobody sees the comparison, so nobody asks for it.
  await page.waitForTimeout(1500);
  expect(asked.map(({ place }) => place)).toEqual(['station:60003760']);
  await sign(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Kosten' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page).getByRole('heading')).toBeFocused();
  await expect(hub(page, 'Hek')).toContainText('alles da');
  expect(asked.map(({ place }) => place)).toEqual(HUBS.map(({ id }) => `station:${id}`));
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await accessible(page, 'tab');
});

test('prices are asked for again at any time, and it is said from when they are', async ({ page, app, eve }) => {
  sell(eve, 'Kestrel', 1_000_000);
  const asked = watch(page);
  await open(page, app, '[Kestrel, x]');
  await expect(sign(page)).toHaveAttribute('title', /1,00\sMio\. ISK, alle/);
  if (page.viewportSize()!.width > 1000) await sign(page).click();
  const before = asked.length;
  await again(page).click();
  await expect.poll(() => asked.slice(before).map(({ place }) => place)).toContain('station:60003760');
  await expect(panel(page).getByText(/^Gefragt\. Diese Preise hat EVE um \d\d:\d\d Uhr herausgegeben\. Neue gibt es dort nur alle 5 Minuten\.$/)).toBeVisible();
  await expect(sign(page)).toHaveAttribute('title', /1,00\sMio\. ISK, alle/);
  await accessible(page, 'asked again');
});

test('a visitor chooses the hubs, the browser remembers them, and one alone is no comparison', async ({ page, app, eve }) => {
  sell(eve, 'Condor', 1_000_000);
  const asked = watch(page);
  await open(page, app, '[Condor, x]');
  if (page.viewportSize()!.width > 1000) await sign(page).click();
  const ways = panel(page).getByRole('button', { name: 'Plätze wählen' });
  await ways.click();
  const choice = panel(page).getByRole('group', { name: 'Welche Handelsplätze willst du sehen?' });
  await expect(choice.getByRole('checkbox')).toHaveCount(5);
  await accessible(page, 'choice');
  for (const name of ['Dodixie', 'Rens', 'Hek']) await choice.getByRole('checkbox', { name }).uncheck();
  await page.keyboard.press('Escape');
  await expect(choice).toBeHidden();
  const places = panel(page).getByRole('group', { name: 'Handelsplatz wählen und vergleichen' });
  await expect(places.getByRole('button')).toHaveText([/^\s*Jita/, /^\s*Amarr/]);
  asked.length = 0;
  await open(page, app, '[Condor, x]');
  await expect(places.getByRole('button')).toHaveCount(2);
  await places.scrollIntoViewIfNeeded();
  await expect(hub(page, 'Amarr')).toContainText('alles da');
  expect([...new Set(asked.map(({ place }) => place))]).toEqual(['station:60003760', 'station:60008494']);
  await ways.click();
  await choice.getByRole('checkbox', { name: 'Jita' }).uncheck();
  await expect(choice.getByRole('checkbox', { name: 'Amarr' })).toBeDisabled();
  await expect(choice).toContainText('Einer muss bleiben.');
  await page.keyboard.press('Escape');
  await expect(places).toHaveCount(0);
  await expect(panel(page).getByRole('heading')).toHaveText('Kosten in Amarr');
  await expect(sign(page)).toHaveAttribute('title', /^Kosten in Amarr: 1,00\sMio\./);
});

test('an account sees its own places in its order, and one that refuses is not asked', async ({ page, app, eve, login, databaseUrl }) => {
  const TRADER = 90000054;
  const [COURT, CLOSED] = [1_045_000_000_011, 1_045_000_000_012];
  const name = 'Südhof - Markt der Allianz auf dem Keepstar';
  if (!eve.characters.some(({ id }) => id === TRADER)) eve.characters.push({ ...eve.characters[0]!, id: TRADER, name: 'Handel 4 Testpilot', owner: 'owner-trade-4' });
  eve.structures.set(COURT, { name, orders: [{ type_id: id('Merlin'), price: 750_000, volume_remain: 5, min_volume: 1, location_id: COURT } as never] });
  eve.structures.set(CLOSED, { name: 'Südhof - Geschlossen', orders: [] });
  sell(eve, 'Merlin', 1_000_000);
  await login(page, TRADER);
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`delete from market_place where account_id = (select account_id from character where id = ${TRADER})`;
  await sql.end();
  await page.goto(`${app.url}/einkauf/plaetze`);
  await page.getByLabel(/^Station oder Struktur/).fill('südhof');
  await page.getByRole('button', { name: 'Suchen' }).click();
  await page.getByRole('button', { name: /^Hinzufügen ?: .*Allianz/ }).click();
  await expect(page.locator('ol .card h2')).toHaveCount(6);
  await page.getByRole('button', { name: /^Hinzufügen ?: .*Geschlossen/ }).click();
  await expect(page.locator('ol .card h2')).toHaveCount(7);
  for (const hub of ['Amarr', 'Dodixie', 'Rens', 'Hek']) await page.getByRole('button', { name: new RegExp(`^Entfernen ?: ${hub}`) }).click();
  await expect(page.locator('ol .card h2')).toHaveCount(3);
  await page.getByRole('button', { name: /Allianz.* nach oben/ }).click();
  await expect(page.locator('ol .card h2').first()).toContainText('Allianz');
  const db = postgres(databaseUrl, { max: 1 });
  await db`update structure_access set refused = true where structure_id = ${CLOSED}`;
  await db.end();

  const asked = watch(page);
  await open(page, app, '[Merlin, x]');
  // The first one is the standard.
  await expect(sign(page)).toHaveAttribute('title', `Kosten in ${name}: 750.000 ISK, alle Teile verfügbar`);
  if (page.viewportSize()!.width > 1000) await sign(page).click();
  const places = panel(page).getByRole('group', { name: 'Handelsplatz wählen und vergleichen' });
  await expect(places.getByRole('button')).toHaveText([/Allianz/, /^\s*Jita/, /Geschlossen.*kein Zugang/s]);
  await places.scrollIntoViewIfNeeded();
  await expect(hub(page, 'Jita')).toContainText('alles da');
  await accessible(page, 'own places');
  await places.getByRole('button', { name: /Geschlossen/ }).click();
  await expect(panel(page)).toContainText('Du hast hier keinen Zugang zum Markt.');
  await again(page).click();
  await expect(panel(page).getByRole('link', { name: 'Plätze wählen' })).toHaveAttribute('href', '/einkauf/plaetze');
  await page.waitForTimeout(500);
  expect([...new Set(asked.map(({ place }) => place))]).toEqual([`structure:${COURT}`, 'station:60003760']);
  // The place of an account does not stay in the browser.
  await places.getByRole('button', { name: /Allianz/ }).click();
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(String(COURT));
});

for (const early of [true, false]) {
  test(`what is typed stays when the characters are brought up to date, typed ${early ? 'before' : 'after'} the scripts are there`, async ({ page, app, eve, login }) => {
    const TYPIST = early ? 90000996 : 90000997;
    if (!eve.characters.some(({ id }) => id === TYPIST)) eve.characters.push({ ...eve.characters[0]!, id: TYPIST, name: early ? 'Früh Testpilot' : 'Danach Testpilot', owner: `owner-typing-${early}` });
    // The answer waits, so that something is typed when the data comes anew. The page after the login must not have it before.
    let answer = () => {};
    const typed = new Promise<void>((done) => (answer = done));
    await page.route('**/sync', async (route) => {
      await typed;
      // The one of the page before has gone with it.
      await route.continue().catch(() => {});
    });
    await login(page, TYPIST);
    if (early) await slowScripts(page);
    const asked = page.waitForRequest('**/sync');
    const synced = page.waitForResponse('**/sync');
    const renewed = page.waitForResponse('**/__data.json*');
    await page.goto(`${app.url}/einkauf/plaetze`, { waitUntil: 'commit' });
    const field = page.getByLabel(/^Station oder Struktur/);
    if (!early) await asked;
    await field.fill('südhof');
    await asked;
    answer();
    await synced;
    await renewed;
    await page.waitForTimeout(500);
    await expect(field).toHaveValue('südhof');
  });
}

test('what the account has already is said, and taken off only on request', async ({ page, app, eve, login }) => {
  const OWNER = 90000065;
  const HOME = 1_045_000_000_021;
  const item = (name: string, more: object) => ({ type_id: id(name), ...more });
  eve.structures.set(HOME, { name: 'Hof <b>am Rand</b>', dock: [], orders: [] });
  eve.characters.push({
    ...eve.characters[0]!, id: OWNER, name: 'Handel 6 Testpilot', owner: 'owner-trade-6',
    assets: [
      item('Merlin', { quantity: 1 }),
      item('Warrior II', { quantity: 2 }),
      item('Warrior II', { quantity: 1, location_id: HOME, location_type: 'item' }),
      item('Rifter', { item_id: 5, is_singleton: true, location_id: 60008494 }),
      item('Damage Control II', { location_id: 5, location_type: 'item', location_flag: 'LoSlot0' }),
    ],
  });
  sell(eve, 'Merlin', 1_000_000);
  sell(eve, 'Warrior II', 1000);
  sell(eve, 'Damage Control II', 500_000);
  await login(page, OWNER);
  await open(page, app, '[Merlin, x]\nDamage Control II\n\n\n\nWarrior II x5');
  if (page.viewportSize()!.width > 1000) await sign(page).click();
  // The whole of it is behind this line where all panels are in sight.
  await expect(panel(page).locator('summary')).toHaveText(/3 Teile, 1 hast du schon/);
  // What takes it off is in sight without unfolding anything.
  await panel(page).locator('details').evaluate((details: HTMLDetailsElement) => void (details.open = false));
  await expect(panel(page).getByLabel('Bestand abziehen')).toBeVisible();
  await unfold(page);
  await expect(panel(page)).toContainText('Habe ich schon: 1 von 3 Teilen, 1 zum Teil, Bauort Jita.');
  await expect(panel(page)).toContainText('Stand von eben');
  await expect(position(page, 'Warrior II')).toContainText('Hast du: 2 am Bauort (Handel 6 Testpilot), 1 in Struktur ohne Zugang (Handel 6 Testpilot), fehlt: 2');
  await expect(position(page, 'Damage Control II')).not.toContainText('Hast du');
  // Off until the player wants it.
  await expect(sign(page)).toHaveAttribute('title', /1,51\sMio\. ISK/);
  await accessible(page, 'own stock');
  await panel(page).getByLabel('Bestand abziehen').check();
  await expect(sign(page)).toHaveAttribute('title', /502\.000 ISK.*, nach Abzug deines Bestands$/);
  await expect(sign(page)).toHaveAccessibleName(/^Rest\snach Abzug deines Bestands/);
  await expect(panel(page)).toContainText('Aus deinem Bestand:');
  await panel(page).getByLabel('Verbautes zählt mit').check();
  await expect(sign(page)).toHaveAttribute('title', /: 2\.000 ISK/);
  await expect(position(page, 'Damage Control II')).toContainText('1 in Amarr');
  await accessible(page, 'stock taken off');
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain('Hof');

  // Nothing of it is left for a visitor.
  await page.goto(app.url);
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await open(page, app, '[Merlin, x]');
  if (page.viewportSize()!.width > 1000) await sign(page).click();
  await expect(panel(page)).toContainText('1.000.000');
  await expect(panel(page)).not.toContainText('Habe ich schon');
});

test('ten places are all in sight with the way to the parts, and long names show what differs', async ({ page, app, eve, login, databaseUrl }) => {
  const TRADER = 90000055;
  if (!eve.characters.some(({ id }) => id === TRADER)) eve.characters.push({ ...eve.characters[0]!, id: TRADER, name: 'Handel 5 Testpilot', owner: 'owner-trade-5' });
  sell(eve, 'Merlin', 1_000_000);
  await login(page, TRADER);
  const far = ['Nord', 'Ost', 'Süd', 'West', 'Mitte'].map((end) => `Perimeter Südhof VII - Moon 14 - Handelshaus der Allianz ${end}`);
  const sql = postgres(databaseUrl, { max: 1 });
  const [{ account }] = (await sql`select account_id as account from character where id = ${TRADER}`) as unknown as [{ account: string }];
  await sql`delete from market_place where account_id = ${account}`;
  const names = [...HUBS.map(({ id, region, system }) => ({ id, region, name: system })), ...far.map((name, i) => ({ id: 60_900_001 + i, region: 10000002, name }))];
  await sql`insert into market_place ${sql(names.map(({ id, region, name }, position) => ({ account_id: account, kind: 'station', place_id: id, position, isk_per_m3: 0, name, region_id: region })))}`;
  await sql.end();
  await open(page, app, '[Merlin, x]');
  const { width, height } = page.viewportSize()!;
  const places = panel(page).getByRole('group', { name: 'Handelsplatz wählen und vergleichen' });
  await expect(places.getByRole('button')).toHaveCount(10);
  for (const [i, name] of far.entries()) {
    const one = places.getByRole('button').nth(5 + i);
    await expect(one).toHaveAccessibleName(new RegExp(name));
    await expect(one).toHaveAttribute('title', new RegExp(name));
    const seen = one.locator('.name [aria-hidden=true]');
    const end = name.split(' ').at(-1)!;
    await expect(seen).toHaveText(`Perimeter … ${end}`);
    // At least so much of what differs is in sight.
    const [right, bottom] = await seen.evaluate((label) => {
      const text = label.firstChild as Text;
      const range = document.createRange();
      const from = text.data.lastIndexOf(' ') + 1;
      range.setStart(text, from);
      range.setEnd(text, from + 3);
      const [word, box] = [range.getBoundingClientRect(), label.closest('.name')!.getBoundingClientRect()];
      return [box.right - word.right, box.bottom - word.bottom];
    });
    expect.soft(right, name).toBeGreaterThanOrEqual(0);
    expect.soft(bottom, name).toBeGreaterThanOrEqual(-3);
  }
  await expect(places.getByRole('button').first()).toHaveText(/^\s*Jita/);
  if (width >= 1800) {
    for (const part of [...(await places.getByRole('button').all()), panel(page).locator('summary')]) {
      const box = (await part.boundingBox())!;
      expect.soft(box.height).toBeGreaterThanOrEqual(44);
      // Above the line at the lower edge of the window.
      expect.soft(box.y + box.height).toBeLessThanOrEqual(height - 24);
    }
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
  }
  await accessible(page, 'ten places');
});

test.describe('at 1920 x 950 everything but the parts is in sight', () => {
  for (const [count, stocked, worn, gaps] of [5, 10].flatMap((count) => [false, true].flatMap((stocked) => [false, true].flatMap((worn) => [0, 2].map((gaps) => [count, stocked, worn, gaps] as const))))) {
    test(`${count} places, ${stocked ? 'with' : 'without'} stock, ${worn ? 'with' : 'without'} implants, ${gaps} missing`, async ({ page, app, eve, login, databaseUrl }) => {
      test.skip(page.viewportSize()!.width < 700);
      await page.setViewportSize({ width: 1920, height: 950 });
      const OWNER = stocked ? 90000066 : 90000067;
      // With something in a ship there is one more switch.
      const assets = stocked ? [{ type_id: id('Merlin') }, { type_id: id('Warrior II'), quantity: 2 }, { type_id: id('Rifter'), item_id: 5, is_singleton: true }, { type_id: id('Damage Control II'), location_id: 5, location_type: 'item', location_flag: 'LoSlot0' }] : [];
      if (!eve.characters.some((c) => c.id === OWNER)) eve.characters.push({ ...eve.characters[0]!, id: OWNER, name: `Handel ${OWNER} Testpilot`, owner: `owner-${OWNER}`, assets });
      for (const name of ['Merlin', 'Warrior II', 'High-grade Crystal Alpha']) sell(eve, name, 1_000_000);
      for (const name of ['Damage Control II', '1MN Afterburner II']) sell(eve, name, 1_000_000, { count: gaps ? 0 : 1000 });
      await login(page, OWNER);
      const sql = postgres(databaseUrl, { max: 1 });
      const [{ account }] = (await sql`select account_id as account from character where id = ${OWNER}`) as unknown as [{ account: string }];
      await sql`delete from market_place where account_id = ${account}`;
      const places = [...HUBS.map(({ id, region, system }) => ({ id, region, name: system })), ...['Nord', 'Ost', 'Süd', 'West', 'Mitte'].map((end, i) => ({ id: 60_900_001 + i, region: 10000002, name: `Perimeter Südhof VII - Moon 14 - Handelshaus ${end}` }))];
      await sql`insert into market_place ${sql(places.slice(0, count).map(({ id, region, name }, position) => ({ account_id: account, kind: 'station', place_id: id, position, isk_per_m3: 0, name, region_id: region })))}`;
      await sql.end();
      await open(page, app, `[Merlin, x]\nDamage Control II\n\n1MN Afterburner II\n\n\n\nWarrior II x5${worn ? '\n\nHigh-grade Crystal Alpha' : ''}`);
      const box = panel(page);
      const summary = box.locator('summary');
      const total = box.locator('.total');
      if (gaps) await expect(total).toContainText('2 Teile fehlen');
      else await expect(total).toContainText('alle Teile verfügbar');
      await expect(summary).toContainText(stocked ? '1 hast du schon' : 'nichts davon ganz da');
      const buttons = box.getByRole('group', { name: 'Handelsplatz wählen und vergleichen' }).getByRole('button');
      await expect(buttons).toHaveCount(count);
      const targets = [...(await buttons.all()), summary];
      if (stocked) targets.push(box.locator('label').filter({ hasText: 'Bestand abziehen' }));
      if (worn) targets.push(box.locator('label').filter({ hasText: '1 Implantat' }));
      if (gaps) targets.push(box.getByRole('button', { name: 'Lücken füllen' }));
      const inSight = async (step: string) => {
        const outer = (await page.locator('#panel-costs').boundingBox())!;
        const lower = Math.min(950 - 24, outer.y + outer.height);
        for (const part of [total.locator('b'), ...targets]) {
          const { y, height } = (await part.boundingBox())!;
          expect.soft(y, `${step}: ${await part.innerText()}`).toBeGreaterThanOrEqual(outer.y);
          expect.soft(y + height, `${step}: ${await part.innerText()}`).toBeLessThanOrEqual(lower + 0.5);
        }
        for (const target of targets) expect.soft((await target.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
        expect.soft(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
      };
      await inSight('at first');
      if (stocked) {
        await box.getByLabel('Bestand abziehen').check();
        await expect(sign(page)).toHaveAccessibleName(/^Rest/);
        await inSight('taken off');
      }
      await accessible(page, 'in sight');
      // With one click on it all of the parts are there, the missing ones first.
      const before = await page.locator('#panel-costs').boundingBox();
      await summary.click();
      if (gaps) await expect(box.locator('li').first()).toContainText('kein passendes Angebot');
      else await expect(position(page, 'Damage Control II')).toBeVisible();
      // In sight, and nothing outside of the box has moved. The way to close it again too.
      const outer = (await page.locator('#panel-costs').boundingBox())!;
      expect.soft([outer.x, outer.y, outer.width]).toEqual([before!.x, before!.y, before!.width]);
      for (const part of [summary, ...(await box.locator('li').all()).slice(0, 2)]) await expect.poll(async () => {
        const { y, height } = (await part.boundingBox())!;
        return y >= outer.y - 0.5 && y + height <= outer.y + outer.height + 0.5;
      }, await part.innerText()).toBe(true);
      expect.soft(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight + scrollY)).toBeLessThanOrEqual(0);
    });
  }
});

test('a character that still loads and an answer that never comes do not look like nothing', async ({ page, app, login }) => {
  const now = new Date().toISOString();
  let answer: object | null = { assets: [], places: {}, at: now, pending: true, loading: ['Alt mit allem'], without: [] };
  let asked = 0;
  await page.route('**/bestand?*', (route) => (asked++, answer ? route.fulfill({ json: answer }) : route.fulfill({ status: 500, body: '{}' })));
  await login(page, 90000001);
  await page.clock.install();
  await open(page, app, '[Merlin, x]\nDamage Control II');
  if (page.viewportSize()!.width > 1000) await sign(page).click();
  const summary = panel(page).locator('summary');
  await page.clock.runFor(1000);
  await expect(summary).toContainText('Bestand lädt noch');
  await unfold(page);
  await expect(panel(page)).toContainText('Alt mit allem lädt noch');
  answer = null;
  await untilItEnds(page, () => asked);
  await expect(summary).toContainText('Bestand unvollständig');
  answer = { assets: [], places: {}, at: now, pending: false, loading: [], without: [] };
  await panel(page).getByRole('button', { name: 'Bestand neu laden' }).click();
  await page.clock.runFor(1000);
  await expect(summary).toContainText('nichts davon ganz da');
  await expect(panel(page).getByRole('button', { name: 'Bestand neu laden' })).toHaveCount(0);
  await expect(panel(page)).not.toContainText('lädt noch');
});

test('at 1920 x 950 it is in sight that the own stock is not complete', async ({ page, app, login }) => {
  test.skip(page.viewportSize()!.width < 700);
  await page.setViewportSize({ width: 1920, height: 950 });
  const now = new Date().toISOString();
  let isDown = false;
  let asked = 0;
  await page.route('**/bestand?*', (route) => (asked++, isDown) ? route.fulfill({ status: 500, body: '{}' }) : route.fulfill({ json: { assets: [{ character: 'x', type: id('Merlin'), quantity: 1, place: 'station:60003760', fitted: false, copy: false, assembled: false }], places: {}, at: now, pending: true, loading: ['Alt mit allem'], without: [] } }));
  await login(page, 90000001);
  await page.clock.install();
  await open(page, app, '[Merlin, x]\nDamage Control II\n\n\n\nWarrior II x5\n\nHigh-grade Crystal Alpha');
  const summary = panel(page).locator('summary');
  const isSeen = (words: string) => summary.evaluate((line, words) => {
    const text = [...line.childNodes].find((node) => node.textContent!.includes(words)) as Text | undefined;
    if (!text) return false;
    const range = document.createRange();
    range.setStart(text, text.data.indexOf(words));
    range.setEnd(text, text.data.indexOf(words) + words.length);
    const [seen, box] = [range.getBoundingClientRect(), line.getBoundingClientRect()];
    return seen.left >= box.left && seen.right <= box.right;
  }, words);
  await page.clock.runFor(1000);
  await expect(panel(page).getByLabel('Bestand abziehen')).toBeVisible();
  await expect.poll(() => isSeen('Bestand lädt noch')).toBe(true);
  isDown = true;
  await untilItEnds(page, () => asked);
  await expect(summary).toContainText('Bestand unvollständig');
  expect(await isSeen('Bestand unvollständig')).toBe(true);
});

// Last, because a broken EVE counts for the whole server.
test('when EVE is down that is said, and a click asks again', async ({ page, app, eve }) => {
  sell(eve, 'Breacher', 1_000_000);
  const repair = eve.fail(ORDERS, 503);
  try {
    await open(page, app, '[Breacher, x]');
    await expect(sign(page)).toHaveAttribute('title', /Kosten in Jita: unbekannt, 1 Teil ohne Preis/, { timeout: 20_000 });
    await expect(sign(page)).toContainText('unbekannt');
    await expect(panel(page)).toContainText('EVE antwortet gerade nicht');
    await unfold(page);
    await expect(position(page, 'Breacher')).toContainText('Preis unbekannt');
    await expect(panel(page)).not.toContainText(/kein passendes Angebot|\d ISK/);
    await accessible(page, 'EVE is down');
  } finally {
    repair();
  }
  // The server itself leaves EVE alone for a minute.
  const items = [{ type: id('Breacher'), state: 'available', found: 1, total: 1_000_000 }];
  await page.route('**/preise', (route) => route.fulfill({ json: { places: [{ id: 'x', name: 'x', at: new Date().toISOString(), pending: false, items }] } }));
  await again(page).click();
  await expect(again(page)).toBeFocused();
  await expect(sign(page)).toHaveAttribute('title', /1,00\sMio\. ISK, alle/, { timeout: 20_000 });
  await expect(panel(page).getByRole('status')).toHaveText(/^Kosten in Jita: 1,00\sMio\. ISK, alle Teile verfügbar\.\s+Gefragt\. Diese Preise hat EVE um \d\d:\d\d Uhr herausgegeben\. Neue gibt es dort nur alle 5 Minuten\.$/);
});
