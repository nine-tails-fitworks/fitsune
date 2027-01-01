// Reading without taking part, bans, moderators, and corporations that are invited to a circle of friends.
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { deleteAccount, exportAccount } from '../../src/lib/server/account.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { ownWork } from '../../src/lib/server/home.ts';
import { migrate } from '../../src/lib/server/migrate.ts';
import { inRoom, membersOf, roomsOf, type Right } from '../../src/lib/server/rooms/access.ts';
import { applyAffiliation, members } from '../../src/lib/server/rooms/affiliation.ts';
import { appoint, dismiss } from '../../src/lib/server/rooms/appointments.ts';
import { ban, bansOf, guestsOf, inviteGroup, liftBan, MAX_BANS, MAX_GUESTS, removeGroup, type Named } from '../../src/lib/server/rooms/bans.ts';
import { answerOffer, chooseLead, circlesOf, hideCircle, offerCircle, openedCircle } from '../../src/lib/server/rooms/circles.ts';
import { acceptInvitation, invite, openInvitation } from '../../src/lib/server/rooms/invitations.ts';
import { LOG_ROWS, readLog } from '../../src/lib/server/rooms/log.ts';
import { joinRoom, leaveRoom } from '../../src/lib/server/rooms/rooms.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { ALLIANCE, ALPHA, DORA, EARLY, EMIL, FERRY, FIDO, FOREIGN, FREYA, GERO, MANJA, MARA, NIGHT, NPC, place, placeGroups, placeRoom, settings } from './room-cast.ts';

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
/** Mara is the CEO of the corporation that leads the alliance, Dora of another one in it, Gero of a foreign one. */
let [mara, alpha, fido, manja, dora, gero] = ['', '', '', '', '', ''];
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  settings(eve, database.url);
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
  await eve?.stop();
});
beforeEach(async () => {
  for (const table of ['room', 'account', 'eve_group', 'security_event']) await sql`delete from ${sql(table)}`;
  await placeGroups(sql);
  mara = await place(sql, MARA, { name: 'Mara' });
  alpha = await place(sql, ALPHA, { name: 'Alpha' });
  fido = await place(sql, FIDO, { name: 'Fido' });
  manja = await place(sql, MANJA, { name: 'Manja' });
  dora = await place(sql, DORA, { name: 'Dora', corporation: EARLY });
  gero = await place(sql, GERO, { name: 'Gero', corporation: FOREIGN, alliance: null });
});

const can = (account: string, room: string, need: Right) => inRoom(sql, account, room, need, async (_, { characterId }) => characterId);
const inside = async (room: string) => (await sql`select character_id from membership where room_id = ${room} order by 1`).map((row) => row.character_id);
const one = (id: number, name = `Pilot ${id}`): Named => ({ kind: 'character', id, name });
const corp = (id: number, name = `Corp ${id}`) => ({ kind: 'corporation' as const, id, name });
const move = (id: number, corporationId: number, allianceId: number | null) => sql.begin((tx) => applyAffiliation(tx, id, { corporationId, allianceId }));
/** As if EVE had named the owner after the last move. */
const confirm = (id: number) => sql`update character set owner_confirmed_at = now() where id = ${id}`;
/** Bans and invitations in the log, the oldest first. */
const acts = async (account: string, room: string) => (await readLog(sql, account, room)).bans.map(({ kind, actor, subject }) => [kind, actor, subject]).reverse();
const kindsOf = async (account: string) => (await roomsOf(sql, account)).map(({ id, kind, characters }) => [kind, id !== null, ...characters.map(({ right, banned }) => (banned ? 'banned' : right))]);

test('whoever is in the corporation or alliance reads by itself, and only as long as EVE says so', async () => {
  const [room, alliance] = [await placeRoom(sql, 'corporation', [MARA]), await placeRoom(sql, 'alliance', [MARA])];
  expect([await can(alpha, room, 'read'), await can(alpha, alliance, 'read'), await can(dora, alliance, 'read')]).toEqual([ALPHA, ALPHA, DORA]);
  expect([await can(dora, room, 'read'), await can(gero, alliance, 'read')]).toEqual(['NOT_FOUND', 'NOT_FOUND']);
  for (const need of ['fc', 'manager', 'moderator', 'lead'] as const) expect(await can(alpha, room, need), need).toBe('FORBIDDEN');
  expect((await membersOf(sql, mara, alliance)).map(({ id }) => id)).toEqual([MARA]);
  await sql`update character set affiliation_checked_at = now() - interval '25 hours' where id = ${ALPHA}`;
  expect(await can(alpha, room, 'read')).toBe('NOT_FOUND');
  await sql`update character set affiliation_checked_at = now(), owner_confirmed_at = now() - interval '25 hours' where id = ${ALPHA}`;
  expect(await can(alpha, room, 'read')).toBe('NOT_FOUND');
  // The worker asks EVE for those who take part, and not for who only reads.
  expect(await members(sql)).toEqual([MARA]);
});

