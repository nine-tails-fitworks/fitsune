// A text that is read while a module loads would have the language of the first visitor for all, or of nobody.
import { globSync } from 'node:fs';
import { expect, test } from 'vitest';
import '../src/lib/server/language.ts';
import { readLocaleFrom } from '../src/lib/i18n.ts';

test('no module reads a text or asks for the language while it loads', async () => {
  const files = globSync(['src/lib/**/*.ts', 'src/routes/**/*.ts']).map((file) => file.replaceAll('\\', '/')).filter((file) => !/\.d\.ts$|\/(words|texts\.browser)\.browser\.ts$|-thread\.ts$|worker/.test(file));
  const asked: string[] = [];
  const loaded: string[] = [];
  let now = '';
  readLocaleFrom(() => {
    asked.push(`${now}: ${new Error().stack?.split('\n').filter((line) => /src.(lib|routes)/.test(line) && !line.includes('i18n.ts')).map((line) => line.replace(/^.*(?=src.(lib|routes))/, '')).join(' < ')}`);
    return 'de';
  });
  try {
    for (now of files) await import(`../${now}`).then(() => loaded.push(now), (error: unknown) => { if (process.env.SHOW) console.log(now, String(error).slice(0, 200)); });
  } finally {
    readLocaleFrom(() => 'de');
  }
  expect(asked).toEqual([]);
  expect(loaded.length).toBeGreaterThan(files.length * 0.9);
}, 60_000);
