// The three providers of the Responses format, each through the same client.
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import type { ProviderId } from '../../src/lib/advisor/explain.ts';
import { AiError, type Message, type Params } from '../../src/lib/server/advisor/client.ts';
import { costOf, LIST } from '../../src/lib/server/advisor/prices.ts';
import { providerOf } from '../../src/lib/server/advisor/providers.ts';
import { aiFor, hostOf } from '../../src/lib/server/advisor/responses.ts';
import { AI_URL, getConfig } from '../../src/lib/server/config.ts';
import { AI_KEYS, startFakeAi, type FakeAi, type FakeTurn } from '../../tools/fake-ai/server.ts';

const none = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
const params: Params = { max_tokens: 500, messages: [{ role: 'user', content: 'Which fit?' }] };
const tool = { name: 'show_fit', description: 'Shows.', input_schema: { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'], additionalProperties: false }, strict: true };
const PROVIDERS = [
  { id: 'openai', model: 'gpt-6.2-sol', price: 'openai:gpt-6.2-sol', ask: 'POST /v1/responses', check: ['GET /v1/models'], fee: 1 },
  { id: 'openrouter', model: 'openai/gpt-6.2-sol', price: 'openrouter:openai/gpt-6.2-sol', ask: 'POST /api/v1/responses', check: ['GET /api/v1/models', 'GET /api/v1/key'], fee: 1.055 },
  { id: 'eurouter', model: 'claude-sonnet-5-5', price: 'eurouter:claude-sonnet-5-5', ask: 'POST /v1/responses', check: ['GET /v1/models', 'GET /v1/key'], fee: 1.15 },
] as const;

let ai: FakeAi;
beforeAll(async () => {
  ai = await startFakeAi();
  const env = {
    ORIGIN: 'http://127.0.0.1:1', DATABASE_URL: 'postgres://127.0.0.1:1/test', EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`, EVE_SSO_URL: 'http://127.0.0.1:1', EVE_ESI_URL: 'http://127.0.0.1:1', AI_URL: ai.url,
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

const sent = () => JSON.parse(ai.requests.at(-1)!.body);

test('the beginning of a key names its provider, and what is none is nobody\'s', () => {
  for (const [id, key] of Object.entries(AI_KEYS)) expect(providerOf(key), id).toBe(id);
  expect(providerOf('sk-0123456789abcdefghij')).toBe('openai');
  for (const none of ['', 'my password', 'sk-short', 'sk-ant-admin01-0123456789abcdefghij', 'sk-admin-0123456789abcdefghij', 'eur_mgmt_0123456789.abcdefghij', 'sk-or-v2-0123456789abcdefghij', 'ghp_0123456789abcdefghij', `${AI_KEYS.openai}\r\nX: 1`, `${AI_KEYS.openai} x`, `sk-${'x'.repeat(400)}`, `x${AI_KEYS.openai}`]) {
    expect(providerOf(none), none.slice(0, 40)).toBeNull();
  }
});

test('each host is fixed, and a fake takes the place of all of them', () => {
  const ids = ['anthropic', 'openai', 'openrouter', 'eurouter'] as const;
  expect(ids.map((id) => hostOf(id).href)).toEqual(ids.map(() => `${ai.url}/`));
  getConfig().ai.base = new URL(AI_URL);
  expect(ids.map((id) => hostOf(id).href)).toEqual(['https://api.anthropic.com/', 'https://api.openai.com/', 'https://openrouter.ai/', 'https://api.eurouter.ai/']);
});

describe.each(PROVIDERS)('$id', ({ id, model, price, ask, check, fee }) => {
  const KEY = AI_KEYS[id as ProviderId];
  const client = () => aiFor(id, KEY);
  async function failure(call: Promise<unknown>): Promise<AiError> {
    const error = await call.then(() => null, (thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(AiError);
    const { message, stack, cause } = error as AiError;
    for (const secret of [KEY, 'Which fit?']) expect(`${message} ${stack} ${JSON.stringify(error)} ${JSON.stringify(cause)}`).not.toContain(secret);
    return error as AiError;
  }

  test('a question keeps nothing there, has strict tools and a strict answer, and one limit for thinking and answer', async () => {
    const schema = { type: 'object', properties: {}, required: [], additionalProperties: false };
    await client().ask({ ...params, system: 'You help.', tools: [tool, { ...tool, name: 'find_fits', strict: undefined }], tool_choice: { type: 'none' }, thinking: { type: 'adaptive' }, output_config: { effort: 'medium', format: { type: 'json_schema', schema } }, cache_control: { type: 'ephemeral' } }, 5000);
    const request = ai.requests.at(-1)!;
    expect(request.route).toBe(ask);
    expect(request.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(request.headers['x-api-key']).toBeUndefined();
    const { provider, ...body } = sent();
    const { input_schema: parameters, ...named } = tool;
    expect(body).toEqual({
      model, store: false, instructions: 'You help.', max_output_tokens: 500, tool_choice: 'none', reasoning: { effort: 'medium' }, include: ['reasoning.encrypted_content'],
      input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Which fit?' }] }],
      tools: [{ type: 'function', ...named, parameters }, { type: 'function', ...named, name: 'find_fits', strict: false, parameters }],
      text: { format: { type: 'json_schema', name: 'answer', schema, strict: true } },
      ...(id === 'openai' && { service_tier: 'default' }), ...(id === 'openrouter' && { plugins: [{ id: 'web', enabled: false }] }),
    });
    const routed = { require_parameters: true, data_collection: 'deny', zdr: true };
    expect(provider).toEqual({ openai: undefined, openrouter: { ...routed, max_price: { prompt: '2', completion: '10' } }, eurouter: routed }[id]);
  });

  test('nothing else of what is given gets through', async () => {
    await client().ask({ ...params, model: 'gpt-dear', service_tier: 'priority', store: true, previous_response_id: 'x' } as Params, 5000);
    expect(sent()).toMatchObject({ model, store: false });
    expect(sent().service_tier).toBe(id === 'openai' ? 'default' : undefined);
    expect(sent()).not.toHaveProperty('previous_response_id');
  });

  test('several calls at once come as calls, and go back unchanged with the thinking and their results', async () => {
    const [one, two] = ['F1', 'F2'].map((ref, n) => ({ type: 'tool_use', id: `call_${n}`, name: 'show_fit', input: { ref } }));
    ai.script([{ content: [{ type: 'thinking' }, one!, two!], stop_reason: 'tool_use' }, {}]);
    const ai1 = client();
    const answer = await ai1.ask({ ...params, tools: [tool] }, 5000);
    expect(answer.stopReason).toBe('tool_use');
    expect(answer.content.filter(({ type }) => type === 'tool_use')).toMatchObject([one, two]);
    const results = [{ type: 'tool_result', tool_use_id: 'call_0', content: '{"a":1}' }, { type: 'tool_result', tool_use_id: 'call_1', content: '{"error":"No."}', is_error: true }];
    // The fake refuses calls without results and thinking that has been changed.
    await ai1.ask({ ...params, tools: [tool], messages: [...params.messages, { role: 'assistant', content: answer.content }, { role: 'user', content: results }, { role: 'user', content: 'Again.' }] }, 5000);
    const { input } = sent();
    expect(input.map(({ type }: { type?: string }) => type)).toEqual(['message', 'reasoning', 'function_call', 'function_call', 'function_call_output', 'function_call_output', 'message']);
    expect(input[1].encrypted_content).toBeTruthy();
    expect(input.slice(4, 6)).toEqual([{ type: 'function_call_output', call_id: 'call_0', output: '{"a":1}' }, { type: 'function_call_output', call_id: 'call_1', output: '{"error":"No."}' }]);
  });

  test('a call whose arguments are no JSON is one the tools refuse', async () => {
    ai.script([{ body: { status: 'completed', output: [{ type: 'function_call', id: 'fc_1', call_id: 'c', name: 'show_fit', arguments: '{"ref":' }], usage: { input_tokens: 1, output_tokens: 1, cost: 0, cost_currency: 'USD' } } }]);
    expect((await client().ask(params, 5000)).content).toMatchObject([{ type: 'tool_use', id: 'c', name: 'show_fit', input: null }]);
  });

  const ends: [string, FakeTurn, string][] = [
    ['an answer', { content: [{ type: 'text', text: '{}' }] }, 'end_turn'],
    ['a refusal', { content: [{ type: 'text', text: 'I cannot.' }], stop_reason: 'refusal' }, 'refusal'],
    ['a filter', { stop_reason: 'content_filter' }, 'refusal'],
    ['a cut answer', { content: [{ type: 'text', text: '{"te' }], stop_reason: 'max_tokens' }, 'max_tokens'],
    ['a cut call', { content: [{ type: 'tool_use', id: 'c', name: 'show_fit', input: {} }], stop_reason: 'max_tokens' }, 'max_tokens'],
  ];
  test.each(ends)('%s', async (_, turn, stopReason) => {
    ai.script([turn]);
    expect((await client().ask(params, 5000)).stopReason).toBe(stopReason);
  });

  const usage = (more: object): FakeTurn => ({ usage: { input_tokens: 1000, output_tokens: 44, input_tokens_details: { cached_tokens: 300, cache_write_tokens: 200 }, ...more } });
  test('cached and written tokens are parts of the input, and thinking is part of the output', async () => {
    ai.script([usage({}), usage({ input_tokens_details: undefined }), usage({ input_tokens_details: { cached_tokens: 300 } })]);
    const asked = async () => (await client().ask(params, 5000)).usage;
    expect(await asked()).toEqual({ input: 500, cacheWrite: 200, cacheRead: 300, output: 44 });
    // Not said how much was written: the dearest.
    expect(await asked()).toEqual({ input: 0, cacheWrite: 1000, cacheRead: 0, output: 44 });
    expect(await asked()).toEqual({ input: 0, cacheWrite: 700, cacheRead: 300, output: 44 });
  });

  test('the cost that a router reports counts with its fee, and only in USD', async () => {
    const costs: [object, Message['cost']][] = [
      [{ cost: 0.01, cost_currency: 'USD' }, Math.ceil(0.01 * 1e9 * fee)],
      [{ cost: 0, cost_currency: 'USD' }, 0],
      [{ cost: undefined }, null], [{ cost: null }, null], [{ cost: -1 }, null], [{ cost: '0.01' }, null],
      [{ cost: 0.01, cost_currency: 'EUR', cost_eur: 0.01 }, null],
      [{ cost: 0.01, cost_currency: undefined }, id === 'eurouter' ? null : Math.ceil(0.01 * 1e9 * fee)],
    ];
    for (const [given, cost] of costs) {
      ai.script([usage(given)]);
      expect((await client().ask(params, 5000)).cost, JSON.stringify(given)).toBe(id === 'openai' ? undefined : cost);
    }
  });

  const REFUSED: [number, AiError['code'], AiError['code'], boolean][] = [
    [400, 'REQUEST', 'REQUEST', false], [401, 'KEY', 'KEY', false], [402, 'CREDIT', 'CREDIT', false], [403, 'KEY', 'REQUEST', false], [404, 'REQUEST', 'REQUEST', false], [408, 'REQUEST', 'DOWN', true],
    [429, 'BUSY', 'BUSY', false], [503, 'BUSY', 'BUSY', false], [500, 'DOWN', 'DOWN', true], [502, 'DOWN', 'DOWN', true],
  ];
  test.each(REFUSED)('status %i', async (status, atCheck, atAsk, charged) => {
    // With how long to wait: at EUrouter a 429 without it is a spent limit of the key.
    for (const route of [ask, check.at(-1)!]) ai.answers.set(route, { status, ...(status === 429 && { headers: { 'retry-after': '1' } }) });
    expect(await failure(client().ask(params, 5000))).toMatchObject({ code: atAsk, charged });
    expect(ai.requests).toHaveLength(1);
    expect(await failure(client().models())).toMatchObject({ code: atCheck, charged: false });
  });

  test('an account without credit and one at its spend limit are told from a rate limit', async () => {
    const told = async (error: object, status = 429, headers: Record<string, string> = { 'retry-after': '1' }) => {
      ai.answers.set(ask, { status, body: { error }, headers });
      return (await failure(client().ask(params, 5000))).code;
    };
    for (const code of ['credit_balance_exhausted', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded']) expect(await told({ type: 'insufficient_quota', code, message: KEY }), code).toBe('CREDIT');
    expect(await told({ type: 'insufficient_quota', message: 'x' })).toBe('CREDIT');
    for (const code of ['rate_limit_exceeded', 'slow_down', 429, null]) expect(await told({ type: 'rate_limit_error', code, message: 'x' }), String(code)).toBe('BUSY');
    // The limit of the key itself: a 403 that names it at OpenRouter, a 429 without how long to wait at EUrouter.
    for (const limit_source of ['openrouter_key_limit', 'openrouter_guardrail_budget', 'openrouter_workspace_budget']) expect(await told({ code: 403, metadata: { limit_source } }, 403), limit_source).toBe('CREDIT');
    for (const metadata of [undefined, null, { reasons: ['violence'] }]) expect(await told({ code: 403, metadata }, 403)).toBe('REQUEST');
    expect(await told({ code: 429 }, 429, {})).toBe(id === 'eurouter' ? 'CREDIT' : 'BUSY');
  });

  test('the fake refuses what the provider would', async () => {
    const strict = { type: 'object', properties: {}, required: [], additionalProperties: false };
    await client().ask({ ...params, tools: [tool], tool_choice: { type: 'auto' }, output_config: { effort: 'medium', format: { type: 'json_schema', schema: strict } } }, 5000);
    const { route, headers } = ai.requests.at(-1)!;
    const status = async (more: object) => (await fetch(`${ai.url}${route.split(' ')[1]}`, { method: 'POST', headers: { authorization: headers.authorization! }, body: JSON.stringify({ ...good, ...more }) })).status;
    const good = sent();
    const format = good.text.format;
    const open = { type: 'object', properties: { a: { type: 'array', items: { type: 'object', properties: {} } } }, required: ['a'], additionalProperties: false };
    const message = good.input[0];
    expect(await status({})).toBe(200);
    const wrong: object[] = [
      { input: ['Which fit?'] }, { input: [{ ...message, role: 'player' }] }, { input: [{ ...message, content: [{ type: 'text', text: 'x' }] }] }, { input: [{ ...message, content: [{ type: 'input_text' }] }] }, { input: [{ ...message, content: null }] }, { input: [{ type: 'tool_result' }] },
      { instructions: ['x'] }, { include: ['thinking'] }, { tool_choice: { type: 'auto' } }, { tool_choice: 'any' }, { reasoning: { effort: 'huge' } }, { reasoning: 'medium' },
      { text: { format: { ...format, name: undefined } } }, { text: { format: { ...format, name: 'an answer' } } }, { text: { format: { ...format, type: 'json' } } }, { text: { format: { ...format, schema: open } } }, { text: format },
      { tools: [{ ...good.tools[0], parameters: open }] }, { tools: [{ ...good.tools[0], name: 'show fit' }] }, 
      ...(id === 'openai' ? [{ service_tier: 'cheap' }, { max_output_tokens: 15 }] : [{ provider: { ...good.provider, zdr: 'yes' } }, { provider: { ...good.provider, data_collection: 'never' } }, { provider: { ...good.provider, private: true } }]),
      ...(id === 'openrouter' ? [{ provider: { ...good.provider, max_price: { prompt: 'cheap' } } }, { plugins: [{ id: 'internet' }] }] : []),
      // Its schema is the only one that asks for the type.
      ...(id === 'eurouter' ? [{ input: [{ ...message, type: undefined }] }, { provider: { ...good.provider, max_price: { prompt: '1' } } }] : []),
    ];
    for (const more of wrong) expect(await status(more), JSON.stringify(more)).toBe(400);
  });

  const good = { status: 'completed', output: [], usage: { input_tokens: 1, output_tokens: 1 } };
  const broken: [string, FakeTurn][] = [
    ['no JSON', { body: 'nope' }],
    ['no usage', { body: { ...good, usage: undefined } }],
    ['a failure', { body: { ...good, status: 'failed', error: { code: 'server_error' } } }],
    ['half a token', { usage: { output_tokens: 0.5 } }],
    ['more in the cache than there was', { usage: { input_tokens: 5, input_tokens_details: { cached_tokens: 6 } } }],
    ['no answer in time', { status: 0 }],
  ];
  test.each(broken)('%s counts as paid', async (_, turn) => {
    ai.script([turn]);
    expect(await failure(client().ask(params, 1000))).toMatchObject({ code: 'DOWN', charged: true });
    expect(ai.requests).toHaveLength(1);
  });

  test('no redirect is followed, and no other host gets the key', async () => {
    const heard: string[] = [];
    const other = createServer((request, response) => {
      heard.push(request.url!);
      response.end('{}');
    }).listen(0, '127.0.0.1');
    await once(other, 'listening');
    try {
      const location = `http://127.0.0.1:${(other.address() as AddressInfo).port}/v1/responses`;
      for (const status of [301, 302, 303, 307, 308]) {
        for (const route of [ask, ...check]) ai.answers.set(route, { status, headers: { location } });
        expect((await failure(client().ask(params, 5000))).code).toBe('DOWN');
        expect((await failure(client().models())).code).toBe('DOWN');
      }
      expect(heard).toEqual([]);
    } finally {
      other.close();
    }
  });

  test('checking a key costs nothing, and a public price list is asked without it', async () => {
    await client().models();
    expect(ai.requests.map(({ route }) => route)).toEqual(check);
    expect(ai.requests.map(({ headers }) => headers.authorization)).toEqual(id === 'openai' ? [`Bearer ${KEY}`] : [undefined, `Bearer ${KEY}`]);
  });

  if (id !== 'openai') {
    const list = check[0];
    test('a key that manages others is refused', async () => {
      ai.answers.set(check[1], { body: { data: id === 'eurouter' ? { type: 'management' } : { is_management_key: true } } });
      expect((await failure(client().models())).code).toBe('KEY');
    });

    test('a price that is not known, higher or not in USD refuses the key before it is sent', async () => {
      const { input, output, cacheRead, cacheWrite } = LIST[price]!;
      const usd = (nano: number) => String(nano / 1e9);
      const pricing = { prompt: usd(input), completion: usd(output), input_cache_read: usd(cacheRead), input_cache_write: usd(cacheWrite), currency: 'USD' };
      const answer = (more: object, name: string = model) => ai.answers.set(list, { body: { data: [{ id: name, pricing: { ...pricing, ...more } }] } });
      const dear: object[] = [
        { prompt: usd(input + 1) }, { completion: usd(output + 1) }, { input_cache_read: usd(cacheRead + 1) }, { input_cache_write: usd(cacheWrite + 1) }, { currency: 'EUR' },
        { prompt: 'free' }, { prompt: '-1' }, { completion: undefined }, { overrides: [{ min_prompt_tokens: 50_000, prompt: usd(input * 2) }] },
      ];
      for (const more of dear) {
        ai.requests.length = 0;
        answer(more);
        expect((await failure(client().models())).code, JSON.stringify(more)).toBe('PRICE');
        expect(ai.requests.map(({ route }) => route)).toEqual([list]);
      }
      answer({}, 'another');
      expect((await failure(client().models())).code).toBe('PRICE');
      // Cheaper is fine, and so is what only longer prompts than Fitsune's cost.
      answer({ prompt: usd(input - 1), overrides: [{ min_prompt_tokens: 100_000, prompt: usd(input * 5) }] });
      await client().models();
    });

    test('a price that has gone up since the key was stored stops a question before it is sent', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        await client().count(params);
        ai.answers.set(list, { body: { data: [] } });
        // Asked once an hour.
        await client().count(params);
        vi.setSystemTime(Date.now() + 3_600_001);
        expect((await failure(client().count(params))).code).toBe('PRICE');
      } finally {
        vi.useRealTimers();
      }
    });
  }

  test('the bound for the input holds for every script, and counts the hidden thinking', async () => {
    const ai1 = client();
    const bound = (content: string) => ai1.count({ messages: [{ role: 'user', content }] });
    const empty = await bound('');
    for (const text of ['Größe der Schiffsausrüstungsverbesserung', 'Щит корабля «Рифтер»', '護衛艦的裝備配置', '👩🏽‍🚀🚀🔥', '"\\\n\t\u0001', '\ud800']) {
      // No tokenizer makes more tokens than there are bytes, and none of these gets fewer.
      expect(await bound(text.repeat(50)) - empty, text).toBeGreaterThanOrEqual(Buffer.byteLength(text) * 50);
    }
    expect(empty).toBeGreaterThan(4000);
    ai.script([{ usage: { input_tokens: 10, output_tokens: 5000 } }]);
    await ai1.ask(params, 5000);
    expect(await bound('')).toBe(empty + 5000);
  });

  test('a price of the client is one of the list, with the fee', () => {
    const { input, output } = LIST[price]!;
    expect(costOf(price, { ...none, input: 1 })).toBe(Math.ceil(input * fee));
    expect(costOf(price, { ...none, output: 1 })).toBe(Math.ceil(output * fee));
  });

  test('a question without a limit for its answer is not sent', async () => {
    for (const max_tokens of [0, -1, 1.5, NaN]) await expect(client().ask({ ...params, max_tokens }, 5000)).rejects.toThrow(RangeError);
    expect(ai.requests).toHaveLength(0);
  });
});
