import { error, json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import type { Pilot } from '../../../lib/bench/pilot.ts';
import { texts } from '../../../lib/i18n.ts';
import { requireSession } from '../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../lib/server/db.ts';
import { OWN_READS, requireTake } from '../../../lib/server/limits.ts';
import { loadPilot } from '../../../lib/server/pilot.ts';

const TEXTS = texts({
  de: { reads: 'Abfragen', noSkills: 'Für diesen Charakter gibt es keinen Skillstand.' },
  en: { reads: 'requests', noSkills: 'There are no skills for this character.' },
});
const idSchema = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);

/** Skills, implants and jump clones of an own character, only what is stored. The hook makes every answer to a session private, no-store. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  requireTake(OWN_READS, accountId, event, TEXTS.reads);
  const id = idSchema.safeParse(event.params.id);
  const pilot = id.success ? await loadPilot(getDb(), accountId, id.data, false) : null;
  // The same for malformed, unknown and foreign ids, and for a character without data.
  if (!pilot) error(404, TEXTS.noSkills);
  const { name, skills, implants, clones, fetchedAt, stale } = pilot;
  return json({ name, skills, implants, clones, fetchedAt: fetchedAt.toISOString(), stale } satisfies Pilot);
};
