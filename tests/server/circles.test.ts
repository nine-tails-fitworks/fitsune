// Circles of friends: whose they are, who leads, and what is left when somebody goes.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { deleteAccount, exportAccount } from '../../src/lib/server/account.ts';
import { endGrant, switchGroup, unlinkCharacter } from '../../src/lib/server/auth/characters.ts';
import { removeSold } from '../../src/lib/server/auth/ownership.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { endedOf, inRoom, membersOf, roomsOf, type Right } from '../../src/lib/server/rooms/access.ts';
import { appoint } from '../../src/lib/server/rooms/appointments.ts';
import { ban, liftBan } from '../../src/lib/server/rooms/bans.ts';
import { answerOffer, chooseLead, circlesOf, createCircle, deleteCircle, leadChoice, offerCircle, renameCircle } from '../../src/lib/server/rooms/circles.ts';
import { acceptInvitation, invite } from '../../src/lib/server/rooms/invitations.ts';
import { readLog } from '../../src/lib/server/rooms/log.ts';
import { leaveRoom } from '../../src/lib/server/rooms/rooms.ts';
import type { Client } from './harness.ts';
import { ALPHA, EMIL, FIDO, FRIDA, GERO, MANJA, MARA, place, post, startRooms, type RoomWorld } from './room-cast.ts';

let world: RoomWorld;
let sql: Sql;
/** Mara owns the circle and has Fido in it as well. Alpha is manager and Manja FC. */
let [mara, alpha, manja, gero, room] = ['', '', '', '', ''];
beforeAll(async () => {
  world = await startRooms();
  sql = world.sql;
}, 120_000);
afterAll(() => world?.stop());
beforeEach(async () => {
  await world.reset();
  mara = await place(sql, MARA, { name: 'Mara' });
  await place(sql, FIDO, { name: 'Fido', account: mara });
  [alpha, manja, gero] = [await place(sql, ALPHA, { name: 'Alpha' }), await place(sql, MANJA, { name: 'Manja' }), await place(sql, GERO, { name: 'Gero' })];
  room = idOf(await createCircle(sql, mara, 'Geheimer Kreis', MARA));
  for (const id of [FIDO, ALPHA, MANJA]) await sql`insert into membership (room_id, character_id) values (${room}, ${id})`;
  await appoint(sql, mara, room, ALPHA, 'manager');
  await appoint(sql, mara, room, MANJA, 'fc');
});

const idOf = (result: unknown) => (result as { roomId: string }).roomId;
const inside = async (id = room) => (await sql`select character_id from membership where room_id = ${id} order by 1`).map((row) => row.character_id);
const can = (account: string, need: Right, id = room) => inRoom(sql, account, id, need, async (_, { characterId }) => characterId);
const leader = async () => (await sql`select lead_character_id as lead from room where id = ${room}`)[0]?.lead as number | null | undefined;
const owner = async () => (await sql`select account_id as id from room where id = ${room}`)[0]?.id as string;
const throwOut = (account: string, id: number) => ban(sql, account, room, { kind: 'character', id, name: 'x' });
const own = async (account: string) => (await circlesOf(sql, account)).find(({ id }) => id === room);

test('who makes a circle leads it, and at most 10 of them', async () => {
  expect([await can(mara, 'lead'), await can(mara, 'read')]).toEqual([MARA, FIDO]);
  expect(await createCircle(sql, mara, 'Fremd', GERO)).toBe('NO_CHARACTER');
  const more = await Promise.all(Array.from({ length: 12 }, (_, i) => createCircle(sql, mara, `Kreis ${i}`, MARA)));
  expect(more.filter((one) => one === 'FULL')).toHaveLength(3);
  expect(await sql`select from room where account_id = ${mara}`).toHaveLength(10);
  expect(await createCircle(sql, gero, 'Andere', GERO)).toMatchObject({ roomId: expect.any(String) });
});

test('an FC or manager of the circle cannot invite, ban or appoint, and a stranger knows of nothing', async () => {
  const tries = (account: string, id: number) => [
    () => invite(sql, account, room), () => throwOut(account, MANJA), () => appoint(sql, account, room, id, 'manager'),
    () => renameCircle(sql, account, room, 'Meiner'), () => offerCircle(sql, account, room, id), () => deleteCircle(sql, account, room),
  ];
  expect(await circlesOf(sql, gero)).toEqual([]);
  const before = JSON.stringify(await sql`select * from room`);
  for (const [account, id, expected] of [[alpha, ALPHA, 'FORBIDDEN'], [manja, MANJA, 'FORBIDDEN'], [gero, GERO, 'NOT_FOUND']] as const) {
    for (const [i, attempt] of tries(account, id).entries()) expect(await attempt(), `${id} ${i}`).toBe(expected);
    expect([await chooseLead(sql, account, room, id), await answerOffer(sql, account, room, true)]).toEqual(['NOT_FOUND', 'NOT_FOUND']);
  }
  expect(JSON.stringify(await sql`select * from room`)).toBe(before);
  expect(await inside()).toEqual([MARA, ALPHA, FIDO, MANJA]);
});

