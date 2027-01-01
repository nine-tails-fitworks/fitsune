// What a player can change at an Abyssal module: the module it was made from, the mutaplasmid and each rolled value.
import type { Sde, SdeMutaplasmid, SdeType } from '@eveshipfit/sde-loader';
import { locale } from '../i18n.ts';
import { abyssOf, baseOf, higherIsBetter, isUnknown, mutableOf, valuesOf } from '../sim/abyss.ts';
import { FITTING_ATTR } from '../sim/attributes.ts';
import type { Fit, FitItem, Mutation } from '../sim/engine.ts';
import { isWithin, mutaplasmidFor, rangeOf, widthOf } from '../sim/mutaplasmid.ts';
import { withMinus } from './format.ts';
import { LATER_TEXTS } from './latertexts.ts';
import { rollOf } from './readback.ts';

/**
 * `typeId`: the mutated type. Both lists have what is chosen now in them. `known` says whether `base` is what it was made from or
 * only stands in for that, and `given` which of the values somebody knows.
 */
export type Roll = { typeId: number; known: boolean; given: ReadonlySet<number>; base: SdeType; bases: SdeType[]; mutaplasmid: SdeMutaplasmid; mutaplasmids: SdeMutaplasmid[]; values: ReadonlyMap<number, number> };

/** What this item is mutated into and how, or for an ordinary one what it can become. Undefined for what cannot be mutated. */
export function rollFor(item: Pick<FitItem, 'type_id' | 'mutation'>, sde: Sde): Roll | undefined {
  const base = baseOf(item, sde);
  const mutaplasmids = base ? sde.mutaplasmidsFor(base.id) : [];
  const typeId = abyssOf(sde, item.type_id) ? item.type_id : mutaplasmids[0]?.mappings.find(({ applicableTypeIds }) => applicableTypeIds.includes(base!.id))?.resultingTypeId;
  const abyss = typeId === undefined ? undefined : abyssOf(sde, typeId);
  if (!base || !abyss || mutaplasmids.length === 0) return undefined;
  const values = new Map([...baseValues(base, abyss.mutaplasmids), ...valuesOf(item)]);
  const level = (type: SdeType) => type.attributes.get(FITTING_ATTR.metaLevelOld) ?? 0;
  const bases = abyss.bases.filter((type) => type.published || type === base).sort((a, b) => level(a) - level(b) || a.name.localeCompare(b.name));
  return { typeId: typeId!, known: !isUnknown(item, sde), given: new Set(valuesOf(item).keys()), base, bases, values, mutaplasmids: sorted(mutaplasmids), mutaplasmid: mutaplasmidFor(mutaplasmids, base, values)! };
}

const baseValues = (base: SdeType, mutaplasmids: SdeMutaplasmid[]) =>
  new Map(mutableOf(mutaplasmids).flatMap((id): [number, number][] => (base.attributes.has(id) ? [[id, base.attributes.get(id)!]] : [])));

const sorted = (mutaplasmids: SdeMutaplasmid[]) => [...mutaplasmids].sort((a, b) => widthOf(a) - widthOf(b) || a.id - b.id);

/**
 * Made from another module, or from one nobody knows. A value that was not rolled goes along with it, the others are what somebody
 * has seen in the game and stay.
 */
export function withBase(roll: Roll, chosen: SdeType | null, sde: Sde): Roll {
  const base = chosen ?? abyssOf(sde, roll.typeId)!.assumed;
  const mutaplasmids = sde.mutaplasmidsFor(base.id);
  const all = abyssOf(sde, roll.typeId)!.mutaplasmids;
  const [old, now] = [baseValues(roll.base, all), baseValues(base, all)];
  const isOwn = (id: number) => roll.given.has(id) && (!roll.known || roll.values.get(id) !== old.get(id));
  const values = new Map([...now].map(([id, value]) => [id, isOwn(id) ? roll.values.get(id)! : value]));
  return { ...roll, known: chosen !== null, given: new Set([...now.keys()].filter(isOwn)), base, values, mutaplasmids: sorted(mutaplasmids), mutaplasmid: mutaplasmids.find(({ id }) => id === roll.mutaplasmid.id) ?? mutaplasmidFor(mutaplasmids, base, values)! };
}

