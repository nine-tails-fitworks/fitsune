// The texts for other programs. Apart from the engine, because the first visit of the workbench does not need them.
import { save_eft } from '@eveshipfit/dogma-engine';
import { baseOf, isUnknown, valuesOf, withBases } from './abyss.ts';
import { loadedSde, type Fit, type FitItem } from './engine.ts';
import { mutaplasmidFor } from './mutaplasmid.ts';

/** More mutated drones than any ship can use stay ordinary ones, because the format wants a line for each. */
const MOST_ROLLED = 50;

/** The form of the game. It has no values of mutated modules, so the module before the mutation stands there. */
export const exportEft = (fit: Fit): string => save_eft(fit);

/**
 * With the values of mutated modules the way Pyfa writes them: a number behind the module, and below under this number its base,
 * the mutaplasmid and the values. The engine reads that, but does not write it. Null when no values are known.
 */
export function exportRolledEft(fit: Fit): string | null {
  const sde = loadedSde;
  const isRolled = ({ slot, mutation, quantity = 1 }: FitItem) => slot.type !== 'cargo' && !!mutation && quantity <= MOST_ROLLED && sde.mutaplasmidsFor(mutation.base).length > 0;
  if (!fit.items.some(isRolled)) return null;
  // Without its base the engine writes the mutated type, so its line can be found again. It writes slots in their order and stacks in that of the fit.
  const at = ({ slot }: FitItem) => ('index' in slot ? slot.index : 0);
  const byName = fit.items.filter((item) => item.slot.type !== 'cargo' && (isRolled(item) || isUnknown(item, sde))).sort((a, b) => at(a) - at(b));
  const rolled = Map.groupBy(byName, ({ type_id }) => sde.type(type_id)!.name);
  const text = save_eft({ ...fit, items: fit.items.map((item) => (isRolled(item) ? withoutMutation(item) : item)) });
  const notes: string[] = [];
  const lines = text.split('\n').map((line) => {
    const name = [line.split(', ')[0]!, line.replace(/ x\d+$/, '')].map((start) => start.replace(/ \/offline$/i, '')).find((start) => rolled.has(start));
    const item = name === undefined ? undefined : rolled.get(name)!.shift();
    if (!item || !isRolled(item)) return line;
    const base = baseOf(item, sde)!;
    const values = valuesOf(withBases({ ...fit, items: [item] }, sde).items[0]!);
    const mutaplasmid = mutaplasmidFor(sde.mutaplasmidsFor(base.id), base, values)!;
    const number = notes.push(`${base.name}\n  ${sde.type(mutaplasmid.id)!.name}\n  ${[...values].map(([id, value]) => `${sde.attribute(id)!.name} ${value}`).join(', ')}`);
    const written = line.replace(name!, base.name);
    return item.slot.type === 'drone_bay' ? Array(item.quantity ?? 1).fill(`${base.name} x1 [${number}]`).join('\n') : `${written} [${number}]`;
  });
  return `${lines.join('\n').trimEnd()}\n\n${notes.map((note, i) => `[${i + 1}] ${note}\n`).join('')}`;
}

const withoutMutation = ({ mutation: _, ...item }: FitItem): FitItem => item;

/** The short text of fits in links and chats. It knows types and numbers only, and what is loaded lies in the cargo hold. */
export function exportDna({ ship, items }: Fit): string {
  const counts = new Map<string | number, number>();
  const add = (typeId: string | number, count: number) => counts.set(typeId, (counts.get(typeId) ?? 0) + count);
  for (const { slot, type_id, quantity = 1, mutation, charge } of items) {
    // It would put them into the cargo hold too.
    if (slot.type === 'implant' || slot.type === 'booster') continue;
    const typeId = mutation?.base ?? type_id;
    // Without the mark a module there would come back fitted.
    add(slot.type === 'cargo' ? `${typeId}_` : typeId, quantity);
    if (charge) add(charge.type_id, 1);
  }
  return `${[ship.type_id, ...[...counts].map(([typeId, count]) => `${typeId};${count}`)].join(':')}::`;
}
