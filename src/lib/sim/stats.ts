import { ATTR, FITTING_ATTR } from './attributes.ts';
import { calculateFit, type Calculation, type Fit, type ItemResult, type Violation } from './engine.ts';

export type Damage = { em: number; thermal: number; kinetic: number; explosive: number };
/** `resist` is 0..1: 0.64 means 64 %. */
export type Layer = { hp: number; ehp: number; resist: Damage };
/** HP per second. */
export type Repair = { raw: number; effective: number };
export type Load = { used: number; total: number };
export type MissingSkill = { typeId: number; required: number; level: number };
/** Damage of one item of the fit, all drones of a stack together. The parts of `byType` add up to 1. */
export type WeaponDamage = { index: number; dps: number; volley: number; byType: Damage };

export type FitStats = {
  /** `untyped` is damage the engine gives no types for: fighters and breacher pods. */
  dps: { total: number; withReload: number; drones: number; untyped: number; byType: Damage };
  volley: { total: number; byType: Damage };
  shield: Layer;
  armor: Layer;
  hull: Layer;
  ehp: number;
  repair: { shieldBoost: Repair; armor: Repair; hull: Repair; shieldPassive: Repair };
  /** With the pauses of ancillary modules, which reload after `seconds`. Null without a loaded one. */
  repairWithReload: Record<'shieldBoost' | 'armor', (Repair & { seconds: number }) | null>;
  capacitor: {
    capacity: number;
    stable: boolean;
    stablePercent: number | null;
    lastsSeconds: number | null;
    peakDelta: number;
    /** The same as a part of what it gives back at best. */
    peakShare: number;
  };
  speed: number;
  alignTime: number;
  /** In kg. */
  mass: number;
  inertia: number;
  /** In AU/s. */
  warpSpeed: number;
  signature: number;
  targeting: { range: number; scanResolution: number; maxTargets: number; sensorStrength: number };
  /** `most` is what the pilot can control. */
  drones: { active: number; most: number; range: number };
  /** In m³ per second, without the rare large yields. */
  mining: number;
  /** HP per second for others. */
  remote: { shield: number; armor: number; hull: number };
  resources: { cpu: Load; powergrid: Load; calibration: Load; droneBay: Load; droneBandwidth: Load };
  /** Broken fitting rules, without missing skills. */
  violations: Violation[];
  missingSkills: MissingSkill[];
};

export function computeStats(fit: Fit): FitStats {
  return statsFrom(fit, calculateFit(fit, { validate: true }));
}

