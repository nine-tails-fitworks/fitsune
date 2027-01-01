// How memberships begin and end, and what others see of it.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { moveText } from '../../src/lib/rooms/texts.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import type { Client } from './harness.ts';
import { contents, testDatabase, type TestDatabase } from './database.ts';
import {
  ALPHA, ALLIANCE, age, DORA, EARLY, EMIL, extraPilots, FERRY, FIDO, FOREIGN, GERO, MANJA, MARA, NIGHT, place, placeGroups, placeRoom, post, settings, startRooms,
  type RoomWorld,
} from './room-cast.ts';

const AFFILIATION = 'POST /characters/affiliation';
let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let known: string;
let facts: typeof import('../../src/lib/server/rooms/affiliation.ts');
let access: typeof import('../../src/lib/server/rooms/access.ts');
let rooms: typeof import('../../src/lib/server/rooms/rooms.ts');
let appointments: typeof import('../../src/lib/server/rooms/appointments.ts');
let logs: typeof import('../../src/lib/server/rooms/log.ts');
let characters: typeof import('../../src/lib/server/auth/characters.ts');
let account: typeof import('../../src/lib/server/account.ts');
let cleanup: typeof import('../../src/lib/server/cleanup.ts');
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  eve.characters.push(...extraPilots());
  known = JSON.stringify(eve.characters);
  settings(eve, database.url);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
  await eve?.stop();
});
beforeEach(async () => {
  for (const table of ['room', 'account', 'eve_group', 'security_event']) await sql`delete from ${sql(table)}`;
  eve.characters.splice(0, Infinity, ...(JSON.parse(known) as FakeEve['characters']));
  // Fresh copies remember no failed calls.
  vi.resetModules();
  facts = await import('../../src/lib/server/rooms/affiliation.ts');
  access = await import('../../src/lib/server/rooms/access.ts');
  rooms = await import('../../src/lib/server/rooms/rooms.ts');
  appointments = await import('../../src/lib/server/rooms/appointments.ts');
  logs = await import('../../src/lib/server/rooms/log.ts');
  characters = await import('../../src/lib/server/auth/characters.ts');
  account = await import('../../src/lib/server/account.ts');
  cleanup = await import('../../src/lib/server/cleanup.ts');
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  eve.requests.length = 0;
});

const inside = async (room: string) => (await sql`select character_id from membership where room_id = ${room} order by 1`).map((row) => row.character_id);
const reads = async (accountId: string, room: string) => (await access.inRoom(sql, accountId, room, 'read', async () => true)) === true;
/** EVE is asked again about these, and says where they are now. */
const checkAgain = async (...ids: number[]) => {
  await age(sql, '61 minutes', ...ids);
  await facts.checkAffiliations(sql, ids);
};
const nobodyKnows = '00000000-0000-4000-8000-000000000000';

test('who only reads is seen by nobody, and has no right but that', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA);
  const alpha = await place(sql, ALPHA, { name: 'Alpha' });
  const room = await placeRoom(sql, 'corporation', [MARA]);
  expect((await access.membersOf(sql, mara, room)).map(({ id }) => id)).toEqual([MARA]);
  expect(await reads(alpha, room)).toBe(true);
  expect(await access.inRoom(sql, alpha, room, 'fc', async () => true)).toBe('FORBIDDEN');
  expect(await access.membersOf(sql, alpha, room)).toEqual([]);
  expect(await access.roomsOf(sql, alpha)).toMatchObject([
    { id: null, kind: 'alliance', name: 'Bündnis', executor: 'Nachtschicht', characters: [{ id: ALPHA, joined: false, right: 'read' }] },
    { id: room, kind: 'corporation', name: 'Geheimer Raum', executor: null, characters: [{ id: ALPHA, joined: false, right: 'read' }] },
  ]);
  expect(await rooms.joinRoom(sql, alpha, room, ALPHA)).toBe(true);
  expect(await rooms.joinRoom(sql, alpha, room, ALPHA)).toBe(true);
  expect(await reads(alpha, room)).toBe(true);
  expect((await access.membersOf(sql, mara, room)).map(({ name }) => name)).toEqual(['Alpha', 'Pilot 90000001']);
  expect((await sql`select kind from room_log`).map(({ kind }) => kind)).toEqual(['joined']);
});

