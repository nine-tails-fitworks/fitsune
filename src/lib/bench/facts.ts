import type { Sde, SdeType } from '@eveshipfit/sde-loader';
import { tag } from '../i18n.ts';
import { ATTR, FITTING_ATTR } from '../sim/attributes.ts';
import { baseOf } from '../sim/abyss.ts';
import { calculateFit, type Calculation, type Fit, type ItemResult } from '../sim/engine.ts';
import { burnOut, isHot, rackOf, type Burn } from '../sim/heat.ts';
import { attr, chargesOf, cycleOf, mapDamage, weaponDamage, type Damage } from '../sim/stats.ts';
import { missileRange } from '../sim/target.ts';
import { chargeOf, type Charge } from './charge.ts';
import { CHARGE_GROUPS, runs, setState } from './edit.ts';
import { number, percentSign, withMinus } from './format.ts';
import { LATER_TEXTS } from './latertexts.ts';
import { DAMAGE, damageText, TEXTS } from './texts.ts';

/** With `charge` the value is how many of it there are, or nothing. `room`: how many lines are kept for a value that comes later. */
export type Fact = { label: string; value: string; charge?: Charge; room?: 2 | 3 };

/** More lines about what a module gives are for the page of the item in the game. */
const MOST = 4;
const PROPULSION = 46;
const NEEDED = { capacitor: 6, shieldBonus: 68, falloffEffectiveness: 2044, buffDuration: 2535 };
/** The four effects of a command burst, with the charge that is loaded. */
const BUFFS = [2469, 2471, 2473, 2537];

/** Attributes that say the same for EM, thermal, kinetic and explosive. */
const TYPED: [label: () => string, ids: number[]][] = [
  [() => LATER_TEXTS.facts.resist.shield, [271, 274, 273, 272]],
  [() => LATER_TEXTS.facts.resist.armor, [267, 270, 269, 268]],
  [() => LATER_TEXTS.facts.resist.hull, [974, 977, 976, 975]],
  [() => LATER_TEXTS.facts.resist.all, [984, 987, 986, 985]],
  [() => LATER_TEXTS.facts.damage, [114, 118, 117, 116]],
];
/** The same for the four kinds of sensors. */
const SENSORS: [label: () => string, ids: number[]][] = [
  [() => LATER_TEXTS.facts.jam, [238, 239, 240, 241]],
  [() => LATER_TEXTS.facts.sensors, [1027, 1028, 1029, 1030]],
];
/** What the lines above or the rest of the slot say already, and what is about fitting and not about flying. */
const SAID = new Set<number>([
  4, 6, 9, 30, 50, 51, 54, 73, 158, 160, 161, 162, 182, 183, 184, 277, 278, 279, 422, 633, 669, 763, 978, 1014, 1153, 1544, 1547, 1692, 1795, 2044, 2431, 2535, 2788, 3115, 3255, 5949,
  38, 47, 56, 68, 77, 83, 84, 128, 567, 604, 605, 606, 609, 610, 796, 1138, 1886, 2796, 2797,
  ...[...TYPED, ...SENSORS].flatMap(([, ids]) => ids),
]);
/** The game data call it points. */
const TRANSFERRED = 90;
const GJ = 114;
/** Comes on top of what the pilot has. */
const DRONE_RANGE = 459;
/** Kinds of numbers that are no value to compare: types, groups, sizes, yes or no. */
const NO_VALUE = new Set([115, 116, 117, 137, 138, 140, 119]);

/**
 * What the module at `index` does with this ship, pilot and charge, for the overlay at its slot. All of it comes from the result
 * of the engine for this item. What the engine does not give is left out. `calc` belongs to `fit`.
 */
