import { error, fail, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { numberIn } from '../../../lib/bench/format.ts';
import { texts } from '../../../lib/i18n.ts';
import { HUBS, type OwnPlace } from '../../../lib/market/places.ts';
import { listCharacters } from '../../../lib/server/auth/characters.ts';
import { LOGIN_TEXTS } from '../../../lib/server/auth/login.ts';
import { requireSession } from '../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../lib/server/db.ts';
import { EsiError } from '../../../lib/server/esi.ts';
import { explain, groupProblem } from '../../../lib/server/fits/requests.ts';
import { take, type Rule } from '../../../lib/server/limits.ts';
import { changePlace, MAX_ISK_PER_M3, MAX_PLACES, PLACE_TEXTS, placesOf, type PlaceProblem } from '../../../lib/server/market/places.ts';
import { addStation, addStructure, checkAgain, CHECKS, searchPlaces, type FoundPlaces } from '../../../lib/server/market/structures.ts';
import { oneLine } from '../../../lib/sim/engine.ts';

const SEARCHES = { name: 'place searches', max: 20, windowMs: 600_000 };

const characterSchema = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);
const placeSchema = z.string().regex(/^(station|structure):[1-9]\d{0,14}$/);
const textSchema = z.string().max(200).transform(oneLine).pipe(z.string().min(3).max(100));
const costSchema = z.string().max(20).transform(numberIn).pipe(z.number().min(0).max(MAX_ISK_PER_M3)).transform((value) => Math.round(value * 100) / 100);

type Problem = PlaceProblem | 'RESTING' | 'OFTEN';
const STATUS: Record<Problem, number> = { UNKNOWN: 404, FULL: 409, LAST: 409, RESTING: 429, OFTEN: 429 };
const TEXTS = texts({
  de: {
    problems: {
      FULL: `Mehr als ${MAX_PLACES} Handelsplätze gehen nicht. Entferne zuerst einen.`,
      LAST: 'Ein Handelsplatz muss bleiben, sonst gibt es keinen Ort, an dem Fitsune nach Preisen sieht. Füge zuerst einen anderen hinzu.',
      RESTING: 'EVE hat das vor weniger als einer Minute abgelehnt. Warte 1 Minute und prüfe dann noch einmal.',
    },
    often: (minutes: number) => `Das waren sehr viele Anfragen an EVE. Warte ${minutes} Minuten und versuche es dann noch einmal.`,
    length: 'Gib mindestens 3 und höchstens 100 Zeichen ein.',
    nothing: (character: string, text: string) => `${character} findet keine Station und keine Struktur zu „${text}“.`,
    added: 'Der Handelsplatz steht jetzt in deiner Liste.',
    invalid: 'Diese Eingabe ist ungültig.',
    moved: 'Die Reihenfolge ist geändert.',
    cost: 'Gib für den Transport 0 bis 1.000.000 ISK je m³ ein.',
    costSaved: 'Die Transportkosten sind gespeichert.',
    removed: 'Der Handelsplatz ist entfernt.',
    access: 'Du hast dort wieder Zugang.',
    noSearch: 'EVE lässt diesen Charakter gerade nicht suchen.',
  },
  en: {
    problems: {
      FULL: `You cannot have more than ${MAX_PLACES} trading places. Remove one first.`,
      LAST: 'One trading place has to stay, otherwise there is no place where Fitsune looks for prices. Add another one first.',
      RESTING: 'EVE refused this less than a minute ago. Wait 1 minute and then check again.',
    },
    often: (minutes) => `That was a lot of requests to EVE. Wait ${minutes} minutes and then try again.`,
    length: 'Enter at least 3 and at most 100 characters.',
    nothing: (character, text) => `${character} finds no station and no structure for “${text}”.`,
    added: 'The trading place is on your list now.',
    invalid: 'This input is not valid.',
    moved: 'The order is changed.',
    cost: 'Enter 0 to 1,000,000 ISK per m³ for the transport.',
    costSaved: 'The transport costs are saved.',
    removed: 'The trading place is removed.',
    access: 'You have access there again.',
    noSearch: 'EVE does not let this character search right now.',
  },
});
const problemText = (problem: Problem) => (problem === 'UNKNOWN' ? PLACE_TEXTS.unknown : problem === 'OFTEN' ? TEXTS.often(CHECKS.windowMs / 60_000) : TEXTS.problems[problem]);

