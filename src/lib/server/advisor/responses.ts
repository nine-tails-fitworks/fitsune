// The way to OpenAI, OpenRouter and EUrouter: one client for the Responses format, which takes and gives the words of
// Anthropic like the one in client.ts. What differs is data. Forms of 29.12.2026:
// https://developers.openai.com/api/reference/resources/responses/methods/create
// https://openrouter.ai/docs/api/api-reference/responses/create-a-response
// https://www.eurouter.ai/docs/api/responses/create-response
import { z } from 'zod';
import type { ProviderId } from '../../advisor/explain.ts';
import { AI_URL, getConfig } from '../config.ts';
import { AiError, caller, claude, FREE_MS, maybeTokens, requireLimit, tokens, type Ai, type Message, type Params } from './client.ts';
import { feeOf, LIST, type Usage } from './prices.ts';
import { SERVERS } from './providers.ts';

type Router = {
  ask: string;
  /** Free. Says whether the key is good. */
  check: string;
  /** Only of routers, whose prices change and whose answers say what they cost. `currency`: of a price that names none. */
  list: { path: string; currency: string | null } | null;
  /** What else a question says. `list`: what the model costs. */
  more: (list: Usage) => object;
};

/** Nobody who keeps or trains on what is asked, and only who does all that is asked for, such as a limit for the answer. */
const PRIVATE = { require_parameters: true, data_collection: 'deny', zdr: true };
const ROUTERS: Record<Exclude<ProviderId, 'anthropic'>, Router> = {
  // Named, because a project can have a dearer tier as its default.
  openai: { ask: '/v1/responses', check: '/v1/models', list: null, more: () => ({ service_tier: 'default' }) },
  openrouter: {
    ask: '/api/v1/responses',
    check: '/api/v1/key',
    list: { path: '/api/v1/models', currency: 'USD' },
    // An account can search the web by default, which costs extra. The prices are in USD per million tokens.
    more: ({ input, output }) => ({ provider: { ...PRIVATE, max_price: { prompt: String(input / 1000), completion: String(output / 1000) } }, plugins: [{ id: 'web', enabled: false }] }),
  },
  eurouter: { ask: '/v1/responses', check: '/v1/key', list: { path: '/v1/models', currency: null }, more: () => ({ provider: PRIVATE }) },
};

/** The fixed host of a provider. Only a fake on this computer, which has to be in the settings, takes the place of all. */
export function hostOf(provider: ProviderId): URL {
  const { base } = getConfig().ai;
  return base.origin === AI_URL ? new URL(SERVERS[provider].host) : base;
}

/** The AI behind a key. `key` must be one of `provider`, see providerOf, and `model` one of its models in prices.ts. For one question: it counts what this one has thought. */
export const aiFor = (provider: ProviderId, key: string, model = SERVERS[provider].standard): Ai => (provider === 'anthropic' ? claude(key, model) : responses(provider, key, model));

/** What the provider adds of its own, such as a system prompt and the marks around messages and tools. Far more than it is. */
const HIDDEN = 4000;

const checkSchema = z.object({ data: z.union([z.array(z.unknown()), z.looseObject({})]) });
const responseSchema = z.object({
  status: z.enum(['completed', 'incomplete']),
  incomplete_details: z.object({ reason: z.string().nullish() }).nullish(),
  output: z.array(z.looseObject({ type: z.string() })),
  usage: z.object({
    input_tokens: tokens,
    input_tokens_details: z.object({ cached_tokens: maybeTokens, cache_write_tokens: tokens.nullish() }).nullish(),
    output_tokens: tokens,
    // Checked on their own: without them the answer is still good.
    cost: z.unknown().optional(),
    cost_currency: z.unknown().optional(),
  }),
});
type Item = z.output<typeof responseSchema>['output'][number];

function responses(provider: keyof typeof ROUTERS, key: string, model: string): Ai {
  const name = model.slice(provider.length + 1);
  const router = ROUTERS[provider];
  const host = () => hostOf(provider);
  const call = caller(host, { authorization: `Bearer ${key}` }, provider);
  /** All tokens of the answers so far. The thinking in them comes back only encrypted, but costs as input again. */
  let written = 0;

  const bodyOf = ({ system, messages, tools, tool_choice, output_config: { effort, format } = {} }: Omit<Params, 'max_tokens'>) => ({
    model: name,
    store: false,
    include: ['reasoning.encrypted_content'],
    instructions: system,
    input: messages.flatMap(itemsOf),
    tools: tools?.map(({ name, description, input_schema, strict = false }) => ({ type: 'function', name, description, parameters: input_schema, strict })),
    tool_choice: tool_choice?.type,
    reasoning: effort && { effort },
    text: format && { format: { type: 'json_schema', name: 'answer', schema: format.schema, strict: true } },
    ...router.more(listed(model)),
  });

  return {
    /** An upper bound, not an estimate: no token is shorter than a byte. Also makes sure that the price is still the known one. */
    async count(params) {
      if (router.list && Date.now() - (checkedAt.get(model) ?? -Infinity) > HOUR) await checkPrice(host, router.list, model, name);
      return Buffer.byteLength(JSON.stringify(bodyOf(params), (field, value: unknown) => (field === 'encrypted_content' ? undefined : value))) + written + HIDDEN;
    },

    async ask(params, timeoutMs, signal) {
      const { max_tokens } = params;
      requireLimit(max_tokens);
      const { status, incomplete_details, output, usage } = await call(router.ask, { ...bodyOf(params), max_output_tokens: max_tokens }, responseSchema, timeoutMs, true, signal);
      const { cached_tokens = 0, cache_write_tokens } = usage.input_tokens_details ?? {};
      // Without a word about it all that is new may have been written to the cache, which is the dearest.
      const cacheWrite = cache_write_tokens ?? usage.input_tokens - cached_tokens;
      const input = usage.input_tokens - cached_tokens - cacheWrite;
      if (input < 0 || cacheWrite < 0) throw new AiError('DOWN', 'The AI gave an unreadable usage', true);
      written += usage.output_tokens;
      const content = output.map(blockOf);
      const refused = incomplete_details?.reason === 'content_filter' || content.some(({ type }) => type === 'refusal');
      return {
        content,
        stopReason: refused ? 'refusal' : status === 'incomplete' ? 'max_tokens' : content.some(({ type }) => type === 'tool_use') ? 'tool_use' : 'end_turn',
        usage: { input, cacheWrite, cacheRead: cached_tokens, output: usage.output_tokens },
        ...(router.list && { cost: costIn(usage, router.list.currency, model) }),
      };
    },

    async models() {
      if (router.list) await checkPrice(host, router.list, model, name);
      const { data } = await call(router.check, null, checkSchema, FREE_MS);
      const { is_management_key, is_provisioning_key, type } = data as Record<string, unknown>;
      if (is_management_key === true || is_provisioning_key === true || type === 'management') throw new AiError('KEY', 'The key is for the management');
    },
  };
}

