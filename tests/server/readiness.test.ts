// Who can fly a doctrine: what is calculated, and that it is only there as long as somebody shares it.
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { deleteAccount, exportAccount } from '../../src/lib/server/account.ts';
import { endGrant, switchGroup, unlinkCharacter } from '../../src/lib/server/auth/characters.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import type { Query, Sql } from '../../src/lib/server/db.ts';
import { overview, progress } from '../../src/lib/server/doctrines/overview.ts';
import { askedOf, calculateReadiness, READINESS_LIMITS, setSharing, sharedOf, startReadiness } from '../../src/lib/server/doctrines/readiness.ts';
import { archive, createDoctrine, getDoctrine, remove, saveDraft, setVisibility } from '../../src/lib/server/doctrines/store.ts';
import { publish } from '../../src/lib/server/doctrines/versions.ts';
import { READ_LIMITS, readFit } from '../../src/lib/server/fits/reader.ts';
import { serverSde } from '../../src/lib/server/fits/ships.ts';
import { createFit } from '../../src/lib/server/fits/store.ts';
import { leaveRoom } from '../../src/lib/server/rooms/rooms.ts';
import { allSkills, type SkillLevels } from '../../src/lib/sim/skills.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { FLYABLE } from '../helpers.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { ALPHA, EMIL, extraPilots, FIDO, HANNA, MANJA, MARA, place, placeGroups, placeRoom, settings } from './room-cast.ts';
import { within } from '../limit.ts';

