// Where ships are, for the filters and groups of the hangar.
import { tag, texts } from '../i18n.ts';
import { isOut } from '../market/stock.ts';

const TEXTS = texts({
  de: { unknown: 'Ort unbekannt', space: 'Im All' },
  en: { unknown: 'Place unknown', space: 'In space' },
});
export const LEVELS = texts({
  de: { high: 'High', low: 'Low', null: 'Null', wurmloch: 'Wurmloch', pochven: 'Pochven' },
  en: { high: 'High', low: 'Low', null: 'Null', wurmloch: 'Wormhole', pochven: 'Pochven' },
});
export type Level = keyof typeof LEVELS;
/** `security` as the game shows it, such as -0.7. */
export type Where = { system: { id: number; name: string }; region: { id: number; name: string }; security: number };

const POCHVEN = 10_000_070;
const isWormhole = (system: number) => system >= 31_000_000 && system < 32_000_000;

/** In a wormhole and in Pochven the number says nothing. */
export function levelOf({ system, region, security }: Where): Level {
  if (isWormhole(system.id)) return 'wurmloch';
  if (region.id === POCHVEN) return 'pochven';
  return security >= 0.5 ? 'high' : security > 0 ? 'low' : 'null';
}

export const securityText = (security: number) => security.toLocaleString(tag(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** From the widest to the narrowest: each one offers only what is inside of those before it. */
export const PLACE_FIELDS = texts({
  de: { sicherheit: 'Sicherheit', region: 'Region', system: 'System', station: 'Station' },
  en: { sicherheit: 'Security', region: 'Region', system: 'System', station: 'Station' },
});
export type PlaceField = keyof typeof PLACE_FIELDS;
export const PLACE_FIELD_NAMES = Object.keys(PLACE_FIELDS) as PlaceField[];

/** In the address, for a place whose system nobody has said, for Asset Safety, and for space instead of a station. */
export const [UNKNOWN, SAFETY, SPACE] = ['unbekannt', 'safety', 'all'];

export function placeValue(field: PlaceField, { place, placeName, where }: { place: string; placeName: string; where: Where | null }): { value: string; name: string; security?: number } {
  const unknown = place.startsWith('other:') ? { value: SAFETY, name: placeName } : { value: UNKNOWN, name: TEXTS.unknown };
  if (field === 'station') return !isOut(place) ? { value: place, name: placeName } : place.startsWith('system:') ? { value: SPACE, name: TEXTS.space } : unknown;
  if (!where) return unknown;
  const level = levelOf(where);
  if (field === 'sicherheit') return { value: level, name: LEVELS[level] };
  return { value: String(where[field].id), name: where[field].name, ...(field === 'system' && { security: where.security }) };
}