test('nothing of it can be done with the room of a corporation', async () => {
  await sql`insert into eve_group (kind, eve_id, name, ticker, ceo_id, checked_at) values ('corporation', 98000001, 'Nacht', 'N', ${MARA}, now())`;
  const [{ id }] = (await sql`insert into room (kind, eve_id, name) values ('corporation', 98000001, 'Nacht') returning id`) as unknown as [{ id: string }];
  await sql`insert into membership (room_id, character_id) values (${id}, ${MARA}), (${id}, ${ALPHA})`;
  expect(await can(mara, 'lead', id)).toBe(MARA);
  const results = [await renameCircle(sql, mara, id, 'x'), await offerCircle(sql, mara, id, ALPHA), await deleteCircle(sql, mara, id), await chooseLead(sql, mara, id, MARA)];
  expect(results).toEqual(Array(4).fill('NOT_FOUND'));
  expect(await inside(id)).toEqual([MARA, ALPHA]);
});

test('whoever is thrown out is told, and stays out until the ban is lifted', async () => {
  expect(await can(alpha, 'manager')).toBe(ALPHA);
  expect(await throwOut(mara, ALPHA)).toBe(true);
  expect(await can(alpha, 'read')).toBe('NOT_FOUND');
  expect((await endedOf(sql, alpha)).map(({ name }) => name)).toEqual(['Geheimer Kreis']);
  const { token } = (await invite(sql, mara, room)) as { token: string };
  expect(await acceptInvitation(sql, alpha, token, ALPHA)).toBe('BANNED');
  await liftBan(sql, mara, room, { kind: 'character', id: ALPHA });
  expect(await acceptInvitation(sql, alpha, token, ALPHA)).toEqual({ roomId: room });
  // The lead itself leaves and is not thrown out, so that nobody loses the circle by a wrong click.
  expect(await throwOut(mara, MARA)).toBe('LEADS');
});

test('the corporation plays no role, and EVE being down changes nothing', async () => {
  world.eve.requests.length = 0;
  await sql`update character set corporation_id = null, alliance_id = null, corporation_since = null, affiliation_checked_at = null, owner_confirmed_at = null`;
  await sql`delete from character_token`;
  const works = world.eve.fail('POST /characters/affiliation', 503);
  try {
    expect([await can(mara, 'lead'), await can(alpha, 'manager'), await can(manja, 'fc')]).toEqual([MARA, ALPHA, MANJA]);
    const { token } = (await invite(sql, mara, room)) as { token: string };
    expect(await acceptInvitation(sql, gero, token, GERO)).toEqual({ roomId: room });
    expect(await appoint(sql, mara, room, GERO, 'fc')).toBe(true);
  } finally {
    works();
  }
  // Asked before every acceptance, so that the time it takes does not say whether the circle has banned a corporation.
  expect(world.eve.requests.map(({ route }) => route)).toEqual(['POST /characters/affiliation']);
});

test('the name can be changed by who leads, and hostile names lose what changes the text around them', async () => {
  expect(await renameCircle(sql, mara, room, 'Neuer Name')).toBe(true);
  expect((await roomsOf(sql, alpha)).find(({ id }) => id === room)!.name).toBe('Neuer Name');
});

// How the lead of a character ends, each in the way the app does it.
const ENDS: [string, boolean, () => Promise<unknown>][] = [
  ['leaves', true, () => leaveRoom(sql, mara, room, MARA)],
  ['is unlinked', false, async () => {
    await sql`update account set main_character_id = ${FIDO} where id = ${mara}`;
    return unlinkCharacter(sql, mara, MARA);
  }],
  ['is sold', false, () => sql.begin((tx) => removeSold(tx, MARA, mara))],
  ['was not seen for 90 days', true, async () => {
    await sql`update account set last_visit_at = now() - interval '91 days' where id = ${mara}`;
    return cleanUp(sql);
  }],
];
test.each(ENDS)('when the leading character %s the circle goes on, and only its owner is asked for another one', async (_, stays, end) => {
  await end();
  expect(await leader()).toBeNull();
  expect(await owner()).toBe(mara);
  expect(await inside()).toContain(ALPHA);
  // Appointments stay, and nobody leads: not the other character of the owner, nor a manager.
  expect([await can(alpha, 'manager'), await can(alpha, 'lead'), await can(mara, 'lead')]).toEqual([ALPHA, 'FORBIDDEN', 'FORBIDDEN']);
  expect(await own(mara)).toMatchObject({ own: true, led: false });
  expect(await own(alpha)).toEqual({ id: room, name: 'Geheimer Kreis', own: false, led: false, offered: null, invited: null });
  expect(await chooseLead(sql, alpha, room, ALPHA)).toBe('NOT_FOUND');
  expect(await chooseLead(sql, mara, room, ALPHA)).toBe('NO_CHARACTER');
  await place(sql, EMIL, { name: 'Emil', account: mara });
  expect(await chooseLead(sql, mara, room, EMIL, true)).toBe('OUTSIDE');
  // Alpha may have had an offer: she would know that he is not somebody who has accepted one.
  expect(await chooseLead(sql, mara, room, FIDO)).toBe(stays ? 'OUTSIDE' : 'REVEALS');
  expect(await chooseLead(sql, mara, room, FIDO, true)).toBe(stays ? 'OUTSIDE' : true);
  if (stays) expect(await chooseLead(sql, mara, room, MARA)).toBe(true);
  expect(await can(mara, 'lead')).toBe(stays ? MARA : FIDO);
});

