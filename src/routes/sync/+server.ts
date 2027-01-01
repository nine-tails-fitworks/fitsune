import { json, type RequestHandler } from '@sveltejs/kit';
import { syncAssets } from '../../lib/server/assets.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { getDb } from '../../lib/server/db.ts';
import { texts } from '../../lib/i18n.ts';
import { requireTake } from '../../lib/server/limits.ts';
import { syncAccount } from '../../lib/server/sync.ts';
import type { Synced } from '../../lib/sync.ts';

// Every page asks once when it opens. What reaches EVE is limited in sync.ts.
const TEXTS = texts({ de: { syncs: 'Aktualisierungen' }, en: { syncs: 'updates' } });
const SYNCS = { name: 'sync', max: 60, windowMs: 60_000 };

/** Brings the skills, implants, clones and assets of the own characters up to date. The browser asks for it in the background. */
export const POST: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  requireTake(SYNCS, accountId, event, TEXTS.syncs);
  // Can take minutes, so nobody waits for it. It never throws.
  void syncAssets(getDb(), accountId);
  const { stamp, at, failed, left, more, behind } = await syncAccount(getDb(), accountId);
  return json({ stamp, at, failed: failed.length > 0 || left, more, behind } satisfies Synced);
};
