import type { Sde, SdeType } from '@eveshipfit/sde-loader';
import { baseOf } from '../sim/abyss.ts';
import { ATTR, FITTING_ATTR } from '../sim/attributes.ts';
import {
  calculateFit,
  FitImportError,
  isMomentary,
  MAX_FIT_ITEMS,
  withImportStates,
  type Calculation,
  type Fit,
  type FitItem,
  type Mutation,
  type State,
} from '../sim/engine.ts';
import { allSkills } from '../sim/skills.ts';
import { attr } from '../sim/stats.ts';

export type Rack = 'high' | 'medium' | 'low' | 'rig' | 'subsystem' | 'service';

/** The attribute of the ship that says how many slots a rack has. */
export const SLOTS: Record<Rack, number> = {
  high: FITTING_ATTR.hiSlots,
  medium: FITTING_ATTR.medSlots,
  low: FITTING_ATTR.lowSlots,
  rig: FITTING_ATTR.rigSlots,
  subsystem: FITTING_ATTR.maxSubSystems,
  service: FITTING_ATTR.serviceSlots,
};
/** The effects that make a module a weapon, and the attribute of the ship that says how many it takes. */
export const HARDPOINTS = [
  { kind: 'launcher', effect: 40, count: FITTING_ATTR.launcherSlotsLeft },
  { kind: 'turret', effect: 42, count: FITTING_ATTR.turretSlotsLeft },
] as const;
export const CHARGE_GROUPS = [FITTING_ATTR.chargeGroup1, FITTING_ATTR.chargeGroup2, FITTING_ATTR.chargeGroup3, FITTING_ATTR.chargeGroup4, FITTING_ATTR.chargeGroup5];

/**
 * The racks this ship has or something is in. Each slot holds an index into `fit.items`, null means empty.
 * Modules in slots the ship does not have follow in their place, a second module in one slot comes last.
 */
export function racks(fit: Fit, calc: Calculation, sde: Sde): { rack: Rack; slots: (number | null)[] }[] {
  return (Object.keys(SLOTS) as Rack[]).flatMap((rack) => {
    const slots = places(fit, rack, attr(calc.ship, SLOTS[rack]));
    return slots.length > 0 ? [{ rack, slots }] : [];
  });
}

/** The fighter tubes, like the slots of a rack. */
export function tubes(fit: Fit, calc: Calculation): (number | null)[] {
  return places(fit, 'fighter_tube', attr(calc.ship, FITTING_ATTR.fighterTubes));
}

function places(fit: Fit, type: Rack | 'fighter_tube', count: number): (number | null)[] {
  const slots: (number | null)[] = Array.from({ length: count }, () => null);
  const doubled: number[] = [];
  fit.items.forEach(({ slot }, index) => {
    if (slot.type !== type) return;
    while (slots.length <= slot.index) slots.push(null);
    if (slots[slot.index] === null) slots[slot.index] = index;
    else doubled.push(index);
  });
  return [...slots, ...doubled];
}

/**
 * Replaces what is in the slot, or with `chosen`, an index into `fit.items`, only that one of several in it.
 * Its charge and its state stay as far as the new module can have them. Into an empty slot it comes as an import puts it,
 * but what is there for moments only is online, and a weapon takes the charge of an equal one in the rack.
 */
export function putModule(fit: Fit, sde: Sde, rack: Rack, slot: number, typeId: number, chosen?: number): Fit {
  const type = knownType(sde, typeId);
  const oldIndex = chosen ?? fit.items.findIndex((item) => item.slot.type === rack && item.slot.index === slot);
  const old = fit.items[oldIndex];
  const beside = fit.items.find((item) => item.type_id === typeId && item.slot.type === rack && item.charge);
  const loaded = old ? old.charge : isWeapon(type) ? beside?.charge : undefined;
  const keepsCharge = loaded !== undefined && takesCharge(type, sde.type(loaded.type_id));
  const module: FitItem = {
    type_id: typeId,
    slot: { type: rack, index: slot },
    quantity: 1,
    state: 'active',
    ...(keepsCharge && { charge: loaded }),
  };
  const put = (item: FitItem) => (chosen === undefined ? putInSlot(fit, item) : changeItems(fit, [chosen], () => item));
  const others = put(module).items.filter((item) => item !== module);
  // Last, so that it gives way to the modules that are already active.
  const imported = withImportStates({ ...fit, items: [...others, module] }, allSkills(sde, 5));
  // The import moves fighters to the end.
  const { state } = imported.items.findLast((item) => item.slot.type === rack && item.slot.index === slot)!;
  return put({ ...module, state: old ? stateAfter(fit, sde, oldIndex, module, state) : isMomentary(baseOf(module, sde)!) ? lower(state, 'online') : state });
}