test('an owner without a character in the circle still has it, and comes back into it by choosing', async () => {
  for (const id of [MARA, FIDO]) await leaveRoom(sql, mara, room, id);
  expect(await can(mara, 'read')).toBe('NOT_FOUND');
  expect(await own(mara)).toMatchObject({ own: true, led: false });
  expect(await chooseLead(sql, mara, room, MARA)).toBe(true);
  expect([await can(mara, 'lead'), await inside()]).toEqual([MARA, [MARA, ALPHA, MANJA]]);
});

test('while nobody leads only the last lead takes it, because anybody else can only belong to the owner', async () => {
  await place(sql, FRIDA, { name: 'Frida', account: mara });
  await leaveRoom(sql, mara, room, MARA);
  for (const knowingly of [false, true]) expect(await chooseLead(sql, mara, room, FRIDA, knowingly)).toBe('OUTSIDE');
  // Without Fido there is still Mara, who has led last.
  await leaveRoom(sql, mara, room, FIDO);
  for (const id of [FRIDA, FIDO]) expect(await chooseLead(sql, mara, room, id, true)).toBe('OUTSIDE');
  expect([await leader(), await inside()]).toEqual([null, [ALPHA, MANJA]]);
  // She is sold: now it shows whoever it is, and the owner has to know.
  await sql.begin((tx) => removeSold(tx, MARA, mara));
  expect(await chooseLead(sql, mara, room, FRIDA)).toBe('REVEALS');
  expect(await inside()).toEqual([ALPHA, MANJA]);
  expect(await chooseLead(sql, mara, room, FRIDA, true)).toBe(true);
  // While somebody leads, one from outside may be a friend who came by a link.
  expect(await chooseLead(sql, mara, room, FIDO)).toBe(true);
  // Now he is the last one, and she is not any more.
  for (const id of [FIDO, FRIDA]) await leaveRoom(sql, mara, room, id);
  expect([await chooseLead(sql, mara, room, FRIDA), await chooseLead(sql, mara, room, FIDO)]).toEqual(['OUTSIDE', true]);
});

test('who has led last is still known when the log has nothing about it any more', async () => {
  await leaveRoom(sql, mara, room, MARA);
  await sql`update room_log set at = at - interval '13 months'`;
  await cleanUp(sql);
  expect(await sql`select from room_log`).toHaveLength(0);
  expect(await leadChoice(sql, mara, room)).toEqual({ characters: [{ id: MARA, name: 'Mara', inside: false, last: true }], reveals: false });
  expect([await chooseLead(sql, mara, room, FIDO, true), await chooseLead(sql, mara, room, MARA)]).toEqual(['OUTSIDE', true]);
});

test('the pages offer no character that would show whose the circle is, and warn when there is no other', async () => {
  await sql`delete from room`;
  await sql`delete from account`;
  const { clients, roomId } = await world.castRoom('friends');
  await world.app.loginAs(EMIL);
  await sql`delete from session where character_id = ${EMIL}`;
  await sql`update account set main_character_id = null where main_character_id = ${EMIL}`;
  await sql`update character set account_id = (select account_id from room where id = ${roomId}) where id = ${EMIL}`;
  const options = async (path: string) => {
    const form = (await page(clients.lead, path)).split(`/gruppen/${roomId}?/lead`)[1]?.split('</form>')[0] ?? '';
    return [...form.matchAll(/<option[^>]*value="(\d+)"[^>]*>([^<]*)/g)].map(([, id, name]) => [Number(id), name]);
  };
  // While somebody leads it is said who would join.
  expect(await options(`/gruppen/${roomId}`)).toEqual([[EMIL, 'Emil Testpilot (macht dann mit)']]);
  await post(clients.lead, '/gruppen?/leave', { room: roomId, character: String(MARA) });
  expect(await options('/gruppen')).toEqual([[MARA, expect.stringMatching(/ \(hat zuletzt geleitet\)$/)]]);
  expect(await page(clients.lead, '/gruppen')).not.toContain('womöglich, dass er zu dem gehört');

  const choose = async (fields: Record<string, string> = {}) => (await post(clients.lead, `/gruppen/${roomId}?/lead`, { character: String(EMIL), ...fields })).status;
  expect([await choose(), await choose({ knowingly: 'yes' })]).toEqual([409, 409]);
  expect(await page(clients.manager, `/gruppen/${roomId}`)).not.toContain('Emil');

  // Nobody knows any more who has led.
  await sql`update room set last_lead_id = null`;
  expect((await options('/gruppen')).map(([id]) => id).toSorted()).toEqual([MARA, EMIL].toSorted());
  expect(await page(clients.lead, '/gruppen')).toContain('womöglich, dass er zu dem gehört');
  expect([await choose(), await choose({ knowingly: 'yes' })]).toEqual([409, 303]);
}, 60_000);

