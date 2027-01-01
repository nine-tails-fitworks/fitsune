import type { Sde } from '@eveshipfit/sde-loader';
import { exportEsf, importFit, type Fit, type FitItem, type Mutation } from '../sim/engine.ts';
import { allSkills } from '../sim/skills.ts';
import { number } from './format.ts';
import { TEXTS } from './texts.ts';

/** `fit` is what comes back out of `text`, and `lost` names what is missing in it. */
export type ReadBack = { text: string; fit: Fit; lost: string[] };

/** The text that is stored for this fit. Throws a FitImportError when there is none. */
export function readBack(fit: Fit, sde: Sde): ReadBack {
  const text = exportEsf(fit);
  const { fit: again } = importFit(text, allSkills(sde, 5));
  return { text, fit: again, lost: lostIn(fit, again, sde) };
}

function lostIn(fit: Fit, again: Fit, sde: Sde): string[] {
  const nameOf = (typeId: number) => sde.type(typeId)?.name ?? TEXTS.unnamed.type(typeId);
  const [own, there] = [tally(fit.items), tally(again.items)];
  const lost: string[] = [];
  if (fit.ship.mode !== again.ship.mode) lost.push(`${TEXTS.board.mode}: ${fit.ship.mode ? nameOf(fit.ship.mode) : TEXTS.edit.noMode}`);
  for (const [key, { item, count }] of own) {
    const missing = count - (there.get(key)?.count ?? 0);
    if (missing <= 0) continue;
    const { slot } = item;
    const place =
      slot.type in TEXTS.board.slots && 'index' in slot
        ? `${TEXTS.board.slots[slot.type as keyof typeof TEXTS.board.slots]} ${slot.index + 1}`
        : TEXTS.board.holds[slot.type as keyof typeof TEXTS.board.holds];
    lost.push(TEXTS.save.lostPart(
      `${missing > 1 ? `${number(missing)} × ` : ''}${nameOf(item.type_id)}`,
      item.charge ? nameOf(item.charge.type_id) : null,
      place,
    ));
  }
  return lost;
}

/** What makes two items the same, and how many of them there are. The text puts equal stacks together. */
function tally(items: FitItem[]): Map<string, { item: FitItem; count: number }> {
  const counts = new Map<string, { item: FitItem; count: number }>();
  for (const item of items) {
    const key = keyOf(item);
    counts.set(key, { item, count: (counts.get(key)?.count ?? 0) + (item.quantity ?? 1) });
  }
  return counts;
}

/** The same for two mutations with the same values, in whatever order they come. */
export function rollOf({ base, attributes = {} }: Mutation): (number | [number, number])[] {
  const values = [...(attributes instanceof Map ? attributes : Object.entries(attributes))];
  return [base, ...values.map(([id, value]): [number, number] => [Number(id), value]).sort(([a], [b]) => a - b)];
}

function keyOf({ slot, type_id, charge, state, mutation, fighter_abilities, booster_side_effects }: FitItem): string {
  const isWorn = slot.type === 'implant' || slot.type === 'booster';
  return JSON.stringify([
    slot.type,
    'index' in slot ? slot.index : null,
    type_id,
    charge?.type_id,
    // Nobody can choose one for them, but each format gives them another.
    isWorn ? null : state,
    mutation && rollOf(mutation),
    fighter_abilities ?? [],
    booster_side_effects ?? [],
  ]);
}
