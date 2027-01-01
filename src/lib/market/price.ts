/** When to ask again by itself while EVE has not answered everything. After the last one it ends. */
export const AGAIN_MS = [3000, 5000, 10_000, 20_000];

/** `min` is the least the seller gives at once. */
export type Order = { price: number; remain: number; min: number };
export type Offer = {
  /** `none`: not on the market, or only in larger lots. `unknown`: nobody could be asked, so `found` and `total` say nothing. */
  state: 'available' | 'partial' | 'none' | 'unknown';
  found: number;
  /** ISK for the `found` ones. */
  total: number;
};
/**
 * Why something is unknown. `eve`: EVE does not answer or wants a pause. `limit`: this visitor or all together have asked
 * for too much. `type`: nothing that is sold on this market, as far as the game data here say. `access`: there is no such
 * place, or this visitor has no access to it, and that is so for the whole place. Asking again does not help.
 */
export type Reason = 'eve' | 'limit' | 'type' | 'access';
/** The answer of POST /preise. */
export type Prices = {
  places: {
    id: string;
    /** Empty without access. */
    name: string;
    /** When the oldest of these prices was fetched, null when there are none. */
    at: string | null;
    /** EVE is still being asked for some of them: asking again in a few seconds gives more. */
    pending: boolean;
    /** Of what is unknown and not pending, null when there is nothing. When there are several reasons, `limit` counts before `eve` and `type` last. */
    why: Reason | null;
    items: ({ type: number } & Offer)[];
  }[];
};

/** `each`: cents for one piece, with everything that is paid for it. */
export type Priced = Order & { each: number };
type Bought<O> = { taken: { offer: O; quantity: number }[]; found: number; cost: number };

/** Whole cents have no float noise. */
export const cents = (price: number) => Math.round(price * 100);

/**
 * Buys `need` pieces from the cheapest orders on, of equal ones from the first. An order is skipped when its minimum, or all
 * it has left if that is less, is more than what is still needed.
 * shortcut: taking less of a cheaper order so that a minimum is reached could be better, but in 8000 real orders none had
 * a minimum above 1. Try combinations when that changes.
 */
export function buy<O extends Priced>(offers: O[], need: number): Bought<O> {
  const bought: Bought<O> = { taken: [], found: 0, cost: 0 };
  for (const offer of offers.toSorted((a, b) => a.each - b.each)) {
    const rest = need - bought.found;
    if (rest === 0) break;
    if (offer.remain === 0 || Math.min(offer.min, offer.remain) > rest) continue;
    const quantity = Math.min(offer.remain, rest);
    bought.taken.push({ offer, quantity });
    bought.found += quantity;
    bought.cost += quantity * offer.each;
  }
  return bought;
}

/** What `need` pieces cost: those that are not on sale count like the others, or few on sale would look cheap. With too few it is an estimate and no lower limit. */
export const priceFor = ({ found, total }: Offer, need: number) => (found > 0 && found < need ? cents((total / found) * need) / 100 : total);

/** What `need` pieces cost. Null: the orders are not known. */
export function walk(orders: Order[] | null, need: number): Offer {
  if (!orders) return { state: 'unknown', found: 0, total: 0 };
  const { found, cost } = buy(orders.map((order) => ({ ...order, each: cents(order.price) })), need);
  return { state: found === need ? 'available' : found > 0 ? 'partial' : 'none', found, total: cost / 100 };
}
