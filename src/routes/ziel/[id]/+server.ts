import { error, json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { texts } from '../../../lib/i18n.ts';
import { requireSession } from '../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../lib/server/db.ts';
import { getFit } from '../../../lib/server/fits/store.ts';
import { OWN_READS, requireTake } from '../../../lib/server/limits.ts';

const TEXTS = texts({
  de: { reads: 'Abfragen', noFit: 'Diesen Fit gibt es nicht.' },
  en: { reads: 'requests', noFit: 'This fit does not exist.' },
});
const idSchema = z.uuid();

/** The text of an own fit. The browser reads and calculates it. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  requireTake(OWN_READS, accountId, event, TEXTS.reads);
  const id = idSchema.safeParse(event.params.id);
  const fit = id.success ? await getFit(getDb(), accountId, id.data) : null;
  // The same for malformed, unknown and foreign ids.
  if (!fit) error(404, TEXTS.noFit);
  return json({ name: fit.name, esf: fit.esf });
};
