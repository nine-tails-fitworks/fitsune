// The single ships an account owns, and what is fitted in them. Valuable for spies: the account and the permission are in
// every query, nothing of it is in the log, and what a player calls a ship never leaves these pages, not even with its fit.
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Sde } from '@eveshipfit/sde-loader';
import { z } from 'zod';
import { placeOf } from '../bench/catalog.ts';
import { calculatedLike } from '../bench/sheet.ts';
import { TEXTS as BENCH } from '../bench/texts.ts';
import { ownParts } from '../hangar/values.ts';
import { texts } from '../i18n.ts';
import type { Asset } from '../market/stock.ts';
import { UNNAMED } from '../market/type-names.ts';
import type { Rack, Side } from '../ships/rebuild.ts';
import { FitImportError, MAX_FIT_ITEMS, type EsiFitting, type Missing, type Mutation } from '../sim/engine.ts';
import { isPart, type Content } from './assets.ts';
import type { Query } from './db.ts';
import { esi, EsiError } from './esi.ts';
import { ReaderError, readPasted, type ReadFit, type Roll, type View } from './fits/reader.ts';
import { serverSde } from './fits/ships.ts';
import { valuesWith } from './fits/values.ts';
import { log } from './log.ts';
import { GROUPS } from './scopes.ts';

const TEXTS = texts({
  de: { left: (names: string) => `Nicht im Fit: ${names}.`, more: (count: number) => `${count} weitere Sorten` },
  en: { left: (names) => `Not in the fit: ${names}.`, more: (count) => (count === 1 ? '1 more kind' : `${count} more kinds`) },
});

export type OwnShip = { id: number; type: number; characterId: number; character: string; name: string | null; place: string };
export type ShipContent = OwnShip & { content: Content[]; /** So many kinds of cargo are not in it. */ left: number };

/** Those a character still lets Fitsune see. */
const from = (sql: Query, accountId: string) => sql`
  from own_ship join character on character.id = own_ship.character_id
    join character_token on character_token.character_id = character.id
    join character_data on character_data.character_id = character.id and character_data.kind = own_ship.kind
  where account_id = ${accountId} and ${GROUPS.assets.scopes[0]} = any(scopes) and 'assets' <> all(groups_off)`;
const columns = (sql: Query) => sql`item_id as id, ship_type_id as type, character.id as "characterId", character.name as character, own_ship.name, place`;

/** Without what is in them. */
export const ownShips = (sql: Query, accountId: string): Promise<OwnShip[]> =>
  sql<OwnShip[]>`select ${columns(sql)} ${from(sql, accountId)} order by own_ship.name nulls last, item_id`;

/** Null for one of somebody else, and for one that nobody has. */
export async function ownShip(sql: Query, accountId: string, id: number): Promise<ShipContent | null> {
  // Given to another own character, both have it until EVE has new lists.
  const [ship] = await sql<ShipContent[]>`select ${columns(sql)}, content, left_out as "left" ${from(sql, accountId)} and item_id = ${id} order by fetched_at desc limit 1`;
  return ship ?? null;
}

/** As it stands in an address. */
export const shipIdSchema = z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).refine(Number.isSafeInteger);

const SLOT = /^(Hi|Med|Lo|Rig|SubSystem)Slot\d$/;
const RACKS = { Hi: 'high', Med: 'medium', Lo: 'low', Rig: 'rig', SubSystem: 'subsystem' } as const;
type Item = EsiFitting['items'][number];

/** What of it goes into a fit, what is cargo, and what this ship cannot have. The engine throws for some of that. */
function sorted(content: Content[], sde: Sde): { items: Item[]; cargo: Item[]; out: Item[] } {
  const [items, cargo, out]: Item[][] = [[], [], []];
  const loads: Item[] = [];
  const taken = new Set<string>();
  for (const { flag, type: type_id, quantity } of content) {
    const item = { flag, type_id, quantity };
    const type = sde.type(type_id);
    const place = type && placeOf(type);
    if (!isPart(flag)) (type ? cargo! : out!).push(item);
    else if (SLOT.test(flag)) {
      const rack = RACKS[SLOT.exec(flag)![1] as keyof typeof RACKS];
      if (place === 'charge') loads.push(item);
      // The game keeps old subsystems, and no format can store them.
      else if (place !== rack || taken.has(flag) || (rack === 'subsystem' && !type!.published)) out!.push(item);
      else {
        taken.add(flag);
        items!.push(item);
      }
    } else (place === (flag === 'DroneBay' ? 'drone_bay' : 'fighter_bay') ? items! : out!).push(item);
  }
  for (const item of loads) (taken.has(item.flag) ? items! : out!).push(item);
  return { items: items!, cargo: cargo!.sort((a, b) => Number(b.flag === 'Cargo') - Number(a.flag === 'Cargo')), out: out! };
}

