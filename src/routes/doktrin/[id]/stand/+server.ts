import { json, type RequestHandler } from '@sveltejs/kit';
import { isWaiting } from '../../../../lib/doctrine/answers.ts';
import { texts } from '../../../../lib/i18n.ts';
import { requireSession } from '../../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../../lib/server/db.ts';
import { progress } from '../../../../lib/server/doctrines/overview.ts';
import { doctrineIdOf, unknownDoctrine } from '../../../../lib/server/doctrines/pages.ts';
import { startReadiness } from '../../../../lib/server/doctrines/readiness.ts';
import { requireTake } from '../../../../lib/server/limits.ts';

const TEXTS = texts({ de: { asked: 'Anfragen' }, en: { asked: 'requests' } });
/** Every 2 seconds, in a few tabs. */
const ASKED = { name: 'readiness progress', max: 120, windowMs: 60_000 };

/** How many answers about a doctrine are there. Whoever gets none learns no more than of one that does not exist. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  const id = doctrineIdOf(event);
  requireTake(ASKED, accountId, event, TEXTS.asked);
  const state = (await progress(getDb(), accountId, id)) ?? unknownDoctrine();
  // After a restart, or when there was no place for it before.
  if (isWaiting(state)) startReadiness(getDb(), id);
  return json(state);
};
