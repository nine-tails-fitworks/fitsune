import { error, redirect, type Actions, type ServerLoad } from '@sveltejs/kit';
import { compareFits } from '../../lib/bench/compare.ts';
import { TEXTS as BENCH } from '../../lib/bench/texts.ts';
import { stateTexts } from '../../lib/hangar/texts.ts';
import { texts } from '../../lib/i18n.ts';
import type { Need } from '../../lib/market/loader.ts';
import { stock } from '../../lib/market/stock.ts';
import { UNNAMED } from '../../lib/market/type-names.ts';
import { notAboard, type Rack } from '../../lib/ships/rebuild.ts';
import { ownStock } from '../../lib/server/assets.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { getDb } from '../../lib/server/db.ts';
import { CHANGES, refreshRooms } from '../../lib/server/doctrines/pages.ts';
import { sharedFits } from '../../lib/server/doctrines/store.ts';
import { rebuild, sidesOf, type From, type Rebuilt, type To } from '../../lib/server/fits/rebuild.ts';
import { explain, refuse } from '../../lib/server/fits/requests.ts';
import { serverSde, shipNames } from '../../lib/server/fits/ships.ts';
import { listFits } from '../../lib/server/fits/store.ts';
import { notFound } from '../../lib/server/fits/view.ts';
import { requireTake } from '../../lib/server/limits.ts';
import { addItems, LIST_TEXTS, listIdSchema, listLists, listName } from '../../lib/server/lists.ts';
import { besides } from '../../lib/server/ownships.ts';

const TEXTS = texts({
  de: { lists: 'Änderungen an Einkaufslisten', complete: 'Es fehlt nichts mehr.', refit: (main: string, name: string) => `${name} (Refit von „${main}“)` },
  en: { lists: 'changes to shopping lists', complete: 'Nothing is missing any more.', refit: (main, name) => `${name} (refit of “${main}”)` },
});

export const load = (async (event) => {
  const { accountId } = requireSession(event);
  // Who is in which corporation may have changed since the last visit.
  await refreshRooms(accountId);
  const sides = await sidesOf(accountId, event.url.searchParams);
  if (!sides) redirect(303, '/hangar');
  const { from, to } = sides;
  const isSame = ({ shipTypeId }: { shipTypeId: number }) => shipTypeId === from.shipTypeId;
  const hull = (await shipNames())(from.shipTypeId);
  const shared = {
    hull,
    shipTypeId: from.shipTypeId,
    from: from.ship ? { ship: from.ship.id, fit: null, name: from.ship.name ?? hull, own: true } : { ship: null, fit: from.fit.id, name: from.fit.name, own: from.fit.own },
    to: to && { id: to.id, name: to.name, own: to.own },
    own: (await listFits(getDb(), accountId)).filter((fit) => isSame(fit) && fit.id !== from.fit?.id).map(({ id, name, refitOf }) => ({ id, name: refitOf === null ? name : TEXTS.refit(refitOf, name) })),
    groups: (await sharedFits(getDb(), accountId)).filter(isSame).flatMap(({ id, name, doctrine, room, refits }) => [{ id, name }, ...refits.map((refit) => ({ id: refit.id, name: TEXTS.refit(name, refit.name) }))]
      .filter((fit) => fit.id !== from.fit?.id).map((fit) => ({ id: fit.id, name: `${fit.name} (${doctrine}, ${room})` }))),
  };
  if (!to) return { ...shared, problem: null, guide: null };
  try {
    return { ...shared, problem: null, guide: await guideOf(accountId, from, await rebuild(accountId, from, to, event.request.signal)) };
  } catch (cause) {
    const { status, message } = explain(cause);
    if (status === 429 && event.request.method === 'GET') error(429, message);
    return { ...shared, problem: message, guide: null };
  }
}) satisfies ServerLoad;

/** What is missing and who has the rest, from what is stored. */
async function ownedOf(accountId: string, from: From, needs: Need[]) {
  const own = await ownStock(getDb(), accountId, needs.map(({ type }) => type), false);
  const { at, parts } = stock(from.ship ? besides(own.assets, from.ship) : own.assets, needs, { ...(from.ship && { at: from.ship.place }), fitted: false });
  return { own, at, parts };
}

async function guideOf(accountId: string, from: From, { plan, before, after, pilot, training, notes }: Rebuilt) {
  const sde = await serverSde();
  const nameOf = (type: number) => sde?.type(type)?.name ?? UNNAMED.type(type);
  const { own, at, parts } = await ownedOf(accountId, from, notAboard(plan));
  const known = new Map(parts.map((part) => [part.type, part]));
  const placeOf = (rack: Rack) => ({ ...BENCH.board.racks, ...BENCH.board.holds })[rack];
  const where = ({ type, quantity, aboard }: { type: number; quantity: number; aboard: number }) => {
    const part = quantity > aboard ? known.get(type) : undefined;
    return {
      type, name: nameOf(type), quantity, aboard,
      here: (part?.here ?? []).map(({ character, quantity }) => ({ character, quantity })),
      elsewhere: (part?.elsewhere ?? []).map(({ character, quantity, place }) => ({ character, quantity, place: own.places[place] ?? '' })),
    };
  };
  return {
    out: plan.out.map(({ type, rack, quantity }) => ({ type, name: nameOf(type), quantity, place: placeOf(rack), isRig: rack === 'rig' })),
    in: plan.in.map((step) => ({ ...where(step), place: placeOf(step.rack) })),
    // What lies there already needs nothing.
    load: plan.load.filter(({ quantity, aboard }) => quantity > aboard).map(where),
    missing: parts.filter(({ missing }) => missing > 0).map(({ type, missing }) => ({ type, name: nameOf(type), quantity: missing })),
    /** Where the parts of `here` are. */
    at: at === null ? null : (own.places[at] ?? null),
    stock: { isKnown: own.at !== null, texts: stateTexts(own, Date.now(), false) },
    lists: (await listLists(getDb(), accountId)).map(({ id, name }) => ({ id, name })),
    values: compareFits(before, after).filter(({ group }) => group === 'core' || group === 'movement').flatMap(({ rows }) => rows),
    pilot, training, notes, violations: after.sheet.violations, lacks: after.sheet.missingSkills,
  };
}

export const actions = {
  /** What is missing, on a list of the account itself. */
  async list(event) {
    const { accountId } = requireSession(event);
    const target = (await event.request.formData()).get('list') || null;
    requireTake({ ...CHANGES, name: 'rebuilds' }, accountId, event, TEXTS.lists);
    const listId = target === null ? null : (listIdSchema.safeParse(target).data ?? error(404, LIST_TEXTS.unknown));
    await refreshRooms(accountId);
    const sides = await sidesOf(accountId, event.url.searchParams);
    if (!sides?.to) notFound();
    const { from, to }: { from: From; to: To } = { from: sides.from, to: sides.to };
    let saved: string | null;
    try {
      const { plan } = await rebuild(accountId, from, to, event.request.signal);
      const missing = (await ownedOf(accountId, from, notAboard(plan))).parts.flatMap(({ type, missing }) => (missing > 0 ? [{ type, quantity: missing }] : []));
      if (missing.length === 0) return { message: TEXTS.complete };
      saved = await addItems(getDb(), accountId, listId === null ? { name: listName(to.name) } : { listId }, missing);
    } catch (problem) {
      return refuse(problem, {});
    }
    if (saved === null) error(404, LIST_TEXTS.unknown);
    redirect(303, `/einkauf?liste=${saved}`);
  },
} satisfies Actions;
