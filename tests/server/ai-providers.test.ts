// The other providers beside Anthropic, from the page of the key to the end of a question: whose key goes where, what it costs,
// who may share it, and that each is agreed to on its own.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { CONSENT_VERSION } from '../../src/lib/advisor/consent.ts';
import { PROVIDERS, type ProviderId } from '../../src/lib/advisor/explain.ts';
import { QUESTION_NANO, reserve } from '../../src/lib/server/advisor/budget.ts';
import { consentsOf, giveConsent, withdrawConsent } from '../../src/lib/server/advisor/consent.ts';
import { keyState, saveKey } from '../../src/lib/server/advisor/key.ts';
import { LIMITS, runQuestion } from '../../src/lib/server/advisor/loop.ts';
import { costOf, worstCase } from '../../src/lib/server/advisor/prices.ts';
import { grantShare, payersOf, setShareLimit } from '../../src/lib/server/advisor/shares.ts';
import { getConfig } from '../../src/lib/server/config.ts';
import { AI_KEYS, ASKS, type FakeTurn } from '../../tools/fake-ai/server.ts';
import { ALPHA, check, facts, MARA, propose, say, startWorld, use, type World } from './advisor-world.ts';
import type { Client } from './harness.ts';

const OTHERS = [
  { id: 'openai', ask: 'POST /v1/responses', model: 'openai:gpt-6.2-sol' },
  { id: 'openrouter', ask: 'POST /api/v1/responses', model: 'openrouter:openai/gpt-6.2-sol' },
  { id: 'eurouter', ask: 'POST /v1/responses', model: 'eurouter:claude-sonnet-5-5' },
] as const;

let world: World;
let lines: string[] = [];
const limits = { ...LIMITS };
let settings: ReturnType<typeof getConfig>['ai'];
beforeAll(async () => {
  world = await startWorld();
  settings = { ...getConfig().ai };
});
afterAll(() => world?.stop());
beforeEach(async () => {
  await world.reset();
  lines = [];
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
});
afterEach(() => {
  Object.assign(LIMITS, limits);
  Object.assign(getConfig().ai, settings);
  vi.restoreAllMocks();
});

const post = (browser: Client, action: string, fields: Record<string, string>, path = '/konto/ki') =>
  browser.fetch(`${path}?/${action}`, { method: 'POST', body: new URLSearchParams({ by: 'own', ...fields }) });
const text = async (response: Response) => (await response.text()).replace(/<!--[^>]*-->/g, '').replace(/\s+/g, ' ');
/** A player who pays with a key of this provider and has agreed to it. */
async function payer(provider: ProviderId, characterId = MARA) {
  const one = await world.player(characterId);
  await saveKey(world.sql, one.accountId, AI_KEYS[provider]);
  await giveConsent(world.sql, one.accountId, provider);
  world.ai.requests.length = 0;
  return one;
}
const questions = () => world.ai.requests.filter(({ route }) => ASKS.includes(route));
const sent = () => questions().map(({ body }) => JSON.parse(body));

