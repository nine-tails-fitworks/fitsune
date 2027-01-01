import { afterEach, expect, test, vi } from 'vitest';
import { request } from '../src/lib/server/http.ts';
import { dripServer, within5s } from './helpers.ts';

let server: Awaited<ReturnType<typeof dripServer>>;
afterEach(() => server.stop());

const failure = (promise: Promise<unknown>) => within5s(promise.then(String, (error: Error) => error.message));

test('the time limit holds while the answer is read', async () => {
  server = await dripServer();
  expect(await failure(request(server.url, '/', { timeoutMs: 1_000 }))).toMatch(/failed: TimeoutError$/);
  await vi.waitFor(() => expect(server.state.closed).toBe(true));
});

test('a stop signal holds while the answer is read', async () => {
  server = await dripServer();
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 1_000);
  expect(await failure(request(server.url, '/', { signal: stop.signal }))).toMatch(/failed: AbortError$/);
  await vi.waitFor(() => expect(server.state.closed).toBe(true));
});