const SCOPES = ['esi-skills.read_skills.v1', 'esi-assets.read_assets.v1'];
const JITA = 'station:60003760';
const PUNISHER = '[Punisher, Zweiter]\nDamage Control I';
const RIGGED = '[Rifter, Mit Rig]\nDamage Control I\n\n\n\nSmall Projectile Burst Aerator I';

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let sql: Sql;
let all5: SkillLevels;
/** By account: the CEO, a manager, an FC, and two plain members. Hanna is an alt of Alpha. */
let [mara, manja, fido, alpha, emil, room, doctrine] = ['', '', '', '', '', '', ''];
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  eve.characters.push(...extraPilots());
  settings(eve, database.url);
  vi.stubEnv('DATA_DIR', data.dir);
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  all5 = allSkills((await serverSde())!, 5);
}, 60_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
  await eve?.stop();
  await data?.remove();
});
beforeEach(async () => {
  await data.use('14.0.0');
  for (const table of ['room', 'account', 'eve_group', 'security_event']) await sql`delete from ${sql(table)}`;
  await placeGroups(sql);
  [mara, manja, fido, alpha, emil] = [await place(sql, MARA), await place(sql, MANJA), await place(sql, FIDO), await place(sql, ALPHA, { name: 'Alpha' }), await place(sql, EMIL, { name: 'Emil' })];
  await place(sql, HANNA, { account: alpha, name: 'Hanna' });
  room = await placeRoom(sql, 'corporation', [MARA, MANJA, FIDO, ALPHA, EMIL, HANNA]);
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${FIDO}, 'fc'), (${room}, ${MANJA}, 'manager')`;
  for (const id of [ALPHA, EMIL, HANNA]) {
    await sql`insert into character_token (character_id, ciphertext, key_id, scopes) values (${id}, 'x', 'k1', ${SCOPES})`;
  }
  // As it is stored, so that it can be saved again.
  doctrine = await published([[(await readFit(FLYABLE)).esf]]);
});

/** A doctrine for all, each position with these fits. */
async function published(positions: string[][]): Promise<string> {
  const made = await createDoctrine(sql, fido, room, 'Nachtflotte');
  if (typeof made === 'string') throw new Error(made);
  await fill(made.id, positions);
  await publishNow(made.id);
  return made.id;
}
async function fill(id: string, positions: string[][]): Promise<void> {
  const [version] = await sql`select id from doctrine_version where doctrine_id = ${id} and number is null`;
  for (const [i, fits] of positions.entries()) {
    await sql`insert into doctrine_position (version_id, place, role, count, required) values (${version!.id}, ${i + 1}, 'logistics', 1, true)`;
    for (const [j, esf] of fits.entries()) {
      await sql`insert into doctrine_fit (version_id, position, place, key, name, ship_type_id, esf) values (${version!.id}, ${i + 1}, ${j + 1}, gen_random_uuid(), ${`Fit ${i}.${j}`}, 587, ${esf})`;
    }
  }
}
async function publishNow(id = doctrine): Promise<void> {
  const { revision } = (await getDoctrine(sql, manja, id, 'draft'))!;
  expect(await publish(sql, manja, id, revision, '')).toMatchObject({ version: expect.any(Number) });
}
/** As if EVE had said it. A new time each, unless there is one. */
const learn = (id: number, skills: SkillLevels, ago = '0 seconds') => sql`
  insert into character_data (character_id, kind, data, fetched_at, expires_at) values (${id}, 'skills', ${sql.json(skills)}, now() - ${ago}::interval, now())
  on conflict (character_id, kind) do update set data = excluded.data, fetched_at = excluded.fetched_at`;
/** `parts`: type and quantity. */
async function own(id: number, parts: [number, number][], more: { fitted?: boolean; place?: string; copy?: boolean } = {}): Promise<void> {
  await sql`insert into character_data (character_id, kind, data, expires_at) values (${id}, 'assets', '{}', now())
    on conflict (character_id, kind) do update set fetched_at = now()`;
  for (const [type_id, quantity] of parts) {
    await sql`insert into asset ${sql({ character_id: id, type_id, quantity, place: JITA, fitted: false, copy: false, assembled: type_id === 587, ...more })}`;
  }
}
const partsOf = async (text: string) => (await readFit(text)).parts.map(({ type, quantity }): [number, number] => [type, quantity]);
const share = (id: number, what: { fly?: boolean; ready?: boolean }, account = { [ALPHA]: alpha, [HANNA]: alpha, [EMIL]: emil }[id]!) => setSharing(sql, account, room, id, what);
const calculate = (id = doctrine) => calculateReadiness(sql, id, new AbortController().signal);
const stored = async () => (await sql`select character_id as id, can_fly as fly, ready from readiness order by character_id, doctrine_fit_id`).map((row) => ({ ...row }));
/** What an FC sees, by name: the words for each fit in order. */
async function seen(id = doctrine) {
  const [all, { positions }] = [(await overview(sql, fido, id))!, (await getDoctrine(sql, fido, id))!];
  return Object.fromEntries(all.members.map(({ name, answers }) => [name, positions.flatMap(({ fits }) => fits.map((fit) => `${answers[fit.id]?.fly} ${answers[fit.id]?.ready}`))]));
}

describe('answers', () => {
  test('fly without ready and the other way round, and nobody is asked who shares nothing', async () => {
    await learn(ALPHA, all5);
    await own(ALPHA, await partsOf(FLYABLE));
    await learn(EMIL, {});
    await calculate();
    expect(await stored()).toEqual([]);
    expect(await overview(sql, fido, doctrine)).toEqual({ joined: 6, sharing: 0, positions: [{ fly: 0, ready: 0 }], members: [] });

    expect(await share(ALPHA, { fly: true })).toBe(true);
    expect(await share(EMIL, { fly: true })).toBe(true);
    expect(await progress(sql, fido, doctrine)).toEqual({ done: 0, of: 2, slow: 0 });
    expect(await seen()).toEqual({ Alpha: ['unknown not_shared'], Emil: ['unknown not_shared'] });
    await calculate();
    expect(await progress(sql, fido, doctrine)).toEqual({ done: 2, of: 2, slow: 0 });
    expect(await seen()).toEqual({ Alpha: ['yes not_shared'], Emil: ['no not_shared'] });
    expect(await overview(sql, fido, doctrine)).toMatchObject({ joined: 6, sharing: 2, positions: [{ fly: 1, ready: 0 }] });

    await share(ALPHA, { fly: false, ready: true });
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['not_shared yes'], Emil: ['no not_shared'] });
    expect(await stored()).toEqual([{ id: ALPHA, fly: null, ready: true }, { id: EMIL, fly: false, ready: null }]);
  });

  test('a position counts with any of its fits, and the implants are those of the fit', async () => {
    const id = await published([[FLYABLE, PUNISHER], [PUNISHER]]);
    const sde = (await serverSde())!;
    const amarr = sde.typeByName('Amarr Frigate')!.id;
    await learn(ALPHA, { ...all5, [amarr]: 0 });
    await share(ALPHA, { fly: true });
    await calculate(id);
    expect(await seen(id)).toEqual({ Alpha: ['yes not_shared', 'no not_shared', 'no not_shared'] });
    expect((await overview(sql, fido, id))!.positions).toEqual([{ fly: 1, ready: 0 }, { fly: 0, ready: 0 }]);
  });

  test('parts of an alt do not count, those in a ship do, and copies and things in space do not', async () => {
    const parts = await partsOf(FLYABLE);
    await own(HANNA, parts);
    await own(ALPHA, parts.slice(1));
    await share(ALPHA, { ready: true });
    await share(HANNA, { ready: true });
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['not_shared no'], Hanna: ['not_shared yes'] });
    // The ship with its guns in it.
    await sql`update asset set fitted = true where character_id = ${HANNA} and type_id <> 587`;
    await own(HANNA, []);
    await calculate();
    expect(await seen()).toMatchObject({ Hanna: ['not_shared yes'] });
    for (const change of [sql`copy = true`, sql`copy = false, place = 'system:30000142'`]) {
      await sql`update asset set ${change} where character_id = ${HANNA} and type_id <> 587`;
      await own(HANNA, []);
      await calculate();
      expect(await seen()).toMatchObject({ Hanna: ['not_shared no'] });
    }
  });

  test('a complete ship is ready with its rigs, and nothing else counts for them', async () => {
    const id = await published([[RIGGED]]);
    const parts = await partsOf(RIGGED);
    const rig = (await serverSde())!.typeByName('Small Projectile Burst Aerator I')!.id;
    const rifter = 587;
    const built = async (...ships: [number, number[]][]) => {
      await own(ALPHA, []);
      await sql`delete from built_ship`;
      for (const [ship, rigs] of ships) await sql`insert into built_ship (character_id, ship_type_id, rigs, count) values (${ALPHA}, ${ship}, ${rigs}, 1)`;
      await calculate(id);
      return (await seen(id)).Alpha;
    };
    await share(ALPHA, { ready: true });
    await own(ALPHA, []);
    await calculate(id);
    expect(await seen(id), 'nothing at all').toEqual({ Alpha: ['not_shared no'] });
    await own(ALPHA, parts.filter(([type]) => type !== rig));
    expect(await built([rifter, [rig]])).toEqual(['not_shared yes']);
    expect(await built([rifter, [1, rig, rig]])).toEqual(['not_shared yes']);
    expect(await built([rifter, []], [rifter, [rig]]), 'one of two').toEqual(['not_shared yes']);
    expect(await built([rifter, []]), 'without a rig').toEqual(['not_shared no']);
    expect(await built([rifter, [1]]), 'another rig').toEqual(['not_shared no']);
    expect(await built([597, [rig]], [rifter, []]), 'in another ship').toEqual(['not_shared no']);
    // From before Fitsune kept the rigs: the next load knows it.
    expect(await built()).toEqual(['not_shared unknown']);
    // Packaged, so there can be none in it.
    await sql`update asset set assembled = false`;
    expect(await built()).toEqual(['not_shared no']);
    await own(ALPHA, [[rig, 1]]);
    expect(await built()).toEqual(['not_shared yes']);
    // What belongs to another character of the player is not said.
    await sql`delete from asset where type_id = ${rig}`;
    await sql`update asset set assembled = true where type_id = ${rifter}`;
    await own(HANNA, []);
    await sql`insert into built_ship (character_id, ship_type_id, rigs, count) values (${HANNA}, ${rifter}, ${[rig]}, 1)`;
    expect(await built([rifter, []])).toEqual(['not_shared no']);
  });

  test('as many rigs in one ship as the fit has, and a loose one may be the rest', async () => {
    const id = await published([[RIGGED.replace(/(Small.*)$/, '$1\n$1')]]);
    const rig = (await serverSde())!.typeByName('Small Projectile Burst Aerator I')!.id;
    await share(ALPHA, { ready: true });
    await own(ALPHA, (await partsOf(RIGGED)).filter(([type]) => type !== rig));
    const built = async (count: number, rigs: number[]) => {
      await own(ALPHA, []);
      await sql`delete from built_ship`;
      await sql`insert into built_ship (character_id, ship_type_id, rigs, count) values (${ALPHA}, 587, ${rigs}, ${count})`;
      await calculate(id);
      return (await seen(id)).Alpha;
    };
    expect(await built(1, [rig])).toEqual(['not_shared no']);
    expect(await built(2, [rig]), 'two ships with one each').toEqual(['not_shared no']);
    expect(await built(1, [rig, rig])).toEqual(['not_shared yes']);
    await own(ALPHA, [[rig, 1]]);
    expect(await built(1, [rig])).toEqual(['not_shared yes']);
  });

  test('without the permission, without data and with a fit nobody can read it is unknown', async () => {
    const id = await published([[FLYABLE], ['kein Fit']]);
    await learn(ALPHA, all5);
    await share(ALPHA, { fly: true, ready: true });
    await calculate(id);
    expect(await seen(id)).toEqual({ Alpha: ['yes unknown', 'unknown unknown'] });
    expect(await progress(sql, fido, id)).toEqual({ done: 2, of: 2, slow: 0 });
    // EVE has ended the grant. The skills stay for the player.
    await sql`delete from character_token where character_id = ${ALPHA}`;
    expect(await stored()).toEqual([]);
    expect(await seen(id)).toEqual({ Alpha: ['unknown unknown', 'unknown unknown'] });
    await calculate(id);
    expect((await stored()).filter(({ fly }) => fly !== null)).toEqual([]);
  });

  test('calculated anew when skills, assets, the version or the game data are newer', async () => {
    await learn(ALPHA, {});
    await own(ALPHA, []);
    await share(ALPHA, { fly: true, ready: true });
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['no no'] });

    await learn(ALPHA, all5);
    // It does not show that somebody was here.
    expect(await progress(sql, fido, doctrine)).toEqual({ done: 1, of: 1, slow: 0 });
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['yes no'] });
    await own(ALPHA, await partsOf(FLYABLE));
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['yes yes'] });

    await sql`update readiness set can_fly = false`;
    await calculate();
    expect(await seen(), 'nothing new, nothing calculated').toEqual({ Alpha: ['no yes'] });
    await data.add('14.0.1');
    await data.use('14.0.1');
    expect(await seen()).toEqual({ Alpha: ['unknown unknown'] });
    expect(await progress(sql, fido, doctrine)).toEqual({ done: 0, of: 1, slow: 0 });
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['yes yes'] });

    const { revision, positions } = (await getDoctrine(sql, fido, doctrine, 'draft'))!;
    await saveDraft(sql, fido, doctrine, { name: 'Neu', note: '', positions }, revision);
    // A draft is no question.
    await calculate();
    expect(await stored()).toHaveLength(1);
    await publishNow();
    expect(await stored()).toEqual([]);
    expect(await seen()).toEqual({ Alpha: ['unknown unknown'] });
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['yes yes'] });
  });

  test('what a stop leaves open is finished the next time', async () => {
    const id = await published([[FLYABLE], [PUNISHER]]);
    for (const one of [ALPHA, EMIL]) {
      await learn(one, all5);
      await share(one, { fly: true });
    }
    const stop = new AbortController();
    const run = calculateReadiness(sql, id, stop.signal);
    await vi.waitFor(async () => expect(await progress(sql, fido, id)).not.toEqual({ done: 0, of: 4 }), { interval: 1 });
    stop.abort();
    await run;
    expect((await progress(sql, fido, id))!.done).toBeLessThan(4);
    await calculate(id);
    expect(await progress(sql, fido, id)).toEqual({ done: 4, of: 4, slow: 0 });
  });

  test('a fit that was too slow is no answer, and is left alone for a while', async () => {
    expect(READINESS_LIMITS.slowMs).toBe(600_000);
    await learn(ALPHA, all5);
    await share(ALPHA, { fly: true });
    const [usual, slowMs] = [READ_LIMITS.fitMs, READINESS_LIMITS.slowMs];
    [READ_LIMITS.fitMs, READINESS_LIMITS.slowMs] = [1, 3000];
    // A quick calculation can be done within the one millisecond.
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const over = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => (ms === 1 ? AbortSignal.abort() : timeout(ms)));
    try {
      await calculate();
    } finally {
      over.mockRestore();
      [READ_LIMITS.fitMs, READINESS_LIMITS.slowMs] = [usual, slowMs];
    }
    expect(await stored()).toEqual([]);
    // Nobody waits for it, and an open page does not start it again.
    expect(await progress(sql, fido, doctrine)).toEqual({ done: 0, of: 1, slow: 1 });
    await calculate();
    expect(await stored()).toEqual([]);
    await vi.waitFor(async () => expect(await progress(sql, fido, doctrine)).toEqual({ done: 0, of: 1, slow: 0 }), { timeout: 5000 });
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['yes not_shared'] });
  });

  test('two big doctrines of others keep nobody waiting for longer than one turn', async () => {
    expect(READINESS_LIMITS.runMs).toBeLessThanOrEqual(20_000);
    for (let id = 90002000; id < 90002030; id++) {
      await place(sql, id);
      await sql`insert into membership (room_id, character_id, share_fly) values (${room}, ${id}, true)`;
      await sql`insert into character_token (character_id, ciphertext, key_id, scopes) values (${id}, 'x', 'k1', ${SCOPES})`;
      await learn(id, all5);
    }
    const big = [await published(Array(8).fill(Array(5).fill(FLYABLE))), await published(Array(8).fill(Array(5).fill(FLYABLE)))];
    const usual = READINESS_LIMITS.runMs;
    READINESS_LIMITS.runMs = 1000;
    try {
      for (const id of big) startReadiness(sql, id);
      // As an open page does it.
      await vi.waitFor(async () => {
        startReadiness(sql, doctrine);
        const { done, of } = (await progress(sql, fido, doctrine))!;
        expect(done).toBe(of);
      }, { timeout: 15_000, interval: 200 });
      for (const id of big) expect((await progress(sql, fido, id))!.done).toBeLessThan(1200);
    } finally {
      READINESS_LIMITS.runMs = usual;
    }
  }, 60_000);

  test('without game data nothing is calculated, and nobody hears of it every 2 seconds', async () => {
    await learn(ALPHA, all5);
    await share(ALPHA, { fly: true });
    const warned = vi.mocked(console.warn).mock.calls.length + vi.mocked(console.error).mock.calls.length;
    await data.use('15.0.0');
    startReadiness(sql, doctrine);
    await calculate();
    await new Promise((go) => setTimeout(go, 50));
    expect(vi.mocked(console.warn).mock.calls.length + vi.mocked(console.error).mock.calls.length).toBe(warned);
    expect(await stored()).toEqual([]);
  });

  test('the time is a week, and only that of what is said', async () => {
    await learn(ALPHA, all5, '40 days');
    await own(ALPHA, []);
    await share(ALPHA, { ready: true });
    await calculate();
    const at = async () => Object.values((await overview(sql, fido, doctrine))!.members[0]!.answers)[0]!.at!;
    const week = async (ago: string) => (await sql`select date_trunc('week', now() - ${ago}::interval, 'UTC') as at`)[0]!.at as Date;
    expect(await at()).toEqual(await week('0 days'));
    await share(ALPHA, { fly: true });
    await calculate();
    expect(await at()).toEqual(await week('40 days'));
    // Too old to say anything.
    await learn(ALPHA, all5, '91 days');
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['unknown no'] });
    expect(await at()).toEqual(await week('0 days'));
  });
});

describe('consent', () => {
  beforeEach(async () => {
    await learn(ALPHA, all5);
    await own(ALPHA, await partsOf(FLYABLE));
    await share(ALPHA, { fly: true, ready: true });
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['yes yes'] });
  });

  test('the member sees every line the FC sees, and no other', async () => {
    await learn(HANNA, {});
    await share(HANNA, { fly: true });
    const second = await published([[PUNISHER], [FLYABLE, RIGGED]]);
    const hidden = await published([[FLYABLE]]);
    await setVisibility(sql, manja, hidden, 'fcs');
    for (const id of [second, hidden]) await calculate(id);
    const [fcs, own] = [new Map<string, unknown>(), new Map<string, unknown>()];
    for (const id of [doctrine, second, hidden]) {
      for (const { name, answers } of (await overview(sql, fido, id))?.members ?? []) for (const [fit, answer] of Object.entries(answers)) fcs.set(`${name} ${fit}`, answer);
    }
    for (const id of [ALPHA, HANNA]) for (const { name, fitId, fly, ready, at } of await sharedOf(sql, alpha, room, id)) own.set(`${name} ${fitId}`, { fly, ready, at });
    expect(own.size).toBe(8);
    expect(own).toEqual(fcs);
    // Only to the player.
    expect(await sharedOf(sql, emil, room, ALPHA)).toEqual([]);
    expect(await sharedOf(sql, mara, room, ALPHA)).toEqual([]);
  });

  test('off removes the answers at once, and only its own switch is touched', async () => {
    await share(ALPHA, { fly: false });
    expect(await stored()).toEqual([]);
    expect(await sql`select share_fly, share_ready from membership where character_id = ${ALPHA}`).toEqual([{ share_fly: false, share_ready: true }]);
    await calculate();
    expect(await stored()).toEqual([{ id: ALPHA, fly: null, ready: true }]);
    await share(ALPHA, { ready: false });
    expect(await stored()).toEqual([]);
    expect(await seen()).toEqual({});
    expect((await sql`select kind from security_event where account_id = ${alpha}`).map(({ kind }) => kind)).toEqual(Array(3).fill('sharing_changed'));
    // Nothing has changed, so nothing is written.
    await share(ALPHA, { ready: false });
    expect(await sql`select from security_event where account_id = ${alpha}`).toHaveLength(3);
  });

  test('only for the own character, in a room it is in, and on only with access', async () => {
    expect(await setSharing(sql, emil, room, ALPHA, { fly: false })).toBe('NOT_FOUND');
    expect(await setSharing(sql, mara, room, ALPHA, { fly: false })).toBe('NOT_FOUND');
    expect(await setSharing(sql, alpha, '00000000-0000-4000-8000-000000000000', ALPHA, { fly: true })).toBe('NOT_FOUND');
    await sql`update character set affiliation_checked_at = now() - interval '2 days' where id = ${ALPHA}`;
    await share(ALPHA, { fly: false });
    expect(await share(ALPHA, { fly: true })).toBe('STALE');
    expect(await sql`select from membership where share_fly`).toHaveLength(0);
  });

  const ends: [string, () => Promise<unknown>][] = [
    ['leaving', () => leaveRoom(sql, alpha, room, ALPHA)],
    ['unlinking', async () => {
      await sql`update account set main_character_id = ${HANNA} where id = ${alpha}`;
      await unlinkCharacter(sql, alpha, ALPHA);
    }],
    ['deleting the account', () => deleteAccount(sql, alpha)],
    ['ending the grant', () => endGrant(sql, alpha, ALPHA)],
    ['only for FCs', () => setVisibility(sql, manja, doctrine, 'fcs')],
    ['the archive', () => archive(sql, manja, doctrine, true)],
    ['deleting the doctrine', () => remove(sql, manja, doctrine)],
    ['90 days without a visit', async () => {
      await sql`update account set last_visit_at = now() - interval '91 days' where id = ${alpha}`;
      await cleanUp(sql);
    }],
  ];
  test.each(ends)('%s deletes them', async (_, end) => {
    await end();
    expect(await stored()).toEqual([]);
    const all = await overview(sql, fido, doctrine);
    expect(all?.members.flatMap(({ answers }) => Object.values(answers)).filter(({ fly, ready }) => fly !== 'unknown' || ready !== 'unknown') ?? []).toEqual([]);
    await calculate();
    expect((await stored()).filter(({ fly, ready }) => fly !== null || ready !== null)).toEqual([]);
  });

  test('a permission takes away only what rests on it, and coming back is off again', async () => {
    await switchGroup(sql, alpha, ALPHA, 'assets', false);
    expect(await stored()).toEqual([]);
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['yes unknown'] });
    await switchGroup(sql, alpha, ALPHA, 'skills', false);
    await calculate();
    expect(await seen()).toEqual({ Alpha: ['unknown unknown'] });

    await leaveRoom(sql, alpha, room, ALPHA);
    await sql`insert into membership (room_id, character_id) values (${room}, ${ALPHA})`;
    await calculate();
    expect(await overview(sql, fido, doctrine)).toMatchObject({ sharing: 0, members: [] });
  });

  test('in a circle of friends 90 days without a visit switch it off', async () => {
    const circle = await placeRoom(sql, 'friends', [EMIL, ALPHA], { account: emil, lead: EMIL });
    await setSharing(sql, alpha, circle, ALPHA, { fly: true });
    await sql`update account set last_visit_at = now() - interval '91 days' where id = ${alpha}`;
    await cleanUp(sql);
    expect(await sql`select room_id, share_fly, share_ready from membership where character_id = ${ALPHA}`).toEqual([{ room_id: circle, share_fly: false, share_ready: false }]);
  });

  test('nobody but an FC gets an overview, and none about what is not there for all', async () => {
    for (const account of [fido, manja]) expect(await overview(sql, account, doctrine)).not.toBeNull();
    for (const account of [alpha, emil]) for (const ask of [overview, progress]) expect(await ask(sql, account, doctrine)).toBeNull();
    const draft = await createDoctrine(sql, fido, room, 'Entwurf');
    if (typeof draft === 'string') throw new Error(draft);
    await fill(draft.id, [[FLYABLE]]);
    await setVisibility(sql, manja, doctrine, 'fcs');
    for (const id of [draft.id, doctrine]) {
      await calculate(id);
      for (const ask of [overview, progress]) expect(await ask(sql, fido, id)).toBeNull();
    }
    expect(await stored()).toEqual([]);
  });

  test('the export has the own switches and answers, and nothing of others', async () => {
    const texts = async (account: string) => new Response(await exportAccount(sql, account)).text();
    expect(JSON.parse(await texts(alpha)).characters.find(({ id }: { id: number }) => id === ALPHA).rooms.memberships[0]).toMatchObject({
      shareFly: true, shareReady: true, answers: [{ doctrine: 'Nachtflotte', fit: 'Fit 0.0', canFly: true, ready: true }],
    });
    for (const account of [fido, manja, mara, emil]) expect(await texts(account)).not.toMatch(/Alpha|"canFly"|"skillsAt"/);
  });
});

describe('what was asked before', () => {
  const asked = async (id = ALPHA, account = alpha) => (await askedOf(sql, account, room, id)).map(({ doctrine, fits, gone }) => ({ doctrine, fits, gone }));
  const kept = async () => (await sql`select count(*)::int as n from readiness_asked`)[0]!.n as number;
  beforeEach(async () => {
    await learn(ALPHA, all5);
    await share(ALPHA, { fly: true });
  });

  test('an FC asks, reads the answer and takes the question away: the player still sees it, and nobody else', async () => {
    const probe = await published([[PUNISHER, FLYABLE]]);
    await calculate(probe);
    expect(await seen(probe)).toEqual({ Alpha: ['yes not_shared', 'yes not_shared'] });
    expect(await asked()).toEqual([{ doctrine: 'Nachtflotte', fits: 2, gone: false }]);
    await remove(sql, manja, probe);
    expect((await sharedOf(sql, alpha, room, ALPHA)).some(({ doctrineId }) => doctrineId === probe)).toBe(false);
    expect(await asked()).toEqual([{ doctrine: 'Nachtflotte', fits: 2, gone: true }]);
    for (const account of [fido, manja, mara, emil]) expect(await asked(ALPHA, account)).toEqual([]);
    const texts = async (account: string) => new Response(await exportAccount(sql, account)).text();
    expect(JSON.parse(await texts(alpha)).characters.find(({ id }: { id: number }) => id === ALPHA).rooms.memberships[0].asked)
      .toEqual([{ doctrineId: probe, versionId: expect.any(String), day: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), doctrine: 'Nachtflotte', fits: 2 }]);
    for (const account of [fido, manja, mara, emil]) expect(await texts(account)).not.toContain('"versionId"');
    // Also when the doctrine has left the database.
    await sql`delete from doctrine where id = ${probe}`;
    expect(await asked()).toEqual([{ doctrine: 'Nachtflotte', fits: 2, gone: true }]);
  });

  test('one that is only for FCs now looks like one that is deleted', async () => {
    await calculate();
    await setVisibility(sql, manja, doctrine, 'fcs');
    expect(await asked()).toEqual([{ doctrine: 'Nachtflotte', fits: 1, gone: true }]);
  });

  test('the name is that of the time, and the days are put together', async () => {
    await calculate();
    await sql`update readiness_asked set day = day - 3`;
    await learn(ALPHA, {});
    await calculate();
    const [line] = await askedOf(sql, alpha, room, ALPHA);
    expect(line!.to.getTime() - line!.from.getTime()).toBe(3 * 86_400_000);
    const { revision, positions } = (await getDoctrine(sql, fido, doctrine, 'draft'))!;
    await saveDraft(sql, fido, doctrine, { name: 'Anders', note: '', positions }, revision);
    await publishNow();
    await calculate();
    expect((await asked()).map(({ doctrine }) => doctrine).toSorted()).toEqual(['Anders', 'Nachtflotte']);
  });

  test('it grows with days and versions, and not with how often is asked, switched or refreshed', async () => {
    await calculate();
    expect(await kept()).toBe(1);
    for (let i = 0; i < 3; i++) {
      await learn(ALPHA, i % 2 ? all5 : {});
      await calculate();
      await share(ALPHA, { fly: false });
      await share(ALPHA, { fly: true });
      await calculate();
    }
    expect(await kept()).toBe(1);
    // Nothing new is calculated, so nothing is written.
    await sql`delete from readiness_asked`;
    await calculate();
    expect(await kept()).toBe(0);
  });

  test('gone after 30 days, and with the membership; switching off leaves it', async () => {
    await calculate();
    await share(ALPHA, { fly: false });
    expect(await asked()).toHaveLength(1);
    await sql`update readiness_asked set day = day - 29`;
    await cleanUp(sql);
    expect(await asked()).toHaveLength(1);
    await sql`update readiness_asked set day = day - 1`;
    expect(await asked()).toEqual([]);
    await cleanUp(sql);
    expect(await kept()).toBe(0);
    await share(ALPHA, { fly: true });
    await calculate();
    expect(await kept()).toBe(1);
    await leaveRoom(sql, alpha, room, ALPHA);
    expect(await kept()).toBe(0);
  });

  test('an answer that is not stored was no question', async () => {
    const run = calculate();
    await share(ALPHA, { fly: false });
    await run;
    expect(await kept()).toBe((await sql`select from readiness`).length);
  });
});

describe('at the same time, over two connections', () => {
  const waiting = async () => (await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n;
  /** `first` has all its locks and stops before a write to what `hold` holds. Then `second` starts, and `first` goes on once that waits too. */
  async function oneThenOther(first: () => Promise<unknown>, second: () => Promise<unknown>, hold: (tx: Query) => Promise<unknown>): Promise<void> {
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
      await vi.waitFor(async () => expect(await waiting()).toBe(1), { timeout: 4000, interval: 20 });
      const b = second();
      await vi.waitFor(async () => expect(await waiting()).toBe(2), { timeout: 4000, interval: 20 });
      release();
      await Promise.all([holding, a, b]);
    } finally {
      release();
    }
  }
  const EVENTS = (tx: Query) => tx`lock table security_event, room_log in exclusive mode`;
  const ANSWERS = (tx: Query) => tx`lock table readiness in share mode`;

  beforeEach(async () => {
    await learn(ALPHA, all5);
    await own(ALPHA, await partsOf(FLYABLE));
    await share(ALPHA, { fly: true, ready: true });
  });
  /** Nothing is left that rests on what is gone. */
  const races: [string, () => Promise<unknown>, { fly: null | true; ready: null | true }[]][] = [
    ['sharing is switched off', () => share(ALPHA, { fly: false, ready: false }), []],
    ['one of both is switched off', () => share(ALPHA, { fly: false }), []],
    ['the member leaves', () => leaveRoom(sql, alpha, room, ALPHA), []],
    ['Skills is switched off', () => switchGroup(sql, alpha, ALPHA, 'skills', false), []],
    ['Besitz is switched off', () => switchGroup(sql, alpha, ALPHA, 'assets', false), []],
    ['the grant ends', () => endGrant(sql, alpha, ALPHA), []],
    ['the doctrine becomes one for FCs', () => setVisibility(sql, manja, doctrine, 'fcs'), []],
    ['the doctrine is deleted', () => remove(sql, manja, doctrine), []],
  ];
  test.each(races)('a calculation that runs while %s stores nothing', async (_, end, left) => {
    await sql`insert into character_token (character_id, ciphertext, key_id, scopes) values (${ALPHA}, 'x', 'k1', ${SCOPES}) on conflict do nothing`;
    await oneThenOther(end, () => calculate(), EVENTS);
    expect(await stored()).toEqual(left);
  });
  // The cleanup locks no character, so here it is the lock on the membership alone.
  const cleanup: (typeof races)[number] = ['the cleanup switches it off', async () => { await sql`update membership set share_fly = false, share_ready = false where character_id = ${ALPHA}`; }, []];
  test.each([...races, cleanup])('what is stored just before %s is gone', async (_, end, left) => {
    await oneThenOther(() => calculate(), end, ANSWERS);
    expect(await stored()).toEqual(left);
  });

  test('a switch that goes off after an answer is written and before it is committed waits for it', async () => {
    await sql`create function hold_answer() returns trigger language plpgsql as $$ begin perform pg_advisory_xact_lock(4242); return null; end $$`;
    await sql`create trigger hold_answer after insert on readiness for each row execute function hold_answer()`;
    try {
      let off = false;
      await oneThenOther(() => calculate(), async () => {
        // Like the cleanup, which holds no character.
        await sql`update membership set share_fly = false, share_ready = false where character_id = ${ALPHA}`;
        off = true;
      }, (tx) => tx`select pg_advisory_xact_lock(4242)`);
      expect(off).toBe(true);
      expect(await stored()).toEqual([]);
    } finally {
      await sql`drop trigger hold_answer on readiness`;
      await sql`drop function hold_answer`;
    }
  });

  test('newer skills that come while an answer is on its way: the old answer is not stored', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const ready = new Promise<void>((resolve) => (locked = resolve));
    const syncing = sql.begin(async (tx) => {
      await tx`update character_data set data = '{}', fetched_at = now() + interval '1 second' where character_id = ${ALPHA} and kind = 'skills'`;
      locked();
      await held;
    });
    await ready;
    const run = calculate();
    await vi.waitFor(async () => expect(await waiting()).toBe(1), { timeout: 4000, interval: 20 });
    release();
    await Promise.all([syncing, run]);
    expect(await stored()).toEqual([]);
    await calculate();
    expect(await stored()).toEqual([{ id: ALPHA, fly: false, ready: true }]);
  });
});

test('measured: 50 members with 10 fits, and what another one waits for a fit meanwhile', async () => {
  const id = await published([Array(5).fill(FLYABLE), Array(5).fill(PUNISHER)] as string[][]);
  const parts = await partsOf(FLYABLE);
  for (let i = 0; i < 50; i++) {
    const one = 90001000 + i;
    await place(sql, one);
    await sql`insert into character_token (character_id, ciphertext, key_id, scopes) values (${one}, 'x', 'k1', ${SCOPES})`;
    await sql`insert into membership (room_id, character_id, share_fly, share_ready) values (${room}, ${one}, true, true)`;
    await learn(one, all5);
    await own(one, parts);
  }
  const save = async () => {
    const start = performance.now();
    await createFit(sql, emil, await readFit(PUNISHER), { origin: 'text' });
    return performance.now() - start;
  };
  const median = (times: number[]) => times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)]!;
  const alone: number[] = [];
  for (let i = 0; i < 11; i++) alone.push(await save());
  const start = performance.now();
  let over = false;
  const run = calculate(id).finally(() => (over = true));
  const beside: number[] = [];
  while (!over) beside.push(await save());
  await run;
  const seconds = (performance.now() - start) / 1000;
  expect(await progress(sql, fido, id)).toEqual({ done: 500, of: 500, slow: 0 });
  const slower = median(beside) - median(alone);
  process.stdout.write(`\n500 answers in ${seconds.toFixed(1)} s; saving a fit takes ${median(alone).toFixed(0)} ms alone and ${median(beside).toFixed(0)} ms (at most ${Math.max(...beside).toFixed(0)} ms) meanwhile\n`);
  expect(slower).toBeLessThan(within(200));
}, 180_000);
