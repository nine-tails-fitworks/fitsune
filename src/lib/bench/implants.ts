// Which implants bring a fit back under a limit of its ship. Always found by calculating the whole fit with them.
import type { Sde, SdeType } from '@eveshipfit/sde-loader';
import { FITTING_ATTR } from '../sim/attributes.ts';
import { calculateFit, type Fit, type Resource, type Violation } from '../sim/engine.ts';
import { statsFrom, type FitStats } from '../sim/stats.ts';
import type { Bench } from './bench.svelte.ts';
import { worseText } from './compare.ts';
import { addTo } from './edit.ts';

export type LimitKey = keyof FitStats['resources'];
const RULES: Record<LimitKey, Resource> = { cpu: 'cpu', powergrid: 'powergrid', calibration: 'calibration', droneBay: 'drone_bay', droneBandwidth: 'drone_bandwidth' };

/** `replaces`: what is in its slot now. */
export type Worn = { typeId: number; name: string; slot: number; replaces: string | null };
/** One implant or two that solve it together. */
export type Remedy = {
  parts: Worn[];
  /** What is left of the resource afterwards. */
  free: number;
  /** How much more it gives than is needed, as a part of what the ship has. */
  spare: number;
  /** CPU and powergrid are over, and it is enough for both. */
  both: boolean;
  /** What of the fit gets worse, in words. */
  worse: string[];
  /** What the pilot lacks for it. */
  skills: string[];
};
export type Remedies = {
  /** What solves both first, then the weakest first, because it is the cheapest as a rule. */
  options: Remedy[];
  /** What is still missing with the best one or two. Null when no implant changes anything. */
  best: { missing: number; count: number } | null;
  /** This one would go over its limit with what helps, or helps more than `best`. */
  pushes: LimitKey | null;
};

/** Calculated together, to find out quickly that none of them matters. */
const TOGETHER = 30;
/** Nobody reads more pairs. */
const MOST_PAIRS = 5;
const CATEGORY = 20;

const slotOf = ({ attributes }: SdeType) => attributes.get(FITTING_ATTR.implantness);
const isOver = ({ violations }: FitStats, key: LimitKey) => violations.some(({ rule }) => rule.type === 'resource' && rule.resource === RULES[key]);
const lack = ({ resources }: FitStats, key: LimitKey) => resources[key].used - resources[key].total;

