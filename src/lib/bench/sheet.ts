import type { Sde } from '@eveshipfit/sde-loader';
import { abyssOf, baseOf, isUnknown } from '../sim/abyss.ts';
import { ATTR, FITTING_ATTR } from '../sim/attributes.ts';
import { calculateFit, isMomentary, type Calculation, type Fit, type FitItem, type ItemResult, type State } from '../sim/engine.ts';
import { attr, statsFrom, weaponDamage, type FitStats, type Load } from '../sim/stats.ts';
import { modesOf } from './catalog.ts';
import { CHARGE_GROUPS, HARDPOINTS, heldBack, mayRun, racks, runs, SLOTS, tubes, type Rack } from './edit.ts';
import { rollOf } from './readback.ts';
import { limitText, ruleText, TEXTS } from './texts.ts';

/** `index` is the one in `fit.items`. */
export type Part = {
  index: number;
  typeId: number;
  name: string;
  quantity: number;
  /** The states reached and possible, which can be below the one asked for. */
  state: State;
  maxState: State;
  charge: string | null;
  chargeTypeId: number | null;
  loadable: boolean;
  /** `unknown`: the game gives the type of a mutated module without its values. */
  mutation: 'known' | 'unknown' | null;
  /** The same in words, with the module it is calculated like. */
  mutated: string | null;
  /** Differs when the values of the mutation do. */
  roll: string | null;
  problems: string[];
  /** The limit of the ship that keeps it from running. No problem: nothing has to be done about it. */
  heldBack: string | null;
};
/** `number` counts from 1, like in the game. `noPlace`: the ship has no such slot, or something else is in it. */
export type Place = { number: number; noPlace: boolean; part: Part | null };
export type Hold = 'drone_bay' | 'fighter_bay' | 'implant' | 'booster' | 'cargo';

/** What a value is worth. `short` stands beside its name, `text` where there is room. */
export type Note = { of: 'ehp' | 'dps' | 'speed' | 'repair'; short: string | null; text: string };

/** A module and where it is. */
export type Fitted = { index: number; name: string; rack: Rack; number: number };

/** What the page shows of a fit besides its values. Plain data, so that the server can send it. */
export type Sheet = {
  ship: { typeId: number; name: string };
  mode: string | null;
  /** Empty for most ships. */
  modes: { typeId: number; name: string }[];
  racks: { rack: Rack | 'fighter_tube'; slots: Place[] }[];
  /** All of them, but the one for fighters only where the ship has it or something is in it. */
  holds: { place: Hold; parts: Part[] }[];
  violations: string[];
  notes: Note[];
  /** A module that has been held back and could run now. */
  mayRun: Fitted | null;
  /** What changes the ship a lot, but only for a while, and is active or could be: siege, triage, bastion, industrial core, Assault Damage Control. */
  momentary: (Fitted & { on: boolean })[];
  /** What the ship lacks with every module online, in tf and MW. Null when nothing is offline or it has enough. */
  allOnline: { cpu: number; powergrid: number } | null;
  /** Those the ship has or something needs, for guns first. */
  hardpoints: ({ kind: 'turret' | 'launcher' } & Load)[];
  /** In m³. */
  cargo: Load;
  missingSkills: string[];
  /** Mutated modules without their mutation, as the game gives them, and what they are calculated like. */
  withoutValues: string[];
  /** Fighters and breacher pods: the engine gives their DPS, but no volley and no types of damage. */
  withoutVolley: string[];
};

/** The racks with room in the ring. The others are shown with the holds. */
export const AROUND: Sheet['racks'][number]['rack'][] = ['high', 'medium', 'low', 'rig', 'subsystem'];
const HOLDS: Hold[] = ['drone_bay', 'fighter_bay', 'implant', 'booster', 'cargo'];
const ABYSSAL = 15;
/** The game data has more places than kinds of subsystems. */
const SUBSYSTEM_KINDS = 4;
const DRONE = 18;
const [DAMAGE_CONTROL, CLOAK, SIEGE] = [60, 330, 515];

