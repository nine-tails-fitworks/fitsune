// Which talk with the adviser belongs to which fit on the workbench, so that it is there again when the page is loaded once
// more. Only in this window and only its number: whoever is logged in then gets it from the server or not at all.
import { exportEsf, type Fit } from '../sim/engine.ts';

const KEY = 'fitsune.talk';
/** `key` is the id of the fit or `neu`, `id` any question of the talk, null before the first one. `open`: the adviser stands beside the fit. `start`: the mark of the fit that came here with the talk. */
export type Talk = { key: string; id: string | null; open: boolean; start?: string };

/** Empty also when the browser gives nothing away. */
function talks(): Record<string, Talk> {
  try {
    return (JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, Talk> | null) ?? {};
  } catch {
    return {};
  }
}

export const talkOf = (key: string): Talk | null => talks()[key] ?? null;

export function keepTalk(talk: Talk): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...talks(), [talk.key]: talk }));
  } catch {
    // Blocked by the browser: then the answer is only found on the page of the adviser.
  }
}

/** What stands in the field and is not asked, by the key of the fit. Never stored: the next login loads the page anew. */
export const typed = new Map<string, string>();

/** The new fit has been saved, and the next one begins without a talk. */
export function moveTalk(from: string, to: string): void {
  const [talk, text] = [talkOf(from), typed.get(from)];
  if (talk) keepTalk({ ...talk, key: to });
  if (text) typed.set(to, text);
  dropTalk(from);
}

export function dropTalk(key: string): void {
  keepTalk({ key, id: null, open: false });
  typed.delete(key);
}

/** The same for the same fit, whatever it is called. */
export const textOf = (fit: Fit): string => exportEsf({ ...fit, name: 'x' });
/** Tells whether it is still the same, and nothing about the fit itself. */
export const markOf = (text: string): string => String([...text].reduce((mark, sign) => (mark * 31 + sign.codePointAt(0)!) | 0, 0));
