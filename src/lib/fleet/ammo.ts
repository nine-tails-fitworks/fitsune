// What the modules of a ship in the fleet are loaded with.
import type { Sde } from '@eveshipfit/sde-loader';
import { CHARGE_GROUPS, sameWeapons, type Rack } from '../bench/edit.ts';
import { TEXTS } from '../bench/texts.ts';
import type { Fit } from '../sim/engine.ts';

/** Modules that are loaded together. `charge` is null while they are empty. */
export type AmmoGroup = { indexes: number[]; module: number; label: string; charge: { typeId: number; name: string } | null };

const ORDER = ['high', 'medium', 'low'];

/** The weapons first. */
export function ammoGroups(fit: Fit, sde: Sde): AmmoGroup[] {
  const nameOf = (id: number) => sde.type(id)?.name ?? TEXTS.unnamed.type(id);
  const groups = fit.items.flatMap(({ type_id, slot, charge }, index) => {
    if (!('index' in slot) || !ORDER.includes(slot.type) || !CHARGE_GROUPS.some((group) => sde.type(type_id)?.attributes.has(group))) return [];
    const indexes = sameWeapons(fit, sde, index);
    if (indexes[0] !== index) return [];
    const label = TEXTS.ammo.modules(indexes.length, nameOf(type_id), `${TEXTS.board.slots[slot.type as Rack]} ${slot.index + 1}`);
    return [{ at: ORDER.indexOf(slot.type), indexes, module: type_id, label, charge: charge ? { typeId: charge.type_id, name: nameOf(charge.type_id) } : null }];
  });
  return groups.sort((a, b) => a.at - b.at).map(({ at: _, ...group }) => group);
}
