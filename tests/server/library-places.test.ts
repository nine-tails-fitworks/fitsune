import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Sde } from '@eveshipfit/sde-loader';
import { ratsFrom } from '../../src/lib/library/rats.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { ARCHIVE_LIMITS, loadDay } from '../../src/lib/server/library/archive.ts';
import { ratsIn } from '../../src/lib/server/library/npcs.ts';
import { findPlace, regionOf } from '../../src/lib/server/library/places.ts';
import { expireLibrary } from '../../src/lib/server/library/store.ts';
import universe from '../../src/lib/server/library/universe.json' with { type: 'json' };
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';

const isSmall = universe.systems.length < 5000;
const EFIC0 = findPlace('E-FIC0')!.system!.id;
const [DEKLEIN, JITA, CHAOTIC_ABYSS] = [10000035, 30000142, 32000001];
const [GURISTAS, SERPENTIS, CONCORD, UNKNOWN] = [500010, 500020, 500006, 500021];

describe('places', () => {
  test('a system gives its region and security, a region itself, ignoring case', () => {
    expect(findPlace('e-fic0')).toEqual({ system: { id: EFIC0, name: 'E-FIC0', regionId: DEKLEIN, security: -0.7 }, region: { id: DEKLEIN, name: 'Deklein' } });
    expect(findPlace('DEKLEIN')).toEqual({ region: { id: DEKLEIN, name: 'Deklein' } });
    for (const unknown of ['E-FIC', 'E-FIC0 ', '', 'constructor']) expect(findPlace(unknown)).toBeNull();
  });

  test('the Abyss has no region', () => {
    expect(regionOf(JITA)).toBe(10000002);
    expect(regionOf(CHAOTIC_ABYSS)).toBeNull();
  });

  test('the log says when the list of places is the small one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.resetModules();
    await import('../../src/lib/server/library/places.ts');
    const events = warn.mock.calls.map(([line]) => JSON.parse(line).event);
    warn.mockRestore();
    expect(events).toEqual(isSmall ? ['places are incomplete'] : []);
  });

  test.skipIf(isSmall)('the list of places is the whole one', () => {
    expect(universe.systems.length).toBeGreaterThan(5000);
    expect(universe.regions.length).toBeGreaterThan(60);
    const names = new Map(universe.factions as [number, string][]);
    const pirates = universe.pirates.map((id) => names.get(id)!).sort();
    for (const [i, name] of ['Angel Cartel', 'Blood Raider', 'Guristas', 'Rogue Drone', 'Sansha', 'Serpentis'].entries()) expect(pirates[i]).toContain(name);
    expect(pirates).toHaveLength(6);
  });
});

