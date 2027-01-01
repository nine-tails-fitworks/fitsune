// Runs one question: the AI asks for tools, Fitsune answers them, and in the end checks what it says.
import { setTimeout as sleep } from 'node:timers/promises';
import type { Sde } from '@eveshipfit/sde-loader';
import { abyssAnswer, answerSchema, checkAnswer, jsonSchema, MAX_PROPOSALS, type Answer, type Card, type Result } from '../../advisor/answer.ts';
import { otherWay } from '../../advisor/digits.ts';
import type { ProviderId } from '../../advisor/explain.ts';
import { ADVISOR_TEXTS } from '../../advisor/texts.ts';
import { locale, type Locale } from '../../i18n.ts';
import { getConfig } from '../config.ts';
import { asReading, forChanges, getDb, type Sql } from '../db.ts';
import { ReaderError } from '../fits/reader.ts';
import { serverSde } from '../fits/ships.ts';
import { getFit } from '../fits/store.ts';
import { choiceOf, viewOf } from '../fits/view.ts';
import { speaking } from '../language.ts';
import { errorCode, log } from '../log.ts';
import { placesOf } from '../market/places.ts';
import { places } from '../places.ts';
import { book, finish, QUESTION_NANO, type State } from './budget.ts';
import { AiError, type Ai, type Message, type Params } from './client.ts';
import { CONSENT_VERSION } from './consent.ts';
import { answerIn, INSTRUCTIONS } from './instructions.ts';
import { keyFor } from './key.ts';
import { noteRefused } from './notices.ts';
import { affordable, costOf, worstCase, type Usage } from './prices.ts';
import { SERVERS } from './providers.ts';
import { aiFor } from './responses.ts';
import { canShare } from './shares.ts';
import { recall, turnsBefore, wasAboutAbyss } from './talk.ts';
import { calculate, runTool, stepOf, ToolError, TOOL_LIMITS, TOOLS, type Desk, type Kept, type Stage } from './tools.ts';

/** Tests change these. `retryMs`: the wait before the one repeat when the AI does not name a time. */
export const LIMITS = { rounds: 8, ms: 180_000, retryMs: 5000 };
/** A question that waits holds one of the few places, so it does not wait for longer. */
const MAX_WAIT_MS = 20_000;
const MAX_ANSWER = 8000;
/** With less room no answer gets done. */
const MIN_ANSWER = 1500;
/** Beside the limit in the database: a question of a deleted account still runs here for a moment. */
const running = places(3);
/** What the player sees while a question runs. `step`: how many there have been, `steps`: the last of them, `fits`: how many are calculated beside the player's own and those of earlier answers. */
export type Progress = { stage: Stage; step: number; steps: { text: string; done: boolean; /** Done, but the tool has refused it. */ failed: boolean }[]; fits: number };
const MAX_STEPS = 12;
/** In memory only, and gone with the end of the question. */
const doing = new Map<string, { stage: Stage; step: number; texts: { text: string; failed: boolean }[]; refs: Desk['refs'] | null }>();

/** What is being done for a question right now, null when it does not run here. */
export function progressOf(id: string): Progress | null {
  const now = doing.get(id.toLowerCase());
  if (!now) return null;
  const { stage, step, texts, refs } = now;
  return { stage, step, steps: texts.map((one, i) => ({ ...one, done: i < texts.length - 1 })), fits: refs ? [...refs.values()].filter(isNew).length : 0 };
}

/** Calculated for this question. */
const isNew = ({ from }: Kept) => from === 'found' || from === 'made';

function begin(id: string, stage: Stage, text: string): void {
  const now = doing.get(id)!;
  doing.set(id, { ...now, stage, step: now.step + 1, texts: [...now.texts, { text, failed: false }].slice(-MAX_STEPS) });
}

type End = { state: Exclude<State, 'running'>; counts: boolean; result: Result | null };
type Question = { locale: Locale; accountId: string; own: boolean; text: string; pilotId: number | null; noSkills: boolean; implants: string | null; fitId: string | null; esf: string | null; payerId: string | null; shareId: string | null; place: string | null; /** When the key of the payer was stored, null for the operator. */ keyAt: string | null };

/** The question ends here, with what there is. */
class Stop extends Error {
  why: 'budget' | 'time' | 'unreachable' | 'credit' | 'aborted';
  constructor(why: Stop['why']) {
    super(why);
    this.why = why;
  }
}

