// The proposals of an answer as they are now: with the skills, prices and belongings of today and not of the day of the question.
import type { Card } from '../../advisor/answer.ts';
import type { Price, ShownCard } from '../../advisor/card.ts';
import { coreOf, coverage, LEVELS } from '../../library/fly.ts';
import { costOf, wanted, type Part } from '../../market/parts.ts';
import { walk, type Reason } from '../../market/price.ts';
import { FitImportError } from '../../sim/engine.ts';
import { ownStock } from '../assets.ts';
import { texts } from '../../i18n.ts';
import type { Sql } from '../db.ts';
import { readFit, type ReadFit, type View } from '../fits/reader.ts';
import { explain, reading } from '../fits/requests.ts';
import { serverSde } from '../fits/ships.ts';
import { ownedTypes } from '../library/owned.ts';
import { ordersFor, type Here } from '../market/prices.ts';

const TEXTS = texts({ de: { type: (id: number) => `Typ ${id}` }, en: { type: (id) => `Type ${id}` } });

/** What is not known of the prices. `pending`: EVE is still being asked for some, asking again in a few seconds gives more. */
export type Prices = { pending: boolean; why: Reason | null };

/** Without any values. */
export const plainCards = (cards: Card[]): ShownCard[] => cards.map(({ ref, name, role, reason }) => ({ ref, name, role, reason, now: null }));

/** `count`: what so many ships of each cost. `problem`: why there are no values, in words for the user. */
export async function shownCards(
  sql: Sql,
  accountId: string,
  cards: Card[],
  { view, place, count }: { view: View | undefined; place: string; count: number },
): Promise<{ cards: ShownCard[]; prices: Prices; problem: string | null }> {
  const plain = plainCards(cards);
  if (cards.length === 0) return { cards: [], prices: NOTHING_OPEN, problem: null };
  let read: (ReadFit | null)[];
  try {
    // shortcut: counts as one fit against the limit of the account, count each when somebody reloads this for the load it makes.
    read = await reading(accountId, async () => {
      const fits = [];
      for (const { esf } of cards) fits.push(await readFit(esf, view, { library: true }).catch((error: unknown) => (error instanceof FitImportError ? null : Promise.reject(error))));
      return fits;
    });
  } catch (error) {
    return { cards: plain, prices: NOTHING_OPEN, problem: explain(error).message };
  }
  const sde = await serverSde();
  const nameOf = (type: number) => sde?.type(type)?.name ?? TEXTS.type(type);
  const positions = read.map((fit) => (fit ? wanted(fit.parts, false) : []));
  const types = [...new Set(positions.flat().flatMap(({ type, unbuyable }) => (unbuyable ? [] : type)))];
  const [here] = types.length > 0 ? await ordersFor(sql, { visitor: accountId, signedIn: true }, accountId, [place], types) : [];
  const owned = (await ownStock(sql, accountId, [], false)).at ? await ownedTypes(sql, accountId, { fitted: false }) : null;
  return {
    problem: null,
    prices: { pending: here?.pending === true && [...here.orders.values()].includes(null), why: here?.why ?? null },
    cards: read.map((fit, i): ShownCard => {
      if (!fit) return plain[i]!;
      const parts = positions[i]!;
      const stock = owned && coverage(parts, owned);
      return {
        ...plain[i]!,
        now: {
          ship: fit.shipTypeId,
          ...coreOf(fit.stats),
          align: fit.stats.alignTime,
          reach: fit.reach,
          tank: fit.library!.tank,
          mutated: fit.library!.mutated,
          lacks: [...fit.stats.missingSkills.map(({ typeId, required }) => `${nameOf(typeId)} ${LEVELS[required]}`), ...fit.sheet.violations],
          price: priceOf(parts, here, 1),
          priceOfAll: priceOf(parts, here, count),
          enough: enoughOf(parts, here, count, nameOf),
          stock: stock && { have: stock.have, of: stock.of, missing: stock.missing.map(({ type, quantity }) => ({ name: nameOf(type), quantity })) },
        },
      };
    }),
  };
}

const NOTHING_OPEN: Prices = { pending: false, why: null };

function priceOf(parts: Part[], here: Here | undefined, count: number): Price {
  const { total, about, left, missing, unknown, priced, state } = costOf(
    parts.map((part) => ({ ...part, quantity: part.quantity * count })),
    ({ type, quantity }) => {
      const offer = walk(here?.orders.get(type) ?? null, quantity);
      return { offer, at: null, why: null, again: offer.state === 'unknown' && here?.pending === true };
    },
  );
  // Nothing known is not the same as free.
  return { total: priced > 0 ? total : null, about, left, missing, unknown, loading: state === 'again' };
}

/** For how many ships the place has every part whose orders are known. */
function enoughOf(parts: Part[], here: Here | undefined, count: number, nameOf: (type: number) => string): { ships: number; part: string } | null {
  const [scarcest] = parts
    .flatMap(({ type, quantity }) => {
      const orders = here?.orders.get(type);
      return orders ? { type, ships: walk(orders, quantity * count).found / quantity } : [];
    })
    .sort((a, b) => a.ships - b.ships);
  return scarcest && scarcest.ships < count ? { ships: Math.floor(scarcest.ships), part: nameOf(scarcest.type) } : null;
}
