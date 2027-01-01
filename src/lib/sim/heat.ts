import { FITTING_ATTR, HEAT_ATTR } from './attributes.ts';
import type { Calculation, Fit, ItemResult } from './engine.ts';
import { attr, cycleOf } from './stats.ts';

// How long modules last while something in their rack is overheated. Formulas and sources are in docs/accuracy.md.

/** A module in a rack. Only an overheated one has a `cycle`, in seconds. `heats` is its `heatAbsorbtionRateModifier`, `damage` that of one hit. */
export type Heated = { slot: number; hp: number; hot?: { cycle: number; heats: number; damage: number } };
export type Rack = {
  /** The one that is looked at first, then all others that are overheated. */
  modules: Heated[];
  /** `heatGenerationMultiplier` of the ship. */
  multiplier: number;
  /** Modules that are online and slots with rigs, both of the whole ship. */
  online: number;
  slots: number;
  /** What is left of the chance one slot further. */
  attenuation: number;
};
/**
 * `share` of the cases in which it burns out within LONGEST. The others in seconds: `from` and `to` for 10 and 90 % of all cases, null when
 * it is less than that, and `mostly` after which nine of ten burn out of those that do.
 */
export type Burn = { share: number; from: number | null; to: number | null; mostly: number | null };

/** Nobody overheats longer without a repair. */
export const LONGEST = 3600;
const RACKS = { high: HEAT_ATTR.heatAttenuationHi, medium: HEAT_ATTR.heatAttenuationMed, low: HEAT_ATTR.heatAttenuationLow };
/** So often it is played through, or as often as so many throws allow. With fewer than FEWEST there is no answer: that needs invented values. */
const RUNS = 2000;
const THROWS = 2_000_000;
const FEWEST = 100;
/** After so many throws somebody else may have a turn: well below a millisecond. */
const PART = 5000;

/** Heat of a rack that was cold, 0..1. `rate` is the multiplier of the ship times the sum of `heats`. */
export const heatAt = (rate: number, seconds: number) => 1 - Math.exp(-seconds * rate);

/** That one cycle of an overheated module hits the one so many slots further. */
export const hitChance = (heat: number, { online, slots, attenuation }: Pick<Rack, 'online' | 'slots' | 'attenuation'>, distance: number) =>
  // A fit can have more modules than slots.
  heat * Math.min(1, online / Math.max(1, slots)) * attenuation ** distance;

/** Always the same numbers (mulberry32), so that the same fit always says the same. */
function thrower() {
  let state = 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** When the first module of the rack burns out. One that has burned out before neither heats nor hits any more, and is offline. Null when it cannot be told. In many small steps, because all of them take up to 60 ms. */
export function* burnSpan(rack: Rack): Generator<undefined, Burn | null> {
  const { modules, multiplier } = rack;
  // A value that is missing must not look like a module that lasts.
  const values = [multiplier, rack.online, rack.slots, ...modules.flatMap(({ hp, hot }) => [hp, ...(hot ? Object.values(hot) : [])])];
  // The attenuation is 0 where a rack has only one slot.
  if (!values.every((value) => value > 0 && value < Infinity) || !(rack.attenuation >= 0)) return null;
  const random = thrower();
  const near = modules.map((from) => modules.map((to) => hitChance(1, { ...rack, online: 1, slots: 1 }, Math.abs(from.slot - to.slot))));
  const ends: number[] = [];
  let throws = 0;
  let turn = PART;
  while (ends.length < RUNS && throws < THROWS) {
    const left = modules.map(({ hp }) => hp);
    const cycles = modules.map(() => 1);
    let [online, seconds, heat, end] = [rack.online, 0, 0, Infinity];
    while (throws < THROWS) {
      let next = -1;
      let at = LONGEST;
      let heats = 0;
      // Plain loops, because this runs a million times.
      for (let i = 0; i < modules.length; i++) {
        const { hot } = modules[i]!;
        if (!hot || left[i]! <= 0) continue;
        heats += hot.heats;
        if (cycles[i]! * hot.cycle <= at) [next, at] = [i, cycles[i]! * hot.cycle];
      }
      if (next < 0) break;
      if (throws >= turn) {
        turn = throws + PART;
        yield;
      }
      cycles[next]!++;
      // The heat goes on from where it is, slower when fewer heat.
      heat += (at - seconds) * multiplier * heats;
      seconds = at;
      const chance = hitChance(heatAt(1, heat), { online, slots: rack.slots, attenuation: 1 }, 0);
      throws += modules.length;
      const { damage } = modules[next]!.hot!;
      for (let i = 0; i < modules.length; i++) {
        if (left[i]! <= 0 || random() >= chance * near[next]![i]!) continue;
        left[i]! -= damage;
        // The engine gives damage with noise.
        if (left[i]! < 1e-4) [left[i], online] = [0, online - 1];
      }
      if (left[0]! <= 0) {
        end = seconds;
        break;
      }
    }
    if (throws < THROWS) ends.push(end);
  }
  if (ends.length < FEWEST) return null;
  ends.sort((a, b) => a - b);
  const burnt = ends.filter((end) => end < Infinity).length;
  const after = (count: number) => {
    const end = ends[Math.max(0, Math.ceil(count) - 1)]!;
    return end === Infinity ? null : end;
  };
  return { share: burnt / ends.length, from: after(ends.length * 0.1), to: after(ends.length * 0.9), mostly: after(burnt * 0.1) };
}

/** Overheated and at work: a weapon without ammunition does not shoot. */
export const isHot = (item: ItemResult) =>
  item.state === 'overload' && (item.charge !== undefined || attr(item, FITTING_ATTR.speed) === 0 || attr(item, FITTING_ATTR.chargeGroup1) === 0);

/** The module at `index` and what heats it. Null when nothing in its rack is overheated, or it is in none. `calc` belongs to `fit`. */
export function rackOf(fit: Fit, calc: Calculation, index: number): Rack | null {
  const { slot } = fit.items[index]!;
  if (slot.type !== 'high' && slot.type !== 'medium' && slot.type !== 'low') return null;
  const module = (i: number): Heated => {
    const [item, { slot }] = [calc.items[i]!, fit.items[i]!];
    const hot = { cycle: cycleOf(item) / 1000, heats: attr(item, HEAT_ATTR.heatAbsorbtionRateModifier), damage: attr(item, HEAT_ATTR.heatDamage) };
    return { slot: 'index' in slot ? slot.index : 0, hp: attr(item, HEAT_ATTR.hp), ...(isHot(item) ? { hot } : {}) };
  };
  const others = fit.items.flatMap((item, i) => (i !== index && item.slot.type === slot.type ? [module(i)] : []));
  const modules = [module(index), ...others.filter(({ hot }) => hot)];
  if (!modules.some(({ hot }) => hot)) return null;
  return {
    modules,
    multiplier: attr(calc.ship, HEAT_ATTR.heatGenerationMultiplier),
    online: fit.items.filter((item, i) => item.slot.type in RACKS && calc.items[i]!.state !== 'offline').length,
    slots: [FITTING_ATTR.hiSlots, FITTING_ATTR.medSlots, FITTING_ATTR.lowSlots, FITTING_ATTR.rigSlots].reduce((sum, id) => sum + attr(calc.ship, id), 0),
    attenuation: attr(calc.ship, RACKS[slot.type]),
  };
}

/** When the module at `index` burns out, whether it is overheated itself or not. Null when nothing heats it, or it cannot be told. */
export function* burnOut(fit: Fit, calc: Calculation, index: number): Generator<undefined, Burn | null> {
  const rack = rackOf(fit, calc, index);
  return rack && (yield* burnSpan(rack));
}
