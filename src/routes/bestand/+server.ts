import { error, json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { texts } from '../../lib/i18n.ts';
import type { OwnStock } from '../../lib/market/stock.ts';
import { ownStock } from '../../lib/server/assets.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { getDb } from '../../lib/server/db.ts';
import { requireTake } from '../../lib/server/limits.ts';

const TEXTS = texts({
  de: { requests: 'Abfragen des Bestands', invalid: 'Diese Eingabe ist ungültig.' },
  en: { requests: 'requests for your assets', invalid: 'This input is not valid.' },
});

// What reaches EVE is limited in assets.ts and esi.ts.
const REQUESTS = { name: 'stock', max: 60, windowMs: 60_000 };
/** As many as fit on a shopping list. */
const typesSchema = z.literal('schiffe').or(z.string().regex(/^[1-9]\d{0,9}(,[1-9]\d{0,9}){0,499}$/).transform((text) => text.split(',').map(Number)));

/** What the own characters have of these types, and where. The hook makes every answer to a session private, no-store. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  requireTake(REQUESTS, accountId, event, TEXTS.requests);
  const types = typesSchema.safeParse(event.url.searchParams.get('types'));
  if (!types.success) error(400, TEXTS.invalid);
  // The page with the hangar only wants to know what is new, and loads itself again for the ships.
  if (types.data === 'schiffe') return json({ ...(await ownStock(getDb(), accountId, 'ships', true)), assets: [] } satisfies OwnStock);
  return json((await ownStock(getDb(), accountId, types.data, true)) satisfies OwnStock);
};
