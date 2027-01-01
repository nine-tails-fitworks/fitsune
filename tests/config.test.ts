import { describe, expect, test } from 'vitest';
import { readConfig } from '../src/lib/server/config.ts';
import { AI_KEYS } from '../tools/fake-ai/server.ts';

const key = (byte: number) => Buffer.alloc(32, byte).toString('base64');
const valid: Record<string, string | undefined> = {
  ORIGIN: 'https://fitsune.example',
  DATABASE_URL: 'postgres://localhost/fitsune',
  EVE_CLIENT_ID: 'client',
  EVE_CLIENT_SECRET: 'test-client-secret-0001',
  ESI_CONTACT: 'test@fitsune.example',
  TOKEN_KEYS: `k1:${key(1)}`,
};
const CHANNEL = 'UCabcdefghijklmnopqrstuv';
const local = { ...valid, ORIGIN: 'http://localhost:5173' };

test('reads a complete environment with its defaults', () => {
  const config = readConfig({ ...valid, TOKEN_KEYS: `k2:${key(2)},k1:${key(1)}`, EVE_SSO_URL: '' });
  expect(config.origin.origin).toBe('https://fitsune.example');
  expect(config.sso.base.href).toBe('https://login.eveonline.com/');
  expect(config.esi.base.href).toBe('https://esi.evetech.net/');
  expect(config.esi.userAgent).toContain('test@fitsune.example');
  expect(config.tokenKeys.map((k) => k.id)).toEqual(['k2', 'k1']);
  expect(config.tokenKeys[0]!.key).toEqual(Buffer.alloc(32, 2));
  expect(config.dataDir).toBe('data');
});

test('refuses to start without a secret and names it', () => {
  expect(() => readConfig({ ...valid, EVE_CLIENT_SECRET: undefined })).toThrow(/EVE_CLIENT_SECRET/);
});

test('trims the client secret and the contact and refuses short ones', () => {
  const config = readConfig({ ...valid, EVE_CLIENT_SECRET: ` ${'s'.repeat(20)}\n`, ESI_CONTACT: ' a@b ' });
  expect(config.sso.clientSecret).toBe('s'.repeat(20));
  expect(config.esi.userAgent).toBe('Fitsune/0.1 (a@b)');
  expect(() => readConfig({ ...valid, EVE_CLIENT_SECRET: `${'s'.repeat(19)}  ` })).toThrow(/EVE_CLIENT_SECRET/);
  expect(() => readConfig({ ...valid, ESI_CONTACT: 'ab  ' })).toThrow(/ESI_CONTACT/);
});

test.each(['ORIGIN', 'DATABASE_URL', 'EVE_CLIENT_ID', 'EVE_CLIENT_SECRET', 'ESI_CONTACT', 'TOKEN_KEYS'])(
  'needs %s',
  (name) => expect(() => readConfig({ ...valid, [name]: '' })).toThrow(new RegExp(name)),
);

test('an error never contains the value', () => {
  expect(() => readConfig({ ...valid, TOKEN_KEYS: 'k1:c2hvcnQ=' })).toThrow(expect.not.stringContaining('c2hvcnQ'));
});

