// A stand-in for the Messages API of Anthropic and the Responses API of OpenAI, OpenRouter and EUrouter. Development and
// tests only: it costs nothing and never belongs into src/.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

const VERSION = '2026-10-21';
const MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'];
/** What each of the two takes, as far as Fitsune uses it. Anything else gets a 400 like there. */
const COUNTED = ['model', 'messages', 'system', 'tools', 'tool_choice', 'thinking', 'output_config', 'cache_control'];
const ASKED = [...COUNTED, 'max_tokens', 'inference_geo', 'service_tier'];

/** A key of each provider that the fake takes, as every one that is not in `rejected`. */
export const AI_KEYS = {
  anthropic: 'sk-ant-api03-fake-0123456789abcdef-ANTH',
  openai: 'sk-proj-fake-0123456789abcdefghijklm-OPEN',
  openrouter: 'sk-or-v1-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abROUT',
  eurouter: 'eur_fake0123456789.0123456789abcdefghijEURO',
};
/** Where a question goes, and so what takes the next turn of the script. */
export const ASKS = ['POST /v1/messages', 'POST /v1/responses', 'POST /api/v1/responses'];

/** How the text about the talk begins that a follow-up brings, see talk.ts. */
export const EARLIER = 'Earlier in this talk, the oldest first.';

/** What each of the others takes beside of what all three do, as far as Fitsune uses it. */
const RESPONSES = ['model', 'store', 'include', 'instructions', 'input', 'tools', 'tool_choice', 'reasoning', 'text', 'max_output_tokens'];
const OTHERS = {
  openai: { also: ['service_tier'], models: ['gpt-6.2-sol', 'gpt-6-luna'] },
  openrouter: { also: ['provider', 'plugins'], models: ['openai/gpt-6.2-sol', 'openai/gpt-6-luna'] },
  eurouter: { also: ['provider'], models: ['claude-sonnet-5-5', 'gpt-6-luna'] },
};
const LUNA = { prompt: '0.0000001', completion: '0.0000005', input_cache_read: '0.00000001', input_cache_write: '0.000000125' };
const SOL = { prompt: '0.000002', completion: '0.00001', input_cache_read: '0.0000001', input_cache_write: '0.0000025', overrides: [{ min_prompt_tokens: 272_000, prompt: '0.000004', completion: '0.000015', input_cache_read: '0.0000002', input_cache_write: '0.000005' }] };
/** The public lists of 29.12.2026, as far as Fitsune uses them. */
const LISTS = {
  openrouter: { data: [{ id: 'openai/gpt-6.2-sol', pricing: SOL }, { id: 'openai/gpt-6-luna', pricing: LUNA }] },
  eurouter: {
    object: 'list',
    data: [
      { id: 'claude-sonnet-5-5', pricing: { currency: 'USD', prompt: '0.0000022', completion: '0.000011', input_cache_read: '0.00000011', input_cache_write: '0.00000275' } },
      { id: 'gpt-6-luna', pricing: { currency: 'USD', prompt: '0.00000012', completion: '0.0000006', input_cache_read: '0.000000012', input_cache_write: '0.00000015' } },
    ],
  },
};

