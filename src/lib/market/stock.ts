// What somebody owns already of the things that are needed.
import type { Need } from './loader.ts';

/** So many pieces of a type, of one character at one place, whatever container or ship they are in. */
export type Asset = {
  character: string;
  type: number;
  quantity: number;
  /** station:<id> or structure:<id> as everywhere, system:<id> in space, other:<id> for anything else. */
  place: string;
  /** Part of a ship, with its drones. */
  fitted: boolean;
  /** A copy of a blueprint, so never the thing itself. */
  copy: boolean;
  /** A ship that is unpacked. It may be in use. */
  assembled: boolean;
};
export type Held = { place: string; character: string; quantity: number };
export type Have = Need & {
  /** The largest first. */
  here: Held[];
  elsewhere: Held[];
  /** In space or in asset safety, so nobody can use it now. It is shown and never taken off. */
  out: Held[];
  /** So many are nowhere where they can be used. */
  missing: number;
  /** So many of those that can be used are ships that are unpacked. */
  assembled: number;
};
export type Stock = { /** Where the parts are brought together, null when there are none. */ at: string | null; parts: Have[] };

/** The answer of GET /bestand. */
export type OwnStock = {
  assets: Asset[];
  /** Names of the places. Text of strangers. */
  places: Record<string, string>;
  /** When the oldest of it was fetched, null when nothing was. */
  at: string | null;
  /** When the newest of it was. */
  latest: string | null;
  /** EVE is still being asked for things. */
  pending: boolean;
  /** Only some names of places are still on their way. */
  naming: boolean;
  /** Characters whose things are on their way for the first time. */
  loading: string[];
  /** Characters whose things are not known, because of a permission or because EVE has not answered. */
  without: string[];
  /** Those of them that lack the permission. */
  denied: string[];
  /** Characters for whom EVE has not answered a moment ago. What is known of them may be old. */
  failed: string[];
};

/** Nobody can use it from there now. */
export const isOut = (place: string) => !/^(station|structure):/.test(place);
const counted = (assets: Asset[], fitted: boolean) => assets.filter((asset) => !asset.copy && (fitted || !asset.fitted));

/** `fitted`: also what other ships have in their slots. Without `at` the place is suggested. */
export function stock(assets: Asset[], parts: Need[], { at, hull = null, fitted }: { at?: string; hull?: number | null; fitted: boolean }): Stock {
  const mine = Map.groupBy(counted(assets, fitted), ({ type }) => type);
  const place = at ?? suggestPlace(assets, hull, parts, fitted);
  return {
    at: place,
    parts: parts.map(({ type, quantity }) => {
      const piles = new Map<string, Held>();
      let [total, assembled] = [0, 0];
      for (const asset of mine.get(type) ?? []) {
        const key = `${asset.place} ${asset.character}`;
        const pile = piles.get(key) ?? { place: asset.place, character: asset.character, quantity: 0 };
        pile.quantity += asset.quantity;
        piles.set(key, pile);
        if (isOut(asset.place)) continue;
        total += asset.quantity;
        if (asset.assembled) assembled += asset.quantity;
      }
      const held = [...piles.values()].sort((a, b) => b.quantity - a.quantity);
      return {
        type,
        quantity,
        here: held.filter((pile) => pile.place === place && !isOut(pile.place)),
        elsewhere: held.filter((pile) => pile.place !== place && !isOut(pile.place)),
        out: held.filter((pile) => isOut(pile.place)),
        missing: Math.max(0, quantity - total),
        assembled,
      };
    }),
  };
}

export const leftToBuy = (parts: Have[]): Need[] => parts.flatMap(({ type, missing }) => (missing > 0 ? { type, quantity: missing } : []));

/** Where the hull is, and of such places where most of the other parts are. */
export function suggestPlace(assets: Asset[], hullType: number | null, parts: Need[], fitted = false): string | null {
  const needed = new Map(parts.map(({ type, quantity }) => [type, quantity]));
  const there = new Map<string, Map<number, number>>();
  for (const { place, type, quantity } of counted(assets, fitted)) {
    if (!needed.has(type) || isOut(place)) continue;
    const types = there.get(place) ?? new Map<number, number>();
    types.set(type, (types.get(type) ?? 0) + quantity);
    there.set(place, types);
  }
  let best: { place: string; score: number } | null = null;
  for (const [place, types] of there) {
    // Every type counts the same, or ammunition would decide. The hull is worth more than all of them.
    let score = hullType !== null && types.has(hullType) ? parts.length : 0;
    for (const [type, quantity] of types) score += Math.min(1, quantity / needed.get(type)!);
    if (!best || score > best.score) best = { place, score };
  }
  return best?.place ?? null;
}
