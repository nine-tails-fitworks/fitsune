// Links into a circle of friends: once, for 7 days, and only for who decides to join.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Sql } from '../../src/lib/server/db.ts';
import { ban } from '../../src/lib/server/rooms/bans.ts';
import { chooseLead, createCircle, deleteCircle } from '../../src/lib/server/rooms/circles.ts';
import { acceptInvitation, invitationsOf, invite, MAX_OPEN, openInvitation, withdrawInvitation } from '../../src/lib/server/rooms/invitations.ts';
import { leaveRoom } from '../../src/lib/server/rooms/rooms.ts';
import { contents } from './database.ts';
import type { Client } from './harness.ts';
import { ALPHA, EMIL, FIDO, FRIDA, GERO, MANJA, MARA, place, post, startRooms, type RoomWorld } from './room-cast.ts';

let world: RoomWorld;
let sql: Sql;
let [mara, alpha, room] = ['', '', ''];
beforeAll(async () => {
  world = await startRooms();
  sql = world.sql;
}, 120_000);
afterAll(() => world?.stop());
beforeEach(async () => {
  await world.reset();
  [mara, alpha] = [await place(sql, MARA, { name: 'Mara' }), await place(sql, ALPHA, { name: 'Alpha' })];
  room = ((await createCircle(sql, mara, 'Geheimer Kreis', MARA)) as { roomId: string }).roomId;
});

const link = async (account = mara) => ((await invite(sql, account, room)) as { token: string }).token;
const inside = async () => (await sql`select character_id from membership where room_id = ${room} order by 1`).map((row) => row.character_id);
const nobodyKnows = 'A'.repeat(43);

test('an invitation works once, for one character', async () => {
  const token = await link();
  expect(token).toMatch(/^[\w-]{43}$/);
  expect(await openInvitation(sql, alpha, token)).toEqual({ circle: 'Geheimer Kreis', by: 'Mara', banned: [] });
  expect(await inside()).toEqual([MARA]);
  expect(await acceptInvitation(sql, alpha, token, ALPHA)).toEqual({ roomId: room });
  expect(await inside()).toEqual([MARA, ALPHA]);
  expect(await openInvitation(sql, alpha, token)).toBeNull();
  const fido = await place(sql, FIDO);
  expect(await acceptInvitation(sql, fido, token, FIDO)).toBeNull();
  expect(await inside()).toEqual([MARA, ALPHA]);
});

test('two accept at once, one joins', async () => {
  const fido = await place(sql, FIDO);
  for (let i = 0; i < 10; i++) {
    const token = await link();
    const both = await Promise.all([acceptInvitation(sql, alpha, token, ALPHA), acceptInvitation(sql, fido, token, FIDO)]);
    expect(both.filter((one) => one !== null)).toEqual([{ roomId: room }]);
    expect(await inside()).toHaveLength(2);
    await sql`delete from membership where character_id <> ${MARA}`;
  }
  // Also two characters of the same player.
  await place(sql, MANJA, { account: alpha });
  const token = await link();
  const both = await Promise.all([acceptInvitation(sql, alpha, token, ALPHA), acceptInvitation(sql, alpha, token, MANJA)]);
  expect(both.filter((one) => one !== null)).toHaveLength(1);
});

test('nobody accepts with a character of others, and one that is in it already uses nothing up', async () => {
  const token = await link();
  expect(await acceptInvitation(sql, alpha, token, MARA)).toBe('NO_CHARACTER');
  expect(await acceptInvitation(sql, alpha, token, 5)).toBe('NO_CHARACTER');
  expect(await acceptInvitation(sql, mara, token, MARA)).toBe('MEMBER');
  expect(await openInvitation(sql, alpha, token)).not.toBeNull();
});

