import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { build } from 'vite';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { FitImportError, importKnown, withPilot } from '../../src/lib/sim/engine.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { computeStats } from '../../src/lib/sim/stats.ts';
import { readReferenceFits } from '../../tools/pyfa-ref/reference-fits.ts';
import { BUILD } from '../server/game-data.ts';
import type { Outcome } from './engine-page.ts';
import { expect, test } from './server.ts';

const OLD = '14.0.0';
const NEW = '14.0.1';
const FRENCH = '[Rifter, X]\n200mm AutoCannon I\nBlindage en acier 200mm I';
const ready = (build: number) => `EVE-Build ${build}`;

let files: Map<string, string | Uint8Array>;
test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    base: '/test-engine/',
    build: { write: false, rolldownOptions: { input: 'tests/browser/engine-page.ts', output: { entryFileNames: 'entry.js' } } },
  });
  if (!('output' in result)) throw new Error('The test page was not built');
  files = new Map(result.output.map((file) => [file.fileName, file.type === 'chunk' ? file.code : file.source]));
});
test.afterEach(({ data }) => data.use(OLD));

/** A page of the app, with its policy and its game data, that also has the tools of engine-page.ts. */
async function openTools(page: Page, url: string): Promise<string[]> {
  const loaded: string[] = [];
  page.on('request', (request) => request.url().includes('/daten/') && loaded.push(new URL(request.url()).pathname));
  await page.route('**/test-engine/**', (route) => {
    const name = new URL(route.request().url()).pathname.replace('/test-engine/', '');
    const contentType = name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript';
    return route.fulfill({ contentType, body: Buffer.from(files.get(name)!) });
  });
  await page.goto(url);
  await page.addScriptTag({ url: '/test-engine/entry.js', type: 'module' });
  return loaded;
}

/** Every place where two results are not the same, numbers to 1e-9. */
function differences(actual: unknown, expected: unknown, path = ''): string[] {
  if (typeof actual === 'number' && typeof expected === 'number') {
    return Object.is(actual, expected) || Math.abs(actual - expected) <= 1e-9 ? [] : [`${path}: ${actual} is not ${expected}`];
  }
  if (actual === null || expected === null || typeof actual !== 'object' || typeof expected !== 'object') {
    return actual === expected ? [] : [`${path}: ${actual} is not ${expected}`];
  }
  const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
  return [...keys].flatMap((key) => differences(actual[key as never], expected[key as never], `${path}/${key}`));
}

test('the browser calculates every fit like the server', async ({ page, app }) => {
  const { sde } = initEngineFromFiles();
  const all5 = allSkills(sde, 5);
  const inNode = (text: string): Outcome => {
    try {
      const { fit } = importKnown(text, all5, sde);
      return { all5: computeStats(fit), untrained: computeStats(withPilot(fit, all5, {})) };
    } catch (error) {
      if (error instanceof FitImportError) return { code: error.code };
      throw error;
    }
  };
  const compare = async (fits: { name: string; text: string }[]) => {
    for (const { name, text } of fits) {
      const outcome = await page.evaluate(([fit, version]) => window.fitsuneTest.outcome(fit!, version!), [text, OLD]);
      expect(differences(outcome, inNode(text)), name).toEqual([]);
    }
  };

  const loaded = await openTools(page, app.url);
  const fits = readReferenceFits();
  expect(fits.length).toBeGreaterThan(30);
  for (const { name, text } of fits) expect(inNode(text), name).toHaveProperty('all5.ehp');
  await compare([...fits, { name: 'empty', text: '' }, { name: 'prose', text: 'hello world' }]);
  // English names need nothing else.
  expect(loaded).toEqual([`/daten/${OLD}/sde.dat`]);

  await compare([
    { name: 'French', text: FRENCH },
    { name: 'French again', text: FRENCH },
    { name: 'unknown', text: '[Flux Capacitor 9000, X]' },
  ]);
  expect(inNode(FRENCH)).toHaveProperty('all5.ehp');
  expect(loaded).toEqual([`/daten/${OLD}/sde.dat`, `/daten/${OLD}/names.dat`]);
});

