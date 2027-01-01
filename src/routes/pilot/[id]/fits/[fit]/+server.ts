import { json, type RequestHandler } from '@sveltejs/kit';
import { texts } from '../../../../../lib/i18n.ts';
import { requireSession } from '../../../../../lib/server/auth/sessions.ts';
import { readPasted } from '../../../../../lib/server/fits/reader.ts';
import { oneGameFit } from '../../../../../lib/server/fits/requests.ts';
import { shipNames } from '../../../../../lib/server/fits/ships.ts';
import { factsOf, valuesWith } from '../../../../../lib/server/fits/values.ts';
import { OWN_READS, requireTake } from '../../../../../lib/server/limits.ts';
import { notesOf } from '../../../../../lib/server/ownships.ts';

const TEXTS = texts({ de: { reads: 'Abfragen' }, en: { reads: 'requests' } });

/** The values and parts of a fit an own character has in the game, with the skills and implants of that character. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  requireTake(OWN_READS, accountId, event, TEXTS.reads);
  const { character, fitting } = await oneGameFit(accountId, event.params.id, event.params.fit);
  const hull = (await shipNames())(fitting.ship_type_id);
  return json(
    await factsOf(accountId, { hull, name: fitting.name || hull }, () =>
      valuesWith(accountId, character.id, async (view) => {
        const fit = await readPasted(JSON.stringify(fitting), { view, ammo: [] });
        return { fit, notes: notesOf(fit.missing, 0, fit.sheet.withoutValues) };
      })),
  );
};
