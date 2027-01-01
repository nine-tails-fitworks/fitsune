import type { Sde } from '@eveshipfit/sde-loader';
import { tag, texts } from '../i18n.ts';
import type { FitImportError, Resource, Rule, SlotKind, State } from '../sim/engine.ts';
import type { Damage, FitStats, Load } from '../sim/stats.ts';
import type { Part as Found } from './catalog.ts';
import { isk, number, percent, shortSum, sumText, sumWord, withMinus, withUnit } from './format.ts';
import type { Cost, Row } from '../market/parts.ts';
import { words } from '#bench-words';

export { withUnit };

/** Here for all languages on the server, and in the browser only for the one of the page, see words.ts. */
export const TEXTS = texts(words);

export const DAMAGE: Record<keyof Damage, string> = { em: 'EM', thermal: 'Therm', kinetic: 'Kin', explosive: 'Exp' };

/** What has happened, and apart from it what else that has led to. A name may have a full stop in it, so no text is ever split. */
export type Said = string | [done: string, more: string];
/** A step in a list or in the middle of a sentence. */
export const stepName = (done: string) => done.replace(/\.$/, '') || TEXTS.steps.unnamed;

/** Only the types there are. */
export const damageText = (byType: Damage, digits: number) =>
  (Object.keys(DAMAGE) as (keyof Damage)[]).flatMap((type) => (byType[type] > 0 ? [`${DAMAGE[type]}\u00a0${number(byType[type], digits)}`] : [])).join(' · ');

/** Like the game: what is left, below zero when it is too much. */
export function freeText({ used, total }: Load, unit = ''): string {
  const whole = Number.isInteger(total) && Math.abs(used - Math.round(used)) < 1e-6;
  // A tenth says nothing beside so many.
  const text = (value: number) => number(value, whole || Math.abs(value) >= 10_000 ? 0 : 1);
  const left = total - used;
  // What is missing is rounded up like everywhere, so that the numbers beside it are the same.
  return TEXTS.numbers.free(text(left < 0 && !whole ? Math.floor(left * 10 + 1e-6) / 10 : left), withUnit(text(total), unit));
}

export const UNITS = { cpu: 'tf', powergrid: 'MW', get calibration() { return TEXTS.numbers.points; }, droneBay: 'm³', droneBandwidth: 'Mbit/s' };

/** Rounded up, because less would not be enough. */
export const atLeast = (missing: number) => amount(Math.ceil(missing * 10 - 1e-6) / 10);

/** How much is used and how much of that is too much, in percent of what there is. Null where there is nothing. */
export function shareOver({ used, total }: Load): { all: string; over: string } | null {
  if (total <= 0) return null;
  const over = Number(((used / total - 1) * 100).toFixed(1));
  return { all: percent(1 + over / 100, 1), over: over < 0.1 ? TEXTS.numbers.tiny : percent(over / 100, 1) };
}

/** What is too much, in its unit and in percent. */
export function overText(load: Load, unit: string): string {
  const share = shareOver(load);
  return `${withUnit(atLeast(load.used - load.total), unit)} ${TEXTS.board.tooMuch}${share ? ` (${share.over})` : ''}`;
}

export const capacitorText = ({ stable, stablePercent, lastsSeconds }: FitStats['capacitor']) =>
  stable ? TEXTS.numbers.stable(number(stablePercent ?? 0, 1)) : TEXTS.numbers.empty(number(lastsSeconds ?? 0));

/** The engine knows no volley of some weapons, and that must not look like 0. */
export function volleyText({ volley }: Pick<FitStats, 'volley'>, incomplete: boolean): string {
  if (!incomplete) return `${number(volley.total)} HP`;
  return volley.total > 0 ? TEXTS.numbers.incomplete(`${number(volley.total)} HP`) : TEXTS.numbers.notCalculated;
}

/** What one salvo does, beside the DPS. */
export function alphaText({ volley }: Pick<FitStats, 'volley'>, incomplete: boolean): string {
  if (incomplete && volley.total === 0) return TEXTS.numbers.noAlpha;
  const text = `· ${number(volley.total)} Alpha`;
  return incomplete ? TEXTS.numbers.incomplete(text) : text;
}

/** What is worth saying about a state. Being online is all a passive module can do. */
export function stateText(state: State, maxState: State): string | null {
  if (state === 'offline' || state === 'overload') return TEXTS.edit.states[state];
  return state === 'online' && maxState !== 'online' ? TEXTS.notActive : null;
}

/** For a place on the board, where every module says its state. */
export const stateWord = (state: State, maxState: State) => stateText(state, maxState) ?? TEXTS.edit.states[state];

