// What is searched for in the library, and how that stands in the address of the page.
import { numberAs } from '../bench/format.ts';
import { isLocale, locale, tag, type Locale } from '../i18n.ts';
import type { Activity } from './activity.ts';
import { PERIODS, type Period } from './days.ts';

/** Ids are those of EVE, `group` is a group of ships. The values are with every skill at V. `price` and what ends with `Max` is the most, the others are the least. */
export type Filter = {
  /** Lost in the last days. Without it, as the adviser asks, everything that is there. */
  period?: Period;
  ship?: number;
  group?: number;
  activity?: Activity;
  region?: number;
  faction?: number;
  tier?: number;
  tank?: 'shield' | 'armor' | 'hull';
  dps?: number;
  ehp?: number;
  repair?: number;
  speed?: number;
  dpsMax?: number;
  ehpMax?: number;
  repairMax?: number;
  speedMax?: number;
  /** In ISK. The address has millions. */
  price?: number;
  priceMin?: number;
  /** How often it was lost. */
  seen?: number;
  seenMax?: number;
  /** Its capacitor. */
  cap?: 'stable' | 'empty';
  /** These need a login, and without one they do nothing: the chosen pilot can fly it, */
  fly?: true;
  /** its hull is there, */
  hull?: true;
  /** all of its parts are. */
  owned?: true;
  /** Ships that are unpacked and what is in their slots count as there. */
  fitted?: true;
  sort: Sort;
};
/** The columns of the list. */
export const COLUMNS = ['ship', 'fly', 'owned', 'dps', 'ehp', 'repair', 'speed', 'cap', 'price', 'seen'] as const;
export type Column = (typeof COLUMNS)[number];
/** With a minus in the other direction than usual. */
export type Sort = Column | `-${Column}`;
const ALL_SORTS = COLUMNS.flatMap((column): Sort[] => [column, `-${column}`]);

export const sortBy = (sort: Sort) => sort.replace('-', '') as Column;
/** What the head of this column leads to: the usual direction, and after that the other one. */
export const sortNext = (now: Sort, column: Column): Sort => (now === column ? `-${column}` : column);
/** Names begin with A and prices with the lowest. Of everything else the most comes first. */
export const sortRises = (sort: Sort) => ['ship', 'price'].includes(sortBy(sort)) !== sort.startsWith('-');

export const ACTIVITIES = ['abyss', 'npc', 'pvp', 'other'] as const satisfies Activity[];
export const TANKS = ['shield', 'armor', 'hull'] as const;
export const CAPACITORS = ['stable', 'empty'] as const;
/** What the adviser may sort by. */
export const SORTS = ['seen', 'dps', 'ehp', 'repair', 'speed', 'price'] as const;
/** The columns with numbers: from and to. */
export const RANGES = {
  dps: ['dps', 'dpsMax'], ehp: ['ehp', 'ehpMax'], repair: ['repair', 'repairMax'], speed: ['speed', 'speedMax'], price: ['priceMin', 'price'], seen: ['seen', 'seenMax'],
} as const satisfies { [column in Column]?: readonly [from: keyof Filter, to: keyof Filter] };
export type Ranged = keyof typeof RANGES;
export type Amount = (typeof RANGES)[Ranged][number];
const AMOUNTS = Object.values(RANGES).flat();
/** Prices are shown with three digits that count, see `iskShort`, and everything else without decimals. */
const stepOf = (name: Ranged, value: number) => (name === 'price' && value >= 999_500 ? 10 ** (Math.floor(Math.log10(value)) - 2) : 1);
/** The limits for the exact values, so that one that is shown as the limit is inside. The first is inside, too, and the last is not. */
export function bounds(name: Ranged, from?: number, to?: number): [least: number | undefined, end: number | undefined] {
  const up = stepOf(name, from ?? 0);
  const down = stepOf(name, to ?? 0);
  const least = Math.ceil((from ?? 0) / up) * up;
  // Below 10 Mio. the steps are smaller than above.
  return [from === undefined ? undefined : least - stepOf(name, least - 1) / 2, to === undefined ? undefined : (Math.floor(to / down) + 0.5) * down];
}
/** Those that ask for more than they allow. */
export const turnedRanges = (filter: Filter) =>
  (Object.keys(RANGES) as Ranged[]).filter((name) => {
    const [from, to] = RANGES[name];
    return filter[from]! > filter[to]!;
  });

/** What each filter is called in the address and in the form. */
export const NAMES = {
  period: 'tage',
  ship: 'schiff', group: 'gruppe', activity: 'einsatz', region: 'region', faction: 'fraktion', tier: 'stufe', tank: 'tank',
  dps: 'dps', dpsMax: 'dpsbis', ehp: 'ehp', ehpMax: 'ehpbis', repair: 'rep', repairMax: 'repbis', speed: 'tempo', speedMax: 'tempobis',
  priceMin: 'preisab', price: 'preis', seen: 'verloren', seenMax: 'verlorenbis', cap: 'cap', fly: 'fliegbar', hull: 'rumpf', owned: 'alles', fitted: 'verbaut', sort: 'sort',
} as const satisfies Record<keyof Filter, string>;