const ROLLS_MS = 3000;
/** More mutated parts than this no ship has in use. */
const MOST_ROLLS = 40;
const rollSchema = z.object({
  source_type_id: z.int().positive(),
  mutator_type_id: z.int().positive(),
  dogma_attributes: z.array(z.object({ attribute_id: z.int(), value: z.number() })),
});
/** They never change. */
const rolled = new Map<number, Mutation>();
const MOST_KEPT = 5000;

/** What the mutated parts have rolled, as far as EVE says it soon. It is public, and EVE does not hear who asks. */
async function rollsOf(accountId: string, content: Content[], sde: Sde): Promise<Roll[]> {
  const parts = content.flatMap(({ item, type }) => (item === undefined ? [] : [{ item, type }])).slice(0, MOST_ROLLS);
  const asks = parts.filter(({ item }) => !rolled.has(item)).map(async ({ item, type }) => {
    try {
      const answer = await esi({ path: `/dogma/dynamic/items/${type}/${item}`, schema: rollSchema, group: 'dogma-dynamic' }, { visitor: accountId, signedIn: true });
      if (answer.status !== 'fresh') return;
      const { source_type_id: base, mutator_type_id, dogma_attributes } = answer.data;
      const mutaplasmid = sde.mutaplasmid(mutator_type_id);
      if (!mutaplasmid?.mappings.some(({ resultingTypeId, applicableTypeIds }) => resultingTypeId === type && applicableTypeIds.includes(base))) return;
      // EVE gives all attributes, also those that are the same for every part of the type.
      rolled.set(item, { base, attributes: new Map(dogma_attributes.flatMap(({ attribute_id, value }) => (mutaplasmid.attributes.has(attribute_id) ? [[attribute_id, value]] : []))) });
      if (rolled.size > MOST_KEPT) rolled.delete(rolled.keys().next().value!);
    } catch (error) {
      // The page names the parts without their values.
      log('warn', 'mutated part not read', { reason: error instanceof EsiError ? error.code : 'FAILED' });
    }
  });
  if (asks.length > 0) await Promise.race([Promise.all(asks), sleep(ROLLS_MS, undefined, { ref: false })]);
  return parts.flatMap(({ item, type }) => (rolled.has(item) ? [{ type, mutation: rolled.get(item)! }] : []));
}

/** Throws a ReaderError or a FitImportError, but never for what is in the ship. */
async function read(ship: ShipContent, items: Item[], out: Item[], options: Parameters<typeof readPasted>[1]): Promise<{ read: ReadFit; missing: Missing; rolls: Roll[] }> {
  const sde = await serverSde();
  const named = (some: Item[]) => some.map(({ type_id, quantity }) => ({ name: sde?.type(type_id)?.name ?? UNNAMED.type(type_id), quantity }));
  // Without a name, so the fit is called like its hull: the name of the ship is nobody's business where the fit goes.
  const text = (some: Item[]) => JSON.stringify({ name: '', description: '', ship_type_id: ship.type, items: some } satisfies EsiFitting);
  const { rolls = [], ...rest } = options ?? {};
  const isRefused = (error: unknown) => error instanceof FitImportError && error.code !== 'TIMEOUT';
  for (const some of rolls.length > 0 ? [rolls, []] : [[]]) {
    try {
      const read = await readPasted(text(items), { ...rest, rolls: some });
      return { read, missing: [...named(out), ...read.missing], rolls: some };
    } catch (error) {
      if (!isRefused(error)) throw error;
    }
  }
  return { read: await readPasted(text([]), rest), missing: named([...out, ...items]), rolls: [] };
}

/** The fit of a ship as the workbench takes it, and what is to say about it. */
export async function fitOfShip(accountId: string, ship: ShipContent): Promise<{ esf: string; name: string; missing: string }> {
  const sde = await serverSde();
  if (!sde) throw new ReaderError('NO_DATA');
  const { items, cargo, out } = sorted(ship.content, sde);
  const rolls = await rollsOf(accountId, ship.content, sde);
  let result = await read(ship, items, out, { rolls });
  if (cargo.length > 0) {
    // Its own hold counts, with what is built in and skills at V. The others, for ore or whole ships, have no place in a fit.
    let left = result.read.sheet.cargo.total + 0.01;
    const [aboard, ashore]: Item[][] = [[], []];
    for (const item of cargo) {
      const volume = (sde.type(item.type_id)?.volume ?? 0) * item.quantity;
      const fits = volume <= left && items.length + aboard!.length < MAX_FIT_ITEMS;
      if (fits) left -= volume;
      // Whatever hold it is in: a fit has only this one.
      (fits ? aboard! : ashore!).push({ ...item, flag: 'Cargo' });
    }
    result = await read(ship, [...items, ...aboard!], [...out, ...ashore!], { rolls });
  }
  const { read: fit, missing } = result;
  return { esf: fit.esf, name: fit.name, missing: notesOf(missing, ship.left, withoutRolls(ship, sde, result.rolls)) };
}