describe.each(OTHERS)('$id', ({ id, ask, model }) => {
  test('a whole question: several tools at once, a fit, and an answer, with the key of the player at its own address only', async () => {
    const player = await payer(id);
    const row = await world.ask(player, [
      use(check({ hull: 'Rifter' }, { action: 'add', part: 'Damage Control II' }), facts({ region: 'Deklein' })),
      say({ proposals: propose('F1') }),
    ]);
    expect(row).toMatchObject({ state: 'done', counts: true, result: { note: null, cards: [{ ref: 'F1' }] } });
    expect(questions().map(({ route }) => route)).toEqual([ask, ask]);
    expect(new Set(questions().map(({ headers }) => headers.authorization))).toEqual(new Set([`Bearer ${AI_KEYS[id]}`]));
    expect(world.ai.requests.some(({ headers }) => headers['x-api-key'])).toBe(false);
    expect(sent()[1].input.filter(({ type }: { type: string }) => type === 'function_call_output')).toHaveLength(2);
    // Money of the player: no month of anybody has it.
    expect(row.spent).toBeGreaterThan(0);
    expect(await world.sql`select from ai_month where spent > 0`).toHaveLength(0);
    const line = lines.find((line) => line.includes('"question"'))!;
    expect(JSON.parse(line)).toMatchObject({ model, end: 'done' });
    expect(lines.join()).not.toContain(AI_KEYS[id]);
  });

  test('a refusal, a cut answer and a second try', async () => {
    const player = await payer(id);
    expect(await world.ask(player, [{ ...say(), stop_reason: 'refusal' }])).toMatchObject({ state: 'refused', counts: true });
    expect(await world.ask(player, [{ ...say(), stop_reason: 'max_tokens' }, say()])).toMatchObject({ state: 'done', result: { answer: { text: 'Nimm das hier.' } } });
    expect(await world.ask(player, [{ ...say(), stop_reason: 'max_tokens' }, { ...say(), stop_reason: 'max_tokens' }])).toMatchObject({ state: 'done', result: { answer: null, note: 'text_dropped' } });
  });

  test('a refused key ends the question for free and tells its owner, too many questions are tried once more', async () => {
    LIMITS.retryMs = 1;
    const player = await payer(id);
    world.ai.rejected.add(AI_KEYS[id]);
    expect(await world.ask(player, [])).toMatchObject({ state: 'unreachable', counts: false, spent: 0 });
    expect(questions()).toHaveLength(1);
    expect(await world.sql`select kind from ai_notice where account_id = ${player.accountId} and kind = 'refused'`).toHaveLength(1);
    world.ai.rejected.clear();
    expect(await world.ask(player, [{ status: 429, headers: { 'retry-after': '0' } }, say()])).toMatchObject({ state: 'done' });
    // A budget or a filter of the account there: the key is good.
    expect(await world.ask(player, [{ status: 403 }])).toMatchObject({ state: 'unreachable', spent: 0 });
    expect(await world.sql`select from ai_notice where kind = 'refused'`).toHaveLength(1);
  });

  test('an account without credit is named as the reason, at once and for free', async () => {
    const player = await payer(id);
    const row = await world.ask(player, [id === 'openai' ? { status: 429, body: { error: { type: 'insufficient_quota', code: 'credit_balance_exhausted' } } } : { status: 402 }]);
    expect(row).toMatchObject({ state: 'unreachable', counts: false, spent: 0, result: { note: 'no_credit', cards: [] } });
    expect(questions()).toHaveLength(1);
    const page = await text(await player.browser.fetch(`/berater/${row.id}`));
    expect(page).toContain('Dein Konto beim Anbieter der KI hat kein Guthaben mehr, oder ein Ausgabenlimit dort ist erreicht.');
    expect(page).not.toContain('überlastet');
    expect(await world.sql`select from ai_notice where kind = 'refused'`).toHaveLength(0);
  });

  test('credit that ends in a later round leaves the earlier ones booked', async () => {
    const player = await payer(id);
    const row = await world.ask(player, [use(facts({ region: 'Deklein' })), { status: 402 }]);
    expect(row).toMatchObject({ state: 'unreachable', counts: true, result: { note: 'no_credit' } });
    expect(questions()).toHaveLength(2);
    expect(row.spent).toBeGreaterThan(0);
    // Exactly the first round: as much as when the key is refused there.
    world.ai.requests.length = 0;
    expect(row.spent).toBe((await world.ask(player, [use(facts({ region: 'Deklein' })), { status: 401 }])).spent);
  });

  test('the higher one of the calculated and the reported cost counts, and an unknown one as all that was reserved', async () => {
    const player = await payer(id);
    const usage = { input_tokens: 1000, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens: 100 };
    const calculated = costOf(model, { input: 1000, cacheWrite: 0, cacheRead: 0, output: 100 });
    const spent = async (more: object) => (await world.ask(player, [{ ...say(), usage: { ...usage, ...more } }])).spent;
    expect(await spent({ cost: 0.0000001 })).toBe(calculated);
    const all = worstCase(model, 1, sent()[0].max_output_tokens);
    if (id === 'openai') return;
    expect(await spent({ cost: 0.05 })).toBe(Math.ceil(0.05e9 * (id === 'openrouter' ? 1.055 : 1.15)));
    for (const unknown of [{ cost: undefined }, { cost: 0.0001, cost_currency: 'EUR' }]) {
      const nano = await spent(unknown);
      expect(nano).toBeGreaterThan(all);
      expect(nano).toBeLessThanOrEqual(QUESTION_NANO);
    }
  });

  test('no question costs more than 0.50 USD, whatever the AI uses of what it was allowed', async () => {
    const player = await payer(id);
    LIMITS.rounds = 50;
    LIMITS.retryMs = 1;
    // Everything new, all of it written to the cache, and all of the answer. The question itself has more bytes than letters.
    const greedy: FakeTurn[] = Array.from({ length: 50 }, () => ({ ...use(facts({ region: 'Deklein' })), usage: { input_tokens: 12_000, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 12_000 }, output_tokens: 8000, cost: 0 } }));
    const row = await world.ask(player, greedy, { text: '護衛艦🔥Щит'.repeat(20) });
    expect(row).toMatchObject({ state: 'done', result: { note: 'budget' } });
    expect(row.spent).toBeGreaterThan(QUESTION_NANO * 0.8);
    expect(row.spent).toBeLessThanOrEqual(QUESTION_NANO);
    // An answer without usage, a failure and one in time that never came cost all that was reserved for them, once more at most.
    for (const broken of [{ body: { status: 'completed', output: [] } }, { status: 500 }, { status: 408 }]) {
      const { state, spent } = await world.ask(player, [broken, broken]);
      expect({ state, dear: spent > 2 * 8000 * 10_000 }).toEqual({ state: 'unreachable', dear: true });
      expect(spent).toBeLessThanOrEqual(QUESTION_NANO);
    }
  });

  test('who has agreed to Anthropic is asked again, and taking it back is for all', async () => {
    const player = await world.player();
    const asks = () => reserve(world.sql, { ...player, text: 'x', pilotId: null, fitId: null });
    await saveKey(world.sql, player.accountId, AI_KEYS[id]);
    expect(await asks()).toEqual({ refused: 'CONSENT', until: null });
    const { browser } = player;
    const page = await text(await browser.fetch('/berater'));
    // The share of the operator still goes to Anthropic, and nothing is chosen for the player.
    expect(page).toContain(`Stimme dafür zuerst unten den Fragen an ${PROVIDERS[id].name} zu.`);
    expect(page).toMatch(/value="own"[^>]*disabled/);
    expect((await post(browser, 'consent', { version: String(CONSENT_VERSION), provider: id, adult: 'yes' }, '/berater')).status).toBe(200);
    expect(await consentsOf(world.sql, player.accountId)).toEqual(['anthropic', id].sort());
    expect(await asks()).toMatchObject({ own: true });
    expect(await text(await browser.fetch('/konto'))).toContain(`Dem hast du zugestimmt: ${PROVIDERS[id].name}`);
    await withdrawConsent(world.sql, player.accountId);
    expect(await consentsOf(world.sql, player.accountId)).toEqual([]);
  });

  test('taking the consent back stops the next round', async () => {
    const player = await payer(id);
    const { id: question } = (await reserve(world.sql, { ...player, text: 'x', pilotId: null, fitId: null })) as { id: string };
    world.ai.script([{ ...use(facts({ region: 'Deklein' })), delayMs: 300 }, say()]);
    const running = runQuestion(question, new AbortController().signal);
    await vi.waitFor(() => expect(questions()).toHaveLength(1));
    await world.sql`delete from ai_consent where provider = ${id}`;
    await running;
    expect(questions()).toHaveLength(1);
  });

  test('its key is stored after a check, its own player can ask with it, and nobody else ever', async () => {
    const player = await world.player();
    const saved = await post(player.browser, 'saveKey', { provider: id, key: ` ${AI_KEYS[id]} ` });
    expect(saved.status).toBe(200);
    expect(await keyState(world.sql, player.accountId)).toEqual({ last4: AI_KEYS[id].slice(-4), provider: id });
    const page = await text(await player.browser.fetch('/konto/ki'));
    expect(page).toContain(`Gespeichert ist der Schlüssel von ${PROVIDERS[id].name}`);
    expect(page).toContain(PROVIDERS[id].alone!);
    expect(page).not.toContain('Genauer Name in EVE');
    expect(page + (await saved.text().catch(() => ''))).not.toContain(AI_KEYS[id]);
    expect((await post(player.browser, 'limit', { usd: '5' })).status).toBe(409);
    expect(await setShareLimit(world.sql, player.accountId, QUESTION_NANO)).toBe('PROVIDER');
    expect(await grantShare(world.sql, { ...player, operator: false }, { kind: 'character', eveId: ALPHA, name: 'A' })).toBe('PROVIDER');
    // Not even one that is there already counts.
    const other = await world.player(ALPHA);
    await world.sql`update ai_key set share_nano = ${QUESTION_NANO}`;
    await world.sql`insert into ai_share (giver_id, kind, eve_id, name, owner_hash) select ${player.accountId}, 'character', id, 'A', owner_hash from character where id = ${ALPHA}`;
    expect((await payersOf(world.sql, other.accountId)).map(({ payerId }) => payerId)).toEqual([null]);
  });

  test('a refused or silent provider stores nothing, and its name stands in the message', async () => {
    const { browser, accountId } = await world.player();
    world.ai.rejected.add(AI_KEYS[id]);
    const refused = await post(browser, 'saveKey', { provider: id, key: AI_KEYS[id] });
    expect(refused.status).toBe(400);
    expect(await text(refused)).toContain(`${PROVIDERS[id].name} lehnt diesen Schlüssel ab.`);
    world.ai.rejected.clear();
    for (const route of ['GET /v1/models', 'GET /api/v1/models']) world.ai.answers.set(route, { status: 500 });
    expect(await text(await post(browser, 'saveKey', { provider: id, key: AI_KEYS[id] }))).toContain(`${PROVIDERS[id].name} antwortet gerade nicht`);
    expect(await keyState(world.sql, accountId)).toBeNull();
  });
});

