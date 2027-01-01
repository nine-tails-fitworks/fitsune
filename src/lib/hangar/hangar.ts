// The ships of an account as its hangar shows them: searched, filtered and in groups.
import { z } from 'zod';
import { tag, texts } from '../i18n.ts';
import { isOut } from '../market/stock.ts';
import { CATEGORIES, CATEGORY_IDS, type Category } from './categories.ts';
import { LEVELS, PLACE_FIELD_NAMES, placeValue, SAFETY, UNKNOWN, type PlaceField, type Where } from './where.ts';

/** All of one type that one character has at one place. */
export type Ship = {
  type: number;
  name: string;
  /** The class, as EVE calls it. */
  group: string;
  category: Category;
  place: string;
  /** Text of strangers, as everybody calls it and in full. */
  placeName: string;
  placeLong: string;
  /** Null when nobody has said in which system it is. */
  where: Where | null;
  character: string;
  count: number;
  /** So many of them are still packed. */
  packed: number;
  /** So many own fits there are for this hull. */
  fits: number;
  /** Those that are unpacked, one by one. Fewer than there are until EVE has given them. */
  singles: Single[];
};
/** One ship by its number in EVE. The name is text of the player. */
export type Single = { id: number; name: string | null };
export type ShownShip = Omit<Ship, 'placeLong' | 'where'> & { security: number | null; /** So many of the singles are not here. */ hidden: number; /** The names of ships that were found by them. */ called: string[] };
export type Group = { key: string; title: string; /** Of the station or system it stands for. */ security: number | null; /** All of them, also those that are not shown. */ count: number; ships: ShownShip[] };

/** What can be chosen for a place, with the number of ships that are left then. */
export type Options = Record<PlaceField, { value: string; name: string; security?: number; count: number }[]>;

export const GROUPINGS = texts({
  de: { station: 'Station', system: 'System', region: 'Region', sicherheit: 'Sicherheit', klasse: 'Schiffstyp', kategorie: 'Kategorie' },
  en: { station: 'Station', system: 'System', region: 'Region', sicherheit: 'Security', klasse: 'Ship class', kategorie: 'Category' },
});
/** Rows at once. Each more click brings as many again. */
const SHOWN = 400;
/** Of one row that unfolds. */
const MOST_SINGLES = 100;
/** So often that can be. More would hold up the server, and nobody reads so many. */
export const MOST_SHOWN = 20;
/** In no hangar, so nobody can use them now. */
export const OUT = texts({
  de: { space: 'Im All', safety: 'Asset Safety oder unbekannter Ort' },
  en: { space: 'In space', safety: 'Asset Safety or unknown place' },
});
/** What players say to it. */
const ALSO: Partial<Record<Category, string>> = { damage: 'DPS', logistics: 'Logi' };

/** One that no own ship has is dropped later, so it needs no better check. */
const placeSchema = z.string().regex(/^[a-z]+$|^\d{1,16}$|^[a-z]+:\d{1,16}$/).optional().catch(undefined);
const viewSchema = z.object({
  q: z.string().trim().max(200).catch(''),
  gruppe: z.enum(Object.keys(GROUPINGS) as (keyof typeof GROUPINGS)[]).catch('station'),
  kategorie: z.enum(CATEGORY_IDS).optional().catch(undefined),
  charakter: z.string().regex(/^[1-9]\d{0,14}$/).transform(Number).optional().catch(undefined),
  sicherheit: placeSchema,
  region: placeSchema,
  system: placeSchema,
  station: placeSchema,
  zeigen: z.string().regex(/^[1-9]\d{0,2}$/).transform((times) => Math.min(Number(times), MOST_SHOWN)).catch(1),
});
export type View = z.infer<typeof viewSchema>;
/** What cannot be read in an address counts as not chosen. */
export const readView = (params: URLSearchParams): View => viewSchema.parse(Object.fromEntries(params));

const LAST = [UNKNOWN, SAFETY];
const outOf = (place: string) => (place.startsWith('system:') ? 'space' : 'safety');

/** The chosen places, without those that do not fit to a wider one or that no ship is in, and what else there is to choose. */
function chosenPlaces(ships: Ship[], fits: Set<Ship>, view: View): { inside: Ship[]; places: Partial<Record<PlaceField, string>>; options: Options } {
  const places: Partial<Record<PlaceField, string>> = {};
  let inside = ships;
  const { compare } = new Intl.Collator(tag());
  const order = Object.keys(LEVELS);
  const optionsOf = (field: PlaceField) => {
    const options = new Map<string, Options[PlaceField][number]>();
    for (const ship of inside) {
      const { value, ...more } = placeValue(field, ship);
      const option = options.get(value) ?? { value, ...more, count: 0 };
      options.set(value, option);
      if (fits.has(ship)) option.count += ship.count;
    }
    const wanted = view[field];
    if (wanted !== undefined && options.has(wanted)) {
      places[field] = wanted;
      inside = inside.filter((ship) => placeValue(field, ship).value === wanted);
    }
    return [...options.values()]
      .filter(({ value, count }) => count > 0 || value === places[field])
      .sort((a, b) => LAST.indexOf(a.value) - LAST.indexOf(b.value) || (field === 'sicherheit' ? order.indexOf(a.value) - order.indexOf(b.value) : compare(a.name, b.name)));
  };
  const options = Object.fromEntries(PLACE_FIELD_NAMES.map((field) => [field, optionsOf(field)])) as Options;
  return { inside, places, options };
}