/** Whose values nobody knows, by name, and what they are calculated like. */
function withoutRolls({ content }: ShipContent, sde: Sde, rolls: Roll[]): string[] {
  const left = new Map<number, number>();
  for (const { type, item } of content) if (item !== undefined) left.set(type, (left.get(type) ?? 0) + 1);
  for (const { type } of rolls) left.set(type, left.get(type)! - 1);
  return [...left].flatMap(([type, count]) => (count > 0 ? [calculatedLike(type, sde)] : []));
}

/** More names than these nobody reads. */
const MOST_NAMED = 12;
export function notesOf(missing: Missing, left: number, unrolled: string[]): string {
  const counts = new Map<string, number>();
  for (const { name, quantity } of missing) counts.set(name, (counts.get(name) ?? 0) + quantity);
  const more = Math.max(0, counts.size - MOST_NAMED) + left;
  const names = [...counts].slice(0, MOST_NAMED).map(([name, quantity]) => `${quantity}x ${name}`);
  return [
    names.length + more > 0 && TEXTS.left([...names, more > 0 && TEXTS.more(more)].filter(Boolean).join(', ')),
    unrolled.length > 0 && BENCH.values.withoutValues(unrolled).strong,
  ].filter(Boolean).join(' ');
}

/** What is fitted in a ship, calculated with the ammunition in its hold. `side` is everything in it, as it is there. `signal`: nobody waits for it any more. */
export async function readShip(accountId: string, ship: ShipContent, view: View, signal: AbortSignal): Promise<{ fit: ReadFit; notes: string; side: Side }> {
  const sde = await serverSde();
  if (!sde) throw new ReaderError('NO_DATA');
  const { items, cargo, out } = sorted(ship.content, sde);
  const ammo = cargo.flatMap(({ flag, type_id }) => (flag === 'Cargo' ? [type_id] : []));
  const rolls = await Promise.race([rollsOf(accountId, ship.content, sde), once(signal, 'abort').then(() => [])]);
  // Its place goes to the next one.
  if (signal.aborted) throw new ReaderError('BUSY');
  const { read: fit, missing, rolls: used } = await read(ship, items, out, { rolls, view, ammo });
  const side: Side = { fitted: new Map(), aboard: new Map() };
  for (const { type_id: type, quantity } of items) {
    const place = placeOf(sde.type(type)!)!;
    if (place === 'charge') side.aboard.set(type, (side.aboard.get(type) ?? 0) + quantity);
    else side.fitted.set(type, { rack: place as Rack, quantity: (side.fitted.get(type)?.quantity ?? 0) + quantity });
  }
  for (const { type_id: type, quantity } of cargo) side.aboard.set(type, (side.aboard.get(type) ?? 0) + quantity);
  return { fit, notes: notesOf(missing, 0, withoutRolls(ship, sde, used)), side };
}

/** What the hangar shows of a ship besides its parts, with the skills and implants of its character. */
export const valuesOfShip = (accountId: string, ship: ShipContent, signal: AbortSignal) => valuesWith(accountId, ship.characterId, (view) => readShip(accountId, ship, view, signal));

/** What somebody owns besides the cargo of this ship. */
export function besides(assets: Asset[], ship: ShipContent): Asset[] {
  const cargo = new Map<number, number>();
  for (const { flag, type, quantity } of ship.content) if (!isPart(flag)) cargo.set(type, (cargo.get(type) ?? 0) + quantity);
  return assets.map((asset) => {
    if (asset.character !== ship.character || asset.place !== ship.place || asset.fitted || asset.copy || asset.assembled) return asset;
    const aboard = Math.min(asset.quantity, cargo.get(asset.type) ?? 0);
    cargo.set(asset.type, (cargo.get(asset.type) ?? 0) - aboard);
    return { ...asset, quantity: asset.quantity - aboard };
  }).filter(({ quantity }) => quantity > 0);
}

/** By name. Works also when nothing can be calculated. */
export async function partsOfShip({ content }: ShipContent) {
  const sde = await serverSde();
  return ownParts(content, (type) => sde?.type(type)?.name ?? UNNAMED.type(type), (type) => sde?.type(type)?.categoryId === 8);
}