test('the 101st member is refused and the invitation stays valid', async () => {
  await sql`insert into character (id, account_id, name, owner_hash) select id, ${mara}, 'x', 'o' from generate_series(91000001, 91000099) id`;
  await sql`insert into membership (room_id, character_id) select ${room}, id from character where id between 91000001 and 91000098`;
  const [one, two] = [await link(), await link()];
  const fido = await place(sql, FIDO);
  // Two for the last place.
  const both = await Promise.all([acceptInvitation(sql, alpha, one, ALPHA), acceptInvitation(sql, fido, two, FIDO)]);
  expect(both.toSorted((a) => (a === 'FULL' ? 1 : -1))).toEqual([{ roomId: room }, 'FULL']);
  expect(await inside()).toHaveLength(100);
  expect(await sql`select from invitation`).toHaveLength(1);
  await leaveRoom(sql, mara, room, 91000001);
  const [token, account, id] = both[0] === 'FULL' ? [one, alpha, ALPHA] as const : [two, fido, FIDO] as const;
  expect(await acceptInvitation(sql, account, token, id)).toEqual({ roomId: room });
});

test('only the lead invites and withdraws, and only in a circle of friends', async () => {
  await sql`insert into membership (room_id, character_id) values (${room}, ${ALPHA})`;
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${ALPHA}, 'fc'), (${room}, ${ALPHA}, 'manager')`;
  const gero = await place(sql, GERO);
  expect([await invite(sql, alpha, room), await invite(sql, gero, room)]).toEqual(['FORBIDDEN', 'NOT_FOUND']);
  await link();
  expect([(await invitationsOf(sql, mara, room)).length, (await invitationsOf(sql, alpha, room)).length]).toEqual([1, 0]);
  const [{ id }] = (await sql`select id from invitation`) as unknown as [{ id: string }];
  expect([await withdrawInvitation(sql, alpha, room, id), await withdrawInvitation(sql, gero, room, id)]).toEqual(['FORBIDDEN', 'NOT_FOUND']);
  // That of another circle.
  const { roomId: other } = (await createCircle(sql, alpha, 'Anderer', ALPHA)) as { roomId: string };
  expect(await withdrawInvitation(sql, alpha, other, id)).toBe('UNKNOWN');
  expect(await sql`select from invitation`).toHaveLength(1);
  expect(await withdrawInvitation(sql, mara, room, id)).toBe(true);
  expect(await sql`select from invitation`).toHaveLength(0);

  // Who leads a corporation has nothing to invite into it.
  await sql`insert into eve_group (kind, eve_id, name, ticker, ceo_id, checked_at) values ('corporation', 98000001, 'Nacht', 'N', ${MARA}, now())`;
  const [corporation] = await sql`insert into room (kind, eve_id, name) values ('corporation', 98000001, 'Nacht') returning id`;
  await sql`insert into membership (room_id, character_id) values (${corporation!.id}, ${MARA})`;
  expect(await invite(sql, mara, corporation!.id as string)).toBe('NOT_FOUND');
});

test('at most 20 are open, 20 a day are new, and a refused one costs nothing', async () => {
  const { roomId: second } = (await createCircle(sql, mara, 'Zweiter', MARA)) as { roomId: string };
  await sql`insert into invitation (room_id, token_hash, expires_at) select ${room}, sha256(n::text::bytea), now() + interval '1 day' from generate_series(1, ${MAX_OPEN}) n`;
  for (let i = 0; i < 25; i++) expect(await invite(sql, mara, room)).toBe('FULL');
  // For the last place of all only one is made.
  await sql`delete from invitation where token_hash = sha256('1')`;
  let racing: ReturnType<typeof invite>[] = [];
  await sql.begin(async (tx) => {
    // All have looked for a place, or wait to look, before the first one can write.
    await tx`lock table invitation in share mode`;
    racing = Array.from({ length: 3 }, () => invite(sql, mara, room));
    await vi.waitFor(async () => expect(await sql`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).toHaveLength(3), { timeout: 3000 });
  });
  expect((await Promise.all(racing)).filter((one) => one !== 'FULL')).toHaveLength(1);
  // What has expired takes no place.
  await sql`update invitation set expires_at = now() - interval '1 second'`;
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => invite(sql, mara, i % 2 ? room : second)));
  expect(results.filter((one) => one === 'TOO_MANY')).toHaveLength(1);
  expect(results.filter((one) => typeof one === 'object')).toHaveLength(19);
  // Another player is not concerned.
  const { roomId: own } = (await createCircle(sql, alpha, 'Eigener', ALPHA)) as { roomId: string };
  expect(await invite(sql, alpha, own)).toMatchObject({ token: expect.any(String) });
});