/** Puts many modules into empty slots at once, which takes one calculation and not one for each. Their states are those of `putModule`. */
export function addModules(fit: Fit, sde: Sde, modules: Pick<FitItem, 'type_id' | 'slot' | 'charge'>[]): Fit {
  if (modules.length === 0) return fit;
  const full = withItems(fit, [...fit.items, ...modules.map((module): FitItem => ({ ...module, quantity: 1, state: 'active' }))]);
  const imported = withImportStates(full, allSkills(sde, 5));
  return { ...full, items: full.items.map((item, i) => {
    if (i < fit.items.length) return item;
    const { state } = imported.items.findLast(({ slot }) => slot.type === item.slot.type && 'index' in slot && 'index' in item.slot && slot.index === item.slot.index)!;
    return { ...item, state: isMomentary(baseOf(item, sde)!) ? lower(state, 'online') : state };
  }) };
}

/** The empty slots this module can go into: for a weapon as many as there are hardpoints, and of some groups a ship may have only so many. */
export function freeSlots(fit: Fit, calc: Calculation, sde: Sde, rack: Rack, typeId: number): number[] {
  const type = knownType(sde, typeId);
  const fitted = fit.items.flatMap(({ slot, type_id }) => (slot.type in SLOTS ? (sde.type(type_id) ?? []) : []));
  const room = Math.min(
    // There is one of each kind.
    rack === 'subsystem' ? 1 : Infinity,
    (type.attributes.get(FITTING_ATTR.maxGroupFitted) ?? Infinity) - fitted.filter(({ groupId }) => groupId === type.groupId).length,
    ...HARDPOINTS.filter(({ effect }) => type.effectIds.has(effect)).map(
      ({ effect, count }) => attr(calc.ship, count) - fitted.filter(({ effectIds }) => effectIds.has(effect)).length,
    ),
  );
  return places(fit, rack, attr(calc.ship, SLOTS[rack]))
    .flatMap((index, slot) => (index === null ? [slot] : []))
    .slice(0, Math.max(0, room));
}

export function fillSlots(fit: Fit, sde: Sde, rack: Rack, slots: number[], typeId: number): Fit {
  return slots.reduce((filled, slot) => putModule(filled, sde, rack, slot, typeId), fit);
}

/** The module at `index` once more in each of these empty slots, with its charge, its values and its state as far as the ship allows. */
export function copyInto(fit: Fit, sde: Sde, index: number, slots: number[]): Fit {
  const source = fit.items[index]!;
  const rack = source.slot.type as Rack;
  return slots.reduce((filled, slot) => {
    const put = putModule(filled, sde, rack, slot, source.type_id);
    const at = put.items.findIndex((item) => item.slot.type === rack && item.slot.index === slot);
    const { state } = put.items[at]!;
    return changeItems(put, [at], () => ({ ...source, slot: { type: rack, index: slot }, state: runs(state) ? source.state : lower(state, source.state) }));
  }, fit);
}

const isWeapon = (type: SdeType | undefined) => HARDPOINTS.some(({ effect }) => type?.effectIds.has(effect));

const lower = (a: State, b: State) => (STATES.indexOf(a) < STATES.indexOf(b) ? a : b);

/** The state for `module` in the place of the item at `index`. `reached` is the highest one that breaks no limit, without heat. */
function stateAfter(fit: Fit, sde: Sde, index: number, module: FitItem, reached: State): State {
  const old = fit.items[index]!;
  const isBrief = (item: FitItem) => isMomentary(baseOf(item, sde)!);
  const start = isBrief(module) ? lower(reached, 'online') : reached;
  if (!sde.type(old.type_id)) return start;
  // With all skills, like an import.
  const character = { skills: allSkills(sde, 5) };
  if (runs(old.state)) {
    if (isBrief(module) && !isBrief(old)) return start;
    const heats = old.state === 'overload' && reached === 'active' && calculateFit({ ...fit, character, items: [module] }).items[0]!.max_state === 'overload';
    return heats ? 'overload' : reached;
  }
  const calc = calculateFit({ ...fit, character });
  // What it could not help is no choice, and what it started with is none either.
  const chosen = !heldBack(fit, calc, sde, index) && (old.state === 'offline' || (runs(calc.items[index]!.max_state) && !isBrief(old)));
  return chosen ? lower(reached, old.state) : start;
}

