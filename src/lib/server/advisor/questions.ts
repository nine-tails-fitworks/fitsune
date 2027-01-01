// The questions of an account, for its pages. Nobody else gets them: every query names the account.
import { fail, type RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import type { Result } from '../../advisor/answer.ts';
import type { Locale } from '../../i18n.ts';
import { PROVIDER_IDS } from '../../advisor/explain.ts';
import { ADVISOR_TEXTS } from '../../advisor/texts.ts';
import { requireSession } from '../auth/sessions.ts';
import { AI_URL, getConfig } from '../config.ts';
import { forChanges, getDb, type Piece, type Query, type Sql } from '../db.ts';
import { HANGS_MS, sweepQuestions, type State } from './budget.ts';
import { lockPayments } from './shares.ts';
import { CONSENT_VERSION, consentsOf, giveConsent } from './consent.ts';
import { offersOf } from './giving.ts';
import { progressOf, type Progress } from './loop.ts';

const SHOWN = 50;
const consentSchema = z.object({ version: z.literal(String(CONSENT_VERSION)), provider: z.enum(PROVIDER_IDS), adult: z.literal('yes') });

/** What the pages say about the adviser of this account. */
export async function advisorOf(sql: Query, accountId: string) {
  const offers = await offersOf(sql, accountId);
  const agreed = await consentsOf(sql, accountId);
  const asked = offers.length > 0 ? offers.map(({ provider }) => provider) : agreed.length > 0 ? [] : (['anthropic'] as const);
  return {
    /** The providers the player has agreed to. */
    agreed,
    /** Those who would get a question and are still to be agreed to. */
    missing: [...new Set(asked)].filter((provider) => !agreed.includes(provider)),
    /** Everybody who could pay. */
    offers,
    /** Who pays when the player chooses nobody. Null: nobody can, or there are several to choose from. */
    payer: offers[0] && (!offers[0].share || offers.length === 1) ? offers[0] : null,
    fake: getConfig().ai.base.origin !== AI_URL,
  };
}

/** The action of the form in Consent.svelte. */
export async function agree(event: RequestEvent) {
  const { accountId } = requireSession(event);
  const agreed = consentSchema.safeParse(Object.fromEntries(await event.request.formData()));
  if (!agreed.success) return fail(400, { message: ADVISOR_TEXTS.notAgreed });
  await giveConsent(getDb(), accountId, agreed.data.provider);
  return { message: ADVISOR_TEXTS.agreed };
}

type Talk = { /** Of the last question. */ id: string; text: string; asked: number; state: State; at: Date; /** Of the last proposals, as texts. */ fits: string[] };

/** Each talk once, the newest first: its first question, how many there are, and how the last one stands. Without what the player has deleted. */
export async function listTalks(sql: Query, accountId: string): Promise<Talk[]> {
  return sql<Talk[]>`
    select id, first as text, asked, state, at, coalesce(jsonb_path_query_array(result, '$.cards[*].esf'), '[]') as fits from (
      select id, state, created_at as at, result, first_value(text) over (partition by talk_id order by created_at, id) as first,
        count(*) over (partition by talk_id)::int as asked, row_number() over (partition by talk_id order by created_at desc, id desc) as back
      from ai_question where account_id = ${accountId} and text is not null) question
    where back = 1 order by at desc, id limit ${SHOWN}`;
}

export type Question = {
  id: string;
  text: string;
  /** Of the answer. */
  locale: Locale;
  state: State;
  counts: boolean;
  own: boolean;
  at: Date;
  result: Result | null;
  pilotId: number | null;
  pilot: string | null;
  noSkills: boolean;
  implants: string | null;
  /** The fit on the workbench it was asked about, as it was then. Of a talk only the last question has it. */
  esf: string | null;
  fitId: string | null;
  fit: string | null;
  place: string | null;
};

/** Null: no such question in this account, or the player has deleted it. */
export const getQuestion = async (sql: Sql, accountId: string, id: string): Promise<Question | null> => (await questionsOf(sql, accountId, sql`ai_question.id = ${id}`))[0] ?? null;

/** All questions of the talk that this one is a part of, the oldest first. Empty where `getQuestion` gives null. */
export const getTalk = (sql: Sql, accountId: string, id: string): Promise<Question[]> =>
  questionsOf(sql, accountId, sql`talk_id = (select talk_id from ai_question where id = ${id} and account_id = ${accountId} and text is not null)`);

async function questionsOf(sql: Sql, accountId: string, which: Piece): Promise<Question[]> {
  const questions = await sql<Question[]>`
    select ai_question.id, text, ai_question.locale, state, counts, own, ai_question.created_at as at, result, pilot_id as "pilotId", character.name as pilot, no_skills as "noSkills", implants,
      case when row_number() over (order by ai_question.created_at desc, ai_question.id desc) = 1 then ai_question.esf end as esf, fit_id as "fitId", fit.name as fit, place
    from ai_question left join character on character.id = pilot_id left join fit on fit.id = fit_id
    where ${which} and ai_question.account_id = ${accountId} and text is not null order by ai_question.created_at, ai_question.id`;
  // Left behind by a crash. The worker would end it too, but later.
  const hangs = questions.some(({ state, at }) => state === 'running' && Date.now() - at.getTime() > HANGS_MS);
  return hangs && (await sweepQuestions(forChanges(sql))) > 0 ? questionsOf(sql, accountId, which) : questions;
}

/** The talk of this question and what is being done for its last one, for the pages that show both. */
export async function openTalk(sql: Sql, accountId: string, id: string): Promise<{ talk: Question[]; progress: Progress | null }> {
  let talk = await getTalk(sql, accountId, id);
  const progress = progressOf(talk.at(-1)?.id ?? id);
  // Once more: a question that has ended in between must not look like one that nobody works on.
  if (talk.at(-1)?.state === 'running' && progress === null) talk = await getTalk(sql, accountId, id);
  return { talk, progress };
}

/** What the pages say of any question of a talk. */
export const shownTurn = ({ id, text, locale, state, counts, own, at, result }: Question) => ({ id, text, locale, state, counts, own, at, answer: result?.answer ?? null, note: result?.note ?? null, topReason: result?.topReason ?? null });

/** Since it was asked, in milliseconds. */
export const agoOf = ({ at }: Pick<Question, 'at'>): number => Math.max(0, Date.now() - at.getTime());

/** Deletes everything the player has written and got in the talk that this question is a part of. The rows stay, because they still count. False: no such question. */
export async function forgetTalk(sql: Sql, accountId: string, id: string): Promise<boolean> {
  return sql.begin(async (tx) => {
    // A question that is just going on with the talk is there afterwards or finds none.
    await lockPayments(tx);
    const { count } = await tx`
      update ai_question set text = null, result = null, pilot_id = null, fit_id = null, place = null, esf = null, no_skills = false, implants = null, locale = default
      where talk_id = (select talk_id from ai_question where id = ${id} and account_id = ${accountId} and text is not null) and account_id = ${accountId} and text is not null`;
    return count > 0;
  });
}

/** Marks an own fit as this proposal, so that it goes there only once. */
export const hashOf = (id: string, ref: string) => `${id}:${ref}`;

/** The own fits that were proposals of these questions, by question and reference. */
export async function savedOf(sql: Query, accountId: string, ids: string[]): Promise<Map<string, Record<string, string>>> {
  const rows = await sql<{ id: string; question: string; ref: string }[]>`
    select id, split_part(origin_hash, ':', 1) as question, split_part(origin_hash, ':', 2) as ref from fit
    where account_id = ${accountId} and origin = 'advisor' and split_part(origin_hash, ':', 1) = any(${ids})`;
  return new Map([...Map.groupBy(rows, ({ question }) => question)].map(([question, fits]) => [question, Object.fromEntries(fits.map(({ ref, id }) => [ref, id]))]));
}
