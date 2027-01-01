// What to do so that one ship becomes like a fit: what comes out, what goes in, and what of it is aboard already.
import type { Sheet } from '../bench/sheet.ts';
import type { Need } from '../market/loader.ts';

export type Rack = Sheet['racks'][number]['rack'] | 'drone_bay' | 'fighter_bay';
/** `fitted`: what is in slots, tubes and bays. `aboard`: ammunition and cargo. Both by type. */
export type Side = { fitted: Map<number, { rack: Rack; quantity: number }>; aboard: Map<number, number> };
export type Step = { type: number; rack: Rack; quantity: number };
/** So many of them are aboard already, also those that have just come out. */
export type Wanted = Need & { aboard: number };
export type Plan = { out: Step[]; in: (Step & Wanted)[]; load: Wanted[] };

const ORDER: Rack[] = ['subsystem', 'rig', 'high', 'medium', 'low', 'drone_bay', 'fighter_tube', 'fighter_bay'];

function inHold({ holds }: Pick<Sheet, 'holds'>): Map<number, number> {
  const hold = new Map<number, number>();
  for (const { place, parts } of holds) if (place === 'cargo') for (const { typeId, quantity } of parts) hold.set(typeId, (hold.get(typeId) ?? 0) + quantity);
  return hold;
}

/** `all` is everything in the ship, but not the ship. The same module counts the same whatever its mutation has rolled. */
export function sideOf(sheet: Pick<Sheet, 'racks' | 'holds'>, all: Need[]): Side {
  const fitted: Side['fitted'] = new Map();
  const add = (type: number, rack: Rack, quantity: number) => fitted.set(type, { rack, quantity: (fitted.get(type)?.quantity ?? 0) + quantity });
  for (const { rack, slots } of sheet.racks) for (const { part } of slots) if (part) add(part.typeId, rack, rack === 'fighter_tube' ? part.quantity : 1);
  for (const { place, parts } of sheet.holds) if (place === 'drone_bay' || place === 'fighter_bay') for (const part of parts) add(part.typeId, place, part.quantity);
  const aboard: Side['aboard'] = new Map();
  for (const { type, quantity } of all) aboard.set(type, (aboard.get(type) ?? 0) + quantity);
  for (const [type, { quantity }] of fitted) {
    const left = (aboard.get(type) ?? 0) - quantity;
    if (left > 0) aboard.set(type, left);
    else aboard.delete(type);
  }
  // A magazine that is not full any more is nothing to rebuild: what is loaded counts only when the hold has none of it.
  for (const [type, quantity] of inHold(sheet)) aboard.set(type, quantity);
  return { fitted, aboard };
}

export function planOf(from: Side, to: Side): Plan {
  const more = (these: Side, than: Side): Step[] =>
    [...these.fitted]
      .map(([type, { rack, quantity }]) => ({ type, rack, quantity: quantity - (than.fitted.get(type)?.quantity ?? 0) }))
      .filter(({ quantity }) => quantity > 0)
      .sort((a, b) => ORDER.indexOf(a.rack) - ORDER.indexOf(b.rack));
  const out = more(from, to);
  const pool = new Map(from.aboard);
  // A rig is destroyed when it comes out.
  for (const { type, rack, quantity } of out) if (rack !== 'rig') pool.set(type, (pool.get(type) ?? 0) + quantity);
  const take = (type: number, quantity: number) => {
    const aboard = Math.min(quantity, pool.get(type) ?? 0);
    pool.set(type, (pool.get(type) ?? 0) - aboard);
    return aboard;
  };
  return {
    out,
    in: more(to, from).map((step) => ({ ...step, aboard: take(step.type, step.quantity) })),
    load: [...to.aboard].map(([type, quantity]) => ({ type, quantity, aboard: take(type, quantity) })),
  };
}

/** One of several fits for the same ship. `all` is everything in it but its rigs, which nobody changes on the way. `hold` is what of it lies in the cargo hold. */
export type Load = { all: Map<number, number>; hold: Map<number, number> };

export function loadOf({ fitted, aboard }: Side, sheet: Pick<Sheet, 'holds'>): Load {
  const all = new Map(aboard);
  for (const [type, { rack, quantity }] of fitted) if (rack !== 'rig') all.set(type, (all.get(type) ?? 0) + quantity);
  return { all, hold: inHold(sheet) };
}

/** What lies in the cargo hold with each of them, when everything for all of them is aboard. In m³. */
export function holdsNeeded(loads: Load[], volumeOf: (type: number) => number): number[] {
  const pool = new Map<number, number>();
  for (const { all } of loads) for (const [type, quantity] of all) pool.set(type, Math.max(quantity, pool.get(type) ?? 0));
  return loads.map(({ all, hold }) => [...pool].reduce((sum, [type, most]) => sum + (most - (all.get(type) ?? 0) + (hold.get(type) ?? 0)) * volumeOf(type), 0));
}

/** What has to come from somewhere else, each type once. */
export function notAboard({ in: modules, load }: Plan): Need[] {
  const needs = new Map<number, number>();
  for (const { type, quantity, aboard } of [...modules, ...load]) if (quantity > aboard) needs.set(type, (needs.get(type) ?? 0) + quantity - aboard);
  return [...needs].map(([type, quantity]) => ({ type, quantity }));
}
