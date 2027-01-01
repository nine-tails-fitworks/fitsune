// The words of the workbench in the language of the page: all of them would make the first visit too large.
import { locale } from '../i18n.ts';
import type { words as all } from './words.ts';

export const words = {} as typeof all;
/** Before anything of a page runs, see hooks.client.ts. */
export async function loadWords(): Promise<void> {
  if (locale() === 'en') words.en = (await import('./texts.en.ts')).default;
  else words.de = (await import('./texts.de.ts')).default;
}