/** `calc` and `stats` belong to `fit`, calculated with the `validate` option. */
export function sheetOf(fit: Fit, calc: Calculation, sde: Sde, stats: FitStats = statsFrom(fit, calc)): Sheet {
  const nameOf = (id: number) => sde.type(id)?.name ?? TEXTS.unnamed.type(id);
  const groupOf = (id: number) => sde.group(id)?.name ?? TEXTS.unnamed.group(id);
  const rules = stats.violations.map(({ target, rule }) => ({
    index: target.type === 'ship' ? null : target.index,
    text: ruleText(rule, nameOf, groupOf),
  }));
  const part = (index: number): Part => {
    const item = fit.items[index]!;
    const type = sde.type(item.type_id);
    const limit = heldBack(fit, calc, sde, index);
    const mutation = lacksValues(item, sde) ? 'unknown' : item.mutation ? 'known' : null;
    const assumed = abyssOf(sde, item.type_id)?.assumed.name ?? null;
    return {
      index,
      typeId: item.type_id,
      name: nameOf(item.type_id),
      quantity: item.quantity ?? 1,
      state: calc.items[index]!.state,
      maxState: calc.items[index]!.max_state,
      charge: item.charge ? nameOf(item.charge.type_id) : null,
      chargeTypeId: item.charge?.type_id ?? null,
      loadable: CHARGE_GROUPS.some((group) => type?.attributes.has(group)),
      mutation,
      mutated: mutation && (mutation === 'known' ? TEXTS.board.mutated.known : TEXTS.board.mutated.unknown(assumed, type?.categoryId === DRONE, !!item.mutation)),
      roll: item.mutation ? JSON.stringify(rollOf(item.mutation)) : null,
      problems: [...new Set(rules.filter((rule) => rule.index === index).map(({ text }) => text))],
      heldBack: limit && limitText(limit.allowed, groupOf(limit.groupId), limit.limit),
    };
  };
  const places = (slots: (number | null)[], count: number): Place[] =>
    slots.flatMap((index, at): Place[] => {
      const item = index === null ? undefined : fit.items[index];
      if (!item) return at < count ? [{ number: at + 1, noPlace: false, part: null }] : [];
      return [{ number: ('index' in item.slot ? item.slot.index : at) + 1, noPlace: at >= count, part: part(index!) }];
    });
  const count = (rack: Rack) => {
    const slots = attr(calc.ship, SLOTS[rack]);
    return rack === 'subsystem' ? Math.min(slots, SUBSYSTEM_KINDS) : slots;
  };
  const rackOf = (rack: Rack) => fit.items.filter(({ slot }) => slot.type === rack).length;
  const names = (matches: (item: FitItem, result: ItemResult, index: number) => boolean) => [
    ...new Set(fit.items.flatMap((item, i) => (matches(item, calc.items[i]!, i) ? [nameOf(item.type_id)] : []))),
  ];
  const typed = new Set(weaponDamage(fit, calc).map(({ index }) => index));
  const untyped = names((_, result, i) => !typed.has(i) && (attr(result, ATTR.dps) > 0 || attr(result, ATTR.fighterDps) > 0));

  const subsystems = rackOf('subsystem');
  const missing = attr(calc.ship, SLOTS.subsystem) > 0 ? SUBSYSTEM_KINDS - subsystems : 0;
  const idle = mayRun(fit, calc, sde);
  const fitted = (index: number): Fitted[] => {
    const { slot, type_id } = fit.items[index]!;
    return slot.type in SLOTS && 'index' in slot ? [{ index, name: nameOf(type_id), rack: slot.type as Rack, number: slot.index + 1 }] : [];
  };
  const inSlots = fit.items.filter(({ slot }) => slot.type in SLOTS);

  return {
    ship: { typeId: fit.ship.type_id, name: nameOf(fit.ship.type_id) },
    mode: fit.ship.mode ? nameOf(fit.ship.mode) : null,
    modes: modesOf(sde, fit.ship.type_id),
    racks: [
      ...racks(fit, calc, sde).map(({ rack, slots }) => ({ rack, slots: places(slots, count(rack)) })),
      { rack: 'fighter_tube' as const, slots: places(tubes(fit, calc), attr(calc.ship, FITTING_ATTR.fighterTubes)) },
    ].filter(({ slots }) => slots.length > 0),
    holds: HOLDS.map((place) => ({
      place,
      parts: fit.items.flatMap(({ slot }, index) => (slot.type === place ? [part(index)] : [])),
    })).filter(({ place, parts }) => place !== 'fighter_bay' || parts.length > 0 || attr(calc.ship, FITTING_ATTR.fighterCapacity) > 0),
    violations: [
      ...new Set(rules.map(({ index, text }) => (index === null ? text : `${nameOf(fit.items[index]!.type_id)}: ${text}`))),
      // The engine has no rule for it, but such a ship cannot leave without all of them.
      ...(missing > 0 ? [TEXTS.values.noSubsystems(missing)] : []),
    ],
    notes: notesOf(fit, calc, sde, stats),
    mayRun: (idle === null ? undefined : fitted(idle)[0]) ?? null,
    momentary: fit.items.flatMap((item, index) => {
      const type = baseOf(item, sde);
      const { state, max_state } = calc.items[index]!;
      const matters = type && isMomentary(type) && (type.groupId === SIEGE || type.groupId === DAMAGE_CONTROL);
      return matters && (runs(state) || runs(max_state)) ? fitted(index).map((part) => ({ ...part, on: runs(state) })) : [];
    }),
    allOnline: lackOnline(fit, calc, sde),
    hardpoints: [...HARDPOINTS].reverse().flatMap(({ kind, effect, count }) => {
      const used = inSlots.filter(({ type_id }) => sde.type(type_id)?.effectIds.has(effect)).length;
      const total = attr(calc.ship, count);
      return used + total > 0 ? [{ kind, used, total }] : [];
    }),
    cargo: {
      used: fit.items.reduce((sum, { slot, type_id, quantity = 1 }) => (slot.type === 'cargo' ? sum + (sde.type(type_id)?.volume ?? 0) * quantity : sum), 0),
      total: attr(calc.ship, FITTING_ATTR.capacity),
    },
    missingSkills: stats.missingSkills.map(({ typeId, required, level }) => TEXTS.rules.missingSkill(nameOf(typeId), required, level)),
    withoutValues: withoutValues(fit, sde),
    withoutVolley: untyped,
  };
}