function listed(model: string): Usage {
  if (!Object.hasOwn(LIST, model)) throw new RangeError('A model without a price');
  return LIST[model]!;
}

/** Null: nobody knows what it has cost in USD. An amount in EUR is not converted. */
function costIn({ cost, cost_currency }: { cost?: unknown; cost_currency?: unknown }, currency: string | null, model: string): number | null {
  const usd = z.number().min(0).max(1_000_000).safeParse(cost);
  return usd.success && (cost_currency ?? currency) === 'USD' ? Math.ceil(usd.data * 1e9 * feeOf(model)) : null;
}

/** What the AI says, in the words of Anthropic. `raw` goes back as it came. */
function blockOf(raw: Item): Message['content'][number] {
  if (raw.type === 'function_call') return { type: 'tool_use', id: raw.call_id, name: raw.name, input: parsed(raw.arguments), raw };
  if (raw.type !== 'message' || !Array.isArray(raw.content)) return { type: 'thinking', raw };
  const parts = raw.content as { type?: unknown; text?: unknown }[];
  if (parts.some((part) => part?.type === 'refusal')) return { type: 'refusal', raw };
  return { type: 'text', text: parts.map((part) => (part?.type === 'output_text' ? part.text : '')).join(''), raw };
}

/** Null for what is no JSON: the tools say then what they need. */
function parsed(text: unknown): unknown {
  try {
    return JSON.parse(String(text));
  } catch {
    return null;
  }
}

/** A message of the loop as items. */
function itemsOf(message: unknown): unknown[] {
  const { role, content } = message as { role: string; content: string | { type: string; [field: string]: unknown }[] };
  if (typeof content === 'string') return [{ type: 'message', role, content: [{ type: 'input_text', text: content }] }];
  if (role === 'assistant') return content.map(({ raw }) => raw);
  if (content[0]?.type === 'tool_result') return content.map((result) => ({ type: 'function_call_output', call_id: result.tool_use_id, output: result.content }));
  return [{ type: 'message', role, content: content.map(({ text }) => ({ type: 'input_text', text })) }];
}

const HOUR = 3_600_000;
/** When the price of a model was last seen to be no higher than the one of prices.ts. */
const checkedAt = new Map<string, number>();
/** No prompt of Fitsune is longer, see worstCase. */
const LONGEST = 99_000;
const FIELDS = { input: 'prompt', output: 'completion', cacheRead: 'input_cache_read', cacheWrite: 'input_cache_write' } as const;
const listSchema = z.object({
  data: z.array(z.looseObject({ id: z.string(), pricing: z.looseObject({ overrides: z.array(z.looseObject({ min_prompt_tokens: z.number().nullish() })).nullish() }) })),
});

/** Throws PRICE for a model that is not in the public list of a router any more, has another currency or costs more. Sends no key. */
async function checkPrice(host: () => URL, { path, currency }: NonNullable<Router['list']>, model: string, name: string): Promise<void> {
  const { data } = await caller(host, {})(path, null, listSchema, FREE_MS);
  const pricing = data.find(({ id }) => id === name)?.pricing;
  const known = listed(model);
  const isKnown = (prices: Record<string, unknown>) =>
    (Object.keys(FIELDS) as (keyof Usage)[]).every((kind) => {
      // As text in USD per token.
      const nano = Number(prices[FIELDS[kind]] ?? NaN) * 1e9;
      return nano >= 0 && nano <= known[kind] + 1e-6;
    });
  const all = pricing && [pricing, ...(pricing.overrides ?? []).filter(({ min_prompt_tokens }) => (min_prompt_tokens ?? 0) <= LONGEST).map((more) => ({ ...pricing, ...more }))];
  if (!all || (pricing.currency ?? currency) !== 'USD' || !all.every(isKnown)) throw new AiError('PRICE', 'The model costs more than Fitsune knows');
  checkedAt.set(model, Date.now());
}
