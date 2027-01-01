// Which language an answer is in. Many are answered at once, so each carries its own.
import { AsyncLocalStorage } from 'node:async_hooks';
import { localeFor, readLocaleFrom, type Locale } from '../i18n.ts';

export const LANGUAGE_COOKIE = 'sprache';
const asked = new AsyncLocalStorage<Locale>();
readLocaleFrom(() => asked.getStore() ?? 'de');

export const inLanguage = <T>(cookie: string | undefined, accepted: string | null, work: (locale: Locale) => T): T => {
  const locale = localeFor(cookie, accepted);
  return speaking(locale, () => work(locale));
};

/** For work beside a request, such as a question to the AI: everything in it is in this language, also what comes later. */
export const speaking = <T>(locale: Locale, work: () => T): T => asked.run(locale, work);