function lackOnline(fit: Fit, calc: Calculation, sde: Sde): Sheet['allOnline'] {
  const groupOf = (index: number) => sde.type(fit.items[index]!.type_id)?.groupId;
  const inSlot = fit.items.flatMap(({ slot }, i) => (slot.type in SLOTS ? [i] : []));
  /** Those that can be online together. */
  const online = inSlot.filter((i) => calc.items[i]!.state !== 'offline');
  const before = online.length;
  for (const i of inSlot) {
    const { state, max_state, attributes } = calc.items[i]!;
    if (state !== 'offline' || max_state === 'offline') continue;
    const allowed = attributes.get(FITTING_ATTR.maxGroupOnline)?.value ?? Infinity;
    if (online.filter((other) => groupOf(other) === groupOf(i)).length < allowed) online.push(i);
  }
  const added = new Set(online.slice(before));
  if (added.size === 0) return null;
  const { ship } = calculateFit({ ...fit, items: fit.items.map((item, i) => (added.has(i) ? { ...item, state: 'online' } : item)) });
  // Below what is shown it is only a rounding error.
  const lacks = (load: number, output: number) => (attr(ship, load) - attr(ship, output) > 0.05 ? attr(ship, load) - attr(ship, output) : 0);
  const lack = { cpu: lacks(ATTR.cpuLoad, ATTR.cpuOutput), powergrid: lacks(ATTR.powerLoad, ATTR.powerOutput) };
  return lack.cpu + lack.powergrid > 0 ? lack : null;
}

function notesOf(fit: Fit, calc: Calculation, sde: Sde, stats: FitStats): Note[] {
  const { notes, rows } = TEXTS.values;
  const found = fit.items.flatMap((item, i): Note[] => {
    const type = baseOf(item, sde);
    const { name } = sde.type(item.type_id) ?? { name: '' };
    const result = calc.items[i]!;
    if (!type || (result.state !== 'active' && result.state !== 'overload')) return [];
    if (type.attributes.get(FITTING_ATTR.speedFactor) === -100) return [{ of: 'speed', ...notes.stops(name) }];
    if (type.groupId === DAMAGE_CONTROL && isMomentary(type)) return [{ of: 'ehp', ...notes.moment(name, attr(result, FITTING_ATTR.duration) / 1000) }];
    if (type.groupId === CLOAK) return [{ of: 'dps', ...notes.cloaked }];
    return attr(result, ATTR.spoolMultiplier) > 1 && attr(result, ATTR.dps) > 0 ? [{ of: 'dps', ...notes.spooled }] : [];
  });
  const repairs = (['shieldBoost', 'armor'] as const).flatMap((kind): Note[] => {
    const slower = stats.repairWithReload[kind];
    return slower ? [{ of: 'repair', ...notes.reload(rows[kind], slower.seconds, slower.effective) }] : [];
  });
  return [...new Map([...found, ...repairs].map((note) => [note.text, note])).values()];
}

/** Also for one the game gives without its values. */
export const isMutated = ({ type_id }: Pick<FitItem, 'type_id'>, sde: Sde) => sde.type(type_id)?.metaGroupId === ABYSSAL;

/** Of these also one with some values, but without the module it was made from. */
export const lacksValues = (item: Pick<FitItem, 'type_id' | 'mutation'>, sde: Sde) => isUnknown(item, sde) || (!item.mutation && isMutated(item, sde));

/** The mutated items of the fit whose values nobody knows, with what stands in for them. What lies in the hold counts for nothing. */
export const withoutValues = ({ items }: Fit, sde: Sde): string[] => [
  ...new Set(items.flatMap((item) => (item.slot.type !== 'cargo' && lacksValues(item, sde) ? [calculatedLike(item.type_id, sde)] : []))),
];

/** A mutated type whose values nobody knows, by name, and the module that stands in for it. */
export function calculatedLike(typeId: number, sde: Sde): string {
  const [name, assumed] = [sde.type(typeId)?.name ?? TEXTS.unnamed.type(typeId), abyssOf(sde, typeId)?.assumed.name];
  return assumed ? TEXTS.values.calculatedLike(name, assumed) : name;
}