/** From the lowest to the highest. */
const STATES: State[] = ['offline', 'online', 'active', 'overload'];
export const runs = (state: State | undefined) => state === 'active' || state === 'overload';
const PROPULSION = 46;

/** The states the module at `index` can have, as the engine says it. None for what is always the same, like rigs. */
export function statesOf(fit: Fit, calc: Calculation, index: number): State[] {
  const { type } = fit.items[index]!.slot;
  return type === 'high' || type === 'medium' || type === 'low' || type === 'service'
    ? STATES.slice(0, STATES.indexOf(calc.items[index]!.max_state) + 1)
    : [];
}

/** The one after `state`, and after the last one the first. `back`: the one before. */
export function nextState(states: State[], state: State, back = false): State {
  return states[(states.indexOf(state) + (back ? states.length - 1 : 1)) % states.length] ?? state;
}

/**
 * Where the state button leads: the next state the ship allows. `refused` is the limit that keeps the module from the one that
 * comes first, and with nothing else to go to the state stays. A propulsion module is never refused, because the other makes way.
 */
export function loopState(fit: Fit, calc: Calculation, sde: Sde, index: number, back = false): { state: State; refused: GroupLimit | null } {
  const now = calc.items[index]!.state;
  const states = statesOf(fit, calc, index);
  let refused: GroupLimit | null = null;
  let state = nextState(states, now, back);
  while (state !== now) {
    const limit = limitOf(fit, calc, sde, index, state);
    if (!limit) break;
    refused ??= limit;
    state = nextState(states, state, back);
  }
  return { state, refused };
}

/** The limit of its group that the module would break in this state, together with the others as they are now. */
function limitOf(fit: Fit, calc: Calculation, sde: Sde, index: number, state: State): GroupLimit | null {
  const groupId = sde.type(fit.items[index]!.type_id)?.groupId;
  if (groupId === undefined || groupId === PROPULSION || state === 'offline') return null;
  const others = fit.items.flatMap(({ slot, type_id }, i) => (i !== index && slot.type in SLOTS && sde.type(type_id)?.groupId === groupId ? [calc.items[i]!.state] : []));
  const { attributes } = calc.items[index]!;
  const online = attributes.get(FITTING_ATTR.maxGroupOnline)?.value;
  if (online !== undefined && others.filter((other) => other !== 'offline').length >= online) return { limit: 'online', allowed: online, groupId };
  const active = attributes.get(FITTING_ATTR.maxGroupActive)?.value;
  return runs(state) && active !== undefined && others.filter(runs).length >= active ? { limit: 'active', allowed: active, groupId } : null;
}

/** Of the propulsion modules only one runs, so switching one on puts the others to online. Nothing else is ever changed along. */
export function switchTo(fit: Fit, sde: Sde, index: number, state: State): Fit {
  const drives = ({ slot, type_id }: FitItem) => slot.type === 'medium' && sde.type(type_id)?.groupId === PROPULSION;
  const others = runs(state) && drives(fit.items[index]!) ? fit.items.flatMap((item, i) => (i !== index && drives(item) && runs(item.state) ? [i] : [])) : [];
  return setState(setState(fit, others, 'online'), [index], state);
}

/** That many of the group can have the state at once. */
export type GroupLimit = { limit: 'online' | 'active'; allowed: number; groupId: number };

/** The limit of its group that keeps the module at `index` from the next state, null when nothing does. `calc` belongs to `fit`. */
export function heldBack(fit: Fit, calc: Calculation, sde: Sde, index: number): GroupLimit | null {
  const { state, max_state, attributes } = calc.items[index]!;
  const groupId = sde.type(fit.items[index]!.type_id)?.groupId;
  if (groupId === undefined || !(fit.items[index]!.slot.type in SLOTS)) return null;
  const fitted = fit.items.flatMap(({ slot, type_id }, i) => (slot.type in SLOTS && sde.type(type_id)?.groupId === groupId ? [calc.items[i]!.state] : []));
  const online = attributes.get(FITTING_ATTR.maxGroupOnline)?.value;
  if (state === 'offline' && online !== undefined && fitted.filter((other) => other !== 'offline').length >= online) {
    return { limit: 'online', allowed: online, groupId };
  }
  const active = attributes.get(FITTING_ATTR.maxGroupActive)?.value;
  if (!runs(state) && runs(max_state) && active !== undefined && fitted.filter(runs).length >= active) return { limit: 'active', allowed: active, groupId };
  return null;
}

