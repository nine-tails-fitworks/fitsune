// The languages of the pages. Every text a player reads stands in `texts({ de, en })`, and the types make sure that no language lacks one.
export const LOCALES = ['de', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
/** How each language is called by those who speak it. */
export const LANGUAGES: Record<Locale, string> = { de: 'Deutsch', en: 'English' };
/** For numbers and dates. */
const TAGS: Record<Locale, string> = { de: 'de-DE', en: 'en-GB' };

export const isLocale = (text: unknown): text is Locale => LOCALES.some((one) => one === text);

/** The page says it, but not in `lang`: a browser that translates the page writes its own language there. The worker, the tools and the tests speak German. */
let read = (): Locale => {
  const lang = typeof document === 'undefined' ? undefined : document.documentElement.dataset.language;
  return isLocale(lang) ? lang : 'de';
};
/** Only for the server, which answers players of several languages at once. */
export const readLocaleFrom = (from: () => Locale): void => void (read = from);

/** The language of whoever is asking. Never at the top of a module: there nobody asks yet. */
export const locale = (): Locale => read();
/** The same for Intl and toLocaleString. */
export const tag = (): string => TAGS[read()];

/**
 * One object with the texts of the language that is asked for. It looks each time something is read from it, so nothing may be
 * taken out of it at the top of a module.
 */
// shortcut: a page loads its texts in all languages. Load only the chosen one when there are more than two
export const texts = <T extends object>(all: { de: T } & Record<Locale, NoInfer<T>>): T =>
  // In the browser a language may come later or not at all, see bench/words.browser.ts.
  new Proxy(all.de ?? ({} as T), { get: (_, key) => Reflect.get(all[read()], key) as unknown });

/** What the player has chosen, else the first language of the browser that Fitsune speaks, else English. */
export function localeFor(chosen: string | undefined, accepted: string | null): Locale {
  if (isLocale(chosen)) return chosen;
  const wanted = (accepted ?? '')
    .split(',', 20)
    .map((part) => {
      const [lang, ...more] = part.trim().toLowerCase().split(';');
      const q = more.map((one) => /^\s*q=([\d.]+)$/.exec(one)?.[1]).find((one) => one !== undefined);
      return { lang: lang!.split('-')[0], q: q === undefined ? 1 : Number(q) };
    })
    .filter(({ q }) => q > 0)
    .sort((a, b) => b.q - a.q);
  return wanted.map(({ lang }) => lang).find(isLocale) ?? 'en';
}