/** How numbers stand in the address, whoever opens it: older ones were all written like this, too. */
const WRITTEN: Locale = 'de';
/** Only what a form of another language sends has this beside its numbers, and what it could not read keeps it. */
export const LANGUAGE = 'zahlen';
/** The language the numbers in this address are written in. */
export const writtenIn = (query: URLSearchParams): Locale => {
  const said = query.get(LANGUAGE);
  return isLocale(said) ? said : WRITTEN;
};
/** What a form has to send beside its numbers. */
export const toSay = (language: Locale) => (language === WRITTEN ? undefined : language);

/** The value of a switch in the address. */
export const ON = 'ja';
const MOST = 1_000_000_000_000;
const MILLION = 1_000_000;

const id = (text: string) => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : undefined);
const oneOf = <T extends string>(all: readonly T[]) => (text: string) => all.find((one) => one === text);
const atMost = (value: number) => (value >= 0 && value <= MOST ? value : undefined);
const isOn = (text: string) => (text === ON ? true : undefined);
const amount = (text: string, language: Locale) => atMost(numberAs(language, text));
/** Players write 40k for 40.000. */
export const thousands = (text: string, language = locale()) => {
  const [, count] = /^(.*\d)\s?k$/i.exec(text.trim()) ?? [];
  return count === undefined ? amount(text, language) : atMost(Math.round(numberAs(language, count) * 1000));
};
const millions = (text: string, language: Locale) => atMost(Math.round(numberAs(language, text) * MILLION));
const READ: { [name in keyof Filter]-?: (text: string, language: Locale) => Filter[name] | undefined } = {
  period: (text) => PERIODS.find((one) => String(one) === text),
  ship: id,
  group: id,
  activity: oneOf(ACTIVITIES),
  region: id,
  faction: id,
  tier: (text) => (/^[0-6]$/.test(text) ? Number(text) : undefined),
  tank: oneOf(TANKS),
  dps: thousands,
  dpsMax: thousands,
  ehp: thousands,
  ehpMax: thousands,
  repair: thousands,
  repairMax: thousands,
  speed: amount,
  speedMax: amount,
  priceMin: millions,
  price: millions,
  seen: amount,
  seenMax: amount,
  cap: oneOf(CAPACITORS),
  fly: isOn,
  hull: isOn,
  owned: isOn,
  fitted: isOn,
  sort: oneOf(ALL_SORTS),
};
const FILTERS = Object.keys(READ) as (keyof Filter)[];

/** What holds when the address says nothing, and is left out of it. */
const USUAL: Filter = { period: 1, sort: 'seen' };

/** Leaves out whatever is unknown or invalid, see `refusedNumbers`. */
export function readFilter(query: URLSearchParams): Filter {
  const language = writtenIn(query);
  const found = FILTERS.flatMap((name) => {
    const value = READ[name](query.get(NAMES[name]) ?? '', language);
    return value === undefined ? [] : [[name, value]];
  });
  return { ...USUAL, ...Object.fromEntries(found) };
}

export type Refused = Partial<Record<Amount, string>>;
/** What somebody has written in place of a number and `readFilter` leaves out. */
export function refusedNumbers(query: URLSearchParams): Refused {
  const language = writtenIn(query);
  const written = AMOUNTS.map((name) => [name, (query.get(NAMES[name]) ?? '').trim()] as const);
  return Object.fromEntries(written.filter(([name, text]) => text !== '' && READ[name](text, language) === undefined));
}
/** They stay in the address, so that their fields can say so. */
export function writeRefused(refused: Refused, language: Locale): string {
  const written = Object.entries(refused).map(([name, text]) => [NAMES[name as Amount], text]);
  const said = toSay(language);
  return new URLSearchParams(written.length > 0 && said ? [...written, [LANGUAGE, said]] : written).toString();
}

/** Prices in millions. */
export const inUnits = (name: keyof Filter, value: number) => (name === 'price' || name === 'priceMin' ? value / MILLION : value);
/** What its field has, as the player types it. */
export const inField = (name: keyof Filter, value: number) => inUnits(name, value).toLocaleString(tag(), { useGrouping: false, maximumFractionDigits: 20 });
/** What the address has, read the same in every language: with exactly three decimals 1,234 or 1.234 would be thousands in one of them, so they get a zero. */
const inAddress = (name: keyof Filter, value: number) => String(inUnits(name, value)).replace('.', ',').replace(/,\d{3}$/, '$&0');

/** The query of the address, empty for all fits of the last day in the usual order. */
export function writeFilter(filter: Filter): string {
  const query = new URLSearchParams();
  for (const name of FILTERS) {
    const value = filter[name];
    if (value === undefined || value === USUAL[name]) continue;
    query.set(NAMES[name], value === true ? ON : typeof value === 'number' ? inAddress(name, value) : value);
  }
  return query.toString();
}
