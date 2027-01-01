// What several ships can do together: sums, boosts and remote repair. A snapshot, nothing in it moves or shoots back.
import { ATTR, FITTING_ATTR } from '../sim/attributes.ts';
import { calculateFit, withPilot, type Calculation, type DamageProfile, type Fit, type ItemResult, type ProjectedEffect } from '../sim/engine.ts';
import type { SkillLevels } from '../sim/skills.ts';
import { attr, isRemote, statsFrom, type FitStats } from '../sim/stats.ts';

export const MOST_KINDS = 20;
export const MOST_SHIPS = 256;

/** `skills` null: those of the profile the fleet is calculated with. */
export type Ship = { fit: Fit; name: string; role: string; count: number; skills: SkillLevels | null };
export type Layer = 'shield' | 'armor';
type Modules = { subcapital: number; capital: number };
export type FleetShip = {
  /** With the skills it was calculated with. `calc` and `stats` belong to it, with all boosts. */
  fit: Fit;
  stats: FitStats;
  calc: Calculation;
  /** In HP/s: what the others repair on the layer it is tanked with. `modules`: so many of the others repair that layer. */
  repair: { layer: Layer; raw: number; effective: number; modules: Modules };
  /** Without the boosts of the others. */
  plain: FitStats;
};
/** The ships are indexes. The median counts each ship. */
export type Span = { min: number; median: number; max: number; minShip: number; maxShip: number };
/** `id` as the SDE numbers the buffs, `typeId` is the charge or the module it comes from. `lostTo`: this ship has the same one, as strong or stronger. */
export type Boost = { id: number; typeId: number; value: number; from: number; radius: number; lostTo: number | null };
export type Fleet = {
  /** One for each ship given, in the same order. Null for one that is not calculated. */
  ships: (FleetShip | null)[];
  dps: number;
  volley: number;
  ehp: Span;
  speed: Span;
  align: Span;
  warp: Span;
  boosts: Boost[];
  repairModules: Modules;
  notCalculated: { ship: number; reason: string }[];
};

/** The effects of the engine for remote repair of shield, armor and hull. No others are applied to the own fleet. */
const REPAIRS = { shield: -88, armor: -86, hull: -87 };
export const REPAIR_EFFECTS: readonly number[] = Object.values(REPAIRS);
/** So many repair modules on one target: from here on the game takes away more than can be left out. CCP names no formula. */
export const FADES: Modules = { subcapital: 100, capital: 30 };
/** Less than this is shown as 0. */
export const NOTHING = 0.5;
export const fades = ({ raw, modules }: Pick<FleetShip['repair'], 'raw' | 'modules'>) =>
  raw >= NOTHING && (modules.subcapital >= FADES.subcapital || modules.capital >= FADES.capital);

const REPAIR_RATES = [ATTR.shieldBoostRate, ATTR.armorRepairRate, ATTR.hullRepairRate];
const RATES = {
  shield: [ATTR.shieldBoostRate, ATTR.shieldEffectiveBoostRate],
  armor: [ATTR.armorRepairRate, ATTR.armorEffectiveRepairRate],
} as const;
/** Remote repair of capitals has no mark of its own, but skills of its own: shield, armor, hull. */
const CAPITAL_REPAIR_SKILLS = [24571, 24568, 27936];
/** Which buff a module gives, and how strong. */
const BUFFS = [[2468, 2469], [2470, 2471], [2472, 2473], [2536, 2537]] as const;

const isRunning = ({ state }: ItemResult) => state === 'active' || state === 'overload';
/** The engine gives a rate of 0 to what does not run. */
export const repairsOthers = (item: ItemResult) => isRemote(item) && REPAIR_RATES.some((rate) => attr(item, rate) > 0);