/** Why a part does not fit where it is searched for, null when it does. `hasBay`: the ship has one for this kind. */
export function misfitText({ fits, place, hardpoint, allowed }: Found, hasBay: boolean): string | null {
  const texts = TEXTS.misfit;
  if (fits === 'yes') return null;
  if (fits === 'not_this_ship') return texts.ship;
  if (fits === 'group_full') return texts.group(allowed);
  if (place === 'drone_bay') return hasBay ? texts.droneBay : texts.noDroneBay;
  if (place === 'fighter_bay') return hasBay ? texts.fighterBay : texts.noFighterBay;
  if (place === 'subsystem') return texts.subsystem;
  // The place that is searched for is free, so a gun lacks something else.
  return hardpoint ? texts[hardpoint] : texts.slot;
}

/** Ends a message about a fit that was read from an ESI fitting. Empty when nothing is missing. */
export const missingItems = (missing: { name: string; quantity: number }[]) =>
  missing.length === 0 ? '' : TEXTS.reading.missing(missing.map(({ name, quantity }) => `${quantity}x ${name}`));

/** Which propulsion modules an import has switched to online. */
export const oneDrive = (typeIds: number[], sde: Sde) =>
  typeIds.length === 0 ? '' : TEXTS.reading.oneDrive(typeIds.map((id) => sde.type(id)?.name ?? ''));

/** Why a module does not run. */
export const limitText = (allowed: number, group: string, limit: 'online' | 'active') => TEXTS.rules.limit(allowed, group, TEXTS.rules.limits[limit]);

