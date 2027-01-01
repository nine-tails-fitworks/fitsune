import { loadCharge } from '../src/lib/bench/loaded.ts';
import type { Fit } from '../src/lib/sim/engine.ts';
import { damageAgainst, type TargetProfile } from '../src/lib/sim/target.ts';

/** What Damage.svelte does step by step: the damage of these modules to the target with each of the charges, the most DPS first. */
export function compareCharges(fit: Fit, indexes: number[], charges: { typeId: number }[], target: TargetProfile, distance: number) {
  return charges
    .map(({ typeId }) => {
      const loaded = loadCharge(fit, indexes, typeId);
      return { typeId, ...damageAgainst(loaded.fit, loaded.calc, target, distance, indexes) };
    })
    .sort((a, b) => b.dps - a.dps);
}
