// What could take the place of a part, what that changes, and how all gaps of a fit are filled at once.
import type { Sde, SdeType } from '@eveshipfit/sde-loader';
import type { Bench } from '../bench/bench.svelte.ts';
import { ODD, placeOf, sizeOf } from '../bench/catalog.ts';
import { changesOf, CORE_KEYS, MORE_KEYS, type Change } from '../bench/compare.ts';
import { HARDPOINTS, putModule, setCharge, SLOTS, takesCharge, type Rack } from '../bench/edit.ts';
import { factsOf } from '../bench/facts.ts';
import { number } from '../bench/format.ts';
import { newlyBroken } from '../bench/implants.ts';
import { LATER_TEXTS } from '../bench/latertexts.ts';
import { reasonText, TEXTS } from '../bench/texts.ts';
import { ATTR, FITTING_ATTR } from '../sim/attributes.ts';
import { calculateFit, type Calculation, type Fit, type State, type Violation } from '../sim/engine.ts';
import { attr, chargesOf, statsFrom, strongestRepair, type FitStats } from '../sim/stats.ts';
import type { Need } from './loader.ts';
import { partsOf } from './parts.ts';
import { UNNAMED } from './type-names.ts';

/** Nobody reads more of them. */
const MOST = 40;
/** A blaster takes 56 sorts, and what is cut off nobody finds. */
const MOST_CHARGES = 80;
/** Officer and deadspace modules: what is missing or too dear is hardly replaced by one of them. */
const RARE = [5, 6];
/** Tech II and faction. */
const BETTER = [2, 4];
/** Units for which 1 changes nothing. */
const FACTORS = [104, 108, 109, 111];
/** Attributes about fitting it and what it takes, not about what it does. */
const BESIDE = /^(cpu|power|capacitorNeed|hp|mass|slots|upgradeCost|drawback|techLevel|metaLevel|mainColor|required|canFit|fitsTo|heat|overload|disallow|maxGroup|launcherGroup|rigSize|implantness|boosterness|chargeRate|reloadTime)/;
/** Attributes that say what it is for: nothing in them is more or less. */
const PURPOSE = /^(chargeGroup\d|warfareBuff\dID|compressibleItemsTypeList)$/;
const MODULE = 7;
const DAMAGE = [114, 116, 117, 118];
const SIGNATURES = [554, 983];
const CAPACITOR_NEED = 6;
/** Only versions of the part do its job, whatever the effects say: Data Miners (relic or data), Strip Miner (ore or ice), Cynosural Field Generator, ECM (one kind of sensor each). */
const ONLY_VERSIONS = [538, 464, 658, 201];
/** Here the versions have jobs of their own: Cloaking Device (warping cloaked), and all subsystems by their category. */
const [CLOAK, SUBSYSTEM] = [330, 32];

/**
 * Whether `next` does what `old` does, as far as the game data say: it has all of its effects and changes the same attributes in
 * the same direction. It may do more. Guns, ammunition and drones that deal damage do the same whatever kind of damage it is.
 */
export function sameJob(sde: Sde, old: SdeType, next: SdeType): boolean {
  const deals = ({ attributes }: SdeType) => DAMAGE.some((id) => (attributes.get(id) ?? 0) > 0);
  const place = placeOf(old);
  if (place === 'fighter_bay' || HARDPOINTS.some(({ effect }) => old.effectIds.has(effect) && next.effectIds.has(effect))) return true;
  if ((place === 'charge' || place === 'drone_bay') && deals(old) && deals(next)) return true;
  const direction = ({ attributes }: SdeType, id: number) => {
    const value = attributes.get(id);
    return value === undefined ? 0 : Math.sign(value - (FACTORS.includes(sde.attribute(id)?.unitId ?? 0) ? 1 : 0));
  };
  return (
    // Effects below 0 are steps of the engine.
    [...old.effectIds].every((id) => id < 0 || next.effectIds.has(id) || sde.effect(id)?.category === 'overload' || sde.effect(id)?.name.startsWith('drawback')) &&
    [...old.attributes].every(([id, value]) => {
      const name = sde.attribute(id)?.name ?? '';
      if (BESIDE.test(name)) return true;
      return PURPOSE.test(name) ? next.attributes.get(id) === value : direction(old, id) === 0 || direction(old, id) === direction(next, id);
    })
  );
}