test('whoever has an open offer when the leader goes does not learn of another character of the owner', async () => {
  await sql`delete from room`;
  await sql`delete from account`;
  const { clients, roomId } = await world.castRoom('friends');
  await sql`delete from session where character_id = ${FIDO}`;
  await sql`update account set main_character_id = null where main_character_id = ${FIDO}`;
  await sql`update character set account_id = (select account_id from room where id = ${roomId}) where id = ${FIDO}`;
  const path = `/gruppen/${roomId}`;
  await post(clients.lead, '/gruppen?/leave', { room: roomId, character: String(MARA) });
  // The offer to Alpha stays: without it every new leader would be the owner's.
  expect(await page(clients.member, '/gruppen')).toContain('Dir wird die Leitung');
  for (const one of ['/gruppen', path]) {
    const form = (await page(clients.lead, one)).split(`${path}?/lead`)[1]!.split('</form>')[0]!;
    expect([...form.matchAll(/<option[^>]*value="(\d+)"/g)].map(([, id]) => Number(id)), one).toEqual([MARA]);
  }
  const lead = (id: number, headers = {}) =>
    clients.lead.fetch(`${path}?/lead`, { method: 'POST', headers, body: new URLSearchParams({ character: String(id), knowingly: 'yes' }) });
  expect((await lead(FIDO)).status).toBe(409);
  expect(await (await lead(FIDO, { 'x-sveltekit-action': 'true', accept: 'application/json' })).text()).toContain('zuletzt geleitet hat');
  expect(await sql`select lead_character_id as lead from room where id = ${roomId}`).toEqual([{ lead: null }]);
  expect(await sql`select from room_log where kind = 'handed_over'`).toHaveLength(0);
  // She takes it back, and from there it goes on as always.
  expect([(await lead(MARA)).status, (await lead(FIDO)).status]).toEqual([303, 303]);
  expect(await sql`select lead_character_id as lead from room where id = ${roomId}`).toEqual([{ lead: FIDO }]);
}, 60_000);

test('after a ban the page says how many links are still open', async () => {
  await sql`delete from room`;
  await sql`delete from account`;
  const { clients, roomId } = await world.castRoom('friends');
  const owner = (await sql`select account_id as id from room where id = ${roomId}`)[0]!.id as string;
  await sql`delete from invitation`;
  const throwOut = async (id: number) => (await post(clients.lead, `/gruppen/${roomId}?/ban`, { character: String(id) })).text();
  await sql`insert into membership (room_id, character_id) select ${roomId}, id from character where id in (${GERO}, ${ALPHA}, ${MANJA}) on conflict do nothing`;
  expect(await throwOut(GERO)).not.toMatch(/noch .* offen/);
  await invite(sql, owner, roomId);
  expect(await throwOut(ALPHA)).toContain('Es ist noch eine Einladung offen. Wer den Link hat, kann mitmachen.');
  await invite(sql, owner, roomId);
  const text = await throwOut(MANJA);
  expect(text).toContain('Es sind noch 2 Einladungen offen. Wer einen Link hat, kann mitmachen.');
  expect(text).toContain('Wen du sperrst, der bleibt draußen, bis die Sperre aufgehoben wird.');
  // There is no weaker way out beside it.
  expect(text).not.toContain('?/remove');
}, 60_000);

test('a circle by an invitation to the whole corporation stands apart as that of a stranger, and can be hidden', async () => {
  await sql`delete from room`;
  await sql`delete from account`;
  const { clients, roomId } = await world.castRoom('friends');
  const groups = async (client = clients.reader) => (await client.fetch('/gruppen')).text();
  const send = async (action: string) => (await post(clients.reader, `/gruppen?/${action}`, { room: roomId })).status;
  const STRANGER = 'Das kann jeder Fremde tun. Die Kreise gehören nicht zu deiner Corp oder Allianz.';
  expect(await groups()).toContain(STRANGER);
  expect(await groups()).toContain('?/hideCircle');
  expect(await groups(clients.member)).not.toMatch(/Das kann jeder Fremde tun|hideCircle/);
  expect(await send('hideCircle')).toBe(200);
  // It still opens, and does not come back by that.
  expect((await clients.reader.fetch(`/gruppen/${roomId}`)).status).toBe(200);
  const hidden = await groups();
  expect(hidden).toContain('1 ausgeblendete Gruppe');
  expect(hidden).toContain('?/showCircle');
  expect(hidden).not.toMatch(/Das kann jeder Fremde tun|hideCircle/);
  expect(await send('showCircle')).toBe(200);
  // Known by now, so it stands with the others.
  const shown = await groups();
  expect(shown).toContain('?/hideCircle');
  expect(shown).toContain('Geheimer Raum');
  expect(shown).not.toMatch(/Das kann jeder Fremde tun|ausgeblendete/);
}, 60_000);

