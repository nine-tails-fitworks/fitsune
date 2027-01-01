import { error, type ServerLoad, type ServerLoadEvent } from '@sveltejs/kit';
import { z } from 'zod';
import type { PilotChoice } from '../../lib/bench/pilot.ts';
import { HANGAR_TEXTS } from '../../lib/hangar/texts.ts';
import { texts } from '../../lib/i18n.ts';
import { LIBRARY_TEXTS } from '../../lib/library/texts.ts';
import { listCharacters } from '../../lib/server/auth/characters.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { getConfig } from '../../lib/server/config.ts';
import { getDb } from '../../lib/server/db.ts';
import { readPasted } from '../../lib/server/fits/reader.ts';
import { explain, oneGameFit, reading } from '../../lib/server/fits/requests.ts';
import { choiceOf, sharedFit } from '../../lib/server/fits/view.ts';
import { getQuestion } from '../../lib/server/advisor/questions.ts';
import { doctrineIdOf, refreshRooms, unknownDoctrine } from '../../lib/server/doctrines/pages.ts';
import { getDoctrineFit } from '../../lib/server/doctrines/store.ts';
import { shipNames } from '../../lib/server/fits/ships.ts';
import { regions } from '../../lib/server/library/places.ts';
import { libraryFit } from '../../lib/server/library/search.ts';
import { placesOf } from '../../lib/server/market/places.ts';
import { fitOfShip, ownShip, shipIdSchema } from '../../lib/server/ownships.ts';

const TEXTS = texts({ de: { noProposal: 'Diesen Vorschlag gibt es nicht.' }, en: { noProposal: 'This proposal does not exist.' } });

export const load = (async (event) => {
  const { locals: { session }, url } = event;
  const characters = session ? (await listCharacters(getDb(), session.accountId)).map(({ id, name }) => ({ id, name })) : [];
  const chosen = url.searchParams.has('bibliothek') ? await chosenFit(url.searchParams.get('bibliothek')) : null;
  return {
    /** A fit of a doctrine, by its id there. */
    doctrine: await doctrineFit(event),
    /** A fit behind a link, by its token. */
    shared: url.searchParams.has('teilen') ? await sharedFit(event, url.searchParams.get('teilen')) : null,
    /** A proposal of the adviser, to go on with. */
    proposal: await proposal(event),
    /** What is fitted in an own ship, by its number in EVE. */
    ship: await shipFit(event),
    /** A fit a character has in the game, by its number there. */
    game: await gameFit(event),
    fromLibrary: chosen && { ...chosen, start: chosenPilot(url.searchParams, characters) },
    places: session ? (await placesOf(getDb(), session.accountId)).map(({ id, name, iskPerM3, refused }) => ({ id, name, iskPerM3, refused })) : null,
    characters,
    /** The page with the own fits reads links to them. */
    videos: getConfig().youtube !== null,
  };
}) satisfies ServerLoad;

/** Whom the library has calculated for. Null for all skills at V, and for anybody who is not of this account. */
function chosenPilot(params: URLSearchParams, characters: { id: number }[]): PilotChoice | null {
  const pilot = params.get('pilot');
  return characters.some(({ id }) => String(id) === pilot) ? { pilot: pilot!, implants: params.get('implants') ?? '' } : null;
}

/** The text of the fit, its ship and how it was lost. */
async function chosenFit(id: string | null): Promise<{ esf: string; ship: string; lost: string }> {
  const given = z.uuid().safeParse(id);
  const hit = given.success ? await libraryFit(getDb(), given.data) : null;
  if (!hit) error(404, LIBRARY_TEXTS.gone);
  return {
    esf: hit.esf,
    ship: (await shipNames())(hit.ship),
    lost: LIBRARY_TEXTS.lost({ ...hit, region: hit.region === null ? null : (regions.get(hit.region)?.name ?? null) }),
  };
}

async function proposal(event: ServerLoadEvent) {
  const query = event.url.searchParams;
  if (!query.has('frage')) return null;
  const { accountId } = requireSession(event);
  const id = z.uuid().safeParse(query.get('frage'));
  const question = id.success ? await getQuestion(getDb(), accountId, id.data) : null;
  const card = question?.result?.cards.find(({ ref }) => ref === query.get('vorschlag'));
  if (!question || !card) error(404, TEXTS.noProposal);
  return { name: card.name, esf: card.esf, start: choiceOf(question), talk: question.id };
}

async function shipFit(event: ServerLoadEvent) {
  const wanted = event.url.searchParams.get('schiff');
  if (wanted === null) return null;
  const { accountId } = requireSession(event);
  const id = shipIdSchema.safeParse(wanted);
  const ship = id.success ? await ownShip(getDb(), accountId, id.data) : null;
  // The same for one of somebody else.
  if (!ship) error(404, HANGAR_TEXTS.gone);
  try {
    const fit = await reading(accountId, () => fitOfShip(accountId, ship));
    return { ...fit, start: { pilot: String(ship.characterId), implants: '' } };
  } catch (problem) {
    const { status, message } = explain(problem);
    error(status, message);
  }
}

async function gameFit(event: ServerLoadEvent) {
  const query = event.url.searchParams;
  if (!query.has('spiel')) return null;
  const { accountId } = requireSession(event);
  const { character, fitting } = await oneGameFit(accountId, query.get('charakter'), query.get('spiel'));
  try {
    const { esf, name, missing } = await reading(accountId, () => readPasted(JSON.stringify(fitting)));
    return { esf, name, missing, start: { pilot: String(character.id), implants: '' } };
  } catch (problem) {
    const { status, message } = explain(problem);
    error(status, message);
  }
}

async function doctrineFit(event: ServerLoadEvent) {
  const wanted = event.url.searchParams.get('doktrin');
  if (wanted === null) return null;
  const { accountId } = requireSession(event);
  const id = doctrineIdOf({ params: { id: wanted } });
  await refreshRooms(accountId);
  return (await getDoctrineFit(getDb(), accountId, id)) ?? unknownDoctrine();
}
