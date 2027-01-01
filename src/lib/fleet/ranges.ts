// What depends on how far away something is: remote repair and the damage of all ships together.
import { ATTR, FITTING_ATTR } from '../sim/attributes.ts';
import { calculateFit, type Calculation, type Fit, type ProjectedEffect } from '../sim/engine.ts';
import { attr, statsFrom } from '../sim/stats.ts';
import { damageAgainst, reachOf, targetFromFit, type TargetProfile } from '../sim/target.ts';
import { repairsOthers, times, type Fleet, type Layer, type Ship } from './fleet.ts';

/** Stasis webs and grapplers, target painters. Those of drones fly to the target, and nobody knows whether they are there. */
const WEBS_AND_PAINTERS = [6426, 6425];

export type FleetPoint = { distance: number; dps: number; volley: number };
/** `webs`: the webs and painters of the fleet are on it. */
export type FitTarget = { fit: Fit; webs: boolean; layer?: Layer | 'hull' };

/** In metres, each range once, the longest first. `half` follows the falloff of turrets, which is an estimate. Drones have to fly there, so they have none. */
export function repairRange(calc: Calculation): { full: number; half: number }[] {
  const ranges = calc.items.flatMap((item) => {
    if (!repairsOthers(item) || attr(item, ATTR.maxVelocity) > 0) return [];
    const full = attr(item, ATTR.maxRange);
    return [{ full, half: full + attr(item, FITTING_ATTR.falloffEffectiveness) }];
  });
  return [...new Map(ranges.map((range) => [`${range.full} ${range.half}`, range])).values()].sort((a, b) => b.full - a.full);
}

/** As if every ship were this far from the target. Empty when no weapon has a range. */
export function fleetCurve(fleet: Fleet, ships: Ship[], target: TargetProfile | FitTarget, points = 60): FleetPoint[] {
  const end = Math.max(0, ...fleet.ships.map((one) => (one ? Math.min(reachOf(one.fit, one.calc), attr(one.calc.ship, ATTR.maxTargetRange)) : 0)));
  if (end === 0) return [];
  const against = 'fit' in target ? webbed(fleet, ships, target) : () => target;
  return Array.from({ length: points }, (_, i) => fleetDamage(fleet, ships, against((end * i) / Math.max(1, points - 1)), (end * i) / Math.max(1, points - 1)));
}

/** The one at exactly this distance. */
export function fleetPoint(fleet: Fleet, ships: Ship[], target: TargetProfile | FitTarget, distance: number): FleetPoint {
  return fleetDamage(fleet, ships, 'fit' in target ? webbed(fleet, ships, target)(distance) : target, distance);
}

function fleetDamage(fleet: Fleet, ships: Ship[], target: TargetProfile, distance: number): FleetPoint {
  const point = { distance, dps: 0, volley: 0 };
  fleet.ships.forEach((one, i) => {
    if (!one) return;
    const { dps, volley } = damageAgainst(one.fit, one.calc, target, distance);
    point.dps += dps * ships[i]!.count;
    point.volley += volley * ships[i]!.count;
  });
  return point;
}

/** The target at a distance. The engine runs only when a module drops out on the way. */
function webbed(fleet: Fleet, ships: Ship[], { fit, webs, layer = 'shield' }: FitTarget): (distance: number) => TargetProfile {
  const effects = webs
    ? fleet.ships.flatMap((one, i) => times(one?.calc.outgoing?.effects?.filter(({ effect_id }) => WEBS_AND_PAINTERS.includes(effect_id)) ?? [], ships[i]!.count))
    : [];
  const known = new Map<number, TargetProfile>();
  return (distance) => {
    const near = effects.filter((effect) => rangeOf(effect) >= distance);
    const found = known.get(near.length);
    if (found) return found;
    const calc = calculateFit(near.length > 0 ? { ...fit, incoming: { effects: near } } : fit);
    const target = targetFromFit(statsFrom(fit, calc), calc, layer);
    known.set(near.length, target);
    return target;
  };
}

const rangeOf = ({ attributes }: ProjectedEffect) => (attributes as Map<number, number> | undefined)?.get(ATTR.maxRange) ?? 0;
