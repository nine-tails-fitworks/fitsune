// What has to be bought for a fit, and what that costs at one place.
import type { Sde } from '@eveshipfit/sde-loader';
import { isMutated } from '../bench/sheet.ts';
import type { Calculation, Fit } from '../sim/engine.ts';
import { chargesOf } from '../sim/stats.ts';
import { PLEX } from './places.ts';
import { priceFor, type Offer, type Reason } from './price.ts';

/** The endpoint takes no more of one type. */
const MOST = 1_000_000_000;

export type Part = {
  type: number;
  quantity: number;
  /** Not on the markets of the regions, so it has no price and nobody is asked for one. `mutated`: each one is different. `plex`: has a market of its own. `amount`: too many of them. */
  unbuyable?: 'mutated' | 'plex' | 'amount';
  /** An implant or booster. The same type in the cargo hold is another part. */
  worn?: true;
};

/** Hull, modules, a full magazine for everything that is loaded, drones, fighters and cargo, summed up per type. `calc` belongs to `fit`; other implants in it do not matter. */
export function partsOf(fit: Fit, calc: Calculation, sde: Sde): Part[] {
  const parts = new Map<string, Part>();
  const add = (type: number, quantity: number, worn = false) => {
    const key = `${type} ${worn}`;
    const unbuyable = type === PLEX ? 'plex' : isMutated({ type_id: type }, sde) ? 'mutated' : undefined;
    const part = parts.get(key) ?? { type, quantity: 0, ...(unbuyable && { unbuyable }), ...(worn && { worn }) };
    part.quantity += quantity;
    parts.set(key, part);
  };
  add(fit.ship.type_id, 1);
  fit.items.forEach(({ type_id, slot, quantity = 1, charge }, i) => {
    add(type_id, quantity, slot.type === 'implant' || slot.type === 'booster');
    if (charge) add(charge.type_id, Math.max(1, chargesOf(calc.items[i])));
  });
  return [...parts.values()];
}

/** One position per type, implants and boosters only on request. */
export function wanted(parts: Part[], withWorn: boolean): Part[] {
  const positions = new Map<number, Part>();
  for (const { worn, ...part } of parts) {
    if (worn && !withWorn) continue;
    positions.set(part.type, { ...part, quantity: part.quantity + (positions.get(part.type)?.quantity ?? 0) });
  }
  return [...positions.values()].map((part) => (part.quantity > MOST ? { unbuyable: 'amount' as const, ...part } : part));
}

/** Why there is no price. `busy`: too many requests to the server. `failed`: no answer from the server. */
export type Why = Reason | 'busy' | 'failed';
/** `at` in ms: when the price came from EVE. `again`: it is asked for once more by itself. `guessed`: from the offer for more of the same. */
export type Answered = { offer: Offer; at: number | null; why: Why | null; again: boolean; guessed?: true };
export type Row = Part & { answer: Answered | undefined };
export type Cost = {
  /** ISK for all positions with a price, also for the pieces of them that are not there. */
  total: number;
  /** Something is missing or not known. */
  atLeast: boolean;
  /** There is not enough of something, so its price is an estimate. */
  about: boolean;
  /** So many positions have no price at all and are not in the total. */
  left: number;
  /** Positions that are not or only partly on the market. */
  missing: number;
  /** Positions without a price that may well be there. */
  unknown: number;
  /** Positions with a price. */
  priced: number;
  /** The oldest price. */
  at: number | null;
  why: Why | null;
  /** `first`: some have no answer yet. `again`: all have, but a better one may come. */
  state: 'first' | 'again' | 'done';
  /** Missing ones first, then the dearest: what is in which slot the board shows already. */
  rows: Row[];
};

export const isMissing = ({ answer }: Row) => answer?.offer.state === 'none' || answer?.offer.state === 'partial';

export function costOf(positions: Part[], answerTo: (part: Part) => Answered | undefined): Cost {
  const rows: Row[] = positions.map((part) => ({ ...part, answer: part.unbuyable ? undefined : answerTo(part) }));
  const rank = (row: Row) => (isMissing(row) ? 0 : row.unbuyable ? 1 : 2);
  const sum = ({ answer }: Row) => answer?.offer.total ?? 0;
  const missing = rows.filter(isMissing).length;
  const answers = rows.flatMap(({ answer }) => answer ?? []);
  const unknown = rows.length - missing - answers.filter(({ offer }) => offer.state === 'available').length;
  const priced = answers.filter(({ offer }) => offer.found > 0).length;
  const times = answers.flatMap(({ at, offer }) => (at === null || offer.state === 'unknown' ? [] : at));
  return {
    // Whole cents have no float noise.
    total: rows.reduce((cents, row) => cents + Math.round((row.answer ? priceFor(row.answer.offer, row.quantity) : 0) * 100), 0) / 100,
    atLeast: missing + unknown > 0,
    about: answers.some(({ offer }) => offer.state === 'partial'),
    left: rows.length - priced,
    missing,
    unknown,
    priced,
    at: times.length > 0 ? Math.min(...times) : null,
    // `type` last: against the others it helps to ask again.
    why: (answers.find(({ why }) => why && why !== 'type') ?? answers.find(({ why }) => why))?.why ?? null,
    state: rows.some(({ answer, unbuyable }) => !answer && !unbuyable) ? 'first' : answers.some(({ again }) => again) ? 'again' : 'done',
    rows: rows.sort((a, b) => rank(a) - rank(b) || sum(b) - sum(a)),
  };
}
