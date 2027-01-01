import { error, json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { ADVISOR_TEXTS } from '../../../../lib/advisor/texts.ts';
import { progressOf } from '../../../../lib/server/advisor/loop.ts';
import { agoOf, getQuestion } from '../../../../lib/server/advisor/questions.ts';
import { requireSession } from '../../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../../lib/server/db.ts';
import { requireTake, type Rule } from '../../../../lib/server/limits.ts';

/** Enough for some windows that ask every second. On its own, so that nothing else has to wait for it. */
const ASKED: Rule = { name: 'question progress', max: 300, windowMs: 60_000 };

/** How far a question is. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  requireTake(ASKED, accountId, event, ADVISOR_TEXTS.calls.lookups);
  const id = z.uuid().safeParse(event.params.id);
  // Before the state: a question that ends in between must not look like one that nobody works on.
  const progress = progressOf(event.params.id!);
  const question = id.success ? await getQuestion(getDb(), accountId, id.data) : null;
  if (!question) error(404, ADVISOR_TEXTS.noQuestion);
  return json({ state: question.state, progress, ms: agoOf(question) });
};
