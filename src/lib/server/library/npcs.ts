// Which NPCs were on killmails where, and what follows from it for the rats of a place.
import type { Sde } from '@eveshipfit/sde-loader';
import { PIRATES, type Attacker, type Tier } from '../../library/activity.ts';
import { CHARGE, missileOf, NPC, ratsFrom, type Rats } from '../../library/rats.ts';
import type { Query } from '../db.ts';
import { serverSde } from '../fits/ships.ts';
import { factionNames, pirateCorporations, pirates, regionOf } from './places.ts';
import { daysBefore, KEPT_DAYS, yesterday } from './store.ts';

const MIN_KILLS = 10;

/** In place of the faction that a killmail names: many pirates have only a corporation, and many rogue drones the faction "Unknown". */
export function pirateBehind({ corporation_id, faction_id }: { corporation_id?: number; faction_id?: number }): number | null {
  if (faction_id !== undefined && pirates.has(faction_id)) return faction_id;
  return pirateCorporations.get(corporation_id ?? 0) ?? faction_id ?? null;
}

const pirateIds = PIRATES.map((name) => [name, [...pirates].find((id) => factionNames.get(id)!.includes(name))!] as const);
/** The same by the name of the group of the NPC, such as "Asteroid Angel Cartel Cruiser". */
export function withFaction(attacker: Attacker, sde: Sde): Attacker {
  const { player, typeId, factionId } = attacker;
  if (player || (factionId !== null && pirates.has(factionId))) return attacker;
  const group = sde.group(sde.type(typeId ?? 0)?.groupId ?? -1)?.name;
  const [, pirate] = pirateIds.find(([name]) => group?.includes(name)) ?? [];
  return pirate ? { ...attacker, factionId: pirate } : attacker;
}

/** A row of npc_seen: killmails with this faction, with this type of it, or without both with any NPC. */
export type NpcCount = { region_id: number | null; tier: number | null; faction_id: number | null; type_id: number | null; kills: number };

/** Counts killmails, however many of an NPC were on one. Outside the Abyss only pirates count, neither police nor navies. */
export function countNpcs(kills: { systemId: number; tier: Tier | null; attackers: Attacker[] }[], sde: Sde): NpcCount[] {
  const counts = new Map<string, NpcCount>();
  for (const { systemId, tier, attackers } of kills) {
    const region_id = regionOf(systemId);
    if (region_id === null && tier === null) continue;
    const npcs = attackers.flatMap(({ player, typeId, factionId }) => {
      const type = sde.type(typeId ?? 0);
      if (player || !type || (type.categoryId !== NPC && type.categoryId !== CHARGE)) return [];
      const pirate = factionId !== null && pirates.has(factionId) ? factionId : null;
      return tier !== null || pirate ? [{ type, pirate }] : [];
    });
    if (npcs.length === 0) continue;
    // What an NPC launches is in its own values already.
    const launched = new Set(npcs.map(({ type }) => missileOf(type)));
    const add = (faction_id: number | null, type_id: number | null) => {
      const key = [region_id, tier, faction_id, type_id].join();
      const count = counts.get(key) ?? { region_id, tier, faction_id, type_id, kills: 0 };
      count.kills++;
      counts.set(key, count);
    };
    add(null, null);
    for (const pirate of new Set(npcs.map((npc) => (tier === null ? npc.pirate : null)))) {
      if (pirate !== null) add(pirate, null);
      const types = new Set(npcs.filter((npc) => pirate === null || npc.pirate === pirate).map(({ type }) => type.id));
      for (const type of types) if (!launched.has(type)) add(pirate, type);
    }
  }
  return [...counts.values()];
}

/** What the days since this one, or the last 60, say about the rats of a region or of a tier of the Abyss. Null when that is too little. */
export async function ratsIn(sql: Query, where: { regionId: number } | { tier: number }, since = daysBefore(yesterday(), KEPT_DAYS - 1)): Promise<Rats | null> {
  const place = 'tier' in where ? sql`tier = ${where.tier}` : sql`region_id = ${where.regionId}`;
  const rows = await sql<{ faction: number | null; type: number | null; kills: number }[]>`
    select faction_id as faction, type_id as type, sum(kills)::int as kills from npc_seen
    where ${place} and day >= ${since}
    group by faction_id, type_id order by kills desc, faction_id, type_id`;
  const kills = rows.find(({ faction, type }) => faction === null && type === null)?.kills ?? 0;
  const sde = await serverSde();
  if (kills < MIN_KILLS || !sde) return null;
  // In the Abyss it is everything, whoever it belongs to.
  const factions = 'tier' in where ? [{ faction: null, kills }] : rows.filter(({ faction, type }) => faction !== null && type === null);
  const total = factions.reduce((sum, one) => sum + one.kills, 0);
  const profiles = factions.filter(({ kills }) => kills >= MIN_KILLS).flatMap(({ faction, kills }) => {
    const rats = ratsFrom(rows.flatMap((row) => (row.type !== null && row.faction === faction ? [{ typeId: row.type, kills: row.kills }] : [])), sde);
    return rats ? [{ faction: faction === null ? null : factionNames.get(faction)!, share: kills / total, ...rats }] : [];
  });
  return profiles.length > 0 ? { kills, profiles, others: 1 - profiles.reduce((sum, { share }) => sum + share, 0) } : null;
}
