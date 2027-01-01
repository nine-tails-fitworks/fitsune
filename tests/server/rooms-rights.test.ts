import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { switchGroup } from '../../src/lib/server/auth/characters.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { inRoom, leadIsProven, membersOf, roomsOf, type Right } from '../../src/lib/server/rooms/access.ts';
import { appoint, dismiss, dismissAllBy } from '../../src/lib/server/rooms/appointments.ts';
import { take } from '../../src/lib/server/limits.ts';
import * as deadlines from '../../src/lib/server/rooms/deadlines.ts';
import { readLog } from '../../src/lib/server/rooms/log.ts';
import { joinRoom, openRoom } from '../../src/lib/server/rooms/rooms.ts';
import {
  ALPHA, ALLIANCE, directorOnce, DORA, EARLY, EMIL, FIDO, FOREIGN, FRIDA, GERO, MANJA, MARA, NIGHT, NPC, place, placeGroups, placeRoom, post, startRooms,
  type Kind, type RoomWorld, type Who,
} from './room-cast.ts';

const ROLES = 'GET /characters/{id}/roles';
let world: RoomWorld;
let sql: Sql;
beforeAll(async () => {
  world = await startRooms();
  sql = world.sql;
}, 120_000);
afterAll(() => world?.stop());
beforeEach(() => world.reset());

const can = (account: string, room: string, need: Right) => inRoom(sql, account, room, need, async (_, { characterId }) => characterId);
const roles = async () => (await sql`select character_id, role from appointment order by 1, 2`).map(({ character_id, role }) => `${character_id} ${role}`);
const lead = async (id: number) => (await sql`select is_lead from standing where character_id = ${id} order by kind`).map((row) => row.is_lead);

const CELLS: [Who, { members: boolean; log: boolean; appoint: boolean }][] = [
  ['member', { members: false, log: false, appoint: false }],
  ['fc', { members: false, log: false, appoint: false }],
  ['manager', { members: false, log: true, appoint: false }],
  ['lead', { members: true, log: true, appoint: true }],
];
test.each(['corporation', 'alliance', 'friends'] as Kind[])('in a room of kind %s everybody sees and does what the table says', async (kind) => {
  const { roomId, clients, ids } = await world.castRoom(kind);
  for (const [who, may] of CELLS) {
    const page = await (await clients[who].fetch(`/gruppen/${roomId}`)).text();
    expect(page.includes('Mitglieder ('), who).toBe(may.members);
    expect(page.includes('>Protokoll<'), who).toBe(may.log);
    expect(page.includes('?/appoint'), who).toBe(may.appoint);
    const change = { character: String(ids.member), role: 'fc' };
    expect((await post(clients[who], `/gruppen/${roomId}?/appoint`, change)).status, who).toBe(may.appoint ? 200 : 403);
    expect((await post(clients[who], `/gruppen/${roomId}?/dismiss`, change)).status, who).toBe(may.appoint ? 200 : 403);
    const [account] = await sql`select account_id as id from character where id = ${ids[who as 'lead']}`;
    // What later tasks ask for.
    const rank = { member: 0, fc: 1, manager: 2, lead: 3 }[who as 'lead']!;
    for (const [i, need] of (['read', 'fc', 'manager', 'lead'] as const).entries()) {
      expect(await can(account!.id as string, roomId, need), `${who} ${need}`).toBe(i <= rank ? ids[who as 'lead'] : 'FORBIDDEN');
    }
  }
});