/** `who`: the name of the only character that counts. */
export function groupShips(ships: Ship[], view: View, who?: string): { groups: Group[]; total: number; /** Rows that are not shown. */ left: number; /** Those of the view that count. */ places: Partial<Record<PlaceField, string>>; options: Options } {
  const { q, gruppe, kategorie, zeigen } = view;
  const wanted = q.toLowerCase().split(/\s+/).filter(Boolean);
  /** By the ship they are of, when only their own name was searched for. */
  const found = new Map<Ship, Single[]>();
  const fits = new Set<Ship>();
  for (const ship of ships) {
    if ((kategorie && ship.category !== kategorie) || (who !== undefined && ship.character !== who)) continue;
    if (wanted.length > 0) {
      const text = [ship.name, ship.group, CATEGORIES[ship.category], ALSO[ship.category], ship.placeName, ship.placeLong, isOut(ship.place) && OUT[outOf(ship.place)], ship.character].join('\n').toLowerCase();
      const open = wanted.filter((word) => !text.includes(word));
      if (open.length > 0) {
        const named = ship.singles.filter(({ name }) => name && open.every((word) => name.toLowerCase().includes(word)));
        if (named.length === 0) continue;
        found.set(ship, named);
      }
    }
    fits.add(ship);
  }
  const { inside, places, options } = chosenPlaces(ships, fits, view);
  const groups = new Map<string, Omit<Group, 'ships'> & { isOut: boolean; ships: Ship[] }>();
  let [total, rows] = [0, 0];
  for (const ship of inside) {
    if (!fits.has(ship)) continue;
    const isAway = isOut(ship.place);
    // Two places can have the same name.
    const { value: key, name: title } = isAway
      ? { value: outOf(ship.place), name: OUT[outOf(ship.place)] }
      : gruppe === 'klasse' ? { value: ship.group, name: ship.group } : gruppe === 'kategorie' ? { value: ship.category, name: CATEGORIES[ship.category] } : placeValue(gruppe, ship);
    const security = !isAway && (gruppe === 'station' || gruppe === 'system') ? (ship.where?.security ?? null) : null;
    const group = groups.get(key) ?? { key, title, security, isOut: isAway, count: 0, ships: [] };
    groups.set(key, group);
    group.count += ship.count;
    group.ships.push(ship);
    total += ship.count;
    rows++;
  }
  const { compare } = new Intl.Collator(tag());
  // Of the two for ships in no hangar, those in space come first.
  const sorted = [...groups.values()].sort((a, b) => Number(a.isOut) - Number(b.isOut) || (a.isOut ? compare(b.key, a.key) : b.count - a.count || compare(a.title, b.title)));
  let room = SHOWN * zeigen;
  const shown: Group[] = [];
  for (const { key, title, security, count, ships } of sorted) {
    if (room <= 0) break;
    const first = ships.sort((a, b) => compare(a.name, b.name) || compare(a.placeName, b.placeName) || compare(a.character, b.character)).slice(0, room);
    room -= first.length;
    shown.push({ key, title, security, count, ships: first.map((ship) => shownOf(ship, found.get(ship))) });
  }
  return { groups: shown, total, left: Math.max(0, rows - SHOWN * zeigen), places, options };
}

/** The fields that are set and without which there would be ships, with their number. */
export function whatHides(ships: Ship[], view: View, who?: string): { field: 'q' | 'kategorie' | 'charakter' | PlaceField; count: number }[] {
  const fields = (['q', 'kategorie', 'charakter', ...PLACE_FIELD_NAMES] as const).filter((field) => (field === 'charakter' ? who !== undefined : view[field]));
  return fields
    .map((field) => ({ field, count: groupShips(ships, { ...view, [field]: field === 'q' ? '' : undefined }, field === 'charakter' ? undefined : who).total }))
    .filter(({ count }) => count > 0);
}

/** `found` come first, so that the one that was searched for is not among those that are left out. */
function shownOf({ placeLong: _, where, ...ship }: Ship, found: Single[] = []): ShownShip {
  const singles = [...found, ...ship.singles.filter((single) => !found.includes(single))];
  return { ...ship, security: where?.security ?? null, singles: singles.slice(0, MOST_SINGLES), hidden: Math.max(0, singles.length - MOST_SINGLES), called: found.slice(0, 2).map(({ name }) => name!) };
}