test('while nobody leads no invitation works, and a new lead starts without any', async () => {
  const token = await link();
  await leaveRoom(sql, mara, room, MARA);
  expect([await openInvitation(sql, alpha, token), await acceptInvitation(sql, alpha, token, ALPHA)]).toEqual([null, null]);
  await chooseLead(sql, mara, room, MARA);
  expect([await openInvitation(sql, alpha, token), await acceptInvitation(sql, alpha, token, ALPHA)]).toEqual([null, null]);
  expect(await inside()).toEqual([MARA]);
});

test('who was banned does not come back with the link that brought him in', async () => {
  const token = await link();
  await acceptInvitation(sql, alpha, token, ALPHA);
  await ban(sql, mara, room, { kind: 'character', id: ALPHA, name: 'Alpha' });
  expect(await acceptInvitation(sql, alpha, token, ALPHA)).toBeNull();
});

const open = async (client: Client, token: string) => {
  const response = await client.fetch(`/einladung/${token}`);
  return { status: response.status, headers: response.headers, text: await response.text() };
};
const plain = (text: string, token: string) => text.replaceAll(token, '').replaceAll(/nonce[-"=\w+/]*|__sveltekit_\w+/g, '');

test('used, withdrawn, expired and unknown give the same 404 without the name of the circle', async () => {
  const client = await world.app.loginAs(EMIL);
  const [used, withdrawn, expired, deleted] = [await link(), await link(), await link(), await link()];
  await acceptInvitation(sql, alpha, used, ALPHA);
  const { hashToken } = await import('../../src/lib/server/auth/sessions.ts');
  await sql`delete from invitation where token_hash = ${hashToken(withdrawn)}`;
  await sql`update invitation set expires_at = now() where token_hash = ${hashToken(expired)}`;
  expect((await open(client, deleted)).status).toBe(200);
  const unknown = await open(client, nobodyKnows);
  expect(unknown.status).toBe(404);
  expect(unknown.text).toContain('Diese Einladung gilt nicht mehr.');
  // While the circle is still there, and one after it is gone.
  for (const token of [used, withdrawn, expired, null, deleted, 'kurz', `${nobodyKnows}A`, 'ü'.repeat(43)]) {
    if (token === null) {
      await deleteCircle(sql, mara, room);
      continue;
    }
    const answer = await open(client, encodeURIComponent(token));
    expect([answer.status, plain(answer.text, encodeURIComponent(token))], token).toEqual([404, plain(unknown.text, nobodyKnows)]);
    expect((await post(client, `/einladung/${encodeURIComponent(token)}?/accept`, { character: String(EMIL) })).status).toBe(404);
  }
  expect(await sql`select from membership where character_id = ${EMIL}`).toHaveLength(0);
});

test('without a login the page asks to log in and open the link again, and names no circle', async () => {
  const guest = world.app.client();
  const token = await link();
  const [valid, unknown] = [await open(guest, token), await open(guest, nobodyKnows)];
  expect(valid.status).toBe(200);
  expect(valid.text).toContain('öffne den Link danach noch einmal');
  for (const name of ['Geheimer Kreis', 'Mara']) expect(valid.text).not.toContain(name);
  // Not even whether it is one.
  expect(plain(valid.text, token)).toBe(plain(unknown.text, nobodyKnows));
  expect((await post(guest, `/einladung/${token}?/accept`, { character: String(ALPHA) })).status).toBe(303);
  expect(await inside()).toEqual([MARA]);
});

test('opening alone joins nobody and uses nothing up, and says what others will see', async () => {
  const client = await world.app.loginAs(EMIL);
  const [{ id: account }] = (await sql`select account_id as id from character where id = ${EMIL}`) as unknown as [{ id: string }];
  await place(sql, FRIDA, { account, name: 'Frida Testpilot' });
  await sql`insert into membership (room_id, character_id) values (${room}, ${ALPHA})`;
  const token = await link();
  const before = await contents(sql);
  for (let i = 0; i < 2; i++) {
    const { status, text } = await open(client, token);
    expect(status).toBe(200);
    for (const part of ['Geheimer Kreis', 'Mara', 'Mit Emil Testpilot mitmachen', 'Mit Frida Testpilot mitmachen', 'Machst du mit, sehen']) expect(text).toContain(part);
    // Nobody else in it, nor how many there are.
    expect(text).not.toContain('Alpha');
    expect(text).not.toMatch(/Mitglieder \(|\b2 Mitglieder/);
  }
  const after = await contents(sql);
  for (const table of ['membership', 'invitation', 'room', 'room_log']) expect(after[table], table).toEqual(before[table]);
  const answer = await post(client, `/einladung/${token}?/accept`, { character: String(FRIDA) });
  expect([answer.status, answer.headers.get('location')]).toEqual([303, `/gruppen/${room}`]);
  expect(await inside()).toEqual([MARA, ALPHA, FRIDA]);
});

test('the token is in no log and no referrer to another host, and the page is no-store and noindex', async () => {
  const client = await world.app.loginAs(EMIL);
  const token = await link();
  for (const one of [client, world.app.client()]) {
    const { headers } = await open(one, token);
    expect(headers.get('cache-control')).toContain('no-store');
    expect(headers.get('x-robots-tag')).toBe('noindex');
    expect(headers.get('referrer-policy')).toBe('same-origin');
  }
  await post(client, `/einladung/${token}?/accept`, { character: '7' });
  await open(client, nobodyKnows);
  // An error in the middle of it.
  await sql`alter table invitation rename to gone`;
  try {
    expect((await open(client, token)).status).toBe(500);
  } finally {
    await sql`alter table gone rename to invitation`;
  }
  const logs = world.app.stdout() + world.app.stderr();
  expect(logs).toContain('request failed');
  for (const secret of [token, nobodyKnows, room, 'Geheimer Kreis']) expect(logs).not.toContain(secret);
  // Nor in the database.
  expect(JSON.stringify(await contents(sql))).not.toContain(token);
});

test('30 openings in 10 minutes from one address', async () => {
  const client = await world.app.loginAs(EMIL);
  const statuses = [];
  for (let i = 0; i < 31; i++) statuses.push((await open(client, nobodyKnows)).status);
  expect(statuses).toEqual([...Array(30).fill(404), 429]);
  // Accepting is trying as well.
  expect((await post(client, `/einladung/${await link()}?/accept`, { character: String(EMIL) })).status).toBe(429);
  expect((await open(world.app.client(), nobodyKnows)).status).toBe(200);
});

test('asking for the head only is counted as well', async () => {
  const client = await world.app.loginAs(EMIL);
  const statuses = [];
  for (let i = 0; i < 31; i++) statuses.push((await client.fetch(`/einladung/${nobodyKnows}`, { method: 'HEAD' })).status);
  expect(statuses).toEqual([...Array(30).fill(404), 429]);
});

test('the link is shown once to who has made it, and says that it works on this computer only', async () => {
  const client = await world.app.loginAs(EMIL);
  const made = await post(client, '/gruppen?/create', { name: 'Runde', character: String(EMIL) });
  expect(made.status).toBe(303);
  const path = made.headers.get('location')!;
  const answer = await (await post(client, `${path}?/invite`)).text();
  const token = /\/einladung\/([\w-]{43})/.exec(answer)![1]!;
  expect(answer).toContain('nur auf diesem Rechner');
  expect(answer).toMatch(/einmal .*7 Tage/s);
  expect(await (await client.fetch(path)).text()).not.toContain('/einladung/');
  expect((await open(client, token)).text).toContain('nur auf diesem Rechner');
});