test('nobody joins a room of others, with a character of others, or an unknown one', async () => {
  await placeGroups(sql);
  await place(sql, ALPHA);
  // Something is due for them, but a room that is not theirs is no reason to ask EVE.
  const gero = await place(sql, GERO, { corporation: FOREIGN, alliance: null, checked: '61 minutes' });
  const dora = await place(sql, DORA, { corporation: EARLY, checked: '61 minutes' });
  const room = await placeRoom(sql, 'corporation', []);
  for (const [who, id] of [[gero, GERO], [dora, DORA], [gero, ALPHA]] as const) expect(await rooms.joinRoom(sql, who, room, id)).toBe('NOT_FOUND');
  expect(await rooms.joinRoom(sql, gero, nobodyKnows, GERO)).toBe('NOT_FOUND');
  // The room of a foreign corporation is nowhere, also not by a word that there is one.
  expect(JSON.stringify(await access.roomsOf(sql, gero))).not.toContain('Geheim');
  expect(await inside(room)).toEqual([]);
  expect(eve.requests).toEqual([]);
});

test('while EVE is down the reading goes on, and joining, opening and appointing do not', async () => {
  await placeGroups(sql, '61 minutes');
  const mara = await place(sql, MARA, { checked: '61 minutes' });
  const alpha = await place(sql, ALPHA, { checked: '61 minutes' });
  const ferry = await place(sql, FERRY, { checked: '61 minutes' });
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA]);
  const working = ['POST /characters/affiliation', 'GET /corporations/{id}', 'GET /alliances/{id}'].map((route) => eve.fail(route, 503));
  try {
    expect(await rooms.joinRoom(sql, ferry, room, FERRY)).toBe('STALE');
    expect(await rooms.openRoom(sql, mara, MARA, 'alliance')).toBe('STALE');
    expect(await appointments.appoint(sql, mara, room, ALPHA, 'fc')).toBe('STALE');
    expect(await appointments.dismissAllBy(sql, mara, room, null)).toBe('STALE');
    expect([await reads(mara, room), await reads(alpha, room)]).toEqual([true, true]);
    expect(await inside(room)).toEqual([MARA, ALPHA]);
    // Leaving needs nobody.
    expect(await rooms.leaveRoom(sql, alpha, room, ALPHA)).toBe(true);
    const [entry] = (await access.roomsOf(sql, mara)).filter(({ id }) => id === room);
    const [row] = await sql<{ until: Date }[]>`select affiliation_checked_at + interval '24 hours' as until from character where id = ${MARA}`;
    expect(entry!.characters[0]!.until).toEqual(row!.until);
  } finally {
    for (const works of working) works();
  }
});

