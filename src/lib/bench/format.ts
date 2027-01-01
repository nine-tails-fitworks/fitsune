import { locale, tag, texts, type Locale } from '../i18n.ts';

/** A real minus sign: as wide as a plus, and no line breaks after it. */
export const withMinus = (text: string) => text.replace('-', '−');

/** The unit stays with its number. English writes % without a blank. */
export const withUnit = (value: string, unit: string) => (unit ? `${value}${unit === '%' && locale() === 'en' ? '' : '\u00a0'}${unit}` : value);
/** English writes the name of a place small in the middle of a sentence. Not for names of the game. */
export const lowered = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const TEXTS = texts({
  de: {
    percent: ' %', about: 'etwa', atLeast: 'mindestens', trillion: '\u00a0Bio.', billion: '\u00a0Mrd.', million: '\u00a0Mio.',
    without: (count: number, noOffer: boolean) => `, ohne ${count === 1 ? '1 Teil' : `${count} Teile`}${noOffer ? ' ganz ohne Angebot' : ''}`,
  },
  en: {
    percent: '%', about: 'about', atLeast: 'at least', trillion: 'T', billion: 'B', million: 'M',
    without: (count, noOffer) => `, without ${count === 1 ? '1 part' : `${count} parts`}${noOffer ? ' that nobody offers' : ''}`,
  },
});

/** With exactly this many digits after the comma, like all values on the page. */
export const number = (value: number, digits = 0) =>
  withMinus(value.toLocaleString(tag(), { minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: 'negative' }));

const THOUSANDS: Record<Locale, { whole: RegExp; between: string }> = {
  de: { whole: /^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/, between: '.' },
  en: { whole: /^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/, between: ',' },
};
/** What `number` writes for anything not below zero and what people type, with a comma or a point before the decimals. NaN for anything else. */
export const numberIn = (text: string): number => numberAs(locale(), text);
/** The same for what was written in another language than that of the page. */
export function numberAs(language: Locale, text: string): number {
  const written = text.trim();
  const { whole, between } = THOUSANDS[language];
  if (whole.test(written)) return Number(written.replaceAll(between, '').replace(',', '.'));
  return /^\d+([.,]\d+)?$/.test(written) ? Number(written.replace(',', '.')) : NaN;
}

/** What stands behind a number of percent. */
export const percentSign = () => TEXTS.percent;
/** `share` is 0..1. */
export const percent = (share: number, digits = 0) => `${number(share * 100, digits)}${TEXTS.percent}`;

/** For the server, which does not know the time zone of the player. Pages use `timeText`. */
export const shownTime = (date: Date) =>
  `${date.toLocaleString(tag(), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC`;
/** In the browser. */
export const localTime = (date: Date) => date.toLocaleString(tag(), { dateStyle: 'medium', timeStyle: 'short' });

/** On the clock of this computer, never too early. */
export const timeOf = (ms: number) => new Date(Math.ceil(ms / 60_000) * 60_000).toLocaleTimeString(tag(), { timeStyle: 'short' });

/** To the whole ISK, below 1000 with its cents. */
export const isk = (value: number) => number(value, value < 999.995 && !Number.isInteger(value) ? 2 : 0);

/** ISK for several parts. `about`: there is not enough of some, so their price is an estimate. `left`: so many have no price at all and are not in it. `unknown`: of so many of these nobody knows yet whether they are there. */
export type Sum = { total: number; about: boolean; left: number; unknown?: number };
/** What stands before it. Only without an estimate it is a lower limit. */
export const sumWord = ({ about, left }: Sum) => (about ? TEXTS.about : left > 0 ? TEXTS.atLeast : '');
export const shortSum = (sum: Sum) => iskShort(sum.total, !sum.about && sum.left > 0);
/** What stands behind an estimate. With `unknown` the caller names those itself, and also how many are lacking: some of these are in the sum, so it says which are not. */
export function leftText({ about, left, unknown }: Sum): string {
  const out = left - (unknown ?? 0);
  return about && out > 0 ? TEXTS.without(out, unknown !== undefined) : '';
}
export const sumText = (sum: Sum, each = '', amount = shortSum(sum)) => `${[sumWord(sum), amount].filter(Boolean).join(' ')} ISK${each}${leftText(sum)}`;

/** With three digits that count: 1,32 Mrd. `down`: never more than it is. */
export function iskShort(value: number, down = false): string {
  for (const [unit, name] of [[1e12, TEXTS.trillion], [1e9, TEXTS.billion], [1e6, TEXTS.million]] as const) {
    // 999.950.000 would be 1.000 Mio.
    if (value < unit * (down ? 1 : 0.9995)) continue;
    const many = value / unit;
    const digits = many < (down ? 10 : 9.995) ? 2 : many < (down ? 100 : 99.95) ? 1 : 0;
    // 2,3 * 100 is a little less than 230.
    return `${number(down ? Math.floor(many * 10 ** digits + 1e-9) / 10 ** digits : many, digits)}${name}`;
  }
  return isk(down && value >= 1000 ? Math.floor(value) : value);
}

/** With at most one digit after the comma. */
export const tidy = (value: number) => number(value, Number(value.toFixed(1)) % 1 === 0 ? 0 : 1);

/** For a small place: of names that begin like another one the first word, which is the system, and what comes after that. Short ones stay. */
export function whatDiffers(names: string[]): string[] {
  const words = names.map((name) => name.split(' '));
  const labels = names.map((name, i) => {
    const own = words[i]!;
    const alike = words.map((other, j) => (names[j] === name ? 0 : own.findIndex((word, at) => word !== other[at]))).map((at) => (at < 0 ? own.length : at));
    // Something of it always stays.
    const from = Math.min(Math.max(...alike), own.length - 1);
    return name.length > 14 && from > 1 ? `${own[0]} … ${own.slice(from).join(' ')}` : name;
  });
  // Never the same words for two places.
  return labels.map((label, i) => (labels.some((other, j) => other === label && names[j] !== names[i]) ? names[i]! : label));
}
