import { ATTR } from '../sim/attributes.ts';
import { attr } from '../sim/stats.ts';
import { fades, NOTHING, repairsOthers, type Fleet, type Ship } from './fleet.ts';

/** `ships` are indexes. What is said about them is in texts.ts. */
export type FleetHint = {
  kind: 'mixedTank' | 'noRepair' | 'capacitor' | 'violations' | 'skills' | 'cloaked' | 'manyRepairs' | 'energy' | 'support' | (typeof ABOUT_REPAIR)[number];
  ships: number[];
};
/** Those that belong beside the numbers of remote repair. */
export const ABOUT_REPAIR = ['spooled', 'reload', 'hull'] as const;

const ENERGY_TRANSFER = -89;
/** Remote sensor boosters and remote tracking computers. */
const SUPPORT = [6427, 6428];
const CLOAK = 330;

/** What an FC should know about the numbers, the most important first. `groupOf` gives the group of a type, for cloaks. */
export function fleetHints(fleet: Fleet, ships: Ship[], groupOf: (typeId: number) => number | undefined = () => undefined): FleetHint[] {
  const which = (matches: (one: NonNullable<Fleet['ships'][number]>, index: number) => boolean) =>
    ships.flatMap((_, i) => (fleet.ships[i] && matches(fleet.ships[i], i) ? [i] : []));
  const armor = which(({ repair }) => repair.layer === 'armor');
  const mixed = armor.length > 0 && armor.length < which(() => true).length;
  const anyRepair = fleet.repairModules.subcapital + fleet.repairModules.capital > 0;
  const hints: FleetHint[] = [
    { kind: 'violations', ships: which(({ stats }) => stats.violations.length > 0) },
    { kind: 'skills', ships: which(({ stats }) => stats.missingSkills.length > 0) },
    { kind: 'mixedTank', ships: mixed ? armor : [] },
    { kind: 'noRepair', ships: anyRepair ? which(({ repair }) => repair.raw < NOTHING) : [] },
    { kind: 'manyRepairs', ships: which(({ repair }) => fades(repair)) },
    { kind: 'capacitor', ships: which(({ stats }) => !stats.capacitor.stable) },
    { kind: 'cloaked', ships: which(({ fit, calc, stats }) => stats.dps.total > 0 && calc.items.some(({ state }, i) => state === 'active' && groupOf(fit.items[i]!.type_id) === CLOAK)) },
    { kind: 'energy', ships: which(({ calc }) => !!calc.outgoing?.effects?.some(({ effect_id }) => effect_id === ENERGY_TRANSFER)) },
    { kind: 'support', ships: which(({ calc }) => !!calc.outgoing?.effects?.some(({ effect_id }) => SUPPORT.includes(effect_id))) },
    { kind: 'spooled', ships: which(({ calc }) => calc.items.some((item) => repairsOthers(item) && attr(item, ATTR.spoolMultiplier) > 1)) },
    // Of all remote repair only ancillary modules take a charge.
    { kind: 'reload', ships: which(({ calc }) => calc.items.some((item) => repairsOthers(item) && !!item.charge)) },
    { kind: 'hull', ships: which(({ stats }) => stats.remote.hull >= NOTHING) },
  ];
  return hints.filter((hint) => hint.ships.length > 0);
}

/** Those with all V, and what is so with all IV only. */
export function hintsOfBoth(four: Fleet, five: Fleet, ships: Ship[], groupOf?: (typeId: number) => number | undefined): (FleetHint & { onlyFour: boolean })[] {
  const known = fleetHints(five, ships, groupOf);
  const more = fleetHints(four, ships, groupOf).flatMap(({ kind, ships }) => {
    const said = known.find((hint) => hint.kind === kind)?.ships ?? [];
    const added = ships.filter((ship) => !said.includes(ship));
    // Of a mixed tank all are named, whoever is new.
    return added.length > 0 ? [{ kind, ships: kind === 'mixedTank' ? ships : added, onlyFour: true }] : [];
  });
  return [...known.map((hint) => ({ ...hint, onlyFour: false })), ...more];
}