test('a key goes nowhere unless the player has named its provider', async () => {
  const { browser, accountId } = await world.player();
  world.ai.requests.length = 0;
  for (const [provider, key, says] of [
    ['anthropic', AI_KEYS.openai, 'so beginnt ein Schlüssel von OpenAI'], ['openai', AI_KEYS.openrouter, 'so beginnt ein Schlüssel von OpenRouter'], ['openai', AI_KEYS.anthropic, 'so beginnt ein Schlüssel von Anthropic'],
    ['openrouter', AI_KEYS.eurouter, 'so beginnt ein Schlüssel von EUrouter'], ['', AI_KEYS.openai, 'Wähle zuerst den Anbieter'], ['copilot', AI_KEYS.openai, 'Wähle zuerst den Anbieter'],
  ] as const) {
    const response = await post(browser, 'saveKey', { provider, key });
    expect(response.status).toBe(400);
    const page = await text(response);
    expect(page).toContain(says);
    expect(page).not.toContain(key);
  }
  expect(world.ai.requests).toHaveLength(0);
  expect(await keyState(world.sql, accountId)).toBeNull();
});

test('a price that has gone up refuses the key and says why', async () => {
  const { browser, accountId } = await world.player();
  world.ai.answers.set('GET /api/v1/models', { body: { data: [{ id: 'openai/gpt-6.2-sol', pricing: { prompt: '0.000003', completion: '0.00001', input_cache_read: '0', input_cache_write: '0' } }] } });
  world.ai.requests.length = 0;
  expect(await text(await post(browser, 'saveKey', { provider: 'openrouter', key: AI_KEYS.openrouter }))).toContain('Der Preis des Modells bei OpenRouter ist nicht mehr der');
  expect(world.ai.requests.map(({ headers }) => headers.authorization)).toEqual([undefined]);
  expect(await keyState(world.sql, accountId)).toBeNull();
});

