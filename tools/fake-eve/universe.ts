// A few places and factions in the form of ESI. The numbers of E-FIC0, of the constellations and of the Abyss are invented.
export type FakeUniverse = {
  regions: { region_id: number; name: string }[];
  constellations: { constellation_id: number; region_id: number; systems: number[] }[];
  systems: { system_id: number; name: string; security_status: number }[];
  factions: { faction_id: number; name: string; corporation_id?: number; militia_corporation_id?: number }[];
};

export const exampleUniverse = (): FakeUniverse => ({
  regions: [
    { region_id: 10000043, name: 'Domain' },
    { region_id: 10000002, name: 'The Forge' },
    { region_id: 10000035, name: 'Deklein' },
    { region_id: 12000001, name: 'ADR01' },
  ],
  constellations: [
    { constellation_id: 20009991, region_id: 10000002, systems: [30000144, 30000142] },
    { constellation_id: 20009992, region_id: 10000043, systems: [30002187] },
    { constellation_id: 20009993, region_id: 10000035, systems: [30009999] },
    { constellation_id: 22000001, region_id: 12000001, systems: [32000001] },
  ],
  systems: [
    { system_id: 30000142, name: 'Jita', security_status: 0.9459131360054016 },
    { system_id: 30000144, name: 'Perimeter', security_status: 0.9461590647697449 },
    { system_id: 30002187, name: 'Amarr', security_status: 1 },
    { system_id: 30009999, name: 'E-FIC0', security_status: -0.7123456 },
    { system_id: 32000001, name: 'AD001', security_status: -0.99 },
  ],
  factions: [
    { faction_id: 500020, name: 'Serpentis', corporation_id: 1000135 },
    { faction_id: 500001, name: 'Caldari State', corporation_id: 1000035, militia_corporation_id: 1000180 },
    { faction_id: 500006, name: 'CONCORD Assembly', corporation_id: 1000137 },
    { faction_id: 500010, name: 'Guristas Pirates', corporation_id: 1000127, militia_corporation_id: 1000437 },
    { faction_id: 500011, name: 'Angel Cartel', corporation_id: 1000138, militia_corporation_id: 1000436 },
    { faction_id: 500012, name: 'Blood Raider Covenant', corporation_id: 1000134 },
    { faction_id: 500019, name: "Sansha's Nation", corporation_id: 1000162 },
    { faction_id: 500021, name: 'Unknown' },
    { faction_id: 500025, name: 'Rogue Drones', corporation_id: 1000287 },
  ],
});
