import type { Sde } from '@eveshipfit/sde-loader';
import { tag, texts } from '../i18n.ts';
import { ATTR } from '../sim/attributes.ts';
import { calculateFit, type AttributeValue, type Fit, type ItemResult, type Source, type SourceRef } from '../sim/engine.ts';
import { percentSign, withMinus } from './format.ts';
import { DAMAGE, TEXTS } from './texts.ts';

/** One attribute, and what changes it. */
export type Section = { title: string; rows: { name: string; amount: string }[] };

type Row = { name: string; amount: string; quantity: number };
type Unit = { unit?: string; scale?: number };
type Label = Unit & { text: string };

const SECONDS = { unit: ' s', scale: 1 / 1000 };
// Read each time, because every language writes them in its own way.
const PERCENT = { get unit() { return percentSign(); } };
const POINTS = { get unit() { return ` ${TEXTS.numbers.points}`; } };
/** In plain words. Everything else keeps the name it has in the game. */
const LABELS: Record<number, string> = texts({
  de: {
    [ATTR.dps]: 'DPS',
    [ATTR.dpsWithReload]: 'DPS mit Nachladen',
    [ATTR.droneDps]: 'DPS der Drohnen',
    [ATTR.ehp]: 'EHP',
    [ATTR.shieldEhp]: 'Schild',
    [ATTR.armorEhp]: 'Panzer',
    [ATTR.hullEhp]: 'Hülle',
    [ATTR.shieldBoostRate]: 'Schildreparatur',
    [ATTR.armorRepairRate]: 'Panzerreparatur',
    [ATTR.hullRepairRate]: 'Hüllenreparatur',
    [ATTR.droneCapacityLoad]: 'Belegt',
    [ATTR.droneBandwidthLoad]: 'Belegt',
    [ATTR.cpuLoad]: 'Verbraucht',
    [ATTR.powerLoad]: 'Verbraucht',
    [ATTR.upgradeLoad]: 'Verbraucht',
    [ATTR.cpuOutput]: 'CPU des Schiffs',
    [ATTR.powerOutput]: 'Powergrid des Schiffs',
    [ATTR.upgradeCapacity]: 'Kalibrierung des Schiffs',
    [ATTR.droneCapacity]: 'Drohnenhangar',
    [ATTR.droneBandwidth]: 'Bandbreite',
    [ATTR.shieldCapacity]: 'Schildpunkte',
    [ATTR.armorHP]: 'Panzerpunkte',
    [ATTR.hp]: 'Hüllenpunkte',
    [ATTR.maxVelocity]: 'Tempo',
    [ATTR.signatureRadius]: 'Signatur',
    [ATTR.scanResolution]: 'Scan-Auflösung',
    [ATTR.maxTargetRange]: 'Zielreichweite',
    [ATTR.capacitorCapacity]: 'Größe des Capacitors',
    [ATTR.rechargeRate]: 'Ladezeit des Capacitors',
    [-4]: 'Was der Capacitor hergeben muss',
    4: 'Masse',
    6: 'Capacitor je Zyklus',
    20: 'Tempobonus',
    30: 'Bedarf an Powergrid',
    50: 'Bedarf an CPU',
    51: 'Zeit zwischen zwei Schüssen',
    64: 'Schadensfaktor',
    68: 'Schildpunkte je Zyklus',
    70: 'Trägheit',
    73: 'Dauer eines Zyklus',
    84: 'Panzerpunkte je Zyklus',
    83: 'Hüllenpunkte je Zyklus',
    212: 'Schadensfaktor der Raketen',
    192: 'Ziele zugleich',
    479: 'Ladezeit des Schilds',
  } as Record<number, string>,
  en: {
    [ATTR.dps]: 'DPS',
    [ATTR.dpsWithReload]: 'DPS with reload',
    [ATTR.droneDps]: 'DPS of the drones',
    [ATTR.ehp]: 'EHP',
    [ATTR.shieldEhp]: 'Shield',
    [ATTR.armorEhp]: 'Armor',
    [ATTR.hullEhp]: 'Hull',
    [ATTR.shieldBoostRate]: 'Shield repair',
    [ATTR.armorRepairRate]: 'Armor repair',
    [ATTR.hullRepairRate]: 'Hull repair',
    [ATTR.droneCapacityLoad]: 'Taken',
    [ATTR.droneBandwidthLoad]: 'Taken',
    [ATTR.cpuLoad]: 'Used',
    [ATTR.powerLoad]: 'Used',
    [ATTR.upgradeLoad]: 'Used',
    [ATTR.cpuOutput]: 'CPU of the ship',
    [ATTR.powerOutput]: 'Powergrid of the ship',
    [ATTR.upgradeCapacity]: 'Calibration of the ship',
    [ATTR.droneCapacity]: 'Drone bay',
    [ATTR.droneBandwidth]: 'Bandwidth',
    [ATTR.shieldCapacity]: 'Shield hit points',
    [ATTR.armorHP]: 'Armor hit points',
    [ATTR.hp]: 'Hull hit points',
    [ATTR.maxVelocity]: 'Speed',
    [ATTR.signatureRadius]: 'Signature',
    [ATTR.scanResolution]: 'Scan resolution',
    [ATTR.maxTargetRange]: 'Targeting range',
    [ATTR.capacitorCapacity]: 'Capacitor capacity',
    [ATTR.rechargeRate]: 'Capacitor recharge time',
    [-4]: 'What the capacitor has to give',
    4: 'Mass',
    6: 'Capacitor per cycle',
    20: 'Speed bonus',
    30: 'Powergrid need',
    50: 'CPU need',
    51: 'Time between two shots',
    64: 'Damage multiplier',
    68: 'Shield hit points per cycle',
    70: 'Inertia',
    73: 'Duration of a cycle',
    84: 'Armor hit points per cycle',
    83: 'Hull hit points per cycle',
    212: 'Damage multiplier of missiles',
    192: 'Targets at once',
    479: 'Shield recharge time',
  },
});
const LABEL_UNITS: Record<number, Unit> = {
  [ATTR.dps]: { unit: ' DPS' },
  [ATTR.dpsWithReload]: { unit: ' DPS' },
  [ATTR.droneDps]: { unit: ' DPS' },
  [ATTR.ehp]: { unit: ' EHP' },
  [ATTR.shieldEhp]: { unit: ' EHP' },
  [ATTR.armorEhp]: { unit: ' EHP' },
  [ATTR.hullEhp]: { unit: ' EHP' },
  [ATTR.shieldBoostRate]: { unit: ' HP/s' },
  [ATTR.armorRepairRate]: { unit: ' HP/s' },
  [ATTR.hullRepairRate]: { unit: ' HP/s' },
  [ATTR.droneCapacityLoad]: { unit: ' m³' },
  [ATTR.droneBandwidthLoad]: { unit: ' Mbit/s' },
  [ATTR.cpuLoad]: { unit: ' tf' },
  [ATTR.powerLoad]: { unit: ' MW' },
  [ATTR.upgradeLoad]: POINTS,
  [ATTR.cpuOutput]: { unit: ' tf' },
  [ATTR.powerOutput]: { unit: ' MW' },
  [ATTR.upgradeCapacity]: POINTS,
  [ATTR.droneCapacity]: { unit: ' m³' },
  [ATTR.droneBandwidth]: { unit: ' Mbit/s' },
  [ATTR.shieldCapacity]: { unit: ' HP' },
  [ATTR.armorHP]: { unit: ' HP' },
  [ATTR.hp]: { unit: ' HP' },
  [ATTR.maxVelocity]: { unit: ' m/s' },
  [ATTR.signatureRadius]: { unit: ' m' },
  [ATTR.scanResolution]: { unit: ' mm' },
  [ATTR.maxTargetRange]: { unit: ' km', scale: 1 / 1000 },
  [ATTR.capacitorCapacity]: { unit: ' GJ' },
  [ATTR.rechargeRate]: SECONDS,
  [-4]: { unit: ' GJ/s' },
  4: { unit: ' kg' },
  6: { unit: ' GJ' },
  20: PERCENT,
  30: { unit: ' MW' },
  50: { unit: ' tf' },
  51: SECONDS,
  68: { unit: ' HP' },
  73: SECONDS,
  84: { unit: ' HP' },
  83: { unit: ' HP' },
  479: SECONDS,
};
/** For all others, by the number of the unit in the game data. */
const UNITS: Record<number, Unit> = {
  1: { unit: ' m' }, 2: { unit: ' kg' }, 3: { unit: ' s' }, 9: { unit: ' m³' }, 10: { unit: ' m/s' }, 11: { unit: ' m/s' }, 101: SECONDS, 102: { unit: ' mm' },
  105: PERCENT, 106: { unit: ' tf' }, 107: { unit: ' MW' }, 113: { unit: ' HP' }, 114: { unit: ' GJ' }, 120: POINTS, 121: PERCENT, 124: PERCENT, 125: { unit: ' N' }, 128: { unit: ' Mbit/s' },
};
const TYPED_LABELS = texts({
  de: { shield: 'Schaden, der durch den Schild kommt', armor: 'Schaden, der durch den Panzer kommt', hull: 'Schaden, der durch die Hülle kommt', damage: 'Schaden' },
  en: { shield: 'Damage that comes through the shield', armor: 'Damage that comes through the armor', hull: 'Damage that comes through the hull', damage: 'Damage' },
});
/** Attributes that say the same for each type of damage. They share a list when the same things change them. */
const TYPED = new Map<number, { of: keyof typeof TYPED_LABELS; type: string; share: boolean }>(
  (
    [
      ['shield', true, [271, 274, 273, 272]],
      ['armor', true, [267, 270, 269, 268]],
      ['hull', true, [113, 110, 109, 111]],
      ['damage', false, [114, 118, 117, 116]],
    ] as const
  ).flatMap(([of, share, ids]) => ids.map((id, i) => [id, { of, share, type: Object.values(DAMAGE)[i]! }] as const)),
);
/** Sums over the ship whose parts are worth a line each. */
const SUMS = new Set<number>([
  ATTR.dps, ATTR.dpsWithReload, ATTR.droneDps, ATTR.ehp, ATTR.shieldBoostRate, ATTR.armorRepairRate, ATTR.hullRepairRate,
  ATTR.cpuLoad, ATTR.powerLoad, ATTR.upgradeLoad, ATTR.droneCapacityLoad, ATTR.droneBandwidthLoad, -4,
]);
/** The engine's part of the speed that comes from propulsion modules. */
const PROPULSION = -44;
const PROPULSION_BONUS = 20;

