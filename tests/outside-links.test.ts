import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('every link to another website opens in a new tab, says so, and tells it nothing', () => {
  const links = globSync('src/**/*.svelte').flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/<a\b[^>]*href=["{`]+https?:[^]*?<\/a>/g)].map(([link]) => ({ file, link })),
  );
  // To zKillboard, and three for a video.
  expect(links.length).toBeGreaterThanOrEqual(4);
  for (const { file, link } of links) {
    expect(link, file).toContain('target="_blank"');
    expect(link, file).toContain('rel="noopener noreferrer"');
    expect(link, file).toMatch(/newTab|aria-label/);
  }
});