/**
 * A module that could run now, but does not. Only where the ship limits a group and has more than one of it: there it may have
 * been held back. Anywhere else a module is off because somebody wants it.
 */
export function mayRun(fit: Fit, calc: Calculation, sde: Sde): number | null {
  const groupOf = (index: number) => sde.type(fit.items[index]!.type_id)?.groupId;
  const index = fit.items.findIndex((item, i) => {
    const { slot } = item;
    const { state, max_state, attributes } = calc.items[i]!;
    const type = baseOf(item, sde);
    return (
      slot.type in SLOTS && type && !isMomentary(type) && !runs(state) && runs(max_state) && attributes.has(FITTING_ATTR.maxGroupActive) &&
      attributes.get(FITTING_ATTR.maxGroupActive)!.value > 0 && !heldBack(fit, calc, sde, i) &&
      fit.items.some((other, j) => j !== i && other.slot.type in SLOTS && groupOf(j) === type.groupId)
    );
  });
  return index < 0 ? null : index;
}

/**
 * A module that something else kept from running before a change, and nothing does after it. It was no choice, so it is offered,
 * also when it is the only one of its group. Each `calc` belongs to its `fit`.
 */
export function freed(before: { fit: Fit; calc: Calculation }, after: { fit: Fit; calc: Calculation }, sde: Sde): number | null {
  const index = after.fit.items.findIndex((item, i) => {
    const { state, max_state } = after.calc.items[i]!;
    const type = baseOf(item, sde);
    const old = before.fit.items.indexOf(item);
    return (
      old >= 0 && !runs(state) && runs(max_state) && type && !isMomentary(type) &&
      heldBack(before.fit, before.calc, sde, old) !== null && heldBack(after.fit, after.calc, sde, i) === null
    );
  });
  return index < 0 ? null : index;
}

export function removeItem(fit: Fit, index: number): Fit {
  return { ...fit, items: fit.items.filter((_, i) => i !== index) };
}

export function setState(fit: Fit, indexes: number[], state: State): Fit {
  return changeItems(fit, indexes, (item) => ({ ...item, state }));
}

/** Another module or drone in the same places: a mutated one with its values, or null puts the ordinary one back. State and charge stay. */
export function setMutation(fit: Fit, indexes: number[], typeId: number, mutation: Mutation | null): Fit {
  return changeItems(fit, indexes, ({ mutation: _, ...item }) => ({ ...item, type_id: typeId, ...(mutation && { mutation }) }));
}

/** null unloads. */
export function setCharge(fit: Fit, indexes: number[], typeId: number | null): Fit {
  return changeItems(fit, indexes, ({ charge: _, ...item }) => (typeId === null ? item : { ...item, charge: { type_id: typeId } }));
}

/**
 * What is loaded together with the module at `index`, itself included. As in the game these are turrets and launchers of the
 * same type with the same charge. Everything else is loaded by itself: three command bursts are there for three charges.
 */
export function sameWeapons(fit: Fit, sde: Sde, index: number): number[] {
  const chargeIn = (i: number) => fit.items[i]?.charge?.type_id;
  return sameKind(fit, sde, index).filter((i) => chargeIn(i) === chargeIn(index));
}

/** All that can be loaded together with the module at `index`, itself included, whatever they hold now. */
export function sameKind(fit: Fit, sde: Sde, index: number): number[] {
  const weapon = fit.items[index];
  if (!weapon || !isWeapon(sde.type(weapon.type_id))) return [index];
  return fit.items.flatMap((item, i) => (item.type_id === weapon.type_id && item.slot.type === weapon.slot.type ? [i] : []));
}

/** 0 removes the item. */
export function setQuantity(fit: Fit, index: number, quantity: number): Fit {
  checkQuantity(quantity, 0);
  return quantity === 0 ? removeItem(fit, index) : changeItems(fit, [index], (item) => ({ ...item, quantity }));
}