/** Calculates `fit` again and says what makes up these attributes of the ship. What changes nothing is left out. */
export function sourcesOf(fit: Fit, sde: Sde, attributeIds: number[]): Section[] {
  const calc = calculateFit(fit, { sources: true });
  const found = new Map<string, { group: string; details: Set<string>; rows: Row[] }>();
  const seen = new Map<ItemResult, Set<number>>();
  const typeName = (id: number) => sde.type(id)?.name ?? TEXTS.unnamed.type(id);

  const resultOf = (ref: SourceRef): ItemResult | undefined => {
    if (ref.type === 'ship') return calc.ship;
    if (ref.type === 'mode') return calc.mode;
    if (ref.type === 'character') return calc.character;
    if (ref.type === 'item') return calc.items[ref.index];
    return ref.type === 'charge' ? calc.items[ref.index]?.charge : undefined;
  };
  const nameOf = (ref: SourceRef): string => {
    switch (ref.type) {
      case 'item':
        return typeName(fit.items[ref.index]!.type_id);
      case 'charge':
        return typeName(fit.items[ref.index]!.charge!.type_id);
      case 'skill':
        return `${typeName(ref.type_id)} ${skillLevel(fit, ref.type_id)} (${TEXTS.sources.skill})`;
      case 'mode':
        return typeName(fit.ship.mode!);
      case 'ship':
        return `${typeName(fit.ship.type_id)} (${TEXTS.sources.ship})`;
      default:
        return TEXTS.sources.buff;
    }
  };

  const walk = (ref: SourceRef, id: number) => {
    const result = resultOf(ref);
    const value = result?.attributes.get(id);
    if (!result || !value) return;
    const known = seen.get(result) ?? new Set();
    if (known.has(id)) return;
    seen.set(result, known.add(id));

    const rows: Row[] = [];
    const inside: [SourceRef, number][] = [];
    for (const source of value.sources ?? []) {
      const from = source.source_attribute_id;
      if (!source.applied || changesNothing(source)) continue;
      // Negative effects are the engine's own steps on the way to a value, and the character only passes bonuses on.
      const isStep = from !== undefined && ((source.effect_id ?? 0) < 0 || source.from.type === 'character');
      if (isStep && from === PROPULSION) {
        for (const { from: module } of calc.ship.attributes.get(PROPULSION)?.sources ?? []) {
          if (module.type !== 'item' || inside.some(([other]) => other.type === 'item' && other.index === module.index)) continue;
          rows.push({ name: nameOf(module), amount: amountOf(source, labelOf(id, sde)), quantity: 1 });
          inside.push([module, PROPULSION_BONUS]);
        }
        inside.push([{ type: 'ship' }, 4]);
      } else if (isStep) {
        if (ref.type === 'ship' && SUMS.has(id) && source.operator === 'mod_add') {
          const name = source.from.type === 'ship' ? labelOf(from, sde).text : nameOf(source.from);
          rows.push({ name, amount: shown(source.value, labelOf(id, sde)), quantity: source.quantity });
        }
        inside.push([source.from, from]);
      } else {
        const own = ref.type === 'item' && source.from.type === 'item' && source.from.index === ref.index;
        const heated = own && result.state === 'overload' ? ` (${TEXTS.sources.overload})` : '';
        rows.push({ name: nameOf(source.from) + heated, amount: amountOf(source, labelOf(id, sde)), quantity: source.quantity });
      }
    }
    if (rows.length > 0) {
      const owner = ref.type === 'item' || ref.type === 'charge' ? nameOf(ref) : null;
      const { group, detail } = heading(id, value, owner, sde);
      const merged = joined(rows);
      const key = JSON.stringify([group, merged]);
      const section = found.get(key) ?? { group, details: new Set(), rows: merged };
      found.set(key, { ...section, details: section.details.add(detail) });
    }
    for (const [next, attribute] of inside) walk(next, attribute);
  };
  for (const id of attributeIds) walk({ type: 'ship' }, id);

  return [...found.values()].map(({ group, details, rows }) => ({
    title: `${group}: ${[...details].join(', ')}`,
    rows: rows.map(({ name, amount, quantity }) =>
      quantity > 1 ? { name: `${quantity}× ${name}`, amount: `${TEXTS.sources.each} ${amount}` } : { name, amount },
    ),
  }));
}