test('a key of another provider ends the shares of the old one, and a question that was reserved for them is not sent there', async () => {
  const [giver, player] = [await world.player(ALPHA), await world.player()];
  await saveKey(world.sql, giver.accountId, AI_KEYS.anthropic);
  await setShareLimit(world.sql, giver.accountId, QUESTION_NANO);
  const { id: share } = (await grantShare(world.sql, { ...giver, operator: false }, { kind: 'character', eveId: MARA, name: 'Mara' })) as { id: string };
  // The same provider: they stay.
  await saveKey(world.sql, giver.accountId, AI_KEYS.anthropic.replace('ANTH', 'NEW1'));
  expect((await payersOf(world.sql, player.accountId)).map(({ id }) => id)).toContain(share);
  const { id } = (await reserve(world.sql, { ...player, text: 'x', pilotId: null, fitId: null, payer: share })) as { id: string };
  await giveConsent(world.sql, player.accountId, 'openai');
  await saveKey(world.sql, giver.accountId, AI_KEYS.openai, ALPHA);
  world.ai.requests.length = 0;
  await runQuestion(id, new AbortController().signal);
  expect(world.ai.requests).toHaveLength(0);
  expect(await world.sql`select why from ai_share_log where share_id = ${share} and kind = 'ended'`).toEqual([{ why: 'key' }]);
  expect(await world.sql`select provider, share_nano from ai_key where account_id = ${giver.accountId}`).toEqual([{ provider: 'openai', share_nano: null }]);
  expect((await payersOf(world.sql, player.accountId)).map(({ id }) => id)).not.toContain(share);
});