/**
 * What can stand in for a type: its variants first, then others of the same group. Always the same slot and the same size.
 * Everything is on the market, so nothing of it is mutated or unpublished, and there the slots of implants stand apart. `modules`: what a charge is loaded in, because
 * they say which other groups of charges go there.
 */
export function candidates(sde: Sde, typeId: number, modules: number[] = []): number[] {
  const type = sde.type(typeId);
  if (!type) return [];
  const place = placeOf(type);
  const isCharge = place === 'charge';
  const size = (one: SdeType) => (isCharge ? one.attributes.get(FITTING_ATTR.chargeSize) : sizeOf(one, one.name.toLowerCase()));
  const own = size(type);
  const loaded = modules.flatMap((id) => sde.type(id) ?? []);
  const may = (one: SdeType) =>
    one.id !== typeId && one.published && one.marketGroupId !== undefined && placeOf(one) === place && loaded.every((module) => takesCharge(module, one));
  const variants = sde.variations(typeId).filter((one) => may(one) && (size(one) === own || size(one) === undefined || own === undefined));
  const groups = isCharge ? new Set([type.groupId, ...loaded.flatMap((module) => CHARGES.flatMap((id) => module.attributes.get(id) ?? []))]) : [type.groupId];
  // Where the size is not known, the market has it: plates of 800 and 1600 mm stand apart there. Of scramblers for capitals only the volume tells.
  const near = (a = 0, b = 0, most = 10) => a <= b * most && b <= a * most;
  // Hardeners against all kinds of damage stand apart from those against one. Of about the same needs, because a small plate does the job of a large one, too.
  const asHungry = (one: SdeType) => [FITTING_ATTR.power, FITTING_ATTR.cpu].every((id) => near(one.attributes.get(id), type.attributes.get(id), 1.6));
  const isGun = HARDPOINTS.some(({ effect }) => type.effectIds.has(effect));
  const inMarket = (one: SdeType) => one.marketGroupId === type.marketGroupId || (type.categoryId === MODULE && !isGun && asHungry(one) && sameJob(sde, type, one));
  const alike = (one: SdeType) => size(one) === own && (isCharge || own !== undefined || (near(one.volume, type.volume) && inMarket(one)));
  const rank = (one: SdeType) =>
    Number(ODD.test(one.name.toLowerCase())) * 4 +
    (isCharge ? Number(!BETTER.includes(one.metaGroupId ?? 0)) : Number(one.marketGroupId !== type.marketGroupId) * 2 + Number(RARE.includes(one.metaGroupId ?? 0)));
  const others = [...groups]
    .flatMap((group) => [...sde.typesInGroup(group)])
    .filter((one) => may(one) && alike(one) && !variants.includes(one))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en'));
  return [...variants, ...others].slice(0, isCharge ? MOST_CHARGES : MOST).map(({ id }) => id);
}
const CHARGES = [FITTING_ATTR.chargeGroup1, FITTING_ATTR.chargeGroup2, FITTING_ATTR.chargeGroup3, FITTING_ATTR.chargeGroup4, FITTING_ATTR.chargeGroup5];

/** Where a type is in a fit. `charge`: it is loaded in the item. */
export type Use = { index: number; charge: boolean };

/** Everywhere but the hull itself. */
export function usesOf(fit: Fit, typeId: number): Use[] {
  return fit.items.flatMap(({ type_id, charge }, index) => [
    ...(type_id === typeId ? [{ index, charge: false }] : []),
    ...(charge?.type_id === typeId ? [{ index, charge: true }] : []),
  ]);
}

