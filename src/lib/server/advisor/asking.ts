// Starts a question from a form, whichever page it is on.
import { error, fail, isHttpError, redirect, type RequestEvent } from '@sveltejs/kit';
import { questionSchema } from '../../advisor/question.ts';
import { ADVISOR_TEXTS } from '../../advisor/texts.ts';
import { requireSession } from '../auth/sessions.ts';
import { getDb } from '../db.ts';
import { parsed } from '../fits/view.ts';
import { free, refuseCall, requireTake, takeAll } from '../limits.ts';
import { QUESTION_RULES, reserve, type About, type Refusal } from './budget.ts';
import { startQuestion } from './loop.ts';
import { payerSchema } from './shares.ts';

/** Each try waits for the lock of all questions, also one that is refused then. */
const TRIES = { name: 'question tries', max: 30, windowMs: 60_000 };

const STATUS: Record<Refusal, number> = { NONE: 409, GONE: 404, CHOOSE: 409, UNCONFIRMED: 503, CONSENT: 403, TALK: 404, LONG: 409, QUOTA: 409, MONTH: 409, TIGHT: 503, RUNNING: 409, BUSY: 503, HOURLY: 429, PAUSED: 429 };

/** Goes to the page of the question, or gives back why it does not start, with what was `asked` for the form. Everything in `about` has to belong to the account. */
export async function askFrom<T extends { text: string; payer: string }>(event: RequestEvent, asked: T, about: About) {
  const { accountId, characterId } = requireSession(event);
  const text = questionSchema.safeParse(asked.text);
  if (!text.success) return fail(400, { message: ADVISOR_TEXTS.badQuestion, asked });
  const payer = asked.payer === '' ? null : parsed(payerSchema, asked.payer);
  const rules = QUESTION_RULES.map((rule) => [rule, String(characterId)] as const);
  try {
    requireTake(TRIES, String(characterId), event, ADVISOR_TEXTS.calls.questions);
    const full = rules.find((rule) => !free([rule]));
    if (full) refuseCall(full[0], event, ADVISOR_TEXTS.calls.questions);
  } catch (problem) {
    // On the page and not in its place, so that the text stays.
    if (isHttpError(problem)) return fail(problem.status, { message: problem.body.message, asked });
    throw problem;
  }
  const question = await reserve(getDb(), { accountId, characterId, text: text.data, payer, ...about });
  if ('refused' in question) {
    const { refused, until } = question;
    // Its page is gone, too.
    if (refused === 'TALK') error(404, ADVISOR_TEXTS.refused.TALK());
    return fail(STATUS[refused], { message: ADVISOR_TEXTS.refused[refused](until ?? new Date()), asked });
  }
  // Only what starts: a refusal tells the player to try again in a minute.
  takeAll(rules);
  startQuestion(question.id);
  redirect(303, `/berater/${question.id}`);
}
