import type { ModuleGroupNode, Sde, SdeType } from '@eveshipfit/sde-loader';
import { ATTR, FITTING_ATTR } from '../sim/attributes.ts';
import type { Calculation, Fit } from '../sim/engine.ts';
import { attr } from '../sim/stats.ts';
import { HARDPOINTS, SLOTS, takesCharge, type Rack } from './edit.ts';

/**
 * `no_slot`: the right kind of part, but no free slot, hardpoint or room in the bay, or no module on board takes the charge.
 * `group_full`: as many as the ship may have of the group are in. `not_this_ship`: the ship can never take it.
 */
export type Part = {
  typeId: number;
  name: string;
  place: Rack | 'drone_bay' | 'fighter_bay' | 'implant' | 'booster' | 'charge' | 'cargo';
  fits: 'yes' | 'no_slot' | 'group_full' | 'not_this_ship';
  /** How many of its group a ship may have, when there is such a rule. */
  allowed: number | undefined;
  /** What a turret or launcher needs besides a slot. */
  hardpoint: 'turret' | 'launcher' | null;
};
type Named = { typeId: number; name: string };
type Entry = { type: SdeType; name: string; lower: string };
type PartEntry = Entry & { place: Part['place'] };

/** By effect. */
const RACKS = new Map<number, Rack>([[11, 'low'], [12, 'high'], [13, 'medium'], [2663, 'rig'], [3772, 'subsystem'], [6306, 'service']]);
const CATEGORY = { blueprint: 9, skin: 91, module: 7, charge: 8, drone: 18, structure: 65, structureModule: 66, fighter: 87 };
const STRUCTURE_FIGHTER_GROUPS = [4777, 4778, 4779];
const CAPITAL_VOLUME = 4000;
const TURRET = 42;
const SIZES = [/\bsmall\b/, /\bmedium\b/, /\b(x-)?large\b/, /\bcapital\b/];
/** The modes of the tactical destroyers and their like. */
const MODES = 1306;
const DAMAGE = [ATTR.emDamage, ATTR.explosiveDamage, ATTR.kineticDamage, ATTR.thermalDamage];
const TECH_2 = [2, 53];
/** Many charges have none, like scripts. */
const TECH_1 = [undefined, 1, 54];

/** What players call things, and what they are named in the game. German words where the English name is no part of them. */
export const ABBREVIATIONS: Record<string, string> = {
  aar: 'ancillary armor repairer', ab: 'afterburner', adc: 'assault damage control', asb: 'ancillary shield booster', bcs: 'ballistic control system',
  bcu: 'ballistic control system', 'cap booster': 'capacitor booster', ccc: 'capacitor control circuit', cdfe: 'core defense field extender',
  coprocessor: 'co-processor', cpr: 'capacitor power relay', dc: 'damage control', dcu: 'damage control', dda: 'drone damage amplifier',
  eanm: 'multispectrum energized membrane', ham: 'heavy assault missile launcher', hml: 'heavy missile launcher', invul: 'multispectrum shield hardener',
  istab: 'inertial stabilizers', lar: 'large armor repairer', lsb: 'large shield booster', lse: 'large shield extender', magstab: 'magnetic field stabilizer',
  mar: 'medium armor repairer', mjd: 'micro jump drive', mlu: 'mining laser upgrade', msb: 'medium shield booster', mse: 'medium shield extender',
  mwd: 'microwarpdrive', neut: 'energy neutralizer', nos: 'energy nosferatu', pds: 'power diagnostic system', point: 'warp disruptor',
  rah: 'reactive armor hardener', rcu: 'reactor control unit', rhml: 'rapid heavy missile launcher', rlml: 'rapid light missile launcher',
  sar: 'small armor repairer', scram: 'warp scrambler', sebo: 'sensor booster', tc: 'tracking computer', te: 'tracking enhancer', tp: 'target painter',
  web: 'stasis webifier',
  drohne: 'drone', nachbrenner: 'afterburner', netz: 'stasis webifier', panzer: 'armor', rakete: 'missile', schadenskontrolle: 'damage control',
  schild: 'shield', schildbooster: 'shield booster', sensorverstärker: 'sensor booster', werfer: 'launcher',
};
/** Nobody looks for them, unless with their whole name. */
export const ODD = /\b(civilian|festival|display) /;

