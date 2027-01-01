// What an FC is told about others, in the same words for both sides.
import { locale, tag, texts } from '../i18n.ts';

export type Answer = 'yes' | 'no' | 'unknown' | 'not_shared';
/** `at`: the Monday of the week the data is from. */
export type Answers = { fly: Answer; ready: Answer; at: Date | null };

export const ANSWER_TEXTS = texts({
  de: {
    answers: { yes: 'ja', no: 'nein', unknown: 'unbekannt', not_shared: 'nicht freigegeben' } satisfies Record<Answer, string>,
    both: (fly: string, ready: string) => `fliegen: ${fly}, bereit: ${ready}`,
    week: (day: string) => ` (Woche ${day})`,
    oneWeek: (day: string) => `Alle Daten sind aus der Woche ab Montag, ${day}`,
    weeks: 'In Klammern steht der Montag der Woche, aus der die Daten sind.',
    calculating: (done: number, of: number) => `Wird berechnet: ${done} von ${of} Antworten.`,
    slow: (slow: number) => `${slow === 1 ? '1 Antwort hat' : `${slow} Antworten haben`} zu lange gedauert. Lade die Seite in 10 Minuten neu, dann versucht Fitsune es noch einmal.`,
    /** For both sides. */
    unknown: '„Unbekannt“ heißt: Fitsune hat noch nicht gerechnet, bekommt keine neuen Daten von EVE, oder der Fit hat mutierte Module oder ist nicht lesbar.',
    /** Beside the switches. */
    risk: 'Viele Antworten zusammen verraten mehr: Wer Fits baut, die je einen Skill verlangen, erfährt so diesen Skill. Fitsune antwortet nur zu veröffentlichten Doktrinen, die du selbst sehen kannst. Deshalb steht unten jede Frage der letzten 30 Tage, auch wenn die Doktrin inzwischen weg ist.',
    together: 'Schaltest du mehrere Charaktere im selben Moment ein, kann man vermuten, dass sie zusammengehören.',
    asked: (doctrine: string, from: string | null, to: string, fits: number, gone: boolean) =>
      `${doctrine}, ${from === null ? '' : `${from} bis `}${to}, ${fits} ${fits === 1 ? 'Fit' : 'Fits'}${gone ? ', inzwischen gelöscht oder nur noch für FCs' : ''}`,
  },
  en: {
    answers: { yes: 'yes', no: 'no', unknown: 'unknown', not_shared: 'not shared' },
    both: (fly, ready) => `fly: ${fly}, ready: ${ready}`,
    week: (day) => ` (week of ${day})`,
    oneWeek: (day) => `All data is from the week beginning on Monday, ${day}.`,
    weeks: 'The date in brackets is the Monday of the week the data is from.',
    calculating: (done, of) => `Calculating: ${done} of ${of} answers.`,
    slow: (slow) => `${slow === 1 ? '1 answer' : `${slow} answers`} took too long. Reload the page in 10 minutes, then Fitsune tries again.`,
    unknown: '“Unknown” means: Fitsune has not calculated it yet, gets no new data from EVE, or the fit has mutated modules or cannot be read.',
    risk: 'Many answers together reveal more: whoever builds fits that each require one skill learns that skill this way. Fitsune only answers about published doctrines that you can see yourself. That is why every question of the last 30 days is listed below, even if the doctrine is gone by now.',
    together: 'If you switch on several characters at the same moment, others can guess that they belong together.',
    asked: (doctrine, from, to, fits, gone) =>
      `${doctrine}, ${from === null ? '' : `${from} to `}${to}, ${fits} ${fits === 1 ? 'fit' : 'fits'}${gone ? ', deleted or only for FCs by now' : ''}`,
  },
});

/** 28.12. or 28 Dec. */
export const dayText = (at: Date) => new Date(at).toLocaleDateString(tag(), { timeZone: 'UTC', day: '2-digit', month: locale() === 'de' ? '2-digit' : 'short' });

/** The week that all of them are from, or null when there are several: then it stands at each answer. */
export function oneWeek(answers: Answers[]): Date | null {
  const weeks = new Map(answers.flatMap(({ at }) => (at ? [[at.getTime(), at] as const] : [])));
  return weeks.size === 1 ? [...weeks.values()][0]! : null;
}
/** Without the week when it is said above. */
export const answerText = ({ fly, ready, at }: Answers, week: Date | null = null): string =>
  ANSWER_TEXTS.both(ANSWER_TEXTS.answers[fly], ANSWER_TEXTS.answers[ready]) + (at && !week ? ANSWER_TEXTS.week(dayText(at)) : '');
export const weekText = (week: Date | null): string => (week ? ANSWER_TEXTS.oneWeek(dayText(week)) : ANSWER_TEXTS.weeks);

/** `slow`: so many of the open ones took too long, and are left alone for a while. */
export type Progress = { done: number; of: number; slow: number };
export const isWaiting = ({ done, of, slow }: Progress): boolean => done + slow < of;
export const progressText = (progress: Progress): string => {
  const { done, of, slow } = progress;
  if (isWaiting(progress)) return ANSWER_TEXTS.calculating(done, of);
  return slow > 0 ? ANSWER_TEXTS.slow(slow) : '';
};

/** „Rifter, Mein Fit“, or only the ship when the fit has no name of its own. */
export const fitText = ({ ship, fit }: { ship: string; fit: string }): string => (fit === ship ? ship : `${ship}, ${fit}`);

/** Questions about a character that were answered, by the name the doctrine had then. `gone`: not there for all any more. */
export type Asked = { doctrine: string; from: Date; to: Date; fits: number; gone: boolean };
export const askedText = ({ doctrine, from, to, fits, gone }: Asked): string =>
  ANSWER_TEXTS.asked(doctrine, from.getTime() === to.getTime() ? null : dayText(from), dayText(to), fits, gone);