export function factsOf(fit: Fit, calc: Calculation, sde: Sde, index: number): Fact[] {
  const item = calc.items[index]!;
  // The game data leave out of a mutated type what the mutation changes.
  const type = baseOf(fit.items[index]!, sde);
  if (!type) return [];
  const { charge } = item;
  const active = runs(item.state);
  const isTurret = attr(item, ATTR.trackingSpeed) > 0;
  const isLauncher = !isTurret && attr(item, FITTING_ATTR.speed) > 0;
  const weapon = weaponDamage(fit, calc).find((one) => one.index === index);
  const dps = weapon?.dps ?? attr(item, ATTR.dps);
  const facts: Fact[] = [];
  const add = (label: string, value: string | false) => value && facts.push({ label, value });

  if (CHARGE_GROUPS.some((group) => type.attributes.has(group))) {
    facts.push(charge ? { label: LATER_TEXTS.facts.charge, value: countOf(item), charge: chargeOf(sde, fit.items[index]!.charge!.type_id) } : { label: LATER_TEXTS.facts.charge, value: TEXTS.board.noCharge });
  }
  const spooled = attr(item, ATTR.spoolMultiplier) > 1 ? `, ${LATER_TEXTS.facts.spooled}` : '';
  add('DPS', dps > 0 && `${number(dps, 1)} DPS${spooled}`);
  add('Alpha', !!weapon && weapon.volley > 0 && `${number(weapon.volley)} HP: ${damageText(mapDamage(weapon.byType, (share) => share * weapon.volley), 0)}`);
  const rate = attr(item, ATTR.shieldBoostRate) + attr(item, ATTR.armorRepairRate) + attr(item, ATTR.hullRepairRate);
  add(LATER_TEXTS.facts.repairs, rate > 0 && `${number(rate, 1)} HP/s, ${number((rate * cycleOf(item)) / 1000, rate < 1 ? 1 : 0)} HP ${LATER_TEXTS.facts.perCycle}${spooled}`);
  if (type.groupId === PROPULSION) add(LATER_TEXTS.facts.shipSpeed, active && `${number(attr(calc.ship, ATTR.maxVelocity))} m/s`);
  const mined = attr(item, FITTING_ATTR.miningAmount);
  if (mined > 0) add(LATER_TEXTS.facts.mines, `${cycleOf(item) > 0 ? `${number((mined * 1000) / cycleOf(item), 1)} m³/s, ` : ''}${number(mined)} m³ ${LATER_TEXTS.facts.perCycle}`);

  const buffs = [...new Set(BUFFS.map((id) => attr(item, id)).filter((value) => value !== 0))];
  if (charge && item.attributes.has(BUFFS[0]!)) add(LATER_TEXTS.facts.strength, buffs.length > 0 && buffs.map((value) => signed(value, percentSign())).join(', '));
  // Scripts change the module itself, so what they give is in here already.
  if (!isTurret && !isLauncher) facts.push(...given(item, type, sde));
  // An ancillary shield booster uses up the charge of a capacitor booster and gives nothing.
  add(LATER_TEXTS.facts.gives, !item.attributes.has(NEEDED.shieldBonus) && attr(charge, FITTING_ATTR.capacitorBonus) > 0 && `${number(attr(charge, FITTING_ATTR.capacitorBonus))} GJ`);

  const missile = charge && attr(charge, ATTR.explosionDelay) > 0 ? charge : undefined;
  const range = attr(item, ATTR.maxRange);
  if (missile) add(LATER_TEXTS.facts.range, attr(missile, ATTR.maxVelocity) > 0 && km(missileRange(missile)));
  else add(isTurret ? 'Optimal' : LATER_TEXTS.facts.range, range > 0 && km(range));
  const falloff = attr(item, ATTR.falloff) || attr(item, NEEDED.falloffEffectiveness);
  add('Falloff', falloff >= 50 && km(falloff));
  add('Tracking', isTurret && number(attr(item, ATTR.trackingSpeed), 2));
  const blast = missile ?? (attr(item, ATTR.aoeCloudSize) > 0 ? item : undefined);
  add(LATER_TEXTS.facts.blastRadius, attr(blast, ATTR.aoeCloudSize) > 0 && `${number(attr(blast, ATTR.aoeCloudSize))} m`);
  add(LATER_TEXTS.facts.blastSpeed, attr(blast, ATTR.aoeVelocity) > 0 && `${number(attr(blast, ATTR.aoeVelocity))} m/s`);

  const lasts = attr(item, NEEDED.buffDuration);
  const pause = attr(item, FITTING_ATTR.moduleReactivationDelay);
  const rests = pause > 0 ? `, ${LATER_TEXTS.facts.pause(seconds(pause))}` : '';
  // The cycle has the pause in it, but the engine does not give every module one.
  const works = attr(item, ATTR.cycleTime) > 0 ? attr(item, ATTR.cycleTime) - pause : cycleOf(item);
  if (lasts > 0) add(LATER_TEXTS.facts.lasts, seconds(lasts) + rests);
  else if (rests && works > 0) add(LATER_TEXTS.facts.duration, seconds(works) + rests);
  else add(LATER_TEXTS.facts.cycle, cycleOf(item) > 0 && seconds(cycleOf(item)));
  const [need, use] = [attr(item, NEEDED.capacitor), attr(item, ATTR.capacitorUse)];
  add(LATER_TEXTS.facts.capacitor, need > 0 && `${number(need, need < 10 ? 1 : 0)} GJ ${LATER_TEXTS.facts.perCycle}${use >= 0.05 ? `, ${number(use, 1)} GJ/s` : ''}`);

  const needs = [
    attr(item, FITTING_ATTR.cpu) > 0 && `${number(attr(item, FITTING_ATTR.cpu), 1)} tf CPU`,
    attr(item, FITTING_ATTR.power) > 0 && `${number(attr(item, FITTING_ATTR.power), 1)} MW`,
    attr(item, FITTING_ATTR.upgradeCost) > 0 && `${number(attr(item, FITTING_ATTR.upgradeCost))} ${TEXTS.numbers.points} ${TEXTS.board.resources.calibration}`,
  ].filter(Boolean);
  add(LATER_TEXTS.facts.needs, needs.length > 0 && needs.join(' · '));
  return facts;
}

