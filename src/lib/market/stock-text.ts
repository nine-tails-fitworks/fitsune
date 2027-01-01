// The same words for what somebody owns in the workbench and on the shopping page.
import { number } from '../bench/format.ts';
import { texts } from '../i18n.ts';
import { HUBS } from './places.ts';
import type { Have, Held, OwnStock } from './stock.ts';

/** More of them only make the line long. */
const MOST = 2;

const TEXTS = texts({
  de: {
    unknownPlace: 'Unbekannter Ort',
    have: (parts: string) => `Hast du: ${parts}`,
    more: (count: string) => ` und ${count} weitere`,
    here: (count: string, character: string) => `${count} am Bauort (${character})`,
    elsewhere: (count: string, place: string, character: string) => `${count} in ${place} (${character})`,
    inSpace: (count: string, place: string, character: string) => `${count} im All in ${place} (${character})`,
    lost: (count: string, character: string) => `${count} in Asset Safety oder an einem unbekannten Ort (${character})`,
    outside: (piles: string) => `${piles}, das zählt nicht`,
    assembled: (count: number) => (count === 1 ? 'davon 1 montiertes Schiff' : `davon ${number(count)} montierte Schiffe`),
    missing: (count: string) => `fehlt: ${count}`,
    count: (whole: string, all: string, some: number) => `${whole} von ${all} Teilen${some > 0 ? `, ${number(some)} zum Teil` : ''}`,
    justNow: 'Stand von eben',
    minutes: (count: number) => `Stand vor ${count === 1 ? '1 Minute' : `${count} Minuten`}`,
    hours: (count: number) => `Stand vor ${count} Stunden`,
    without: (names: string) => `Ohne ${names}`,
    loading: (names: string, count: number) => `${names} ${count === 1 ? 'lädt' : 'laden'} noch`,
  },
  en: {
    unknownPlace: 'Unknown place',
    have: (parts) => `You have: ${parts}`,
    more: (count) => ` and ${count} more`,
    here: (count, character) => `${count} at the build site (${character})`,
    elsewhere: (count, place, character) => `${count} in ${place} (${character})`,
    inSpace: (count, place, character) => `${count} in space in ${place} (${character})`,
    lost: (count, character) => `${count} in Asset Safety or in an unknown place (${character})`,
    outside: (piles) => `${piles}, which does not count`,
    assembled: (count) => (count === 1 ? 'including 1 assembled ship' : `including ${number(count)} assembled ships`),
    missing: (count) => `missing: ${count}`,
    count: (whole, all, some) => `${whole} of ${all} parts${some > 0 ? `, ${number(some)} in part` : ''}`,
    justNow: 'Updated just now',
    minutes: (count) => `Updated ${count === 1 ? '1 minute' : `${count} minutes`} ago`,
    hours: (count) => `Updated ${count} hours ago`,
    without: (names) => `Without ${names}`,
    loading: (names, count) => `${names} ${count === 1 ? 'is' : 'are'} still loading`,
  },
});

/** A trade hub as short as everybody calls it. */
export const placeText = (own: OwnStock, place: string) => HUBS.find(({ id }) => `station:${id}` === place)?.system ?? own.places[place] ?? TEXTS.unknownPlace;

/** Null when there is nothing of it. */
export function haveText({ here, elsewhere, out, missing, assembled }: Have, own: OwnStock): string | null {
  if (here.length + elsewhere.length + out.length === 0) return null;
  const piles = (all: Held[], text: (count: string, pile: Held) => string) =>
    all.slice(0, MOST).map((pile) => text(number(pile.quantity), pile)).join(', ') + (all.length > MOST ? TEXTS.more(number(all.slice(MOST).reduce((sum, { quantity }) => sum + quantity, 0))) : '');
  const parts = [
    here.length > 0 && piles(here, (count, { character }) => TEXTS.here(count, character)),
    elsewhere.length > 0 && piles(elsewhere, (count, { place, character }) => TEXTS.elsewhere(count, placeText(own, place), character)),
    assembled > 0 && TEXTS.assembled(assembled),
    out.length > 0 && TEXTS.outside(piles(out, (count, { place, character }) => (place.startsWith('system:') ? TEXTS.inSpace(count, placeText(own, place), character) : TEXTS.lost(count, character)))),
    missing > 0 && TEXTS.missing(number(missing)),
  ];
  return TEXTS.have(parts.filter(Boolean).join(', '));
}

/** So many positions are complete, partly there or not there. */
export function countText(parts: Have[]): string {
  const whole = parts.filter(({ missing }) => missing === 0).length;
  const some = parts.filter((part) => part.missing > 0 && part.missing < part.quantity).length;
  return TEXTS.count(number(whole), number(parts.length), some);
}

/** How old the oldest of it is. */
export function ageText(at: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
  if (minutes < 1) return TEXTS.justNow;
  return minutes < 120 ? TEXTS.minutes(minutes) : TEXTS.hours(Math.floor(minutes / 60));
}

export const withoutText = ({ without }: OwnStock) => (without.length === 0 ? '' : TEXTS.without(without.join(', ')));
export const loadingText = ({ loading }: Pick<OwnStock, 'loading'>) => (loading.length === 0 ? '' : TEXTS.loading(loading.join(', '), loading.length));
