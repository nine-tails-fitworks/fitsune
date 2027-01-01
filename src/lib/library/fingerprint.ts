import { createHash } from 'node:crypto';
import type { Fit, Slot } from '../sim/engine.ts';

/** What makes two fits different. */
export const FITTED: ReadonlySet<Slot['type']> = new Set(['high', 'medium', 'low', 'rig', 'subsystem']);

/**
 * The same for fits with the same hull and the same modules, rigs and subsystems, in any order. What is loaded, launched or
 * carried changes during a flight, and a killmail does not say which modules were on.
 */
export function fingerprint({ ship, items }: Fit): string {
  const fitted = items.flatMap(({ slot, type_id }) => (FITTED.has(slot.type) ? [type_id] : [])).sort((a, b) => a - b);
  return createHash('sha256').update([ship.type_id, ...fitted].join(' ')).digest('hex');
}
