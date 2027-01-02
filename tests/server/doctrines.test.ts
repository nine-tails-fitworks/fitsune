import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { deleteAccount, exportAccount, type AccountExport } from '../../src/lib/server/account.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { addFits } from '../../src/lib/server/doctrines/import.ts';
import { archive, copyTo, createDoctrine, doctrinesIn, getDoctrine, getDoctrineFit, remove, restore, saveDraft, setVisibility, sharedFits, type DraftInput } from '../../src/lib/server/doctrines/store.ts';
import { differenceOf, publish } from '../../src/lib/server/doctrines/versions.ts';
import { readFit } from '../../src/lib/server/fits/reader.ts';
import { reading } from '../../src/lib/server/fits/requests.ts';
import { createFit, deleteFit, saveVersion, setRefit, updateDetails } from '../../src/lib/server/fits/store.ts';
import { leaveRoom } from '../../src/lib/server/rooms/rooms.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER } from '../helpers.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { age, ALPHA, directorOnce, EMIL, extraPilots, FIDO, FREYA, GERO, MANJA, MARA, place, placeGroups, placeRoom, settings } from './room-cast.ts';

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
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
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

const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const PUNISHER = '[Punisher, Zweiter]\nDamage Control I';
/** One from `by` with these fits, as a draft. */
async function drafted(by = fido, text = RIFTER, name = 'Nachtflotte'): Promise<string> {
  const made = await createDoctrine(sql, by, room, name);
  if (typeof made === 'string') throw new Error(made);
  if (text) expect(await addFits(sql, by, made.id, { text })).toMatchObject({ added: text.match(/^\[/gm)!.length });
  return made.id;
}
const draftOf = async (id: string) => (await getDoctrine(sql, fido, id, 'draft'))!;
/** What the form of the page would send. */
const inputOf = ({ name, note, positions }: DraftInput): DraftInput => ({
  name, note, positions: positions.map(({ fits, ...position }) => ({ ...position, fits: fits.map(({ key, name, note }) => ({ key, name, note })) })),
});
async function published(id: string, change = ''): Promise<number> {
  const result = await publish(sql, manja, id, (await draftOf(id)).revision, change);
  if (typeof result === 'string') throw new Error(result);
  return result.version;
}
/** Saves it with another note, which makes a new draft. */
async function touched(id: string, note = crypto.randomUUID() as string): Promise<void> {
  const draft = await draftOf(id);
  expect(await saveDraft(sql, fido, id, { ...inputOf(draft), note }, draft.revision)).toMatchObject({ revision: expect.any(Number) });
}
const keysOf = async (id: string) => (await draftOf(id)).positions.flatMap(({ fits }) => fits.map(({ key }) => key));
const logged = async () => (await sql`select kind, actor_id as actor, doctrine_id as doctrine from room_log order by id`).map((row) => ({ ...row }));
const hangar = async (account: string, text: string, tags: string[] = [], note = '') => {
  const fit = await readFit(text);
  const { fitId } = await createFit(sql, account, fit, { origin: 'text' });
  await updateDetails(sql, account, fitId, { name: fit.name, note, tags });
  return fitId;
};

describe('content', () => {
  test('a fit is a copy: changing and deleting the one of the hangar changes nothing', async () => {
    const id = await drafted(fido, '');
    const fitId = await hangar(fido, RIFTER, ['geheim'], 'meine Notiz');
    expect(await addFits(sql, fido, id, { fitIds: [fitId] })).toEqual({ added: 1, refused: [], incomplete: [] });
    const before = await getDoctrine(sql, fido, id);
    expect(JSON.stringify(before)).not.toMatch(/geheim|meine Notiz/);
    expect(before!.positions).toMatchObject([{ role: 'other', count: 1, required: true, fits: [{ name: 'Example', shipTypeId: 587, note: '' }] }]);
    expect(before!.positions[0]!.fits[0]!.esf).toBe((await readFit(RIFTER)).esf);
    await saveVersion(sql, fido, fitId, await readFit(PUNISHER));
    await updateDetails(sql, fido, fitId, { name: 'anders', note: '', tags: [] });
    expect(await getDoctrine(sql, fido, id)).toEqual(before);
    await deleteFit(sql, fido, fitId);
    expect(await getDoctrine(sql, fido, id)).toEqual(before);
  });

  test('from a tag come exactly the own fits with it', async () => {
    const id = await drafted(fido, '');
    await hangar(fido, RIFTER, ['heute']);
    await hangar(fido, PUNISHER, ['heute', 'x']);
    await hangar(fido, '[Rifter, ohne]', ['heut']);
    await hangar(alpha, '[Rifter, fremd]', ['heute']);
    expect(await addFits(sql, fido, id, { tag: 'heute' })).toEqual({ added: 2, refused: [], incomplete: [] });
    expect((await draftOf(id)).positions.map(({ fits }) => fits[0]!.name).toSorted()).toEqual(['Example', 'Zweiter']);
  });

  test('a fit brings its refits: as copies that are published, compared, copied and taken out with it, and that count as no fit', async () => {
    const main = await hangar(fido, RIFTER, ['Flotte']);
    const other = await hangar(fido, '[Rifter, Nah dran]\nDamage Control I', ['Flotte']);
    const alone = await hangar(fido, PUNISHER, ['Flotte']);
    await setRefit(sql, fido, other, main);
    const id = await drafted(fido, '');
    // The refit comes with its fit and not once more.
    expect(await addFits(sql, fido, id, { tag: 'Flotte' })).toMatchObject({ added: 2, refused: [] });
    const fitsOf = (doctrine: Awaited<ReturnType<typeof draftOf>>) => doctrine.positions.flatMap(({ fits }) => fits);
    const refitNames = async () => fitsOf(await draftOf(id)).flatMap(({ refits }) => refits.map(({ name }) => name));
    expect(await refitNames()).toEqual(['Nah dran']);
    const [refit] = fitsOf(await draftOf(id)).flatMap(({ refits }) => refits);
    expect(refit!.esf).toContain('"Nah dran"');
    // As long as it is a draft only FCs can read it, by whatever way.
    expect(await getDoctrineFit(sql, fido, refit!.id)).toMatchObject({ name: 'Nah dran', shipTypeId: 587 });
    expect(await getDoctrineFit(sql, alpha, refit!.id)).toBeNull();
    await published(id);
    expect(await getDoctrineFit(sql, alpha, refit!.id)).toMatchObject({ name: 'Nah dran' });
    expect(await getDoctrineFit(sql, gero, refit!.id)).toBeNull();
    const shared = await sharedFits(sql, alpha);
    expect(shared).toHaveLength(2);
    expect(shared.flatMap(({ refits }) => refits)).toEqual([{ id: refit!.id, name: 'Nah dran' }]);

    // Saving keeps them, and what becomes of the own one changes nothing.
    await deleteFit(sql, fido, other);
    await touched(id);
    expect(await refitNames()).toEqual(['Nah dran']);
    const copy = await copyTo(sql, fido, id, room);
    expect(fitsOf((await getDoctrine(sql, fido, (copy as { id: string }).id, 'draft'))!).flatMap(({ refits }) => refits)).toMatchObject([{ name: 'Nah dran' }]);
    // Taken anew it has the refits of now, and that is a change of the fit.
    const key = fitsOf(await draftOf(id)).find(({ shipTypeId }) => shipTypeId === 587)!.key;
    const far = await hangar(fido, '[Rifter, Weit weg]\nGyrostabilizer I');
    await setRefit(sql, fido, far, main);
    await addFits(sql, fido, id, { fitIds: [main] }, key);
    expect(await refitNames()).toEqual(['Weit weg']);
    await published(id);
    expect((await differenceOf(sql, fido, (await getDoctrine(sql, fido, id))!))!.changed.map((fit) => fit.key)).toEqual([key]);

    const draft = await draftOf(id);
    const input = inputOf(draft);
    await saveDraft(sql, fido, id, { ...input, positions: input.positions.map((position) => ({ ...position, fits: position.fits.map((fit) => ({ ...fit, withoutRefits: true })) })) }, draft.revision);
    expect(await refitNames()).toEqual([]);
    expect(await getDoctrineFit(sql, fido, alone)).toBeNull();
  });

  test('a fit of somebody else and an unknown one are the same', async () => {
    const id = await drafted(fido, '');
    const foreign = await addFits(sql, fido, id, { fitIds: [await hangar(alpha, RIFTER)] });
    expect(foreign).toEqual(await addFits(sql, fido, id, { fitIds: [UNKNOWN] }));
    expect(foreign).toMatchObject({ added: 0, refused: [{ name: '1 Fit' }] });
  });

  test('pasted: good ones are taken, refused ones are named, and what is left out is said', async () => {
    const id = await drafted(fido, '');
    const result = await addFits(sql, fido, id, { text: `${RIFTER}\n\n[Nichtsschiff, kaputt]\nDamage Control I\n\n${PUNISHER}\nGibtsnicht II` });
    expect(result).toMatchObject({ added: 2, refused: [{ name: '[Nichtsschiff, kaputt]', reason: expect.stringMatching(/./) }], incomplete: [{ name: 'Zweiter', missing: expect.stringContaining('Gibtsnicht II') }] });
    expect((await draftOf(id)).positions).toHaveLength(2);
    await expect(addFits(sql, fido, id, { text: 'x'.repeat(262_145) })).rejects.toThrow('256 KB');
    const big = await addFits(sql, fido, id, { text: `[Rifter, groß]\n${'x'.repeat(70_000)}` });
    expect(big).toMatchObject({ added: 0, refused: [{ name: '[Rifter, groß]' }] });
  });

  test('what stands before the first fit is named, and a head that is broken takes no parts to the fit before it', async () => {
    const id = await drafted(fido, '');
    expect(await addFits(sql, fido, id, { text: `Für heute:\nDamage Control I\n\n[Rifter ohne Komma]\n1MN Afterburner I\n\n${PUNISHER}\n\n[Rifter, ohne Ende\n1MN Afterburner I` })).toMatchObject({
      added: 1, incomplete: [],
      refused: [{ name: 'Für heute:', reason: expect.stringContaining('vor dem ersten Fit') }, { name: '[Rifter ohne Komma]' }, { name: '[Rifter, ohne Ende' }],
    });
    expect((await draftOf(id)).positions[0]!.fits[0]!.esf).toBe((await readFit(PUNISHER)).esf);
  });

  test('a head behind other signs is added like any other', async () => {
    const id = await drafted(fido, '');
    expect(await addFits(sql, fido, id, { text: `${RIFTER}\n\n\`\`\`${PUNISHER}` })).toEqual({ added: 2, refused: [], incomplete: [] });
    expect((await draftOf(id)).positions.map(({ fits }) => fits[0]!.esf)).toEqual([(await readFit(RIFTER)).esf, (await readFit(PUNISHER)).esf]);
  });

  test('a remark with a bracket stays with its fit and is named, and a head that is misspelt does not join the fit before', async () => {
    const id = await drafted(fido, '');
    const rows = RIFTER.split('\n');
    const text = [...rows.slice(0, 2), 'Rigs [T1, billig]', ...rows.slice(2), '', '[Riftr, B]', 'Gyrostabilizer I'].join('\n');
    expect(await addFits(sql, fido, id, { text })).toMatchObject({
      added: 1, incomplete: [{ name: 'Example', missing: expect.stringContaining('Rigs [T1, billig]') }], refused: [{ name: '[Riftr, B]' }],
    });
    expect((await draftOf(id)).positions.map(({ fits }) => fits[0]!.esf)).toEqual([(await readFit(RIFTER)).esf]);
  });

  test('a line that ends a fit too early says how many lines are missing after it', async () => {
    const id = await drafted(fido, '');
    expect(await addFits(sql, fido, id, { text: `[Musik]\nHallo\n[Rifter, A]\nDamage Control I\n[12:34] Kim: und\n1MN Afterburner I\n\nWarp Scrambler I\n[Emplacement vide]\nGyrostabilizer I\n[Ende]` })).toEqual({
      added: 1, incomplete: [],
      refused: [
        { name: '[Musik]', reason: 'Das ist kein Kopf wie [Rifter, Name]. Die Zeile danach gehört zu keinem Fit.' },
        { name: '[12:34] Kim: und', reason: 'Das ist kein Kopf wie [Rifter, Name]. Die 2 Zeilen danach fehlen jetzt, sieh beim Fit davor nach.' },
        { name: '[Emplacement vide]', reason: 'Das ist kein Kopf wie [Rifter, Name]. Die Zeile danach fehlt jetzt, sieh beim Fit davor nach.' },
        { name: '[Ende]', reason: 'Das ist kein Kopf wie [Rifter, Name].' },
      ],
    });
  });

  test('lines that are no heads take no places and no readings, and thousands of them stay a short list', async () => {
    const id = await drafted(fido, '');
    const chat = (count: number) => '[12:10] Kim\nja\n'.repeat(count);
    const some = await addFits(sql, fido, id, { text: `${chat(18)}[Rifter, A]` });
    expect(some).toMatchObject({ added: 1, refused: { length: 18 } });
    const many = await addFits(sql, fido, id, { text: `${chat(10_000)}[Rifter, B]` });
    expect(many).toMatchObject({ added: 1, refused: { length: 21 } });
    expect((many as { refused: unknown[] }).refused.at(-1)).toEqual({ name: '9980 weitere Zeilen mit [', reason: 'Auch das sind keine Köpfe. Die 9980 Zeilen danach fehlen jetzt.' });
    expect(JSON.stringify([some, many])).not.toContain('gehen nicht');
  });

  test('when the readings of the minute end within a text, all that is left is named', async () => {
    const account = await place(sql, FREYA);
    await sql`insert into membership (room_id, character_id) values (${room}, ${FREYA})`;
    await sql`insert into appointment (room_id, character_id, role) values (${room}, ${FREYA}, 'fc')`;
    const id = await drafted(fido, '');
    for (let i = 0; i < 55; i++) await reading(account, async () => 1);
    const result = await addFits(sql, account, id, { text: Array.from({ length: 22 }, (_, i) => `[Rifter, ${i}]`).join('\n') });
    expect(result).toMatchObject({ added: 5, refused: [{ name: '[Rifter, 5]' }, { name: '14 weitere Fits' }, { name: '2 weitere Fits' }] });
  });

  test('two imports at once: the second one is told that there is no room any more', async () => {
    const id = await drafted(fido, '');
    const text = Array.from({ length: 15 }, (_, i) => `[Rifter, ${i}]`).join('\n');
    const results = await Promise.all([addFits(sql, fido, id, { text }), addFits(sql, manja, id, { text })]);
    expect(results).toEqual(expect.arrayContaining(['CHANGED', { added: 15, refused: [], incomplete: [] }]));
    expect((await draftOf(id)).positions).toHaveLength(15);
  });

  test('the content of a fit has the name of the doctrine, whatever it was called before', async () => {
    const id = await drafted(fido, '');
    const fitId = await hangar(fido, RIFTER);
    await updateDetails(sql, fido, fitId, { name: 'Im Hangar "so"', note: '', tags: [] });
    await addFits(sql, fido, id, { fitIds: [fitId] });
    const one = async (doctrine = id) => (await draftOf(doctrine)).positions[0]!.fits[0]!;
    expect((await readFit((await one()).esf)).name).toBe('Im Hangar "so"');
    for (const name of ['Neutral', 'a "b" \\ $& $1 [c], # 2x d', '""']) {
      const { esf: before, key } = await one();
      const draft = await draftOf(id);
      await saveDraft(sql, fido, id, { ...inputOf(draft), positions: [{ role: 'other', count: 1, required: true, fits: [{ key, name, note: '' }] }] }, draft.revision);
      const after = await readFit((await one()).esf);
      expect([after.name, after.eft.split('\n').slice(1)]).toEqual([name, (await readFit(before)).eft.split('\n').slice(1)]);
    }
    await addFits(sql, fido, id, { fitIds: [fitId] }, (await one()).key);
    expect((await readFit((await one()).esf)).name).toBe('""');
    // Also one that was stored before this rule.
    await sql`update doctrine_fit set esf = ${(await readFit(RIFTER)).esf}`;
    const copied = await copyTo(sql, fido, id, room);
    if (typeof copied === 'string') throw new Error(copied);
    expect((await readFit((await one(copied.id)).esf)).name).toBe('""');
  });

  test('no more than 20 positions, and the rest is named', async () => {
    const id = await drafted(fido, '');
    const text = Array.from({ length: 23 }, (_, i) => `[Rifter, ${i}]`).join('\n');
    expect(await addFits(sql, fido, id, { text })).toMatchObject({ added: 20, refused: [{ name: '3 weitere Fits' }] });
    expect(await addFits(sql, fido, id, { text: '[Rifter, x]' })).toMatchObject({ added: 0, refused: [{ name: '1 weiterer Fit' }] });
  });

  test('the state of now from the hangar keeps key, place, name and note', async () => {
    const id = await drafted();
    const draft = await draftOf(id);
    const { key } = draft.positions[0]!.fits[0]!;
    await saveDraft(sql, fido, id, { ...inputOf(draft), positions: [{ role: 'tackle', count: 7, required: false, fits: [{ key, name: 'Tackler', note: 'nah ran' }] }] }, draft.revision);
    const fitId = await hangar(fido, PUNISHER);
    expect(await addFits(sql, fido, id, { fitIds: [fitId] }, key)).toMatchObject({ added: 1 });
    expect((await draftOf(id)).positions).toMatchObject([{ role: 'tackle', count: 7, required: false, fits: [{ key, name: 'Tackler', note: 'nah ran', shipTypeId: 597 }] }]);
    expect(await addFits(sql, fido, id, { fitIds: [fitId] }, UNKNOWN)).toBe('CHANGED');
  });

  test('limits of numbers and lengths, and hostile text stays text', async () => {
    const id = await drafted();
    const draft = await draftOf(id);
    const input = inputOf(draft);
    const position = input.positions[0]!;
    const keyed = (count: number) => Array.from({ length: count }, () => ({ key: crypto.randomUUID() as string, name: 'x', note: '' }));
    for (const wrong of [
      { ...input, name: '' }, { ...input, name: 'x'.repeat(201) }, { ...input, note: 'x'.repeat(5001) },
      ...[0, 257, 1.5, NaN].map((count) => ({ ...input, positions: [{ ...position, count }] })),
      { ...input, positions: [{ ...position, fits: [{ ...position.fits[0]!, note: 'x'.repeat(501) }] }] },
      { ...input, positions: [{ ...position, fits: [] }] }, { ...input, positions: [{ ...position, fits: keyed(6) }] },
      { ...input, positions: [position, position] }, { ...input, positions: [{ ...position, role: 'x' as never }] },
      { ...input, positions: Array.from({ length: 21 }, () => ({ ...position, fits: keyed(1) })) },
      { ...input, positions: Array.from({ length: 9 }, () => ({ ...position, fits: keyed(5) })) },
    ]) await expect(saveDraft(sql, fido, id, wrong, draft.revision), JSON.stringify(wrong).slice(0, 200)).rejects.toThrow(/./);
    // A key that is not in this doctrine is no way to a fit of another one.
    expect(await saveDraft(sql, fido, id, { ...input, positions: [{ ...position, fits: keyed(1) }] }, draft.revision)).toBe('CHANGED');
    const hostile = { ...input, name: 'a\nb\u202Ec', note: 'z1\r\nz2\u202E\u0000', positions: [{ ...position, fits: [{ ...position.fits[0]!, name: '[x]\n[Rifter, y]', note: 'q\u0007' }] }] };
    expect(await saveDraft(sql, fido, id, hostile, draft.revision)).toMatchObject({ revision: draft.revision + 1 });
    expect(await draftOf(id)).toMatchObject({ name: 'a bc', note: 'z1\nz2', positions: [{ fits: [{ name: '[x] [Rifter, y]', note: 'q' }] }] });
  });
});

describe('rights', () => {
  test('an FC writes drafts and gets 403 for publishing', async () => {
    const id = await drafted();
    const { revision } = await draftOf(id);
    expect(await publish(sql, fido, id, revision, '')).toBe('FORBIDDEN');
    for (const act of [() => setVisibility(sql, fido, id, 'fcs'), () => archive(sql, fido, id, true), () => remove(sql, fido, id)]) expect(await act()).toBe('FORBIDDEN');
    expect(await publish(sql, manja, id, revision, 'los')).toEqual({ version: 1 });
  });

  test('a member gets 404 for drafts and for nur für FCs, also by version number and by the id of a fit', async () => {
    const id = await drafted();
    const gone = async (version?: number | 'draft') => expect(await getDoctrine(sql, alpha, id, version)).toBeNull();
    const fitOf = async () => (await draftOf(id)).positions[0]!.fits[0]!.id;
    for (const version of [undefined, 1, 'draft'] as const) await gone(version);
    expect(await getDoctrineFit(sql, alpha, await fitOf())).toBeNull();
    expect(await doctrinesIn(sql, alpha, room)).toEqual([]);
    expect(await saveDraft(sql, alpha, id, inputOf(await draftOf(id)), 1)).toBe('NOT_FOUND');
    await published(id);
    expect(await getDoctrine(sql, alpha, id)).toMatchObject({ version: 1, right: 'read', hasDraft: false });
    expect(await getDoctrineFit(sql, alpha, await fitOf())).toMatchObject({ name: 'Example' });
    await touched(id, 'nur im Entwurf');
    await gone('draft');
    await gone(2);
    expect(JSON.stringify([await getDoctrine(sql, alpha, id), await doctrinesIn(sql, alpha, room)])).not.toMatch(/nur im Entwurf|"hasDraft":true/);
    expect(await getDoctrineFit(sql, alpha, await fitOf())).toBeNull();
    expect(await setVisibility(sql, manja, id, 'fcs')).toBe(true);
    for (const version of [undefined, 1, 'draft'] as const) await gone(version);
    const [{ fit }] = (await sql`select doctrine_fit.id as fit from doctrine_fit join doctrine_version on doctrine_version.id = version_id where number = 1`) as unknown as [{ fit: string }];
    expect(await getDoctrineFit(sql, alpha, fit)).toBeNull();
    expect(await getDoctrineFit(sql, fido, fit)).not.toBeNull();
    for (const act of [() => publish(sql, alpha, id, 1, ''), () => setVisibility(sql, alpha, id, 'all'), () => archive(sql, alpha, id, true), () => remove(sql, alpha, id), () => restore(sql, alpha, id), () => copyTo(sql, alpha, id, room)]) expect(await act()).toBe('NOT_FOUND');
    expect(await doctrinesIn(sql, alpha, room)).toEqual([]);
    expect(await doctrinesIn(sql, fido, room)).toMatchObject([{ id, visibility: 'fcs', hasDraft: true, ships: [{ typeId: 587, count: 1 }] }]);
  });

  test('the fits of all groups: only the newest version, and only what each may read', async () => {
    const names = async (account: string) => (await sharedFits(sql, account)).map(({ name }) => name);
    const id = await drafted(fido, `${RIFTER}\n\n${PUNISHER}`);
    // Not even for who writes: a draft is no fit to fly.
    for (const account of [fido, alpha, gero]) expect(await names(account)).toEqual([]);
    await published(id);
    expect(await sharedFits(sql, alpha)).toMatchObject([{ name: 'Example', shipTypeId: 587, doctrine: 'Nachtflotte', roomId: room, kind: 'corporation' }, { name: 'Zweiter' }]);
    const draft = inputOf(await draftOf(id));
    await saveDraft(sql, fido, id, { ...draft, name: 'Morgen', positions: draft.positions.slice(0, 1) }, (await draftOf(id)).revision);
    expect((await sharedFits(sql, fido)).map(({ doctrine }) => doctrine)).toEqual(['Nachtflotte', 'Nachtflotte']);
    await published(id);
    expect(await sharedFits(sql, alpha)).toMatchObject([{ name: 'Example', doctrine: 'Morgen' }]);
    expect(await getDoctrineFit(sql, alpha, (await sharedFits(sql, alpha))[0]!.id)).toMatchObject({ name: 'Example', shipTypeId: 587 });
    expect(await names(gero)).toEqual([]);

    await setVisibility(sql, manja, id, 'fcs');
    expect([await names(alpha), await names(fido)]).toEqual([[], ['Example']]);
    // She leads, but EVE is not asked here whether she still does.
    expect(await names(mara)).toEqual([]);
    await setVisibility(sql, manja, id, 'all');
    expect(await names(mara)).toEqual(['Example']);

    await sql`insert into room_ban (room_id, kind, eve_id, name, by_lead) values (${room}, 'character', ${ALPHA}, 'Alpha', true)`;
    expect([await names(alpha), await names(fido)]).toEqual([[], ['Example']]);
    await archive(sql, manja, id, true);
    expect(await names(fido)).toEqual([]);
    await archive(sql, manja, id, false);
    await remove(sql, manja, id);
    expect(await names(fido)).toEqual([]);
  });

  test('nobody outside and nobody who is banned sees anything, and it is the same as one that never was', async () => {
    const id = await drafted();
    await published(id);
    for (const [account, wanted] of [[gero, id], [gero, UNKNOWN], [alpha, UNKNOWN]] as const) {
      expect(await getDoctrine(sql, account, wanted)).toBeNull();
      expect(await saveDraft(sql, account, wanted, { name: 'x', note: '', positions: [] }, 1)).toBe('NOT_FOUND');
      expect(await remove(sql, account, wanted)).toBe('NOT_FOUND');
      expect(await addFits(sql, account, wanted, { text: RIFTER })).toBe('NOT_FOUND');
    }
    expect(await createDoctrine(sql, gero, room, 'x')).toBe('NOT_FOUND');
    expect(await createDoctrine(sql, alpha, room, 'x')).toBe('FORBIDDEN');
    expect(await doctrinesIn(sql, gero, room)).toEqual([]);
    // Who has left still reads with the corporation, and nothing but that.
    await leaveRoom(sql, fido, room, FIDO);
    expect(await getDoctrine(sql, fido, id)).toMatchObject({ right: 'read' });
    expect(await getDoctrine(sql, fido, id, 'draft')).toBeNull();
    expect(await saveDraft(sql, fido, id, { name: 'x', note: '', positions: [] }, 1)).toBe('FORBIDDEN');
    await sql`insert into room_ban (room_id, kind, eve_id, name, by_lead) values (${room}, 'character', ${FIDO}, 'Fido', true)`;
    expect(await getDoctrine(sql, fido, id)).toBeNull();
    expect(await saveDraft(sql, fido, id, { name: 'x', note: '', positions: [] }, 1)).toBe('NOT_FOUND');
    expect(await doctrinesIn(sql, fido, room)).toEqual([]);
  });

  test('a lead that is not proven any more sees no draft and nothing only for FCs', async () => {
    const id = await drafted();
    await place(sql, EMIL);
    await sql`insert into membership (room_id, character_id) values (${room}, ${EMIL})`;
    await sql`insert into character_token (character_id, ciphertext, key_id, scopes) values (${EMIL}, 'x', 'k1', '{esi-characters.read_corporation_roles.v1}')`;
    await directorOnce(sql, EMIL);
    const [{ emil }] = (await sql`select account_id as emil from character where id = ${EMIL}`) as unknown as [{ emil: string }];
    // By the answer of 20 hours ago he leads, and may read what a lead may read. Nobody has asked again yet.
    expect((await sql`select from room_access where character_id = ${EMIL} and is_lead`).length).toBe(1);
    const draft = await draftOf(id);
    expect(await getDoctrine(sql, emil, id, 'draft')).toBeNull();
    expect(await getDoctrineFit(sql, emil, draft.positions[0]!.fits[0]!.id)).toBeNull();
    expect(await saveDraft(sql, emil, id, inputOf(draft), draft.revision)).toBe('NOT_FOUND');
    expect(await doctrinesIn(sql, emil, room)).toEqual([]);
  });

  test('nobody deletes while EVE does not confirm where they belong', async () => {
    const id = await drafted();
    await age(sql, '61 minutes', MANJA);
    const works = eve.fail('POST /characters/affiliation', 503);
    expect(await setVisibility(sql, manja, id, 'fcs')).toBe(true);
    expect(await remove(sql, manja, id)).toBe('STALE');
    works();
    expect(await draftOf(id)).not.toBeNull();
  });
});

describe('drafts and versions', () => {
  test('of two editors the second one is told, and nothing is written over', async () => {
    const id = await drafted();
    const draft = await draftOf(id);
    const [first, second] = [{ ...inputOf(draft), note: 'erste' }, { ...inputOf(draft), note: 'zweite' }];
    expect(await saveDraft(sql, fido, id, first, draft.revision)).toEqual({ revision: draft.revision + 1 });
    expect(await saveDraft(sql, manja, id, second, draft.revision)).toBe('CHANGED');
    expect((await draftOf(id)).note).toBe('erste');
    // Publishing what one has not seen.
    expect(await publish(sql, manja, id, draft.revision, '')).toBe('CHANGED');
    expect(await publish(sql, manja, id, draft.revision + 1, '')).toEqual({ version: 1 });
    // The draft is gone with it, so there is nothing to publish.
    expect(await publish(sql, manja, id, (await draftOf(id)).revision, '')).toBe('NOTHING');
  });

  test('a published version never changes, writing goes on from the newest one with the same keys and new ids', async () => {
    const id = await drafted();
    await published(id, 'der Anfang');
    const first = await getDoctrine(sql, alpha, id, 1);
    expect(first).toMatchObject({ version: 1, change: 'der Anfang', publishedAt: expect.any(Date) });
    const keys = await keysOf(id);
    await touched(id);
    await addFits(sql, fido, id, { text: PUNISHER });
    expect((await keysOf(id))[0]).toBe(keys[0]);
    expect((await draftOf(id)).positions[0]!.fits[0]!.id).not.toBe(first!.positions[0]!.fits[0]!.id);
    const revisionLess = ({ revision: _, versions: __, ...doctrine }: NonNullable<typeof first>) => doctrine;
    expect(revisionLess((await getDoctrine(sql, alpha, id))!)).toEqual(revisionLess(first!));
    expect(await published(id)).toBe(2);
    expect(revisionLess((await getDoctrine(sql, alpha, id, 1))!)).toEqual(revisionLess(first!));
    const second = (await getDoctrine(sql, alpha, id))!;
    expect(second.versions).toEqual([2, 1]);
    expect(await differenceOf(sql, alpha, second)).toMatchObject({ added: [{ name: 'Zweiter' }], changed: [], removed: [] });
    expect(await differenceOf(sql, alpha, first!)).toBeNull();
    // An FC sees what the draft would change.
    await touched(id);
    expect(await differenceOf(sql, fido, await draftOf(id))).toMatchObject({ added: [], changed: [], removed: [] });
    await expect(sql`insert into doctrine_version (doctrine_id, name) values (${id}, 'zweiter Entwurf')`).rejects.toThrow(/unique/);
  });

  test('the 21st version removes the oldest', async () => {
    const id = await drafted();
    await published(id);
    await touched(id);
    await published(id);
    await sql`update doctrine_version set number = 20 where number = 2`;
    await sql`insert into doctrine_version (doctrine_id, number, published_at, name) select ${id}, n, now(), 'alt' from generate_series(2, 19) n`;
    await touched(id);
    expect(await published(id)).toBe(21);
    expect((await getDoctrine(sql, alpha, id))!.versions).toEqual(Array.from({ length: 20 }, (_, i) => 21 - i));
    expect(await getDoctrine(sql, alpha, id, 1)).toBeNull();
    expect((await sql`select count(*)::int as n from doctrine_fit`)[0]!.n).toBe(2);
  });

  test('an empty one is not published, and not more than 20 a day in a room', async () => {
    const empty = await drafted(fido, '');
    expect(await publish(sql, manja, empty, (await draftOf(empty)).revision, '')).toBe('EMPTY');
    const id = await drafted();
    await sql`insert into room_log (room_id, kind, at) select ${room}, 'published', now() - interval '23 hours' from generate_series(1, 19)`;
    await sql`insert into room_log (room_id, kind, at) values (${room}, 'published', now() - interval '25 hours')`;
    expect(await published(id)).toBe(1);
    await touched(id);
    expect(await publish(sql, manja, id, (await draftOf(id)).revision, '')).toBe('TOO_MANY');
    await expect(publish(sql, manja, id, 1, 'x'.repeat(501))).rejects.toThrow('zu lang');
  });
});

describe('in the room', () => {
  test('the log names who has published, changed who sees it, archived, deleted and restored', async () => {
    const id = await drafted();
    await published(id);
    await setVisibility(sql, manja, id, 'fcs');
    // Nothing happens twice.
    await setVisibility(sql, manja, id, 'fcs');
    await archive(sql, manja, id, true);
    expect(await getDoctrine(sql, fido, id)).toMatchObject({ archived: true, visibility: 'fcs' });
    expect(await remove(sql, manja, id)).toBe(true);
    expect(await getDoctrine(sql, fido, id)).toBeNull();
    expect(await restore(sql, manja, id)).toBe('NOT_FOUND');
    expect(await doctrinesIn(sql, manja, room)).toEqual([]);
    expect(await doctrinesIn(sql, mara, room)).toMatchObject([{ id, deletedAt: expect.any(Date) }]);
    expect(await restore(sql, mara, id)).toBe(true);
    expect(await getDoctrine(sql, fido, id)).not.toBeNull();
    expect(await logged()).toEqual([
      ...['published', 'visibility', 'archived', 'deleted'].map((kind) => ({ kind, actor: MANJA, doctrine: id })), { kind: 'restored', actor: MARA, doctrine: id },
    ]);
  });

  test('one that was never published is gone at once, and the log keeps it', async () => {
    const id = await drafted();
    expect(await remove(sql, manja, id)).toBe(true);
    expect(await sql`select from doctrine`).toHaveLength(0);
    expect(await restore(sql, mara, id)).toBe('NOT_FOUND');
    expect(await logged()).toEqual([{ kind: 'deleted', actor: MANJA, doctrine: id }]);
  });

  test('of those that are deleted a room keeps 100, the oldest goes first', async () => {
    const other = await placeRoom(sql, 'friends', [GERO], { account: gero, lead: GERO });
    await sql`insert into doctrine (room_id, deleted_at) select ${other}, now() - interval '9 days' from generate_series(1, 3)`;
    await sql`insert into doctrine (room_id, deleted_at) select ${room}, now() - n * interval '1 hour' from generate_series(1, 101) n`;
    const id = await drafted();
    await published(id);
    expect(await remove(sql, manja, id)).toBe(true);
    const kept = await sql<{ id: string; hours: number }[]>`select id, round(extract(epoch from now() - deleted_at) / 3600)::int as hours from doctrine where room_id = ${room} order by deleted_at desc`;
    expect([kept[0]!.id, kept.length, kept.at(-1)!.hours]).toEqual([id, 100, 99]);
    expect(await sql`select from doctrine where room_id = ${other}`).toHaveLength(3);
    expect(await restore(sql, mara, id)).toBe(true);
  });

  test('a deleted one comes back for 30 days, then the cleanup takes it', async () => {
    const id = await drafted();
    await published(id);
    await remove(sql, manja, id);
    await sql`update doctrine set deleted_at = now() - interval '29 days'`;
    expect(await cleanUp(sql, new Date(), { skipAccounts: true })).toMatchObject({ doctrines: 0, failed: 0 });
    await sql`update doctrine set deleted_at = now() - interval '31 days'`;
    expect(await restore(sql, mara, id)).toBe('NOT_FOUND');
    expect(await doctrinesIn(sql, mara, room)).toEqual([]);
    expect(await cleanUp(sql, new Date(), { skipAccounts: true })).toMatchObject({ doctrines: 1, failed: 0 });
    expect((await sql`select from doctrine_fit`).length).toBe(0);
  });

  test('100 in a room without those that are deleted', async () => {
    const id = await drafted();
    await published(id);
    await remove(sql, manja, id);
    await sql`insert into doctrine (room_id) select ${room} from generate_series(1, 100)`;
    expect(await createDoctrine(sql, fido, room, 'x')).toBe('FULL');
    expect(await restore(sql, mara, id)).toBe('FULL');
    await sql`delete from doctrine where id in (select id from doctrine where deleted_at is null limit 1)`;
    expect(await restore(sql, mara, id)).toBe(true);
  });

  test('copying needs the right in both rooms and copies no history', async () => {
    const id = await drafted();
    await published(id, 'alt');
    await touched(id, 'neu');
    await published(id, 'geheime Änderung');
    await touched(id, 'nur Entwurf');
    const circle = await placeRoom(sql, 'friends', [FIDO, ALPHA, GERO], { account: gero, lead: GERO });
    expect(await copyTo(sql, fido, id, circle)).toBe('FORBIDDEN');
    expect(await copyTo(sql, fido, id, UNKNOWN)).toBe('NOT_FOUND');
    expect(await copyTo(sql, mara, id, circle)).toBe('NOT_FOUND');
    await sql`insert into appointment (room_id, character_id, role) values (${circle}, ${FIDO}, 'fc'), (${circle}, ${ALPHA}, 'fc')`;
    // Reads it here, and writes there.
    expect(await copyTo(sql, alpha, id, circle)).toBe('FORBIDDEN');
    const copied = await copyTo(sql, fido, id, circle);
    if (typeof copied === 'string') throw new Error(copied);
    const copy = (await getDoctrine(sql, gero, copied.id))!;
    expect(copy).toMatchObject({ roomId: circle, version: null, versions: [], note: 'neu', change: '', visibility: 'all' });
    expect(copy.positions[0]!.fits[0]!.key).not.toBe((await keysOf(id))[0]);
    // Nothing in the log says that one of the members has brought it.
    expect(await logged()).toHaveLength(2);
  });

  test('deleting the account leaves the doctrine without the name of its creator', async () => {
    const id = await drafted();
    await published(id);
    expect((await sql`select created_by from doctrine`)[0]!.created_by).toBe(FIDO);
    expect(await deleteAccount(sql, fido)).toMatchObject({ deleted: true });
    expect((await sql`select created_by from doctrine`)[0]!.created_by).toBeNull();
    expect(await getDoctrine(sql, alpha, id)).toMatchObject({ version: 1, positions: [{ fits: [{ name: 'Example' }] }] });
    await deleteAccount(sql, manja);
    expect(await logged()).toEqual([{ kind: 'published', actor: null, doctrine: id }]);
  });

  test('a circle that is deleted with its account takes its doctrines along', async () => {
    const circle = await placeRoom(sql, 'friends', [GERO, FIDO], { account: gero, lead: GERO });
    expect(await createDoctrine(sql, gero, circle, 'Kreis')).toMatchObject({ id: expect.any(String) });
    await deleteAccount(sql, gero);
    expect((await sql`select from doctrine`).length).toBe(0);
  });

  test('the export has what the own characters have begun, as long as they may see it', async () => {
    const exported = async (account: string) => (JSON.parse(await new Response(await exportAccount(sql, account)).text()) as AccountExport).doctrines;
    const id = await drafted();
    await published(id);
    await touched(id, 'mein Entwurf');
    expect(await exported(fido)).toMatchObject([{ characterId: FIDO, state: { id, version: 1, positions: [{ fits: [{ name: 'Example' }] }] }, draft: { version: null, note: 'mein Entwurf' } }]);
    expect(await exported(manja)).toEqual([]);
    // Not an FC any more: only what everybody sees.
    await sql`delete from appointment where character_id = ${FIDO}`;
    const [mine] = await exported(fido);
    expect([mine!.state.version, mine!.draft]).toEqual([1, null]);
    // Who has left still reads it with the corporation, until a ban.
    await leaveRoom(sql, fido, room, FIDO);
    expect(await exported(fido)).toMatchObject([{ draft: null }]);
    await sql`insert into room_ban (room_id, kind, eve_id, name, by_lead) values (${room}, 'character', ${FIDO}, 'Fido', true)`;
    expect(await exported(fido)).toEqual([]);
  });
});
