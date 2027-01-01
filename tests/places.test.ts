import { expect, test } from 'vitest';
import { places } from '../src/lib/server/places.ts';

const soon = <T>(work: Promise<T>) => Promise.race([work, new Promise((resolve) => setTimeout(resolve, 50, 'waits'))]);

test('a full line refuses at once', async () => {
  const line = places(1, { maxWaiting: 1 });
  expect(await line.take()).toBe(true);
  const second = line.take();
  expect(await soon(line.take())).toBe(false);
  line.leave();
  expect(await second).toBe(true);
});

test('who waits too long gives up and leaves the line', async () => {
  const line = places(1, { maxWaiting: 1, waitMs: 100 });
  await line.take();
  expect(await line.take()).toBe(false);
  const next = line.take();
  expect(await soon(next)).toBe('waits');
  line.leave();
  expect(await next).toBe(true);
});

test('who goes away leaves the line, and gets no place', async () => {
  const line = places(1, { maxWaiting: 1 });
  await line.take();
  const visitor = new AbortController();
  const gone = line.take(visitor.signal);
  visitor.abort();
  expect(await soon(gone)).toBe(false);
  expect(await soon(line.take(AbortSignal.abort()))).toBe(false);
  const next = line.take();
  line.leave();
  expect(await soon(next)).toBe(true);
});
