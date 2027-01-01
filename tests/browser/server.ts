import { randomInt } from 'node:crypto';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import postgres from 'postgres';
import { fillLibrary } from '../../tools/dev.ts';
import { startFakeAi, type FakeAi } from '../../tools/fake-ai/server.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { connect } from '../../src/lib/server/db.ts';
import { OWNER, shareOperator } from '../server/ai-payers.ts';
import { gameData, type GameData } from '../server/game-data.ts';
import { startDatabase } from '../server/global-setup.ts';
import { ADDRESS_HEADER, startApp, type App } from '../server/harness.ts';

/** An account may read 60 fits a minute. The tests of the workbench use that up for Mara when all run in one worker. */
export const HANGAR_PILOT = 90000011;
/** For the tests of drafts and saving. The first two share a computer. The tests are spread over all of them because of the limit of reads. */
export const SAVE_PILOTS = [90000012, 90000013, 90000014, 90000016] as const;

/** For the tests that compare fits. */
export const COMPARE_PILOT = 90000015;

type TestFixtures = {
  /** Logs in through the pages, like a player. The operator pays 10 questions to the adviser for the character. */
  login(page: Page, characterId: number): Promise<void>;
  /** For every test: the browser asks nobody but this computer, and for pictures, which it does not get. */
  strangers: void;
};
/** One app, database and fake EVE for all tests of a worker. */
type WorkerFixtures = { eve: FakeEve; ai: FakeAi; data: GameData; databaseUrl: string; app: App };

