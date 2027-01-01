import type { ClientInit, HandleClientError } from '@sveltejs/kit/hooks';
import { words } from '#bench-words';
import { loadWords } from './lib/bench/words.browser.ts';
import { locale } from './lib/i18n.ts';
import { LAYOUT_TEXTS } from './lib/layout-texts.ts';

/** Every page waits for this, so it never fails: a page that does not need the words has to start without them. */
export const init: ClientInit = () => loadWords().catch(loadWords).catch(console.error);

/** Without the words the layout says why, and "Internal Error" beside it would explain nothing. */
export const handleError: HandleClientError = ({ kind, error }) => {
  if (kind !== 'unknown') return;
  console.error(error);
  if (!words[locale()]) return { message: LAYOUT_TEXTS.wentWrong };
};