/** The same fit with another type in these places. No item gets another index, and nothing else changes. */
export function swap(fit: Fit, sde: Sde, uses: Use[], typeId: number): Fit {
  const type = sde.type(typeId);
  const limited = (one: SdeType | undefined) => one?.attributes.has(FITTING_ATTR.maxGroupActive) || one?.attributes.has(FITTING_ATTR.maxGroupOnline);
  /** Eight equal guns become eight equal guns, so the engine is asked for the state of the first one only. */
  const states = new Map<string, State>();
  return uses.reduce((next, { index, charge }) => {
    if (charge) return setCharge(next, [index], typeId);
    const { slot, state: before, quantity, charge: loaded, ...item } = next.items[index]!;
    const put = (one: Fit['items'][number]) => ({ ...next, items: next.items.with(index, one) });
    if (!(slot.type in SLOTS) || !('index' in slot)) {
      const most = slot.type === 'fighter_tube' ? (type?.attributes.get(FITTING_ATTR.fighterSquadronMaxSize) ?? Infinity) : Infinity;
      return put({ type_id: typeId, slot, state: before, ...(quantity !== undefined && { quantity: Math.min(quantity, most) }) });
    }
    const key = `${item.type_id} ${before}`;
    const state = states.get(key);
    if (state && type) return put({ type_id: typeId, slot, quantity: 1, state, ...(loaded && takesCharge(type, sde.type(loaded.type_id)) && { charge: loaded }) });
    const changed = putModule(next, sde, slot.type as Rack, slot.index, typeId, index);
    if (!limited(type) && !limited(sde.type(item.type_id))) states.set(key, changed.items[index]!.state!);
    return changed;
  }, fit);
}

/** What is needed of the workbench. */
export type Flight = Pick<Bench, 'sde' | 'fit' | 'flown' | 'calc' | 'stats' | 'fly'>;
const CORE = ['dps', 'ehp', 'repair', 'capacitor', 'speed'] as const;
type Core = (typeof CORE)[number];

/** So many of a type the whole fit needs, and so many of them it needs already. */
export type Added = { type: number; quantity: number; had: number };

/** What has to be asked for to know the price of what is added. */
export const needsFor = (added: Added[]): Need[] => added.flatMap(({ type, quantity, had }) => [{ type, quantity }, ...(had > 0 ? [{ type, quantity: had }] : [])]);

export type Judged = {
  typeId: number;
  /** The same part in another version, as the game data say. */
  variant: boolean;
  /** It does what the part does that it takes the place of. */
  same: boolean;
  /** It breaks no rule that was not broken before. What the pilot has not trained is no such rule. */
  fits: boolean;
  /** Why it does not, with the exact amount. */
  reasons: string[];
  /** What the pilot lacks for it. */
  skills: string[];
  /** What does not stay as it was: another state, or a charge it does not take. */
  notes: string[];
  /** DPS, EHP, EHP/s, m/s, and for the capacitor GJ/s: what it gains less what is used, at best. */
  delta: Record<Core, number>;
  /** The same in words. */
  core: Change[];
  /** Other values that change. */
  more: Change[];
  /** What the part itself does otherwise, with what it was before. A word only where everybody finds the same better. */
  facts: { label: string; before: string | null; after: string | null; word?: string }[];
  /** How far from the fit of now: the five deviations together, each from 0 to 1. `gain`: the same, less what gets worse. */
  off: number;
  gain: number;
  /** How far the values of the type itself are away, for those that leave the five as they are. */
  apart: number;
  /** So many pieces of it the whole fit needs. */
  quantity: number;
  /** What has to be bought: the part itself first, then ammunition the fit needs more of with it. */
  added: Added[];
  uses: Use[];
  fit: Fit;
  stats: FitStats;
  /** It lacks nothing but CPU, powergrid or calibration, and another change can give that back. */
  tight: boolean;
};

