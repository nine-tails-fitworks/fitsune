import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { setSharing, sharingOf } from '../../src/lib/server/doctrines/readiness.ts';
import { membersOf, roomsOf } from '../../src/lib/server/rooms/access.ts';
import { exportRooms } from '../../src/lib/server/rooms/membership.ts';
import { joinFirst, joinRoom, joinSome, leaveRoom } from '../../src/lib/server/rooms/rooms.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase } from './database.ts';
import { ALPHA, EMIL, extraPilots, FIDO, MARA, place, placeGroups, placeRoom, settings } from './room-cast.ts';

let eve: FakeEve;
let database: Awaited<ReturnType<typeof testDatabase>>;
let sql: Awaited<ReturnType<typeof testDatabase>>['sql'];
let player: string;
let room: string;
const ALL = [1, new AbortController().signal] as const;
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  eve.characters.push(...extraPilots());
  settings(eve, database.url);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
  await eve?.stop();
});
/** Mara leads the corporation. Alpha is the main of another player and has no login right, as a main needs none. Fido has it, Emil not. */
beforeEach(async () => {
  for (const table of ['room', 'account', 'eve_group', 'security_event']) await sql`delete from ${sql(table)}`;
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await placeGroups(sql);
  await place(sql, MARA);
  player = await place(sql, FIDO);
  for (const id of [ALPHA, EMIL]) await place(sql, id, { account: player });
  await sql`update character set login_allowed = true where id = ${FIDO}`;
  await sql`update account set main_character_id = ${ALPHA} where id = ${player}`;
  room = await placeRoom(sql, 'corporation', [MARA]);
});
const inside = async (here = room) => (await sql`select character_id as id from membership where room_id = ${here} order by 1`).map(({ id }) => id);
const flies = async () => (await sharingOf(sql, player, room)).map(({ id, fly, ready }) => [id, fly, ready]);

test('with a visit the main takes part, and shows what it can fly, and the others follow later, but not without a login', async () => {
  const alliance = await placeRoom(sql, 'alliance', [MARA]);
  await joinFirst(sql, player);
  expect([await inside(), await flies()]).toEqual([[MARA, ALPHA], [[ALPHA, true, false]]].map((one, i) => (i ? one : [...(one as number[])].sort((a, b) => a - b))));
  const [own] = (await roomsOf(sql, player)).filter(({ id }) => id === room);
  expect(own!.characters.map(({ id, comes }) => [id, comes]).sort()).toEqual([[ALPHA, false], [EMIL, false], [FIDO, true]].sort());
  // Another visit brings nobody: two at once would belong together.
  await joinFirst(sql, player);
  expect(await inside()).toHaveLength(2);
  expect(await joinSome(sql, 0, ALL[1])).toBe(0);
  expect(await joinSome(sql, ...ALL)).toBe(1);
  expect(await inside()).not.toContain(EMIL);
  expect(await inside()).toHaveLength(3);
  // An alliance is joined by nobody by itself.
  expect(await inside(alliance)).toEqual([MARA]);
  const mara = (await sql`select account_id as id from character where id = ${MARA}`)[0]!.id as string;
  expect(new Map((await membersOf(sql, mara, room)).map(({ id, hasLogin }) => [id, hasLogin]))).toEqual(new Map([[MARA, false], [ALPHA, true], [FIDO, true]]));
});

test('who has left or declined stays out, also in a new group, until the player lets it in again', async () => {
  await joinFirst(sql, player);
  expect(await leaveRoom(sql, player, room, ALPHA)).toBe(true);
  // Not in it yet.
  expect(await leaveRoom(sql, player, room, FIDO)).toBe(true);
  expect((await exportRooms(sql, player)).get(FIDO)!.declined).toMatchObject([{ kind: 'corporation', what: 'part' }]);
  await joinFirst(sql, player);
  expect([await joinSome(sql, ...ALL), await inside()]).toEqual([0, [MARA]]);
  // A tab that has looked before it was declined.
  expect(await joinRoom(sql, player, room, ALPHA, true)).toBe('NOT_FOUND');
  await sql`delete from room`;
  room = await placeRoom(sql, 'corporation', [MARA]);
  await joinFirst(sql, player);
  expect(await inside()).toEqual([MARA]);
  expect(await joinRoom(sql, player, room, ALPHA)).toBe(true);
  expect((await exportRooms(sql, player)).get(ALPHA)!.declined).toEqual([]);
});

test('what is switched off stays off when the character comes back, and a foreign one declines nothing', async () => {
  await joinFirst(sql, player);
  expect(await setSharing(sql, player, room, ALPHA, { fly: false })).toBe(true);
  await leaveRoom(sql, player, room, ALPHA);
  await joinRoom(sql, player, room, ALPHA);
  expect(await flies()).toEqual([[ALPHA, false, false]]);
  await setSharing(sql, player, room, ALPHA, { fly: true });
  await leaveRoom(sql, player, room, ALPHA);
  await joinRoom(sql, player, room, ALPHA);
  expect(await flies()).toEqual([[ALPHA, true, false]]);
  const before = await sql`select * from room_declined`;
  expect(await leaveRoom(sql, player, room, MARA)).toBe(false);
  // Of another corporation.
  await sql`update character set corporation_id = 98000999 where id = ${FIDO}`;
  expect(await leaveRoom(sql, player, room, FIDO)).toBe(false);
  expect(await sql`select * from room_declined`).toEqual(before);
});

test('who is banned does not come by itself', async () => {
  const mara = (await sql`select account_id as id from character where id = ${MARA}`)[0]!.id as string;
  await sql`insert into room_ban (room_id, kind, eve_id, name, by_lead) values (${room}, 'character', ${ALPHA}, 'Alpha', true)`;
  await joinFirst(sql, player);
  // The next one may.
  expect(await inside()).toEqual([MARA, FIDO].sort((a, b) => a - b));
  expect(await joinSome(sql, ...ALL)).toBe(0);
});