test('opening the page of such a circle is enough to know it', async () => {
  await sql`delete from room`;
  await sql`delete from account`;
  const { clients, roomId } = await world.castRoom('friends');
  const page = async (client = clients.reader) => (await client.fetch(`/gruppen/${roomId}`)).text();
  // The page itself says so as well, and not to those who have joined.
  expect(await page()).toContain('Das kann jeder Fremde tun. Der Kreis gehört nicht zu deiner Corp oder Allianz.');
  expect(await page(clients.member)).not.toContain('Das kann jeder Fremde tun');
  expect(await (await clients.reader.fetch('/gruppen')).text()).not.toContain('Das kann jeder Fremde tun');
}, 60_000);

test('choosing joins no 101st member', async () => {
  await leaveRoom(sql, mara, room, FIDO);
  await sql`insert into character (id, account_id, name, owner_hash) select id, ${gero}, 'x', 'o' from generate_series(91000001, 91000097) id`;
  await sql`insert into membership (room_id, character_id) select ${room}, id from character where id >= 91000001`;
  expect(await chooseLead(sql, mara, room, FIDO)).toBe('FULL');
  expect([await leader(), (await inside()).length]).toEqual([MARA, 100]);
});

test('a second own character is not marked as the one of the owner for anybody else, and changing the lead looks like handing it over', async () => {
  const members = await membersOf(sql, mara, room);
  const row = (id: number) => ({ ...members.find((one) => one.id === id)!, id: 0, name: '', appointments: [] });
  expect(row(FIDO)).toEqual(row(ALPHA));
  // What the manager reads and what whoever has a link reads, once for each way.
  const seen = async () => ({ log: (await readLog(sql, alpha, room)).acts.map(({ kind, actor, subject, role }) => ({ kind, actor, subject, role })), open: (await sql`select from invitation`).length, offered: (await sql`select offered_to as id from room where id = ${room}`)[0]!.id, circle: await own(alpha) });
  await invite(sql, mara, room);
  await offerCircle(sql, mara, room, MANJA);
  await chooseLead(sql, mara, room, FIDO);
  const chosen = await seen();
  expect(chosen).toMatchObject({ log: [{ kind: 'handed_over', actor: 'Mara', subject: 'Fido' }, {}, {}, {}], open: 0, offered: null });

  await sql`delete from room`;
  await sql`update character set account_id = ${gero} where id = ${FIDO}`;
  room = idOf(await createCircle(sql, mara, 'Geheimer Kreis', MARA));
  for (const id of [FIDO, ALPHA, MANJA]) await sql`insert into membership (room_id, character_id) values (${room}, ${id})`;
  await appoint(sql, mara, room, ALPHA, 'manager');
  await appoint(sql, mara, room, MANJA, 'fc');
  await invite(sql, mara, room);
  await offerCircle(sql, mara, room, FIDO);
  await answerOffer(sql, gero, room, true);
  const handed = await seen();
  expect({ ...handed, circle: { ...handed.circle!, id: '' } }).toEqual({ ...chosen, circle: { ...chosen.circle!, id: '' } });
});

test('only a member gets the offer, and only accepting moves the leadership', async () => {
  expect(await offerCircle(sql, mara, room, GERO)).toBe('NO_MEMBER');
  // That is what choosing is for.
  expect(await offerCircle(sql, mara, room, FIDO)).toBe('NO_MEMBER');
  expect(await offerCircle(sql, mara, room, MANJA)).toBe(true);
  expect(await can(mara, 'lead')).toBe(MARA);
  expect([(await own(mara))!.offered, (await own(manja))!.offered, (await own(alpha))!.offered]).toEqual([{ id: MANJA, name: 'Manja', mine: false }, { id: MANJA, name: 'Manja', mine: true }, null]);
  // Nobody else answers for her.
  for (const account of [alpha, mara, gero]) expect(await answerOffer(sql, account, room, true)).toBe('NOT_FOUND');
  expect(await answerOffer(sql, manja, room, false)).toBe(true);
  expect([await owner(), (await own(mara))!.offered]).toEqual([mara, null]);
  expect(await answerOffer(sql, manja, room, true)).toBe('NOT_FOUND');

  await offerCircle(sql, mara, room, MANJA);
  await offerCircle(sql, mara, room, null);
  expect(await answerOffer(sql, manja, room, true)).toBe('NOT_FOUND');

  await offerCircle(sql, mara, room, MANJA);
  expect(await answerOffer(sql, manja, room, true)).toBe(true);
  expect([await owner(), await leader(), await can(manja, 'lead'), await can(mara, 'lead'), await inside()]).toEqual([manja, MANJA, MANJA, 'FORBIDDEN', [MARA, ALPHA, FIDO, MANJA]]);
  expect(await chooseLead(sql, mara, room, MARA)).toBe('NOT_FOUND');
  // The account of the one before takes nothing along any more.
  await deleteAccount(sql, mara);
  expect(await inside()).toEqual([ALPHA, MANJA]);
});