/** What the message of a question about the fit on the workbench says, see loop.ts. */
const WORKS = 'is working on the fit F1 on the workbench';
type Told = { ref?: string; brokenRules?: string[]; parts?: { slot: string; part: string }[] };
const WORDS = {
  de: {
    says: 'Das ist die KI-Attrappe. Sie tauscht immer nur ein Teil.', earlier: ' Sie hat bekommen, was davor in diesem Gespräch steht.', contra: 'Die Attrappe versteht deinen Wunsch nicht.',
    cards: [['mehr EM-Resistenz', 'Hält EM-Schaden besser aus. Dafür fehlt, was das Teil davor gebracht hat.'], ['ein Platz frei', 'Lässt den Platz leer, damit du selbst etwas einbauen kannst.']],
  },
  en: {
    says: 'This is the fake AI. It always swaps only one part.', earlier: ' It was given what comes before in this conversation.', contra: 'The fake does not understand your wish.',
    cards: [['more EM resistance', 'Withstands EM damage better. What the part before it gave is missing.'], ['a free slot', 'Leaves the slot empty, so that you can fit something yourself.']],
  },
};
/** For such a question the fake really changes the fit, always the same way: an EM Coating II for the last part of the low slots, or only without that part. Null for any other question. */
export function rework(body: string): FakeTurn | null {
  if (!body.includes(WORKS)) return null;
  const { messages = [], input = [] } = JSON.parse(body) as { messages?: { content: unknown }[]; input?: { type?: string; output?: string }[] };
  const results = [
    ...messages.flatMap(({ content }) => (Array.isArray(content) ? (content as { type: string; content: string }[]) : [])).filter(({ type }) => type === 'tool_result').map(({ content }) => content),
    ...input.filter(({ type }) => type === 'function_call_output').map(({ output }) => output!),
  ].map((text) => JSON.parse(text) as Told);
  const use = (calls: { name: string; input: unknown }[]): FakeTurn => ({ content: calls.map((call) => ({ type: 'tool_use', id: `toolu_${randomUUID()}`, ...call })), stop_reason: 'tool_use' });
  const [shown, ...made] = results;
  if (!shown) return use([{ name: 'show_fit', input: { ref: 'F1' } }]);
  const NEW = 'EM Coating II';
  const old = shown.parts?.findLast(({ slot, part }) => slot === 'low' && part !== NEW)?.part;
  const out = old ? [{ action: 'remove', part: old, charge: null, quantity: 1 }] : [];
  const swap = [...out, { action: 'add', part: NEW, charge: null, quantity: 1 }];
  if (made.length === 0) return use((old ? [swap, out] : [swap]).map((changes) => ({ name: 'check_fit', input: { ref: 'F1', hull: null, changes } })));
  const words = WORDS[body.includes('Answer in English.') ? 'en' : 'de'];
  const text = `${words.says}${body.includes(EARLIER) ? words.earlier : ''}`;
  const proposals = made.flatMap(({ ref, brokenRules }, i) => (ref && brokenRules?.length === 0 ? [{ ref, role: words.cards[i]![0], reason: words.cards[i]![1] }] : []));
  return { content: [{ type: 'text', text: JSON.stringify({ text, pro: [], contra: [words.contra], unproven: [], proposals }) }] };
}

export type FakeRequest = { route: string; headers: IncomingHttpHeaders; body: string };
/** One answer, in the words of Anthropic: the others get it in theirs. Without `status` a good one, made of `content`, `stop_reason` and `usage`. */
export type FakeTurn = {
  content?: { type: string; [field: string]: unknown }[];
  stop_reason?: string;
  /** Over the usage that the length of the question gives. */
  usage?: Record<string, unknown>;
  /** The answer repeats what was sent, the key too, as a careless server could. 0 never answers. */
  status?: number;
  headers?: Record<string, string>;
  /** In place of everything else: a text as it is, anything else as JSON. */
  body?: unknown;
  delayMs?: number;
};
export type FakeAi = {
  url: string;
  requests: FakeRequest[];
  /** What the next questions get, one after the other. After the last one, and without any, a sentence that says it is a fake. */
  script(turns: FakeTurn[]): void;
  /** Fixed answers of a route such as 'GET /v1/models', over the script. A function gets what was sent. */
  answers: Map<string, FakeTurn | ((body: string) => FakeTurn)>;
  /** Keys that get a 401. */
  rejected: Set<string>;
  stop(): Promise<void>;
};