const catalogs = new WeakMap<Sde, Catalog>();

/** The one catalogue of these game data. The first call takes a moment. */
export function catalogOf(sde: Sde): Catalog {
  const catalog = catalogs.get(sde) ?? new Catalog(sde);
  catalogs.set(sde, catalog);
  return catalog;
}

/** The modes of a ship. The game data name the ship only in the name of the mode. */
export function modesOf(sde: Sde, shipTypeId: number): Named[] {
  const ship = sde.type(shipTypeId)?.name;
  return sde.typesInGroup(MODES).flatMap(({ id, name }) => (name.startsWith(`${ship} `) ? [{ typeId: id, name }] : []));
}

/** A ship without anything, in the mode an import gives it. */
export function emptyFit(sde: Sde, shipTypeId: number): Fit {
  const [mode] = modesOf(sde, shipTypeId);
  return { name: '', ship: { type_id: shipTypeId, ...(mode && { mode: mode.typeId }) }, items: [] };
}

/** What can be put into a fit: everything on EVE's market. Mutated types are not there, they have no values of their own. */
export class Catalog {
  readonly #sde: Sde;
  /** All in the order of meta group, meta level and name. */
  readonly #parts: PartEntry[];
  /** Everything on the market with a volume. Made with the first search for the cargo hold. */
  #goods: PartEntry[] | undefined;
  readonly #ships: Entry[];
  readonly #shipGroupAttributes: number[];
  readonly #shipTypeAttributes: number[];