test('an offer ends with the membership', async () => {
  for (const end of [() => leaveRoom(sql, alpha, room, ALPHA), () => throwOut(mara, ALPHA)]) {
    await offerCircle(sql, mara, room, ALPHA);
    await end();
    expect(await sql`select offered_to from room where id = ${room}`).toEqual([{ offered_to: null }]);
    await liftBan(sql, mara, room, { kind: 'character', id: ALPHA });
    await sql`insert into membership (room_id, character_id) values (${room}, ${ALPHA})`;
    expect(await answerOffer(sql, alpha, room, true)).toBe('NOT_FOUND');
  }
});

test('an offer to an account with 10 circles is refused to that one only', async () => {
  for (let i = 0; i < 9; i++) await createCircle(sql, alpha, `Kreis ${i}`, ALPHA);
  // The one who offers does not learn how many circles somebody else has.
  expect(await offerCircle(sql, mara, room, ALPHA)).toBe(true);
  const both = await Promise.all([createCircle(sql, alpha, 'Der zehnte', ALPHA), answerOffer(sql, alpha, room, true)]);
  expect(both.filter((one) => one === 'FULL')).toHaveLength(1);
  expect(await sql`select from room where account_id = ${alpha}`).toHaveLength(10);
});

test('handing over against deleting the account: the circle is with one of them or gone', async () => {
  for (let i = 0; i < 10; i++) {
    await offerCircle(sql, mara, room, ALPHA);
    const [answer] = await Promise.all([answerOffer(sql, alpha, room, true), deleteAccount(sql, mara)]);
    expect((await sql`select account_id as id from room where id = ${room}`).map(({ id }) => id)).toEqual(answer === true ? [alpha] : []);
    if (answer !== true) expect(answer).toBe('NOT_FOUND');
    await sql`delete from room`;
    mara = await place(sql, MARA, { name: 'Mara' });
    room = idOf(await createCircle(sql, mara, 'Geheimer Kreis', MARA));
    await sql`insert into membership (room_id, character_id) values (${room}, ${ALPHA})`;
  }
}, 30_000);

test('deleting the circle against deleting the account of a member ends without an error', async () => {
  for (let i = 0; i < 10; i++) {
    const both = await Promise.all([deleteCircle(sql, mara, room), deleteAccount(sql, alpha)]);
    expect(both[0]).toBe(true);
    alpha = await place(sql, ALPHA, { name: 'Alpha' });
    room = idOf(await createCircle(sql, mara, 'Geheimer Kreis', MARA));
    await sql`insert into membership (room_id, character_id) values (${room}, ${ALPHA})`;
  }
}, 30_000);