/** `calc` needs the `validate` option, otherwise violations and missing skills stay empty. */
export function statsFrom(fit: Fit, calc: Calculation): FitStats {
  const ship = (id: number) => attr(calc.ship, id);
  // A missing resonance means that all damage passes.
  const resist = (id: number) => 1 - (calc.ship.attributes.get(id)?.value ?? 1);
  const weapons = weaponDamage(fit, calc);
  const volley = weapons.reduce((total, w) => total + w.volley, 0);
  const typedDps = weapons.reduce((total, w) => total + w.dps, 0);
  const lasts = ship(ATTR.capacitorDepletesIn);
  const stable = lasts < 0;
  const running = calc.items.flatMap((item, index) =>
    item.state === 'active' || item.state === 'overload' ? [{ item, index, quantity: fit.items[index]?.slot.type === 'drone_bay' ? (fit.items[index].quantity ?? 1) : 1 }] : [],
  );
  const sumOf = (rate: (one: (typeof running)[number]) => number) => running.reduce((sum, one) => sum + rate(one) * one.quantity, 0);

  return {
    dps: {
      total: ship(ATTR.dps),
      withReload: ship(ATTR.dpsWithReload),
      drones: ship(ATTR.droneDps),
      untyped: Math.max(0, ship(ATTR.dps) - typedDps),
      byType: sumByType(weapons, (w) => w.dps),
    },
    volley: { total: volley, byType: sumByType(weapons, (w) => w.volley) },
    shield: {
      hp: ship(ATTR.shieldCapacity),
      ehp: ship(ATTR.shieldEhp),
      resist: {
        em: resist(ATTR.shieldEmDamageResonance),
        thermal: resist(ATTR.shieldThermalDamageResonance),
        kinetic: resist(ATTR.shieldKineticDamageResonance),
        explosive: resist(ATTR.shieldExplosiveDamageResonance),
      },
    },
    armor: {
      hp: ship(ATTR.armorHP),
      ehp: ship(ATTR.armorEhp),
      resist: {
        em: resist(ATTR.armorEmDamageResonance),
        thermal: resist(ATTR.armorThermalDamageResonance),
        kinetic: resist(ATTR.armorKineticDamageResonance),
        explosive: resist(ATTR.armorExplosiveDamageResonance),
      },
    },
    hull: {
      hp: ship(ATTR.hp),
      ehp: ship(ATTR.hullEhp),
      resist: {
        em: resist(ATTR.emDamageResonance),
        thermal: resist(ATTR.thermalDamageResonance),
        kinetic: resist(ATTR.kineticDamageResonance),
        explosive: resist(ATTR.explosiveDamageResonance),
      },
    },
    ehp: ship(ATTR.ehp),
    repair: {
      shieldBoost: { raw: ship(ATTR.shieldBoostRate), effective: ship(ATTR.shieldEffectiveBoostRate) },
      armor: { raw: ship(ATTR.armorRepairRate), effective: ship(ATTR.armorEffectiveRepairRate) },
      hull: { raw: ship(ATTR.hullRepairRate), effective: ship(ATTR.hullEffectiveRepairRate) },
      shieldPassive: {
        raw: ship(ATTR.passiveShieldRechargeRate),
        effective: ship(ATTR.passiveShieldEffectiveRechargeRate),
      },
    },
    repairWithReload: {
      shieldBoost: withReload(calc, ATTR.shieldBoostRate, ATTR.shieldEffectiveBoostRate),
      armor: withReload(calc, ATTR.armorRepairRate, ATTR.armorEffectiveRepairRate),
    },
    capacitor: {
      capacity: ship(ATTR.capacitorCapacity),
      stable,
      stablePercent: stable ? ship(ATTR.capacitorStablePercentage) : null,
      lastsSeconds: stable ? null : lasts,
      peakDelta: ship(ATTR.capacitorPeakDelta),
      peakShare: ship(ATTR.capacitorPeakPercent) / 100,
    },
    speed: ship(ATTR.maxVelocity),
    alignTime: ship(ATTR.alignTime),
    mass: ship(FITTING_ATTR.mass),
    inertia: ship(FITTING_ATTR.agility),
    warpSpeed: ship(FITTING_ATTR.warpSpeedMultiplier) * ship(FITTING_ATTR.baseWarpSpeed),
    signature: ship(ATTR.signatureRadius),
    targeting: {
      range: ship(ATTR.maxTargetRange),
      scanResolution: ship(ATTR.scanResolution),
      maxTargets: ship(ATTR.maxTargets),
      sensorStrength: ship(ATTR.sensorStrength),
    },
    drones: {
      active: running.reduce((sum, { index, quantity }) => (fit.items[index]!.slot.type === 'drone_bay' ? sum + quantity : sum), 0),
      most: attr(calc.character, FITTING_ATTR.maxActiveDrones),
      range: attr(calc.character, ATTR.droneControlDistance),
    },
    mining: sumOf(({ item }) => (attr(item, FITTING_ATTR.miningAmount) * 1000) / (cycleOf(item) || Infinity)),
    remote: {
      shield: sumOf(({ item }) => (isRemote(item) ? attr(item, ATTR.shieldBoostRate) : 0)),
      armor: sumOf(({ item }) => (isRemote(item) ? attr(item, ATTR.armorRepairRate) : 0)),
      hull: sumOf(({ item }) => (isRemote(item) ? attr(item, ATTR.hullRepairRate) : 0)),
    },
    resources: {
      cpu: { used: ship(ATTR.cpuLoad), total: ship(ATTR.cpuOutput) },
      powergrid: { used: ship(ATTR.powerLoad), total: ship(ATTR.powerOutput) },
      calibration: { used: ship(ATTR.upgradeLoad), total: ship(ATTR.upgradeCapacity) },
      droneBay: { used: ship(ATTR.droneCapacityLoad), total: ship(ATTR.droneCapacity) },
      droneBandwidth: { used: ship(ATTR.droneBandwidthLoad), total: ship(ATTR.droneBandwidth) },
    },
    violations: (calc.violations ?? []).filter((v) => v.rule.type !== 'skill'),
    missingSkills: missingSkills(calc.violations ?? []),
  };
}