/** Drones and fighters stay docked. An implant or booster replaces the one in its slot, and there is only ever one of it. */
export function addTo(
  fit: Fit,
  sde: Sde,
  place: 'drone_bay' | 'fighter_bay' | 'cargo' | 'implant' | 'booster',
  typeId: number,
  quantity: number,
): Fit {
  checkQuantity(quantity, 1);
  const type = knownType(sde, typeId);
  if (place === 'implant' || place === 'booster') {
    const index = type.attributes.get(place === 'implant' ? FITTING_ATTR.implantness : FITTING_ATTR.boosterness);
    if (index === undefined) throw new FitImportError('UNKNOWN_TYPE', `No ${place}: ${type.name}`, { typeName: type.name });
    return putInSlot(fit, { type_id: typeId, slot: { type: place, index }, quantity: 1, state: 'online' });
  }
  const item: FitItem = { type_id: typeId, slot: { type: place }, quantity, state: 'offline' };
  return joinStack(fit, item) ?? withItems(fit, [...fit.items, item]);
}

/** The same for drones and fighters, and starts them as far as ship and pilot allow. The rest stays docked, like what was docked before. `character` is the pilot, if not the one of the fit. */
export function addReady(fit: Fit, sde: Sde, place: 'drone_bay' | 'fighter_bay', typeId: number, quantity: number, character = fit.character): Fit {
  const added = addTo(fit, sde, place, typeId, quantity);
  const calculate = (next: Fit) => calculateFit({ ...next, ...(character && { character }) }, { validate: true });
  const docked = ({ type_id, slot, state, mutation }: FitItem) => type_id === typeId && slot.type === place && state === 'offline' && !mutation;
  if (place === 'drone_bay') {
    const index = added.items.findIndex(docked);
    const count = Math.min(quantity, launchable(added, calculate(added), index));
    return count > 0 ? moveDrones(added, index, count, 'active') : added;
  }
  const inTubes = ({ violations }: Calculation) =>
    violations!.reduce((sum, { rule }) => (rule.type === 'resource' && rule.resource.endsWith('fighter_tubes') ? sum + rule.used : sum), 0);
  let left = quantity;
  let ready = added;
  let calc = calculate(added);
  for (const [tube, inTube] of tubes(added, calc).entries()) {
    const index = ready.items.findIndex(docked);
    if (inTube !== null || left <= 0 || index < 0) continue;
    const launched = launchFighters(ready, sde, index, tube);
    const after = calculate(launched);
    // The ship has tubes for every kind of fighter, and no free one for this.
    if (inTubes(after) > inTubes(calc)) break;
    left -= launched.items.find(({ slot }) => slot.type === 'fighter_tube' && slot.index === tube)!.quantity ?? 1;
    [ready, calc] = [launched, after];
  }
  return ready;
}

/** How many drones of the stack at `index` ship and pilot can still launch. `calc` belongs to `fit`. */
export function launchable(fit: Fit, calc: Calculation, index: number): number {
  const launched = fit.items.reduce((sum, { slot, quantity = 1 }, i) => (slot.type === 'drone_bay' && calc.items[i]!.state === 'active' ? sum + quantity : sum), 0);
  const bandwidth = attr(calc.ship, ATTR.droneBandwidth) - attr(calc.ship, ATTR.droneBandwidthLoad);
  const each = attr(calc.items[index], FITTING_ATTR.droneBandwidthUsed);
  return Math.max(
    0,
    Math.min(
      fit.items[index]!.quantity ?? 1,
      attr(calc.character, FITTING_ATTR.maxActiveDrones) - launched,
      each > 0 ? Math.floor(bandwidth / each) : Infinity,
    ),
  );
}

/** Launches or docks that many drones of the stack at `index`, the rest stays as it is. */
export function moveDrones(fit: Fit, index: number, quantity: number, state: 'active' | 'offline'): Fit {
  const stack = fit.items[index];
  if (stack?.slot.type !== 'drone_bay' || stack.state === state) return fit;
  const rest = (stack.quantity ?? 1) - quantity;
  checkQuantity(quantity, 1);
  checkQuantity(rest, 0);
  const moved: FitItem = { ...stack, quantity, state };
  const joined = joinStack(fit, moved);
  if (joined) return setQuantity(joined, index, rest);
  if (rest === 0) return changeItems(fit, [index], () => moved);
  return withItems(fit, setQuantity(fit, index, rest).items.toSpliced(index + 1, 0, moved));
}

/**
 * Moves one squadron from the stack at `index` in the fighter bay into a tube, the rest stays.
 * What is in the tube goes back into the bay first.
 */