/** What happens with `typeId` in these places, calculated with the pilot. */
export function judge(bench: Flight, uses: Use[], typeId: number): Judged {
  const { sde } = bench;
  const old = bench.fit.items[uses[0]!.index]!;
  const oldType = uses[0]!.charge ? old.charge!.type_id : old.type_id;
  const after = tryOut(bench, swap(bench.fit, sde, uses, typeId));
  const { stats, calc, flown, fit, broken } = after;
  const nameOf = (id: number) => sde.type(id)?.name ?? UNNAMED.type(id);
  const value = (key: Core, { dps, ehp, repair, capacitor, speed }: FitStats) =>
    ({ dps: dps.total, ehp, repair: repair[strongestRepair({ repair })].effective, capacitor: capacitor.peakDelta, speed })[key];
  const shares = CORE.map((key) => {
    if (key !== 'capacitor') return share(value(key, bench.stats), value(key, stats));
    const [a, b] = [bench.stats.capacitor, stats.capacitor];
    if (a.stable !== b.stable) return b.stable ? 1 : -1;
    return a.stable ? share(a.stablePercent ?? 0, b.stablePercent ?? 0) : share(a.lastsSeconds ?? 0, b.lastsSeconds ?? 0);
  });
  const first = uses[0]!.index;
  const isDrone = old.slot.type === 'drone_bay';
  const inSlot = !uses[0]!.charge && old.slot.type in SLOTS;
  const partFacts = (of: Fit, result: Calculation) => [
    ...factsOf(of, result, sde, first),
    ...(isDrone ? [{ label: LATER_TEXTS.alternatives.droneSpeed, value: `${number(attr(result.items[first], ATTR.maxVelocity))} m/s` }] : []),
  ];
  const facts =
    (inSlot || isDrone || uses[0]!.charge) && bench.calc.items[first]
      ? changedFacts(partFacts(bench.flown, bench.calc), partFacts(flown, calc)).map((fact) => {
          const less = lessIsBetter(fact.label)?.reduce((sum, id) => sum + attr(bench.calc.items[first], id) - attr(calc.items[first], id), 0) ?? 0;
          return less === 0 ? fact : { ...fact, word: less > 0 ? TEXTS.compare.better : TEXTS.compare.worse };
        })
      : [];
  const states = new Set(uses.flatMap(({ index, charge }) => {
    const [was, is] = [bench.calc.items[index]?.state, calc.items[index]?.state];
    return !charge && fit.items[index]!.slot.type in SLOTS && was && is && was !== is ? [LATER_TEXTS.alternatives.otherState(TEXTS.edit.states[is], TEXTS.edit.states[was])] : [];
  }));
  const mutated = uses.some(({ index, charge }) => !charge && bench.fit.items[index]!.mutation);
  const lost = new Set(uses.flatMap(({ index, charge }) => {
    const before = bench.fit.items[index]!.charge;
    return !charge && before && !fit.items[index]!.charge ? [LATER_TEXTS.alternatives.noCharge(nameOf(before.type_id))] : [];
  }));
  const skills = new Map<number, number>();
  for (const { target, rule } of calc.violations ?? []) {
    if (rule.type !== 'skill' || target.type === 'ship' || flown.items[target.index]?.type_id !== fit.items[target.index]?.type_id || !uses.some(({ index, charge }) => index === target.index && charge === (target.type === 'charge'))) continue;
    skills.set(rule.type_id, Math.max(rule.required, skills.get(rule.type_id) ?? 0));
  }
  const [was, needs] = [needsOf(bench.fit, bench.calc, sde), needsOf(fit, calc, sde)];
  const quantity = needs.get(typeId) ?? 0;
  const [before, next] = [sde.type(oldType)!, sde.type(typeId)!];
  const variant = sde.variations(oldType).some(({ id }) => id === typeId);
  const versionsDiffer = before.groupId === CLOAK || before.categoryId === SUBSYSTEM;
  return {
    typeId,
    variant,
    same: (variant && !versionsDiffer) || (!ONLY_VERSIONS.includes(before.groupId) && sameJob(sde, before, next)),
    fits: broken.length === 0,
    reasons: [...new Set(broken.map(({ rule }) => reasonText(rule, nameOf, (id) => sde.group(id)?.name ?? UNNAMED.group(id))))],
    skills: [...skills].map(([id, level]) => `${nameOf(id)} ${level}`),
    notes: [...lost, ...states, ...(mutated ? [LATER_TEXTS.alternatives.noRoll] : [])],
    delta: Object.fromEntries(CORE.map((key) => [key, value(key, stats) - value(key, bench.stats)])) as Judged['delta'],
    core: changesOf(bench.stats, stats, CORE_KEYS),
    // What the part says itself is not said again for the whole ship.
    more: changesOf(bench.stats, stats, MORE_KEYS).filter(({ better, label }) => better !== 'same' && !facts.some((fact) => fact.label === label)),
    facts,
    off: shares.reduce((sum, one) => sum + Math.abs(one), 0),
    gain: shares.reduce((sum, one) => sum + one, 0),
    apart: apart(before, next),
    quantity,
    added: addedOf(was, needs, [typeId]),
    uses,
    fit,
    stats,
    tight: broken.every(({ rule }) => rule.type === 'resource' && TIGHT.some((resource) => resource === rule.resource)),
  };
}

