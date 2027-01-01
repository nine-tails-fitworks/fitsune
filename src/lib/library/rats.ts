import type { Sde, SdeType } from '@eveshipfit/sde-loader';
import { ATTR, FITTING_ATTR } from '../sim/attributes.ts';
import { mapDamage, type Damage, type FitStats } from '../sim/stats.ts';

/**
 * What the rats of a place do. Each faction for itself and never as one mixed number: a seasonal event brings another one
 * into a region.
 */
export type Rats = {
  /** Killmails with any of them. */
  kills: number;
  /** The most frequent first. Only one in the Abyss, without a faction. */
  profiles: (RatProfile & { faction: string | null; /** Of all finds, 0..1. */ share: number })[];
  /** The share of those that were seen too little to say more, 0..1. */
  others: number;
};

/**
 * The parts of `deals` add up to 1, `resist` is 0..1. Missiles on killmails count for themselves, so the second type of
 * damage can be some percent off. The strongest one is right.
 */
export type RatProfile = { deals: Damage; resist: Damage };

export const NPC = 11;
export const CHARGE = 8;
const [DAMAGE_MULTIPLIER, MISSILE_TYPE, MISSILE_PAUSE, MISSILE_MULTIPLIER] = [64, 507, 506, 212];
const LAUNCHES_MISSILES = 569;
/** targetAttack, targetDisintegratorAttack and EntityChainLightning. Without one, damage in the data is a leftover. */
const SHOOTS = [10, 6995, 8088];

/** What this NPC launches, undefined if nothing. */
export const missileOf = (type: SdeType | undefined): number | undefined =>
  type?.effectIds.has(LAUNCHES_MISSILES) ? type.attributes.get(MISSILE_TYPE) : undefined;

/**
 * Averages NPC types by the number of killmails they were on. A killmail can name a missile in place of the NPC that
 * launched it: that says how it hits only. Null without any type of known damage and resistance.
 */
export function ratsFrom(seen: { typeId: number; kills: number }[], sde: Sde): RatProfile | null {
  const [deals, resist] = [average(), average()];
  for (const { typeId, kills } of seen) {
    const type = sde.type(typeId);
    const damage = type && damageOf(type, sde);
    if (!damage) continue;
    deals.add(damage, kills);
    if (type.categoryId === NPC) resist.add(resistOf(type), kills);
  }
  const [dealt, resisted] = [deals.value(), resist.value()];
  return dealt && resisted && { deals: dealt, resist: resisted };
}

/** EHP against damage of these shares. */
export function ehpAgainst(stats: FitStats, deals: Damage): number {
  const total = sum(deals);
  return [stats.shield, stats.armor, stats.hull].reduce((ehp, { hp, resist }) => ehp + hp / (sum(mapDamage(deals, (part, type) => part * (1 - resist[type]))) / total), 0);
}

const sum = ({ em, thermal, kinetic, explosive }: Damage) => em + thermal + kinetic + explosive;

function average() {
  let total: Damage = { em: 0, thermal: 0, kinetic: 0, explosive: 0 };
  let weights = 0;
  return {
    add(damage: Damage, weight: number) {
      total = mapDamage(total, (value, type) => value + damage[type] * weight);
      weights += weight;
    },
    value: () => (weights > 0 ? mapDamage(total, (value) => value / weights) : null),
  };
}

/** The shares of what it deals in a second, or a missile when it hits. Null when the game data do not say it. */
function damageOf(type: SdeType, sde: Sde): Damage | null {
  const shot = rawDamage(type);
  const of = (id: number, missing: number) => type.attributes.get(id) ?? missing;
  let dealt = shot;
  if (type.categoryId !== CHARGE) {
    const turrets = SHOOTS.some((effect) => type.effectIds.has(effect)) ? of(DAMAGE_MULTIPLIER, 1) / (of(FITTING_ATTR.speed, 0) || Infinity) : 0;
    const missile = sde.type(missileOf(type) ?? 0);
    const launched = missile && rawDamage(missile);
    const launchers = of(MISSILE_MULTIPLIER, 1) / (of(MISSILE_PAUSE, 0) || Infinity);
    dealt = mapDamage(shot, (value, kind) => value * turrets + (launched?.[kind] ?? 0) * launchers);
  }
  const total = sum(dealt);
  return total > 0 ? mapDamage(dealt, (value) => value / total) : null;
}

function rawDamage({ attributes }: SdeType): Damage {
  const of = (id: number) => attributes.get(id) ?? 0;
  return { em: of(ATTR.emDamage), thermal: of(ATTR.thermalDamage), kinetic: of(ATTR.kineticDamage), explosive: of(ATTR.explosiveDamage) };
}

/** Over shield, armor and hull: all of them have to be shot through. */
function resistOf({ attributes }: SdeType): Damage {
  const layers = [
    [ATTR.shieldCapacity, ATTR.shieldEmDamageResonance, ATTR.shieldThermalDamageResonance, ATTR.shieldKineticDamageResonance, ATTR.shieldExplosiveDamageResonance],
    [ATTR.armorHP, ATTR.armorEmDamageResonance, ATTR.armorThermalDamageResonance, ATTR.armorKineticDamageResonance, ATTR.armorExplosiveDamageResonance],
    [ATTR.hp, ATTR.emDamageResonance, ATTR.thermalDamageResonance, ATTR.kineticDamageResonance, ATTR.explosiveDamageResonance],
  ] as const;
  const against = (kind: 1 | 2 | 3 | 4) => {
    let [hp, ehp] = [0, 0];
    for (const layer of layers) {
      const points = attributes.get(layer[0]);
      if (!points) continue;
      hp += points;
      // A missing resonance means that all damage passes.
      ehp += points / (attributes.get(layer[kind]) ?? 1);
    }
    return ehp > 0 ? 1 - hp / ehp : 0;
  };
  return { em: against(1), thermal: against(2), kinetic: against(3), explosive: against(4) };
}
