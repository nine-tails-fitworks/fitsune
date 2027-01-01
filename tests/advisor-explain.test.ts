import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { CONSENT, KEEPS } from '../src/lib/advisor/consent.ts';
import { PROVIDER_IDS, PROVIDERS, sharing } from '../src/lib/advisor/explain.ts';
import { readLocaleFrom } from '../src/lib/i18n.ts';
import { CHANGE_MS, CHECK_MS } from '../src/lib/server/rooms/deadlines.ts';

test('how long somebody can go on asking after leaving a corporation is what the code allows', async () => {
  // The answer of EVE can itself be CHECK_MS old: ESI keeps it as long.
  const [usual, silent] = [CHECK_MS, CHANGE_MS].map((ms) => `bis zu ${(ms + CHECK_MS) / 3_600_000} Stunden`);
  for (const text of [sharing('X').join('\n'), await readFile('docs/ki-einrichten.md', 'utf8')]) {
    expect(text).toContain(usual);
    expect(text).toContain(silent);
  }
});

test('both languages say the same number of things, with the same links', () => {
  const shape = () => PROVIDER_IDS.map((id) => {
    const { name, begins, what, steps, console, plan, sources, terms, alone } = PROVIDERS[id];
    return [name, begins, what.length, steps.length, console.href, plan.points.length, sources.map(({ href }) => href), terms.href, alone === null, KEEPS[id].length, sharing(name).length];
  });
  const consent = () => [CONSENT.goes.length, CONSENT.never.length, CONSENT.there.length];
  const german = [shape(), consent()];
  readLocaleFrom(() => 'en');
  try {
    expect([shape(), consent()]).toEqual(german);
    expect(PROVIDERS.anthropic.what[0]).toContain('US dollars');
  } finally {
    readLocaleFrom(() => 'de');
  }
});