type Tried = { fit: Fit; flown: Fit; calc: Bench['calc']; stats: FitStats; broken: Violation[] };

function tryOut(bench: Flight, fit: Fit): Tried {
  const flown = bench.fly(fit);
  const calc = calculateFit(flown, { validate: true });
  const stats = statsFrom(flown, calc);
  return { fit, flown, calc, stats, broken: newlyBroken(bench.stats.violations, stats.violations) };
}

/** Everything the fit needs, by type. */
function needsOf(fit: Fit, calc: Calculation, sde: Sde): Map<number, number> {
  const needs = new Map<number, number>();
  for (const { type, quantity } of partsOf(fit, calc, sde)) needs.set(type, (needs.get(type) ?? 0) + quantity);
  return needs;
}

/** What the fit needs more of than before, `first` before the rest. */
function addedOf(before: Map<number, number>, after: Map<number, number>, first: number[]): Added[] {
  return [...new Set([...first, ...after.keys()])].flatMap((type) => {
    const [had, quantity] = [before.get(type) ?? 0, after.get(type) ?? 0];
    return quantity > had ? [{ type, quantity, had }] : [];
  });
}

/** Facts of a part whose words need no thought, with their attributes. */
function lessIsBetter(label: string): number[] | undefined {
  const { capacitor, attributes } = LATER_TEXTS.facts;
  if (label === capacitor) return [CAPACITOR_NEED];
  return label === new Map<number, string>(attributes).get(SIGNATURES[0]!) ? SIGNATURES : undefined;
}

/** From -1 to 1, 0 for the same. Below what is shown nothing has changed. */
function share(a: number, b: number): number {
  const most = Math.max(Math.abs(a), Math.abs(b));
  return most < 0.05 || Math.abs(b - a) < 0.05 ? 0 : Math.max(-1, Math.min(1, (b - a) / most));
}

/** The mean deviation of the values both have. */
function apart(a: SdeType, b: SdeType): number {
  const shares = [...a.attributes].flatMap(([id, value]) => (b.attributes.has(id) ? [Math.abs(share(value, b.attributes.get(id)!))] : []));
  return shares.length > 0 ? shares.reduce((sum, one) => sum + one, 0) / shares.length : 1;
}

function changedFacts(before: ReturnType<typeof factsOf>, after: ReturnType<typeof factsOf>): Judged['facts'] {
  // The needs are said as what stays free, the DPS and the name of the charge are said already.
  const plain = (facts: typeof before) => new Map(facts.flatMap(({ label, value, charge }) => (charge || label === LATER_TEXTS.facts.charge || label === LATER_TEXTS.facts.needs || label === 'DPS' ? [] : [[label, value]])));
  const [was, is] = [plain(before), plain(after)];
  return [...new Set([...is.keys(), ...was.keys()])].flatMap((label) =>
    was.get(label) === is.get(label) ? [] : [{ label, before: was.get(label) ?? null, after: is.get(label) ?? null }],
  );
}

export type Order = 'similar' | 'cheap' | 'there' | 'strong';
/** `price`: ISK for all of them, null when they are not to be had. */
export type Offered = { price: number | null; owned: boolean };