  constructor(sde: Sde) {
    this.#sde = sde;
    this.#parts = byMeta(sde, [sde.moduleSearch(), sde.chargeSearch(), sde.implantSearch()].flat().flatMap(typesOf)).flatMap((entry) => {
      const place = placeOf(entry.type);
      return place ? [{ ...entry, place }] : [];
    });
    this.#ships = byMeta(sde, sde.shipTree().flatMap(({ races }) => races.flatMap(({ ships }) => ships)));
    this.#shipGroupAttributes = numbered((n) => sde.attributeId(`canFitShipGroup${String(n).padStart(2, '0')}`));
    this.#shipTypeAttributes = [FITTING_ATTR.fitsToShipType, ...numbered((n) => sde.attributeId(`canFitShipType${n}`))];
  }

  /**
   * What fits comes first, in that names that are or begin with the query, then what the ship can power, its size, and Tech II.
   * An exact match is always in the list. Without words there is nothing to find, except in a chosen `place`. The cargo hold takes everything.
   * To replace a module, pass the fit without it and the calculation of that fit: with it nothing has a free slot.
   */
  search(query: string, fit: Fit, calc: Calculation, limit = 50, place?: Part['place']): Part[] {
    const words = wordsOf(query);
    if (words.length === 0 && (!place || place === 'cargo')) return [];
    const full = inFull(words);
    const inCargo = place === 'cargo';
    const fits = inCargo ? () => 'yes' as const : this.#fitsOn(fit, calc);
    const far = inCargo ? isNoCargo : this.#farFrom(fit, calc);
    const found = (inCargo ? (this.#goods ??= this.#allGoods()) : this.#parts)
      .filter((part) => (!place || inCargo || part.place === place) && (hasWords(part, full) || hasWords(part, words)))
      .map((part) => ({
        part,
        fits: fits(part),
        // The letters themselves count less than what they stand for.
        rank: Math.min(rank(part, full), hasWords(part, full) || rank(part, words) < 2 ? rank(part, words) : 3),
        far: far(part),
      }))
      .sort((a, b) => Number(b.fits === 'yes') - Number(a.fits === 'yes') || a.rank - b.rank || a.far - b.far);
    const exact = found.findIndex((match) => match.rank === 0);
    const shown = exact < limit ? found.slice(0, limit) : [...found.slice(0, limit - 1), found[exact]!];
    return shown.map(({ part, fits }) => ({ ...named(part), place: part.place, fits, hardpoint: hardpointOf(part.type), allowed: part.type.attributes.get(FITTING_ATTR.maxGroupFitted) }));
  }

  /** By Tech I, faction, Tech II. What does no damage by the capacitor it gives, else by name, so that the crystals for one ore stand together. */
  chargesFor(moduleTypeId: number): (Named & { kind: 't1' | 'faction' | 't2' })[] {
    const module = this.#sde.type(moduleTypeId);
    if (!module) return [];
    const charges = this.#parts.filter(({ type, place }) => place === 'charge' && takesCharge(module, type));
    const gives = ({ type }: PartEntry) => type.attributes.get(FITTING_ATTR.capacitorBonus) ?? 0;
    if (!charges.some(({ type }) => DAMAGE.some((id) => type.attributes.get(id)))) {
      charges.sort((a, b) => gives(b) - gives(a) || (gives(a) && a.type.volume! - b.type.volume!) || a.name.localeCompare(b.name, 'en'));
    }
    return charges
      .map((part) => ({ ...named(part), kind: kindOf(part.type) }));
  }

  /** The same words without a ship to fit: in `place`, and in this size from 1 to 4. */
  find(query: string, limit: number, place?: Part['place'], size?: number): Pick<Part, 'typeId' | 'name' | 'place' | 'hardpoint'>[] {
    const words = wordsOf(query);
    const full = inFull(words);
    const odd = ({ lower }: Entry) => Number(ODD.test(lower));
    const isPlain = ({ type }: Entry) => Number(kindOf(type) !== 't2');
    return this.#parts
      .filter((part) => (!place || part.place === place) && (size === undefined || sizeIn(part) === size) && (hasWords(part, full) || hasWords(part, words)))
      .sort((a, b) => odd(a) - odd(b) || Math.min(rank(a, full), rank(a, words)) - Math.min(rank(b, full), rank(b, words)) || isPlain(a) - isPlain(b))
      .slice(0, limit)
      .map((part) => ({ ...named(part), place: part.place, hardpoint: hardpointOf(part.type) }));
  }

  /** Without words it gives all of them. */
  ships(query: string): Named[] {
    const words = wordsOf(query);
    return this.#ships
      .filter((ship) => hasWords(ship, words))
      .sort((a, b) => rank(a, words) - rank(b, words))
      .map(named);
  }

  #allGoods(): PartEntry[] {
    const goods = [...this.#sde.types()].filter(({ published, marketGroupId, volume }) => published && marketGroupId !== undefined && (volume ?? 0) > 0);
    return byMeta(this.#sde, goods).map((entry) => ({ ...entry, place: placeOf(entry.type) ?? 'cargo' }));
  }

  /** The lower, the more likely somebody means it: what the ship can power, in its own size, Tech II before the rest and the plain one (few words) first. */
  #farFrom(fit: Fit, calc: Calculation): (part: PartEntry) => number {
    const size = this.#sde.type(fit.ship.type_id)?.attributes.get(FITTING_ATTR.rigSize);
    const power = attr(calc.ship, ATTR.powerOutput);
    const cpu = attr(calc.ship, ATTR.cpuOutput);
    return ({ type, lower, place }) => {
      const over = (type.attributes.get(FITTING_ATTR.power) ?? 0) > power || (type.attributes.get(FITTING_ATTR.cpu) ?? 0) > cpu;
      const own = place in SLOTS ? sizeOf(type, lower) : undefined;
      const sizes = own === undefined || size === undefined ? 0 : Math.abs(own - size);
      return Number(ODD.test(lower)) * 100 + Number(over) * 50 + sizes * 2 + (kindOf(type) === 't2' ? lower.split(' ').length / 100 : 1);
    };
  }

  #fitsOn(fit: Fit, calc: Calculation): (part: PartEntry) => Part['fits'] {
    const hull = this.#sde.type(fit.ship.type_id);
    const fitted = fit.items.flatMap(({ type_id, slot }) => {
      const type = slot.type in SLOTS ? this.#sde.type(type_id) : undefined;
      return type ? [{ type, rack: slot.type }] : [];
    });
    const free = new Map<string, number>(
      Object.entries(SLOTS).map(([rack, count]) => [rack, attr(calc.ship, count) - fitted.filter((module) => module.rack === rack).length]),
    );
    const hardpoints = HARDPOINTS.filter(
      ({ effect, count }) => fitted.filter(({ type }) => type.effectIds.has(effect)).length >= attr(calc.ship, count),
    );
    const subsystems = fitted.flatMap(({ type }) => type.attributes.get(FITTING_ATTR.subSystemSlot) ?? []);
    const groupFull = ({ groupId, attributes }: SdeType) =>
      fitted.filter(({ type }) => type.groupId === groupId).length >= (attributes.get(FITTING_ATTR.maxGroupFitted) ?? Infinity);
    const droneRoom = attr(calc.ship, ATTR.droneCapacity) - attr(calc.ship, ATTR.droneCapacityLoad);
    const fighterRoom = attr(calc.ship, FITTING_ATTR.fighterCapacity) - attr(calc.ship, ATTR.fighterCapacityLoad);

    const hasRoom = ({ type, place }: PartEntry): boolean => {
      // They replace the one in their slot.
      if (place === 'implant' || place === 'booster') return true;
      if (place === 'charge') return fitted.some((module) => takesCharge(module.type, type));
      if (place === 'drone_bay') return (type.volume ?? 0) <= droneRoom;
      if (place === 'fighter_bay') return (type.volume ?? 0) <= fighterRoom;
      return (
        free.get(place)! > 0 &&
        !hardpoints.some(({ effect }) => type.effectIds.has(effect)) &&
        !subsystems.includes(type.attributes.get(FITTING_ATTR.subSystemSlot) ?? NaN)
      );
    };
    return (part) => (hull && !this.#allowedOn(hull, part) ? 'not_this_ship' : !hasRoom(part) ? 'no_slot' : groupFull(part.type) ? 'group_full' : 'yes');
  }

  /** The engine's rules `ship_restricted`, `rig_size`, `capital_item`, `structure_item`, `ship_item` and `no_pilot`. */
  #allowedOn(hull: SdeType, { type, place }: PartEntry): boolean {
    if (place === 'charge') return true;
    const onStructure = hull.categoryId === CATEGORY.structure;
    const forStructure = type.categoryId === CATEGORY.structureModule || STRUCTURE_FIGHTER_GROUPS.includes(type.groupId);
    // For drones a structure only lacks the bay.
    if (forStructure !== onStructure && place !== 'drone_bay') return false;
    if (type.categoryId === CATEGORY.module && (type.volume ?? 0) >= CAPITAL_VOLUME && !hull.attributes.get(FITTING_ATTR.isCapitalSize)) return false;
    const rigSize = hull.attributes.get(FITTING_ATTR.rigSize);
    if (place === 'rig' && rigSize !== undefined && type.attributes.get(FITTING_ATTR.rigSize) !== rigSize) return false;
    const groups = this.#shipGroupAttributes.flatMap((id) => type.attributes.get(id) ?? []);
    const types = this.#shipTypeAttributes.flatMap((id) => type.attributes.get(id) ?? []);
    return groups.length + types.length === 0 || groups.includes(hull.groupId) || types.includes(hull.id);
  }
}