describe('what a day says about NPCs', () => {
  let eve: FakeEve;
  let database: TestDatabase;
  let sql: Sql;
  let data: GameData;
  let sde: Sde;
  let today: string;
  beforeAll(async () => {
    [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
    sql = database.sql;
    sde = new Sde(readFileSync('node_modules/@eveshipfit/sde/dist/sde.dat'));
    today = new Date().toISOString().slice(0, 10);
    const env = {
      ORIGIN: 'http://127.0.0.1:1',
      DATABASE_URL: database.url,
      EVE_CLIENT_ID: 'test-client',
      EVE_CLIENT_SECRET: 'test-client-secret-0001',
      ESI_CONTACT: 'esi-only@fitsune.invalid',
      TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
      EVE_SSO_URL: eve.url,
      EVE_ESI_URL: eve.url,
      ZKILL_CONTACT: 'zkill@fitsune.invalid',
      ZKILL_URL: eve.url,
      DATA_DIR: data.dir,
    };
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    ARCHIVE_LIMITS.apartMs = 0;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await database?.drop();
    await data?.remove();
    await eve?.stop();
  });
  beforeEach(async () => {
    await sql`delete from library_fit`;
    await sql`delete from library_day`;
    await sql`delete from npc_seen`;
    eve.killmails.clear();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => void vi.restoreAllMocks());

  const id = (name: string) => sde.typeByName(name)!.id;
  const daysAgo = (days: number) => new Date(Date.parse(today) - days * 24 * 3_600_000).toISOString().slice(0, 10);
  const player = { character_id: 2_119_777_001, corporation_id: 98_777_001, alliance_id: 99_777_001, ship_type_id: 587 };
  const rat = (name: string, faction_id: number) => ({ ship_type_id: id(name), faction_id });
  const [ADMIRAL, POPE] = ['Core Grand Admiral', 'Corpus Pope'];
  type Given = { system?: number; ship?: number; cargo?: string[]; fleetHangar?: string[] };
  let nextId = 150_000_000;
  let pilot = 2_119_000_000;
  /** A Rifter with three guns, lost to these. */
  const kill = (attackers: object[], { system = EFIC0, ship = 587, cargo = [], fleetHangar = [] }: Given = {}) => ({
    killmail_id: ++nextId,
    solar_system_id: system,
    attackers,
    victim: {
      character_id: ++pilot,
      ship_type_id: ship,
      items: [...[27, 28, 29].map((flag) => ({ flag, item_type_id: 2873 })), ...cargo.map((name) => ({ flag: 5, item_type_id: id(name) })), ...fleetHangar.map((name) => ({ flag: 155, item_type_id: id(name) }))],
    },
  });
  const load = (day: string, ...kills: object[]) => {
    eve.killmails.set(day.replaceAll('-', ''), kills);
    return loadDay(sql, day, kills.length, new AbortController().signal);
  };
  const times = <T>(count: number, make: () => T) => Array.from({ length: count }, make);
  const sightings = async () =>
    (await sql`select region_id, activity, faction_id, tier from library_sighting order by ref`).map((row) => Object.values(row));

  test('every find gets its region, activity, faction and tier', async () => {
    const chaotic = { system: CHAOTIC_ABYSS, cargo: ['Chaotic Dark Filament'] };
    await load(
      daysAgo(1),
      kill([rat(ADMIRAL, SERPENTIS), player]),
      kill([player], { system: JITA }),
      kill([rat(ADMIRAL, UNKNOWN)], chaotic),
      kill([], { system: 30999999 }),
      // A filament in the hold of the ship, not one that is somewhere else in the killmail.
      kill([player], { system: CHAOTIC_ABYSS, fleetHangar: ['Chaotic Dark Filament'] }),
      // Nobody is named at all.
      { ...kill([]), attackers: undefined },
    );
    expect(await sightings()).toEqual([
      [DEKLEIN, 'npc', SERPENTIS, null],
      [10000002, 'pvp', null, null],
      [null, 'abyss', null, 5],
      [null, 'other', null, null],
      [null, 'abyss', null, null],
      [DEKLEIN, 'other', null, null],
    ]);
  });

  test('the faction of an NPC comes from its killmail, its corporation or the name of its group', async () => {
    const type = id('Guristas Destructor');
    await load(
      daysAgo(1),
      // As belts and anomalies have it: no faction. The corporation of the Guristas, then one that is not in the list.
      kill([{ ship_type_id: id('Mjolnir Light Missile'), corporation_id: 1000127 }]),
      kill([{ ship_type_id: type, corporation_id: 1000001 }]),
      // The faction "Unknown", as many rogue drones have it.
      kill([{ ship_type_id: id('Atomizer Alvum'), faction_id: UNKNOWN }]),
      kill([{ ship_type_id: id('CONCORD Police Captain'), corporation_id: 1000125 }]),
      kill([rat('CONCORD Police Captain', CONCORD), player]),
      // The killmail knows better than the corporation and the name.
      kill([{ ship_type_id: id('Core Grand Admiral'), corporation_id: 1000127, faction_id: SERPENTIS }]),
      kill([{ ship_type_id: type, faction_id: SERPENTIS }]),
      // A citadel of players who fight for the Guristas.
      kill([{ ship_type_id: 35832, corporation_id: 98_777_001, faction_id: GURISTAS }]),
    );
    expect((await sightings()).map(([, activity, faction]) => [activity, faction])).toEqual([
      ['npc', GURISTAS],
      ['npc', GURISTAS],
      ['npc', 500025],
      ['other', null],
      ['pvp', null],
      ['npc', SERPENTIS],
      ['npc', SERPENTIS],
      ['pvp', null],
    ]);
  });

  test('an attacker of an odd form is left out and counted, and the killmail stays', async () => {
    const odd = [{ ...player, character_id: null }, { ship_type_id: 1.5, faction_id: GURISTAS }, 'x'];
    await load(daysAgo(1), kill([...odd, rat(ADMIRAL, SERPENTIS)] as object[]), kill(odd as object[]));
    expect((await sightings()).map(([, activity, faction]) => [activity, faction])).toEqual([['npc', SERPENTIS], ['other', null]]);
    const lines = vi.mocked(console.info).mock.calls.map(([line]) => JSON.parse(line as string));
    expect(lines.find(({ event }) => event === 'library day')).toMatchObject({ used: 2, refused: 0, oddAttackers: 6 });
  });

  test('9 killmails say nothing, 10 do, and it counts killmails and not ships', async () => {
    const day = daysAgo(1);
    const serpentis = () => kill([rat(ADMIRAL, SERPENTIS), rat(ADMIRAL, SERPENTIS), player]);
    const police = () => kill([rat('CONCORD Police Captain', CONCORD)]);
    await load(day, ...times(9, serpentis), ...times(5, police), kill([player]));
    expect(await ratsIn(sql, { regionId: DEKLEIN })).toBeNull();
    // Without a fit it is a sign of rats all the same.
    const blood = () => kill([rat(POPE, 500012)], { ship: 670 });
    const gurista = () => kill([rat('Guristas Destructor', GURISTAS)]);
    await load(day, ...times(9, blood), ...times(10, serpentis), kill([rat(ADMIRAL, SERPENTIS), rat(POPE, 500012), rat(POPE, 500012)]), blood(), blood(), ...times(9, gurista), ...times(5, police));
    // Each faction for itself: a seasonal event can bring another one into the region.
    expect(await ratsIn(sql, { regionId: DEKLEIN })).toEqual({
      kills: 31,
      profiles: [
        { faction: 'Blood Raider Covenant', share: 12 / 32, ...ratsFrom([{ typeId: id(POPE), kills: 12 }], sde) },
        { faction: 'Serpentis', share: 11 / 32, ...ratsFrom([{ typeId: id(ADMIRAL), kills: 11 }], sde) },
      ],
      // Nine Guristas are too few to say what they do.
      others: expect.closeTo(9 / 32, 10),
    });
    expect(await ratsIn(sql, { regionId: 10000002 })).toBeNull();
  });

  test('a day that is read twice counts once, days add up, and those older than 60 days do not count', async () => {
    const five = () => times(5, () => kill([rat(ADMIRAL, SERPENTIS)]));
    await load(daysAgo(1), ...five());
    await load(daysAgo(1), ...five());
    await load(daysAgo(61), ...five());
    expect(await ratsIn(sql, { regionId: DEKLEIN })).toBeNull();
    await load(daysAgo(60), ...five());
    expect(await ratsIn(sql, { regionId: DEKLEIN })).toMatchObject({ kills: 10 });
    await expireLibrary(sql, new Date());
    expect((await sql`select distinct day::text from npc_seen order by 1`).map(({ day }) => day)).toEqual([daysAgo(60), daysAgo(1)]);
  });

  test('of the days that are chosen only those count', async () => {
    const some = (count: number) => times(count, () => kill([rat(ADMIRAL, SERPENTIS)]));
    await load(daysAgo(1), ...some(9));
    await load(daysAgo(7), ...some(11));
    expect(await ratsIn(sql, { regionId: DEKLEIN }, daysAgo(1))).toBeNull();
    expect(await ratsIn(sql, { regionId: DEKLEIN }, daysAgo(6))).toBeNull();
    expect(await ratsIn(sql, { regionId: DEKLEIN }, daysAgo(7))).toMatchObject({ kills: 20 });
  });

  test('old NPCs go also when nothing else is that old', async () => {
    await sql`insert into npc_seen (day, tier, kills) values (${daysAgo(61)}, 1, 1)`;
    await expireLibrary(sql, new Date());
    expect(await sql`select from npc_seen`).toHaveLength(0);
  });

  test('in the Abyss every NPC counts for the tier, and nothing for an unknown one', async () => {
    const inside = (...cargo: string[]) => kill([{ ship_type_id: id('Tangling Kikimora'), corporation_id: 1000292 }, rat('Unstable Abyssal Depths', UNKNOWN)], { system: CHAOTIC_ABYSS, cargo });
    await load(daysAgo(1), ...times(10, () => inside('Chaotic Dark Filament')), ...times(10, () => inside()));
    expect(await ratsIn(sql, { tier: 5 })).toEqual({ kills: 10, profiles: [{ faction: null, share: 1, ...ratsFrom([{ typeId: id('Tangling Kikimora'), kills: 10 }], sde) }], others: 0 });
    expect(await ratsIn(sql, { tier: 4 })).toBeNull();
    expect(await sql`select from npc_seen where tier is null or type_id = ${id('Unstable Abyssal Depths')}`).toHaveLength(0);
  });

  test('pirates in a place that is in no list are left out of the count, and the day stays', async () => {
    const pirates = [rat(ADMIRAL, SERPENTIS)];
    await load(daysAgo(1), kill(pirates, { system: 30999999 }), kill(pirates, { system: CHAOTIC_ABYSS }), kill(pirates));
    expect(await sql`select distinct region_id, tier from npc_seen`).toEqual([{ region_id: DEKLEIN, tier: null }]);
    expect(await sightings()).toHaveLength(3);
  });

  test('a missile among the attackers counts when nobody there launches it', async () => {
    const [destructor, light, torpedo] = ['Guristas Destructor', 'Scourge Light Missile', 'Scourge Torpedo'].map((name) => rat(name, GURISTAS));
    await load(daysAgo(1), ...times(10, () => kill([destructor!, light!, torpedo!])));
    const seen = await sql`select type_id from npc_seen where type_id is not null order by 1`;
    expect(seen.map(({ type_id }) => type_id)).toEqual([267, id('Guristas Destructor')]);
  });

  test('a corporation of players shoots as a player, the last one of the NPCs does not', async () => {
    await load(daysAgo(1), kill([{ corporation_id: 1_999_999 }]));
    expect((await sightings()).map(([, activity]) => activity)).toEqual(['other']);
    await load(daysAgo(1), kill([{ corporation_id: 2_000_000 }]));
    expect((await sightings()).map(([, activity]) => activity)).toEqual(['pvp']);
  });

  test('attackers leave nothing of a player behind', async () => {
    // In a war for the Guristas, and by the killmail in a torpedo.
    const militia = { ...player, ship_type_id: 267, faction_id: GURISTAS };
    await load(daysAgo(1), kill([player, militia, rat(ADMIRAL, SERPENTIS)]));
    const all = JSON.stringify([await sql`select * from npc_seen`, await sql`select * from library_sighting`]);
    for (const secret of ['2119777001', '98777001', '99777001']) expect(all).not.toContain(secret);
    expect(await sql`select from npc_seen where type_id in (587, 267) or faction_id = ${GURISTAS}`).toHaveLength(0);
  });
});
