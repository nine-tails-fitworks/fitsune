// Turning an own ship or an own fit into another fit: both sides of it, for the page that explains it and for the shopping list.
import { error } from '@sveltejs/kit';
import { HANGAR_TEXTS } from '../../hangar/texts.ts';
import { texts } from '../../i18n.ts';
import { planOf, sideOf, type Plan, type Side } from '../../ships/rebuild.ts';
import { skillPlan } from '../../sim/skills.ts';
import { listCharacters } from '../auth/characters.ts';
import { getDb } from '../db.ts';
import { getDoctrineFit } from '../doctrines/store.ts';
import { ownShip, readShip, shipIdSchema, type ShipContent } from '../ownships.ts';
import { readFit, type ReadFit, type View } from './reader.ts';
import { reading } from './requests.ts';
import { serverSde } from './ships.ts';
import { getFit } from './store.ts';
import { fitIdSchema, notFound, parsed, viewOf } from './view.ts';

const TEXTS = texts({ de: { otherShip: 'Umbauen geht nur mit einem Fit für dasselbe Schiff.' }, en: { otherShip: 'You can only refit to a fit for the same ship.' } });

type OwnFit = { id: string; name: string; shipTypeId: number; esf: string };
/** `own` is false for a fit in a doctrine of a group, and for its refits. */
export type To = OwnFit & { own: boolean };
export type From = { shipTypeId: number; ship: ShipContent; fit: null } | { shipTypeId: number; ship: null; fit: To };

/** What the address names, null when it names nothing to start from. Anything foreign is the same as what does not exist. The caller has refreshed the groups. */
export async function sidesOf(accountId: string, query: URLSearchParams): Promise<{ from: From; to: To | null } | null> {
  const [ship, fit, wanted] = ['schiff', 'fit', 'ziel'].map((name) => query.get(name));
  let from: From;
  if (ship) {
    const id = shipIdSchema.safeParse(ship);
    const own = (id.success && (await ownShip(getDb(), accountId, id.data))) || error(404, HANGAR_TEXTS.gone);
    from = { shipTypeId: own.type, ship: own, fit: null };
  } else if (fit) {
    const found = await fitOf(accountId, fit);
    from = { shipTypeId: found.shipTypeId, ship: null, fit: found };
  } else return null;
  if (!wanted) return { from, to: null };
  const to = await fitOf(accountId, wanted);
  if (to.shipTypeId !== from.shipTypeId) error(400, TEXTS.otherShip);
  return { from, to };
}

async function fitOf(accountId: string, given: string): Promise<To> {
  const id = parsed(fitIdSchema, given);
  const own = await getFit(getDb(), accountId, id);
  return own ? { ...own, own: true } : { ...((await getDoctrineFit(getDb(), accountId, id)) ?? notFound()), id, own: false };
}

/** What is in a fit. Implants and boosters stay with the pilot, and the ship stays anyway. */
export const sideOfFit = ({ sheet, parts, shipTypeId }: Pick<ReadFit, 'sheet' | 'parts' | 'shipTypeId'>): Side =>
  sideOf(sheet, parts.flatMap(({ type, quantity, worn }) => (worn || (type === shipTypeId && quantity === 1) ? [] : [{ type, quantity: quantity - Number(type === shipTypeId) }])));

export type Rebuilt = { plan: Plan; before: ReadFit; after: ReadFit; /** Whose skills and implants count, null for all at V. */ pilot: string | null; /** What they have to train for it, for the game. */ training: string[]; notes: string };

/** Throws what `explain` knows. Counts as one reading. */
export async function rebuild(accountId: string, from: From, to: To, signal: AbortSignal): Promise<Rebuilt> {
  const pilotId = from.ship?.characterId ?? (await listCharacters(getDb(), accountId))[0]!.id;
  const { view, pilot } = await viewOf(getDb(), accountId, { pilot: String(pilotId), implants: '' });
  const sde = await serverSde();
  return reading(accountId, async () => {
    const before = from.ship ? await readShip(accountId, from.ship, view, signal) : await readOwn(from.fit, view);
    const after = await readOwn(to, view);
    return { plan: planOf(before.side, after.side), before: before.fit, after: after.fit, pilot: pilot?.name ?? null, training: sde ? skillPlan(after.fit.stats.missingSkills, pilot?.skills ?? {}, sde) : [], notes: before.notes };
  });
}

/** With the best ammunition of its cargo hold in weapons without any, as in the lists. */
async function readOwn({ esf }: { esf: string }, view: View): Promise<{ fit: ReadFit; notes: string; side: Side }> {
  const fit = await readFit(esf, view, { ammo: [] });
  return { fit, notes: '', side: sideOfFit(fit) };
}
