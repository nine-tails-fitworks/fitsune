// Damage against a target as a snapshot, at one distance and one transversal speed.
import { texts } from '../i18n.ts';
import { missileDamageFactor, turretDamageFactor, turretHitChance } from './application.ts';
import { ATTR } from './attributes.ts';
import type { Calculation, Fit, ItemResult } from './engine.ts';
import { attr, weaponDamage, type Damage, type FitStats, type WeaponDamage } from './stats.ts';

export type TargetProfile = {
  name: string;
  signature: number;
  speed: number;
  radius: number;
  /** 0..1 */
  resist: Damage;
  /** How fast attacker and target pass each other sideways, in m/s. Without it the target flies across at its full speed. */
  transversal?: number;
};

export type DpsPoint = { distance: number; dps: number };

/** rad/s, as in the overview of the game: its distance runs from hull to hull, this from centre to centre. */
export const angularSpeed = (calc: Calculation, target: TargetProfile, distance: number) =>
  (target.transversal ?? target.speed) / Math.max(1, distance + attr(calc.ship, ATTR.radius) + target.radius);

const noResist = { em: 0, thermal: 0, kinetic: 0, explosive: 0 };
const NAMES = texts({
  de: {
    frigate: 'Fregatte, steht', frigateAb: 'Fregatte mit Afterburner', cruiser: 'Kreuzer, steht', cruiserAb: 'Kreuzer mit Afterburner',
    battleship: 'Schlachtschiff, steht', battleshipAb: 'Schlachtschiff mit Afterburner',
  },
  en: {
    frigate: 'Frigate, not moving', frigateAb: 'Frigate with afterburner', cruiser: 'Cruiser, not moving', cruiserAb: 'Cruiser with afterburner',
    battleship: 'Battleship, not moving', battleshipAb: 'Battleship with afterburner',
  },
});
const profile = (key: keyof typeof NAMES, signature: number, radius: number, speed: number): TargetProfile => ({
  get name() {
    return NAMES[key];
  },
  signature,
  radius,
  speed,
  resist: noResist,
});

export const TARGETS = {
  frigate: profile('frigate', 40, 40, 0),
  frigateAb: profile('frigateAb', 40, 40, 1000),
  cruiser: profile('cruiser', 130, 150, 0),
  cruiserAb: profile('cruiserAb', 130, 150, 500),
  battleship: profile('battleship', 420, 300, 0),
  battleshipAb: profile('battleshipAb', 420, 300, 250),
} satisfies Record<string, TargetProfile>;

export function targetFromFit(stats: FitStats, calc: Calculation, layer: 'shield' | 'armor' | 'hull'): TargetProfile {
  return {
    name: 'Fit',
    signature: stats.signature,
    speed: stats.speed,
    radius: attr(calc.ship, ATTR.radius),
    resist: stats[layer].resist,
  };
}

export function dpsAgainst(fit: Fit, calc: Calculation, target: TargetProfile, distance: number): number {
  return damageAgainst(fit, calc, target, distance).dps;
}

/** What arrives, misses and resistances counted. With `indexes` only of these items of the fit. */
export function damageAgainst(
  fit: Fit,
  calc: Calculation,
  target: TargetProfile,
  distance: number,
  indexes?: number[],
): { dps: number; volley: number } {
  return arriving(usableWeapons(fit, calc).filter(({ index }) => !indexes || indexes.includes(index)), calc, target, distance);
}

/** The distance to which showing the damage of this fit is worth it, 0 without weapons. The lock range can be shorter. */
export function reachOf(fit: Fit, calc: Calculation): number {
  return longest(usableWeapons(fit, calc));
}

/** Goes as far as the weapons reach, or to `span` if that is further, but never beyond the lock range. */
export function dpsCurve(
  fit: Fit,
  calc: Calculation,
  target: TargetProfile,
  points = 100,
  span = 0,
): {
  points: DpsPoint[];
  best: DpsPoint;
  notCalculated: number[];
  dronesEstimated: boolean;
  lockLimited: boolean;
  /** Something on board hits by the transversal. */
  turrets: boolean;
  /** Something on board hits by the speed and the signature of the target. */
  missiles: boolean;
} {
  const weapons = usableWeapons(fit, calc);
  const lockRange = attr(calc.ship, ATTR.maxTargetRange);
  const reach = Math.max(longest(weapons), span);
  const end = reach > 0 ? Math.min(reach, lockRange) : lockRange;
  const curve = Array.from({ length: points }, (_, i) => {
    const distance = (end * i) / Math.max(1, points - 1);
    return { distance, dps: arriving(weapons, calc, target, distance).dps };
  });
  const usable = new Set(weapons.map((w) => w.index));
  return {
    points: curve,
    best: curve.reduce((best, point) => (point.dps > best.dps ? point : best)),
    notCalculated: calc.items.flatMap((item, index) => (dealsDamage(item) && !usable.has(index) ? [index] : [])),
    dronesEstimated: weapons.some((w) => w.estimated),
    lockLimited: reach > lockRange,
    turrets: weapons.some((w) => w.by === 'transversal'),
    missiles: weapons.some((w) => w.by === 'speed'),
  };
}

/** The same at one distance, for a transversal speed from 0 to `most`. */
export function transversalCurve(fit: Fit, calc: Calculation, target: TargetProfile, distance: number, most: number, points = 100): { transversal: number; dps: number }[] {
  const weapons = usableWeapons(fit, calc);
  return Array.from({ length: points }, (_, i) => {
    const transversal = (most * i) / (points - 1);
    return { transversal, dps: arriving(weapons, calc, { ...target, transversal }, distance).dps };
  });
}