function heading(id: number, { base, value }: AttributeValue, owner: string | null, sde: Sde): { group: string; detail: string } {
  const typed = TYPED.get(id);
  const label = labelOf(id, sde);
  // The engine's own attributes start from nothing.
  const change = id > 0 && base !== value && !SUMS.has(id) ? `${shown(base, label)} → ${shown(value, label)}` : shown(value, label);
  const group = typed ? TYPED_LABELS[typed.of] : label.text;
  return { group: owner === null ? group : TEXTS.sources.of(group, owner), detail: typed ? `${typed.type} ${change}` : change };
}

function labelOf(id: number, sde: Sde): Label {
  const attribute = sde.attribute(id);
  const known = { text: LABELS[id] ?? attribute?.displayName ?? attribute?.name ?? TEXTS.unnamed.attribute(id), ...(id in LABELS ? LABEL_UNITS[id] : UNITS[attribute?.unitId ?? 0]) };
  const typed = TYPED.get(id);
  return typed ? { ...known, ...(typed.share ? { unit: percentSign(), scale: 100 } : { unit: ' HP' }) } : known;
}

function shown(value: number, { unit = '', scale = 1 }: Label): string {
  return round(value * scale) + unit;
}

const round = (value: number) =>
  withMinus(value.toLocaleString(tag(), { maximumFractionDigits: Math.abs(value) < 10 ? 2 : 1, signDisplay: 'negative' }));