test('leaving, moving and an unknown character end the membership with everything on it', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA);
  const alpha = await place(sql, ALPHA);
  await place(sql, FIDO);
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA, FIDO]);
  const alliance = await placeRoom(sql, 'alliance', [ALPHA, FIDO]);
  const circle = await placeRoom(sql, 'friends', [ALPHA], { account: mara, lead: MARA });
  await sql`update membership set share_fly = true, share_ready = true`;
  for (const role of ['fc', 'manager'] as const) await appointments.appoint(sql, mara, room, ALPHA, role);

  // From one corporation of the alliance into another one.
  eve.move(ALPHA, EARLY);
  await checkAgain(ALPHA);
  expect([await inside(room), await inside(alliance), await inside(circle)]).toEqual([[MARA, FIDO], [ALPHA, FIDO], [ALPHA]]);
  expect(await sql`select from appointment`).toHaveLength(0);
  expect(await access.endedOf(sql, alpha)).toMatchObject([{ character: `Pilot ${ALPHA}`, kind: 'corporation', name: 'Geheimer Raum' }]);
  expect(await reads(alpha, room)).toBe(false);

  // Back again: a new start, and only once the owner has been confirmed anew.
  eve.move(ALPHA, NIGHT);
  await checkAgain(ALPHA);
  expect(await inside(room)).toEqual([MARA, FIDO]);
  expect(await rooms.joinRoom(sql, alpha, room, ALPHA)).toBe('NOT_FOUND');
  expect(await reads(alpha, alliance)).toBe(false);
  await sql`update character set owner_confirmed_at = now() where id = ${ALPHA}`;
  expect(await rooms.joinRoom(sql, alpha, room, ALPHA)).toBe(true);
  expect(await reads(alpha, alliance)).toBe(true);
  expect(await sql`select share_fly, share_ready from membership where room_id = ${room} and character_id = ${ALPHA}`).toEqual([{ share_fly: true, share_ready: false }]);
  expect(await sql`select from appointment`).toHaveLength(0);
  // The notice is about something that is over.
  expect(await access.endedOf(sql, alpha)).toEqual([]);

  // The corporation leaves the alliance: only that room ends.
  delete eve.corporations.find(({ id }) => id === NIGHT)!.alliance;
  await checkAgain(FIDO);
  eve.corporations.find(({ id }) => id === NIGHT)!.alliance = ALLIANCE;
  expect([await inside(room), await inside(alliance)]).toEqual([[MARA, ALPHA, FIDO], [ALPHA]]);
  // EVE does not know it any more.
  await sql.begin((tx) => facts.applyAffiliation(tx, FIDO, 'unknown'));
  expect(await inside(room)).toEqual([MARA, ALPHA]);

  expect(await rooms.leaveRoom(sql, alpha, room, ALPHA)).toBe(true);
  expect(await rooms.leaveRoom(sql, alpha, room, ALPHA)).toBe(false);
  expect(await rooms.leaveRoom(sql, alpha, room, MARA)).toBe(false);
  // Who has left knows it.
  expect(await access.endedOf(sql, alpha)).toEqual([]);
  expect(await inside(circle)).toEqual([ALPHA]);
  const kinds = (await sql`select kind, actor_id, subject_id from room_log where room_id = ${room} and kind <> 'appointed' order by id`).map((row) => Object.values(row));
  expect(kinds).toEqual([['ended', null, ALPHA], ['joined', ALPHA, null], ['ended', null, FIDO], ['left', ALPHA, null]]);
});

test('no answer, a strange one and a partial one end no membership', async () => {
  await placeGroups(sql);
  await place(sql, ALPHA, { checked: '61 minutes' });
  const room = await placeRoom(sql, 'corporation', [ALPHA]);
  for (const status of [503, 200, 400]) {
    const works = eve.fail(AFFILIATION, status);
    vi.resetModules();
    facts = await import('../../src/lib/server/rooms/affiliation.ts');
    await facts.checkAffiliations(sql, [ALPHA], { all: true });
    works();
    expect(await inside(room), String(status)).toEqual([ALPHA]);
  }
});

test('a member whose own access rests stays on the list, and nobody else sees that it rests', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA);
  const alpha = await place(sql, ALPHA, { owner: '25 hours', checked: '30 minutes' });
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA]);
  expect(await reads(alpha, room)).toBe(false);
  expect(await access.membersOf(sql, mara, room)).toEqual([
    { id: MARA, name: `Pilot ${MARA}`, isLead: true, isModerator: false, hasLogin: false, appointments: [] }, { id: ALPHA, name: `Pilot ${ALPHA}`, isLead: false, isModerator: false, hasLogin: false, appointments: [] },
  ]);
  // Weeks later as well, as long as nobody has proven anything else.
  await sql`update character set affiliation_checked_at = now() - interval '40 days', owner_confirmed_at = now() - interval '40 days' where id = ${ALPHA}`;
  expect((await access.membersOf(sql, mara, room)).map(({ id }) => id)).toEqual([MARA, ALPHA]);
  expect(await access.membersOf(sql, alpha, room)).toEqual([]);
});