/** Nothing of the engine runs more than three times per ship: alone, with all boosts, and repaired by the others. */
export function calculateFleet(ships: Ship[], skills: SkillLevels, all5: SkillLevels, { incoming }: { incoming?: DamageProfile } = {}): Fleet {
  const notCalculated: Fleet['notCalculated'] = [];
  const alone = ships.map(({ fit: given, skills: own }, ship) => {
    const fit: Fit = { ...withPilot(given, all5, own ?? skills), ...(incoming && { environment: { ...given.environment, damage_profile: incoming } }) };
    try {
      const calc = calculateFit(fit, { validate: true });
      // The engine gives zeros for a ship it does not know.
      if (calc.violations?.some(({ rule }) => rule.type === 'not_a_hull')) throw new Error('not a ship');
      return { fit, calc };
    } catch (error) {
      notCalculated.push({ ship, reason: error instanceof Error ? error.message : String(error) });
      return null;
    }
  });

  const buffs = alone.flatMap((one) => one?.calc.outgoing?.buffs ?? []);
  const boosted = alone.map((one) => {
    if (!one) return null;
    const plain = statsFrom(one.fit, one.calc);
    if (buffs.length === 0) return { ...one, stats: plain, plain };
    const fit = { ...one.fit, incoming: { buffs } };
    const calc = calculateFit(fit, { validate: true });
    return { fit, calc, stats: statsFrom(fit, calc), plain };
  });

  const effects = boosted.map((one) => (one?.calc.outgoing?.effects ?? []).filter(({ effect_id }) => REPAIR_EFFECTS.includes(effect_id)));
  /** Of a ship in the row `target`: its own do not reach it. */
  const others = (row: number, target: number) => ships[row]!.count - (row === target ? 1 : 0);
  const count = (repairs: readonly number[], target = -1): Modules => {
    const found = { subcapital: 0, capital: 0 };
    effects.forEach((from, row) => {
      for (const { effect_id, type_id, quantity = 1 } of from) {
        if (repairs.includes(effect_id)) found[isCapital(boosted[row]!, type_id) ? 'capital' : 'subcapital'] += quantity * others(row, target);
      }
    });
    return found;
  };

  const results = boosted.map((one, target): FleetShip | null => {
    if (!one) return null;
    const layer: Layer = one.stats.armor.ehp > one.stats.shield.ehp ? 'armor' : 'shield';
    const repair = { layer, raw: 0, effective: 0, modules: count([REPAIRS[layer]], target) };
    const given = effects.flatMap((from, row) => times(from, others(row, target)));
    if (given.length > 0) {
      const { ship } = calculateFit({ ...one.fit, incoming: { buffs, effects: given } });
      // The difference, because the ship may repair itself too. Below zero there is only noise.
      const more = (rate: number) => Math.max(0, attr(ship, rate) - attr(one.calc.ship, rate));
      [repair.raw, repair.effective] = [more(RATES[layer][0]), more(RATES[layer][1])];
    }
    return { ...one, repair };
  });

  const total = (value: (stats: FitStats) => number) => results.reduce((all, one, i) => all + (one ? value(one.stats) * ships[i]!.count : 0), 0);
  const span = (value: (stats: FitStats) => number) => spanOf(results.flatMap((one, ship) => (one ? [{ ship, value: value(one.stats), count: ships[ship]!.count }] : [])));
  return {
    ships: results,
    dps: total(({ dps }) => dps.total),
    volley: total(({ volley }) => volley.total),
    ehp: span(({ ehp }) => ehp),
    speed: span(({ speed }) => speed),
    align: span(({ alignTime }) => alignTime),
    warp: span(({ warpSpeed }) => warpSpeed),
    boosts: boostsOf(alone),
    repairModules: count(REPAIR_EFFECTS),
    notCalculated,
  };
}

/** The same effects from so many ships. */
export const times = (effects: ProjectedEffect[], count: number): ProjectedEffect[] =>
  count > 0 ? effects.map((effect) => ({ ...effect, quantity: (effect.quantity ?? 1) * count })) : [];

export type Role = { role: string; count: number; dps: number; volley: number };

/** In the order in which they come. Without the ships that are not calculated. */
export function roles(fleet: Fleet, ships: Ship[]): Role[] {
  const found = new Map<string, Role>();
  fleet.ships.forEach((one, i) => {
    if (!one) return;
    const { role, count } = ships[i]!;
    const sum = found.get(role) ?? { role, count: 0, dps: 0, volley: 0 };
    sum.count += count;
    sum.dps += one.stats.dps.total * count;
    sum.volley += one.stats.volley.total * count;
    found.set(role, sum);
  });
  return [...found.values()];
}

function isCapital({ fit, calc }: { fit: Fit; calc: Calculation }, typeId: number): boolean {
  const index = fit.items.findIndex(({ type_id, slot }) => type_id === typeId && slot.type !== 'cargo');
  return index >= 0 && CAPITAL_REPAIR_SKILLS.includes(attr(calc.items[index]!, FITTING_ATTR.requiredSkill1));
}

function spanOf(values: { ship: number; value: number; count: number }[]): Span {
  if (values.length === 0) return { min: 0, median: 0, max: 0, minShip: -1, maxShip: -1 };
  const sorted = values.toSorted((a, b) => a.value - b.value);
  const count = sorted.reduce((sum, one) => sum + one.count, 0);
  /** Of the ships in a row, counted from 0. */
  const at = (place: number) => sorted.find(({ count }) => (place -= count) < 0)!.value;
  const [first, last] = [sorted[0]!, sorted.at(-1)!];
  return { min: first.value, median: (at(Math.floor((count - 1) / 2)) + at(Math.floor(count / 2))) / 2, max: last.value, minShip: first.ship, maxShip: last.ship };
}

/** Of each buff only the strongest counts, as the engine does it. */
function boostsOf(alone: ({ fit: Fit; calc: Calculation } | null)[]): Boost[] {
  const boosts = alone.flatMap((one, from) =>
    (one?.calc.items ?? []).flatMap((item, i): Boost[] => {
      if (!isRunning(item)) return [];
      const { type_id, charge } = one!.fit.items[i]!;
      return BUFFS.flatMap(([buff, strength]) => {
        const [id, value] = [attr(item, buff), attr(item, strength)];
        return id > 0 && value !== 0 ? [{ id, typeId: charge?.type_id ?? type_id, value, from, radius: attr(item, ATTR.maxRange), lostTo: null }] : [];
      });
    }),
  );
  const best = new Map<number, Boost>();
  for (const boost of boosts) if (Math.abs(boost.value) > Math.abs(best.get(boost.id)?.value ?? 0)) best.set(boost.id, boost);
  return boosts.map((boost) => (best.get(boost.id) === boost ? boost : { ...boost, lostTo: best.get(boost.id)!.from }));
}