function typesOf({ types, folders, children }: ModuleGroupNode): SdeType[] {
  return [...types, ...folders.flatMap((folder) => folder.types), ...children.flatMap(typesOf)];
}

function byMeta(sde: Sde, types: SdeType[]): Entry[] {
  const { types: plain, folders } = sde.sortByMeta(types);
  return [...plain, ...folders.flatMap((folder) => folder.types)].map((type) => ({ type, name: type.name, lower: type.name.toLowerCase() }));
}

/** Pictures for a hull and blueprints, which are sold too, after everything else. */
const isNoCargo = ({ type, lower }: PartEntry) => Number([CATEGORY.blueprint, CATEGORY.skin].includes(type.categoryId)) + Number(ODD.test(lower));

/** 1 to 4 like the size of rigs. The game data have it only for guns, else it is in the name. Undefined for what suits all ships. */
export function sizeOf({ attributes, effectIds }: SdeType, lower: string): number | undefined {
  if (effectIds.has(TURRET)) return attributes.get(FITTING_ATTR.chargeSize);
  const thrust = /\b(\d+)mn\b/.exec(lower)?.[1]?.length;
  if (thrust) return Math.min(thrust, 4);
  const at = SIZES.findIndex((size) => size.test(lower));
  return at < 0 ? undefined : at + 1;
}

