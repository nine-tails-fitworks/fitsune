import { json, type RequestHandler } from '@sveltejs/kit';
import type { OwnFit } from '../../lib/bench/aim.svelte.ts';
import { texts } from '../../lib/i18n.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { getDb } from '../../lib/server/db.ts';
import { shipNames } from '../../lib/server/fits/ships.ts';
import { listFits } from '../../lib/server/fits/store.ts';
import { OWN_READS, requireTake } from '../../lib/server/limits.ts';

const TEXTS = texts({ de: { reads: 'Abfragen' }, en: { reads: 'requests' } });

/** The own fits the workbench offers as targets, without their texts. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  requireTake(OWN_READS, accountId, event, TEXTS.reads);
  const nameOf = await shipNames();
  const fits = await listFits(getDb(), accountId);
  return json(fits.map(({ id, name, shipTypeId }) => ({ id, name, ship: nameOf(shipTypeId) })) satisfies OwnFit[]);
};
