import { number } from '../bench/format.ts';
import { texts } from '../i18n.ts';
import { ageText, loadingText } from '../market/stock-text.ts';
import type { OwnStock } from '../market/stock.ts';
import type { ShownShip } from './hangar.ts';

export const HANGAR_TEXTS = texts({
  de: {
    title: 'Hangar',
    search: 'Schiff, Klasse, Ort oder Charakter',
    about: 'Die Kategorie gehört zum Rumpf und hängt nicht davon ab, was eingebaut ist.',
    none: 'In deinen Hangars liegt kein Schiff.',
    noMatch: 'Kein Schiff passt dazu.',
    fields: { q: 'Suche', kategorie: 'Kategorie', charakter: 'Charakter' },
    /** Offers to take off what hides all ships. */
    without: (field: string, count: number): string => `Ohne „${field}“: ${HANGAR_TEXTS.count(count)}`,
    count: (count: number) => (count === 1 ? '1 Schiff' : `${number(count)} Schiffe`),
    fits: (count: number) => (count === 1 ? '1 Fitting' : `${number(count)} Fittings`),
    more: (count: number) => `Mehr zeigen, es fehlen noch ${number(count)} Zeilen`,
    tooMany: (count: number) => `Es fehlen noch ${number(count)} Zeilen. Mit der Suche oder einem Filter findest du sie.`,
    gone: 'Dieses Schiff gibt es nicht. Vielleicht ist es verkauft oder umgebaut, seit dein Bestand geladen wurde.',
    open: 'Fit auf der Werkbank öffnen',
    rebuild: 'Umbauen',
    nameless: 'ohne eigenen Namen',
    moreShips: (count: number) => (count === 1 ? 'Eins fehlt hier. Mit der Suche nach seinem Namen findest du es.' : `${number(count)} fehlen hier. Mit der Suche nach dem Namen findest du sie.`),
    values: 'Werte',
    calculates: 'Rechnet …',
    /** Nothing has come, not even the parts. */
    noValues: 'Die Werte ließen sich nicht laden. Versuche es noch einmal.',
    empty: 'nichts eingebaut',
    pilot: (name: string | null) => (name ? `Mit Skills und Implantaten von ${name}.` : 'Mit allen Skills auf V, weil der Skillstand fehlt.'),
    lacks: (skills: string[]) => `Skills fehlen: ${skills.slice(0, 3).join(', ')}${skills.length > 3 ? ` und ${skills.length - 3} mehr` : ''}.`,
    naming: 'Namen von Orten laden noch.',
    lost: (names: string) => `Es fehlt: ${names}.`,
    old: (names: string) => `Älterer Stand bei: ${names}.`,
    failed: (parts: string) => `EVE antwortet gerade nicht. ${parts}`,
    unloaded: (names: string) => `Noch nicht geladen: ${names}.`,
    denied: (names: string) => `Die Freigabe „Besitz und Verträge“ fehlt: ${names}.`,
    packed: { none: 'zusammengebaut', all: 'verpackt', some: (built: string, packed: string) => `${built}\u00a0zusammengebaut, ${packed}\u00a0verpackt` },
  },
  en: {
    title: 'Hangar',
    search: 'Ship, class, place or character',
    about: 'The category belongs to the hull and does not depend on what is fitted.',
    none: 'There is no ship in your hangars.',
    noMatch: 'No ship matches.',
    fields: { q: 'Search', kategorie: 'Category', charakter: 'Character' },
    without: (field, count): string => `Without “${field}”: ${HANGAR_TEXTS.count(count)}`,
    count: (count) => (count === 1 ? '1 ship' : `${number(count)} ships`),
    fits: (count) => (count === 1 ? '1 fit' : `${number(count)} fits`),
    more: (count) => (count === 1 ? 'Show more, 1 row is still missing' : `Show more, ${number(count)} rows are still missing`),
    tooMany: (count) => `${count === 1 ? '1 row is' : `${number(count)} rows are`} still missing. Use the search or a filter to find ${count === 1 ? 'it' : 'them'}.`,
    gone: 'This ship does not exist. Maybe it was sold or refitted after your assets were loaded.',
    open: 'Open fit on the workbench',
    rebuild: 'Refit',
    nameless: 'without a name of its own',
    moreShips: (count) => (count === 1 ? 'One is missing here. Search for its name to find it.' : `${number(count)} are missing here. Search for their names to find them.`),
    values: 'Values',
    calculates: 'Calculating …',
    noValues: 'The values could not be loaded. Try again.',
    empty: 'nothing fitted',
    pilot: (name) => (name ? `With the skills and implants of ${name}.` : 'With all skills at V, because the skills are not known.'),
    lacks: (skills) => `Missing skills: ${skills.slice(0, 3).join(', ')}${skills.length > 3 ? ` and ${skills.length - 3} more` : ''}.`,
    naming: 'The names of places are still loading.',
    lost: (names) => `Missing: ${names}.`,
    old: (names) => `Older data for: ${names}.`,
    failed: (parts) => `EVE is not answering right now. ${parts}`,
    unloaded: (names) => `Not loaded yet: ${names}.`,
    denied: (names) => `The permission “Assets and contracts” is missing: ${names}.`,
    packed: { none: 'assembled', all: 'packaged', some: (built, packed) => `${built}\u00a0assembled, ${packed}\u00a0packaged` },
  },
});

/** Whose ships are not known, though Fitsune may ask and EVE has not refused: they were never loaded. */
export const unloaded = ({ without, denied, failed }: Pick<OwnStock, 'without' | 'denied' | 'failed'>) => without.filter((name) => !denied.includes(name) && !failed.includes(name));

/** One sentence for each thing that is to say about how complete and how old it is. */
export function stateTexts(own: Pick<OwnStock, 'at' | 'without' | 'denied' | 'failed'>, now: number, isLoading: boolean): string[] {
  const open = unloaded(own);
  const lost = own.failed.filter((name) => own.without.includes(name));
  const old = own.failed.filter((name) => !own.without.includes(name));
  const failed = [lost.length > 0 && HANGAR_TEXTS.lost(lost.join(', ')), old.length > 0 && HANGAR_TEXTS.old(old.join(', '))].filter(Boolean);
  return [
    own.at && `${ageText(own.at, now)}.`,
    open.length > 0 && (isLoading ? `${loadingText({ loading: open })}.` : HANGAR_TEXTS.unloaded(open.join(', '))),
    own.denied.length > 0 && HANGAR_TEXTS.denied(own.denied.join(', ')),
    failed.length > 0 && HANGAR_TEXTS.failed(failed.join(' ')),
  ].filter((text) => typeof text === 'string');
}

export function packedText({ count, packed }: Pick<ShownShip, 'count' | 'packed'>): string {
  const { none, all, some } = HANGAR_TEXTS.packed;
  if (packed === 0) return none;
  return packed === count ? all : some(number(count - packed), number(packed));
}