/** What the pilot can use comes first, whatever is asked for, and among equals the versions of the same part. */
export function sorted(judged: Judged[], order: Order, offer: (one: Judged) => Offered): Judged[] {
  const price = (one: Judged) => offer(one).price ?? Infinity;
  const by: Record<Order, (a: Judged, b: Judged) => number> = {
    similar: () => 0,
    cheap: (a, b) => compare(price(a), price(b)),
    there: (a, b) => rankOf(offer(a)) - rankOf(offer(b)),
    strong: (a, b) => b.gain - a.gain,
  };
  return judged.toSorted((a, b) => Number(a.skills.length > 0) - Number(b.skills.length > 0) || by[order](a, b) || Number(b.variant) - Number(a.variant) || a.off - b.off || a.apart - b.apart);
}
const compare = (a: number, b: number) => (a === b ? 0 : a - b);
/** What somebody has already need not be fetched. */
const rankOf = ({ price, owned }: Offered) => (owned ? 0 : price !== null ? 1 : 2);

/**
 * What a gap can be filled with, the most similar first (ammunition: what changes the damage least), and only what does the same. Too much CPU is no reason yet: what fills
 * another gap can give it back. What only lacks a skill comes last, to be named. `gaps`: all of them, because ammunition that is missing itself need not stay.
 */
export async function optionsFor(bench: Flight, gap: number, rest: () => Promise<void>, gaps: number[] = [gap]): Promise<Judged[]> {
  await rest();
  const uses = usesOf(bench.fit, gap);
  const options: Judged[] = [];
  for (const typeId of uses.length > 0 ? candidates(bench.sde, gap, modulesOf(bench.fit, uses)) : []) {
    const judged = judge(bench, uses, typeId);
    // Without its charge something would change that can be had.
    const keeps = lostCharges(bench.fit, judged).every((charge) => gaps.includes(charge));
    if (judged.same && keeps && judged.tight && (judged.skills.length === 0 || judged.fits)) options.push(judged);
    await rest();
  }
  const type = bench.sde.type(gap);
  if (!type || placeOf(type) !== 'charge') return sorted(options, 'similar', () => ({ price: null, owned: false }));
  // As exact as it is shown. Another version of ammunition is not nearer than another sort.
  const loses = ({ delta }: Judged) => Math.round(Math.abs(delta.dps) * 10);
  const isOtherKind = ({ typeId }: Judged) => Number(damageKind(bench.sde.type(typeId)!) !== damageKind(type));
  return options.toSorted((a, b) => Number(a.skills.length > 0) - Number(b.skills.length > 0) || loses(a) - loses(b) || isOtherKind(a) - isOtherKind(b) || a.off - b.off || a.apart - b.apart);
}
/** The attribute of the damage it deals most of. */
const damageKind = ({ attributes }: SdeType) => DAMAGE.reduce((most, id) => ((attributes.get(id) ?? 0) > (attributes.get(most) ?? 0) ? id : most));

/** Ammunition the new part does not take. */
export const lostCharges = (before: Fit, { uses, fit }: Judged) => uses.flatMap(({ index }) => (fit.items[index]!.charge ? [] : (before.items[index]!.charge?.type_id ?? [])));

/** `quantity`: so many pieces take the place of the old ones. */
export type Filled = { fit: Fit; stats: FitStats; core: Change[]; swaps: { from: number; to: number; quantity: number }[]; added: Added[] };

/** Combinations that are looked at with the numbers alone, and those the engine calculates. */
const [MOST_LOOKS, MOST_TRIES] = [3000, 30];

/**
 * Fills all gaps that have an option which can be had, and calculates the whole fit again. Never changes anything else and never
 * gives a fit that breaks a rule or needs a skill it did not before: then it says why not. `open`: gaps that nothing can fill.
 * `untrained`: in words, those that something could fill if the pilot had the skills.
 */