test('unlinking, a sale and a deleted account leave nothing but a line without a name', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA);
  const other = await place(sql, FIDO);
  await place(sql, ALPHA, { account: other });
  const manja = await place(sql, MANJA);
  await sql`update account set main_character_id = ${FIDO} where id = ${other}`;
  const room = await placeRoom(sql, 'corporation', [MARA]);
  for (const [who, id] of [[other, ALPHA], [other, FIDO], [manja, MANJA]] as const) await rooms.joinRoom(sql, who, room, id);
  for (const id of [ALPHA, FIDO, MANJA]) await appointments.appoint(sql, mara, room, id, 'fc');
  await characters.unlinkCharacter(sql, other, ALPHA);
  expect(await inside(room)).toEqual([MARA, FIDO, MANJA]);
  await account.deleteAccount(sql, manja);
  // Like removeSold.
  await sql`delete from character where id = ${FIDO}`;
  expect(await inside(room)).toEqual([MARA]);
  expect(await sql`select from appointment`).toHaveLength(0);
  const { acts, moves } = await logs.readLog(sql, mara, room);
  expect(acts.map(({ kind, actor, subject }) => [kind, actor, subject])).toEqual(Array(3).fill(['appointed', `Pilot ${MARA}`, null]));
  expect(moves.map(({ kind, name }) => [kind, name])).toEqual(Array(3).fill(['joined', null]));
  // True for all three.
  expect(moveText(moves[0]!)).toBe('(Charakter entfernt) macht jetzt mit.');
});

test('ending the grant ends the lead at once, and reading a day after the last confirmation', async () => {
  await placeGroups(sql);
  const emil = await place(sql, EMIL, { director: '5 minutes' });
  const room = await placeRoom(sql, 'corporation', [EMIL]);
  await characters.endGrant(sql, emil, EMIL);
  expect(await access.inRoom(sql, emil, room, 'fc', async () => true)).toBe('FORBIDDEN');
  expect(await reads(emil, room)).toBe(true);
  await sql`update character set owner_confirmed_at = now() - interval '24 hours 1 minute'`;
  expect(await reads(emil, room)).toBe(false);
  expect(await inside(room)).toEqual([EMIL]);
});

test('90 days without a visit end what rests on EVE, and sharing with friends', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA);
  const alpha = await place(sql, ALPHA);
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA]);
  const circle = await placeRoom(sql, 'friends', [ALPHA], { account: mara, lead: MARA });
  await sql`update membership set share_fly = true`;
  await sql`update account set last_visit_at = now() - interval '91 days' where id = ${alpha}`;
  expect(await cleanup.cleanUp(sql)).toMatchObject({ inactive: 1, failed: 0 });
  expect([await inside(room), await inside(circle)]).toEqual([[MARA], [ALPHA]]);
  expect(await sql`select character_id from membership where share_fly`).toEqual([{ character_id: MARA }]);
  expect(await access.endedOf(sql, alpha)).toHaveLength(1);
  // Nothing is left to be done.
  expect(await cleanup.cleanUp(sql)).toMatchObject({ inactive: 0, failed: 0 });
});

test('the log ends after 12 months, a notice after 30 days, and a room that was empty for 12 months', async () => {
  const mara = await place(sql, MARA);
  const [room, alliance] = [await placeRoom(sql, 'corporation', [MARA]), await placeRoom(sql, 'alliance', [])];
  const now = (await sql<{ now: Date }[]>`select now() as now`)[0]!.now;
  const later = (days: number) => new Date(now.getTime() + days * 86_400_000);
  const run = (at: Date) => cleanup.cleanUp(sql, at, { skipAccounts: true });
  await sql`insert into room_log (room_id, kind, at) values (${room}, 'opened', ${now}::timestamptz - interval '12 months 1 minute'), (${room}, 'joined', ${now}::timestamptz - interval '11 months 20 days')`;
  await sql`insert into room_ended (character_id, kind, name, at) values (${MARA}, 'alliance', 'alt', ${now}::timestamptz - interval '30 days 1 minute'), (${MARA}, 'alliance', 'neu', ${now}::timestamptz - interval '29 days')`;
  expect(await run(now)).toMatchObject({ roomLog: 1, rooms: 0, failed: 0 });
  expect((await access.endedOf(sql, mara)).map(({ name }) => name)).toEqual(['neu']);
  expect((await sql`select kind, empty_since is null as used from room order by kind`).map((row) => Object.values(row))).toEqual([['alliance', false], ['corporation', true]]);
  expect(await run(later(364))).toMatchObject({ rooms: 0 });
  // Somebody comes and goes: it counts anew.
  await sql`insert into membership (room_id, character_id) values (${alliance}, ${MARA})`;
  await run(later(365));
  await sql`delete from membership where room_id = ${alliance}`;
  expect(await run(later(367))).toMatchObject({ rooms: 0 });
  expect(await run(later(367 + 364))).toMatchObject({ rooms: 0 });
  expect(await run(later(367 + 367))).toMatchObject({ rooms: 1 });
  expect((await sql`select id from room`).map(({ id }) => id)).toEqual([room]);
});

