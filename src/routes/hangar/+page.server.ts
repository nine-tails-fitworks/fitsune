import type { ServerLoad } from '@sveltejs/kit';
import { groupShips, OUT, readView, whatHides, type Ship } from '../../lib/hangar/hangar.ts';
import type { Where } from '../../lib/hangar/where.ts';
import { placeText } from '../../lib/market/stock-text.ts';
import { ownStock } from '../../lib/server/assets.ts';
import { listCharacters } from '../../lib/server/auth/characters.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { getDb } from '../../lib/server/db.ts';
import { hulls } from '../../lib/server/fits/ships.ts';
import { fitCounts } from '../../lib/server/fits/store.ts';
import { regions, systemOf } from '../../lib/server/library/places.ts';
import { ownShips } from '../../lib/server/ownships.ts';
import { placeSystems } from '../../lib/server/where.ts';
import { PILOTS, STOCK } from '../../lib/sync.ts';

/** Places that count for nothing are not offered either. */
const PLACELESS = { sicherheit: undefined, region: undefined, system: undefined, station: undefined };

export const load = (async (event) => {
  event.depends(PILOTS, STOCK);
  const { accountId } = requireSession(event);
  const { charakter, ...view } = readView(event.url.searchParams);
  const hullOf = await hulls();
  // Only what is stored: the page asks for more itself.
  const [own, characters, fits, built, systemAt] = await Promise.all([
    ownStock(getDb(), accountId, 'ships', false),
    listCharacters(getDb(), accountId),
    fitCounts(getDb(), accountId),
    ownShips(getDb(), accountId),
    placeSystems(getDb(), accountId),
  ]);
  const who = characters.find(({ id }) => id === charakter);

  // Without what is in them: that comes with the first look at one.
  const singles = Map.groupBy(built, ({ type, place, character }) => `${type} ${place} ${character}`);

  const known = new Map<number, Pick<Ship, 'type' | 'name' | 'group' | 'category' | 'fits'>>();
  const ships = new Map<string, Ship>();
  for (const { type, place, character, quantity, assembled, copy } of own.assets) {
    if (copy) continue;
    let hull = known.get(type);
    if (!hull) {
      const { ship: name, ...kind } = hullOf(type);
      hull = { type, name, ...kind, fits: fits.get(type) ?? 0 };
      known.set(type, hull);
    }
    const key = `${type} ${place} ${character}`;
    const ship = ships.get(key) ?? { ...hull, place, placeName: place.startsWith('other:') ? OUT.safety : placeText(own, place), placeLong: own.places[place] ?? '', where: whereOf(systemAt(place)), character, count: 0, packed: 0, singles: (singles.get(key) ?? []).map(({ id, name }) => ({ id, name })) };
    ship.count += quantity;
    if (!assembled) ship.packed += quantity;
    ships.set(key, ship);
  }
  const { assets: _, at, latest, without, denied, failed, places } = own;
  const { places: chosen, ...shown } = groupShips([...ships.values()], view, who?.name);
  return {
    view: { q: view.q, gruppe: view.gruppe, kategorie: view.kategorie, zeigen: view.zeigen, charakter: who?.id, ...chosen },
    ...shown,
    isEmpty: ships.size === 0,
    /** Only when nothing is left. */
    hides: shown.total === 0 ? whatHides([...ships.values()], { ...view, ...PLACELESS, ...chosen }, who?.name) : [],
    characters: characters.length > 1 ? characters.map(({ id, name }) => ({ id, name })) : [],
    /** The names of the places are here so that the page notices new ones. */
    own: { at, latest, without, denied, failed, places },
  };
}) satisfies ServerLoad;

/** Null also for a system that is newer than the list. */
function whereOf(id: number | null): Where | null {
  const system = id === null ? null : systemOf(id);
  const region = system && regions.get(system.regionId);
  return system && region ? { system: { id: system.id, name: system.name }, region, security: system.security } : null;
}
