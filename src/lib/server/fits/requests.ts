// What the pages for fits share: limits per account and words for what went wrong.
import { error as stop, fail } from '@sveltejs/kit';
import { z } from 'zod';
import { importProblem } from '../../bench/texts.ts';
import { texts } from '../../i18n.ts';
import { FitImportError, MAX_FIT_BYTES } from '../../sim/engine.ts';
import { listCharacters, type Character } from '../auth/characters.ts';
import { LOGIN_TEXTS } from '../auth/login.ts';
import { getDb } from '../db.ts';
import { EsiError } from '../esi.ts';
import { LINK_TEXTS } from '../../library/linktexts.ts';
import { LinkError } from '../library/kill.ts';
import { take } from '../limits.ts';
import { GROUPS, stateOf, type GroupId } from '../scopes.ts';
import { TokenError } from '../tokens.ts';
import type { ListedFit } from '../../ships/fits.ts';
import { listGameFits, takenFits, type GameFit } from './game.ts';
import { ReaderError } from './reader.ts';
import { hulls } from './ships.ts';
import { FitRefused } from './store.ts';

export const REQUEST_TEXTS = texts({
  de: {
    several: 'Es werden schon mehrere deiner Fits gelesen. Versuche es gleich noch einmal.',
    many: 'Das waren sehr viele Fits auf einmal. Warte 1 Minute und versuche es dann noch einmal.',
    // A failed request rests for a minute.
    unreachable: 'EVE ist gerade nicht erreichbar. Versuche es in 1 Minute noch einmal.',
    noData: 'Spieldaten fehlen. Fits lassen sich erst lesen, wenn der Betreiber sie geladen hat.',
    busy: 'Gerade werden sehr viele Fits gelesen. Versuche es gleich noch einmal.',
    unreadable: 'Fits lassen sich gerade nicht lesen. Versuche es gleich noch einmal.',
    noGrant: 'Die Freigabe für diesen Charakter fehlt oder ist ausgeschaltet. Sieh auf der Seite „Crew“ nach.',
    slow: 'EVE antwortet gerade zu langsam. Versuche es gleich noch einmal.',
    manyCalls: 'Das waren sehr viele Anfragen an EVE. Warte 1 Minute und versuche es dann noch einmal.',
    forbidden: 'EVE verweigert den Zugriff auf die Fits dieses Charakters.',
    rejected: 'EVE hat die Anfrage abgelehnt.',
    off: (label: string, name: string) => `„${label}“ ist für ${name} ausgeschaltet. Schalte es auf der Seite „Crew“ ein.`,
    missing: (label: string, name: string) => `Für ${name} fehlt die Freigabe „${label}“. Klicke auf der Seite „Crew“ auf „Neu freigeben“.`,
    requests: 'Abfragen',
    notInGame: 'Diesen Fit gibt es im Spiel nicht mehr.',
    paused: (minutes: number) => `EVE hat eine Pause verlangt. Versuche es wieder in ${minutes === 1 ? '1 Minute' : `${minutes} Minuten`}.`,
  },
  en: {
    several: 'Several of your fits are being read already. Try again in a moment.',
    many: 'That was a lot of fits at once. Wait 1 minute and then try again.',
    unreachable: 'EVE cannot be reached right now. Try again in 1 minute.',
    noData: 'The game data is missing. Fits can only be read after the operator has loaded it.',
    busy: 'A lot of fits are being read right now. Try again in a moment.',
    unreadable: 'Fits cannot be read right now. Try again in a moment.',
    noGrant: 'The permission for this character is missing or switched off. Look at the page “Crew”.',
    slow: 'EVE is answering too slowly right now. Try again in a moment.',
    manyCalls: 'That was a lot of requests to EVE. Wait 1 minute and then try again.',
    forbidden: 'EVE refuses access to the fits of this character.',
    rejected: 'EVE has rejected the request.',
    off: (label, name) => `“${label}” is switched off for ${name}. Switch it on on the page “Crew”.`,
    missing: (label, name) => `The permission “${label}” is missing for ${name}. Click “Renew permissions” on the page “Crew”.`,
    requests: 'requests',
    notInGame: 'This fit is no longer in the game.',
    paused: (minutes) => `EVE has asked for a pause. Try again in ${minutes === 1 ? '1 minute' : `${minutes} minutes`}.`,
  },
});

/** The text of a fit in a form. A longer one is refused before anything looks at it: a page would have to wait for whoever searches it. */
export const fitTextSchema = z.string().max(MAX_FIT_BYTES);
/** The text comes back into its field, as much of it as the field takes. */
export const tooLarge = (text: FormDataEntryValue | null) =>
  fail(400, { message: importProblem(new FitImportError('TOO_LARGE', 'too long for a form')), text: String(text).slice(0, MAX_FIT_BYTES) });

const READS = { name: 'fit read', max: 60, windowMs: 60_000 };
// One thread reads the fits of everybody, so nobody may fill its queue alone.
const MAX_WAITING = 3;
const waiting = new Map<string, number>();
const LINKS = { name: 'links', max: 10, windowMs: 600_000 };
const following = new Set<string>();

/** Runs `work`, which reads one fit. Each `limit` also has its own places to wait. Throws FitRefused with 429 when the account asks for too many. */
export async function reading<T>(accountId: string, work: () => Promise<T>, limit = READS): Promise<T> {
  const key = `${limit.name} ${accountId}`;
  const others = waiting.get(key) ?? 0;
  if (others >= MAX_WAITING) throw new FitRefused(429, REQUEST_TEXTS.several);
  if (!take(limit, accountId)) throw new FitRefused(429, REQUEST_TEXTS.many);
  waiting.set(key, others + 1);
  try {
    return await work();
  } finally {
    const left = waiting.get(key)! - 1;
    if (left > 0) waiting.set(key, left);
    else waiting.delete(key);
  }
}