export function launchFighters(fit: Fit, sde: Sde, index: number, tube: number): Fit {
  if (fit.items[index]?.slot.type !== 'fighter_bay') return fit;
  const inTube = fit.items.findIndex(({ slot }) => slot.type === 'fighter_tube' && slot.index === tube);
  if (inTube >= 0) {
    const cleared = recallFighters(fit, inTube);
    const moved = cleared.items.length < fit.items.length && inTube < index;
    return launchFighters(cleared, sde, moved ? index - 1 : index, tube);
  }
  const stack = fit.items[index];
  const quantity = stack.quantity ?? 1;
  const size = Math.min(quantity, knownType(sde, stack.type_id).attributes.get(FITTING_ATTR.fighterSquadronMaxSize) ?? 1);
  const squadron: FitItem = { ...stack, slot: { type: 'fighter_tube', index: tube }, quantity: size, state: 'active' };
  if (size === quantity) return changeItems(fit, [index], () => squadron);
  return withItems(fit, [...setQuantity(fit, index, quantity - size).items, squadron]);
}

/** Puts the squadron at `index` back into the fighter bay, into a stack of the same kind if there is one. */
export function recallFighters(fit: Fit, index: number): Fit {
  const squadron = fit.items[index];
  if (squadron?.slot.type !== 'fighter_tube') return fit;
  const docked: FitItem = { ...squadron, slot: { type: 'fighter_bay' }, state: 'offline' };
  const joined = joinStack(fit, docked);
  return joined ? removeItem(joined, index) : changeItems(fit, [index], () => docked);
}

export function setMode(fit: Fit, typeId: number): Fit {
  return { ...fit, ship: { ...fit.ship, mode: typeId } };
}

/** In the place of what is in the same slot, so the other items keep their indexes. */
function putInSlot(fit: Fit, item: FitItem): Fit {
  const inSlot = ({ slot }: FitItem) =>
    slot.type === item.slot.type && 'index' in slot && 'index' in item.slot && slot.index === item.slot.index;
  const first = fit.items.findIndex(inSlot);
  if (first < 0) return withItems(fit, [...fit.items, item]);
  return { ...fit, items: fit.items.flatMap((old, i) => (i === first ? [item] : inSlot(old) ? [] : [old])) };
}

/** Adds the item to a stack that differs in nothing but the quantity, if there is one. Mutated items join only those they were taken from. */
function joinStack(fit: Fit, item: FitItem): Fit | undefined {
  const stack = fit.items.findIndex(
    (other) =>
      other.type_id === item.type_id &&
      other.slot.type === item.slot.type &&
      other.state === item.state &&
      other.mutation === item.mutation &&
      String(other.fighter_abilities) === String(item.fighter_abilities),
  );
  if (stack < 0) return undefined;
  return setQuantity(fit, stack, (fit.items[stack]!.quantity ?? 1) + (item.quantity ?? 1));
}

function changeItems(fit: Fit, indexes: number[], change: (item: FitItem) => FitItem): Fit {
  return { ...fit, items: fit.items.map((item, i) => (indexes.includes(i) ? change(item) : item)) };
}

function withItems(fit: Fit, items: FitItem[]): Fit {
  if (items.length > MAX_FIT_ITEMS) throw new FitImportError('TOO_LARGE', `The fit has more than ${MAX_FIT_ITEMS} items.`);
  return { ...fit, items };
}

/** The engine takes whole numbers of 32 bits only. */
function checkQuantity(quantity: number, least: 0 | 1): void {
  if (!(Number.isInteger(quantity) && quantity >= least && quantity < 2 ** 32)) {
    throw new RangeError(`Not a quantity from ${least} to ${2 ** 32 - 1}: ${quantity}`);
  }
}

function knownType(sde: Sde, typeId: number): SdeType {
  const type = sde.type(typeId);
  if (!type) throw new FitImportError('UNKNOWN_TYPE', `Unknown item: ${typeId}`, { typeName: String(typeId) });
  return type;
}

/** The engine's rules `charge_group`, `charge_size` and `charge_capacity`. */
export function takesCharge(module: SdeType, charge: SdeType | undefined): boolean {
  if (!charge) return false;
  const size = module.attributes.get(FITTING_ATTR.chargeSize);
  const chargeSize = charge.attributes.get(FITTING_ATTR.chargeSize);
  return (
    CHARGE_GROUPS.some((group) => module.attributes.get(group) === charge.groupId) &&
    (size === undefined || chargeSize === undefined || size === chargeSize) &&
    (charge.volume ?? 0) <= (module.capacity ?? 0)
  );
}