/** `rest` lets the page go on, and throws when nobody waits for the answer any more. */
export async function remediesFor({ sde, flown, stats }: Pick<Bench, 'sde' | 'flown' | 'stats'>, key: LimitKey, rest: () => Promise<void>): Promise<Remedies> {
  const worn = flown.items.filter(({ slot }) => slot.type === 'implant');
  // Those of a kind stand together, so that few groups have one that matters.
  const market = [...sde.typesInCategory(CATEGORY)]
    .filter((type) => type.published && type.marketGroupId !== undefined && slotOf(type) !== undefined && !worn.some(({ type_id }) => type_id === type.id))
    .sort((a, b) => a.groupId - b.groupId || a.id - b.id);
  // Always both, because an implant can push the other one over its limit, and a second one can make up for that.
  const wanted: LimitKey[] = key === 'cpu' || key === 'powergrid' ? ['cpu', 'powergrid'] : [key];
  const twoOver = wanted.length > 1 && wanted.every((one) => isOver(stats, one));

  /** What is missing with all of these on top of what is there. */
  const lacks = (more: SdeType[]) => {
    const items = more.map((type) => ({ type_id: type.id, slot: { type: 'implant' as const, index: slotOf(type)! }, quantity: 1, state: 'online' as const }));
    const fit = { ...flown, items: [...flown.items, ...items] };
    const now = statsFrom(fit, calculateFit(fit));
    return wanted.map((one) => lack(now, one));
  };

  let best = null as Remedies['best'];
  let refused = null as { missing: number; pushes: LimitKey } | null;
  const attempt = (types: SdeType[]): Remedy | null => {
    const fit = types.reduce((next, { id }) => addTo(next, sde, 'implant', id, 1), flown);
    const after = statsFrom(fit, calculateFit(fit, { validate: true }));
    const missing = lack(after, key);
    if (newlyBroken(stats.violations, after.violations).length > 0) {
      const pushes = wanted.find((one) => one !== key && isOver(after, one));
      if (pushes && missing < lack(stats, key) - 1e-6 && (!refused || missing < refused.missing)) refused = { missing, pushes };
      return null;
    }
    if (isOver(after, key)) {
      if (missing < lack(stats, key) - 1e-6 && (!best || missing < best.missing)) best = { missing, count: types.length };
      return null;
    }
    const known = new Map(stats.missingSkills.map(({ typeId, required }) => [typeId, required]));
    const both = twoOver && wanted.every((one) => !isOver(after, one));
    return {
      parts: types.map((type) => {
        const old = worn.find(({ slot }) => slot.type === 'implant' && slot.index === slotOf(type));
        return { typeId: type.id, name: type.name, slot: slotOf(type)!, replaces: old ? (sde.type(old.type_id)?.name ?? null) : null };
      }),
      free: Math.max(0, -missing),
      spare: (both ? wanted : [key]).reduce((sum, one) => sum - lack(after, one) / after.resources[one].total, 0),
      both,
      worse: worseText(stats, after),
      skills: after.missingSkills.flatMap(({ typeId, required }) => (required > (known.get(typeId) ?? 0) ? [`${sde.type(typeId)?.name ?? ''} ${required}`] : [])),
    };
  };
  const answer = (options: Remedy[]): Remedies => ({ options, best, pushes: refused && (!best || refused.missing < best.missing) ? refused.pushes : null });
  const inOrder = (all: Remedy[]) => all.sort((a, b) => Number(b.both) - Number(a.both) || a.spare - b.spare);

  /** Those that lower a value further when these are there, too. */
  const lowering = async (there: SdeType[]) => {
    await rest();
    const without = lacks(there);
    const found: SdeType[] = [];
    for (let i = 0; i < market.length; i += TOGETHER) {
      const some = market.slice(i, i + TOGETHER);
      await rest();
      if (lacks([...there, ...some]).every((left, at) => left === without[at])) continue;
      for (const type of some) {
        await rest();
        if (lacks([...there, type]).some((left, at) => left < without[at]! - 1e-6)) found.push(type);
      }
    }
    return found;
  };
  const helping = await lowering([]);
  const options: Remedy[] = [];
  for (const type of helping) {
    await rest();
    const one = attempt([type]);
    if (one) options.push(one);
  }
  if (options.length > 0 && (!twoOver || options.some(({ both }) => both))) return answer(inOrder(options));

  // Some only make others stronger, like CA-3 and CA-4 of Genolution.
  const partners = [...new Set([...helping, ...(await lowering(helping))])];
  const pairs: Remedy[] = [];
  for (const [i, first] of partners.entries()) {
    for (const second of partners.slice(i + 1)) {
      // Saves work: the second one would only replace the first.
      if (slotOf(first) === slotOf(second)) continue;
      await rest();
      const pair = attempt([first, second]);
      if (pair && (pair.both || options.length === 0)) pairs.push(pair);
    }
  }
  return answer(inOrder([...options, ...inOrder(pairs).slice(0, MOST_PAIRS)]));
}

const overBy = (rule: Violation['rule']) => ('available' in rule ? rule.used - rule.available : 'allowed' in rule ? rule.used - rule.allowed : 0);

/** What is broken now and was not before, or not as much. */
export function newlyBroken(before: Violation[], after: Violation[]): Violation[] {
  const keyOf = ({ target, rule }: Violation) => {
    const { type } = rule;
    // These are about several items, whichever of them the engine names.
    if (type === 'max_group') return `${type} ${rule.group_id} ${rule.limit}`;
    const what = type === 'resource' ? rule.resource : type === 'slots' ? rule.slot : type === 'max_type' ? rule.type_id : '';
    return `${type} ${what} ${target.type === 'ship' || type === 'slots' || type === 'max_type' ? '' : `${target.type} ${target.index}`}`;
  };
  const known = new Map<string, number>();
  for (const one of before) known.set(keyOf(one), Math.max(overBy(one.rule), known.get(keyOf(one)) ?? 0));
  return after.filter((one) => {
    const was = known.get(keyOf(one));
    return was === undefined || overBy(one.rule) > was + 1e-6;
  });
}

/** Lets the page go on when the work has held it up for a while, and before anything is done at all. Throws when nobody waits for it any more. */
export function breather(signal?: AbortSignal, most = 10): () => Promise<void> {
  let start = -Infinity;
  return async () => {
    signal?.throwIfAborted();
    if (performance.now() - start < most) return;
    await new Promise((resolve) => setTimeout(resolve));
    signal?.throwIfAborted();
    start = performance.now();
  };
}
