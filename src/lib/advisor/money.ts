import { number } from '../bench/format.ts';
import { texts } from '../i18n.ts';

const TEXTS = texts({ de: { usd: (amount: string) => `${amount} US-Dollar` }, en: { usd: (amount) => `${amount} US dollars` } });

/** The most one question may cost, also with an own key. In nano-USD, like all money of the AI. */
export const QUESTION_NANO = 500_000_000;
/** The most that somebody can give for shares in a month. */
export const MOST_SHARED_NANO = 1_000_000_000_000;

/** To the cent, and in doubt more. */
export const cents = (nano: number) => Math.ceil(nano / 10_000_000) / 100;
export const usd = (nano: number) => TEXTS.usd(number(cents(nano), 2));

/** So many people who have asked, and lines of the log, a page shows. */
export const [MAX_PEOPLE, MAX_LINES] = [500, 200];

/** After so many a talk ends: every view reads all of it. */
export const MOST_QUESTIONS = 30;