test('nobody raises the own rights', async () => {
  const { roomId, clients, ids } = await world.castRoom('corporation');
  const before = await roles();
  const tryIt = (who: Who, fields: Record<string, string>, action = 'appoint') => post(clients[who], `/gruppen/${roomId}?/${action}`, fields).then(({ status }) => status);
  for (const who of ['member', 'fc', 'manager'] as const) {
    for (const role of ['fc', 'manager']) expect(await tryIt(who, { character: String(ids[who]), role }), `${who} ${role}`).toBe(403);
    // Nothing the browser says about the one who asks is looked at.
    const lies = { account: 'x', actor: String(MARA), by: String(MARA), is_lead: 'true', isLead: 'true', right: 'lead', room: roomId };
    expect(await tryIt(who, { character: String(ids[who]), role: 'manager', ...lies }), who).toBe(403);
    expect(await tryIt(who, lies, 'dismissAllBy'), who).toBe(403);
  }
  // Leading cannot be given, by nobody.
  for (const role of ['lead', 'read', 'LEAD', '', 'fc,manager']) expect(await tryIt('lead', { character: String(ids.member), role }), role).toBe(400);
  // Neither somebody who has not joined nor somebody Fitsune does not know, and both look the same.
  const strangers = await Promise.all([ids.foreign, ids.friend, ids.former, 90009999].map(async (id) => {
    const response = await post(clients.lead, `/gruppen/${roomId}?/appoint`, { character: String(id), role: 'fc' });
    return [response.status, /Diesen Charakter gibt es in der Gruppe nicht/.test(await response.text())];
  }));
  expect(strangers).toEqual(Array(4).fill([404, true]));
  // It would outlast the end of the lead.
  expect(await tryIt('lead', { character: String(ids.lead), role: 'manager' })).toBe(409);
  expect(await roles()).toEqual(before);
  // More fields than needed change nothing about what happens.
  expect(await tryIt('lead', { character: String(ids.member), role: 'fc', is_manager: 'true', share_ready: 'true', roles: 'manager' })).toBe(200);
  expect(await roles()).toEqual([`${ids.member} fc`, ...before]);
  expect(await sql`select from membership where share_ready`).toHaveLength(0);
});

test('only who leads the corporation that leads the alliance leads the room of the alliance', async () => {
  await placeGroups(sql);
  const [mara, emil, dora, frida] = [await place(sql, MARA), await place(sql, EMIL, { director: '5 minutes' }), await place(sql, DORA, { corporation: EARLY }), await place(sql, FRIDA, { corporation: EARLY, director: '5 minutes' })];
  await place(sql, ALPHA);
  const room = await placeRoom(sql, 'alliance', [MARA, EMIL, DORA, FRIDA, ALPHA]);
  expect([await can(mara, room, 'lead'), await can(emil, room, 'lead'), await can(dora, room, 'lead'), await can(frida, room, 'lead')]).toEqual([MARA, EMIL, 'FORBIDDEN', 'FORBIDDEN']);
  expect([await can(dora, room, 'read'), await can(frida, room, 'fc')]).toEqual([DORA, 'FORBIDDEN']);
  // In the own corporation both lead.
  expect([await lead(DORA), await lead(FRIDA), await lead(EMIL), await lead(ALPHA)]).toEqual([[false, true], [false, true], [true, true], [false, false]]);

  // Without one that leads, nobody appoints, and all the rest goes on.
  expect(await appoint(sql, mara, room, ALPHA, 'fc')).toBe(true);
  await sql`update eve_group set executor_id = null where kind = 'alliance'`;
  for (const account of [mara, emil, dora, frida]) expect(await appoint(sql, account, room, ALPHA, 'manager')).toBe('FORBIDDEN');
  expect([await can(mara, room, 'read'), await can(dora, room, 'read')]).toEqual([MARA, DORA]);
  expect((await roomsOf(sql, mara)).find(({ kind }) => kind === 'alliance')).toMatchObject({ executor: null });

  // Another one leads at once, and the old one no longer. Appointments stay.
  await sql`update eve_group set executor_id = ${EARLY} where kind = 'alliance'`;
  expect(await appoint(sql, mara, room, ALPHA, 'manager')).toBe('FORBIDDEN');
  expect(await appoint(sql, frida, room, ALPHA, 'manager')).toBe(true);
  expect(await roles()).toEqual([`${ALPHA} fc`, `${ALPHA} manager`]);
  const [member] = (await membersOf(sql, dora, room)).filter(({ id }) => id === ALPHA);
  expect(member!.appointments.map(({ role, by, byLeft }) => [role, by!.id, byLeft])).toEqual([['fc', MARA, true], ['manager', FRIDA, false]]);
});