export async function startFakeAi({ port = 0 }: { port?: number } = {}): Promise<FakeAi> {
  const requests: FakeRequest[] = [];
  const answers = new Map<string, FakeTurn | ((body: string) => FakeTurn)>();
  const rejected = new Set<string>();
  let turns: FakeTurn[] = [];
  const fixed = (route: string, body: string) => {
    const answer = answers.get(route);
    return typeof answer === 'function' ? answer(body) : answer;
  };

  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request.setEncoding('utf8')) body += chunk;
    const { headers } = request;
    const route = `${request.method} ${new URL(request.url!, 'http://fake').pathname}`;
    requests.push({ route, headers, body });

    const send = (status: number, answer: unknown, more: Record<string, string> = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...more });
      response.end(typeof answer === 'string' ? answer : JSON.stringify(answer));
    };
    const refuse = (status: number, type: string, message: string, more = {}) =>
      send(status, { type: 'error', error: { type, message }, request_id: 'req_fake' }, more);

    const path = route.split(' ')[1]!;
    const bearer = /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1];
    const isOther = bearer !== undefined || path.startsWith('/api/') || path === '/v1/responses' || path === '/v1/key' || (route === 'GET /v1/models' && !headers['x-api-key'] && !headers['anthropic-version']);
    if (isOther) {
      const id = path.startsWith('/api/') ? 'openrouter' : !bearer || bearer.startsWith('eur_') ? 'eurouter' : 'openai';
      const refuse = (status: number, message: string, more = {}) => send(status, { error: { code: String(status), message } }, more);
      const turn = fixed(route, body) ?? (ASKS.includes(route) ? turns.shift() : undefined) ?? {};
      const free: Record<string, unknown> = {
        ...(!bearer && { 'GET /v1/models': LISTS.eurouter }),
        'GET /api/v1/models': LISTS.openrouter,
        ...(bearer && { 'GET /v1/key': { data: { type: 'inference', limit_remaining: null } }, 'GET /api/v1/key': { data: { is_management_key: false, is_provisioning_key: false, limit_remaining: null } } }),
        ...(id === 'openai' && { 'GET /v1/models': { object: 'list', data: OTHERS.openai.models.map((id) => ({ id, object: 'model' })) } }),
      };
      const isPublic = !bearer && route in free;
      if (!isPublic && (!bearer || rejected.has(bearer))) return refuse(401, `Incorrect API key provided: ${bearer}`);
      if (!(route in free) && !ASKS.includes(route)) return refuse(404, route);
      let good = free[route];
      if (!good) {
        let sent: Sent;
        try {
          sent = JSON.parse(body) as Sent;
        } catch {
          return refuse(400, 'The request body is not valid JSON');
        }
        const wrong = wrongIn(sent, id);
        if (wrong) return refuse(400, wrong);
        good = responseOf(turn, sent.model, Math.ceil(body.length / 4), id);
      }
      if (turn.delayMs) await sleep(turn.delayMs);
      if (turn.status === 0) return;
      if (turn.body !== undefined) return send(turn.status ?? 200, turn.body, turn.headers);
      if (turn.status) return refuse(turn.status, `${bearer} ${body}`, turn.headers);
      return send(200, good, turn.headers);
    }

    const key = headers['x-api-key'];
    if (typeof key !== 'string' || !key || rejected.has(key)) return refuse(401, 'authentication_error', `invalid x-api-key: ${key}`);
    if (headers['anthropic-version'] !== VERSION) return refuse(400, 'invalid_request_error', `anthropic-version: ${VERSION} is needed`);

    let sent: Record<string, unknown> = {};
    if (request.method === 'POST') {
      try {
        sent = JSON.parse(body) as Record<string, unknown>;
      } catch {
        return refuse(400, 'invalid_request_error', 'The request body is not valid JSON');
      }
      const known = route.endsWith('/count_tokens') ? COUNTED : ASKED;
      const extra = Object.keys(sent).find((name) => !known.includes(name));
      if (extra) return refuse(400, 'invalid_request_error', `${extra}: Extra inputs are not permitted`);
      if (!MODELS.includes(sent.model as string)) return refuse(404, 'not_found_error', `model: ${String(sent.model)}`);
      if (!Array.isArray(sent.messages) || sent.messages.length === 0) return refuse(400, 'invalid_request_error', 'messages: Field required');
    }

    const input = Math.ceil(body.length / 4);
    const good: Record<string, (turn: FakeTurn) => unknown> = {
      'GET /v1/models': () => ({ data: MODELS.map((id) => ({ type: 'model', id })), first_id: MODELS[0], last_id: MODELS.at(-1), has_more: false }),
      'POST /v1/messages/count_tokens': () => ({ input_tokens: input }),
      'POST /v1/messages': ({ content = [{ type: 'text', text: 'Das ist die KI-Attrappe.' }], stop_reason = 'end_turn', usage }) => ({
        id: 'msg_fake',
        type: 'message',
        role: 'assistant',
        model: sent.model,
        content,
        stop_reason,
        stop_sequence: null,
        usage: { input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 10, ...usage },
      }),
    };
    const answer = good[route];
    if (!answer) return refuse(404, 'not_found_error', route);
    if (route === 'POST /v1/messages' && !Number.isInteger(sent.max_tokens)) return refuse(400, 'invalid_request_error', 'max_tokens: Field required');

    const turn = fixed(route, body) ?? (route === 'POST /v1/messages' ? turns.shift() : undefined) ?? {};
    if (turn.delayMs) await sleep(turn.delayMs);
    if (turn.status === 0) return;
    if (turn.body !== undefined) return send(turn.status ?? 200, turn.body, turn.headers);
    if (turn.status) return refuse(turn.status, 'api_error', `${key} ${body}`, turn.headers);
    send(200, answer(turn), turn.headers);
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    script: (next) => void (turns = [...next]),
    answers,
    rejected,
    async stop() {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
  };
}

