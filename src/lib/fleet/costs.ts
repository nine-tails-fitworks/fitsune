// What a fleet costs, from the same prices as the fit in the workbench.
import type { Sde } from '@eveshipfit/sde-loader';
import type { Sum } from '../bench/format.ts';
import type { Fit } from '../sim/engine.ts';
import { partsOf, wanted, type Cost, type Part } from '../market/parts.ts';
import type { Fleet, Ship } from './fleet.ts';

/** What each ship is made of. Null for one that is not calculated. `own`: the fits themselves in the same order, because what an own pilot wears is bought already. */
export const shipParts = (fleet: Fleet, sde: Sde, own: { fit: Fit | null }[]): (Part[] | null)[] =>
  fleet.ships.map((one, i) => {
    if (!one) return null;
    const [flown, wished] = [one.fit, own[i]!.fit!].map((fit) => partsOf(fit, one.calc, sde)) as [Part[], Part[]];
    // The calculation belongs to the fit that is flown, and nothing that is worn needs it.
    return [...flown.filter(({ worn }) => !worn), ...wished.filter(({ worn }) => worn)];
  });

/** All ships together, each part once. */
export function fleetParts(parts: (Part[] | null)[], ships: Ship[]): Part[] {
  const sum = new Map<string, Part>();
  parts.forEach((own, i) => {
    for (const part of own ?? []) {
      const key = `${part.type} ${part.worn}`;
      sum.set(key, { ...part, quantity: (sum.get(key)?.quantity ?? 0) + part.quantity * ships[i]!.count });
    }
  });
  return [...sum.values()];
}

/** The part one ship has of the `cost` of all: each of its parts at the mean price of the whole purchase. Null while there is no price. */
export function costPerShip(parts: Part[], cost: Cost, withWorn: boolean): Sum | null {
  const rows = new Map(cost.rows.map((row) => [row.type, row]));
  let [total, about, left, priced] = [0, false, 0, false];
  for (const { type, quantity } of wanted(parts, withWorn)) {
    const row = rows.get(type);
    const offer = row?.answer?.offer;
    if (offer && offer.found > 0) {
      total += (offer.total / offer.found) * quantity;
      priced = true;
      if (offer.state === 'partial') about = true;
    } else left++;
  }
  return priced ? { total, about, left } : null;
}
