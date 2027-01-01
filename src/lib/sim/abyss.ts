// Abyssal (mutated) modules and drones. Killmails and fits stored in the game give only their type, without the module they
// were made from and without their values. Then an ordinary module that can be mutated into them stands in for the calculation.
import type { Fit, FitItem } from '@eveshipfit/dogma-engine';
import type { Sde, SdeMutaplasmid, SdeType } from '@eveshipfit/sde-loader';
import { FITTING_ATTR } from './attributes.ts';

/** What can become this type and how. `assumed` stands in for a base nobody knows. */
export type Abyss = { bases: SdeType[]; assumed: SdeType; mutaplasmids: SdeMutaplasmid[] };

const MUTAPLASMIDS = 1964;
/** The meta group. */
const ABYSSAL = 15;
const DAMAGE_CONTROL = 60;
const known = new WeakMap<Sde, Map<number, Abyss>>();

/** Undefined for every type that is not mutated. */
export function abyssOf(sde: Sde, typeId: number): Abyss | undefined {
  // Reading them all takes a moment, and most fits have none.
  if (sde.type(typeId)?.metaGroupId !== ABYSSAL) return undefined;
  let types = known.get(sde);
  if (!types) known.set(sde, (types = read(sde)));
  return types.get(typeId);
}

function read(sde: Sde): Map<number, Abyss> {
  const found = new Map<number, { bases: Set<number>; mutaplasmids: SdeMutaplasmid[] }>();
  for (const { id } of sde.typesInGroup(MUTAPLASMIDS)) {
    const mutaplasmid = sde.mutaplasmid(id);
    for (const { resultingTypeId, applicableTypeIds } of mutaplasmid?.mappings ?? []) {
      const one = found.get(resultingTypeId) ?? { bases: new Set(), mutaplasmids: [] };
      found.set(resultingTypeId, one);
      one.mutaplasmids.push(mutaplasmid!);
      for (const base of applicableTypeIds) one.bases.add(base);
    }
  }
  return new Map([...found].flatMap(([typeId, { bases: ids, mutaplasmids }]): [number, Abyss][] => {
    const bases = [...ids].flatMap((id) => sde.type(id) ?? []);
    return bases.length > 0 ? [[typeId, { bases, mutaplasmids, assumed: assumedOf(sde, bases, mutaplasmids) }]] : [];
  }));
}

/**
 * The named Tech I module, once called meta 4: the one with the highest meta level from 1 to 4. Without one Tech I comes before
 * Tech II and that before the rest. What nobody can own any more comes last. Among equals the best values win, then the lowest ID.
 */
function assumedOf(sde: Sde, bases: SdeType[], mutaplasmids: SdeMutaplasmid[]): SdeType {
  const rank = ({ published, metaGroupId = 1, attributes }: SdeType) => {
    const level = attributes.get(FITTING_ATTR.metaLevelOld) ?? 0;
    if (!published) return -3;
    return metaGroupId === 1 ? (level <= 4 ? level : 0) : metaGroupId === 2 ? -1 : -2;
  };
  const best = Math.max(...bases.map(rank));
  const named = bases.filter((type) => rank(type) === best);
  // Two sizes of plates become the same type. The light one would win by its mass, but hardly anybody mutates it.
  const plate = Math.max(...named.map(({ attributes }) => attributes.get(FITTING_ATTR.armorHPBonusAdd) ?? 0));
  const equal = named.filter(({ attributes }) => (attributes.get(FITTING_ATTR.armorHPBonusAdd) ?? 0) === plate);
  const worth = (type: SdeType) =>
    mutableOf(mutaplasmids).reduce((sum, id) => {
      const mean = equal.reduce((all, { attributes }) => all + Math.abs(attributes.get(id) ?? 0), 0) / equal.length;
      const value = type.attributes.get(id) ?? 0;
      return mean > 0 ? sum + ((higherIsBetter(sde, type, id) ? 1 : -1) * value) / mean : sum;
    }, 0);
  return equal.map((type) => ({ type, worth: worth(type) })).reduce((a, b) => (b.worth > a.worth || (b.worth === a.worth && b.type.id < a.type.id) ? b : a)).type;
}

/** The attributes any of them changes. */
export const mutableOf = (mutaplasmids: SdeMutaplasmid[]): number[] => [...new Set(mutaplasmids.flatMap(({ attributes }) => [...attributes.keys()]))];

/** Below zero, like the speed a Stasis Webifier takes, more of it is better whatever the game data say of the attribute. */
export function higherIsBetter(sde: Sde, base: SdeType, attributeId: number): boolean {
  if ((base.attributes.get(attributeId) ?? 0) < 0) return false;
  // An Assault Damage Control should last long, everything else repeats what it does.
  return (base.groupId === DAMAGE_CONTROL && attributeId === FITTING_ATTR.duration) || (sde.attribute(attributeId)?.highIsGood ?? true);
}

/** The type whose attributes count for this item: for a mutated one the module it was made from, or the one that stands in for it. */
export const baseOf = (item: Pick<FitItem, 'type_id' | 'mutation'>, sde: Sde): SdeType | undefined =>
  isUnknown(item, sde) ? abyssOf(sde, item.type_id)!.assumed : sde.type(item.mutation?.base ?? item.type_id);

/** Whether nobody knows what a mutated item was made from. A text can give values all the same: then the mutated type is its own base. */
export function isUnknown({ type_id, mutation }: Pick<FitItem, 'type_id' | 'mutation'>, sde: Sde): boolean {
  const abyss = abyssOf(sde, type_id);
  return abyss !== undefined && !abyss.bases.some(({ id }) => id === mutation?.base);
}

/** The rolled values that are known. */
export function valuesOf({ mutation }: Pick<FitItem, 'mutation'>): Map<number, number> {
  const given = mutation?.attributes ?? {};
  return new Map([...(given instanceof Map ? given : Object.entries(given))].map(([id, value]): [number, number] => [Number(id), value]));
}

/** The fit as it is calculated: whatever is not known of a mutated item is as in its base. Only for the engine, never to be shown or stored. */
export function withBases(fit: Fit, sde: Sde): Fit {
  let changed = false;
  const items = fit.items.map((item) => {
    const abyss = abyssOf(sde, item.type_id);
    if (!abyss) return item;
    const base = baseOf(item, sde);
    const attributes = valuesOf(item);
    // The mutated type has values of its own for some, which the engine would take before those of the base.
    const missing = mutableOf(abyss.mutaplasmids).filter((id) => !attributes.has(id) && base?.attributes.has(id));
    if (item.mutation?.base === base?.id && missing.length === 0) return item;
    changed = true;
    for (const id of missing) attributes.set(id, base!.attributes.get(id)!);
    return { ...item, mutation: { base: base!.id, attributes } };
  });
  return changed ? { ...fit, items } : fit;
}