export const withValue = (roll: Roll, id: number, value: number): Roll => ({ ...roll, given: new Set(roll.given).add(id), values: new Map(roll.values).set(id, value) });

export const unrolled = (roll: Roll): Roll => ({ ...roll, given: new Set(), values: baseValues(roll.base, roll.mutaplasmids) });

export function bestOf(roll: Roll, sde: Sde): Roll {
  const values = new Map([...roll.values.keys()].map((id) => {
    const { min, max } = rangeOf(roll.base, roll.mutaplasmid, id);
    return [id, higherIsBetter(sde, roll.base, id) ? max : min];
  }));
  return { ...roll, given: new Set(values.keys()), values };
}

/**
 * What is stored. An unknown module stays unknown, with nothing but the values somebody knows, or null without any. The text
 * form of a fit cannot say that a value of a known module is unknown, it fills in that of the module.
 */
export function mutationOf({ typeId, known, given, base, values }: Roll): Mutation | null {
  if (known) return { base: base.id, attributes: new Map(values) };
  return given.size === 0 ? null : { base: typeId, attributes: new Map([...values].filter(([id]) => given.has(id))) };
}

export function isSame(...rolls: [Roll, Roll]): boolean {
  const [one, other] = rolls.map((roll) => JSON.stringify([mutationOf(roll)].map((mutation) => mutation && rollOf(mutation))));
  return one === other;
}

/** All that are the same as the one at `index`, itself included: the type with the same values in the same rack or bay. */
export function sameRoll(fit: Fit, index: number): number[] {
  const keyOf = ({ type_id, slot, mutation }: FitItem) => JSON.stringify([type_id, slot.type, mutation && rollOf(mutation)]);
  const key = keyOf(fit.items[index]!);
  return fit.items.flatMap((item, i) => (keyOf(item) === key ? [i] : []));
}

/** One value as the window shows it. Numbers are in `unit`, `rawOf` gives the one of the game data back. `change` is in percent of the base. */
export type Line = {
  id: number;
  label: string;
  unit: string;
  value: number;
  base: number;
  min: number;
  max: number;
  change: number;
  better: boolean | null;
  outside: boolean;
  rawOf: (shown: number) => number;
};

/** Units of the game data that are not shown as they are, by their number there. */
const PERCENT = { unit: '%', of: (value: number) => value, back: (shown: number) => shown };
const UNITS: Record<number, typeof PERCENT> = {
  101: { unit: 's', of: (value) => value / 1000, back: (shown) => shown * 1000 },
  105: PERCENT,
  108: { unit: '%', of: (value) => (1 - value) * 100, back: (shown) => 1 - shown / 100 },
  109: { unit: '%', of: (value) => (value - 1) * 100, back: (shown) => 1 + shown / 100 },
  111: { unit: '%', of: (value) => (1 - value) * 100, back: (shown) => 1 - shown / 100 },
  121: PERCENT,
  124: PERCENT,
  127: { unit: '%', of: (value) => value * 100, back: (shown) => shown / 100 },
};
const NAMES: Record<number, string> = { 1: 'm', 2: 'kg', 9: 'm³', 10: 'm/s', 11: 'm/s', 104: '×', 106: 'tf', 107: 'MW', 113: 'HP', 114: 'GJ', 120: 'GJ' };