export async function fillGaps(
  bench: Flight,
  options: Map<number, Judged[]>,
  /** Whether so many of a type can be had. */
  has: (typeId: number, quantity: number) => boolean,
  rest: () => Promise<void>,
): Promise<(Filled | { reason: string }) & { open: number[]; untrained: string[] }> {
  const { sde } = bench;
  const toBeHad = [...options].map(([gap, all]) => ({ gap, all: all.filter(({ typeId, quantity }) => !options.has(typeId) && has(typeId, quantity)) }));
  const there = toBeHad.map(({ gap, all }) => ({ gap, all: all.filter(({ skills }) => skills.length === 0) }));
  // A gun that throws out its missing ammunition needs some that it takes and that can be had.
  const takes = (gun: number, charge: number) => takesCharge(sde.type(gun)!, sde.type(charge));
  for (const one of there) {
    one.all = one.all.filter((gun) => lostCharges(bench.fit, gun).every((lost) => there.find(({ gap }) => gap === lost)?.all.some(({ typeId }) => takes(gun.typeId, typeId))));
  }
  const gaps = there.filter(({ all }) => all.length > 0);
  const nameOf = (id: number) => sde.type(id)?.name ?? UNNAMED.type(id);
  const [open, untrained]: [number[], string[]] = [[], []];
  for (const [i, { gap, all }] of there.entries()) {
    if (all.length > 0) continue;
    const wanted = toBeHad[i]!.all.find(({ skills }) => skills.length > 0);
    if (wanted) untrained.push(LATER_TEXTS.alternatives.untrained(nameOf(gap), nameOf(wanted.typeId), wanted.skills));
    else open.push(gap);
  }
  if (gaps.length === 0) {
    const reason = untrained.length === 0 ? LATER_TEXTS.alternatives.nothing : [...untrained, ...(open.length > 0 ? [LATER_TEXTS.alternatives.open_(open.map(nameOf))] : [])].join(' ');
    return { reason, open, untrained };
  }

  const free = (stats: FitStats) => TIGHT.map((resource) => stats.resources[resource].total - stats.resources[resource].used);
  const now = free(bench.stats);
  const costs = new Map(gaps.flatMap(({ all }) => all.map((one) => [one, free(one.stats).map((left, i) => now[i]! - left)])));
  const lacks = (chosen: Judged[]) => now.map((left, i) => chosen.reduce((sum, one) => sum + costs.get(one)![i]!, 0) - Math.max(0, left));

  const was = needsOf(bench.fit, bench.calc, sde);
  let reason: string | null = null;
  let stays = open;
  let tries = 0;
  const tried = new Set<string>();
  const attempt = (chosen: Judged[]): Filled | null => {
    const key = chosen.map(({ typeId }) => typeId).join();
    if (tried.has(key)) return null;
    tried.add(key);
    // In the places of now: a gun that does not take the old ammunition is empty until the new one comes. So the order does not matter.
    const fit = chosen.reduce((next, { uses, typeId }) => swap(next, sde, uses, typeId), bench.fit);
    // The engine would say so too, but it has only so many tries.
    if (!fit.items.every(({ type_id, charge }, i) => (charge ? type_id === bench.fit.items[i]!.type_id || takes(type_id, charge.type_id) : !bench.fit.items[i]!.charge))) return null;
    tries++;
    const done = tryOut(bench, fit);
    if (done.broken.length > 0) {
      const all = done.broken.map(({ rule }) => reasonText(rule, (id) => sde.type(id)?.name ?? '', (id) => sde.group(id)?.name ?? ''));
      reason ??= LATER_TEXTS.alternatives.notTogether([...new Set(all)]);
      return null;
    }
    const known = new Map(bench.stats.missingSkills.map(({ typeId, required }) => [typeId, required]));
    const unable = done.stats.missingSkills.some(({ typeId, required }) => required > (known.get(typeId) ?? 0));
    const placed = ({ index, charge }: Use) => (charge ? Math.max(1, chargesOf(done.calc.items[index])) : (fit.items[index]!.quantity ?? 1));
    const swaps = gaps.map(({ gap }, i) => ({ from: gap, to: chosen[i]!.typeId, quantity: chosen[i]!.uses.reduce((sum, use) => sum + placed(use), 0) }));
    // Two gaps can have the same answer, and a magazine another size. What there is not enough of already is no new gap.
    const added = addedOf(was, needsOf(fit, done.calc, sde), swaps.map(({ to }) => to));
    if (unable) return null;
    const short = added.filter(({ type, quantity, had }) => !has(type, quantity) && (had === 0 || has(type, had)));
    if (short.length > 0) {
      if (!reason) [reason, stays] = [LATER_TEXTS.alternatives.notEnough(short.map(({ type, quantity }) => `${number(quantity)} × ${sde.type(type)?.name}`)), [...options.keys()]];
      return null;
    }
    return { fit, stats: done.stats, core: changesOf(bench.stats, done.stats, CORE_KEYS), swaps, added };
  };

  // The most similar ones first, as long as CPU, powergrid and calibration can be enough for all together.
  for (const chosen of combinations(gaps.map(({ all }) => all))) {
    if (tries >= MOST_TRIES) break;
    await rest();
    if (lacks(chosen).some((lack) => lack > 0.05)) continue;
    const filled = attempt(chosen);
    if (filled) return { ...filled, open, untrained };
  }
  // If anything is enough, it is what needs the least.
  for (const least of [(one: Judged) => costs.get(one)![0]!, (one: Judged) => costs.get(one)![1]!, (one: Judged) => costs.get(one)![2]!, (one: Judged) => costs.get(one)!.reduce((sum, cost, i) => sum + cost / (bench.stats.resources[TIGHT[i]!].total || 1), 0)]) {
    const filled = attempt(gaps.map(({ all }) => all.reduce((best, one) => (least(one) < least(best) ? one : best))));
    if (filled) return { ...filled, open, untrained };
    await rest();
  }
  return { reason: reason ?? LATER_TEXTS.alternatives.nothing, open: stays, untrained };
}