/** `lines` stand there from the start, with their values as soon as all `steps` are done. */
export type Heat = { lines: Fact[]; steps: Generator<undefined, Fact[]> | null };
const heats = new WeakMap<Calculation, Map<number, Heat>>();

/** How long a module lasts in the heat of now, and with its own when it could be overheated. Worked out once for each `calc`, and only by `workOn`. */
export function heatOf(fit: Fit, calc: Calculation, index: number): Heat {
  const known = heats.get(calc) ?? new Map<number, Heat>();
  heats.set(calc, known);
  const there = known.get(index);
  if (there) return there;
  const item = calc.items[index]!;
  const { now, then, beside } = LATER_TEXTS.facts.heat;
  const could = item.state !== 'overload' && item.max_state === 'overload' && isHot({ ...item, state: 'overload' });
  const labels = isHot(item) ? [now] : [...(rackOf(fit, calc, index) ? [beside] : []), ...(could ? [then] : [])];
  const heat: Heat = { lines: labels.map((label) => ({ label, value: LATER_TEXTS.facts.heatWaits, room: label === beside ? 3 : 2 })), steps: labels.length > 0 ? stepsOf(fit, calc, index) : null };
  known.set(index, heat);
  return heat;
}

/** Goes on for about so many milliseconds. True when it is done, or was before. */
export function workOn(heat: Heat, milliseconds: number): boolean {
  const end = performance.now() + milliseconds;
  while (heat.steps && performance.now() < end) {
    const { done, value } = heat.steps.next();
    if (done) [heat.lines, heat.steps] = [value, null];
  }
  return !heat.steps;
}

function* stepsOf(fit: Fit, calc: Calculation, index: number): Generator<undefined, Fact[]> {
  const item = calc.items[index]!;
  const now = yield* burnOut(fit, calc, index);
  if (isHot(item)) return now ? [{ label: LATER_TEXTS.facts.heat.now, value: lasting(now, cycleOf(item)), room: 2 }] : [];
  const facts: Fact[] = now ? [{ label: LATER_TEXTS.facts.heat.beside, value: besideText(now), room: 3 }] : [];
  if (item.state === 'overload' || item.max_state !== 'overload') return facts;
  yield;
  // Overheated many modules have a shorter cycle.
  const hot = setState(fit, [index], 'overload');
  const then = calculateFit(hot);
  yield;
  const span = isHot(then.items[index]!) ? yield* burnOut(hot, then, index) : null;
  return span ? [...facts, { label: LATER_TEXTS.facts.heat.then, value: lasting(span, cycleOf(then.items[index])), room: 2 }] : facts;
}

/** What burns out beside it does not heat any more, so it often outlasts that. */
function besideText({ share, from, to, mostly }: Burn): string {
  if (from === null) return LATER_TEXTS.facts.outlasts;
  return share < 0.9 ? LATER_TEXTS.facts.burnsSometimes(Math.round(share * 10), timeOf(mostly!, mostly)) : LATER_TEXTS.facts.burnsAfter(LATER_TEXTS.facts.about(timeOf(from, to)));
}
/** `cycle` is in milliseconds. */
function lasting({ from, to }: Burn, cycle: number): string {
  if (from === null) return LATER_TEXTS.facts.overAnHour;
  const cycles = (end: number) => Math.floor((end * 1000) / cycle + 1e-6);
  return `${LATER_TEXTS.facts.about(range(cycles(from), to && cycles(to), LATER_TEXTS.facts.cycles(cycles(to ?? from))))} (${timeOf(from, to)})`;
}
function timeOf(from: number, to: number | null): string {
  return from < 300 ? range(from, to, 's') : range(from / 60, to && to / 60, 'min');
}
const range = (from: number, to: number | null, unit: string) => (to === null ? LATER_TEXTS.facts.orMore(number(from), unit) : LATER_TEXTS.facts.span(number(from), number(to), unit));

