// Which charge does what to a target.
import type { Sde } from '@eveshipfit/sde-loader';
import { calculateFit, type Calculation, type Fit } from '../sim/engine.ts';
import { ATTR } from '../sim/attributes.ts';
import { attr, weaponDamage } from '../sim/stats.ts';
import { dpsCurve, TARGETS, type DpsPoint, type TargetProfile } from '../sim/target.ts';
import { sameKind, sameWeapons, setCharge, takesCharge } from './edit.ts';
import type { Sheet } from './sheet.ts';
import { TEXTS } from './texts.ts';

/** The fit with another charge in some of its modules. What it does to a target follows without the engine. */
export type Loaded = { typeId: number | null; fit: Fit; calc: Calculation };

export function loadCharge(fit: Fit, indexes: number[], typeId: number | null): Loaded {
  const loaded = setCharge(fit, indexes, typeId);
  return { typeId, fit: loaded, calc: calculateFit(loaded, { validate: true }) };
}

/** Whether the pilot of the fit has the skills for the sort. What the modules need is not asked. */
export const usable = ({ calc }: Loaded, indexes: number[]) =>
  !calc.violations?.some(({ target, rule }) => rule.type === 'skill' && target.type === 'charge' && indexes.includes(target.index));

/** shortcut: of more sorts for one weapon only the strongest by their own damage are tried, more when somebody carries that many. */
const MOST_TRIED = 12;

/**
 * The fit with its empty weapons loaded with what gives them the most DPS of `charges`, before all with what the pilot has the
 * skills for. Null when none of them gets any. All kinds of weapons try their sorts at once, so MOST_TRIED calculations are enough.
 */
export function loadBest(fit: Fit, sde: Sde, charges: number[]): { fit: Fit; indexes: number[]; charges: string[] } | null {
  const strength = (id: number) => [ATTR.emDamage, ATTR.thermalDamage, ATTR.kineticDamage, ATTR.explosiveDamage].reduce((sum, damage) => sum + (sde.type(id)!.attributes.get(damage) ?? 0), 0);
  const kinds = fit.items.flatMap(({ type_id, slot, charge }, index) => {
    const module = sde.type(type_id);
    // Not only turrets and launchers: a bomb launcher has no hardpoint. What gets no DPS from its charge stays empty below.
    if (charge || !module || slot.type !== 'high') return [];
    const indexes = sameWeapons(fit, sde, index);
    if (indexes[0] !== index) return [];
    const sorts = [...new Set(charges)].filter((id) => takesCharge(module, sde.type(id))).sort((a, b) => strength(b) - strength(a));
    return [{ indexes, sorts: sorts.slice(0, MOST_TRIED), best: { typeId: 0, dps: 0, usable: false } }];
  });
  for (let turn = 0; kinds.some(({ sorts }) => turn < sorts.length); turn++) {
    const tried = kinds.filter(({ sorts }) => turn < sorts.length);
    const all = tried.reduce((now, { indexes, sorts }) => setCharge(now, indexes, sorts[turn]!), fit);
    const loaded: Loaded = { typeId: null, fit: all, calc: calculateFit(all, { validate: true }) };
    for (const kind of tried) {
      const now = { typeId: kind.sorts[turn]!, dps: kind.indexes.reduce((sum, index) => sum + attr(loaded.calc.items[index], ATTR.dps), 0), usable: usable(loaded, kind.indexes) };
      if (now.dps > 0 && (now.usable === kind.best.usable ? now.dps > kind.best.dps : now.usable)) kind.best = now;
    }
  }
  const found = kinds.filter(({ best }) => best.dps > 0);
  if (found.length === 0) return null;
  return {
    fit: found.reduce((now, { indexes, best }) => setCharge(now, indexes, best.typeId), fit),
    indexes: found.flatMap(({ indexes }) => indexes),
    charges: [...new Set(found.map(({ best }) => sde.type(best.typeId)!.name))],
  };
}

/**
 * `ranked`: its damage against a target is known. `unknown`: it deals damage, but there is no formula for it.
 * `idle`: it would deal damage, but the modules are not active. `plain`: it deals none, like a script.
 */
export type ChargeValue = 'ranked' | 'unknown' | 'idle' | 'plain';

export function valueOf({ fit, calc }: Loaded, indexes: number[]): ChargeValue {
  if (dpsCurve(fit, calc, TARGETS.cruiser, 1).notCalculated.some((index) => indexes.includes(index))) return 'unknown';
  if (weaponDamage(fit, calc).some(({ index }) => indexes.includes(index))) return 'ranked';
  const charge = calc.items[indexes[0]!]?.charge;
  return [ATTR.emDamage, ATTR.thermalDamage, ATTR.kineticDamage, ATTR.explosiveDamage].some((id) => attr(charge, id) > 0) ? 'idle' : 'plain';
}

/** Stays the same when modules before it come or go. */
export function slotKey(fit: Fit, index: number): string {
  const { slot } = fit.items[index]!;
  return 'index' in slot ? `${slot.type} ${slot.index}` : slot.type;
}

/**
 * The modules that take charges, those that are loaded together in one group, in the order of the board.
 * Those in the `kept` slots stay together, also with different charges, and are never put together with others.
 */
export function chargeGroups(fit: Fit, sde: Sde, sheet: Sheet, kept: string[] = []): number[][] {
  const groups: number[][] = [];
  const isKept = (index: number) => kept.includes(slotKey(fit, index));
  for (const { part } of sheet.racks.flatMap(({ slots }) => slots)) {
    if (!part?.loadable || groups.some((group) => group.includes(part.index))) continue;
    groups.push(isKept(part.index) ? sameKind(fit, sde, part.index).filter(isKept) : sameWeapons(fit, sde, part.index).filter((index) => !isKept(index)));
  }
  return groups;
}

/** The part of the curve around its highest point that has at least 98 % of it. */
export function bestRange(points: DpsPoint[]): { from: number; to: number; dps: number } {
  const dps = Math.max(0, ...points.map((point) => point.dps));
  const isBest = (point: DpsPoint | undefined) => point !== undefined && point.dps >= dps * 0.98;
  let from = points.findIndex((point) => point.dps === dps);
  let to = from;
  while (isBest(points[from - 1])) from--;
  while (isBest(points[to + 1])) to++;
  return { from: points[from]?.distance ?? 0, to: points[to]?.distance ?? 0, dps };
}

/** A target with values of its own. The size of its hull hardly matters, so it is the one of the ready target most like it. */
export function ownTarget(values: Pick<TargetProfile, 'signature' | 'speed' | 'resist'>): TargetProfile {
  const off = ({ signature }: TargetProfile) => Math.abs(signature - values.signature);
  const { radius } = Object.values(TARGETS).reduce((best, target) => (off(target) < off(best) ? target : best));
  return { ...values, name: TEXTS.target.own, radius };
}
