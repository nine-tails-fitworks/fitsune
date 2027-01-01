// Two things at once, each in both orders, over two connections. Whoever is first is held right before its last write.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { deleteAccount } from '../../src/lib/server/account.ts';
import { switchGroup, unlinkCharacter } from '../../src/lib/server/auth/characters.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import { isLockTimeout, type Query, type Sql } from '../../src/lib/server/db.ts';
import { applyAffiliation } from '../../src/lib/server/rooms/affiliation.ts';
import { appoint, dismissAllBy } from '../../src/lib/server/rooms/appointments.ts';
import { ban } from '../../src/lib/server/rooms/bans.ts';
import { joinRoom, leaveRoom, openRoom } from '../../src/lib/server/rooms/rooms.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { ALPHA, EMIL, FIDO, FOREIGN, MANJA, MARA, NIGHT, place, placeGroups, placeRoom, settings } from './room-cast.ts';

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let [mara, emil, alpha, room] = ['', '', '', ''];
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
  [mara, emil, alpha] = [await place(sql, MARA), await place(sql, EMIL, { director: '5 minutes' }), await place(sql, ALPHA)];
  room = await placeRoom(sql, 'corporation', [MARA, EMIL, ALPHA]);
});

const waiting = async () =>
  (await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n;

const LOGS = (tx: Query) => tx`lock table room_log, security_event in exclusive mode`;
/** `first` has done everything but its last write, which `hold` stops, when `second` starts, and goes on once `second` waits for it. */
async function oneThenOther<A, B>(first: () => Promise<A>, second: () => Promise<B>, hold: (tx: Query) => Promise<unknown> = LOGS): Promise<[A, B]> {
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
/** For a change that has no line in a log. */
const change = (write: (tx: Query) => Promise<unknown>) => () =>
  sql.begin(async (tx) => {
    await write(tx);
    await tx`insert into security_event (kind) values ('session_ended')`;
    return 'changed';
  });
const inside = async () => (await sql`select character_id from membership where room_id = ${room} order by 1`).map((row) => row.character_id);
const appointed = async () => (await sql`select character_id from appointment order by 1`).map((row) => row.character_id);
const moveAway = () => sql.begin((tx) => applyAffiliation(tx, ALPHA, { corporationId: FOREIGN, allianceId: null }));
/** Alpha is in the corporation and in the room again. */
const comeBack = async () => {
  await sql`update character set corporation_id = ${NIGHT}, corporation_since = now() - interval '1 day', affiliation_checked_at = now(), owner_confirmed_at = now() where id = ${ALPHA}`;
  await sql`insert into membership (room_id, character_id) values (${room}, ${ALPHA})`;
};

test('leaving against appointing', async () => {
  const [leave, name] = [() => leaveRoom(sql, alpha, room, ALPHA), () => appoint(sql, mara, room, ALPHA, 'fc')];
  expect(await oneThenOther(leave, name)).toEqual([true, 'NO_MEMBER']);
  expect(await appointed()).toEqual([]);
  await sql`insert into membership (room_id, character_id) values (${room}, ${ALPHA})`;
  expect(await oneThenOther(name, leave)).toEqual([true, true]);
  expect([await inside(), await appointed()]).toEqual([[MARA, EMIL], []]);
});

test('a kick in the game against appointing', async () => {
  const name = () => appoint(sql, mara, room, ALPHA, 'fc');
  expect(await oneThenOther(moveAway, name)).toEqual([true, 'NO_MEMBER']);
  await comeBack();
  expect(await oneThenOther(name, moveAway)).toEqual([true, true]);
  expect([await inside(), await appointed()]).toEqual([[MARA, EMIL], []]);
});

test('the end of the role against appointing', async () => {
  const name = () => appoint(sql, emil, room, ALPHA, 'fc');
  const end = change((tx) => tx`update character_data set data = '{"since": null}' where character_id = ${EMIL}`);
  expect(await oneThenOther(end, name)).toEqual(['changed', 'FORBIDDEN']);
  expect(await appointed()).toEqual([]);
  await sql`update character_data set data = jsonb_build_object('since', now() - interval '3 hours')`;
  // Who was first had the right when it was written.
  expect(await oneThenOther(name, end)).toEqual([true, 'changed']);
  expect(await appointed()).toEqual([ALPHA]);
});

test('another CEO against appointing', async () => {
  const name = () => appoint(sql, mara, room, ALPHA, 'fc');
  const other = change((tx) => tx`update eve_group set ceo_id = ${FIDO} where ceo_id = ${MARA}`);
  expect(await oneThenOther(other, name)).toEqual(['changed', 'FORBIDDEN']);
  await sql`update eve_group set ceo_id = ${MARA} where ceo_id = ${FIDO}`;
  expect(await oneThenOther(name, other)).toEqual([true, 'changed']);
});

test('switching off the permission against appointing', async () => {
  const name = () => appoint(sql, emil, room, ALPHA, 'fc');
  expect(await oneThenOther(name, () => switchGroup(sql, emil, EMIL, 'corporation', false))).toEqual([true, true]);
  await sql`delete from appointment`;
  await sql`delete from character where id = ${EMIL}`;
  emil = await place(sql, EMIL, { director: '5 minutes' });
  await sql`insert into membership (room_id, character_id) values (${room}, ${EMIL})`;
  // The same two writes, held between them and their end.
  const off = change(async (tx) => {
    await tx`update character set groups_off = '{corporation}' where id = ${EMIL}`;
    await tx`delete from character_data where character_id = ${EMIL}`;
  });
  expect(await oneThenOther(off, name)).toEqual(['changed', 'FORBIDDEN']);
  expect(await appointed()).toEqual([]);
});

test('unlinking against joining and against being appointed', async () => {
  await place(sql, FIDO, { account: alpha });
  await sql`update account set main_character_id = ${ALPHA} where id = ${alpha}`;
  const [join, unlink] = [() => joinRoom(sql, alpha, room, FIDO), () => unlinkCharacter(sql, alpha, FIDO)];
  expect((await oneThenOther(unlink, join))[1]).toBe('NOT_FOUND');
  await place(sql, FIDO, { account: alpha });
  expect((await oneThenOther(join, unlink))[0]).toBe(true);
  expect(await inside()).toEqual([MARA, ALPHA, EMIL]);
  const name = () => appoint(sql, mara, room, FIDO, 'fc');
  for (const unlinkFirst of [true, false]) {
    await place(sql, FIDO, { account: alpha });
    await sql`insert into membership (room_id, character_id) values (${room}, ${FIDO})`;
    if (unlinkFirst) expect((await oneThenOther(unlink, name))[1]).toBe('NO_MEMBER');
    else expect((await oneThenOther(name, unlink))[0]).toBe(true);
    expect([await inside(), await appointed()]).toEqual([[MARA, ALPHA, EMIL], []]);
  }
});

test('ending all appointments of one against unlinking one of them', async () => {
  await sql`update account set main_character_id = ${ALPHA} where id = ${alpha}`;
  for (const endFirst of [true, false]) {
    await place(sql, FIDO, { account: alpha });
    await sql`insert into membership (room_id, character_id) values (${room}, ${FIDO})`;
    await sql`insert into appointment (room_id, character_id, role, by_character_id) values (${room}, ${FIDO}, 'fc', ${EMIL}), (${room}, ${ALPHA}, 'fc', ${EMIL})`;
    const [end, unlink] = [() => dismissAllBy(sql, mara, room, EMIL), () => unlinkCharacter(sql, alpha, FIDO)];
    if (endFirst) expect((await oneThenOther(end, unlink))[0]).toBe(2);
    else expect((await oneThenOther(unlink, end))[1]).toBe(1);
    expect(await appointed()).toEqual([]);
  }
});

test('deleting the account against its own appointing', async () => {
  const name = () => appoint(sql, emil, room, ALPHA, 'fc');
  expect((await oneThenOther(name, () => deleteAccount(sql, emil)))[0]).toBe(true);
  expect(await sql`select by_character_id from appointment`).toEqual([{ by_character_id: null }]);
  await sql`delete from appointment`;
  emil = await place(sql, EMIL, { director: '5 minutes' });
  await sql`insert into membership (room_id, character_id) values (${room}, ${EMIL})`;
  const gone = change((tx) => tx`delete from account where id = ${emil}`);
  expect((await oneThenOther(gone, name))[1]).toBe('NOT_FOUND');
  expect(await appointed()).toEqual([]);
});

test('two directors who open at once open one room', async () => {
  await sql`delete from room`;
  const [a, b] = await oneThenOther(() => openRoom(sql, mara, MARA, 'corporation'), () => openRoom(sql, emil, EMIL, 'corporation'));
  expect(a).toEqual({ roomId: expect.any(String) });
  expect(b).toEqual(a);
  room = (a as { roomId: string }).roomId;
  expect(await inside()).toEqual([MARA, EMIL]);
  expect((await sql`select kind from room_log order by id`).map(({ kind }) => kind)).toEqual(['opened', 'joined']);
});

test('the end of the role against opening', async () => {
  await sql`delete from room`;
  const end = change((tx) => tx`update character_data set data = '{"since": null}' where character_id = ${EMIL}`);
  expect(await oneThenOther(end, () => openRoom(sql, emil, EMIL, 'corporation'))).toEqual(['changed', 'FORBIDDEN']);
  expect(await sql`select from room`).toHaveLength(0);
});

test('the check of the worker against leaving', async () => {
  const leave = () => leaveRoom(sql, alpha, room, ALPHA);
  expect(await oneThenOther(moveAway, leave)).toEqual([true, false]);
  await comeBack();
  await sql`delete from room_log`;
  expect(await oneThenOther(leave, moveAway)).toEqual([true, true]);
  expect((await sql`select kind from room_log`).map(({ kind }) => kind)).toEqual(['left']);
  expect(await inside()).toEqual([MARA, EMIL]);
});

test('the check of the worker against joining', async () => {
  await sql`delete from membership where character_id = ${ALPHA}`;
  const join = () => joinRoom(sql, alpha, room, ALPHA);
  expect(await oneThenOther(join, moveAway)).toEqual([true, true]);
  expect(await inside()).toEqual([MARA, EMIL]);
  await comeBack();
  await sql`delete from membership where character_id = ${ALPHA}`;
  // Nothing of a room is written by this check, so its transaction is held here.
  const away = change((tx) => applyAffiliation(tx, ALPHA, { corporationId: FOREIGN, allianceId: null }));
  expect(await oneThenOther(away, join)).toEqual(['changed', 'NOT_FOUND']);
  expect(await inside()).toEqual([MARA, EMIL]);
});

test('somebody comes back into a room that is just being deleted as empty', async () => {
  await sql`delete from membership`;
  await sql`update room set empty_since = now() - interval '13 months'`;
  // The cleanup begins with the log, so here the last write of joining is stopped: it takes this notice away.
  await sql`insert into room_ended (character_id, kind, name) select ${ALPHA}, kind, name from room`;
  const [joined, report] = await oneThenOther(
    () => joinRoom(sql, alpha, room, ALPHA),
    () => cleanUp(sql, new Date(), { skipAccounts: true }),
    (tx) => tx`select from room_ended for update`,
  );
  expect([joined, report.failed]).toEqual([true, 0]);
  expect(await inside()).toEqual([ALPHA]);
});

test('two who have appointed each other delete their accounts at once', async () => {
  for (let i = 0; i < 25; i++) {
    const rows = [[MARA, EMIL], [EMIL, MARA]] as const;
    for (const [by, id] of i % 2 ? rows : rows.toReversed()) {
      await sql`insert into appointment (room_id, character_id, role, by_character_id) values (${room}, ${id}, 'fc', ${by})`;
      await sql`insert into room_log (room_id, kind, actor_id, subject_id, role) values (${room}, 'appointed', ${by}, ${id}, 'fc')`;
    }
    expect((await Promise.all([deleteAccount(sql, mara), deleteAccount(sql, emil)])).map(({ deleted }) => deleted)).toEqual([true, true]);
    [mara, emil] = [await place(sql, MARA), await place(sql, EMIL, { director: '5 minutes' })];
    await sql`insert into membership (room_id, character_id) values (${room}, ${MARA}), (${room}, ${EMIL})`;
  }
}, 30_000);

test('two who stand in the log of each other are unlinked at once', async () => {
  for (const [account, main] of [[mara, MARA], [emil, EMIL]] as const) await sql`update account set main_character_id = ${main} where id = ${account}`;
  for (let i = 0; i < 25; i++) {
    await place(sql, FIDO, { account: mara });
    await place(sql, MANJA, { account: emil });
    for (const [by, id] of [[FIDO, MANJA], [MANJA, FIDO]] as const) await sql`insert into room_log (room_id, kind, actor_id, subject_id, role) values (${room}, 'appointed', ${by}, ${id}, 'fc')`;
    await Promise.all([unlinkCharacter(sql, mara, FIDO), unlinkCharacter(sql, emil, MANJA)]);
    expect(await sql`select from character where id in (${FIDO}, ${MANJA})`).toHaveLength(0);
  }
}, 30_000);

test('who loses against another one that waits for the same is told to try again', async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  let ready = 0;
  const both = [[MARA, EMIL], [EMIL, MARA]].map((ids) => sql.begin(async (tx) => {
    await tx`select from character where id = ${ids[0]!} for update`;
    if (++ready === 2) resolve();
    await promise;
    await tx`select from character where id = ${ids[1]!} for update`;
  }));
  const [lost] = (await Promise.allSettled(both)).filter((one) => one.status === 'rejected');
  expect(isLockTimeout(lost!.reason)).toBe(true);
});

test('who does not lead waits for nobody whom a leader has appointed', async () => {
  await sql`insert into appointment (room_id, character_id, role, by_character_id) values (${room}, ${EMIL}, 'fc', ${MARA})`;
  const asked: string[] = [];
  const watched = new Proxy(sql, {
    apply: (target, self, args: [TemplateStringsArray, ...unknown[]]) => {
      const rows = Reflect.apply(target, self, args) as Promise<unknown[]>;
      return args[0].raw?.join('').includes('from appointment') ? rows.then((found) => (asked.push(...found.map((row) => JSON.stringify(row))), found)) : rows;
    },
  });
  expect(await dismissAllBy(watched, alpha, room, MARA)).toBe('FORBIDDEN');
  expect(asked).toEqual([]);
  await dismissAllBy(watched, mara, room, MARA);
  expect(asked).toHaveLength(1);
});

test('a ban and joining, in both orders: nobody is in afterwards', async () => {
  const banAlpha = () => ban(sql, mara, room, { kind: 'character', id: ALPHA, name: 'Alpha' });
  await sql`delete from membership where character_id = ${ALPHA}`;
  expect(await oneThenOther(() => joinRoom(sql, alpha, room, ALPHA), banAlpha)).toEqual([true, true]);
  expect(await inside()).toEqual([MARA, EMIL]);
  await sql`delete from room_ban`;
  expect(await oneThenOther(banAlpha, () => joinRoom(sql, alpha, room, ALPHA))).toEqual([true, 'BANNED']);
  expect(await inside()).toEqual([MARA, EMIL]);
});

test('a ban and an appointment, in both orders: no role is left', async () => {
  const banAlpha = () => ban(sql, mara, room, { kind: 'character', id: ALPHA, name: 'Alpha' });
  const makeManager = () => appoint(sql, emil, room, ALPHA, 'manager');
  expect(await oneThenOther(makeManager, banAlpha)).toEqual([true, true]);
  expect([await inside(), await appointed()]).toEqual([[MARA, EMIL], []]);
  await sql`delete from room_ban`;
  await comeBack();
  expect(await oneThenOther(banAlpha, makeManager)).toEqual([true, 'NO_MEMBER']);
  expect([await inside(), await appointed()]).toEqual([[MARA, EMIL], []]);
});