test('events have no details, and the export has the own memberships and no other name', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA, { name: 'Mara' });
  const alpha = await place(sql, ALPHA, { name: 'Alpha' });
  const { roomId } = (await rooms.openRoom(sql, mara, MARA, 'corporation')) as { roomId: string };
  await rooms.joinRoom(sql, alpha, roomId, ALPHA);
  await appointments.appoint(sql, mara, roomId, ALPHA, 'fc');
  // Nothing has changed, so there is nothing to say.
  await appointments.appoint(sql, mara, roomId, ALPHA, 'fc');
  await appointments.dismiss(sql, mara, roomId, ALPHA, 'fc');
  await appointments.appoint(sql, mara, roomId, ALPHA, 'manager');
  expect((await sql`select account_id, kind from security_event order by id`).map((row) => Object.values(row))).toEqual([[mara, 'room_opened'], ...Array(3).fill([mara, 'appointment_changed'])]);
  expect(Object.keys((await sql`select * from security_event limit 1`)[0]!).toSorted()).toEqual(['account_id', 'at', 'id', 'kind']);
  expect((await sql`select kind, role from room_log order by id`).map((row) => Object.values(row))).toEqual([['opened', null], ['joined', null], ['appointed', 'fc'], ['dismissed', 'fc'], ['appointed', 'manager']]);
  const text = await new Response(await account.exportAccount(sql, alpha)).text();
  expect(JSON.parse(text).characters[0].rooms.memberships).toMatchObject([{ roomId, kind: 'corporation', name: 'Nachtschicht', shareFly: true, appointments: [{ role: 'manager' }] }]);
  expect(text).not.toContain('Mara');
  expect(text).not.toContain(String(MARA));
});

test('coming and going pushes no appointment out of the log', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA);
  await place(sql, ALPHA);
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA]);
  await appointments.appoint(sql, mara, room, ALPHA, 'fc');
  await sql`insert into room_log (room_id, kind, actor_id) select ${room}, 'joined', ${ALPHA} from generate_series(1, 500)`;
  const { acts, moves } = await logs.readLog(sql, mara, room);
  expect([acts.map(({ kind }) => kind), moves.length]).toEqual([['appointed'], logs.LOG_ROWS]);
});

test('two characters of one player end in the log like two strangers', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA);
  const pair = await place(sql, FIDO, { name: 'Zara' });
  await place(sql, ALPHA, { name: 'Anton', account: pair });
  await place(sql, MANJA, { name: 'Moritz' });
  const room = await placeRoom(sql, 'corporation', [MARA, FIDO, ALPHA, MANJA]);
  // One after the other in the same moment, and the stranger somewhat later.
  for (const id of [FIDO, ALPHA, MANJA]) eve.move(id, FOREIGN);
  await checkAgain(FIDO, ALPHA);
  await checkAgain(MANJA);
  const { moves } = await logs.readLog(sql, mara, room);
  // By name, with nothing that says when on that day.
  expect(moves.map(({ name }) => name)).toEqual(['Anton', 'Moritz', 'Zara']);
  expect(Object.keys(moves[0]!).toSorted()).toEqual(['day', 'kind', 'name']);
  expect(moves[0]!.day).toMatch(/^\d{4}-\d\d-\d\d$/);
});

test('hostile names lose what changes the text around them', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA, { name: 'Ma\u202era\n<b>x</b>' });
  const { roomId } = (await rooms.openRoom(sql, mara, MARA, 'corporation')) as { roomId: string };
  const [shown] = (await access.membersOf(sql, mara, roomId)).map(({ name }) => name);
  expect(shown).toContain('<b>x</b>');
  const names = [shown!, ...(await access.roomsOf(sql, mara)).flatMap(({ characters: own }) => own.map(({ name }) => name)), (await logs.readLog(sql, mara, roomId)).acts[0]!.actor!];
  for (const name of names) expect(name).not.toMatch(/[\u202e\n]/);
});

