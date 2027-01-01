import { error, json, type RequestHandler } from '@sveltejs/kit';
import { texts } from '../../../lib/i18n.ts';
import { requireSession } from '../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../lib/server/db.ts';
import { isLoadable, workOf } from '../../../lib/server/library/work.ts';
import { OWN_READS, requireTake } from '../../../lib/server/limits.ts';

const TEXTS = texts({
  de: { onlyOperator: 'Das darf nur der Betreiber dieses Fitsune.', requests: 'Abfragen' },
  en: { onlyOperator: 'Only the operator of this Fitsune may do that.', requests: 'requests' },
});

/** How far the worker is with the days that are missing. The page asks every 3 seconds as long as it waits for some. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  if (!(await isLoadable(getDb(), accountId))) error(403, TEXTS.onlyOperator);
  requireTake(OWN_READS, accountId, event, TEXTS.requests);
  return json(await workOf(getDb()));
};