test('the operator shares a key of OpenAI and OpenRouter, and one of EUrouter pays for nobody else', async () => {
  const player = await world.player();
  for (const { id, model, ask } of OTHERS) {
    Object.assign(getConfig().ai, { key: AI_KEYS[id], provider: id, model });
    const payers = await payersOf(world.sql, player.accountId);
    const owner = (await world.sql`select account_id as id from character where id = ${settings.owner}`)[0]!.id as string;
    expect(await payersOf(world.sql, owner)).toMatchObject([{ id: 'operator', provider: id }]);
    if (id === 'eurouter') {
      expect(payers).toEqual([]);
      expect(await grantShare(world.sql, { accountId: owner, characterId: settings.owner!, operator: true }, { kind: 'character', eveId: ALPHA, name: 'A' })).toBe('PROVIDER');
      continue;
    }
    expect(payers).toMatchObject([{ payerId: null, provider: id }]);
    await giveConsent(world.sql, player.accountId, id);
    world.ai.requests.length = 0;
    const row = await world.ask(player, [say()]);
    expect(row).toMatchObject({ state: 'done' });
    expect(questions().map(({ route, headers }) => [route, headers.authorization])).toEqual([[ask, `Bearer ${AI_KEYS[id]}`]]);
    expect(Number((await world.sql`select sum(spent) as spent from ai_month where payer_id is null`)[0]!.spent)).toBeGreaterThanOrEqual(row.spent);
  }
});

test('the model of the settings is for the key of the operator only', async () => {
  Object.assign(getConfig().ai, { key: AI_KEYS.openai, provider: 'openai', model: 'openai:gpt-6-luna' });
  const [one, two] = [await payer('openai'), await world.player(ALPHA)];
  const asked = async (player: typeof one) => {
    world.ai.requests.length = 0;
    await world.ask(player, [say()]);
    return sent()[0].model;
  };
  // The page of the keys promises this one to everybody with an own key.
  expect(await asked(one)).toBe('gpt-6.2-sol');
  await giveConsent(world.sql, two.accountId, 'openai');
  expect(await asked(two)).toBe('gpt-6-luna');
});

test('who shares a key without credit is not named as poor, and the owner of the operator\'s key is told plainly', async () => {
  const empty: FakeTurn = { status: 402, body: { type: 'error', error: { type: 'billing_error', message: 'x' } } };
  const player = await world.player();
  const row = await world.ask(player, [empty]);
  expect(row).toMatchObject({ state: 'unreachable', counts: false, spent: 0, result: { note: 'payer_empty' } });
  const page = await text(await player.browser.fetch(`/berater/${row.id}`));
  expect(page).toContain('Der Schlüssel, der diese Frage bezahlt, kann gerade nicht bezahlen.');
  expect(page).not.toMatch(/Guthaben|überlastet/);
  const characterId = settings.owner!;
  const accountId = (await world.sql`select account_id as id from character where id = ${characterId}`)[0]!.id as string;
  await giveConsent(world.sql, accountId, 'anthropic');
  expect(await world.ask({ accountId, characterId }, [empty])).toMatchObject({ state: 'unreachable', result: { note: 'no_credit' } });
  expect(await world.sql`select kind, operator, account_id as id from ai_notice where kind = 'empty'`).toEqual([{ kind: 'empty', operator: true, id: accountId }]);
});
