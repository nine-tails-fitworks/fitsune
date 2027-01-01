import type { Sde } from '@eveshipfit/sde-loader';
import { placeOf } from '../bench/catalog.ts';
import { addModules, addReady, addTo, setQuantity, SLOTS, type Rack } from '../bench/edit.ts';
import { FITTING_ATTR } from '../sim/attributes.ts';
import { FitImportError, type Fit, type FitItem } from '../sim/engine.ts';

/** `charge` goes into the module that is added, or says which of the modules to remove. */
export type Change = { action: 'add' | 'remove'; type: number; charge: number | null; quantity: number };

/** More than any ship has slots. Everybody else waits while such a fit is calculated. */
const MOST_MODULES = 40;
const FIRST_SUBSYSTEM = 125;

/** A fit with these changes, whether the ship can take them or not: the engine says that. `fit` has all skills at V. */
export function withChanges(fit: Fit, changes: Change[], sde: Sde): Fit {
  // First, so that their slots are free.
  const less = changes.filter(({ action }) => action === 'remove').reduce((left, change) => without(left, change, sde), fit);
  const more = Object.groupBy(changes.filter(({ action }) => action === 'add'), ({ type }) => ((placeOf(sde.type(type)!) ?? 'cargo') in SLOTS ? 'modules' : 'others'));
  return (more.others ?? []).reduce((full, change) => withMore(full, change, sde), withModules(less, more.modules ?? [], sde));
}

function without(fit: Fit, { type, charge, quantity }: Change, sde: Sde): Fit {
  let left = quantity;
  while (left > 0) {
    const index = fit.items.findIndex((item) => item.type_id === type && (charge === null || item.charge?.type_id === charge));
    if (index < 0) throw new FitImportError('NOT_A_FIT', `the fit has ${left} less of ${sde.type(type)?.name} than should be removed`);
    const there = fit.items[index]!.quantity ?? 1;
    const taken = Math.min(there, left);
    fit = setQuantity(fit, index, there - taken);
    left -= taken;
  }
  return fit;
}

function withModules(fit: Fit, changes: Change[], sde: Sde): Fit {
  const there = fit.items.filter(({ slot }) => slot.type in SLOTS).length;
  if (changes.reduce((sum, { quantity }) => sum + quantity, there) > MOST_MODULES) throw new FitImportError('TOO_LARGE', `no ship has room for more than ${MOST_MODULES} modules`);
  const modules: Pick<FitItem, 'type_id' | 'slot' | 'charge'>[] = [];
  for (const { type, charge, quantity } of changes) {
    const rack = placeOf(sde.type(type)!) as Rack;
    const all = [...fit.items, ...modules];
    const taken = new Set(all.flatMap(({ slot }) => (slot.type === rack ? [slot.index] : [])));
    // Without a word about it, a module is loaded like the others of its type.
    const loaded = charge ?? all.find((item) => item.type_id === type && item.slot.type === rack && item.charge)?.charge?.type_id;
    for (let n = 0; n < quantity; n++) {
      let index = 0;
      while (taken.has(index)) index++;
      // There is one slot for each kind of subsystem.
      if (rack === 'subsystem') index = sde.type(type)!.attributes.get(FITTING_ATTR.subSystemSlot)! - FIRST_SUBSYSTEM;
      taken.add(index);
      modules.push({ type_id: type, slot: { type: rack, index }, ...(loaded !== undefined && { charge: { type_id: loaded } }) });
    }
  }
  return addModules(fit, sde, modules);
}

function withMore(fit: Fit, { type, quantity }: Change, sde: Sde): Fit {
  const place = placeOf(sde.type(type)!) ?? 'cargo';
  if (place === 'drone_bay' || place === 'fighter_bay') return addReady(fit, sde, place, type, quantity);
  return addTo(fit, sde, place === 'implant' || place === 'booster' ? place : 'cargo', type, quantity);
}
