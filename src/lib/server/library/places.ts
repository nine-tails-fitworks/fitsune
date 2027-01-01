// Where things are in EVE and whom its NPCs belong to. The list is made by tools/universe.ts and is for the server only.
import { log } from '../log.ts';
import universe from './universe.json' with { type: 'json' };

/** `security` as the game shows it, such as -0.7. */
export type System = { id: number; name: string; regionId: number; security: number };
export type Region = { id: number; name: string };

const systems = (universe.systems as [number, string, number, number][]).map(([id, name, regionId, security]): System => ({ id, name, regionId, security }));
/** By id. */
export const regions: ReadonlyMap<number, Region> = new Map((universe.regions as [number, string][]).map(([id, name]): [number, Region] => [id, { id, name }]));
const systemById = new Map(systems.map((system) => [system.id, system]));
const places = new Map([
  ...[...regions.values()].map((region) => [region.name.toLowerCase(), { region }] as const),
  ...systems.map((system) => [system.name.toLowerCase(), { system, region: regions.get(system.regionId)! }] as const),
]);
export const factionNames: ReadonlyMap<number, string> = new Map(universe.factions as [number, string][]);
export const pirates: ReadonlySet<number> = new Set(universe.pirates);
/** The faction of the corporations of pirate NPCs. */
export const pirateCorporations: ReadonlyMap<number, number> = new Map(universe.pirateCorporations as [number, number][]);

// The file of the repository before anybody ran the tool. Days that were read with it have to be read again.
if (systems.length < 5000) log('warn', 'places are incomplete', { systems: systems.length, remedy: 'node tools/universe.ts' });

/** By its exact name, ignoring case. */
export const findPlace = (name: string): { system?: System; region: Region } | null => places.get(name.toLowerCase()) ?? null;

/** Null for the Abyss and for systems that are not in the list. */
export const regionOf = (systemId: number): number | null => systemOf(systemId)?.regionId ?? null;
export const systemOf = (id: number): System | null => systemById.get(id) ?? null;