/** Runs a question that `reserve` has started, to its end. Never throws. `signal` ends it early. */
export async function runQuestion(id: string, signal: AbortSignal): Promise<void> {
  // At once: whoever asks and finds nothing is told that nobody works on it.
  doing.set(id, { stage: 'start', step: 1, texts: [{ text: ADVISOR_TEXTS.steps.start, failed: false }], refs: null });
  // The request that has started it is a change, but this mostly reads, and for a long time.
  await asReading(async () => {
    const sql = getDb();
    if (!(await running.take(undefined, 0))) return end(sql, id, { state: 'unreachable', counts: false, result: null });
    try {
      const work = new Work(sql, id, signal);
      const result = await work.run().catch((error: unknown): End => {
        log('error', 'question failed', { id, reason: errorCode(error) });
        return { state: 'aborted', counts: false, result: null };
      });
      const { model, rounds, usage, spent, settled, started } = work;
      log('info', 'question', { id, end: result.state, note: result.result?.note ?? null, model, rounds, ...usage, spent, ms: Math.round(performance.now() - started) });
      // What could not be booked stays reserved, and the sweep counts all of it as spent.
      if (settled) await end(sql, id, result);
    } finally {
      running.leave();
    }
  }).finally(() => doing.delete(id));
}

const stopping = new AbortController();
process.once('sveltekit:shutdown' as never, () => stopping.abort());
/** Runs a question beside the request that has started it, until it ends or the server stops. */
export const startQuestion = (id: string): void => void runQuestion(id, stopping.signal);

async function end(sql: Sql, id: string, how: End): Promise<void> {
  await finish(forChanges(sql), id, how).catch((error: unknown) => log('error', 'question not ended', { id, reason: errorCode(error) }));
}