test('an appointment outlives the one who gave it and says so, and all of one can be ended', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA);
  const emil = await place(sql, EMIL, { director: '5 minutes' });
  for (const id of [ALPHA, FIDO, MANJA]) await place(sql, id);
  const room = await placeRoom(sql, 'corporation', [MARA, EMIL, ALPHA, FIDO, MANJA]);
  await appoint(sql, emil, room, ALPHA, 'fc');
  await appoint(sql, emil, room, FIDO, 'manager');
  await appoint(sql, mara, room, MANJA, 'fc');
  const givers = async () => (await membersOf(sql, mara, room)).flatMap(({ id, appointments }) => appointments.map(({ by, byLeft }) => [id, by?.name ?? null, byLeft]));
  expect(await givers()).toEqual([[ALPHA, 'Pilot 90000005', false], [FIDO, 'Pilot 90000005', false], [MANJA, 'Pilot 90000001', false]]);
  // Only got old, which says nothing about him.
  await sql`update character_data set fetched_at = now() - interval '25 hours', data = jsonb_build_object('since', now() - interval '3 days')`;
  expect((await givers()).map(([, , left]) => left)).toEqual([false, false, false]);
  // The CEO takes the role away.
  await sql`update character_data set data = '{"since": null}', fetched_at = now()`;
  expect((await givers()).map(([, , left]) => left)).toEqual([true, true, false]);
  expect(await can(emil, room, 'lead')).toBe('FORBIDDEN');
  expect(await dismissAllBy(sql, mara, room, EMIL)).toBe(2);
  expect(await roles()).toEqual([`${MANJA} fc`]);
  expect(await dismissAllBy(sql, mara, room, EMIL)).toBe(0);

  // Of somebody whose character is gone.
  await sql`update character_data set data = jsonb_build_object('since', now() - interval '3 hours')`;
  await appoint(sql, emil, room, ALPHA, 'fc');
  await sql`delete from account where id = ${emil}`;
  expect(await givers()).toEqual([[ALPHA, null, true], [MANJA, 'Pilot 90000001', false]]);
  expect(await dismissAllBy(sql, mara, room, null)).toBe(1);
  expect(await roles()).toEqual([`${MANJA} fc`]);
});

test('the role alone, a switched off permission and a missing token lead nowhere', async () => {
  await placeGroups(sql);
  const emil = await place(sql, EMIL, { director: '5 minutes' });
  const room = await placeRoom(sql, 'corporation', [EMIL]);
  expect(await lead(EMIL)).toEqual([true, true]);
  // Said once, not proven yet.
  await sql`update character_data set data = jsonb_build_object('since', now() - interval '50 minutes')`;
  expect(await lead(EMIL)).toEqual([false, false]);
  await sql`update character_data set data = jsonb_build_object('since', now() - interval '3 hours')`;
  expect(await lead(EMIL)).toEqual([true, true]);
  // EVE has withdrawn the grant and the next check has not come yet.
  const [token] = await sql`delete from character_token returning *`;
  expect(await lead(EMIL)).toEqual([false, false]);
  await sql`insert into character_token ${sql(token!)}`;
  // A grant from before this right was asked for.
  await sql`update character_token set scopes = '{esi-skills.read_skills.v1}'`;
  expect(await lead(EMIL)).toEqual([false, false]);
  await sql`update character_token set scopes = '{esi-characters.read_corporation_roles.v1}'`;
  await sql`update character set groups_off = '{corporation}'`;
  expect(await lead(EMIL)).toEqual([false, false]);
  await sql`update character set groups_off = '{}'`;
  expect(await lead(EMIL)).toEqual([true, true]);
  await switchGroup(sql, emil, EMIL, 'corporation', false);
  expect(await can(emil, room, 'lead')).toBe('FORBIDDEN');
  await switchGroup(sql, emil, EMIL, 'corporation', true);
  expect(await lead(EMIL)).toEqual([false, false]);
});

const MINUTE = 60_000;
/** Both sides of a deadline. */
const around = (ms: number) => [`${(ms - MINUTE) / 1000} seconds`, `${(ms + MINUTE) / 1000} seconds`] as const;