/** Runs `work`, which follows one link. Throws FitRefused with 429 when the account asks for too many. */
export async function followLink<T>(accountId: string, work: () => Promise<T>): Promise<T> {
  // The servers of others are asked one thing at a time, so nobody may fill the queue alone.
  if (following.has(accountId)) throw new FitRefused(429, LINK_TEXTS.oneAtATime);
  if (!take(LINKS, accountId)) throw new FitRefused(429, LINK_TEXTS.tooMany);
  following.add(accountId);
  try {
    return await work();
  } finally {
    following.delete(accountId);
  }
}

/** Status and message for the user. Throws the error again when it is none that a page can explain. */
export function explain(error: unknown): { status: number; message: string } {
  if (error instanceof FitRefused) return { status: error.status, message: error.message };
  if (error instanceof FitImportError) return { status: 400, message: importProblem(error) };
  if (error instanceof LinkError) {
    const status = { OFF: 400, NOT_FOUND: 400, NO_FIT: 400, UNREADABLE: 502, UNAVAILABLE: 503, BUSY: 503 }[error.code];
    return { status, message: LINK_TEXTS.problems[error.at][error.code] };
  }
  if (error instanceof ReaderError) {
    if (error.code === 'NO_DATA') return { status: 503, message: REQUEST_TEXTS.noData };
    if (error.code === 'BUSY') return { status: 503, message: REQUEST_TEXTS.busy };
    return { status: 503, message: REQUEST_TEXTS.unreadable };
  }
  if (error instanceof TokenError) {
    if (error.code === 'UNAVAILABLE') return { status: 503, message: REQUEST_TEXTS.unreachable };
    return { status: 409, message: REQUEST_TEXTS.noGrant };
  }
  if (error instanceof EsiError) {
    if (error.code === 'PAUSED') return { status: 503, message: pauseText(error.retryAt!) };
    if (error.code === 'BUSY') return { status: 503, message: REQUEST_TEXTS.slow };
    if (error.code === 'TOO_MANY_CALLS') return { status: 429, message: REQUEST_TEXTS.manyCalls };
    if (error.code === 'FORBIDDEN') return { status: 503, message: REQUEST_TEXTS.forbidden };
    if (error.code === 'REJECTED') return { status: 503, message: REQUEST_TEXTS.rejected };
    return { status: 503, message: REQUEST_TEXTS.unreachable };
  }
  throw error;
}

/** The answer of an action that failed. `more` goes back to the page, such as the text the user has entered. */
export function refuse<T extends object>(error: unknown, more: T) {
  const { status, message } = explain(error);
  return fail(status, { message, ...more });
}

/** Why this group cannot be used for the character, null if it can. */
export function groupProblem(character: Character, id: GroupId): string | null {
  const state = stateOf(character, id);
  if (state === 'on') return null;
  const { label } = GROUPS[id];
  return state === 'off' ? REQUEST_TEXTS.off(label, character.name) : REQUEST_TEXTS.missing(label, character.name);
}

export type ShownGameFits = {
  characterId: number;
  name: string;
  fits: (ListedFit & { id: number; /** Who has it. */ pilot: { id: number; name: string }; /** The own fit that was made of it, as far as Fitsune can tell. */ own: string | null })[];
  /** Why there are none to show. */
  message: string | null;
  /** Of all characters together: why those of some are missing. */
  problems?: string[];
};

/** What the page with the own fits shows of those a character has in the game. Any problem is a message. */
export async function shownGameFits(accountId: string, character: Character): Promise<ShownGameFits> {
  const shown = { characterId: character.id, name: character.name, fits: [], message: groupProblem(character, 'fitsRead') };
  if (shown.message) return shown;
  try {
    const fits = await listGameFits(getDb(), accountId, character.id);
    const [hullOf, ownOf] = [await hulls(), await takenFits(getDb(), accountId)];
    return { ...shown, fits: fits.map((fit) => ({ id: fit.fitting_id, pilot: { id: character.id, name: character.name }, name: fit.name, shipTypeId: fit.ship_type_id, ...hullOf(fit.ship_type_id), own: ownOf(fit) })) };
  } catch (problem) {
    return { ...shown, message: explain(problem).message };
  }
}

const numberSchema = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);
/** One fit out of the list of an own character. Any problem ends the request, and what is malformed, unknown or foreign is not there. */
export async function oneGameFit(accountId: string, characterId: unknown, fittingId: unknown): Promise<{ character: Character; fitting: GameFit }> {
  const [pilot, wanted] = [numberSchema.safeParse(characterId), numberSchema.safeParse(fittingId)];
  const character = (await listCharacters(getDb(), accountId)).find(({ id }) => id === pilot.data);
  if (!character) stop(404, LOGIN_TEXTS.unknownCharacter);
  let fits: GameFit[];
  try {
    fits = await listGameFits(getDb(), accountId, character.id);
  } catch (problem) {
    const { status, message } = explain(problem);
    stop(status, message);
  }
  const fitting = fits.find(({ fitting_id }) => fitting_id === wanted.data);
  if (!fitting) stop(404, REQUEST_TEXTS.notInGame);
  return { character, fitting };
}

function pauseText(retryAt: Date): string {
  // Rounded up: by then the pause has to be over. No time of day, because the server does not know the clock of the player.
  return REQUEST_TEXTS.paused(Math.max(1, Math.ceil((retryAt.getTime() - Date.now()) / 60_000)));
}
