// Doctrines at their limits: full bins, the longest texts the database takes, and names that must not stay behind.
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { esfOf } from '../../src/lib/doctrine/text.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { addFits } from '../../src/lib/server/doctrines/import.ts';
import { copyTo, createDoctrine, getDoctrine, remove, restore, saveDraft } from '../../src/lib/server/doctrines/store.ts';
import { publish } from '../../src/lib/server/doctrines/versions.ts';
import { readFit } from '../../src/lib/server/fits/reader.ts';
import { createFit, getFit, updateDetails } from '../../src/lib/server/fits/store.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER } from '../helpers.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { ALPHA, extraPilots, FIDO, GERO, MANJA, MARA, place, placeGroups, placeRoom, settings } from './room-cast.ts';

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let sql: Sql;
/** By account: the CEO, a manager, an FC, a plain member, and somebody outside. */
let [mara, manja, fido, alpha, gero, room] = ['', '', '', '', '', ''];
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  eve.characters.push(...extraPilots());
  settings(eve, database.url);
  vi.stubEnv('DATA_DIR', data.dir);
}, 60_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
  await eve?.stop();
  await data?.remove();
});
beforeEach(async () => {
  for (const table of ['room', 'account', 'eve_group', 'security_event']) await sql`delete from ${sql(table)}`;
  await placeGroups(sql);
  [mara, manja, fido, alpha, gero] = [await place(sql, MARA), await place(sql, MANJA), await place(sql, FIDO), await place(sql, ALPHA), await place(sql, GERO, { corporation: 98000003, alliance: null })];
  room = await placeRoom(sql, 'corporation', [MARA, MANJA, FIDO, ALPHA]);
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${FIDO}, 'fc'), (${room}, ${MANJA}, 'manager')`;
});

async function made(name = 'Doktrin', account = manja): Promise<string> {
  const answer = await createDoctrine(sql, account, room, name);
  if (typeof answer === 'string') throw new Error(answer);
  return answer.id;
}
const draftOf = async (id: string) => (await getDoctrine(sql, manja, id, 'draft'))!;
async function published(name: string): Promise<string> {
  const id = await made(name);
  await addFits(sql, manja, id, { text: '[Rifter, A]' });
  expect(await publish(sql, manja, id, (await draftOf(id)).revision, '')).toMatchObject({ version: 1 });
  return id;
}
const inBin = async () => (await sql`select from doctrine where room_id = ${room} and deleted_at is not null`).length;

test('drafts that are deleted push nothing out of the bin, and only a manager deletes', async () => {
  const good = await published('Gute');
  expect(await remove(sql, manja, good)).toBe(true);
  const draft = await made('Entwurf', fido);
  expect([await remove(sql, fido, draft), await remove(sql, alpha, draft), await remove(sql, gero, draft)]).toEqual(['FORBIDDEN', 'NOT_FOUND', 'NOT_FOUND']);
  await sql`insert into doctrine (room_id, deleted_at) select ${room}, now() - n * interval '1 day' from generate_series(1, 99) n`;
  for (let i = 0; i < 3; i++) expect(await remove(sql, manja, await made(`Entwurf ${i}`))).toBe(true);
  expect(await inBin()).toBe(100);
  expect(await restore(sql, mara, good)).toBe(true);
}, 60_000);

test('five are deleted at once with 100 in the bin: the 100 newest stay', async () => {
  await sql`insert into doctrine (room_id, deleted_at) select ${room}, now() - n * interval '1 minute' from generate_series(1, 100) n`;
  const five: string[] = [];
  for (let i = 0; i < 5; i++) five.push(await published(`Zugleich ${i}`));
  expect(await Promise.all(five.map((id, i) => remove(sql, i % 2 ? manja : mara, id)))).toEqual(Array(5).fill(true));
  expect(await inBin()).toBe(100);
  expect(await sql`select from doctrine where id = any(${five}) and deleted_at is not null`).toHaveLength(5);
}, 60_000);

test('the longest names and notes the database takes can be sent back as they are, and copied', async () => {
  const { fitId } = await createFit(sql, manja, await readFit(RIFTER), { origin: 'text' });
  for (const name of ['\u{1F680}'.repeat(200), 'ä'.repeat(200)]) {
    for (const note of ['\n'.repeat(10_000), '\u{1F680}'.repeat(10_000), 'x\n'.repeat(5000), '\u{1F680}\n'.repeat(5000)]) {
      await sql`update fit set name = ${name}, note = ${note} where id = ${fitId}`;
      const fit = (await getFit(sql, manja, fitId))!;
      // With the line breaks of a browser.
      await updateDetails(sql, manja, fitId, { name: fit.name, note: fit.note.replaceAll('\n', '\r\n'), tags: [] });
      expect(await sql`select name = ${name} and note = ${note} as same from fit where id = ${fitId}`).toEqual([{ same: true }]);
    }
  }
  const id = await made();
  await addFits(sql, manja, id, { fitIds: [fitId] });
  const { revision, positions } = await draftOf(id);
  const { key } = positions[0]!.fits[0]!;
  expect(await saveDraft(sql, manja, id, {
    name: '\u{1F680}'.repeat(200), note: '\u{1F680}\n'.repeat(2500).replaceAll('\n', '\r\n'),
    positions: [{ role: 'other', count: 1, required: true, fits: [{ key, name: '"'.repeat(200), note: '\r\n'.repeat(500) }] }],
  }, revision)).toMatchObject({ revision: revision + 1 });
  expect(await copyTo(sql, manja, id, room)).toMatchObject({ id: expect.any(String) });
}, 60_000);

test('a new name goes into the content of every kind of fit, and nothing else in it changes', async () => {
  const lines = ({ eft }: { eft: string }) => eft.split('\n').slice(1);
  for (const file of readdirSync('tests/fits').filter((name) => name.endsWith('.eft'))) {
    const fit = await readFit(readFileSync(`tests/fits/${file}`, 'utf8'));
    const renamed = await readFit(esfOf({ name: 'Neu "x"', esf: fit.esf })!);
    expect([renamed.name, lines(renamed)], file).toEqual(['Neu "x"', lines(fit)]);
  }
}, 60_000);

test('what a fit was called before is in no row after renaming, taking it anew and publishing', async () => {
  const id = await made();
  const { fitId } = await createFit(sql, manja, await readFit(RIFTER.replace('Example', 'Alt von Erwin')), { origin: 'text' });
  await addFits(sql, manja, id, { fitIds: [fitId] });
  const rename = async () => {
    const { revision, positions } = await draftOf(id);
    await saveDraft(sql, manja, id, { name: 'Doktrin', note: '', positions: positions.map((position) => ({ ...position, fits: position.fits.map(({ key }) => ({ key, name: 'Neutral', note: '' })) })) }, revision);
  };
  await rename();
  await addFits(sql, manja, id, { fitIds: [fitId] }, (await draftOf(id)).positions[0]!.fits[0]!.key);
  await rename();
  expect(await publish(sql, manja, id, (await draftOf(id)).revision, '')).toMatchObject({ version: 1 });
  for (const table of ['doctrine', 'doctrine_version', 'doctrine_position', 'doctrine_fit', 'room_log']) {
    expect(await sql`select from ${sql(table)} where ${sql(table)}::text like '%Erwin%'`, table).toHaveLength(0);
  }
}, 60_000);