test('names that did not load are asked for again', async ({ page, app }) => {
  await openTools(page, app.url);
  const outcome = () => page.evaluate(([fit, version]) => window.fitsuneTest.outcome(fit!, version!), [FRENCH, OLD]);
  await page.route('**/names.dat', (route) => route.abort());
  // Not "unknown item": the fit may be fine.
  await expect(outcome()).rejects.toThrow(/fetch/);
  await page.unroute('**/names.dat');
  expect(await outcome()).toHaveProperty('all5');
});

test('an open page goes on with its own game data after an update', async ({ page, app, data }) => {
  const loaded = await openTools(page, app.url);
  const outcome = (text: string, version: string) =>
    page.evaluate(([fit, of]) => window.fitsuneTest.outcome(fit!, of!), [text, version]);
  const before = await outcome('[Rifter, X]', OLD);
  await data.add(NEW, BUILD + 1);
  await data.use(NEW, [OLD]);
  expect(await page.evaluate((version) => window.fitsuneTest.build(version), NEW)).toBe(BUILD);
  expect(await outcome('[Rifter, X]', NEW)).toEqual(before);
  // The engine refuses names of another build.
  expect(await outcome(FRENCH, NEW)).toHaveProperty('all5');
  expect(loaded).toEqual([`/daten/${OLD}/sde.dat`, `/daten/${OLD}/names.dat`]);
});

test('loading that failed can be tried again', async ({ page, app }) => {
  await page.route('**/daten/**', (route) => route.abort());
  await page.goto(`${app.url}/werkbank`);
  const again = page.getByRole('button', { name: 'Noch einmal versuchen' });
  await expect(page.getByRole('status').first()).toContainText('Der Rechenkern ließ sich nicht laden.');
  expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await again.click();
  await expect(page.getByRole('status').first()).toContainText('Der Rechenkern ließ sich nicht laden.');
  await expect(again).toBeFocused();
  await page.unroute('**/daten/**');
  await again.click();
  await expect(page.getByText(ready(BUILD))).toBeVisible();
  await expect(again).toHaveCount(0);
});

test('too many downloads look like any other failure', async ({ page, app }) => {
  await page.goto(app.url);
  const statuses = await page.evaluate(() =>
    Promise.all(Array.from({ length: 121 }, async () => (await fetch('/daten/0.0.0/sde.dat')).status)));
  expect(statuses.filter((status) => status === 429)).toHaveLength(1);
  await page.goto(`${app.url}/werkbank`);
  await expect(page.getByRole('status').first()).toContainText('Der Rechenkern ließ sich nicht laden.');
  await expect(page.getByRole('button', { name: 'Noch einmal versuchen' })).toBeVisible();
});

test('new game data is announced, and only the player reloads', async ({ page, app, data }) => {
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto(`${app.url}/werkbank`);
  await expect(page.getByText(ready(BUILD))).toBeVisible();
  const reload = page.getByRole('button', { name: 'Neu laden' });
  await expect(reload).toHaveCount(0);

  await data.add(NEW, BUILD + 1);
  await data.use(NEW, [OLD]);
  const loads: string[] = [];
  page.on('request', (r) => (r.isNavigationRequest() || r.url().includes('/daten/')) && loads.push(r.url()));
  await page.getByRole('link', { name: 'Fitsune', exact: true }).click();
  await expect(page).toHaveURL(`${app.url}/`);
  await page.getByRole('link', { name: 'Werkbank' }).click();
  await expect(page.getByRole('status').first()).toContainText('Neue Spieldaten sind da.');
  await expect(page.getByText(ready(BUILD))).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(loads).toEqual([]);

  await reload.click();
  await expect(page.getByText(ready(BUILD + 1))).toBeVisible();
  await expect(reload).toHaveCount(0);
  expect(problems).toEqual([]);
});
