import type { Card } from './answer.ts';

export type Price = {
  /** Null when no part has a price. */
  total: number | null;
  /** There is not enough of some parts, so it is an estimate. */
  about: boolean;
  /** So many parts have no price at all and are not in it. */
  left: number;
  /** So many parts are not or only partly on the market, and so many have no price. */
  missing: number;
  unknown: number;
  /** EVE is still being asked for some of them. */
  loading: boolean;
};
/** To sort by: null when a part is not in it, because the rest says nothing about the whole. */
export const wholePrice = ({ total, left, loading }: Price) => (loading || left > 0 ? null : total);
/** A proposal with its values of today. `now` is null when the fit cannot be calculated any more. */
export type ShownCard = Pick<Card, 'ref' | 'name' | 'role' | 'reason'> & {
  now: {
    ship: number;
    dps: number;
    ehp: number;
    repair: number;
    speed: number;
    capStable: boolean;
    align: number;
    reach: number;
    tank: 'shield' | 'armor' | 'hull';
    /** Has mutated modules whose real values nobody knows. */
    mutated: boolean;
    /** Why the pilot cannot fly it, in words. */
    lacks: string[];
    price: Price;
    priceOfAll: Price;
    /** The place has enough for so many ships only, and the least of this part. Null when it has enough for all, as far as anybody knows. */
    enough: { ships: number; part: string } | null;
    /** Null when nobody knows what the player has. */
    stock: { have: number; of: number; missing: { name: string; quantity: number }[] } | null;
  } | null;
};