export const load = (async (event) => {
  // An action may have ended with the session. Then nothing of the account is shown.
  if (event.request.method === 'POST' && !event.locals.session) return { places: [], hubs: [], characters: [] };
  const { accountId } = requireSession(event);
  const places = await placesOf(getDb(), accountId);
  const characters = await listCharacters(getDb(), accountId);
  return {
    places: places.map(({ id, name, iskPerM3, refused }): OwnPlace => ({ id, name, iskPerM3, refused })),
    hubs: HUBS.map(({ id, system }) => ({ id: `station:${id}`, system })).filter(({ id }) => !places.some((place) => place.id === id)),
    characters: characters.filter((character) => !groupProblem(character, 'markets')).map(({ id, name }) => ({ id, name })),
  };
}) satisfies ServerLoad;

export const actions = {
  async search(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const character = await ownCharacter(accountId, form);
    const text = textSchema.safeParse(form.get('text'));
    if (!text.success) return fail(400, { message: TEXTS.length });
    const problem = groupProblem(character, 'markets');
    if (problem) return fail(409, { message: problem });
    return limited(SEARCHES, accountId, async () => {
      const search: FoundPlaces = await searchPlaces(getDb(), accountId, character.id, text.data);
      const message = search.found.length === 0 ? TEXTS.nothing(character.name, text.data) : '';
      return { message, search: { ...search, text: text.data, character: character.id } };
    });
  },

  /** A trade hub needs no character. */
  async add(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const [kind, id] = placeOf(form);
    if (HUBS.some((hub) => kind === 'station' && hub.id === id)) return done(await addStation(getDb(), accountId, id), TEXTS.added);
    const character = kind === 'structure' ? await ownCharacter(accountId, form) : null;
    const problem = character && groupProblem(character, 'markets');
    if (problem) return fail(409, { message: problem });
    return limited(CHECKS, accountId, async () =>
      done(
        character ? await addStructure(getDb(), accountId, character.id, id) : await addStation(getDb(), accountId, id),
        TEXTS.added,
      ),
    );
  },

  async move(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const [, , place] = placeOf(form);
    const to = z.enum(['up', 'down']).safeParse(form.get('to'));
    if (!to.success) error(400, TEXTS.invalid);
    return done(await changePlace(getDb(), accountId, place, to.data), TEXTS.moved);
  },

  async cost(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const [, , place] = placeOf(form);
    const iskPerM3 = costSchema.safeParse(form.get('iskPerM3'));
    if (!iskPerM3.success) return fail(400, { message: TEXTS.cost });
    return done(await changePlace(getDb(), accountId, place, { iskPerM3: iskPerM3.data }), TEXTS.costSaved);
  },

  async remove(event) {
    const { accountId } = requireSession(event);
    const [, , place] = placeOf(await event.request.formData());
    return done(await changePlace(getDb(), accountId, place, 'remove'), TEXTS.removed);
  },

  /** After a refusal EVE is only asked again here. */
  async check(event) {
    const { accountId } = requireSession(event);
    const [kind, id] = placeOf(await event.request.formData());
    if (kind !== 'structure') return done('UNKNOWN', '');
    // Counts by itself, and only what EVE is asked.
    return limited(null, accountId, async () => done(await checkAgain(getDb(), accountId, id), TEXTS.access));
  },
} satisfies Actions;

function placeOf(form: FormData): ['station' | 'structure', number, string] {
  const place = placeSchema.safeParse(form.get('place'));
  if (!place.success) error(404, PLACE_TEXTS.unknown);
  const [kind, id] = place.data.split(':');
  return [kind as 'station' | 'structure', Number(id), place.data];
}

async function ownCharacter(accountId: string, form: FormData) {
  const id = characterSchema.safeParse(form.get('character'));
  const characters = await listCharacters(getDb(), accountId);
  return characters.find((character) => character.id === id.data) ?? error(404, LOGIN_TEXTS.unknownCharacter);
}

function done(problem: Problem | null, message: string) {
  if (!problem) return { message };
  return fail(STATUS[problem], { message: problemText(problem) });
}

/** For what asks EVE. The page stays, whatever goes wrong there. */
async function limited<T>(rule: Rule | null, accountId: string, run: () => Promise<T>) {
  if (rule && !take(rule, accountId)) return fail(429, { message: TEXTS.often(rule.windowMs / 60_000) });
  try {
    return await run();
  } catch (problem) {
    if (problem instanceof EsiError && problem.code === 'FORBIDDEN') return fail(503, { message: TEXTS.noSearch });
    const { status, message } = explain(problem);
    return fail(status, { message });
  }
}