/** As many as a full magazine has. */
function countOf(item: ItemResult): string {
  const count = chargesOf(item);
  return count > 0 ? `${number(count)} ×` : '';
}

/** The attributes the game shows for the type, those we have a word for first. */
function given(item: ItemResult, type: SdeType, sde: Sde): Fact[] {
  const names = new Map(LATER_TEXTS.facts.attributes);
  const quartets = [...TYPED, ...SENSORS].flatMap(([label, ids], i): Fact[] => {
    const isSensor = i >= TYPED.length;
    const [first] = ids as [number];
    const shown = ids.map((id) => {
      const value = item.attributes.get(id)?.value;
      if (value === undefined) return 0;
      // Resonances say what comes through, and the bonus of a hardener is what it takes away from that.
      return first === 114 || isSensor ? value : first === 984 ? -value : (1 - value) * 100;
    });
    if (shown.every((value) => Math.abs(value) < 0.05)) return [];
    const unit = first === 114 ? ' HP' : first === 238 ? LATER_TEXTS.facts.points : percentSign();
    const kinds = isSensor ? LATER_TEXTS.facts.sensorKinds : Object.values(DAMAGE);
    const same = shown.every((value) => Math.abs(value - shown[0]!) < 0.05);
    return [{ label: label(), value: same ? (first === 1027 ? signed(shown[0]!, unit) : short(shown[0]!) + unit) : shown.flatMap((value, j) => (Math.abs(value) < 0.05 ? [] : [`${kinds[j]} ${short(value)}`])).join(' · ') + unit }];
  });
  const others = [...type.attributes.keys()].filter((id) => !names.has(id)).sort((a, b) => a - b);
  const lines = [...names.keys(), ...others].flatMap((id): Fact[] => {
    const attribute = sde.attribute(id);
    if (!type.attributes.has(id) || SAID.has(id) || !attribute?.published || !attribute.displayName || NO_VALUE.has(attribute.unitId)) return [];
    // How it bears heat, and what somebody has to know for that.
    if (/heat|overload|thermodynamics|canFit|disallow/i.test(attribute.name)) return [];
    const value = inUnit(attr(item, id), id === TRANSFERRED ? GJ : attribute.unitId);
    return value === null ? [] : [{ label: names.get(id) ?? attribute.displayName, value: id === DRONE_RANGE ? `+${value}` : value }];
  });
  return [...new Map([...quartets, ...lines].reverse().map((fact) => [fact.label, fact])).values()].reverse().slice(0, MOST);
}

/** Units of the game data, by their number there. Null for a value that changes nothing. */
function inUnit(value: number, unit: number): string | null {
  const percent = (change: number) => (Math.abs(change) < 0.05 ? null : signed(change, percentSign()));
  // What cannot be more than nothing, or is not there for this item.
  if (unit === 104 && value === 0) return null;
  if (unit === 109) return percent((value - 1) * 100);
  if (unit === 111 || unit === 108) return percent((1 - value) * 100);
  if (unit === 127) return percent(value * 100);
  if (unit === 105 || unit === 121 || unit === 124) return percent(value);
  if (unit === 104) return Math.abs(value - 1) < 0.0005 ? null : `× ${short(value)}`;
  if (Math.abs(value) < 0.005) return null;
  if (unit === 101) return seconds(value);
  if (unit === 3) return `${short(value)} s`;
  if (unit === 139) return signed(value, '');
  if (unit === 1) return value >= 1000 ? km(value) : signed(value, ' m');
  if (unit === 113) return signed(value, ' HP');
  const name = { 2: ' kg', 9: ' m³', 10: ' m/s', 11: ' m/s', 102: ' mm', 106: ' tf', 107: ' MW', 114: ' GJ', 120: ` ${TEXTS.numbers.points}`, 125: ' N', 128: ' Mbit/s' }[unit];
  return short(value) + (name ?? '');
}

const km = (metres: number) => `${number(metres / 1000, 1)} km`;
const seconds = (milliseconds: number) => `${number(milliseconds / 1000, 1)} s`;
const short = (value: number) => withMinus(value.toLocaleString(tag(), { maximumFractionDigits: Math.abs(value) < 10 ? 2 : 1 }));
const signed = (value: number, unit: string) => withMinus(value.toLocaleString(tag(), { maximumFractionDigits: 1, signDisplay: 'exceptZero' })) + unit;