/** Also the words of players for a tier, and those of the filaments. The lower ones are left out: ships and modules have such tiers, too. */
const ABYSS = /abyss|abgrund|filament|\b(?:raging|chaotic|cataclysmic)\b|(?<!['’])\bT[\s-]*(?:[4-6](?:er)?|vier|fünf|sechs|four|five|six)s?\b|\btiers?[\s-]*(?:[4-6](?:er)?|vier|fünf|sechs|four|five|six|IV|VI?)s?\b|\b[4-6]er[\s-]+(?:dark|electrical|exotic|firestorm|gamma)\b/i;
/** "level 4" in English is a mission, so there it takes the German word. Much more has levels: they count only where a player would say it of the Abyss. In doubt it is not: a wrong fixed answer is worse than none. */
const INTO_LEVEL = /\b(?:in|eine?[nmr]?|schaff\w*(?:(?: (?:ich|er|sie|wir|man|es|das|der|die|damit|so)){0,3}| (?:meine?|eine?|das|der|die) [\p{L}\d'-]+)) +(?:level|stufe)[\s-]*(?:[4-6](?:er)?|vier|fünf|sechs|IV|VI?)\b/iu;
const ONLY_LEVEL = /^\W*(?:level|stufe)[\s-]*(?:[4-6](?:er)?|vier|fünf|sechs|IV|VI?)\b *(?:$|[?!.,]|(?:mit|damit|geht|möglich|machbar|schaffbar)\b)/i;
const OTHER_LEVELS = /mission|agent|skill|\barcs?\b|meta|security|sicherheit/i;
const SKILLS = 16;
export const isAboutAbyss = (text: string, sde: Sde, language: Locale = locale()) =>
  ABYSS.test(text) ||
  ((language === 'de' || /\bstufe\b/i.test(text)) && (INTO_LEVEL.test(text) || ONLY_LEVEL.test(text)) && !OTHER_LEVELS.test(text) && !sde.typesInCategory(SKILLS).some(({ name }) => text.toLowerCase().includes(name.toLowerCase())));

class Work {
  readonly started = performance.now();
  readonly usage: Usage = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
  model: string | null = null;
  rounds = 0;
  spent = 0;
  /** Everything that was paid is booked. */
  settled = true;
  /** A question may be repeated once after an overload, and an answer corrected once. */
  #repeat = true;
  #correct = true;
  readonly #sql: Sql;
  readonly #id: string;
  readonly #signal: AbortSignal;
  /** Only grows: the AI refuses a history that has been changed. */
  readonly #messages: unknown[] = [];
  #ask: Ai | undefined;
  #provider: ProviderId = 'anthropic';
  #keyAt: string | null = null;
  #payerId: string | null = null;

  constructor(sql: Sql, id: string, signal: AbortSignal) {
    this.#sql = sql;
    this.#id = id;
    this.#signal = signal;
  }

  async run(): Promise<End> {
    const [question] = await this.#sql<Question[]>`
      select locale, account_id as "accountId", own, text, pilot_id as "pilotId", no_skills as "noSkills", implants, fit_id as "fitId", esf, payer_id as "payerId", share_id as "shareId", place,
        (select stored_at::text from ai_key where ai_key.account_id = payer_id) as "keyAt"
      from ai_question where id = ${this.#id} and text is not null`;
    // The page that has asked may be gone, and other questions run at the same time.
    return speaking(question?.locale ?? locale(), () => this.#answer(question));
  }

  async #answer(question: Question | undefined): Promise<End> {
    const sde = await serverSde();
    const paying = question && (await keyFor(this.#sql, question.payerId));
    if (!question || !sde || !paying) return { state: 'unreachable', counts: false, result: null };
    const { key, provider } = paying;
    // The giver has taken a key of somebody else meanwhile, which must not pay for others.
    if (!question.own && question.payerId !== null && !canShare(provider, false)) return { state: 'unreachable', counts: false, result: null };
    this.#provider = provider;
    // The model of the settings is for the key of the operator only.
    this.model = question.payerId === null ? getConfig().ai.model : SERVERS[provider].standard;
    this.#ask = aiFor(provider, key, this.model);
    this.#keyAt = question.keyAt;
    this.#payerId = question.payerId;

    const { accountId, fitId, text, place } = question;
    const { view, pilot } = await viewOf(this.#sql, accountId, choiceOf(question));
    const turns = await turnsBefore(this.#sql, this.#id);
    const desk: Desk = {
      sql: this.#sql, sde, accountId, pilot: view,
      place: place ?? (await placesOf(this.#sql, accountId))[0]!.id,
      refs: new Map(), names: new Set(), abyss: isAboutAbyss(text, sde) || wasAboutAbyss(turns, sde, isAboutAbyss), runs: 0, slow: 0, check: () => this.#check(),
    };
    doing.get(this.#id)!.refs = desk.refs;
    const esf = question.esf ?? (fitId === null ? null : (await getFit(this.#sql, accountId, fitId))?.esf);
    try {
      const about = esf ? await calculate(desk, esf, 'own').catch((error: unknown) => (error instanceof ToolError ? null : Promise.reject(error))) : null;
      if (esf && !about) return { state: 'unreachable', counts: false, result: { answer: null, cards: [], note: 'no_fit', topReason: null } };
      if (question.esf) desk.draft = desk.refs.get(about!)!.fit;
      if (turns.some(({ result }) => result?.cards.length)) begin(this.#id, 'calculate', ADVISOR_TEXTS.steps.earlier);
      const earlier = await recall(desk, turns);
      this.#messages.push({
        role: 'user',
        content: [
          { type: 'text', text: [
            answerIn(),
            pilot ? 'The tools calculate for the skills and implants of the player.' : `No pilot is chosen: the tools calculate with ${view.skills === 'all5' ? 'all skills at V' : 'no skills at all'}. Say so.`,
            desk.draft ? workOn(about!, desk.draft.sheet.violations) : about ? `The question is about the fit ${about} of the player. Look at it with show_fit.` : 'No fit is open.',
          ].join(' ') },
          ...(earlier === null ? [] : [{ type: 'text', text: earlier }]),
          { type: 'text', text },
        ],
      });
      // A number of an earlier question may be said again, but only the way this language writes it: 1.234 is another one in English.
      const said = turns.map((turn) => (turn.locale === locale() ? turn.text : otherWay(turn.text)));
      return await this.#converse(desk, [...said, text].join('\n'));
    } catch (error) {
      if (error instanceof ReaderError) return { state: 'unreachable', counts: false, result: null };
      if (!(error instanceof Stop)) throw error;
      if (error.why === 'aborted') return { state: 'aborted', counts: this.spent > 0, result: null };
      // Without a share it is the player's own account, also the operator's. Whom somebody else's key lets down does not learn why.
      if (error.why === 'credit') return { state: 'unreachable', counts: this.spent > 0, result: { answer: null, cards: [], note: question.shareId === null ? 'no_credit' : 'payer_empty', topReason: null } };
      if (error.why === 'unreachable') return { state: 'unreachable', counts: this.spent > 0, result: null };
      return onlyCards(desk, error.why);
    }
  }

  /** `words`: all the player has asked in the talk, the answer may take numbers from it. */
  async #converse(desk: Desk, words: string): Promise<End> {
    const { steps } = ADVISOR_TEXTS;
    let next = steps.think;
    for (this.rounds = 1; ; this.rounds++) {
      const last = this.rounds >= LIMITS.rounds;
      begin(this.#id, 'write', next);
      // In the last round it has to answer.
      const { content, stopReason } = await this.#round(last ? 'none' : 'auto');
      if (stopReason === 'refusal') return { state: 'refused', counts: true, result: null };
      const calls = content.filter(({ type }) => type === 'tool_use');
      if (stopReason === 'tool_use' && calls.length > 0) {
        if (last) return onlyCards(desk, 'rounds');
        this.#messages.push({ role: 'assistant', content }, { role: 'user', content: await this.#runTools(desk, calls) });
        next = steps.results;
        continue;
      }
      const given = stopReason === 'end_turn' ? readAnswer(content) : null;
      // The fit that is there already is no proposal.
      const answer = given && desk.draft ? { ...given, proposals: given.proposals.filter(({ ref }) => desk.refs.get(ref)?.from !== 'own').slice(0, MOST_REWORKED) } : given;
      const checked = answer && checkAnswer(answer, desk.refs, { names: [...desk.names], question: words, abyss: desk.abyss });
      if (checked && checked.problems.length === 0) return answered(desk, answer, checked);
      if (last || !this.#correct) return checked ? answered(desk, answer!, checked) : onlyCards(desk, 'text_dropped');
      this.#correct = false;
      next = steps.better;
      // Without a readable answer the same question goes out once more: a broken one must not be sent back.
      if (checked) this.#messages.push({ role: 'assistant', content }, { role: 'user', content: `${checked.problems.join(' ')} Give the whole answer again.` });
    }
  }

  /** One after the other: then others who save or import a fit wait for one calculation at most. */
  async #runTools(desk: Desk, calls: Message['content']) {
    const results = [];
    for (const [n, { id, name, input }] of calls.entries()) {
      this.#check();
      const step = n < TOOL_LIMITS.calls ? stepOf(desk, name, input) : null;
      if (step) begin(this.#id, step.stage, step.text);
      const result = n < TOOL_LIMITS.calls ? await runTool(desk, name, input) : { content: '{"error":"Too many calls at once."}', is_error: true };
      if (step && 'is_error' in result && result.is_error) doing.get(this.#id)!.texts.at(-1)!.failed = true;
      results.push({ type: 'tool_result', tool_use_id: id, ...result });
    }
    return results;
  }

  async #round(choice: 'auto' | 'none'): Promise<Message> {
    for (;;) {
      await this.#requireWanted();
      try {
        return await this.#paid({
          system: INSTRUCTIONS, tools: TOOLS, tool_choice: { type: choice }, messages: this.#messages, thinking: { type: 'adaptive' },
          output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } }, cache_control: { type: 'ephemeral' },
        });
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        if (error.code === 'KEY' || error.code === 'CREDIT') {
          await noteRefused(forChanges(this.#sql), this.#payerId, this.#keyAt, error.code === 'KEY' ? 'refused' : 'empty').catch((error: unknown) => log('warn', 'refused key not noted', { id: this.#id, reason: errorCode(error) }));
        }
        this.#check();
        const wait = error.retryAfterMs ?? LIMITS.retryMs;
        const passes = error.code === 'BUSY' || error.code === 'DOWN';
        if (!passes || !this.#repeat || wait > MAX_WAIT_MS || wait >= this.#left()) {
          log(passes ? 'warn' : 'error', 'AI not reachable', { id: this.#id, reason: error.code });
          throw new Stop(error.code === 'CREDIT' ? 'credit' : 'unreachable');
        }
        this.#repeat = false;
        begin(this.#id, 'wait', ADVISOR_TEXTS.steps.wait);
        await sleep(wait, undefined, { signal: this.#signal }).catch(() => {});
        begin(this.#id, 'write', ADVISOR_TEXTS.steps.repeat);
      }
    }
  }

  async #paid(params: Omit<Params, 'max_tokens'>): Promise<Message> {
    const model = this.model!;
    const input = await this.#ask!.count(params);
    this.#check();
    const most = Math.min(affordable(model, input, QUESTION_NANO - this.spent), MAX_ANSWER);
    if (most < MIN_ANSWER) throw new Stop('budget');
    let answer: Message;
    try {
      answer = await this.#ask!.ask({ ...params, max_tokens: most }, this.#left(), this.#signal);
    } catch (error) {
      if (error instanceof AiError && error.charged) await this.#book(worstCase(model, input, most));
      throw error;
    }
    for (const kind of Object.keys(this.usage) as (keyof Usage)[]) this.usage[kind] += answer.usage[kind];
    // The higher one of what is calculated and what is reported.
    await this.#book(answer.cost === null ? worstCase(model, input, most) : Math.max(costOf(model, answer.usage), answer.cost ?? 0));
    return answer;
  }

  async #book(nano: number): Promise<void> {
    this.settled = false;
    this.spent += nano;
    await book(forChanges(this.#sql), this.#id, nano);
    this.settled = true;
  }

  #left = () => Math.ceil(LIMITS.ms - (performance.now() - this.started));

  #check(): void {
    if (this.#signal.aborted) throw new Stop('aborted');
    // A timer can fire a moment early.
    if (this.#left() <= 50) throw new Stop('time');
  }

  /** Nothing more is sent for a player who has withdrawn the consent or deleted the question or the account, nor with the key of a player that is gone or replaced. A share that has ended meanwhile does not matter. */
  async #requireWanted(): Promise<void> {
    this.#check();
    const [wanted] = await this.#sql`
      select from ai_question join ai_consent using (account_id)
      where id = ${this.#id} and state = 'running' and text is not null and version = ${CONSENT_VERSION} and provider = ${this.#provider}
        and (payer_id is null or exists (select from ai_key where ai_key.account_id = payer_id and stored_at = ${this.#keyAt}::timestamptz))`;
    if (!wanted) throw new Stop('aborted');
  }
}

const SCHEMA = jsonSchema(answerSchema);
/** Proposals for the fit on the workbench. */
const MOST_REWORKED = 3;

/** Comes with the question and is not in the instructions, which have to stay the same. `broken` is what the draft breaks by itself. */
const workOn = (ref: string, broken: string[]) => [
  `The player is working on the fit ${ref} on the workbench and wants it changed. Look at it with show_fit, then change it with check_fit from the reference ${ref}.`,
  'Swap as little as needed. Keep the hull and what the fit is for, unless the player asks for something else, and then say so in reason.',
  `Propose at most ${MOST_REWORKED} changed fits, never ${ref} itself. The page shows which parts go and come and how the values change. In reason say in words what gets better and, honestly, what gets worse.`,
  'If what the player wants does not work with this hull, say so and why, and propose nothing.',
  ...(broken.length > 0 ? [`${ref} already breaks these rules: ${JSON.stringify(broken)}. For the fits you make, brokenRules leaves out what is not worse than that. Repair it if that fits the wish, or say that it stays.`] : []),
].join(' ');

/** Null for anything that is not in the form of an answer. */
function readAnswer(content: Message['content']): Answer | null {
  const text = content.findLast(({ type }) => type === 'text')?.text;
  try {
    return answerSchema.parse(JSON.parse(String(text)));
  } catch {
    return null;
  }
}

function answered(desk: Desk, given: Answer, { answer, cards }: ReturnType<typeof checkAnswer>): End {
  const own = [...desk.refs.values()].filter(isNew);
  const dropped = given.proposals.length > 0;
  const noneFits = cards.length === 0 && (dropped || (own.length > 0 && own.every(({ violations }) => violations.length > 0)));
  // A text about fits that are gone would recommend them.
  const kept = answer.text === '' || (noneFits && dropped && !desk.abyss) ? null : answer;
  return done({ answer: kept, cards, note: noneFits ? 'none_fits' : kept ? null : 'text_dropped', topReason: noneFits ? topReason(desk) : null });
}

/** What has passed so far, for an answer that never came, without the player's own fit. Changed and new fits first: somebody has thought about them. */
function onlyCards(desk: Desk, note: 'budget' | 'rounds' | 'time' | 'text_dropped'): End {
  const passed = [...desk.refs].filter(([ref, { violations }]) => violations.length === 0);
  // For the workbench only what was made of its fit.
  const cards = [...passed.filter(([, { from }]) => from === 'made').reverse(), ...passed.filter(([, { from }]) => from === 'found' && !desk.draft)]
    .slice(0, desk.draft ? MOST_REWORKED : MAX_PROPOSALS)
    .map(([ref, { esf, name, missingSkills }]): Card => ({ ref, esf, name, role: '', reason: '', missingSkills }));
  return done({ answer: desk.abyss ? abyssAnswer() : null, cards, note, topReason: null });
}

const done = (result: Result): End => ({ state: 'done', counts: true, result });

function topReason({ refs }: Desk): string | null {
  // Without the amounts, which differ from fit to fit.
  const reasons = [...refs.values()].filter(isNew).flatMap(({ violations }) => [...new Set(violations.map((text) => text.replace(/: [^:]*\d.*$/, '')))]);
  const [most] = [...Map.groupBy(reasons, (reason) => reason)].sort(([, a], [, b]) => b.length - a.length);
  return most?.[0] ?? null;
}
