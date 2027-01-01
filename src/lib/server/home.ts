// What the start page shows.
import type { Query } from './db.ts';
import { shipNames } from './fits/ships.ts';
import { listFits } from './fits/store.ts';
import { listLists } from './lists.ts';

const SHOWN = 4;
const SHIPS = 8;
const KEPT_MS = 600_000;

export type Popular = { day: string; ships: { id: number; name: string; losses: number }[] };
export type Own = {
  fits: { id: string; name: string; ship: string; shipTypeId: number; at: Date }[];
  lists: { id: string; name: string; count: number; open: number }[];
  doctrines: { id: string; name: string; room: string; at: Date }[];
};

/** The ships that were lost most on the newest day of the library. Null while it is empty. It is the same for all, so it is kept for a while. */
export async function popularShips(sql: Query): Promise<Popular | null> {
  if (!kept || kept.until < Date.now()) {
    const asked = { until: Date.now() + KEPT_MS, found: readPopular(sql) };
    kept = asked;
    // The next one asks again.
    asked.found.then((found) => found ?? forget(asked), () => forget(asked));
  }
  const found = await kept.found;
  if (!found) return null;
  // The names are in the language of whoever asks.
  const nameOf = await shipNames();
  return { ...found, ships: found.ships.map((ship) => ({ ...ship, name: nameOf(ship.id) })) };
}
type Losses = { day: string; ships: { id: number; losses: number }[] };
type Kept = { until: number; found: Promise<Losses | null> };
let kept: Kept | undefined;
const forget = (asked: Kept) => {
  if (kept === asked) kept = undefined;
};

async function readPopular(sql: Query): Promise<Losses | null> {
  const rows = await sql<{ day: string; ship: number; losses: number }[]>`
    select day::text, ship_type_id as ship, count(*)::int as losses from library_sighting join library_fit on library_fit.id = fit_id
    where day = (select max(day) from library_day) and source = 'killmail' group by day, ship_type_id order by losses desc, ship limit ${SHIPS}`;
  if (rows.length === 0) return null;
  return { day: rows[0]!.day, ships: rows.map(({ ship, losses }) => ({ id: ship, losses })) };
}

/** What this account has worked on last, and the newest doctrines it may read. */
export async function ownWork(sql: Query, accountId: string): Promise<Own> {
  const [fits, lists, doctrines, nameOf] = await Promise.all([
    listFits(sql, accountId),
    listLists(sql, accountId),
    // Only what every member sees: whether somebody still leads would have to be asked at EVE first.
    sql<Own['doctrines']>`
      select doctrine.id, version.name, room.name as room, published_at as at
      from doctrine join room on room.id = room_id
        cross join lateral (select name, published_at from doctrine_version where doctrine_id = doctrine.id and number is not null order by number desc limit 1) version
      where visibility = 'all' and not archived and deleted_at is null
        -- Of a circle only who takes part: anybody can invite a corporation to one.
        and exists (select from room_access where room_access.room_id = room.id and account_id = ${accountId} and (room.kind <> 'friends' or is_member))
      order by published_at desc, doctrine.id limit ${SHOWN}`,
    shipNames(),
  ]);
  return {
    fits: fits.slice(0, SHOWN).map(({ id, name, shipTypeId, updatedAt }) => ({ id, name, ship: nameOf(shipTypeId), shipTypeId, at: updatedAt })),
    lists: lists.filter(({ open }) => open > 0).slice(0, SHOWN),
    doctrines: [...doctrines],
  };
}
