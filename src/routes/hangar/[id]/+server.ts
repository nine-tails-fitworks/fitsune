import { error, json, type RequestHandler } from '@sveltejs/kit';
import { HANGAR_TEXTS } from '../../../lib/hangar/texts.ts';
import { requireSession } from '../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../lib/server/db.ts';
import { shipNames } from '../../../lib/server/fits/ships.ts';
import { REQUEST_TEXTS } from '../../../lib/server/fits/requests.ts';
import { factsOf } from '../../../lib/server/fits/values.ts';
import { OWN_READS, requireTake } from '../../../lib/server/limits.ts';
import { ownShip, partsOfShip, shipIdSchema, valuesOfShip } from '../../../lib/server/ownships.ts';

/** The values and parts of one own ship. The hook makes every answer to a session private, no-store. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  requireTake(OWN_READS, accountId, event, REQUEST_TEXTS.requests);
  const id = shipIdSchema.safeParse(event.params.id);
  const ship = id.success ? await ownShip(getDb(), accountId, id.data) : null;
  // The same for malformed, unknown and foreign ids.
  if (!ship) error(404, HANGAR_TEXTS.gone);
  const facts = { hull: (await shipNames())(ship.type), name: ship.name, parts: await partsOfShip(ship) };
  return json(await factsOf(accountId, facts, () => valuesOfShip(accountId, ship, event.request.signal)));
};