test('a deleted account leaves nothing of its rooms', async () => {
  const mara = await place(sql, MARA);
  await placeRoom(sql, 'friends', [MARA], { account: mara, lead: MARA });
  await account.deleteAccount(sql, mara);
  const left = await contents(sql);
  for (const table of ['room', 'membership', 'appointment', 'room_log', 'room_ended', 'character']) expect(left[table], table).toEqual([]);
});

let world: RoomWorld | undefined;
afterAll(() => world?.stop());

/** What this page says, without what differs each time it is asked for. */
async function shown(client: Client, path: string, roomId: string): Promise<string> {
  const response = await client.fetch(path);
  const headers = [...response.headers].filter(([name]) => !['date', 'content-security-policy', 'content-length', 'etag'].includes(name));
  return `${response.status} ${JSON.stringify(headers)} ${await response.text()}`
    .replaceAll(roomId, 'ROOM').replaceAll(/900004\d\d/g, 'NORA').replaceAll(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'ID').replaceAll(/nonce[-"=\w+/]*|__sveltekit_\w+/g, '').replaceAll(/\d\d\.\d\d\.\d{4}, \d\d:\d\d/g, 'TIME')
    .replaceAll(/new Date\(\d+\)/g, 'TIME').replaceAll(/(login|stamp):"[^"]*"/g, '');
}

test('for everybody else two characters of one player look like two strangers', async () => {
  world = await startRooms();
  const { sql: db } = world;
  /** What each of the cast sees when Emil and Ferry belong to one player, or to two. Emil is a director. */
  const seen = async (together: boolean) => {
    await world!.reset();
    const cast = await world!.castRoom('corporation');
    await db`delete from character where id = ${FERRY}`;
    const one = await place(db, EMIL, { name: 'Emil Testpilot', director: '5 minutes' });
    await place(db, FERRY, { name: 'Ferry Testpilot', account: together ? one : undefined, owner: '25 hours' });
    await db`insert into membership (room_id, character_id) values (${cast.roomId}, ${EMIL}), (${cast.roomId}, ${FERRY})`;
    for (const id of [EMIL, FERRY]) await db`insert into room_log (room_id, kind, actor_id) values (${cast.roomId}, 'joined', ${id})`;
    await db`insert into appointment (room_id, character_id, role, by_character_id) values (${cast.roomId}, ${FERRY}, 'fc', ${EMIL})`;
    const pages: Record<string, string> = {};
    for (const [who, client] of Object.entries(cast.clients)) {
      if (who === 'former') continue;
      for (const path of ['/gruppen', `/gruppen/${cast.roomId}`]) {
        pages[`${who} ${path === '/gruppen' ? 'list' : 'room'}`] = await shown(client, path, cast.roomId);
      }
    }
    return pages;
  };
  const [strangers, together] = [await seen(false), await seen(true)];
  expect(strangers['lead room']).toContain('Ferry Testpilot');
  expect(together).toEqual(strangers);
}, 60_000);

test('nothing that others can see changes when a player visits', async () => {
  world ??= await startRooms();
  await world.reset();
  const { sql: db } = world;
  const { roomId, clients, ids } = await world.castRoom('corporation');
  // Fido and Manja belong to one player, Alpha is a stranger. All of them are directors and were away for a day.
  const three = [ids.fc, ids.manager, ids.member];
  await db`delete from session where character_id = ${ids.manager}`;
  await db`update account set main_character_id = null where main_character_id = ${ids.manager}`;
  await db`update character set account_id = (select account_id from character where id = ${ids.fc}) where id = ${ids.manager}`;
  for (const one of world.eve.characters) if (three.includes(one.id)) one.director = true;
  await db`delete from appointment`;
  await db`insert into appointment (room_id, character_id, role, by_character_id) values (${roomId}, ${ids.lead}, 'fc', ${ids.manager}), (${roomId}, ${ids.member}, 'fc', ${ids.fc})`;
  await db`insert into character_data (character_id, kind, data, fetched_at, expires_at)
    select id, 'director', jsonb_build_object('since', now() - interval '3 days'), now() - interval '25 hours', now() - interval '24 hours' from unnest(${three}::bigint[]) id
    on conflict (character_id, kind) do update set data = excluded.data, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at`;
  await db`update character set affiliation_checked_at = now() - interval '25 hours', owner_confirmed_at = now() - interval '25 hours', corporation_since = now() - interval '9 days' where id = any(${three})`;
  const visible = async () => {
    const pages = [];
    for (const path of ['/gruppen', `/gruppen/${roomId}`]) pages.push(await shown(clients.lead, path, roomId));
    // Whether somebody leads can also be asked by appointing.
    for (const id of three) pages.push(String((await post(clients.lead, `/gruppen/${roomId}?/appoint`, { character: String(id), role: 'manager' })).status));
    return pages;
  };
  const before = await visible();
  expect(before[1]).toContain('Manja Testpilot');
  await vi.waitFor(async () => {
    await clients.fc.fetch(`/gruppen/${roomId}`);
    expect(await db`select from standing where character_id = any(${[ids.fc, ids.manager]}) and kind = 'corporation' and is_lead and is_fresh`).toHaveLength(2);
  }, { timeout: 15_000, interval: 300 });
  expect(await visible()).toEqual(before);
}, 60_000);

test('the page says before joining what others will see, and the own page shows all own characters', async () => {
  world ??= await startRooms();
  await world.reset();
  const { roomId, clients, ids } = await world.castRoom('corporation');
  await place(world.sql, EMIL, { name: 'Emil Testpilot', account: (await world.sql`select account_id as id from character where id = ${ids.member}`)[0]!.id as string });
  const list = await (await clients.member.fetch('/gruppen')).text();
  expect(list).toContain('Machst du mit, sehen Leitung, Moderatoren und Doktrin-Manager den Namen und FCs auch, was er fliegen kann (abschaltbar).');
  expect(list).toContain('Emil Testpilot');
  const answer = await post(clients.member, '/gruppen?/join', { room: roomId, character: String(EMIL) });
  expect([answer.status, (await answer.text()).includes('Der Charakter macht jetzt mit.')]).toEqual([200, true]);
  const own = await (await clients.member.fetch(`/gruppen/${roomId}`)).text();
  for (const name of ['Alpha Testpilot', 'Emil Testpilot']) expect(own).toContain(name);
  // The one who opens reads who can read it.
  await world.sql`delete from room`;
  expect(await (await clients.lead.fetch('/gruppen')).text()).toContain('Wer Fitsune betreibt, kann Gruppen');
  expect(await (await clients.member.fetch('/gruppen')).text()).toContain('Der CEO oder ein Direktor kann sie öffnen.');
  // Logs of the server name no room.
  expect(world.app.stdout() + world.app.stderr()).not.toContain(roomId);
}, 30_000);

test('who tries too often waits, and others do not', async () => {
  world ??= await startRooms();
  await world.reset();
  const { roomId, clients, ids } = await world.castRoom('corporation');
  // One after the other: of more than a few at once the server answers 503.
  const many = async (who: 'member' | 'fc' | 'lead', path: string, fields: Record<string, string>, times: number) => {
    const seen = new Set<number>();
    for (let i = 0; i < times; i++) seen.add((await post(clients[who], path, fields)).status);
    return seen;
  };
  const joining = { room: roomId, character: String(ids.member) };
  expect(await many('member', '/gruppen?/join', joining, 32)).toContain(429);
  expect((await post(clients.member, '/gruppen?/open', { kind: 'corporation', character: String(ids.member) })).status).toBe(429);
  expect((await post(clients.fc, '/gruppen?/join', { room: roomId, character: String(ids.fc) })).status).toBe(200);
  expect(await many('lead', `/gruppen/${roomId}?/appoint`, { character: String(ids.member), role: 'fc' }, 62)).toContain(429);
  for (const [action, fields] of [['dismiss', { character: String(ids.member), role: 'fc' }], ['dismissAllBy', { by: String(ids.lead) }]] as const) {
    expect((await post(clients.lead, `/gruppen/${roomId}?/${action}`, fields)).status, action).toBe(429);
  }
}, 30_000);