test('a CEO who only reads leads nothing, and leads once he takes part', async () => {
  const room = await placeRoom(sql, 'corporation', [ALPHA]);
  expect([await can(mara, room, 'read'), await can(mara, room, 'lead'), await can(mara, room, 'moderator')]).toEqual([MARA, 'FORBIDDEN', 'FORBIDDEN']);
  expect([await membersOf(sql, mara, room), await bansOf(sql, mara, room), await ban(sql, mara, room, one(ALPHA))]).toEqual([[], [], 'FORBIDDEN']);
  expect((await roomsOf(sql, mara)).find(({ id }) => id === room)!.characters).toMatchObject([{ joined: false, right: 'lead', isModerator: false }]);
  expect(await joinRoom(sql, mara, room, MARA)).toBe(true);
  expect(await can(mara, room, 'lead')).toBe(MARA);
});

test('a ban ends everything of the character at once, and nothing brings it back', async () => {
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA, FIDO]);
  await place(sql, EMIL, { name: 'Emil', account: alpha });
  for (const role of ['fc', 'manager', 'moderator'] as const) await appoint(sql, mara, room, ALPHA, role);
  await sql`update membership set share_fly = true`;
  expect(await ban(sql, mara, room, one(ALPHA, 'Alpha'))).toBe(true);
  expect(await inside(room)).toEqual([MARA, FIDO]);
  expect(await sql`select from appointment`).toHaveLength(0);
  expect(await joinRoom(sql, alpha, room, ALPHA)).toBe('BANNED');
  // Not even with a row that should not be there.
  await sql`insert into membership (room_id, character_id) values (${room}, ${ALPHA})`;
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${ALPHA}, 'manager')`;
  expect(await sql`select from room_access where character_id = ${ALPHA}`).toHaveLength(0);
  expect((await membersOf(sql, mara, room)).map(({ id }) => id)).toEqual([FIDO, MARA]);
  expect(await appoint(sql, mara, room, ALPHA, 'fc')).toBe('NO_MEMBER');
  await cleanUp(sql, new Date(), { skipAccounts: true });
  expect(await inside(room)).toEqual([MARA, FIDO]);
  // Out of the corporation and back again.
  await move(ALPHA, FOREIGN, null);
  await move(ALPHA, NIGHT, ALLIANCE);
  await confirm(ALPHA);
  expect(await joinRoom(sql, alpha, room, ALPHA)).toBe('BANNED');
  // The other character of the player is his own business, and nobody is told that it is his.
  expect(await can(alpha, room, 'read')).toBe(EMIL);
  expect(await joinRoom(sql, alpha, room, EMIL)).toBe(true);
  expect((await roomsOf(sql, alpha)).find(({ id }) => id === room)!.characters.map(({ name, banned, right }) => [name, banned, right])).toEqual([['Emil', false, 'read'], ['Alpha', true, null]]);
  const log = JSON.stringify(await acts(mara, room));
  expect(log).toContain('["banned","Mara","Alpha"]');
  expect(log).not.toContain('Emil');
  expect(JSON.parse(await new Response(await exportAccount(sql, alpha)).text()).characters.map(({ rooms }: { rooms: { bannedFrom: unknown } }) => rooms.bannedFrom)).toEqual([[{ kind: 'corporation', name: 'Geheimer Raum' }], []]);
});

test('a ban in the alliance counts in the rooms of its corporations, and one in a corporation only there', async () => {
  const [room, alliance] = [await placeRoom(sql, 'corporation', [MARA, ALPHA, FIDO]), await placeRoom(sql, 'alliance', [MARA, ALPHA, FIDO])];
  expect(await ban(sql, mara, room, one(FIDO))).toBe(true);
  expect([await can(fido, room, 'read'), await can(fido, alliance, 'read'), await inside(alliance)]).toEqual(['NOT_FOUND', FIDO, [MARA, ALPHA, FIDO]]);
  expect(await ban(sql, mara, alliance, one(ALPHA))).toBe(true);
  expect([await can(alpha, room, 'read'), await can(alpha, alliance, 'read'), await inside(room), await inside(alliance)]).toEqual(['NOT_FOUND', 'NOT_FOUND', [MARA], [MARA, FIDO]]);
  expect([await joinRoom(sql, alpha, room, ALPHA), await kindsOf(alpha)]).toEqual(['BANNED', [['alliance', true, 'banned'], ['corporation', true, 'banned']]]);
  // The corporation leaves the alliance, and with it the reach of the ban.
  await move(ALPHA, NIGHT, null);
  expect(await can(alpha, room, 'read')).toBe(ALPHA);
  expect(await joinRoom(sql, alpha, room, ALPHA)).toBe(true);
  // It comes back: the membership ends the moment EVE says so.
  await move(ALPHA, NIGHT, ALLIANCE);
  expect(await inside(room)).toEqual([MARA]);
});

test('who leads is not banned, and a ban sleeps as long as somebody leads', async () => {
  const [room, alliance] = [await placeRoom(sql, 'corporation', [MARA, ALPHA]), await placeRoom(sql, 'alliance', [MARA, DORA])];
  const [early] = await sql`insert into room (kind, eve_id, name) values ('corporation', ${EARLY}, 'Früh') returning id`;
  await sql`insert into membership (room_id, character_id) values (${early!.id}, ${DORA})`;
  expect([await ban(sql, mara, room, one(MARA)), await ban(sql, mara, alliance, one(MARA))]).toEqual(['LEADS', 'LEADS']);
  // Dora leads her corporation and not the alliance.
  expect(await ban(sql, mara, alliance, one(DORA))).toBe(true);
  expect([await can(dora, alliance, 'read'), await can(dora, early!.id as string, 'lead')]).toEqual(['NOT_FOUND', DORA]);
  // A director who has not joined is told to nobody. The ban sleeps until the role ends.
  const emil = await place(sql, EMIL, { name: 'Emil', director: '5 minutes' });
  expect(await ban(sql, mara, room, one(EMIL))).toBe(true);
  expect(await joinRoom(sql, emil, room, EMIL)).toBe(true);
  expect(await can(emil, room, 'lead')).toBe(EMIL);
  expect(await ban(sql, mara, room, one(EMIL))).toBe('LEADS');
  await sql`delete from character_data where character_id = ${EMIL}`;
  expect(await can(emil, room, 'read')).toBe('NOT_FOUND');
  expect((await membersOf(sql, mara, room)).map(({ id }) => id)).toEqual([ALPHA, MARA]);
  // An old membership with its roles does not come back to life with the end of the ban.
  expect(await liftBan(sql, mara, room, one(EMIL))).toBe(true);
  expect(await inside(room)).toEqual([MARA, ALPHA]);
  expect(await can(emil, room, 'read')).toBe(EMIL);
});

test('the answer about a character is the same whether or not Fitsune knows it', async () => {
  const room = await placeRoom(sql, 'corporation', [MARA]);
  await place(sql, EMIL, { director: '5 minutes' });
  for (const id of [ALPHA, EMIL, GERO, 90009999]) expect(await ban(sql, mara, room, one(id)), String(id)).toBe(true);
  const listed = await bansOf(sql, mara, room);
  expect(listed.map(({ id, at: _, ...rest }) => [id, rest])).toEqual([90009999, GERO, EMIL, ALPHA].map((id) => [id, { kind: 'character', name: `Pilot ${id}`, by: 'Mara', byLead: true }]));
  expect(await sql`select from room_log where kind = 'banned' and subject_id is not null`).toHaveLength(0);
});

test('a moderator bans and lifts, and can do nothing else', async () => {
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA, FIDO, MANJA]);
  await place(sql, FERRY, { name: 'Ferry' });
  await appoint(sql, mara, room, ALPHA, 'moderator');
  await appoint(sql, mara, room, MANJA, 'moderator');
  expect([await can(alpha, room, 'moderator'), await can(alpha, room, 'fc'), await can(alpha, room, 'manager'), await can(alpha, room, 'lead')]).toEqual([ALPHA, 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']);
  // Who takes part, but not who has given what to whom, and no log.
  expect((await membersOf(sql, alpha, room)).map(({ id, isModerator, appointments }) => [id, isModerator, appointments])).toEqual([[ALPHA, true, []], [FIDO, false, []], [MANJA, true, []], [MARA, false, []]]);
  expect(await readLog(sql, alpha, room)).toEqual({ acts: [], bans: [], moves: [] });
  expect(await ban(sql, alpha, room, one(MARA))).toBe('LEADS');
  expect([await ban(sql, alpha, room, one(MANJA)), await ban(sql, alpha, room, one(ALPHA))]).toEqual(['MODERATES', 'MODERATES']);
  expect([await ban(sql, alpha, room, corp(FOREIGN)), await appoint(sql, alpha, room, ALPHA, 'manager'), await dismiss(sql, alpha, room, MANJA, 'moderator')]).toEqual(['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']);
  // Of the lead: not his to lift, and not his to turn into one of his own.
  expect(await ban(sql, mara, room, one(FERRY))).toBe(true);
  expect([await ban(sql, alpha, room, one(FERRY)), await liftBan(sql, alpha, room, one(FERRY))]).toEqual(['EXISTS', 'FORBIDDEN']);
  // His own, and one that the lead has made her own since.
  expect([await ban(sql, alpha, room, one(FIDO)), await liftBan(sql, manja, room, one(FIDO)), await liftBan(sql, manja, room, one(FIDO))]).toEqual([true, true, 'UNKNOWN']);
  expect([await ban(sql, alpha, room, one(FIDO)), await ban(sql, mara, room, one(FIDO)), await liftBan(sql, alpha, room, one(FIDO))]).toEqual([true, true, 'FORBIDDEN']);
  // The lead can do both, also to a moderator.
  expect([await liftBan(sql, mara, room, one(FERRY)), await ban(sql, mara, room, one(MANJA))]).toEqual([true, true]);
  expect(await sql`select from appointment where character_id = ${MANJA}`).toHaveLength(0);
  await dismiss(sql, mara, room, ALPHA, 'moderator');
  expect([await ban(sql, alpha, room, one(GERO)), await liftBan(sql, alpha, room, one(FIDO)), await membersOf(sql, alpha, room), await bansOf(sql, alpha, room)]).toEqual(['FORBIDDEN', 'FORBIDDEN', [], []]);
  expect((await acts(mara, room)).filter(([kind]) => String(kind).endsWith('banned')).slice(0, 3)).toEqual([['banned', 'Mara', `Pilot ${FERRY}`], ['banned', 'Alpha', `Pilot ${FIDO}`], ['unbanned', 'Manja', `Pilot ${FIDO}`]]);
});

test('nobody else bans, lifts or sees the list, and nothing is said about the room', async () => {
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA, FIDO]);
  await appoint(sql, mara, room, ALPHA, 'manager');
  await ban(sql, mara, room, one(MANJA));
  for (const [account, expected] of [[alpha, 'FORBIDDEN'], [fido, 'FORBIDDEN'], [manja, 'NOT_FOUND'], [gero, 'NOT_FOUND'], [dora, 'NOT_FOUND']] as const) {
    expect([await ban(sql, account, room, one(FIDO)), await liftBan(sql, account, room, one(MANJA)), await inviteGroup(sql, account, room, corp(FOREIGN)), await removeGroup(sql, account, room, corp(FOREIGN))]).toEqual(Array(4).fill(expected));
    expect([await bansOf(sql, account, room), await guestsOf(sql, account, room)]).toEqual([[], []]);
  }
  // A corporation is no circle, not for its CEO either.
  expect([await inviteGroup(sql, mara, room, corp(FOREIGN)), await ban(sql, mara, room, corp(FOREIGN))]).toEqual(['NOT_FOUND', 'FORBIDDEN']);
});

test('a moderator cannot push an appointment out of the log by banning and lifting', async () => {
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA]);
  await appoint(sql, mara, room, ALPHA, 'moderator');
  await sql`insert into room_log (room_id, kind, actor_id, name, at) select ${room}, kind, ${ALPHA}, 'x', now() + n * interval '1 second' from generate_series(1, ${LOG_ROWS}) n, unnest(array['banned', 'unbanned', 'invited', 'uninvited']) kind`;
  const log = await readLog(sql, mara, room);
  expect(log.acts.map(({ kind, subject }) => [kind, subject])).toEqual([['appointed', 'Alpha']]);
  expect(log.bans).toHaveLength(LOG_ROWS);
});

test('500 bans fit into a room', async () => {
  const room = await placeRoom(sql, 'corporation', [MARA]);
  await sql`insert into room_ban (room_id, kind, eve_id, name, by_lead) select ${room}, 'character', n, 'x', false from generate_series(1, ${MAX_BANS}) n`;
  expect([await ban(sql, mara, room, one(ALPHA)), await ban(sql, mara, room, one(1))]).toEqual(['FULL', true]);
});

test('an invited corporation reads the circle, and takes part if it wants', async () => {
  const freya = await place(sql, FREYA, { name: 'Freya', corporation: FOREIGN, alliance: null });
  const circle = await placeRoom(sql, 'friends', [MARA, FREYA], { account: mara, lead: MARA });
  expect([await can(gero, circle, 'read'), await joinRoom(sql, gero, circle, GERO), await roomsOf(sql, gero)]).toMatchObject(['NOT_FOUND', 'NOT_FOUND', [{ kind: 'corporation' }]]);
  expect(await inviteGroup(sql, mara, circle, corp(FOREIGN, 'Fremde'))).toBe(true);
  expect(await inviteGroup(sql, mara, circle, corp(FOREIGN))).toBe('EXISTS');
  expect(await inviteGroup(sql, mara, circle, corp(NPC))).toBe('NPC');
  expect((await guestsOf(sql, mara, circle)).map(({ kind, id, name }) => [kind, id, name])).toEqual([['corporation', FOREIGN, 'Fremde']]);
  expect([await can(gero, circle, 'read'), await can(gero, circle, 'fc'), await guestsOf(sql, gero, circle), await circlesOf(sql, gero)]).toMatchObject([GERO, 'FORBIDDEN', [], [{ own: false }]]);
  // On the start page only for who takes part: anybody can invite a corporation.
  const [doctrine] = await sql`insert into doctrine (room_id) values (${circle}) returning id`;
  await sql`insert into doctrine_version (doctrine_id, number, published_at, name) values (${doctrine!.id}, 1, now(), 'Neu')`;
  expect((await ownWork(sql, gero)).doctrines).toEqual([]);
  expect(await joinRoom(sql, gero, circle, GERO)).toBe(true);
  expect((await ownWork(sql, gero)).doctrines).toHaveLength(1);
  // Now the worker looks where Gero is, and not where a friend with a link is.
  expect(await members(sql)).toEqual([GERO]);
  await move(FREYA, NIGHT, ALLIANCE);
  await move(GERO, EARLY, ALLIANCE);
  expect([await inside(circle), await can(gero, circle, 'read')]).toEqual([[MARA, FREYA], 'NOT_FOUND']);
  await move(FREYA, FOREIGN, null);
  await move(GERO, FOREIGN, null);
  await confirm(GERO);
  expect(await joinRoom(sql, gero, circle, GERO)).toBe(true);
  // The end of the invitation leaves who came by a link.
  expect(await removeGroup(sql, mara, circle, corp(FOREIGN))).toBe(true);
  expect(await removeGroup(sql, mara, circle, corp(FOREIGN))).toBe('UNKNOWN');
  expect([await inside(circle), await can(gero, circle, 'read'), await can(freya, circle, 'read')]).toEqual([[MARA, FREYA], 'NOT_FOUND', FREYA]);
  expect((await acts(mara, circle)).map(([kind, , name]) => [kind, name])).toEqual([['invited', 'Fremde'], ['uninvited', 'Fremde']]);
});

test('an invitation asks EVE about the corporation every time, so that nobody can tell whether it is known', async () => {
  const circle = await placeRoom(sql, 'friends', [MARA], { account: mara, lead: MARA });
  // EVE has been asked about both 5 minutes ago.
  for (const [id, expected] of [[FOREIGN, true], [NPC, 'NPC']] as const) {
    eve.requests.length = 0;
    expect(await inviteGroup(sql, mara, circle, corp(id))).toBe(expected);
    expect(eve.requests.map(({ url }) => url.pathname)).toEqual([expect.stringMatching(new RegExp(`/corporations/${id}/?$`))]);
  }
  // Nor does a known one get in when EVE does not answer.
  const works = eve.fail('GET /corporations/{id}', 503);
  expect([await inviteGroup(sql, mara, circle, corp(EARLY)), await inviteGroup(sql, mara, circle, corp(98009999))]).toEqual(['UNSURE', 'UNSURE']);
  works();
});

test('a circle that is only read by an invitation can be hidden by each account for itself, and that changes no right', async () => {
  const freya = await place(sql, FREYA, { name: 'Freya', corporation: FOREIGN, alliance: null });
  const circle = await placeRoom(sql, 'friends', [MARA], { account: mara, lead: MARA });
  const [doctrine] = await sql`insert into doctrine (room_id) values (${circle}) returning id`;
  await sql`insert into doctrine_version (doctrine_id, number, published_at, name) values (${doctrine!.id}, 1, now(), 'Neu')`;
  const state = async (account: string) => (await circlesOf(sql, account)).map(({ invited }) => invited);
  expect(await hideCircle(sql, gero, circle, true)).toBe(false);
  await inviteGroup(sql, mara, circle, corp(FOREIGN));
  const seen = async () => JSON.stringify([await readLog(sql, mara, circle), await membersOf(sql, mara, circle), await guestsOf(sql, mara, circle), await circlesOf(sql, mara), await roomsOf(sql, mara)]);
  const before = await seen();
  expect([await state(gero), await state(freya), await state(mara)]).toEqual([['new'], ['new'], [null]]);
  await openedCircle(sql, freya, circle);
  expect(await hideCircle(sql, gero, circle, true)).toBe(true);
  await openedCircle(sql, gero, circle);
  expect([await state(gero), await state(freya), await can(gero, circle, 'read'), await seen()]).toEqual([['hidden'], ['opened'], GERO, before]);
  expect((await ownWork(sql, gero)).doctrines).toEqual([]);
  // Invited anew it stays hidden.
  await removeGroup(sql, mara, circle, corp(FOREIGN));
  expect([await state(gero), await hideCircle(sql, gero, circle, false)]).toEqual([[], false]);
  expect(JSON.parse(await new Response(await exportAccount(sql, gero)).text()).invitedCircles).toEqual([{ roomId: circle, name: null, hidden: true }]);
  await inviteGroup(sql, mara, circle, corp(FOREIGN));
  expect(await state(gero)).toEqual(['hidden']);
  expect(JSON.parse(await new Response(await exportAccount(sql, gero)).text()).invitedCircles).toEqual([{ roomId: circle, name: 'Geheimer Raum', hidden: true }]);
  // Who takes part has it with the own groups, whatever was before, and cannot hide it.
  await joinRoom(sql, gero, circle, GERO);
  expect([await state(gero), await hideCircle(sql, gero, circle, true)]).toEqual([[null], false]);
  await leaveRoom(sql, gero, circle, GERO);
  expect(await hideCircle(sql, gero, circle, false)).toBe(true);
  expect(await state(gero)).toEqual(['opened']);
  // Only a circle, and only of somebody else.
  const room = await placeRoom(sql, 'corporation', [MARA]);
  expect([await hideCircle(sql, alpha, room, true), await hideCircle(sql, mara, circle, true)]).toEqual([false, false]);
  await deleteAccount(sql, gero);
  await deleteAccount(sql, freya);
  expect(await sql`select from circle_seen`).toHaveLength(0);
});

test('a circle that is deleted while it is opened or hidden is simply gone', async () => {
  for (const act of [openedCircle, (...[on, account, room]: Parameters<typeof openedCircle>) => hideCircle(on, account, room, true)]) {
    const circle = await placeRoom(sql, 'friends', [MARA], { account: mara, lead: MARA });
    await inviteGroup(sql, mara, circle, corp(FOREIGN));
    const answer = await sql.begin(async (tx) => {
      await tx`delete from room where id = ${circle}`;
      const running = act(sql, gero, circle).then((done) => ({ done }), (error: Error) => ({ error: error.message }));
      // It waits for the deletion.
      await vi.waitFor(async () => expect(await sql`select from pg_locks where not granted`).not.toHaveLength(0));
      return { running };
    });
    expect(await answer.running).toEqual({ done: false });
  }
});

test('two invitations that cover one character: it stays with the other', async () => {
  const circle = await placeRoom(sql, 'friends', [MARA], { account: mara, lead: MARA });
  await inviteGroup(sql, mara, circle, corp(EARLY));
  expect(await inviteGroup(sql, mara, circle, { kind: 'alliance', id: ALLIANCE, name: 'Bündnis' })).toBe(true);
  await joinRoom(sql, dora, circle, DORA);
  expect(await sql`select from room_access where room_id = ${circle} and character_id = ${DORA}`).toHaveLength(1);
  await removeGroup(sql, mara, circle, corp(EARLY));
  expect([await inside(circle), await can(dora, circle, 'read')]).toEqual([[MARA, DORA], DORA]);
  await sql`insert into room_guest (room_id, kind, eve_id, name) select ${circle}, 'corporation', n, 'x' from generate_series(1, ${MAX_GUESTS - 1}) n`;
  expect(await inviteGroup(sql, mara, circle, corp(FOREIGN))).toBe('FULL');
});

test('a ban in a circle: of one, of a corporation, and never of the owner', async () => {
  const freya = await place(sql, FREYA, { name: 'Freya', corporation: FOREIGN, alliance: null });
  const circle = await placeRoom(sql, 'friends', [MARA, FREYA, ALPHA, DORA], { account: mara, lead: MARA });
  await inviteGroup(sql, mara, circle, corp(FOREIGN));
  await joinRoom(sql, gero, circle, GERO);
  // It takes the invitation with it, and whoever came by a link.
  expect(await ban(sql, mara, circle, corp(FOREIGN))).toBe(true);
  expect([await inside(circle), await guestsOf(sql, mara, circle), await can(gero, circle, 'read'), await can(freya, circle, 'read')]).toEqual([[MARA, ALPHA, DORA], [], 'NOT_FOUND', 'NOT_FOUND']);
  expect(await inviteGroup(sql, mara, circle, corp(FOREIGN))).toBe('BANNED');
  // A circle that has banned them is named to nobody.
  expect([await joinRoom(sql, gero, circle, GERO), await circlesOf(sql, gero), await kindsOf(gero)]).toEqual(['NOT_FOUND', [], [['corporation', false, 'lead']]]);
  // Whole corporations are banned and allowed again only by who leads.
  await appoint(sql, mara, circle, ALPHA, 'moderator');
  expect([await ban(sql, alpha, circle, corp(EARLY)), await liftBan(sql, alpha, circle, corp(FOREIGN)), await inside(circle)]).toEqual(['FORBIDDEN', 'FORBIDDEN', [MARA, ALPHA, DORA]]);
  // The own corporation and alliance, and himself.
  expect([await ban(sql, mara, circle, corp(NIGHT)), await ban(sql, mara, circle, { kind: 'alliance', id: ALLIANCE, name: 'Bündnis' }), await ban(sql, mara, circle, one(MARA))]).toEqual([true, true, 'LEADS']);
  expect([await inside(circle), await can(mara, circle, 'lead')]).toEqual([[MARA], MARA]);
  // An alliance room does not decide about a circle.
  await liftBan(sql, mara, circle, corp(NIGHT));
  await liftBan(sql, mara, circle, { kind: 'alliance', id: ALLIANCE });
  await sql`insert into membership (room_id, character_id) values (${circle}, ${ALPHA})`;
  await ban(sql, mara, await placeRoom(sql, 'alliance', [MARA]), one(ALPHA));
  expect(await can(alpha, circle, 'read')).toBe(ALPHA);
});

test('where a corporation is banned, nobody comes in whose corporation is not known', async () => {
  const circle = await placeRoom(sql, 'friends', [MARA, ALPHA], { account: mara, lead: MARA });
  await sql`update character set affiliation_checked_at = now() - interval '25 hours' where id = any(${[MARA, ALPHA]})`;
  expect(await can(alpha, circle, 'read')).toBe(ALPHA);
  await ban(sql, mara, circle, corp(FOREIGN));
  expect([await can(alpha, circle, 'read'), await can(mara, circle, 'lead')]).toEqual(['NOT_FOUND', MARA]);
  // Now the worker asks, and a move into the banned one ends it.
  expect(await members(sql)).toEqual([MARA, ALPHA]);
  await move(ALPHA, NIGHT, ALLIANCE);
  expect(await can(alpha, circle, 'read')).toBe(ALPHA);
  await move(ALPHA, FOREIGN, null);
  expect(await inside(circle)).toEqual([MARA]);
});

test('no link and no offer brings a banned one in, and the link stays good', async () => {
  const circle = await placeRoom(sql, 'friends', [MARA, FIDO], { account: mara, lead: MARA });
  const { token } = (await invite(sql, mara, circle)) as { token: string };
  await ban(sql, mara, circle, one(ALPHA));
  // Whoever has no other character learns nothing of the circle.
  expect(await openInvitation(sql, alpha, token)).toEqual({ circle: null, by: null, banned: [ALPHA] });
  expect(await acceptInvitation(sql, alpha, token, ALPHA)).toBe('BANNED');
  await place(sql, EMIL, { name: 'Emil', account: alpha });
  expect(await openInvitation(sql, alpha, token)).toEqual({ circle: 'Geheimer Raum', by: 'Mara', banned: [ALPHA] });
  await ban(sql, mara, circle, corp(FOREIGN));
  expect(await acceptInvitation(sql, gero, token, GERO)).toBe('BANNED');
  expect(await acceptInvitation(sql, alpha, token, EMIL)).toEqual({ roomId: circle });
  // An open offer ends with the ban.
  expect(await offerCircle(sql, mara, circle, FIDO)).toBe(true);
  await ban(sql, mara, circle, one(FIDO));
  expect([await answerOffer(sql, fido, circle, true), await offerCircle(sql, mara, circle, FIDO), await inside(circle)]).toEqual(['NOT_FOUND', 'NO_MEMBER', [MARA, EMIL]]);
  // Also before the end of the membership is written down.
  await sql`insert into membership (room_id, character_id) values (${circle}, ${FIDO})`;
  await sql`update room set offered_to = ${FIDO} where id = ${circle}`;
  expect(await answerOffer(sql, fido, circle, true)).toBe('NOT_FOUND');
});

test('the lead of a circle changes: a guest stays, and a ban of the one before wakes', async () => {
  const circle = await placeRoom(sql, 'friends', [MARA], { account: mara, lead: MARA });
  await inviteGroup(sql, mara, circle, corp(FOREIGN));
  await joinRoom(sql, gero, circle, GERO);
  await offerCircle(sql, mara, circle, GERO);
  expect(await answerOffer(sql, gero, circle, true)).toBe(true);
  expect(await removeGroup(sql, gero, circle, corp(FOREIGN))).toBe(true);
  expect(await can(gero, circle, 'lead')).toBe(GERO);
  // The owner's own second character is banned, and leads all the same, because else nobody could.
  await place(sql, FREYA, { name: 'Freya', account: gero, corporation: FOREIGN, alliance: null });
  expect(await ban(sql, gero, circle, one(FREYA))).toBe(true);
  await sql`delete from room_ban`;
  await sql`insert into room_ban (room_id, kind, eve_id, name, by_lead) values (${circle}, 'character', ${GERO}, 'Gero', true)`;
  expect(await can(gero, circle, 'lead')).toBe(GERO);
  expect(await chooseLead(sql, gero, circle, FREYA)).toBe(true);
  expect([await inside(circle), await can(gero, circle, 'lead')]).toEqual([[MARA, FREYA], FREYA]);
});

test('nobody is counted or answered for once he is banned', async () => {
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA]);
  const [doctrine] = await sql`insert into doctrine (room_id) values (${room}) returning id`;
  const [version] = await sql`insert into doctrine_version (doctrine_id, number, published_at, name) values (${doctrine!.id}, 1, now(), 'Neu') returning id`;
  await sql`insert into doctrine_position (version_id, place, role, count, required) values (${version!.id}, 1, 'damage', 2, true)`;
  await sql`insert into doctrine_fit (version_id, position, place, key, name, ship_type_id, esf) values (${version!.id}, 1, 1, gen_random_uuid(), 'Fit', 587, 'x')`;
  await sql`update membership set share_fly = true`;
  expect(await sql`select from question`).toHaveLength(2);
  // Even while the membership is still there.
  await sql`insert into room_ban (room_id, kind, eve_id, name, by_lead) values (${room}, 'character', ${ALPHA}, 'Alpha', true)`;
  expect((await sql`select character_id as id from question`).map(({ id }) => id)).toEqual([MARA]);
});

test('leaving a room of the own corporation leaves the reading', async () => {
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA]);
  expect(await leaveRoom(sql, alpha, room, ALPHA)).toBe(true);
  expect(await can(alpha, room, 'read')).toBe(ALPHA);
  // A circle is left for good.
  const circle = await placeRoom(sql, 'friends', [MARA, ALPHA], { account: mara, lead: MARA });
  expect(await leaveRoom(sql, alpha, circle, ALPHA)).toBe(true);
  expect(await can(alpha, circle, 'read')).toBe('NOT_FOUND');
});

test('the log keeps the name of a ban after the end of the ban and of the account, so that nobody can tell who has used Fitsune', async () => {
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA]);
  await ban(sql, mara, room, one(ALPHA, 'Alpha'));
  await ban(sql, mara, room, one(90009999, 'Never here'));
  await deleteAccount(sql, alpha);
  for (const id of [ALPHA, 90009999]) await liftBan(sql, mara, room, one(id));
  const names = (await acts(mara, room)).filter(([kind]) => String(kind).endsWith('banned'));
  expect(names).toEqual([['banned', 'Mara', 'Alpha'], ['banned', 'Mara', 'Never here'], ['unbanned', 'Mara', 'Alpha'], ['unbanned', 'Mara', 'Never here']]);
});

test('a ban outlives who has set it, without a name', async () => {
  const room = await placeRoom(sql, 'corporation', [MARA, ALPHA]);
  await appoint(sql, mara, room, ALPHA, 'moderator');
  await ban(sql, alpha, room, one(FIDO));
  await sql`delete from character where id = ${ALPHA}`;
  expect(await bansOf(sql, mara, room)).toMatchObject([{ id: FIDO, by: null, byLead: false }]);
  expect(await can(fido, room, 'read')).toBe('NOT_FOUND');
});

test('what is there before the migration stays: rooms, roles, circles and the log', async () => {
  const old = await testDatabase('template1');
  const dir = await mkdtemp(join(tmpdir(), 'fitsune-migrations-'));
  try {
    await cp('src/lib/server/migrations', dir, { recursive: true, filter: (from) => !from.endsWith('042_room_bans.sql') });
    await migrate(old.sql, dir);
    await placeGroups(old.sql);
    const owner = await place(old.sql, MARA);
    const other = await place(old.sql, ALPHA);
    const room = await placeRoom(old.sql, 'corporation', [MARA, ALPHA]);
    const circle = await placeRoom(old.sql, 'friends', [MARA, ALPHA], { account: owner, lead: MARA });
    await old.sql`insert into appointment (room_id, character_id, role, by_character_id) values (${room}, ${ALPHA}, 'manager', ${MARA}), (${circle}, ${ALPHA}, 'fc', ${MARA})`;
    await old.sql`insert into room_log (room_id, kind, actor_id, subject_id, role) values (${room}, 'appointed', ${MARA}, ${ALPHA}, 'manager')`;
    const rows = () => Promise.all([old.sql`select room_id, character_id, joined_at from membership order by 1, 2`, old.sql`select * from appointment order by 1, 2`, old.sql`select id, room_id, kind, actor_id, subject_id, role, at from room_log`]);
    const rights = () => old.sql`select room_id, character_id, is_fc, is_manager, is_lead, is_fresh from room_access order by 1, 2`;
    const before = [await rows(), await rights()];
    expect(await migrate(old.sql)).toEqual(['042_room_bans.sql']);
    expect([await rows(), await rights()]).toEqual(before);
    expect(await old.sql`select from membership where as_guest`).toHaveLength(0);
    expect(await inRoom(old.sql, other, room, 'manager', async () => true)).toBe(true);
    expect(await inRoom(old.sql, other, circle, 'manager', async () => true)).toBe('FORBIDDEN');
  } finally {
    await old.drop();
    await rm(dir, { recursive: true, force: true });
  }
});