// Only blanks before the bracket: \s would run across line breaks, from every one of them again.
/** Whether a text that is no fit has a link in it, written in whatever way. */
export const hasLink = (text: string) => !/^[^\S\r\n\u2028\u2029]*[[{]/m.test(text) && /https?:\/\/|\b(zkillboard\.com|youtube\.com|youtu\.be)\//i.test(text);

/** Why nothing could be made of what somebody has pasted. */
export const pasteProblem = (error: FitImportError, text: string): string => (error.code === 'NOT_A_FIT' && hasLink(text) ? TEXTS.links.only : importProblem(error));

/** Why a text is no fit. */
export function importProblem(error: FitImportError): string {
  const texts = TEXTS.reading;
  switch (error.code) {
    case 'EMPTY':
      return texts.empty;
    case 'TOO_LARGE':
      return texts.tooLarge;
    case 'UNKNOWN_TYPE':
      return texts.unknown(error.typeName);
    case 'OUTDATED':
      return texts.outdated(error.typeName);
    case 'NOT_A_FIT':
      return texts.notAFit(error.message);
    case 'TIMEOUT':
      return texts.timeout;
  }
}

/** The others are numbers of something. */
const RULE_UNITS: Partial<Record<Resource, string>> = {
  cpu: 'tf', powergrid: 'MW', drone_bay: 'm³', drone_bandwidth: 'Mbit/s', fighter_bay: 'm³', cargo_bay: 'm³', charge_capacity: 'm³',
};
const unitOf = (resource: Resource) => (resource === 'calibration' ? TEXTS.numbers.points : RULE_UNITS[resource]);
export const kindText = (slot: SlotKind): string => ({ ...TEXTS.board.racks, ...TEXTS.rules.slots })[slot];
const amount = (value: number, digits = 1) => withMinus(value.toLocaleString(tag(), { maximumFractionDigits: digits }));
/** Two different numbers never look the same. */
function apart(a: number, b: number): [string, string] {
  const digits = [1, 2, 3].find((digits) => amount(a, digits) !== amount(b, digits)) ?? 4;
  return [amount(a, digits), amount(b, digits)];
}

/** A broken rule in words. `nameOf` and `groupOf` give the names of types and groups. */
export function ruleText(rule: Rule, nameOf: (id: number) => string, groupOf: (id: number) => string): string {
  const texts = TEXTS.rules;
  switch (rule.type) {
    case 'resource': {
      const [used, available] = apart(rule.used, rule.available).map((value) => withUnit(value, unitOf(rule.resource) ?? '')) as [string, string];
      return texts.resource(texts.resources[rule.resource], used, available);
    }
    case 'slots':
      return texts.tooFewSlots(kindText(rule.slot), rule.used, rule.available);
    case 'wrong_slot':
      return texts.wrongSlot(kindText(rule.expected));
    case 'not_a_module':
      return texts.noModule;
    case 'not_a_drone':
      return texts.noDrone;
    case 'not_a_fighter':
      return texts.noFighter;
    case 'not_an_implant':
      return texts.noImplant;
    case 'slot_taken':
      return texts.slotTaken;
    case 'wrong_slot_index':
      return texts.wrongSlotNumber(number(rule.expected));
    case 'subsystem_taken':
      return TEXTS.misfit.subsystem;
    case 'no_pilot':
      return texts.noPilot;
    case 'skill':
      return texts.skill(nameOf(rule.type_id), rule.required, rule.level);
    case 'rig_size':
      return texts.rigSize(texts.rigSizes[rule.ship] ?? rule.ship, texts.rigSizes[rule.item] ?? rule.item);
    case 'ship_restricted':
      return texts.otherShip;
    case 'capital_item':
      return texts.capital;
    case 'structure_item':
      return texts.structure;
    case 'ship_item':
      return texts.shipOnly;
    case 'max_group':
      return texts.maxGroup(groupOf(rule.group_id), texts.limits[rule.limit], rule.used, rule.allowed);
    case 'max_type':
      return texts.maxType(rule.used, rule.allowed);
    case 'not_a_hull':
      return texts.noHull;
    case 'not_a_mode':
      return texts.otherMode;
    case 'not_a_skill':
      return texts.noSkill(nameOf(rule.type_id));
    case 'charge_group':
      return texts.chargeGroup;
    case 'charge_size':
      return texts.chargeSize(rule.module, rule.charge);
  }
}

/** Why a part does not go in, with what is missing for it. */
export function reasonText(rule: Rule, nameOf: (id: number) => string, groupOf: (id: number) => string): string {
  if (rule.type !== 'resource') return ruleText(rule, nameOf, groupOf);
  const { resource, used, available } = rule;
  const unit = unitOf(resource);
  return unit ? TEXTS.rules.short(TEXTS.rules.resources[resource], withUnit(atLeast(used - available), unit)) : ruleText(rule, nameOf, groupOf);
}

/** The total in short. Its unit comes smaller behind it, see `isSum`. */
export function costText(cost: Cost): string {
  const { priced, atLeast, about, unknown, state, why } = cost;
  const texts = TEXTS.costs;
  if (priced > 0 || !atLeast) return `${about ? `${sumWord(cost)} ` : atLeast ? '≥' : ''}${shortSum(cost)}`;
  return state === 'done' || why ? (unknown > 0 ? texts.unknown : texts.nowhere) : texts.loading;
}

/** Not when there are words or dots instead. */
export const isSum = ({ priced, atLeast }: Cost) => priced > 0 || !atLeast;

/** What is not in the total, null when it is complete or still loads. */
export function lackText({ missing, unknown, state }: Cost): string | null {
  if (state === 'first') return null;
  if (missing > 0) return TEXTS.costs.missing(missing);
  return unknown > 0 && state === 'done' ? TEXTS.costs.unclear(unknown) : null;
}

/** The same in whole words. `without`: so many implants and boosters are left out. */
export function costSentence(cost: Cost, place: string, without = 0): string {
  const { priced, atLeast, missing, unknown, state } = cost;
  const texts = TEXTS.costs;
  if (state === 'first' && priced === 0) return `${texts.title(place)}: ${texts.loadingLong}`;
  const sum = priced > 0 || !atLeast ? sumText(cost) : unknown > 0 ? texts.unknown : texts.none;
  if (state === 'first') return `${texts.title(place)}: ${sum}, ${texts.loadingLong}`;
  const lacks = [missing > 0 && texts.missingLong(missing), unknown > 0 && texts.unclearLong(unknown)].filter(Boolean);
  return `${texts.title(place)}: ${sum}, ${lacks.join(', ') || texts.completeLong}${without > 0 ? `, ${texts.without(without)}` : ''}`;
}

/** What can be had of a part. */
export function thereText({ type, answer, quantity, unbuyable }: Row, sde: Sde): string {
  const texts = TEXTS.costs;
  if (unbuyable) return texts.unbuyable[unbuyable];
  if (!answer) return texts.loadingPart;
  const { state, found } = answer.offer;
  if (state === 'none') {
    const known = sde.type(type);
    return known && !(known.published && known.marketGroupId !== undefined) ? texts.unsold : texts.none;
  }
  if (state === 'unknown') return answer.again && !answer.why ? texts.loadingPart : texts.noPrice;
  return state === 'partial' ? texts.partly(number(found), number(quantity), number(quantity - found)) : texts.there(number(found), number(quantity));
}

/** The price of one piece. */
export const eachText = ({ found, total }: { found: number; total: number }) => TEXTS.costs.each(isk(total / found));