/** Without what is nothing in the base and so stays nothing, or what the base does not have. */
export function linesOf({ base, mutaplasmid, values }: Roll, sde: Sde): Line[] {
  const names = new Map([...LATER_TEXTS.facts.attributes, ...LATER_TEXTS.abyss.attributes]);
  return [...values].flatMap(([id, raw]): Line[] => {
    const attribute = sde.attribute(id);
    const { unit, of, back } = UNITS[attribute?.unitId ?? 0] ?? { ...PERCENT, unit: NAMES[attribute?.unitId ?? 0] ?? '' };
    const range = rangeOf(base, mutaplasmid, id);
    const start = base.attributes.get(id);
    if (start === undefined || (range.min === range.max && raw === start)) return [];
    const [from, to] = [of(range.min), of(range.max)];
    const ends = { min: Math.min(from, to), max: Math.max(from, to) };
    const half = 0.5 * 10 ** -shownDigits({ base: of(start), ...ends });
    const same = Math.abs(raw - start) <= Math.abs(start) * 1e-6;
    return [{
      id,
      label: names.get(id) ?? attribute?.displayName ?? String(id),
      unit,
      value: of(raw),
      base: of(start),
      ...ends,
      // Of the shown numbers, so that both say the same.
      change: same || of(start) === 0 ? 0 : (of(raw) / of(start) - 1) * 100,
      better: same ? null : raw > start === higherIsBetter(sde, base, id),
      outside: !isWithin(range, raw),
      // The end of the range as it is written, with its last digit rounded up, is still the end.
      rawOf: (shown) => (shown > ends.max + half || shown < ends.min - half ? back(shown) : Math.min(range.max, Math.max(range.min, back(shown)))),
    }];
  }).sort((a, b) => order(a.id) - order(b.id));
}

/**
 * What somebody has typed, or what to say about it. With a comma or a point before the decimals and the other one between the
 * thousands. A single one before three digits can be both, but one of them is a thousand times the other: at most one is anywhere
 * near what can be rolled, and when none is nobody knows.
 */
export function readTyped(text: string, line: Line): number | string {
  const { sign, digits } = /^\s*(?<sign>[-−]?)\s*(?<digits>\d[\d.,]*)\s*$/.exec(text)?.groups ?? {};
  if (digits === undefined) return LATER_TEXTS.abyss.noNumber;
  const read = (thousands: string, decimals: string) => {
    const isWritten = new RegExp(`^(\\d+|[1-9]\\d{0,2}(\\${thousands}\\d{3})+)(\\${decimals}\\d+)?$`).test(digits);
    return isWritten ? (sign ? -1 : 1) * Number(digits.replaceAll(thousands, '').replace(decimals, '.')) : NaN;
  };
  const readings = [...new Set([read('.', ','), read(',', '.')])].filter((value) => Number.isFinite(line.rawOf(value)));
  if (readings.length < 2) return readings[0] ?? LATER_TEXTS.abyss.noNumber;
  const most = Math.max(Math.abs(line.min), Math.abs(line.max));
  const isNear = (value: number) => (value >= line.min && value <= line.max) || (Math.abs(value) >= most / 10 && Math.abs(value) <= most * 10);
  const possible = readings.filter(isNear);
  if (possible.length === 1) return possible[0]!;
  const comma = locale() === 'de' ? ',' : '.';
  // With three digits behind the comma it would be the same question again.
  const [small, large] = readings.sort((a, b) => Math.abs(a) - Math.abs(b)).map((value) => withMinus(String(value).replace('.', comma)));
  return LATER_TEXTS.abyss.ambiguous(/[.,]\d{3}$/.test(small!) ? `${small}0` : small!, large!);
}

/** What a module does comes first, what it needs last. */
const LAST = [73, 6, 50, 30];
const order = (id: number) => LAST.indexOf(id);

/** With so many digits that every step can be seen. */
export const shownDigits = ({ base, min, max }: Pick<Line, 'base' | 'min' | 'max'>) => {
  const most = Math.max(Math.abs(base), Math.abs(min), Math.abs(max));
  return most >= 1000 ? 0 : most >= 100 ? 1 : most >= 10 ? 2 : most >= 1 ? 3 : 4;
};