type Weapon = WeaponDamage & {
  /** Distance beyond which the damage is not worth showing. */
  reach: number;
  estimated: boolean;
  /** What of the target's flight decides how well it hits. Null for drones that fly to the target. */
  by: 'transversal' | 'speed' | null;
  /** Share of the paper damage that arrives, before resistances. */
  factor: (target: TargetProfile, distance: number) => number;
};

const longest = (weapons: Weapon[]) => Math.max(0, ...weapons.map((w) => w.reach)) * 1.1;

function arriving(weapons: Weapon[], calc: Calculation, target: TargetProfile, distance: number): { dps: number; volley: number } {
  const total = { dps: 0, volley: 0 };
  if (distance > attr(calc.ship, ATTR.maxTargetRange)) return total;
  for (const w of weapons) {
    const { em, thermal, kinetic, explosive } = w.byType;
    const { resist } = target;
    const passed =
      em * (1 - resist.em) +
      thermal * (1 - resist.thermal) +
      kinetic * (1 - resist.kinetic) +
      explosive * (1 - resist.explosive);
    const share = passed * w.factor(target, distance);
    total.dps += w.dps * share;
    total.volley += w.volley * share;
  }
  return total;
}

function usableWeapons(fit: Fit, calc: Calculation): Weapon[] {
  const droneRange = attr(calc.character, ATTR.droneControlDistance);

  return weaponDamage(fit, calc).flatMap((weapon): Weapon[] => {
    const item = calc.items[weapon.index]!;
    const isDrone = fit.items[weapon.index]!.slot.type === 'drone_bay';
    if (isDrone && attr(item, ATTR.trackingSpeed) > 0) {
      const mobile = attr(item, ATTR.maxVelocity) > 1; // sentries have 0.00001 m/s in the SDE
      const factor = mobile ? mobileDroneFactor(item) : turretFactor(item, calc);
      return [
        {
          ...weapon,
          reach: mobile ? droneRange : Math.min(droneRange, turretReach(item)),
          estimated: mobile,
          by: mobile ? null : 'transversal',
          factor: (target, distance) => (distance > droneRange ? 0 : factor(target, distance)),
        },
      ];
    }
    // Bombs have an explosion radius too, but no reduction factor. They fly a fixed distance, so they are not calculated.
    if (attr(item.charge, ATTR.aoeDamageReductionFactor) > 0) {
      const range = missileRange(item.charge!);
      return [{ ...weapon, reach: range, estimated: false, by: 'speed', factor: explosionFactor(item.charge!, range) }];
    }
    if (attr(item, ATTR.aoeCloudSize) > 0 && attr(item, ATTR.maxRange) > 0) {
      const range = attr(item, ATTR.maxRange); // Vorton projectors apply like missiles, but instantly
      return [{ ...weapon, reach: range, estimated: false, by: 'speed', factor: explosionFactor(item, range) }];
    }
    if (attr(item, ATTR.trackingSpeed) > 0) {
      return [{ ...weapon, reach: turretReach(item), estimated: false, by: 'transversal', factor: turretFactor(item, calc) }];
    }
    return [];
  });
}

// shortcut: ignores missile acceleration, add when the curve is compared in-game
export const missileRange = (missile: ItemResult) => (attr(missile, ATTR.maxVelocity) * attr(missile, ATTR.explosionDelay)) / 1000;

const turretReach = (item: ItemResult) => attr(item, ATTR.maxRange) + 2 * attr(item, ATTR.falloff);

function hitFactor(item: ItemResult, target: TargetProfile, distance: number, angular: number): number {
  return turretDamageFactor(
    turretHitChance({
      angular,
      tracking: attr(item, ATTR.trackingSpeed),
      turretSignature: attr(item, ATTR.optimalSigRadius),
      targetSignature: target.signature,
      distance,
      optimal: attr(item, ATTR.maxRange),
      falloff: attr(item, ATTR.falloff),
    }),
  );
}

function turretFactor(item: ItemResult, calc: Calculation) {
  return (target: TargetProfile, distance: number) => hitFactor(item, target, distance, angularSpeed(calc, target, distance));
}

/** Estimate: the drone orbits the target at its optimal range. Flight time to the target is not counted. */
function mobileDroneFactor(item: ItemResult) {
  return (target: TargetProfile) => {
    if (attr(item, ATTR.maxVelocity) < target.speed) return 0;
    const optimal = attr(item, ATTR.maxRange);
    const angular = attr(item, ATTR.entityCruiseSpeed) / Math.max(1, optimal + target.radius);
    return hitFactor(item, target, optimal, angular);
  };
}

function explosionFactor(source: ItemResult, range: number) {
  return (target: TargetProfile, distance: number) =>
    distance > range
      ? 0
      : missileDamageFactor({
          targetSignature: target.signature,
          targetSpeed: target.speed,
          explosionRadius: attr(source, ATTR.aoeCloudSize),
          explosionVelocity: attr(source, ATTR.aoeVelocity),
          reductionFactor: attr(source, ATTR.aoeDamageReductionFactor),
        });
}

const dealsDamage = (item: ItemResult) => attr(item, ATTR.dps) > 0 || attr(item, ATTR.fighterDps) > 0;
