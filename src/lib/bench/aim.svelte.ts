import type { Calculation, Fit } from '../sim/engine.ts';
import type { FitStats } from '../sim/stats.ts';
import { TARGETS, type TargetProfile } from '../sim/target.ts';

/** What the server says about an own fit in a list. */
export type OwnFit = { id: string; name: string; ship: string };
export type TargetFit = { name: string; fit: Fit; stats: FitStats; calc: Calculation };

/** What is shot at and from where. Belongs to the page and not to a fit, and is never stored. Only the browser changes it. */
class Aim {
  /** What the form shows. */
  choice = $state<keyof typeof TARGETS | 'own' | 'fit'>('cruiser');
  /** What counts. It stays until the form has a complete other one. */
  target: TargetProfile = $state.raw(TARGETS.cruiser);
  own: TargetProfile | null = $state.raw(null);
  fit: TargetFit | null = $state.raw(null);
  layer = $state<'shield' | 'armor' | 'hull'>('shield');
  /** In metres. */
  distance = $state(10_000);
  /** In m/s. Null: the target flies across at its full speed. */
  transversal = $state<number | null>(null);
}

export const aim = new Aim();
