import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { AiError, claude, type Params } from '../../src/lib/server/advisor/client.ts';
import { getConfig } from '../../src/lib/server/config.ts';
import { startFakeAi, type FakeAi, type FakeTurn } from '../../tools/fake-ai/server.ts';

const KEY = 'sk-ant-test-0123456789abcdef';
const ASK = 'POST /v1/messages';
const params: Params = { max_tokens: 500, messages: [{ role: 'user', content: 'Which fit?' }] };

let ai: FakeAi;
beforeAll(async () => {
  ai = await startFakeAi();
  const env = {
    ORIGIN: 'http://127.0.0.1:1', DATABASE_URL: 'postgres://127.0.0.1:1/test', EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`, EVE_SSO_URL: 'http://127.0.0.1:1', EVE_ESI_URL: 'http://127.0.0.1:1', AI_URL: ai.url, ANTHROPIC_API_KEY: 'sk-ant-operator',
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ai?.stop();
});
afterEach(() => {
  ai.requests.length = 0;
  ai.answers.clear();
  ai.rejected.clear();
  ai.script([]);
  getConfig().ai.base = new URL(ai.url);
});

/** The error of a call. It never repeats the key, nor what was asked. */
async function failure(call: Promise<unknown>): Promise<AiError> {
  const error = await call.then(() => null, (thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(AiError);
  const { message, stack, cause } = error as AiError;
  for (const secret of [KEY, 'Which fit?']) expect(`${message} ${stack} ${JSON.stringify(error)} ${JSON.stringify(cause)}`).not.toContain(secret);
  return error as AiError;
}
const calls = { count: () => claude(KEY).count(params), ask: () => claude(KEY).ask(params, 5000), models: () => claude(KEY).models() };
const ROUTES = { count: 'POST /v1/messages/count_tokens', ask: ASK, models: 'GET /v1/models' };

test('a question goes out with the key in its header, the model it is given, and at the normal price', async () => {
  ai.script([{ content: [{ type: 'thinking', thinking: '', signature: 'abc' }, { type: 'text', text: 'Take F1.' }], stop_reason: 'tool_use', usage: { input_tokens: 11, cache_creation_input_tokens: 22, cache_read_input_tokens: 33, output_tokens: 44 } }]);
  const more = { system: [{ type: 'text', text: 'You help.' }], tools: [{ name: 'find_fits', input_schema: { type: 'object' } }], thinking: { type: 'adaptive' as const }, output_config: { effort: 'medium' } };
  const answer = await claude(KEY, 'claude-sonnet-5-6').ask({ ...params, ...more }, 5000);
  // The blocks unchanged: thinking has to be sent back as it came.
  expect(answer).toEqual({
    content: [{ type: 'thinking', thinking: '', signature: 'abc' }, { type: 'text', text: 'Take F1.' }],
    stopReason: 'tool_use',
    usage: { input: 11, cacheWrite: 22, cacheRead: 33, output: 44 },
  });
  expect(ai.requests).toHaveLength(1);
  const [request] = ai.requests;
  expect(request!.route).toBe(ASK);
  expect(request!.headers).toMatchObject({ 'x-api-key': KEY, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' });
  expect(JSON.parse(request!.body)).toEqual({ ...params, ...more, model: 'claude-sonnet-5-6', inference_geo: 'global', service_tier: 'standard_only' });
});

test('nothing that would cost more than the price list gets through', async () => {
  const dear = { ...params, model: 'claude-fable-5-2', speed: 'fast', inference_geo: 'us', service_tier: 'auto', fallbacks: 'default' };
  await claude(KEY, 'claude-sonnet-5-6').ask(dear, 5000);
  await claude(KEY, 'claude-sonnet-5-6').count(dear);
  expect(JSON.parse(ai.requests[0]!.body)).toEqual({ ...params, model: 'claude-sonnet-5-6', inference_geo: 'global', service_tier: 'standard_only' });
  expect(JSON.parse(ai.requests[1]!.body)).toEqual({ model: 'claude-sonnet-5-6', messages: params.messages });
});

test('a tool that runs at Anthropic and a cache for an hour are not sent', async () => {
  const [tool, dear] = [{ name: 'find_fits', input_schema: {} }, { type: 'ephemeral', ttl: '1h' } as never];
  for (const more of [{ tools: [{ ...tool, type: 'web_search_20260318' }] }, { tools: [{ ...tool, cache_control: dear }] }, { cache_control: dear }]) {
    await expect(claude(KEY).ask({ ...params, ...more }, 5000)).rejects.toThrow(RangeError);
    await expect(claude(KEY).count({ ...params, ...more })).rejects.toThrow(RangeError);
  }
  expect(ai.requests).toHaveLength(0);
});

test('the counter and the list of models', async () => {
  ai.answers.set(ROUTES.count, { body: { input_tokens: 1234 } });
  expect(await calls.count()).toBe(1234);
  await calls.models();
  expect(ai.requests.map(({ route }) => route)).toEqual([ROUTES.count, ROUTES.models]);
  expect(ai.requests[1]!.headers['x-api-key']).toBe(KEY);
});

test('usage without cache fields counts them as none', async () => {
  ai.script([{ usage: { input_tokens: 5, cache_creation_input_tokens: null, cache_read_input_tokens: undefined, output_tokens: 6 } }]);
  expect((await calls.ask()).usage).toEqual({ input: 5, cacheWrite: 0, cacheRead: 0, output: 6 });
});

const REFUSED: [number, AiError['code'], boolean][] = [
  [400, 'REQUEST', false], [401, 'KEY', false], [402, 'CREDIT', false], [403, 'KEY', false], [404, 'REQUEST', false], [413, 'REQUEST', false],
  [429, 'BUSY', false], [529, 'BUSY', false], [503, 'BUSY', false], [500, 'DOWN', true], [504, 'DOWN', true],
];
test.each(REFUSED)('status %i is %s, and there is exactly one request', async (status, code, charged) => {
  for (const what of ['ask', 'count', 'models'] as const) {
    ai.requests.length = 0;
    ai.answers.set(ROUTES[what], { status });
    const error = await failure(calls[what]());
    // Only a question costs anything.
    expect(error, what).toMatchObject({ code, charged: what === 'ask' && charged });
    expect(ai.requests, what).toHaveLength(1);
  }
});

test.each([['7', 7000], ['0', 0], [undefined, null], ['-5', null], ['soon', null], ['1e99', null]])('retry-after %s', async (header, wait) => {
  ai.answers.set(ASK, { status: 429, ...(header && { headers: { 'retry-after': header } }) });
  expect((await failure(calls.ask())).retryAfterMs).toBe(wait);
});

test('an account without credit and one at its spend limit are told from a rate limit', async () => {
  const told = async (status: number, error: object, headers = {}) => {
    ai.answers.set(ASK, { status, body: { type: 'error', error }, headers });
    return (await failure(calls.ask())).code;
  };
  expect(await told(402, { type: 'billing_error', message: KEY })).toBe('CREDIT');
  expect(await told(400, { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' })).toBe('CREDIT');
  expect(await told(429, { type: 'rate_limit_error', message: 'x', details: { error_code: 'enforced_spend_limit_reached' } })).toBe('CREDIT');
  expect(await told(429, { type: 'rate_limit_error', message: 'x' })).toBe('BUSY');
  expect(await told(400, { type: 'invalid_request_error', message: 'max_tokens' })).toBe('REQUEST');
  // OpenRouter, while other questions of the account still run.
  expect(await told(402, { code: 402 }, { 'retry-after': '3' })).toBe('BUSY');
});

const BROKEN: [string, FakeTurn][] = [
  ['no JSON', { body: 'nope' }],
  ['no usage', { body: { type: 'message', content: [], stop_reason: 'end_turn' } }],
  ['a negative number of tokens', { usage: { output_tokens: -5 } }],
  ['more tokens than any model takes', { usage: { output_tokens: 100_000_001 } }],
  ['half a token', { usage: { output_tokens: 0.5 } }],
  ['tokens as a text', { usage: { output_tokens: '5' } }],
  ['more than 4 MB', { content: [{ type: 'text', text: 'x'.repeat(4 * 1024 * 1024) }] }],
  ['no answer in time', { status: 0 }],
  ['a slow answer', { delayMs: 3000 }],
];
test.each(BROKEN)('an answer with %s counts as paid', async (_, turn) => {
  ai.script([turn]);
  expect(await failure(claude(KEY).ask(params, 1000))).toMatchObject({ code: 'DOWN', charged: true });
  expect(ai.requests).toHaveLength(1);
});

test('just below 4 MB is read', async () => {
  ai.script([{ content: [{ type: 'text', text: 'x'.repeat(4 * 1024 * 1024 - 1000) }] }]);
  expect((await calls.ask()).content).toHaveLength(1);
});

test('a counter that gives no number of tokens is an error', async () => {
  for (const input_tokens of [-1, 0.5, '3', null, undefined]) {
    ai.answers.set(ROUTES.count, { body: { input_tokens } });
    expect(await failure(calls.count())).toMatchObject({ code: 'DOWN', charged: false });
  }
});

test('no redirect is followed and no other host gets the key', async () => {
  const heard: string[] = [];
  const other = createServer((request, response) => {
    heard.push(request.url!);
    response.end('{}');
  }).listen(0, '127.0.0.1');
  await once(other, 'listening');
  try {
    const location = `http://127.0.0.1:${(other.address() as AddressInfo).port}/v1/messages`;
    for (const status of [301, 302, 303, 307, 308]) {
      ai.answers.set(ASK, { status, headers: { location } });
      expect((await failure(calls.ask())).code).toBe('DOWN');
    }
    expect(heard).toEqual([]);
  } finally {
    other.close();
  }
});

test('nobody there', async () => {
  getConfig().ai.base = new URL('http://127.0.0.1:1');
  expect(await failure(calls.ask())).toMatchObject({ code: 'DOWN', charged: true });
});

test('a question without a limit for its answer is not sent', async () => {
  for (const max_tokens of [0, -1, 1.5, NaN, undefined as unknown as number]) await expect(claude(KEY).ask({ ...params, max_tokens }, 5000)).rejects.toThrow(RangeError);
  expect(ai.requests).toHaveLength(0);
});