const signed = (value: number) =>
  withMinus(value.toLocaleString(tag(), { maximumFractionDigits: Math.abs(value) < 1 ? 2 : 1, signDisplay: 'exceptZero' }));

/** The factor of a source that multiplies, before the stacking penalty. */
function factorOf({ operator, value }: Source): number | undefined {
  if (operator === 'post_percent') return 1 + value / 100;
  if (operator === 'pre_mul' || operator === 'post_mul') return value;
  return operator === 'pre_div' || operator === 'post_div' ? 1 / value : undefined;
}

function changesNothing(source: Source): boolean {
  const { operator, value } = source;
  return factorOf(source) === 1 || ((operator === 'mod_add' || operator === 'mod_sub') && value === 0);
}

function amountOf(source: Source, { unit = '', scale = 1 }: Label): string {
  const factor = factorOf(source);
  if (factor === undefined) {
    if (source.operator.endsWith('assign')) return `= ${round(source.value * scale)}${unit}`;
    return signed((source.operator === 'mod_sub' ? -source.value : source.value) * scale) + unit;
  }
  const change = (factor - 1) * 100;
  const alone = signed(change) + percentSign();
  const { penalty = 1 } = source;
  return penalty < 1 ? `${signed(change * penalty)}${percentSign()} ${TEXTS.sources.weakened(alone)}` : alone;
}

/** Rows that say the same become one. */
function joined(rows: Row[]): Row[] {
  const all = new Map<string, Row>();
  for (const row of rows) {
    const key = `${row.name}\n${row.amount}`;
    all.set(key, { ...row, quantity: row.quantity + (all.get(key)?.quantity ?? 0) });
  }
  return [...all.values()];
}

function skillLevel({ character }: Fit, typeId: number): number {
  const skills = character?.skills;
  return (skills instanceof Map ? skills.get(typeId) : skills?.[typeId]) ?? 0;
}