test('deleting the circle takes the members before the room, like everybody else', async () => {
  let deleting: Promise<unknown> | undefined;
  await sql.begin(async (tx) => {
    // What the deletion of an account does.
    await tx`select from character where id = ${ALPHA} for update`;
    deleting = deleteCircle(sql, mara, room);
    await vi.waitFor(async () => expect((await sql`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length).toBe(1));
    await tx`select from room where id = ${room} for no key update nowait`;
  });
  expect(await deleting).toBe(true);
});

test('leaving, joining and deleting at once end without an error', async () => {
  for (let i = 0; i < 10; i++) {
    const { token } = (await invite(sql, mara, room)) as { token: string };
    await offerCircle(sql, mara, room, ALPHA);
    const [joined] = await Promise.all([acceptInvitation(sql, gero, token, GERO), leaveRoom(sql, alpha, room, ALPHA), deleteCircle(sql, mara, room)]);
    expect([null, room]).toContain(joined === null ? null : idOf(joined));
    expect(await sql`select from room`).toHaveLength(0);
    room = idOf(await createCircle(sql, mara, 'Geheimer Kreis', MARA));
    await sql`insert into membership (room_id, character_id) values (${room}, ${ALPHA})`;
  }
}, 30_000);

test('deleting ends everything in it, and its members are told', async () => {
  await invite(sql, mara, room);
  expect(await deleteCircle(sql, mara, room)).toBe(true);
  for (const table of ['room', 'membership', 'appointment', 'invitation', 'room_log']) expect(await sql`select from ${sql(table)}`, table).toHaveLength(0);
  expect([(await endedOf(sql, alpha)).length, (await endedOf(sql, mara)).length]).toEqual([1, 0]);
  expect(await can(alpha, 'read')).toBe('NOT_FOUND');
});

test('deleting the account deletes its circles and leaves a corporation and the circles of others', async () => {
  const other = idOf(await createCircle(sql, alpha, 'Von Alpha', ALPHA));
  await sql`insert into membership (room_id, character_id) values (${other}, ${MARA})`;
  const [{ id: corporation }] = (await sql`insert into room (kind, eve_id, name) values ('corporation', 98000001, 'Nacht') returning id`) as unknown as [{ id: string }];
  await sql`insert into membership (room_id, character_id) values (${corporation}, ${MARA})`;
  await invite(sql, mara, room);
  // Also one that nobody leads and she is not in.
  await leaveRoom(sql, mara, room, MARA);
  await leaveRoom(sql, mara, room, FIDO);
  await deleteAccount(sql, mara);
  expect((await sql`select id from room order by name`).map(({ id }) => id)).toEqual([corporation, other]);
  expect([await inside(other), await inside(corporation), await sql`select from invitation`]).toMatchObject([[ALPHA], [], []]);
});

test('when the account goes, the members of its circles are told as if a button had deleted them', async () => {
  const second = idOf(await createCircle(sql, mara, 'Zweiter', MARA));
  await sql`insert into membership (room_id, character_id) values (${second}, ${ALPHA})`;
  const others = idOf(await createCircle(sql, alpha, 'Von Alpha', ALPHA));
  await sql`insert into membership (room_id, character_id) values (${others}, ${MARA}), (${others}, ${MANJA})`;
  await deleteAccount(sql, mara);
  const told = async (account: string) => (await endedOf(sql, account)).map(({ kind, name, character }) => [kind, name, character]).toSorted();
  expect(await told(alpha)).toEqual([['friends', 'Geheimer Kreis', 'Alpha'], ['friends', 'Zweiter', 'Alpha']]);
  expect([await told(manja), await told(gero)]).toEqual([[['friends', 'Geheimer Kreis', 'Manja']], []]);
});

test('a member that goes at the same moment takes the note of nobody else along', async () => {
  let deleting: Promise<unknown> | undefined;
  await sql.begin(async (tx) => {
    await tx`select from character where id = ${ALPHA} for update`;
    deleting = deleteAccount(sql, mara);
    // The account is gone, and the notes wait.
    await vi.waitFor(async () => expect(await sql`select from account where id = ${mara}`).toHaveLength(0));
    await vi.waitFor(async () => expect((await sql`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length).toBe(1));
    await tx`delete from character where id = ${ALPHA}`;
  });
  expect(await deleting).toMatchObject({ deleted: true });
  expect((await sql`select character_id as id from room_ended`).map(({ id }) => id)).toEqual([MANJA]);
});

test('deleting an account takes its characters by id, like whoever writes notes', async () => {
  // By name the other way round.
  await place(sql, FRIDA, { name: 'Aaa', account: alpha });
  const [first, second] = [ALPHA, FRIDA].toSorted((a, b) => a - b) as [number, number];
  await sql`update character set name = 'Zzz' where id = ${first}`;
  let deleting: Promise<unknown> | undefined;
  await sql.begin(async (tx) => {
    await tx`select from character where id = ${first} for key share`;
    deleting = deleteAccount(sql, alpha);
    await vi.waitFor(async () => expect((await sql`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length).toBe(1));
    await tx`select from character where id = ${second} for key share nowait`;
  });
  expect(await deleting).toMatchObject({ deleted: true });
});

test('two owners in the circles of each other delete at once without an error', async () => {
  for (let i = 0; i < 10; i++) {
    const other = idOf(await createCircle(sql, alpha, 'Von Alpha', ALPHA));
    await sql`insert into membership (room_id, character_id) values (${other}, ${MARA}), (${other}, ${MANJA})`;
    const both = await Promise.all([deleteAccount(sql, mara), deleteAccount(sql, alpha)]);
    expect(both.map(({ deleted }) => deleted)).toEqual([true, true]);
    expect((await endedOf(sql, manja)).map(({ name }) => name).toSorted()).toEqual(['Geheimer Kreis', 'Von Alpha']);
    await sql`delete from room_ended`;
    mara = await place(sql, MARA, { name: 'Mara' });
    alpha = await place(sql, ALPHA, { name: 'Alpha' });
    room = idOf(await createCircle(sql, mara, 'Geheimer Kreis', MARA));
    for (const id of [ALPHA, MANJA]) await sql`insert into membership (room_id, character_id) values (${room}, ${id})`;
  }
}, 30_000);

test('notes that fail leave the account deleted, and the log says nothing about others', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await sql`alter table room_ended add constraint broken check (false) not valid`;
  try {
    expect(await deleteAccount(sql, mara)).toMatchObject({ deleted: true });
    const lines = warned.mock.calls.flat().filter((line) => String(line).includes('room notes failed'));
    expect(lines).toHaveLength(1);
    for (const secret of ['Geheimer', 'Alpha', String(ALPHA), room, mara]) expect(lines[0]).not.toContain(secret);
  } finally {
    await sql`alter table room_ended drop constraint broken`;
    warned.mockRestore();
  }
  expect(await sql`select from account where id = ${mara}`).toHaveLength(0);
});

test('90 days without a visit: the membership stays, both consents are off, and expired invitations go', async () => {
  await sql`update membership set share_fly = true, share_ready = true`;
  await sql`insert into invitation (room_id, token_hash, expires_at) values (${room}, 'alt', now() - interval '1 minute'), (${room}, 'neu', now() + interval '1 minute')`;
  await sql`update account set last_visit_at = now() - interval '91 days' where id = ${alpha}`;
  expect(await cleanUp(sql)).toMatchObject({ failed: 0 });
  expect(await sql`select share_fly, share_ready from membership where character_id = ${ALPHA}`).toEqual([{ share_fly: false, share_ready: false }]);
  expect([await can(alpha, 'manager'), await leader(), (await sql`select from invitation`).length]).toEqual([ALPHA, MARA, 1]);
  // An owner with nothing but the circle.
  await sql`update account set last_visit_at = now() - interval '91 days' where id = ${mara}`;
  await sql`update membership set share_fly = false, share_ready = false`;
  await cleanUp(sql);
  expect(await leader()).toBeNull();
  expect(await cleanUp(sql)).toMatchObject({ inactive: 0, failed: 0 });
});

test('ending the grant or switching everything off takes no circle away', async () => {
  await switchGroup(sql, mara, MARA, 'corporation', false);
  await endGrant(sql, mara, MARA);
  expect(await can(mara, 'lead')).toBe(MARA);
});

test('the export has the own circles and open invitations, without a token and without others', async () => {
  const { token } = (await invite(sql, mara, room)) as { token: string };
  await offerCircle(sql, mara, room, ALPHA);
  const text = await new Response(await exportAccount(sql, mara)).text();
  expect(JSON.parse(text).circles).toMatchObject([{ id: room, name: 'Geheimer Kreis', leadCharacterId: MARA, offered: true, invitations: [{ createdAt: expect.any(String), expiresAt: expect.any(String) }] }]);
  const { hashToken } = await import('../../src/lib/server/auth/sessions.ts');
  for (const secret of [token, hashToken(token).toString('hex'), hashToken(token).toString('base64'), 'Alpha', String(ALPHA), 'Manja']) expect(text).not.toContain(secret);
  expect(JSON.parse(await new Response(await exportAccount(sql, alpha)).text()).circles).toEqual([]);
});

const page = async (client: Client, path: string) => (await client.fetch(path)).text();

test('the pages say to each what concerns that one', async () => {
  await sql`delete from room`;
  await sql`delete from account`;
  const [lead, member] = [await world.app.loginAs(EMIL), await world.app.loginAs(FRIDA)];
  for (const name of ['', ' ', 'x'.repeat(101), '\u202e']) expect((await post(lead, '/gruppen?/create', { name, character: String(EMIL) })).status, name).toBe(400);
  const made = await post(lead, '/gruppen?/create', { name: ' <b>Ru\u202ende</b> ', character: String(EMIL) });
  const path = made.headers.get('location')!;
  room = path.split('/').at(-1)!;
  expect(await sql`select name from room`).toEqual([{ name: '<b>Runde</b>' }]);
  await sql`insert into membership (room_id, character_id) values (${room}, ${FRIDA})`;
  const own = await page(lead, path);
  for (const part of ['&lt;b>Runde&lt;/b>', '?/invite', '?/ban', '?/rename', '?/offer', '?/delete']) expect(own, part).toContain(part);
  const other = await page(member, path);
  for (const part of ['?/invite', '?/ban', '?/rename', '?/offer', '?/delete', '?/lead', 'Emil Testpilot']) expect(other, part).not.toContain(part);

  // Handing over by the page.
  expect((await post(lead, `${path}?/offer`, { character: String(FRIDA) })).status).toBe(200);
  expect(await page(member, '/gruppen')).toContain('Dir wird die Leitung');
  expect((await post(member, `${path}?/answer`, { accept: 'yes' })).status).toBe(200);
  expect(await page(member, path)).toContain('?/invite');
  expect(await page(lead, path)).not.toContain('?/invite');

  // Nobody leads.
  expect((await post(member, '/gruppen?/leave', { room, character: String(FRIDA) })).status).toBe(200);
  expect(await page(member, '/gruppen')).toContain('Wähle, mit welchem Charakter du leitest');
  const without = await page(lead, path);
  expect(without).toContain('Zurzeit leitet niemand');
  expect(without).not.toContain('Wähle, mit welchem');
  expect(await page(lead, '/gruppen')).not.toContain('Wähle, mit welchem');
  expect(await page(member, '/konto')).toContain('&lt;b>Runde&lt;/b>');
  expect(await page(lead, '/konto')).not.toContain('Runde');
  expect((await post(member, `${path}?/lead`, { character: String(FRIDA) })).status).toBe(303);

  // Gone, and nothing says that it ever was.
  expect((await post(member, `${path}?/delete`)).status).toBe(303);
  const [gone, never] = [await lead.fetch(path), await lead.fetch('/gruppen/00000000-0000-4000-8000-000000000000')];
  const plain = (text: string) => text.replaceAll(room, '').replaceAll('00000000-0000-4000-8000-000000000000', '').replaceAll(/nonce[-"=\w+/]*|__sveltekit_\w+/g, '');
  expect([gone.status, plain(await gone.text())]).toEqual([404, plain(await never.text())]);
}, 60_000);
