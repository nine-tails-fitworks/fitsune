import type { Fit, FitItem } from './engine.ts';

/**
 * What a format other than esf cannot keep. `states`: a module that is off or idle, or which drones are launched.
 * `charges`: they are in the cargo hold and no longer in the modules.
 */
export type Loss = 'implants' | 'overload' | 'states' | 'mode' | 'mutation' | 'charges' | 'items';

/** What is missing in `again`, which is `fit` after a way through another format. */
export function losses(fit: Fit, again: Fit): Loss[] {
  const lost = new Set<Loss>();
  // Without one there is none to lose: the import gives a ship that has modes its first one.
  if (fit.ship.mode !== undefined && fit.ship.mode !== again.ship.mode) lost.add('mode');
  const mutated = (items: FitItem[]) => items.filter(({ mutation }) => mutation).length;
  if (mutated(fit.items) > mutated(again.items)) lost.add('mutation');

  // A format without mutations gives either the mutated type or the one before the mutation. Both count as the same.
  const same = new Map(fit.items.flatMap((item) => (item.mutation ? [[item.mutation.base, item.type_id]] : [])));
  const place = ({ slot, type_id, charge }: FitItem) =>
    `${slot.type.replace(/^fighter_.*/, 'fighter')} ${same.get(type_id) ?? type_id} ${charge?.type_id}`;
  const isWorn = ({ slot }: FitItem) => slot.type === 'implant' || slot.type === 'booster';
  // Implants have no state a player could choose, but each format gives them another one.
  const state = (item: FitItem) => `${place(item)} ${isWorn(item) ? '' : `${item.state} ${item.slot.type === 'fighter_bay'}`}`;

  const unloaded = ({ charge: _, ...item }: FitItem): FitItem => item;
  // Having more than before is no loss: charges can have come to those in the cargo hold.
  const fewer = (key: (item: FitItem) => string) => {
    const [before, after] = [tally(fit.items, key), tally(again.items, key)];
    return (item: FitItem) => before.get(key(item))! > (after.get(key(item)) ?? 0);
  };
  const [gone, changed] = [fewer(place), fewer(state)];
  const [goneEmpty, changedEmpty] = [fewer((item) => place(unloaded(item))), fewer((item) => state(unloaded(item)))];
  for (const item of fit.items) {
    const onlyCharge = item.charge !== undefined && gone(item) && !goneEmpty(item);
    if (onlyCharge) lost.add('charges');
    else if (gone(item)) lost.add(isWorn(item) ? 'implants' : 'items');
    if (onlyCharge ? changedEmpty(item) : !gone(item) && changed(item)) lost.add(item.state === 'overload' ? 'overload' : 'states');
  }
  return [...lost];
}

/** How many there are per key. Slot numbers do not count: formats may close gaps. */
function tally(items: FitItem[], key: (item: FitItem) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + (item.quantity ?? 1));
  return counts;
}
