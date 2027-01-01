// What a mutaplasmid can do to the values of a module.
import type { SdeMutaplasmid, SdeType } from '@eveshipfit/sde-loader';

export type Range = { min: number; max: number };

/** Between which values this mutaplasmid can bring an attribute of this base. The data turn some of them around, and below zero the smaller factor gives the larger value. */
export function rangeOf(base: SdeType, mutaplasmid: SdeMutaplasmid, attributeId: number): Range {
  const value = base.attributes.get(attributeId) ?? 0;
  const { min, max } = mutaplasmid.attributes.get(attributeId) ?? { min: 1, max: 1 };
  return { min: Math.min(value * min, value * max), max: Math.max(value * min, value * max) };
}

/** With room for the digits other programs leave out. */
export function isWithin({ min, max }: Range, value: number): boolean {
  const room = Math.max(Math.abs(min), Math.abs(max)) * 1e-4;
  return value >= min - room && value <= max + room;
}

export const widthOf = ({ attributes }: SdeMutaplasmid) => [...attributes.values()].reduce((sum, { min, max }) => sum + Math.abs(max - min), 0);

/**
 * The mutaplasmid that may have made these values, which no fit says: the one with the tightest ranges that hold all of them.
 * When none does, the one that holds the most, and of those the widest. `of`: the ones for this base.
 */
export function mutaplasmidFor(of: SdeMutaplasmid[], base: SdeType, values: ReadonlyMap<number, number>): SdeMutaplasmid | undefined {
  const judged = of.map((one) => ({
    one,
    outside: [...one.attributes.keys()].filter((id) => values.has(id) && !isWithin(rangeOf(base, one, id), values.get(id)!)).length,
    width: widthOf(one),
  }));
  return judged.sort((a, b) => a.outside - b.outside || (a.outside === 0 ? a.width - b.width : b.width - a.width) || a.one.id - b.one.id)[0]?.one;
}
