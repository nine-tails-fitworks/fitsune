// The way to Anthropic, and what the other providers in responses.ts share with it. Three addresses of the Messages API, each
// asked exactly once per call: a repeat that nobody has counted would cost money. Form of 26.12.2026,
// https://platform.claude.com/docs/en/api/messages/create.
import { z } from 'zod';
import type { ProviderId } from '../../advisor/explain.ts';
import { getConfig } from '../config.ts';
import { request } from '../http.ts';
import type { Usage } from './prices.ts';
import { SERVERS } from './providers.ts';

const VERSION = '2026-10-21';
const MAX_BYTES = 4 * 1024 * 1024;
export const FREE_MS = 10_000;

type Cached = { cache_control?: { type: 'ephemeral' } };
/** What a round may send, in the words of Anthropic, without the model. */
export type Params = Cached & {
  max_tokens: number;
  messages: unknown[];
  system?: unknown;
  /** Only tools of our own: those that run at Anthropic cost extra. */
  tools?: (Cached & { name: string; description?: string; input_schema: unknown; strict?: boolean })[];
  tool_choice?: { type: 'auto' | 'none' };
  thinking?: { type: 'adaptive' };
  output_config?: { effort?: string; format?: { type: 'json_schema'; schema: unknown } };
};
export type Message = { content: { type: string; [field: string]: unknown }[]; stopReason: string | null; usage: Usage; /** In nano-USD, where the provider says it itself. Null: it should have, and nobody knows. */ cost?: number | null };

/**
 * KEY: the key is refused. CREDIT: the account has no credit left, or a spend limit there is reached. BUSY: too much is
 * asked, or the servers are overloaded. REQUEST: this question is refused. PRICE: the model costs more than prices.ts says, or nobody knows. DOWN:
 * anything else. Names neither the key nor what was sent.
 */
export class AiError extends Error {
  override name = 'AiError';
  code: 'KEY' | 'CREDIT' | 'BUSY' | 'REQUEST' | 'PRICE' | 'DOWN';
  /** Nobody knows what it has cost, so it counts as the worst case. */
  charged: boolean;
  /** When BUSY says how long to wait. */
  retryAfterMs: number | null;
  constructor(code: AiError['code'], message: string, charged = false, retryAfterMs: number | null = null) {
    super(message);
    this.code = code;
    this.charged = charged;
    this.retryAfterMs = retryAfterMs;
  }
}

// Far more than any model takes, and still an amount of money that can be counted.
export const tokens = z.int().min(0).max(100_000_000);
export const maybeTokens = tokens.nullish().transform((count) => count ?? 0);
const countSchema = z.object({ input_tokens: tokens });
const messageSchema = z.object({
  type: z.literal('message'),
  content: z.array(z.looseObject({ type: z.string() })),
  stop_reason: z.string().nullable(),
  usage: z.object({ input_tokens: tokens, cache_creation_input_tokens: maybeTokens, cache_read_input_tokens: maybeTokens, output_tokens: tokens }),
});

/** How a refusal says why. Only these are read of it. */
const refusalSchema = z.object({
  error: z.object({ type: z.unknown(), code: z.unknown(), message: z.unknown(), metadata: z.object({ limit_source: z.unknown() }).partial().nullish().catch(null), details: z.object({ error_code: z.unknown() }).partial().nullish().catch(null) }).partial(),
});