const sizeIn = ({ type, lower, place }: PartEntry) => (place === 'charge' ? type.attributes.get(FITTING_ATTR.chargeSize) : place === 'rig' ? type.attributes.get(FITTING_ATTR.rigSize) : sizeOf(type, lower));

function hardpointOf({ effectIds }: SdeType): Part['hardpoint'] {
  return HARDPOINTS.find(({ effect }) => effectIds.has(effect))?.kind ?? null;
}

/** Undefined for what has no place in a fit, like the quantum core of a structure. */
export function placeOf({ categoryId, attributes, effectIds }: SdeType): Part['place'] | undefined {
  if (categoryId === CATEGORY.charge) return 'charge';
  if (categoryId === CATEGORY.drone) return 'drone_bay';
  if (categoryId === CATEGORY.fighter) return 'fighter_bay';
  if (attributes.has(FITTING_ATTR.implantness)) return 'implant';
  if (attributes.has(FITTING_ATTR.boosterness)) return 'booster';
  return [...RACKS].find(([effect]) => effectIds.has(effect))?.[1];
}

/** The attributes numbered from 1, as many as the game data has. */
function numbered(attributeId: (n: number) => number | undefined): number[] {
  const ids: number[] = [];
  for (let id = attributeId(1); id !== undefined; id = attributeId(ids.length + 1)) ids.push(id);
  return ids;
}

function wordsOf(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** The words with the names of the game for what players write, and Tech II for "t2" or a 2 at the end. */
function inFull(words: string[]): string[] {
  let text = ` ${words.join(' ')} `;
  for (const [short, long] of Object.entries(ABBREVIATIONS)) text = text.replace(` ${short} `, ` ${long} `);
  const all = wordsOf(text);
  const tech2 = all.filter((word, i) => word !== 't2' && !(word === '2' && i > 0 && i === all.length - 1));
  return tech2.length < all.length ? [...tech2, 'ii'] : all;
}

function hasWords({ lower }: Entry, words: string[]): boolean {
  return words.every((word) => lower.includes(word));
}

/** 0 for the exact name, 1 for its beginning, 2 for the rest. */
function rank({ lower }: Entry, words: string[]): 0 | 1 | 2 {
  const text = words.join(' ');
  return lower === text ? 0 : lower.startsWith(text) ? 1 : 2;
}

function named({ type, name }: Entry): Named {
  return { typeId: type.id, name };
}

export function kindOf({ metaGroupId }: SdeType): 't1' | 'faction' | 't2' {
  if (metaGroupId !== undefined && TECH_2.includes(metaGroupId)) return 't2';
  return TECH_1.includes(metaGroupId) ? 't1' : 'faction';
}
