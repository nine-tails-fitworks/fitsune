import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readConfig } from '../src/lib/server/config.ts';

const HOOK = 'https://discord.com/api/webhooks/123456/secret-Part_1';
const ENV = {
  ORIGIN: 'https://fits.example.org', DATABASE_URL: 'postgres://127.0.0.1:1/x', EVE_CLIENT_ID: 'id', EVE_CLIENT_SECRET: 'x'.repeat(20),
  ESI_CONTACT: 'me@fitsune.invalid', TOKEN_KEYS: `k1:${Buffer.alloc(32, 1).toString('base64')}`,
};
let lines: string[];
beforeEach(() => {
  vi.resetModules();
  lines = [];
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
  for (const [name, value] of Object.entries({ ...ENV, ALERT_DISCORD_WEBHOOK: HOOK })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('only the address of a webhook of Discord is taken', () => {
  expect(readConfig({ ...ENV, ALERT_DISCORD_WEBHOOK: HOOK }).alertUrl).toBe(HOOK);
  for (const none of [undefined, '', ' ']) expect(readConfig({ ...ENV, ALERT_DISCORD_WEBHOOK: none }).alertUrl).toBeNull();
  for (const wrong of ['http://discord.com/api/webhooks/1/a', 'https://discord.com.evil.example/api/webhooks/1/a', 'https://evil.example/https://discord.com/api/webhooks/1/a', `${HOOK}/slack`, `${HOOK}?wait=true`, 'https://user@discord.com/api/webhooks/1/a']) {
    expect(() => readConfig({ ...ENV, ALERT_DISCORD_WEBHOOK: wrong }), wrong).toThrow('ALERT_DISCORD_WEBHOOK');
  }
});

test('an alert is said once in six hours, pings nobody and never repeats its address', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { alert } = await import('../src/lib/server/alert.ts');
  const fetch = vi.fn(async () => new Response(null, { status: 204 }));
  await alert('backup', '', fetch);
  await alert('backup', '', fetch);
  await alert('game data', '', fetch);
  expect(fetch).toHaveBeenCalledTimes(2);
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe(HOOK);
  expect(init.redirect).toBe('error');
  expect(JSON.parse(init.body as string)).toEqual({ content: expect.stringMatching(/^Fitsune \(fits\.example\.org\): Seit über 26 Stunden/), allowed_mentions: { parse: [] } });
  vi.setSystemTime(Date.now() + 6 * 3_600_000 + 1);
  await alert('backup', '', fetch);
  expect(fetch).toHaveBeenCalledTimes(3);
  // One that did not arrive is tried again, and only its code is in the log.
  const failing = vi.fn(async () => Promise.reject(new TypeError(`fetch failed ${HOOK}`)));
  vi.setSystemTime(Date.now() + 6 * 3_600_000 + 1);
  await alert('backup', '', failing);
  await alert('backup', '', failing);
  expect(failing).toHaveBeenCalledTimes(2);
  expect(lines.join('\n')).toContain('alert not sent');
  expect(lines.join('\n')).not.toContain('secret-Part');
});

test('ten errors within ten minutes raise one alert, with a word of the log and nothing about players', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  const { watchErrors } = await import('../src/lib/server/alert.ts');
  const { log } = await import('../src/lib/server/log.ts');
  watchErrors();
  for (let i = 0; i < 9; i++) log('error', 'request failed', { name: 'Mara Beispiel' });
  for (let i = 0; i < 20; i++) log('warn', 'something else');
  vi.setSystemTime(Date.now() + 11 * 60_000);
  for (let i = 0; i < 9; i++) log('error', 'request failed', { name: 'Mara Beispiel' });
  expect(fetch).not.toHaveBeenCalled();
  for (let i = 0; i < 5; i++) log('error', 'request failed', { name: 'Mara Beispiel' });
  expect(fetch).toHaveBeenCalledTimes(1);
  const body = fetch.mock.calls[0]![1].body as string;
  expect(body).toContain('zuletzt „request failed“');
  expect(body).not.toContain('Mara');
});

test('without an address nothing is ever sent', async () => {
  vi.stubEnv('ALERT_DISCORD_WEBHOOK', '');
  const { alert } = await import('../src/lib/server/alert.ts');
  const fetch = vi.fn();
  await alert('backup', '', fetch);
  expect(fetch).not.toHaveBeenCalled();
});