type Item = { type?: string; role?: string; call_id?: string; id?: string; encrypted_content?: string; [field: string]: unknown };
type Sent = { model: string; store?: unknown; input?: Item[]; max_output_tokens?: number; [field: string]: unknown };

const NAME = /^[\w-]{1,64}$/;
const said = z.array(z.strictObject({ type: z.literal('input_text'), text: z.string() })).min(1);
const answered = z.array(z.union([z.looseObject({ type: z.literal('output_text'), text: z.string() }), z.looseObject({ type: z.literal('refusal'), refusal: z.string() })]));
/** The forms of 29.12.2026, as far as Fitsune uses them. `type` of what is said is optional but at EUrouter, `provider` and `plugins` only routers know. */
const formOf = (typed: boolean, more: z.ZodRawShape) =>
  z.looseObject({
    instructions: z.string().optional(),
    include: z.array(z.literal('reasoning.encrypted_content')).optional(),
    input: z.array(
      z.union([
        z.strictObject({ type: typed ? z.literal('message') : z.literal('message').optional(), role: z.enum(['user', 'system', 'developer']), content: said }),
        z.looseObject({ type: z.literal('message'), role: z.literal('assistant'), content: answered }),
        z.looseObject({ type: z.literal('reasoning'), id: z.string(), summary: z.array(z.unknown()) }),
        z.looseObject({ type: z.literal('function_call'), call_id: z.string(), name: z.string(), arguments: z.string() }),
        z.strictObject({ type: z.literal('function_call_output'), call_id: z.string(), output: z.string() }),
      ]),
    ),
    tools: z.array(z.strictObject({ type: z.literal('function'), name: z.string().regex(NAME), description: z.string().optional(), parameters: z.looseObject({ type: z.literal('object') }), strict: z.boolean() })).optional(),
    tool_choice: z.enum(['none', 'auto', 'required']).optional(),
    reasoning: z.strictObject({ effort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']) }).optional(),
    text: z.strictObject({ format: z.strictObject({ type: z.literal('json_schema'), name: z.string().regex(NAME), schema: z.looseObject({ type: z.literal('object') }), strict: z.literal(true) }) }).optional(),
    ...more,
  });
const PRIVATE = { require_parameters: z.boolean(), data_collection: z.enum(['allow', 'deny']), zdr: z.boolean() };
const USD = z.string().regex(/^\d+(\.\d+)?$/);
const FORMS = {
  openai: formOf(false, { service_tier: z.enum(['auto', 'default', 'flex', 'fast', 'priority', 'ultrafast']).optional() }),
  openrouter: formOf(false, {
    provider: z.strictObject({ ...PRIVATE, max_price: z.strictObject({ prompt: USD, completion: USD }).partial() }).partial().optional(),
    plugins: z.array(z.strictObject({ id: z.literal('web'), enabled: z.boolean() })).optional(),
  }),
  eurouter: formOf(true, { provider: z.strictObject(PRIVATE).partial().optional() }),
};

/** Every object in it names all of its fields as needed and allows no others. */
function isStrict(schema: unknown): boolean {
  if (typeof schema !== 'object' || schema === null) return true;
  const { type, properties = {}, required = [], additionalProperties } = schema as { type?: unknown; properties?: object; required?: string[]; additionalProperties?: unknown };
  if (type === 'object' && (additionalProperties !== false || Object.keys(properties).some((name) => !required.includes(name)))) return false;
  return Object.values(schema).every(isStrict);
}

/** What the real one would refuse, or what must never be sent. Null when it is good. */
function wrongIn(sent: Sent, id: keyof typeof OTHERS): string | null {
  const extra = Object.keys(sent).find((name) => ![...RESPONSES, ...OTHERS[id].also].includes(name));
  if (extra) return `Unknown parameter: '${extra}'.`;
  if (!OTHERS[id].models.includes(sent.model)) return `model: ${sent.model}`;
  if (sent.store !== false) return 'store: only false is supported';
  if (!Number.isInteger(sent.max_output_tokens) || sent.max_output_tokens! < (id === 'openai' ? 16 : 1)) return 'max_output_tokens is missing or too small';
  if (!sent.input?.length) return 'input is missing';
  const form = FORMS[id].safeParse(sent);
  if (!form.success) return z.prettifyError(form.error);
  const { tools = [], text } = form.data;
  if (![...tools.filter(({ strict }) => strict).map(({ parameters }) => parameters), ...(text ? [text.format.schema] : [])].every(isStrict)) return 'a strict schema needs all fields and no others';
  const calls = sent.input.filter(({ type }) => type === 'function_call').map(({ call_id }) => call_id);
  const results = sent.input.filter(({ type }) => type === 'function_call_output').map(({ call_id }) => call_id);
  if (calls.some((call) => !results.includes(call)) || results.some((call) => !calls.includes(call))) return 'input: a call without its output, or an output without its call';
  if (sent.input.some((item) => item.type === 'reasoning' && item.encrypted_content !== `sealed ${item.id}`)) return 'input: the reasoning has been changed';
  return null;
}

let made = 0;
function responseOf({ content = [{ type: 'text', text: 'Das ist die KI-Attrappe.' }], stop_reason = 'end_turn', usage }: FakeTurn, model: string, input: number, id: keyof typeof OTHERS) {
  const output = content.map((block) => {
    const n = ++made;
    if (block.type === 'tool_use') return { type: 'function_call', id: `fc_${n}`, call_id: block.id, name: block.name, arguments: JSON.stringify(block.input), status: 'completed' };
    if (block.type !== 'text') return { type: 'reasoning', id: `rs_${n}`, summary: [], encrypted_content: `sealed rs_${n}` };
    const part = stop_reason === 'refusal' ? { type: 'refusal', refusal: block.text } : { type: 'output_text', text: block.text, annotations: [] };
    return { type: 'message', id: `msg_${n}`, role: 'assistant', status: 'completed', content: [part] };
  });
  const reason = { max_tokens: 'max_output_tokens', content_filter: 'content_filter' }[stop_reason];
  return {
    id: 'resp_fake', object: 'response', model, status: reason ? 'incomplete' : 'completed', incomplete_details: reason ? { reason } : null, error: null, output,
    usage: {
      input_tokens: input, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens: 10, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: input + 10,
      ...(id !== 'openai' && { cost: 0.000001 }), ...(id === 'eurouter' && { cost_currency: 'USD', cost_eur: 0.0000009 }),
      ...usage,
    },
  };
}
