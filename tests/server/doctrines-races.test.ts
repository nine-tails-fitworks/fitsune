// Two things at once, each in both orders, over two connections, like rooms-races.test.ts.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { deleteAccount } from '../../src/lib/server/account.ts';
import type { Query, Sql } from '../../src/lib/server/db.ts';
import { copyTo, createDoctrine, getDoctrine, remove, restore, saveDraft, type DraftInput } from '../../src/lib/server/doctrines/store.ts';
import { publish } from '../../src/lib/server/doctrines/versions.ts';
import { leaveRoom } from '../../src/lib/server/rooms/rooms.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { extraPilots, FIDO, FREYA, MANJA, MARA, place, placeGroups, placeRoom, settings } from './room-cast.ts';

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let [mara, manja, fido, room, doctrine] = ['', '', '', '', ''];
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  eve.characters.push(...extraPilots());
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
  [mara, manja, fido] = [await place(sql, MARA), await place(sql, MANJA), await place(sql, FIDO)];
  room = await placeRoom(sql, 'corporation', [MARA, MANJA, FIDO]);
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${FIDO}, 'fc'), (${room}, ${MANJA}, 'manager')`;
  doctrine = await created();
});

/** With one fit, as a draft. */
async function created(name = 'Alt'): Promise<string> {
  const made = await createDoctrine(sql, fido, room, name);
  if (typeof made === 'string') throw new Error(made);
  const [version] = await sql`select id from doctrine_version where doctrine_id = ${made.id}`;
  await sql`insert into doctrine_position (version_id, place, role, count, required) values (${version!.id}, 1, 'other', 1, true)`;
  await sql`insert into doctrine_fit (version_id, position, place, key, name, ship_type_id, esf) values (${version!.id}, 1, 1, gen_random_uuid(), 'Fit', 587, ${'%esf/1\nRifter "Fit"\n'})`;
  return made.id;
}

const waiting = async () =>
  (await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n;
const LOGS = (tx: Query) => tx`lock table room_log in exclusive mode`;
const VERSIONS = (tx: Query) => tx`lock table doctrine_version in exclusive mode`;
/** `first` holds all its locks and stops before a write to what `hold` holds, when `second` starts, and goes on once `second` waits too. */
async function oneThenOther<A, B>(first: () => Promise<A>, second: () => Promise<B>, hold: (tx: Query) => Promise<unknown>): Promise<[A, B]> {
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  const { promise: ready, resolve: locked } = Promise.withResolvers<void>();
  const holding = sql.begin(async (tx) => {
    await hold(tx);
    locked();
    await held;
  });
  await ready;
  const a = first();
  try {
    await vi.waitFor(async () => expect(await waiting()).toBe(1), { timeout: 3000, interval: 20 });
    const b = second();
    await vi.waitFor(async () => expect(await waiting()).toBe(2), { timeout: 3000, interval: 20 });
    release();
    await holding;
    return await Promise.all([a, b]);
  } finally {
    release();
  }
}

const seen = async () => (await getDoctrine(sql, mara, doctrine, 'draft'))!;
/** Each writes the revision the player has seen. */
const saving = async (account = fido, name = 'Neu') => {
  const { revision, note, positions } = await seen();
  const draft: DraftInput = { name, note, positions };
  return () => saveDraft(sql, account, doctrine, draft, revision);
};
const publishing = async (account = manja, id = doctrine) => {
  const { revision } = (await getDoctrine(sql, mara, id, 'draft'))!;
  return () => publish(sql, account, id, revision, '');
};
const rows = async () => (await sql`select number, name from doctrine_version where doctrine_id = ${doctrine} order by number nulls last`).map((row) => ({ ...row }));

test('leaving against saving', async () => {
  const leave = () => leaveRoom(sql, fido, room, FIDO);
  expect(await oneThenOther(await saving(), leave, VERSIONS)).toEqual([{ revision: 3 }, true]);
  expect(await rows()).toEqual([{ number: null, name: 'Neu' }]);
  await sql`insert into membership (room_id, character_id) values (${room}, ${FIDO})`;
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${FIDO}, 'fc')`;
  expect(await oneThenOther(leave, await saving(fido, 'Zu spät'), LOGS)).toEqual([true, 'FORBIDDEN']);
  expect(await rows()).toEqual([{ number: null, name: 'Neu' }]);
});