/** Ahead of every deviation there is. */
const AHEAD = 100;

/**
 * Fills only the `chosen` ones of all gaps in `options`. Each keeps what it was `shown` with, as long as that goes without the rest.
 * What is missing itself fills no other gap, chosen or not.
 */
export function fillSome(bench: Flight, options: Map<number, Judged[]>, shown: Filled['swaps'], chosen: number[], has: (typeId: number, quantity: number) => boolean, rest: () => Promise<void>): ReturnType<typeof fillGaps> {
  const some = chosen.map((gap): [number, Judged[]] => {
    const to = shown.find(({ from }) => from === gap)?.to;
    const all = options.get(gap)!.filter(({ typeId }) => !options.has(typeId));
    return [gap, [...all.flatMap((one) => (one.typeId === to ? { ...one, off: one.off - AHEAD } : [])), ...all.filter(({ typeId }) => typeId !== to)]];
  });
  return fillGaps(bench, new Map(some), has, rest);
}

/** One option of each gap, the smallest deviation of all together first. */
function* combinations(gaps: Judged[][]): Generator<Judged[]> {
  const make = (at: number[]) => {
    const chosen = at.map((option, gap) => gaps[gap]![option]!);
    return { at, chosen, off: chosen.reduce((sum, { off, apart }) => sum + off + apart / 1000, 0) };
  };
  const waiting = [make(gaps.map(() => 0))];
  for (let looks = 0; waiting.length > 0 && looks < MOST_LOOKS; looks++) {
    const next = waiting.splice(waiting.reduce((best, one, i) => (one.off < waiting[best]!.off ? i : best), 0), 1)[0]!;
    yield next.chosen;
    // Only from the last one that was moved on, so that none comes twice.
    for (let gap = Math.max(0, next.at.findLastIndex((option) => option > 0)); gap < gaps.length; gap++) {
      if (next.at[gap]! + 1 < gaps[gap]!.length) waiting.push(make(next.at.with(gap, next.at[gap]! + 1)));
    }
  }
}

const TIGHT = ['cpu', 'powergrid', 'calibration'] as const;
/** What charges are loaded in. */
export const modulesOf = (fit: Fit, uses: Use[]) => [...new Set(uses.flatMap(({ index, charge }) => (charge ? [fit.items[index]!.type_id] : [])))];