describe('refused settings', () => {
  test.each([
    ['DATABASE_URL', 'mysql://user:hunter2@localhost/x'],
    ['DATABASE_URL', 'hunter2'],
    ['ESI_CONTACT', 'a@b.example\r\nX-Evil: hunter2'],
    ['TOKEN_KEYS', key(1)],
    ['TOKEN_KEYS', `k1:${key(1)},k1:${key(2)}`],
    ['TOKEN_KEYS', `k1:${key(1)}!`],
    ['ORIGIN', 'https://fitsune.example/hunter2'],
  ])('%s = %j', (name, value) => {
    let message = '';
    try {
      readConfig({ ...valid, [name]: value });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain(name);
    expect(message).not.toContain(value);
  });
});

test.each(['https://evil.example', 'http://login.eveonline.com', 'https://login.eveonline.com.evil.example'])(
  'refuses %s as SSO',
  (url) => expect(() => readConfig({ ...valid, EVE_SSO_URL: url })).toThrow(/EVE_SSO_URL/),
);

test('refuses a foreign ESI', () => {
  expect(() => readConfig({ ...local, EVE_ESI_URL: 'https://esi.evetech.net.evil.example' })).toThrow(/EVE_ESI_URL/);
});

test('a local fake EVE needs a local ORIGIN', () => {
  for (const name of ['EVE_SSO_URL', 'EVE_ESI_URL']) {
    expect(() => readConfig({ ...valid, [name]: 'http://localhost:1' })).toThrow(new RegExp(name));
    expect(() => readConfig({ ...local, [name]: 'http://localhost:1' })).not.toThrow();
  }
});

test('zKillboard has a contact of its own and is off without it', () => {
  for (const contact of [undefined, '', '  ']) expect(readConfig({ ...valid, ZKILL_CONTACT: contact }).zkill).toBeNull();
  const { zkill, esi } = readConfig({ ...valid, ZKILL_CONTACT: ' z@b.example ' });
  expect(zkill).toMatchObject({ userAgent: 'Fitsune/0.1 (z@b.example)' });
  expect([zkill!.archive.href, zkill!.api.href]).toEqual(['https://r2z2.zkillboard.com/', 'https://zkillboard.com/']);
  expect(esi.userAgent).not.toContain('z@b');
  for (const contact of ['ab', 'z@b.example\r\nX-Evil: hunter2']) {
    expect(() => readConfig({ ...valid, ZKILL_CONTACT: contact })).toThrow(/settings: ZKILL_CONTACT$/);
  }
});

test('a local fake replaces both hosts of zKillboard, any other address is refused', () => {
  const { zkill } = readConfig({ ...local, ZKILL_CONTACT: 'z@b', ZKILL_URL: 'http://localhost:1' });
  expect([zkill!.archive.href, zkill!.api.href]).toEqual(['http://localhost:1/', 'http://localhost:1/']);
  expect(() => readConfig({ ...valid, ZKILL_CONTACT: 'z@b', ZKILL_URL: 'http://localhost:1' })).toThrow(/ZKILL_URL/);
  expect(() => readConfig({ ...local, ZKILL_CONTACT: 'z@b', ZKILL_URL: 'https://zkillboard.com.evil.example' })).toThrow(/ZKILL_URL/);
});

test('YouTube is off without a key, and its channels are read', () => {
  for (const given of [undefined, '', '  ']) expect(readConfig({ ...valid, YOUTUBE_API_KEY: given, YOUTUBE_CHANNELS: CHANNEL }).youtube).toBeNull();
  const { youtube } = readConfig({ ...valid, YOUTUBE_API_KEY: ' key-1 ', YOUTUBE_CHANNELS: ` ${CHANNEL} , ${CHANNEL},` });
  expect(youtube).toEqual({ base: new URL('https://www.googleapis.com'), key: 'key-1', channels: [CHANNEL] });
  expect(readConfig({ ...valid, YOUTUBE_API_KEY: 'key-1' }).youtube!.channels).toEqual([]);
});

test('a bad key, bad channels and more than 20 are refused without their value', () => {
  const many = Array.from({ length: 21 }, (_, i) => `UC${String(i).padStart(22, '0')}`);
  expect(readConfig({ ...valid, YOUTUBE_API_KEY: 'key-1', YOUTUBE_CHANNELS: many.slice(1).join(',') }).youtube!.channels).toHaveLength(20);
  for (const channels of [many.join(','), 'hunter2', `${CHANNEL}&key=1`]) expect(() => readConfig({ ...valid, YOUTUBE_API_KEY: 'key-1', YOUTUBE_CHANNELS: channels })).toThrow(/settings: YOUTUBE_CHANNELS$/);
  for (const bad of ['hunter2\r\nX-Evil: 1', 'hunter 2']) expect(() => readConfig({ ...valid, YOUTUBE_API_KEY: bad })).toThrow(/settings: YOUTUBE_API_KEY$/);
});

test('the key of YouTube goes to Google, or to a local fake from a local ORIGIN', () => {
  const given = { YOUTUBE_API_KEY: 'key-1', YOUTUBE_URL: 'http://localhost:1' };
  expect(readConfig({ ...local, ...given }).youtube!.base.href).toBe('http://localhost:1/');
  expect(() => readConfig({ ...valid, ...given })).toThrow(/YOUTUBE_URL/);
  for (const url of ['https://www.googleapis.com.evil.example', 'http://www.googleapis.com', 'https://youtube.googleapis.com']) expect(() => readConfig({ ...local, ...given, YOUTUBE_URL: url })).toThrow(/YOUTUBE_URL/);
});

test('the AI is off by default, and its key and limit are read', () => {
  expect(readConfig(valid).ai).toEqual({ base: new URL('https://api.anthropic.com'), key: null, provider: 'anthropic', model: 'claude-opus-5-6', monthlyNano: 0, owner: null });
  // As copied from .env.example.
  expect(readConfig({ ...valid, ANTHROPIC_API_KEY: ' ', AI_API_KEY: ' ', AI_MODEL: '', AI_MONTHLY_USD: '', OWNER_CHARACTER_ID: '' }).ai).toEqual(readConfig(valid).ai);
  const { ai } = readConfig({ ...valid, ANTHROPIC_API_KEY: ' key-1 ', AI_MODEL: 'claude-haiku-5-5', AI_MONTHLY_USD: ' 20 ' });
  expect(ai).toMatchObject({ key: 'key-1', model: 'claude-haiku-5-5', monthlyNano: 20_000_000_000 });
});

test('the monthly limit is a whole number of nano-USD up to 1000 USD', () => {
  const limit = (given: string) => readConfig({ ...valid, AI_MONTHLY_USD: given }).ai.monthlyNano;
  expect([limit('0.29'), limit('8.2'), limit('1000'), limit('1000.00')]).toEqual([290_000_000, 8_200_000_000, 1e12, 1e12]);
  for (const bad of ['1000.01', '1001', '-1', '1e3', '0x10', '1,50', '0.001', 'NaN', '20 USD']) {
    expect(() => limit(bad), bad).toThrow(/settings: AI_MONTHLY_USD$/);
  }
});

test('the provider of the operator follows from the key, and the model has to be one of its own', () => {
  const read = (given: Record<string, string>) => readConfig({ ...valid, ...given }).ai;
  expect(read({ AI_API_KEY: ` ${AI_KEYS.openai} ` })).toMatchObject({ key: AI_KEYS.openai, provider: 'openai', model: 'openai:gpt-6.2-sol' });
  expect(read({ AI_API_KEY: AI_KEYS.openrouter, AI_MODEL: 'openai/gpt-6-luna' })).toMatchObject({ provider: 'openrouter', model: 'openrouter:openai/gpt-6-luna' });
  expect(read({ AI_API_KEY: AI_KEYS.eurouter })).toMatchObject({ provider: 'eurouter', model: 'eurouter:claude-sonnet-5-5' });
  expect(read({ AI_API_KEY: AI_KEYS.anthropic })).toMatchObject({ provider: 'anthropic', model: 'claude-opus-5-6' });
  for (const [key, model] of [['openai', 'claude-opus-5-6'], ['anthropic', 'gpt-6.2-sol'], ['anthropic', 'openai:gpt-6.2-sol'], ['openai', 'openai:gpt-6.2-sol'], ['openrouter', 'gpt-6.2-sol']] as const) {
    expect(() => read({ AI_API_KEY: AI_KEYS[key], AI_MODEL: model }), `${key} ${model}`).toThrow(/settings: AI_MODEL$/);
  }
});

test('a key that nobody knows, two keys, and one of another provider in the old setting stop the start without their value', () => {
  for (const bad of ['key-1', 'hunter2', 'sk-ant-admin01-0123456789abcdefghij', 'eur_mgmt_0123456789.abcdefghij', `${AI_KEYS.openai}\nX: 1`]) expect(() => readConfig({ ...valid, AI_API_KEY: bad }), bad).toThrow(/settings: AI_API_KEY$/);
  expect(() => readConfig({ ...valid, ANTHROPIC_API_KEY: 'key-1', AI_API_KEY: AI_KEYS.openai })).toThrow(/settings: ANTHROPIC_API_KEY, AI_API_KEY$/);
  for (const other of ['openai', 'openrouter', 'eurouter'] as const) expect(() => readConfig({ ...valid, ANTHROPIC_API_KEY: AI_KEYS[other] }), other).toThrow(/settings: ANTHROPIC_API_KEY$/);
});

test('the owner is one character or nobody', () => {
  const owner = (given: string) => readConfig({ ...valid, OWNER_CHARACTER_ID: given }).ai.owner;
  expect([owner(' 90000001 '), owner('2112000000'), owner(' ')]).toEqual([90000001, 2112000000, null]);
  for (const bad of ['0', '-1', '1.5', '1e9', '0x10', '90000001,90000002', 'Mara', '9'.repeat(16)]) expect(() => owner(bad), bad).toThrow(/settings: OWNER_CHARACTER_ID$/);
});

test('a model without a price and a bad key stop the start without their value', () => {
  for (const model of ['claude-opus-9', 'constructor', 'toString']) expect(() => readConfig({ ...valid, AI_MODEL: model }), model).toThrow(/settings: AI_MODEL$/);
  for (const bad of ['hunter2\r\nX-Evil: 1', 'hunter 2', 'schlüssel']) expect(() => readConfig({ ...valid, ANTHROPIC_API_KEY: bad })).toThrow(/settings: ANTHROPIC_API_KEY$/);
});

test('the key of the AI goes to Anthropic, or to a local fake from a local ORIGIN', () => {
  const given = { ANTHROPIC_API_KEY: 'key-1', AI_URL: 'http://localhost:1' };
  expect(readConfig({ ...local, ...given }).ai.base.href).toBe('http://localhost:1/');
  expect(() => readConfig({ ...valid, ...given })).toThrow(/AI_URL/);
  for (const url of ['https://api.anthropic.com.evil.example', 'http://api.anthropic.com', 'https://api.anthropic.com/v1', 'https://key@api.anthropic.com']) expect(() => readConfig({ ...local, ...given, AI_URL: url }), url).toThrow(/AI_URL/);
});

test('ORIGIN without https is refused except on localhost', () => {
  expect(() => readConfig({ ...valid, ORIGIN: 'http://fitsune.example' })).toThrow(/ORIGIN/);
  expect(() => readConfig({ ...valid, ORIGIN: 'http://localhost.evil.example' })).toThrow(/ORIGIN/);
  for (const origin of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000']) {
    expect(() => readConfig({ ...valid, ORIGIN: origin })).not.toThrow();
  }
});
