/** Tokens of one request, or what one of each costs. */
export type Usage = { input: number; cacheWrite: number; cacheRead: number; output: number };

/**
 * What the lists of the providers say, in nano-USD per token: USD per million tokens × 1000. Who is not Anthropic stands
 * before the name of the model. `cacheWrite` is for the cache of 5 minutes, at the others of 30; longer ones are dearer and
 * must not be used. From https://platform.claude.com/docs/en/about-claude/pricing on 26.12.2026, and on 29.12.2026 from
 * https://developers.openai.com/api/docs/pricing, https://openrouter.ai/api/v1/models and https://api.eurouter.ai/v1/models.
 */
export const LIST: Record<string, Usage> = {
  'claude-opus-5-6': { input: 4000, cacheWrite: 5000, cacheRead: 200, output: 20000 },
  'claude-sonnet-5-6': { input: 2000, cacheWrite: 2500, cacheRead: 100, output: 10000 },
  'claude-haiku-5-5': { input: 100, cacheWrite: 125, cacheRead: 10, output: 500 },
  'openai:gpt-6.2-sol': { input: 2000, cacheWrite: 2500, cacheRead: 100, output: 10000 },
  'openai:gpt-6-luna': { input: 100, cacheWrite: 125, cacheRead: 10, output: 500 },
  'openrouter:openai/gpt-6.2-sol': { input: 2000, cacheWrite: 2500, cacheRead: 100, output: 10000 },
  'openrouter:openai/gpt-6-luna': { input: 100, cacheWrite: 125, cacheRead: 10, output: 500 },
  'eurouter:claude-sonnet-5-5': { input: 2200, cacheWrite: 2750, cacheRead: 110, output: 11000 },
  'eurouter:gpt-6-luna': { input: 120, cacheWrite: 150, cacheRead: 12, output: 600 },
};

/**
 * What the routers take on top when somebody buys credits, the highest of their plans. Taxes are not in it, as with Anthropic.
 * shortcut: OpenRouter takes at least 0.80 USD, so buying less than 15 USD at once costs more than this, count it if somebody minds.
 */
const FEES: Record<string, number> = { openrouter: 1.055, eurouter: 1.15 };
export const feeOf = (model: string): number => FEES[model.split(':')[0]!] ?? 1;

/** What a token really costs: `LIST` with the fee, rounded up. */
export const MODELS: Record<string, Usage> = Object.fromEntries(
  Object.entries(LIST).map(([model, { input, cacheWrite, cacheRead, output }]) => {
    const paid = (nano: number) => Math.ceil(nano * feeOf(model));
    return [model, { input: paid(input), cacheWrite: paid(cacheWrite), cacheRead: paid(cacheRead), output: paid(output) }];
  }),
);

/** The most a round may send, by the counter. With the margin of worstCase it stays below the dear prompts of every model, the shortest of which are Haiku's. */
export const MAX_INPUT_TOKENS = 90_000;

/** In nano-USD. Throws a RangeError for anything that has no price. */
export function costOf(model: string, usage: Usage): number {
  const price = priceOf(model);
  const { input, cacheWrite, cacheRead, output } = usage;
  for (const tokens of [input, cacheWrite, cacheRead, output]) requireTokens(tokens);
  // Haiku 5.5 takes five times as much for all of a request whose prompt has more than 100,000 tokens.
  const times = model === 'claude-haiku-5-5' && input + cacheWrite + cacheRead > 100_000 ? 5 : 1;
  return times * (input * price.input + cacheWrite * price.cacheWrite + cacheRead * price.cacheRead + output * price.output);
}

/** The most a round can cost: the counter only estimates, so a tenth more input, all of it written to the cache, and all of `maxTokens`. */
export function worstCase(model: string, input: number, maxTokens: number): number {
  requireTokens(input);
  if (input > MAX_INPUT_TOKENS) throw new RangeError(`More than ${MAX_INPUT_TOKENS} tokens of input`);
  return costOf(model, { input: 0, cacheWrite: Math.ceil((input * 11) / 10), cacheRead: 0, output: maxTokens });
}

/** The most tokens of an answer that `left` pays for in the worst case, below 1 when not even the question fits. */
export function affordable(model: string, input: number, left: number): number {
  return input > MAX_INPUT_TOKENS ? 0 : Math.floor((left - worstCase(model, input, 0)) / priceOf(model).output);
}

function priceOf(model: string): Usage {
  if (!Object.hasOwn(MODELS, model)) throw new RangeError('A model without a price');
  return MODELS[model]!;
}

function requireTokens(tokens: number): void {
  if (!Number.isSafeInteger(tokens) || tokens < 0) throw new RangeError('Not a number of tokens');
}
