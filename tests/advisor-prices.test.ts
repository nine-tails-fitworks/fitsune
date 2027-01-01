import { expect, test } from 'vitest';
import { affordable, costOf, MODELS, worstCase } from '../src/lib/server/advisor/prices.ts';

const M = 1_000_000;
const none = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };

/** In USD, as on https://platform.claude.com/docs/en/about-claude/pricing on 26.12.2026: input, write for 5 minutes, read, output. */
test.each([
  ['claude-opus-5-6', 4, 5, 0.2, 20],
  ['claude-sonnet-5-6', 2, 2.5, 0.1, 10],
  ['claude-haiku-5-5', 0.1, 0.125, 0.01, 0.5],
])('a million tokens of %s cost what the price list says', (model, input, cacheWrite, cacheRead, output) => {
  // Many small requests: a long one is dearer with Haiku.
  const million = (usage: Partial<typeof none>) => (costOf(model, { ...none, ...usage }) * 1000) / 1e9;
  expect(million({ input: M / 1000 })).toBeCloseTo(input, 9);
  expect(million({ cacheWrite: M / 1000 })).toBeCloseTo(cacheWrite, 9);
  expect(million({ cacheRead: M / 1000 })).toBeCloseTo(cacheRead, 9);
  expect(million({ output: M / 1000 })).toBeCloseTo(output, 9);
});

test('the kinds of tokens add up, in whole nano-USD', () => {
  expect(costOf('claude-opus-5-6', { input: 3, cacheWrite: 5, cacheRead: 7, output: 11 })).toBe(3 * 4000 + 5 * 5000 + 7 * 200 + 11 * 20000);
  for (const price of Object.values(MODELS).flatMap(Object.values)) expect(Number.isSafeInteger(price)).toBe(true);
});

test('a prompt over 100,000 tokens of Haiku costs five times as much, whatever its tokens are', () => {
  expect(costOf('claude-haiku-5-5', { input: 40_000, cacheWrite: 20_000, cacheRead: 40_000, output: 10 })).toBe(40_000 * 100 + 20_000 * 125 + 40_000 * 10 + 10 * 500);
  expect(costOf('claude-haiku-5-5', { input: 40_001, cacheWrite: 20_000, cacheRead: 40_000, output: 10 })).toBe(5 * (40_001 * 100 + 20_000 * 125 + 40_000 * 10 + 10 * 500));
  expect(costOf('claude-opus-5-6', { ...none, input: 200_000 })).toBe(200_000 * 4000);
});

test('the worst case is a tenth more input at the dearest price and all of the answer', () => {
  expect(worstCase('claude-opus-5-6', 1000, 2000)).toBe(1100 * 5000 + 2000 * 20000);
  // Rounded up to a whole token.
  expect(worstCase('claude-opus-5-6', 1, 1)).toBe(2 * 5000 + 20000);
  expect(worstCase('claude-haiku-5-5', 90_000, 1)).toBe(99_000 * 125 + 500);
});

test('no round has more than 90,000 tokens of input', () => {
  expect(() => worstCase('claude-opus-5-6', 90_001, 1)).toThrow(/90000/);
});

test('what is no number of tokens, or no known model, gives no price', () => {
  for (const bad of [-1, 0.5, NaN, Infinity, '7' as unknown as number]) {
    expect(() => costOf('claude-opus-5-6', { ...none, output: bad }), String(bad)).toThrow(RangeError);
    expect(() => worstCase('claude-opus-5-6', bad, 1), String(bad)).toThrow(RangeError);
    expect(() => worstCase('claude-opus-5-6', 1, bad), String(bad)).toThrow(RangeError);
  }
  for (const model of ['claude-opus-9', 'constructor', '']) expect(() => costOf(model, none), model).toThrow(RangeError);
});

/** In USD, read on 29.12.2026: https://developers.openai.com/api/docs/pricing, https://openrouter.ai/api/v1/models and https://api.eurouter.ai/v1/models. With the fee for buying credits, 5.5 % and 15 %. */
test.each([
  ['openai:gpt-6.2-sol', 2, 2.5, 0.1, 10, 1],
  ['openai:gpt-6-luna', 0.1, 0.125, 0.01, 0.5, 1],
  ['openrouter:openai/gpt-6.2-sol', 2, 2.5, 0.1, 10, 1.055],
  ['openrouter:openai/gpt-6-luna', 0.1, 0.125, 0.01, 0.5, 1.055],
  ['eurouter:claude-sonnet-5-5', 2.2, 2.75, 0.11, 11, 1.15],
  ['eurouter:gpt-6-luna', 0.12, 0.15, 0.012, 0.6, 1.15],
])('%s costs what its list says, with the fee and rounded up', (model, input, cacheWrite, cacheRead, output, fee) => {
  for (const [kind, usd] of Object.entries({ input, cacheWrite, cacheRead, output })) {
    const nano = costOf(model, { ...none, [kind]: 1 });
    expect(nano, kind).toBeGreaterThanOrEqual(usd * 1000 * fee - 1e-6);
    expect(nano, kind).toBeLessThan(usd * 1000 * fee + 1);
  }
});

test('a round with all the money that is left costs no more than that, with every model', () => {
  for (const model of Object.keys(MODELS)) {
    for (const [tokens, left] of [[90_000, 500_000_000], [12_345, 100_000_001], [1, 30_000_000]] as const) {
      const most = affordable(model, tokens, left);
      if (most >= 0) expect(worstCase(model, tokens, most), `${model} ${tokens}`).toBeLessThanOrEqual(left);
    }
  }
});