/** `other`: who it is if not Anthropic, see refusal. */
export function caller(base: () => URL, headers: Record<string, string>, other: ProviderId | null = null) {
  /** `paid`: a question, which may have cost something also when it gave no answer. */
  return async function call<T>(path: string, body: object | null, schema: z.ZodType<T>, timeoutMs: number, paid = false, signal?: AbortSignal): Promise<T> {
    let response: Response;
    try {
      response = await request(base(), path, {
        method: body ? 'POST' : 'GET',
        headers: { ...headers, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
        timeoutMs,
        signal: signal ?? null,
        maxBytes: MAX_BYTES,
      });
    } catch (error) {
      throw new AiError('DOWN', (error as Error).message, paid);
    }
    const { status } = response;
    const given = await response.json().catch(() => null);
    const retryAfter = response.headers.get('retry-after');
    // At EUrouter only a spent limit of the key does not say how long to wait.
    if (status !== 200) throw refusal(status, retryAfter, paid, other !== null, lacksCredit(status, given) || (other === 'eurouter' && status === 429 && !retryAfter));
    const answer = schema.safeParse(given);
    if (!answer.success) throw new AiError('DOWN', 'The AI gave an unreadable answer', paid);
    return answer.data;
  };
}

export type Ai = ReturnType<typeof claude>;

export function claude(key: string, model = SERVERS.anthropic.standard) {
  const call = caller(() => getConfig().ai.base, { 'x-api-key': key, 'anthropic-version': VERSION });
  return {
    /** Tokens of input that a question would have. Free. An estimate. */
    async count(params: Omit<Params, 'max_tokens'>): Promise<number> {
      return (await call('/v1/messages/count_tokens', counted(model, params), countSchema, FREE_MS)).input_tokens;
    },

    /** `signal` ends the wait, but what has been sent costs. */
    async ask(params: Params, timeoutMs: number, signal?: AbortSignal): Promise<Message> {
      const { max_tokens } = params;
      requireLimit(max_tokens);
      // Named, because a workspace can have other defaults, and those cost more.
      const body = { ...counted(model, params), max_tokens, inference_geo: 'global', service_tier: 'standard_only' };
      const { content, stop_reason, usage } = await call('/v1/messages', body, messageSchema, timeoutMs, true, signal);
      return {
        content,
        stopReason: stop_reason,
        usage: { input: usage.input_tokens, cacheWrite: usage.cache_creation_input_tokens, cacheRead: usage.cache_read_input_tokens, output: usage.output_tokens },
      };
    },

    /** Whether the key is good. Free. */
    async models(): Promise<void> {
      await call('/v1/models', null, z.object({ data: z.array(z.unknown()) }), FREE_MS);
    },
  };
}

export function requireLimit(maxTokens: number): void {
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) throw new RangeError('A question needs a limit for its answer');
}

/** Field by field, so that nothing that changes the price gets through, such as another speed or a second model. */
function counted(model: string, { messages, system, tools, tool_choice, thinking, output_config, cache_control }: Omit<Params, 'max_tokens'>) {
  // Tools that run at Anthropic have a type and cost extra, and so does a cache for an hour.
  if (tools?.some((tool) => 'type' in tool) || [cache_control, ...(tools ?? []).map((tool) => tool.cache_control)].some((cache) => cache && 'ttl' in cache)) {
    throw new RangeError('This would cost more than the price list says');
  }
  return { model, messages, system, tools, tool_choice, thinking, output_config, cache_control };
}

/** What billing and spend limits are called, all with a 429: at OpenAI (as type or code) and, the last one, at Anthropic. */
const NO_CREDIT: unknown[] = ['insufficient_quota', 'credit_balance_exhausted', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded', 'enforced_spend_limit_reached'];
/** The same at OpenRouter, with a 403. */
const KEY_LIMITS: unknown[] = ['openrouter_key_limit', 'openrouter_guardrail_budget', 'openrouter_workspace_budget'];

function lacksCredit(status: number, body: unknown): boolean {
  if (status === 402) return true;
  const { type, code, message, metadata, details } = refusalSchema.safeParse(body).data?.error ?? {};
  // shortcut: Anthropic does not document this sentence for an empty balance, so without it the question is just not reachable; until it has a code.
  if (status === 400) return typeof message === 'string' && /credit balance is too low/i.test(message);
  if (status === 403) return KEY_LIMITS.includes(metadata?.limit_source);
  return status === 429 && [type, code, details?.error_code].some((word) => NO_CREDIT.includes(word));
}

/** The others answer a question with 403 also for a budget or a filter, and with 408 when they have worked for too long. */
function refusal(status: number, retryAfter: string | null, paid: boolean, isOther: boolean, noCredit: boolean): AiError {
  const message = `The AI answered with ${status}`;
  if (isOther && paid && status === 408) return new AiError('DOWN', message, true);
  if (status === 401 || (status === 403 && !(isOther && paid))) return new AiError('KEY', message);
  // A 402 that says how long to wait is OpenRouter's for too many questions at once.
  if (noCredit && !(status === 402 && retryAfter)) return new AiError('CREDIT', message);
  if (status === 402 || status === 429 || status === 503 || status === 529) {
    return new AiError('BUSY', message, false, /^\d{1,6}$/.test(retryAfter ?? '') ? Number(retryAfter) * 1000 : null);
  }
  if (status >= 400 && status < 500) return new AiError('REQUEST', message);
  return new AiError('DOWN', message, paid);
}
