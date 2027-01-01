import { afterEach, expect, test, vi } from 'vitest';
import { namesKept, remembered } from '../src/lib/server/market/names.ts';

afterEach(() => void vi.useRealTimers());

test('a name is gone after 10 minutes, also when nobody searches again', async () => {
  vi.useFakeTimers();
  await remembered(['a', 1], 'x', async () => 'Hof');
  vi.advanceTimersByTime(9 * 60_000);
  expect(await remembered(['a', 1], 'x', async () => 'Neu')).toBe('Hof');
  vi.advanceTimersByTime(60_000);
  expect(namesKept('a')).toBe(0);
  expect(await remembered(['a', 1], 'x', async () => 'Neu')).toBe('Neu');
});
