import { tag, texts } from '../i18n.ts';
import type { Missing } from '../sim/engine.ts';

// What is kept in this browser until it is saved. On a shared computer nothing of it may outlive the login it belongs to.

/**
 * `base` is the version the changes were made to, null for a fit that was never saved. `guest`: made without a login,
 * so it belongs to nobody and is still there after the next login. `missing`: what the pasted text had and the fit has not,
 * until somebody has closed it, as a sentence when the server or an older Fitsune has written it. `origin`: where a new fit comes from, unless it was made here. `back`: the address of the page it was
 * opened on, to go back there. Holds nothing else, above all no skills and no names.
 */
export type Draft = { esf: string; base: number | null; at: number; guest?: true; missing?: Missing | string; origin?: 'library' | 'doctrine'; back?: string };

const PREFIX = 'fitsune.draft.';
/** What a `storage` event calls it. */
export const nameOf = (key: string) => PREFIX + key;
/** For which login the drafts are. */
export const OWNER_KEY = 'fitsune.login';

/** `key` is the id of a fit or `neu`. Throws when the browser keeps nothing. */
export function saveDraft(key: string, draft: Draft): void {
  // An older Fitsune knows `missing` as a sentence only and would throw the whole draft away.
  const { missing, ...rest } = draft;
  localStorage.setItem(PREFIX + key, JSON.stringify(Array.isArray(missing) ? { ...rest, left: missing } : draft));
}

/** A damaged one is thrown away, and it says so once. */
export function loadDraft(key: string): Draft | 'damaged' | null {
  const text = rawDraft(key);
  if (text === null) return null;
  const draft = parsed(text);
  if (!draft) dropDraft(key);
  return draft ?? 'damaged';
}

/** What is stored, to see whether another tab has changed it. Null also when the browser gives nothing away. */
export function rawDraft(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

export function dropDraft(key: string): void {
  quietly(() => localStorage.removeItem(PREFIX + key));
}

/** Back into its place, unless something else has come there. */
export function bringBack(key: string, raw: string, login: string | null): boolean {
  if (!mayKeep(login) || rawDraft(key) !== null) return false;
  quietly(() => localStorage.setItem(PREFIX + key, raw));
  return rawDraft(key) === raw;
}

/** All but those of a guest, also what another page has kept under a name of its own, see fleet/draft.ts. */
export function dropDrafts(): void {
  quietly(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(PREFIX) && !isOfGuest(localStorage.getItem(key)!)) localStorage.removeItem(key);
    }
  });
}

/**
 * Every page calls this before anything reads a draft. `login` is a mark of the session, null without one. The drafts of
 * any other session go, also when no page has seen it end.
 */
export function claimDrafts(login: string | null): void {
  quietly(() => {
    if (login !== null && localStorage.getItem(OWNER_KEY) === login) return;
    // First, so that no other tab writes a draft after they are gone.
    localStorage.removeItem(OWNER_KEY);
    dropDrafts();
    if (login !== null) localStorage.setItem(OWNER_KEY, login);
  });
}

/** Whether a page of this login may still write drafts. Those of a guest belong to nobody. */
export const mayKeep = (login: string | null) => login === null || ownerOfDrafts() === login;

export function ownerOfDrafts(): string | null {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

const TEXTS = texts({ de: { today: 'heute', yesterday: 'gestern' }, en: { today: 'today', yesterday: 'yesterday' } });
/** In the time zone of the player, because it is about their day and not about EVE. */
export function draftTime(at: number, now = new Date()): string {
  const date = new Date(at);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const day =
    date.toDateString() === now.toDateString()
      ? TEXTS.today
      : date.toDateString() === yesterday.toDateString()
        ? TEXTS.yesterday
        : date.toLocaleDateString(tag(), { dateStyle: 'medium' });
  return `${day}, ${date.toLocaleTimeString(tag(), { timeStyle: 'short' })}`;
}

function isOfGuest(text: string): boolean {
  try {
    return (JSON.parse(text) as { guest?: unknown } | null)?.guest === true;
  } catch {
    return false;
  }
}

const isMissing = (it: unknown): it is Missing | string =>
  typeof it === 'string' || (Array.isArray(it) && it.every((one: Missing[number] | null) => typeof one?.name === 'string' && Number.isFinite(one.quantity)));

function parsed(text: string): Draft | null {
  try {
    const { esf, base, at, guest, left, missing = left, origin, back } = JSON.parse(text) as Record<keyof Draft | 'left', unknown>;
    if (typeof esf !== 'string' || !Number.isFinite(at)) return null;
    if (base !== null && !(Number.isInteger(base) && (base as number) > 0)) return null;
    if (guest !== undefined && guest !== true) return null;
    if (missing !== undefined && !isMissing(missing)) return null;
    if (origin !== undefined && origin !== 'library' && origin !== 'doctrine') return null;
    if (back !== undefined && !(typeof back === 'string' && /^\/(?![/\\])/.test(back))) return null;
    return { esf, base: base as number | null, at: at as number, ...(guest && { guest }), ...(missing?.length && { missing }), ...(origin && { origin }), ...(back && { back }) };
  } catch {
    return null;
  }
}

/** Without a storage there is nothing to keep and nothing to drop. */
function quietly(work: () => void): void {
  try {
    work();
  } catch {
    // Blocked or full.
  }
}