test('each deadline ends what it is about, to the minute', async () => {
  await placeGroups(sql);
  const emil = await place(sql, EMIL, { director: '5 minutes' });
  const alpha = await place(sql, ALPHA);
  const room = await placeRoom(sql, 'corporation', [EMIL, ALPHA]);
  const alliance = await placeRoom(sql, 'alliance', [EMIL]);
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${ALPHA}, 'fc')`;
  const [change, late] = around(deadlines.CHANGE_MS);
  const [read, over] = around(deadlines.READ_MS);
  const [owner, unowned] = around(deadlines.OWNER_MS);

  const checked = async (ago: string) => {
    await sql`update character set affiliation_checked_at = now() - ${ago}::interval`;
    return [await can(alpha, room, 'read'), await can(alpha, room, 'fc'), await can(alpha, room, 'manager'), (await roomsOf(sql, alpha)).find(({ id }) => id === room)!.characters[0]!.right];
  };
  expect(await checked(change)).toEqual([ALPHA, ALPHA, 'FORBIDDEN', 'fc']);
  expect(await checked(late)).toEqual(['STALE', 'STALE', 'FORBIDDEN', 'fc']);
  expect(await checked(read)).toEqual(['STALE', 'STALE', 'FORBIDDEN', 'fc']);
  expect(await checked(over)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', null]);
  // A clock that was somewhat ahead is no harm. More than that counts as long ago.
  expect(await checked('-4 minutes')).toEqual([ALPHA, ALPHA, 'FORBIDDEN', 'fc']);
  expect(await checked('-6 minutes')).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', null]);
  await sql`update character set affiliation_checked_at = now()`;

  const confirmed = async (ago: string) => {
    await sql`update character set owner_confirmed_at = now() - ${ago}::interval`;
    return can(alpha, room, 'fc');
  };
  expect([await confirmed(owner), await confirmed(unowned)]).toEqual([ALPHA, 'NOT_FOUND']);
  expect([await confirmed('-4 minutes'), await confirmed('-6 minutes')]).toEqual([ALPHA, 'NOT_FOUND']);
  // After the last change of the corporation, however short ago both were.
  await sql`update character set owner_confirmed_at = now() - interval '5 minutes', corporation_since = now() - interval '4 minutes'`;
  expect(await can(alpha, room, 'read')).toBe('NOT_FOUND');
  await sql`update character set corporation_since = now() - interval '6 minutes'`;
  expect(await can(alpha, room, 'read')).toBe(ALPHA);
  await sql`update character set corporation_since = now() - interval '10 days', owner_confirmed_at = null`;
  expect(await can(alpha, room, 'read')).toBe('NOT_FOUND');
  await sql`update character set owner_confirmed_at = now()`;

  const proven = async (ago: string) => {
    await sql`update character_data set fetched_at = now() - ${ago}::interval, data = jsonb_build_object('since', now() - interval '3 days')`;
    return [await can(emil, room, 'manager'), await can(emil, room, 'read'), (await readLog(sql, emil, room)).acts.length, (await membersOf(sql, emil, room)).length];
  };
  expect(await proven(change)).toEqual([EMIL, EMIL, 0, 2]);
  expect(await proven(late)).toEqual(['STALE', 'STALE', 0, 2]);
  expect(await proven(read)).toEqual(['STALE', 'STALE', 0, 2]);
  expect(await proven(over)).toEqual(['FORBIDDEN', EMIL, 0, 0]);
  expect(await proven('-4 minutes')).toEqual([EMIL, EMIL, 0, 2]);
  expect(await proven('-6 minutes')).toEqual(['FORBIDDEN', EMIL, 0, 0]);
  await proven('1 minute');

  // Of an alliance also the answer that names who leads it.
  const named = async (ago: string) => {
    await sql`update eve_group set checked_at = now() - ${ago}::interval where kind = 'alliance'`;
    return [await can(emil, alliance, 'manager'), await can(emil, alliance, 'read'), await can(emil, room, 'manager')];
  };
  expect(await named(change)).toEqual([EMIL, EMIL, EMIL]);
  expect(await named(late)).toEqual(['STALE', 'STALE', EMIL]);
  expect(await named(over)).toEqual(['FORBIDDEN', EMIL, EMIL]);
  expect(await named('-4 minutes')).toEqual([EMIL, EMIL, EMIL]);
  expect(await named('-6 minutes')).toEqual(['FORBIDDEN', EMIL, EMIL]);
});

test('the views have the deadlines of deadlines.ts, and only these', async () => {
  const of = async (view: string) => {
    const [row] = await sql<{ text: string }[]>`select pg_get_viewdef(${view}::regclass) as text`;
    const intervals = [...row!.text.matchAll(/'([^']+)'::interval/g)].map(([, interval]) => interval!);
    const parsed = await Promise.all(intervals.map(async (one) => Number((await sql`select extract(epoch from ${one}::interval) * 1000 as ms`)[0]!.ms)));
    return parsed.sort((a, b) => a - b);
  };
  const { CHANGE_MS, OWNER_MS, PROOF_MS, READ_MS } = deadlines;
  expect(await of('proven_director')).toEqual([PROOF_MS]);
  // The lead for reading twice, once each: the lead for changing, the affiliation for changing and reading, the owner.
  expect(await of('standing')).toEqual([CHANGE_MS, CHANGE_MS, READ_MS, READ_MS, READ_MS, OWNER_MS]);
  expect(await of('room_access')).toEqual([]);
  const [placed] = await sql<{ text: string }[]>`select pg_get_functiondef('is_placed'::regproc) as text`;
  expect(placed!.text).toContain(`interval '${READ_MS / 3_600_000} hours'`);
});

test('before a leader acts, EVE is asked about what is older than an hour', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA, { checked: '59 minutes' });
  await place(sql, ALPHA);
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA]);
  world.eve.requests.length = 0;
  expect(await appoint(sql, mara, room, ALPHA, 'fc')).toBe(true);
  expect(world.eve.requests).toEqual([]);
  await sql`update character set affiliation_checked_at = now() - interval '61 minutes' where id = ${MARA}`;
  // Dismissed in the game a moment ago, and Fitsune has not heard of it.
  world.eve.move(MARA, FOREIGN);
  expect(await dismiss(sql, mara, room, ALPHA, 'fc')).not.toBe(true);
  expect(await can(mara, room, 'read')).toBe('NOT_FOUND');
  expect(world.eve.requests.map(({ route }) => route)).toContain('POST /characters/affiliation');
  expect(await roles()).toEqual([`${ALPHA} fc`]);
});

test('who was a director does not go on reading as leader by using up the calls', async () => {
  const { roomId, clients, ids } = await world.castRoom('corporation');
  await sql`delete from appointment where character_id = ${ids.fc}`;
  const fits = () => world.eve.requests.filter(({ route }) => route === 'GET /characters/{id}/fittings').length;
  for (let i = 0; i < 45; i++) {
    for (const on of ['false', 'true']) await post(clients.fc, '/crew?/switch', { character: String(ids.fc), group: 'fitsRead', on });
    await clients.fc.fetch(`/pilot/${ids.fc}/fits`);
  }
  // The last of them were not sent any more.
  expect(fits()).toBeLessThan(45);
  // An answer of 20 hours ago said that Fido is a director, which is not so any more.
  await directorOnce(sql, ids.fc);
  expect(await lead(ids.fc)).toEqual([true, true]);
  const page = await (await clients.fc.fetch(`/gruppen/${roomId}`)).text();
  expect(page).not.toContain('Mitglieder (');
  expect(page).not.toContain('>Protokoll<');
  expect(await lead(ids.fc)).toEqual([false, false]);
}, 60_000);

test('an old proof shows what leaders see only while EVE fails', async () => {
  const { roomId, clients, ids } = await world.castRoom('corporation');
  await sql`delete from appointment where character_id = ${ids.fc}`;
  await directorOnce(sql, ids.fc);
  const page = async () => {
    const text = await (await clients.fc.fetch(`/gruppen/${roomId}`)).text();
    return [text.includes('Mitglieder ('), text.includes('>Protokoll<'), text.includes('Mitglieder und Protokoll fehlen gerade')];
  };
  // A pause that EVE asks for is no failure.
  const goesOn = world.eve.fail(ROLES, 429, { 'retry-after': '1' });
  try {
    expect(await page()).toEqual([false, false, true]);
  } finally {
    goesOn();
  }
  await new Promise((done) => setTimeout(done, 1100));
  const works = world.eve.fail(ROLES, 503);
  try {
    expect(await page(), world.app.stdout() + world.app.stderr()).toEqual([true, true, false]);
  } finally {
    works();
  }
  // Too slow is no failure, and no reason to show anything.
  await directorOnce(sql, ids.manager);
  await sql`delete from appointment`;
  world.eve.delayMs = 8000;
  try {
    const text = await (await clients.manager.fetch(`/gruppen/${roomId}`)).text();
    expect([text.includes('Mitglieder ('), text.includes('>Protokoll<'), text.includes('Mitglieder und Protokoll fehlen gerade')]).toEqual([false, false, true]);
  } finally {
    world.eve.delayMs = 0;
  }
}, 60_000);

test('one who has just turned out not to lead proves nothing for another one', async () => {
  const { roomId, ids } = await world.castRoom('corporation');
  const [{ id: account }] = (await sql`select account_id as id from character where id = ${ids.fc}`) as unknown as [{ id: string }];
  await sql`delete from session where character_id = ${ids.manager}`;
  await sql`update account set main_character_id = null where main_character_id = ${ids.manager}`;
  await sql`update character set account_id = ${account} where id = ${ids.manager}`;
  for (const id of [ids.fc, ids.manager]) await directorOnce(sql, id);
  while (take({ name: 'esi calls about roles', max: 30, windowMs: 60_000 }, String(ids.manager)));
  expect(await leadIsProven(sql, account, roomId)).toBe(false);
  expect([await lead(ids.fc), await lead(ids.manager)]).toEqual([[false, false], [true, true]]);
}, 60_000);

test('only the character EVE was just asked about uses the lead', async () => {
  await placeGroups(sql, '61 minutes');
  const account = await place(sql, MARA, { director: '5 minutes' });
  await sql`update character_data set data = '{"since": null}'`;
  await place(sql, EMIL, { account, director: '2 hours' });
  await place(sql, ALPHA);
  const room = await placeRoom(sql, 'corporation', [MARA, EMIL, ALPHA]);
  expect([await lead(MARA), await lead(EMIL)]).toEqual([[true, true], [true, true]]);
  // Somebody else is the head by now. Emil has a right too, but nobody has asked EVE about him.
  world.eve.corporations.find(({ id }) => id === NIGHT)!.ceo = FIDO;
  expect(await appoint(sql, account, room, ALPHA, 'fc')).toBe('FORBIDDEN');
  expect(await roles()).toEqual([]);
});

test('each query asks for the right itself, whatever the page has asked before', async () => {
  await placeGroups(sql);
  const [mara, alpha, manja, gero] = [await place(sql, MARA), await place(sql, ALPHA), await place(sql, MANJA), await place(sql, GERO, { corporation: FOREIGN, alliance: null })];
  // Gero stands in the list of a room that is not that of his corporation, which nothing should ever do.
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA, MANJA, GERO]);
  await appoint(sql, mara, room, MANJA, 'manager');
  await sql`insert into room_log (room_id, kind, actor_id) values (${room}, 'joined', ${ALPHA})`;
  const sees = async (account: string) => {
    const { acts, moves } = await readLog(sql, account, room);
    return [acts.length, moves.length, (await membersOf(sql, account, room)).length];
  };
  expect([await sees(mara), await sees(manja), await sees(alpha), await sees(gero)]).toEqual([[1, 1, 4], [1, 1, 0], [0, 0, 0], [0, 0, 0]]);
  for (const need of ['read', 'fc', 'manager', 'lead'] as const) expect(await can(gero, room, need)).toBe('NOT_FOUND');
});

test('the actor is the character with the lowest right that is enough', async () => {
  await placeGroups(sql);
  const account = await place(sql, MARA);
  for (const id of [ALPHA, FIDO, MANJA]) await place(sql, id, { account });
  const room = await placeRoom(sql, 'corporation', [MARA, MANJA, FIDO, ALPHA]);
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${FIDO}, 'fc'), (${room}, ${MANJA}, 'manager'), (${room}, ${MANJA}, 'fc')`;
  expect(await Promise.all((['read', 'fc', 'manager', 'lead'] as const).map((need) => can(account, room, need)))).toEqual([ALPHA, FIDO, MANJA, MARA]);
  await sql`update membership set joined_at = now() - interval '1 year' where character_id = ${FIDO}`;
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${ALPHA}, 'fc')`;
  // The one that joined first.
  expect(await can(account, room, 'fc')).toBe(FIDO);
});

test('only who leads opens, there is one room, and a corporation of the game has none', async () => {
  await placeGroups(sql);
  const [mara, emil, alpha, gero] = [await place(sql, MARA), await place(sql, EMIL, { director: '5 minutes' }), await place(sql, ALPHA), await place(sql, GERO, { corporation: FOREIGN, alliance: null })];
  expect(await openRoom(sql, alpha, ALPHA, 'corporation')).toBe('FORBIDDEN');
  expect(await openRoom(sql, alpha, MARA, 'corporation')).toBe('NOT_FOUND');
  expect(await openRoom(sql, gero, GERO, 'alliance')).toBe('NOT_FOUND');
  expect(await sql`select from room`).toHaveLength(0);
  const opened = await openRoom(sql, mara, MARA, 'corporation');
  expect(opened).toEqual({ roomId: expect.any(String) });
  expect(await openRoom(sql, emil, EMIL, 'corporation')).toEqual(opened);
  expect(await openRoom(sql, emil, EMIL, 'alliance')).not.toEqual(opened);
  expect((await sql`select kind, eve_id, name from room order by kind desc`).map((row) => Object.values(row))).toEqual([['corporation', NIGHT, 'Nachtschicht'], ['alliance', ALLIANCE, 'Bündnis']]);
  expect((await sql`select kind from security_event`).map(({ kind }) => kind)).toEqual(['room_opened', 'room_opened']);
  const { roomId } = opened as { roomId: string };
  expect((await sql`select kind, actor_id from room_log where room_id = ${roomId} order by id`).map((row) => Object.values(row))).toEqual([['opened', MARA], ['joined', EMIL]]);

  // Even with a proof, for example an answer about the corporation before.
  const newbie = await place(sql, FRIDA, { corporation: NPC, alliance: null, director: '5 minutes' });
  expect(await lead(FRIDA)).toEqual([true]);
  expect(await openRoom(sql, newbie, FRIDA, 'corporation')).toBe('NOT_FOUND');
  expect(await roomsOf(sql, newbie)).toEqual([]);
  // Nobody joins a circle of friends without an invitation.
  const circle = await placeRoom(sql, 'friends', [], { account: mara, lead: MARA });
  expect(await joinRoom(sql, alpha, circle, ALPHA)).toBe('NOT_FOUND');
  expect(await joinRoom(sql, mara, circle, MARA)).toBe('NOT_FOUND');
});

test('ending an appointment ends it in this room only', async () => {
  await placeGroups(sql);
  const mara = await place(sql, MARA);
  await place(sql, ALPHA);
  const [corporation, alliance] = [await placeRoom(sql, 'corporation', [MARA, ALPHA]), await placeRoom(sql, 'alliance', [MARA, ALPHA])];
  const left = async () => (await sql`select kind from appointment join room on id = room_id order by 1`).map(({ kind }) => kind);
  for (const end of [() => dismiss(sql, mara, corporation, ALPHA, 'fc'), () => dismissAllBy(sql, mara, corporation, MARA)]) {
    for (const room of [corporation, alliance]) await appoint(sql, mara, room, ALPHA, 'fc');
    expect(await left()).toEqual(['alliance', 'corporation']);
    expect(Number(await end())).toBe(1);
    expect(await left()).toEqual(['alliance']);
  }
});

test('a circle is led by one character of its owner and not by the others', async () => {
  const mara = await place(sql, MARA);
  await place(sql, ALPHA, { account: mara });
  const circle = await placeRoom(sql, 'friends', [ALPHA], { account: mara, lead: MARA });
  // Who leads has to be in it.
  await expect(sql`update room set lead_character_id = ${MARA}`).rejects.toThrow();
  expect([await can(mara, circle, 'read'), await can(mara, circle, 'fc'), await can(mara, circle, 'lead')]).toEqual([ALPHA, 'FORBIDDEN', 'FORBIDDEN']);
  expect(await membersOf(sql, mara, circle)).toEqual([]);
  await sql`insert into membership (room_id, character_id) values (${circle}, ${MARA})`;
  await sql`update room set lead_character_id = ${MARA}`;
  expect((await membersOf(sql, mara, circle)).map(({ id, isLead }) => [id, isLead])).toEqual([[MARA, true], [ALPHA, false]]);
});

test('for what cannot be undone EVE is asked first, also about somebody who was appointed', async () => {
  await placeGroups(sql);
  await place(sql, MARA);
  const manja = await place(sql, MANJA, { checked: '61 minutes' });
  const room = await placeRoom(sql, 'corporation', [MARA, MANJA]);
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${MANJA}, 'manager')`;
  const destroy = () => inRoom(sql, manja, room, 'manager', async (_, { characterId }) => characterId, { askFirst: true });
  world.eve.requests.length = 0;
  expect(await can(manja, room, 'manager')).toBe(MANJA);
  expect(world.eve.requests).toEqual([]);
  const works = world.eve.fail('POST /characters/affiliation', 503);
  expect(await destroy()).toBe('STALE');
  works();
  expect(world.eve.requests.length).toBeGreaterThan(0);
  await sql`update character set affiliation_checked_at = now() where id = ${MANJA}`;
  expect(await destroy()).toBe(MANJA);
  await sql`delete from appointment`;
  expect(await destroy()).toBe('FORBIDDEN');
});