/** What is loaded is used up cycle by cycle. The engine leaves out the time it takes to reload. */
function withReload(calc: Calculation, rate: number, effective: number): FitStats['repairWithReload']['armor'] {
  let lost = 0;
  let seconds = Infinity;
  for (const item of calc.items) {
    const repairs = attr(item, rate);
    if (repairs <= 0 || !item.charge || isRemote(item)) continue;
    const cycles = Math.floor(chargesOf(item) / (attr(item, FITTING_ATTR.chargeRate) || 1));
    const runs = (cycles * attr(item, ATTR.cycleTime)) / 1000;
    const reload = attr(item, FITTING_ATTR.reloadTime) / 1000;
    if (runs <= 0) continue;
    lost += (repairs * reload) / (runs + reload);
    seconds = Math.min(seconds, runs);
  }
  if (lost === 0) return null;
  const all = attr(calc.ship, rate);
  return { raw: all - lost, effective: (attr(calc.ship, effective) * (all - lost)) / all, seconds };
}

/** The strongest repair module, and what the shield does by itself when there is none. */
export const strongestRepair = ({ repair }: Pick<FitStats, 'repair'>): keyof FitStats['repair'] =>
  (['shieldBoost', 'armor', 'hull'] as const).reduce<keyof FitStats['repair']>(
    (best, kind) => (repair[kind].effective > (best === 'shieldPassive' ? 0 : repair[best].effective) ? kind : best),
    'shieldPassive',
  );

/** Every module and launched drone stack that deals damage of a known type. */
export function weaponDamage(fit: Fit, calc: Calculation): WeaponDamage[] {
  return calc.items.flatMap((result, index) => {
    const quantity = fit.items[index]?.slot.type === 'drone_bay' ? (fit.items[index].quantity ?? 1) : 1;
    const dps = attr(result, ATTR.dps) * quantity;
    const types = damageTypes(result.charge) ?? damageTypes(result);
    if (dps <= 0 || !types) return [];
    // The engine gives the DPS of a weapon that gets stronger at its strongest, but the volley of its first shot.
    const volley = attr(result, ATTR.volley) * (attr(result, ATTR.spoolMultiplier) || 1) * quantity;
    return [{ index, dps, volley, byType: types }];
  });
}

/** In milliseconds. The engine gives the one with all waits only to some modules, to launchers and drones it does not. */
export const cycleOf = (item: ItemResult | undefined) => attr(item, ATTR.cycleTime) || attr(item, FITTING_ATTR.speed) || attr(item, FITTING_ATTR.duration);

/** The engine divides numbers with noise: 39.9999994 are 40. */
const NOISE = 1e-3;

/** How many charges a full magazine holds. */
export const chargesOf = (item: ItemResult | undefined) => Math.floor(attr(item, ATTR.magazine) + NOISE);

/** What repairs others has a range. */
export const isRemote = (item: ItemResult) => attr(item, ATTR.maxRange) > 0;

/** An attribute's value, or 0 when the item has no such attribute. */
export function attr(result: ItemResult | undefined, id: number): number {
  return result?.attributes.get(id)?.value ?? 0;
}

function damageTypes(result: ItemResult | undefined): Damage | null {
  const damage = {
    em: attr(result, ATTR.emDamage),
    thermal: attr(result, ATTR.thermalDamage),
    kinetic: attr(result, ATTR.kineticDamage),
    explosive: attr(result, ATTR.explosiveDamage),
  };
  const total = damage.em + damage.thermal + damage.kinetic + damage.explosive;
  return total > 0 ? mapDamage(damage, (value) => value / total) : null;
}

export function mapDamage(damage: Damage, change: (value: number, type: keyof Damage) => number): Damage {
  return {
    em: change(damage.em, 'em'),
    thermal: change(damage.thermal, 'thermal'),
    kinetic: change(damage.kinetic, 'kinetic'),
    explosive: change(damage.explosive, 'explosive'),
  };
}

function sumByType(weapons: WeaponDamage[], amount: (w: WeaponDamage) => number): Damage {
  return mapDamage({ em: 0, thermal: 0, kinetic: 0, explosive: 0 }, (_, type) =>
    weapons.reduce((total, w) => total + amount(w) * w.byType[type], 0),
  );
}

function missingSkills(violations: Violation[]): MissingSkill[] {
  const byId = new Map<number, MissingSkill>();
  for (const { rule } of violations) {
    if (rule.type !== 'skill' || rule.required <= (byId.get(rule.type_id)?.required ?? 0)) continue;
    byId.set(rule.type_id, { typeId: rule.type_id, required: rule.required, level: rule.level });
  }
  return [...byId.values()];
}
