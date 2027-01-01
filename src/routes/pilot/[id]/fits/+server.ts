import { error, json, type RequestHandler } from '@sveltejs/kit';
import { texts } from '../../../../lib/i18n.ts';
import { listCharacters } from '../../../../lib/server/auth/characters.ts';
import { LOGIN_TEXTS } from '../../../../lib/server/auth/login.ts';
import { requireSession } from '../../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../../lib/server/db.ts';
import { shownGameFits } from '../../../../lib/server/fits/requests.ts';
import { characterSchema } from '../../../../lib/server/fits/view.ts';
import { OWN_READS, requireTake } from '../../../../lib/server/limits.ts';

const TEXTS = texts({ de: { reads: 'Abfragen' }, en: { reads: 'requests' } });

/** The fits an own character has saved in the game. The page with the own fits asks for them after it has opened. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  requireTake(OWN_READS, accountId, event, TEXTS.reads);
  const id = characterSchema.safeParse(event.params.id);
  const own = (await listCharacters(getDb(), accountId)).find((character) => character.id === id.data);
  // The same for malformed, unknown and foreign ids.
  if (!own) error(404, LOGIN_TEXTS.unknownCharacter);
  return json(await shownGameFits(accountId, own));
};