test('a director with an old proof uses no lesser right either while EVE does not confirm the role', async () => {
  const { roomId, ids } = await world.castRoom('corporation');
  const [{ id: account }] = (await sql`select account_id as id from character where id = ${ids.formerLead}`) as unknown as [{ id: string }];
  const destroy = () => inRoom(sql, account, roomId, 'manager', async (_, { characterId }) => characterId, { askFirst: true });
  const works = world.eve.fail(ROLES, 503);
  expect(await destroy()).toBe('STALE');
  works();
}, 60_000);

test('a director whose role EVE does not confirm still bans as a moderator, when an own character is one', async () => {
  const { roomId, clients, ids } = await world.castRoom('corporation');
  const [{ id: account }] = (await sql`select account_id as id from character where id = ${ids.formerLead}`) as unknown as [{ id: string }];
  const send = (action: string, fields: Record<string, string>) => post(clients.formerLead, `/gruppen/${roomId}?/${action}`, fields).then(({ status }) => status);
  // A pause that EVE asks for: nothing proves the lead meanwhile.
  const works = world.eve.fail(ROLES, 429, { 'retry-after': '1' });
  const find = { what: 'ban', name: 'Gero Testpilot' };
  expect([await send('find', find), await send('ban', { character: String(ids.fc) })]).toEqual([409, 409]);
  await place(sql, 90000771, { account, name: 'Zweiter' });
  await sql`insert into membership (room_id, character_id) values (${roomId}, 90000771)`;
  await sql`insert into appointment (room_id, character_id, role) values (${roomId}, 90000771, 'moderator')`;
  expect([await send('find', find), await send('ban', { character: String(ids.fc) })]).toEqual([200, 200]);
  expect(await sql`select by_character_id as by, by_lead as lead from room_ban where room_id = ${roomId} and eve_id = ${ids.fc}`).toEqual([{ by: 90000771, lead: false }]);
  expect(await send('lift', { target: `character ${ids.fc} x` })).toBe(200);
  // Nothing more than a moderator may.
  expect([await send('ban', { character: String(ids.moderator) }), await send('lift', { target: `character ${ids.banned} x` }), await send('appoint', { character: String(ids.member), role: 'fc' })]).toEqual([409, 403, 409]);
  works();
  await new Promise((done) => setTimeout(done, 1100));
}, 60_000);

test('for the lead EVE is asked first, whatever the caller says', async () => {
  await placeGroups(sql, '61 minutes');
  const mara = await place(sql, MARA, { checked: '61 minutes' });
  const room = await placeRoom(sql, 'corporation', [MARA]);
  const works = world.eve.fail('POST /characters/affiliation', 503);
  expect(await inRoom(sql, mara, room, 'lead', async () => true, { askFirst: false })).toBe('STALE');
  works();
});