export const test = base.extend<TestFixtures, WorkerFixtures>({
  eve: [
    async ({}, use) => {
      const eve = await startFakeEve();
      eve.characters.push({ ...eve.characters[0]!, id: HANGAR_PILOT, name: 'Pia Testpilot', owner: 'owner-pia' });
      for (const [i, name] of ['Rolf Testpilot', 'Tine Testpilot', 'Ute Testpilot', 'Olga Testpilot'].entries()) {
        eve.characters.push({ ...eve.characters[0]!, id: SAVE_PILOTS[i]!, name, owner: `owner-${i}-save` });
      }
      eve.characters.push({ ...eve.characters[0]!, id: COMPARE_PILOT, name: 'Vera Testpilot', owner: 'owner-vera' });
      await use(eve);
      await eve.stop();
    },
    { scope: 'worker' },
  ],
  ai: [
    async ({}, use) => {
      const ai = await startFakeAi();
      await use(ai);
      await ai.stop();
    },
    { scope: 'worker' },
  ],
  data: [
    async ({}, use) => {
      const data = await gameData();
      await use(data);
      await data.remove();
    },
    { scope: 'worker' },
  ],
  databaseUrl: [
    async ({}, use) => {
      const database = await startDatabase();
      try {
        await use(database.url.replace(/postgres$/, 'fitsune_template'));
      } finally {
        await database.stop();
      }
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  app: [
    async ({ eve, ai, data, databaseUrl }, use) => {
      const app = await startApp({ AI_URL: ai.url, ANTHROPIC_API_KEY: 'fake-key', AI_MONTHLY_USD: '20', OWNER_CHARACTER_ID: String(OWNER), DATABASE_URL: databaseUrl, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, DATA_DIR: data.dir, ZKILL_CONTACT: 'test@fitsune.invalid', ZKILL_URL: eve.url, YOUTUBE_API_KEY: 'test-key', YOUTUBE_URL: eve.url });
      try {
        await use(app);
      } finally {
        await app.stop();
      }
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  // An address per test, so that the tests do not share one login limit.
  extraHTTPHeaders: async ({}, use) => {
    await use({ [ADDRESS_HEADER]: Array.from({ length: 4 }, () => randomInt(1, 224)).join('.') });
  },
  // Nothing would get out anyway, because the browser finds no other computer, see playwright.config.ts.
  strangers: [
    async ({ context }, use) => {
      const strangers: string[] = [];
      await context.route(({ hostname }) => !['localhost', '127.0.0.1'].includes(hostname), (route) => {
        const url = route.request().url();
        if (!url.startsWith('https://images.evetech.net/')) strangers.push(url);
        return route.abort();
      });
      await use();
      expect(strangers).toEqual([]);
    },
    { auto: true },
  ],
  login: async ({ app, eve, databaseUrl }, use) => {
    await use(async (page, characterId) => {
      await page.goto(app.url);
      await page.getByRole('button', { name: 'Mit EVE anmelden' }).click();
      const { name } = eve.characters.find(({ id }) => id === characterId)!;
      await page.getByRole('button', { name }).click();
      await page.getByText(`Angemeldet als ${name}`).waitFor();
      const sql = connect(databaseUrl, 1);
      await shareOperator(sql, characterId).finally(() => sql.end());
    });
  },
});

/** Fills the library with an invented day of 8 fits. */
export async function withLibrary({ app, eve, data, databaseUrl }: Omit<WorkerFixtures, 'ai'>): Promise<void> {
  // The settings of the app, for the code of the worker that runs here.
  Object.assign(process.env, {
    ORIGIN: app.url, DATABASE_URL: databaseUrl, EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 1).toString('base64')}`, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, ZKILL_CONTACT: 'test@fitsune.invalid', ZKILL_URL: eve.url, YOUTUBE_API_KEY: 'test-key', YOUTUBE_URL: eve.url, DATA_DIR: data.dir,
  });
  await fillLibrary(databaseUrl, eve);
}

/** The server keeps prices for 5 minutes, also those that another test has asked for. */
export async function forgetPrices(databaseUrl: string): Promise<void> {
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`delete from market_orders`;
  await sql.end();
}

/** For tests that begin with an empty workbench each time. */
export const withoutDraft = (page: Page) =>
  page.addInitScript(() => {
    if (location.protocol === 'http:') localStorage.removeItem('fitsune.draft.neu');
  });

/** The window with everything that can be done with a part. A module in the ring or in its list has it behind the last of its buttons. */
export async function openMenu(target: Locator): Promise<void> {
  await target.focus();
  const isModule = await target.evaluate((place) => place.matches('.ring [data-item]'));
  if (isModule) await target.locator('xpath=..').getByRole('button', { name: 'Mehr', exact: true }).focus();
  await target.page().keyboard.press('Enter');
}

/** A first change, which makes a fit from another page the draft. */
export async function changeFit(page: Page): Promise<void> {
  await page.getByRole('region', { name: 'Low-Slots', exact: true }).getByRole('button', { name: /leer/ }).first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('combobox', { name: 'Suchen' })).toBeFocused();
  await page.keyboard.type('nanofiber internal structure ii');
  await page.keyboard.press('Enter');
}

/** Opens one entry of the menu in the head. */
export async function tool(page: Page, name: string): Promise<void> {
  const entry = page.getByRole('group', { name: 'Werkzeuge' }).getByRole('button', { name, exact: true });
  // Before the page runs the button is there, and the entry does nothing yet.
  await page.getByRole('button', { name: 'Werkzeuge', exact: true }).click();
  // The menu puts it on its first entry a moment later, and that must not come between the entry and the key.
  await expect(page.getByRole('group', { name: 'Werkzeuge' }).locator(':focus')).toHaveCount(1);
  // By key: a click of Playwright scrolls first, and on a phone it can hit what is below the menu.
  await entry.press('Enter');
}

/** As on a slow line: the page is there, and its scripts come later. */
export const slowScripts = (page: Page) => page.route('**/_app/**/*.js', async (route) => {
  await new Promise((go) => setTimeout(go, 1500));
  await route.continue();
});

/** In the library: the filters of a column are at its head, and on a phone all of them are in one fold. */
export async function openFilter(page: Page, column?: string): Promise<void> {
  const summary = page.locator('.fold > summary');
  if (await summary.isVisible()) {
    if (!(await page.locator('.fold').evaluate((fold) => fold.hasAttribute('open')))) await summary.click();
  } else if (column) {
    const button = page.getByRole('button', { name: new RegExp(`^(${column} filtern|Filter ${column})`) });
    if ((await button.getAttribute('aria-expanded')) !== 'true' && !(await page.locator(`#${await button.getAttribute('popovertarget')}`).isVisible())) await button.click();
  }
}
/** By the head of the column, and on a phone by the field. */
export async function sortList(page: Page, column: string, option: string | RegExp): Promise<void> {
  if (await page.locator('.fold > summary').isVisible()) {
    await openFilter(page);
    const select = page.getByLabel('Sortiert nach');
    await select.selectOption(await select.locator('option', { hasText: option }).innerText());
  } else await page.getByRole('columnheader', { name: new RegExp(`^${column}`) }).getByRole('link').click();
}

/** Opens the folded cards of a group. Its player finds them open from then on. */
export async function openCards(page: Page): Promise<void> {
  const folded = page.locator('details.window:not([open]) > summary');
  // Before the page has come to life nothing would remember it.
  await expect(async () => {
    while (await folded.count()) await folded.first().click();
    await page.reload();
    await expect(folded).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}

/** Unfolds all groups in the panel with the values, or only one. */
export async function unfold(page: Page, name: string | RegExp = /./): Promise<void> {
  const folded = page.locator('.values h3').getByRole('button', { name, expanded: false });
  while (await folded.count()) await folded.first().click();
}

export { expect } from '@playwright/test';