test('leaving against publishing', async () => {
  const leave = () => leaveRoom(sql, manja, room, MANJA);
  expect(await oneThenOther(leave, await publishing(), LOGS)).toEqual([true, 'FORBIDDEN']);
  expect(await rows()).toEqual([{ number: null, name: 'Alt' }]);
  await sql`insert into membership (room_id, character_id) values (${room}, ${MANJA})`;
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${MANJA}, 'manager')`;
  expect(await oneThenOther(await publishing(), leave, LOGS)).toEqual([{ version: 1 }, true]);
  expect(await rows()).toEqual([{ number: 1, name: 'Alt' }]);
});

test('two publications at once: the second one has not seen the first', async () => {
  expect(await oneThenOther(await publishing(mara), await publishing(manja), LOGS)).toEqual([{ version: 1 }, 'CHANGED']);
  expect(await rows()).toEqual([{ number: 1, name: 'Alt' }]);
});

test('two publications of two doctrines, when only one is left for the day', async () => {
  const other = await created();
  await sql`insert into room_log (room_id, kind) select ${room}, 'published' from generate_series(1, 19)`;
  expect(await oneThenOther(await publishing(mara), await publishing(manja, other), LOGS)).toEqual([{ version: 1 }, 'TOO_MANY']);
});

test('publishing against saving', async () => {
  expect(await oneThenOther(await publishing(), await saving(), LOGS)).toEqual([{ version: 1 }, 'CHANGED']);
  expect(await rows()).toEqual([{ number: 1, name: 'Alt' }]);
  await (await saving())();
  expect(await oneThenOther(await saving(fido, 'Noch neuer'), await publishing(), VERSIONS)).toEqual([{ revision: expect.any(Number) }, 'CHANGED']);
  expect(await rows()).toEqual([{ number: 1, name: 'Alt' }, { number: null, name: 'Noch neuer' }]);
});

test('deletion against saving', async () => {
  await sql`insert into doctrine_version (doctrine_id, number, published_at, name) values (${doctrine}, 1, now(), 'Alt')`;
  const deletion = () => remove(sql, manja, doctrine);
  expect(await oneThenOther(await saving(), deletion, VERSIONS)).toEqual([{ revision: 3 }, true]);
  await sql`update doctrine set deleted_at = null`;
  expect(await oneThenOther(deletion, await saving(fido, 'Zu spät'), LOGS)).toEqual([true, 'NOT_FOUND']);
  expect(await rows()).toEqual([{ number: 1, name: 'Alt' }, { number: null, name: 'Neu' }]);
});

test('two who create the last one that is allowed', async () => {
  await sql`insert into doctrine (room_id) select ${room} from generate_series(1, 98)`;
  const [a, b] = await oneThenOther(() => createDoctrine(sql, fido, room, 'a'), () => createDoctrine(sql, manja, room, 'b'), VERSIONS);
  expect([a, b]).toEqual([{ id: expect.any(String) }, 'FULL']);
});

test('two who bring back the last one that is allowed', async () => {
  await sql`update doctrine set deleted_at = now()`;
  const other = await created();
  await sql`update doctrine set deleted_at = now() where id = ${other}`;
  await sql`insert into doctrine (room_id) select ${room} from generate_series(1, 99)`;
  expect(await oneThenOther(() => restore(sql, mara, doctrine), () => restore(sql, mara, other), LOGS)).toEqual([true, 'FULL']);
});

test('who gets the right between the first look and the locks has to ask again, because the room is not held for them alone', async () => {
  const late = await place(sql, FREYA);
  const begin = async (...args: [never]) => {
    await sql`insert into appointment (room_id, character_id, role) values (${room}, ${FREYA}, 'fc') on conflict do nothing`;
    return sql.begin(...args);
  };
  const slow = new Proxy(sql, { get: (target, key) => (key === 'begin' ? begin : Reflect.get(target, key) as unknown) });
  await sql`insert into membership (room_id, character_id) values (${room}, ${FREYA})`;
  expect(await createDoctrine(slow, late, room, 'x')).toBe('FORBIDDEN');
  expect(await createDoctrine(slow, late, room, 'x')).toMatchObject({ id: expect.any(String) });
});

test('who goes waits for the room of a doctrine that nothing but its author connects with them', async () => {
  const freya = await place(sql, FREYA);
  const circle = await placeRoom(sql, 'friends', [FREYA], { account: freya, lead: FREYA });
  await sql`insert into doctrine (room_id, created_by) values (${circle}, ${FIDO})`;
  const [{ promise: held, resolve: release }, { promise: ready, resolve: locked }] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const holding = sql.begin(async (tx) => {
    await tx`select from room where id = ${circle} for no key update`;
    locked();
    await held;
  });
  await ready;
  const going = deleteAccount(sql, fido);
  try {
    await vi.waitFor(async () => expect(await waiting()).toBe(1), { timeout: 3000, interval: 20 });
  } finally {
    release();
  }
  await holding;
  expect(await going).toMatchObject({ deleted: true });
});

test('copying between two rooms in both directions at once', async () => {
  const freya = await place(sql, FREYA);
  const circle = await placeRoom(sql, 'friends', [FREYA, FIDO, MANJA], { account: freya, lead: FREYA });
  await sql`insert into appointment (room_id, character_id, role) values (${circle}, ${FIDO}, 'fc'), (${circle}, ${MANJA}, 'fc')`;
  const there = await copyTo(sql, fido, doctrine, circle);
  if (typeof there === 'string') throw new Error(there);
  for (let i = 0; i < 10; i++) {
    const both = await Promise.all([copyTo(sql, fido, doctrine, circle), copyTo(sql, manja, there.id, room)]);
    expect(both).toEqual([{ id: expect.any(String) }, { id: expect.any(String) }]);
  }
});

test('two who have written in the same room delete their accounts at once', async () => {
  for (let i = 0; i < 25; i++) {
    for (const account of i % 2 ? [fido, manja] : [manja, fido]) expect(await createDoctrine(sql, account, room, 'x')).toMatchObject({ id: expect.any(String) });
    expect((await Promise.all([deleteAccount(sql, fido), deleteAccount(sql, manja)])).map(({ deleted }) => deleted)).toEqual([true, true]);
    expect((await sql`select from doctrine where created_by is not null`).length).toBe(0);
    await sql`delete from doctrine where id <> ${doctrine}`;
    [fido, manja] = [await place(sql, FIDO), await place(sql, MANJA)];
    await sql`insert into membership (room_id, character_id) values (${room}, ${FIDO}), (${room}, ${MANJA})`;
    await sql`insert into appointment (room_id, character_id, role) values (${room}, ${FIDO}, 'fc'), (${room}, ${MANJA}, 'manager')`;
  }
}, 30_000);
