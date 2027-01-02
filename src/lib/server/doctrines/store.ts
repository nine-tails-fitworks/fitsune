import { z } from 'zod';
import { MAX_ALTERNATIVES, MAX_COUNT, MAX_DELETED, MAX_DOCTRINES, MAX_FITS, MAX_POSITIONS, RESTORE_DAYS, ROLES, type Doctrine, type DoctrineFit, type DoctrineRefit, type Position, type Role } from '../../doctrine/types.ts';
import { texts } from '../../i18n.ts';
import type { RoomKind } from '../../rooms/texts.ts';
import { oneLine } from '../../sim/engine.ts';
import type { Query, Sql } from '../db.ts';
import { FitRefused, nameSchema, noteSchema, renamedEsf } from '../fits/store.ts';
import { inRoom, leadIsProven, type Actor, type Rank, type Right } from '../rooms/access.ts';
import { writeLog, type LogKind } from '../rooms/log.ts';
import { forgetAnswers } from './readiness.ts';
import type { Refusal } from '../rooms/rooms.ts';

export type { Refusal };
/** What somebody who writes decides. The fits themselves come from the server, by their key. */
export type DraftInput = { name: string; note: string; positions: { role: Role; count: number; required: boolean; fits: { key: string; name: string; note: string; /** Takes its refits out. */ withoutRefits?: boolean }[] }[] };

const TEXTS = texts({
  de: {
    count: `Die Anzahl muss eine ganze Zahl von 1 bis ${MAX_COUNT} sein.`,
    alternatives: `Zu einer Position gehören höchstens ${MAX_ALTERNATIVES} Fits.`,
    positions: `Mehr als ${MAX_POSITIONS} Positionen gehen nicht.`,
    fits: `Mehr als ${MAX_FITS} Fits gehen nicht.`,
    twice: 'Ein Fit steht doppelt da.',
  },
  en: {
    count: `The number must be a whole number from 1 to ${MAX_COUNT}.`,
    alternatives: `A position can have at most ${MAX_ALTERNATIVES} fits.`,
    positions: `You cannot have more than ${MAX_POSITIONS} positions.`,
    fits: `You cannot have more than ${MAX_FITS} fits.`,
    twice: 'A fit is there twice.',
  },
});
/** Read for each check, in the language of whoever has sent it. */
const says = (key: keyof typeof TEXTS) => ({ error: () => TEXTS[key] });
const COUNT = says('count');
const draftSchema = z.object({
  name: nameSchema,
  note: noteSchema(5000),
  positions: z
    .array(
      z.object({
        role: z.enum(ROLES),
        count: z.number(COUNT).int(COUNT).min(1, COUNT).max(MAX_COUNT, COUNT),
        required: z.boolean(),
        fits: z.array(z.object({ key: z.uuid(), name: nameSchema, note: noteSchema(500), withoutRefits: z.boolean().optional() })).min(1).max(MAX_ALTERNATIVES, says('alternatives')),
      }),
    )
    .max(MAX_POSITIONS, says('positions'))
    .refine((positions) => positions.flatMap(({ fits }) => fits).length <= MAX_FITS, says('fits'))
    .refine((positions) => new Set(positions.flatMap(({ fits }) => fits.map(({ key }) => key))).size === positions.flatMap(({ fits }) => fits).length, says('twice')),
});

/** Throws FitRefused with the first thing that is wrong. */
export function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new FitRefused(400, parsed.error.issues[0]!.message);
  return parsed.data;
}

/**
 * What this account may do in each of its rooms. `unproven`: rooms in which nobody has just made sure that it still
 * leads, see leadIsProven. There it has only what it was appointed to.
 */
const mine = (sql: Query, accountId: string, unproven: string[]) => sql`(
  select room_id, bool_or(is_fc and held) as fc, bool_or(is_manager and held) as manager, bool_or(is_lead and held) as lead
  from room_access cross join lateral (select not is_lead or room_id <> all(${unproven}::uuid[]) as held) proof
  where account_id = ${accountId} group by room_id) mine`;
const visible = (sql: Query) => sql`(doctrine.deleted_at is null and (mine.fc or visibility = 'all'
  and exists (select from doctrine_version where doctrine_id = doctrine.id and number is not null)))`;

/** Whose lead of the room of this doctrine is not proven. Null: no such doctrine in any room of this account. */
async function roomOf(sql: Sql, accountId: string, id: string): Promise<{ roomId: string; unproven: string[] } | null> {
  const [found] = await sql<{ roomId: string }[]>`select room_id as "roomId" from doctrine
    where id = ${id} and exists (select from room_access where room_access.room_id = doctrine.room_id and account_id = ${accountId})`;
  return found ? { ...found, unproven: await unprovenIn(sql, accountId, found.roomId) } : null;
}
const unprovenIn = async (sql: Sql, accountId: string, roomId: string) => ((await leadIsProven(sql, accountId, roomId)) ? [] : [roomId]);

const REFITS = (sql: Query) => sql`(select coalesce(json_agg(json_build_object('id', id, 'name', name, 'esf', esf) order by place), '[]')
  from doctrine_refit where fit_id = doctrine_fit.id)`;
const FITS = (sql: Query) => sql`(select json_agg(json_build_object('id', id, 'key', key, 'name', name, 'shipTypeId', ship_type_id, 'esf', esf, 'note', note, 'refits', ${REFITS(sql)}) order by place)
  from doctrine_fit where version_id = doctrine_position.version_id and position = doctrine_position.place)`;
const positionsOf = (sql: Query) => sql`(select coalesce(json_agg(json_build_object('role', role, 'count', count, 'required', required, 'fits', ${FITS(sql)}) order by place), '[]')
  from doctrine_position where version_id = version.id)`;

export type SeenDoctrine = Doctrine & {
  /** Only for saving: it says how often others have written. */
  revision: number;
  room: string;
  kind: RoomKind;
  right: Rank;
  hasDraft: boolean;
  /** The numbers of all that are published, newest first. */
  versions: number[];
};

/**
 * The newest published version, or the draft of one that was never published. 'draft' is where writing goes on: the
 * draft, or the newest version when there is none. Null: whatever this account may not see, for the same reason or not.
 */
export async function getDoctrine(sql: Sql, accountId: string, id: string, version?: number | 'draft'): Promise<SeenDoctrine | null> {
  const room = await roomOf(sql, accountId, id);
  return room && readDoctrine(sql, accountId, id, room.unproven, version);
}

/** For the export, which has asked for the proof before. */
export async function readDoctrine(sql: Query, accountId: string, id: string, unproven: string[], version?: number | 'draft'): Promise<SeenDoctrine | null> {
  const drafting = version === 'draft';
  const [found] = await sql<(SeenDoctrine & { fc: boolean; manager: boolean; lead: boolean })[]>`
    select doctrine.id, doctrine.room_id as "roomId", room.name as room, room.kind, visibility, archived, revision, fc, manager, lead,
      version.number as version, published_at as "publishedAt", version.name, version.note, change, ${positionsOf(sql)} as positions,
      fc and exists (select from doctrine_version where doctrine_id = doctrine.id and number is null) as "hasDraft",
      (select coalesce(json_agg(number order by number desc), '[]') from doctrine_version where doctrine_id = doctrine.id and number is not null) as versions
    from doctrine join room on room.id = doctrine.room_id join ${mine(sql, accountId, unproven)} on mine.room_id = doctrine.room_id
      cross join lateral (
        select * from doctrine_version where doctrine_id = doctrine.id and (fc or number is not null)
          and (${typeof version === 'number' ? version : null}::int is null or number = ${typeof version === 'number' ? version : null}::int)
        order by number is null ${drafting ? sql`desc` : sql`asc`}, number desc limit 1) version
    where doctrine.id = ${id} and ${visible(sql)} and (fc or ${!drafting})`;
  if (!found) return null;
  const { fc, manager, lead, ...doctrine } = found;
  return { ...doctrine, room: oneLine(doctrine.room), right: lead ? 'lead' : manager ? 'manager' : fc ? 'fc' : 'read' };
}

/** For the export: what the characters of this account have begun and may still see, and where their lead is not proven. */
export async function createdDoctrines(sql: Sql, accountId: string): Promise<{ created: { id: string; characterId: number; createdAt: Date }[]; unproven: string[] }> {
  const created = await sql<{ id: string; roomId: string; characterId: number; createdAt: Date }[]>`
    select doctrine.id, room_id as "roomId", created_by as "characterId", doctrine.created_at as "createdAt" from doctrine join character on character.id = created_by
    where account_id = ${accountId} and exists (select from room_access where room_access.room_id = doctrine.room_id and room_access.account_id = ${accountId})
    order by doctrine.created_at, doctrine.id`;
  const unproven = [];
  for (const roomId of new Set(created.map(({ roomId }) => roomId))) unproven.push(...(await unprovenIn(sql, accountId, roomId)));
  return { created, unproven };
}

/** Every fit of a version and every refit, by its own id. */
const EACH = (sql: Query) => sql`(select id, version_id, name, ship_type_id, esf from doctrine_fit
  union all select doctrine_refit.id, version_id, doctrine_refit.name, ship_type_id, doctrine_refit.esf from doctrine_refit join doctrine_fit on doctrine_fit.id = fit_id) each_fit`;
/** A single fit of any version this account may see, or one of its refits. */
export async function getDoctrineFit(sql: Sql, accountId: string, fitId: string): Promise<Pick<DoctrineFit, 'name' | 'shipTypeId' | 'esf'> | null> {
  const [found] = await sql<{ id: string }[]>`select doctrine_id as id from ${EACH(sql)} join doctrine_version on doctrine_version.id = version_id where each_fit.id = ${fitId}
    and exists (select from doctrine join room_access using (room_id) where doctrine.id = doctrine_id and account_id = ${accountId})`;
  const room = found && (await roomOf(sql, accountId, found.id));
  if (!room) return null;
  const [fit] = await sql<Pick<DoctrineFit, 'name' | 'shipTypeId' | 'esf'>[]>`
    select each_fit.name, ship_type_id as "shipTypeId", esf from ${EACH(sql)} join doctrine_version version on version.id = version_id join doctrine on doctrine.id = doctrine_id
      join ${mine(sql, accountId, room.unproven)} on mine.room_id = doctrine.room_id
    where each_fit.id = ${fitId} and ${visible(sql)} and (fc or number is not null)`;
  return fit ?? null;
}

export type SharedFit = Pick<DoctrineFit, 'id' | 'name' | 'shipTypeId'> & { refits: { id: string; name: string }[]; doctrine: string; roomId: string; room: string; kind: RoomKind; at: Date };

/**
 * The fits in the newest versions of all doctrines this account may read, the last published first, without drafts and
 * archived ones. EVE is not asked who still leads, so what only a CEO or director may see for that reason is left out.
 */
export async function sharedFits(sql: Query, accountId: string): Promise<SharedFit[]> {
  const rows = await sql<{ roomId: string }[]>`select distinct room_id as "roomId" from room_access where account_id = ${accountId} and is_lead and kind <> 'friends'`;
  const fits = await sql<SharedFit[]>`
    select doctrine_fit.id, doctrine_fit.name, ship_type_id as "shipTypeId", version.name as doctrine, room.id as "roomId", room.name as room, room.kind, published_at as at,
      (select coalesce(json_agg(json_build_object('id', id, 'name', name) order by place), '[]') from doctrine_refit where fit_id = doctrine_fit.id) as refits
    from doctrine join room on room.id = doctrine.room_id join ${mine(sql, accountId, rows.map(({ roomId }) => roomId))} on mine.room_id = doctrine.room_id
      cross join lateral (select * from doctrine_version where doctrine_id = doctrine.id and number is not null order by number desc limit 1) version
      join doctrine_fit on version_id = version.id
    where ${visible(sql)} and not archived
    order by published_at desc, doctrine.id, position, place`;
  return fits.map((fit) => ({ ...fit, doctrine: oneLine(fit.doctrine), room: oneLine(fit.room) }));
}

export type DoctrineEntry = Pick<Doctrine, 'id' | 'name' | 'visibility' | 'archived' | 'version' | 'publishedAt'> & {
  hasDraft: boolean;
  /** The hulls that are counted. */
  ships: { typeId: number; count: number }[];
  /** Only who leads sees one that is deleted, as long as it can come back. */
  deletedAt: Date | null;
};

/** By name, those that are deleted among them. */
export async function doctrinesIn(sql: Sql, accountId: string, roomId: string): Promise<DoctrineEntry[]> {
  return sql<DoctrineEntry[]>`
    select doctrine.id, version.name, visibility, archived, number as version, published_at as "publishedAt", deleted_at as "deletedAt",
      fc and exists (select from doctrine_version where doctrine_id = doctrine.id and number is null) as "hasDraft",
      (select coalesce(json_agg(json_build_object('typeId', ship_type_id, 'count', count) order by doctrine_position.place), '[]') from doctrine_position
        join doctrine_fit on doctrine_fit.version_id = doctrine_position.version_id and position = doctrine_position.place and doctrine_fit.place = 1
        where doctrine_position.version_id = version.id) as ships
    from doctrine join ${mine(sql, accountId, await unprovenIn(sql, accountId, roomId))} on mine.room_id = doctrine.room_id
      cross join lateral (select * from doctrine_version where doctrine_id = doctrine.id order by number is null, number desc limit 1) version
    where doctrine.room_id = ${roomId} and (${visible(sql)} or lead and deleted_at > now() - ${RESTORE_DAYS} * interval '1 day')
    order by version.name, doctrine.id`;
}

/** Where this account writes doctrines. */
export async function writableRooms(sql: Query, accountId: string): Promise<{ id: string; name: string; kind: RoomKind }[]> {
  const rows = await sql<{ id: string; name: string; kind: RoomKind }[]>`
    select distinct room.id, room.name, room.kind from room_access join room on room.id = room_id
    where room_access.account_id = ${accountId} and is_fc order by room.name, room.id`;
  return rows.map((row) => ({ ...row, name: oneLine(row.name) }));
}

type Locked = { id: string; roomId: string; revision: number; visibility: Doctrine['visibility']; archived: boolean };
/**
 * The only way to change a doctrine: `work` holds the right in the room and the row of the doctrine, in this order. One
 * that this account may not see is NOT_FOUND, whatever is asked for.
 */
export async function inDoctrine<T>(
  sql: Sql,
  accountId: string,
  id: string,
  need: Right,
  work: (tx: Query, doctrine: Locked, actor: Actor) => Promise<T>,
  options: { askFirst?: boolean; exclusive?: boolean; deleted?: boolean } = {},
): Promise<T | Refusal> {
  const room = await roomOf(sql, accountId, id);
  if (!room) return 'NOT_FOUND';
  const seen = await sql`select from doctrine join ${mine(sql, accountId, room.unproven)} on mine.room_id = doctrine.room_id
    where doctrine.id = ${id} and ${options.deleted ? sql`lead and deleted_at > now() - ${RESTORE_DAYS} * interval '1 day'` : visible(sql)}`;
  if (seen.length === 0) return 'NOT_FOUND';
  return inRoom<T | 'NOT_FOUND'>(sql, accountId, room.roomId, need, async (tx, actor) => {
    const [doctrine] = await tx<Locked[]>`select id, room_id as "roomId", revision, visibility, archived from doctrine
      where id = ${id} and room_id = ${room.roomId} and (deleted_at is not null) = ${options.deleted ?? false} for update`;
    return doctrine ? work(tx, doctrine, actor) : 'NOT_FOUND';
  }, options);
}

/** What is written gets new ids. */
export type Content = Pick<Doctrine, 'name' | 'note'> & { positions: (Omit<Position, 'fits'> & { fits: (Omit<DoctrineFit, 'id' | 'refits'> & { refits: Omit<DoctrineRefit, 'id'>[] })[] })[] };

/** Where writing goes on, after the lock on the doctrine. */
export async function contentOf(tx: Query, doctrineId: string): Promise<Content> {
  const [content] = await tx<Content[]>`select name, note, ${positionsOf(tx)} as positions from doctrine_version version
    where doctrine_id = ${doctrineId} order by number is null desc, number desc limit 1`;
  return content!;
}

/** Instead of the draft that is there, and the only way for a fit into a doctrine. Gives the new revision. */
export async function writeDraft(tx: Query, doctrineId: string, { name, note, positions }: Content): Promise<number> {
  await tx`delete from doctrine_version where doctrine_id = ${doctrineId} and number is null`;
  const [version] = await tx<{ id: string }[]>`insert into doctrine_version (doctrine_id, name, note) values (${doctrineId}, ${name}, ${note}) returning id`;
  if (positions.length > 0) {
    await tx`insert into doctrine_position ${tx(positions.map(({ role, count, required }, i) => ({ version_id: version!.id, place: i + 1, role, count, required })))}`;
    const fits = positions.flatMap(({ fits }, i) => fits.map((fit, j) => ({ ...fit, id: crypto.randomUUID(), position: i + 1, place: j + 1 })));
    await tx`insert into doctrine_fit ${tx(fits.map(({ id, position, place, key, name, shipTypeId, esf, note }) => (
      { id, version_id: version!.id, position, place, key, name, ship_type_id: shipTypeId, esf: renamedEsf({ name, esf }), note })))}`;
    const refits = fits.flatMap(({ id, refits }) => refits.map(({ name, esf }, i) => ({ fit_id: id, place: i + 1, name, esf: renamedEsf({ name, esf }) })));
    if (refits.length > 0) await tx`insert into doctrine_refit ${tx(refits)}`;
  }
  const [row] = await tx<{ revision: number }[]>`update doctrine set revision = revision + 1 where id = ${doctrineId} returning revision`;
  return row!.revision;
}

/** After an exclusive lock on the room. */
const isFull = async (tx: Query, roomId: string) =>
  (await tx<{ n: number }[]>`select count(*)::int as n from doctrine where room_id = ${roomId} and deleted_at is null`)[0]!.n >= MAX_DOCTRINES;

async function begin(sql: Sql, accountId: string, roomId: string, content: Content): Promise<{ id: string } | 'FULL' | Refusal> {
  return inRoom(sql, accountId, roomId, 'fc', async (tx, actor) => {
    if (await isFull(tx, roomId)) return 'FULL';
    const [created] = await tx<{ id: string }[]>`insert into doctrine (room_id, created_by) values (${roomId}, ${actor.characterId}) returning id`;
    await writeDraft(tx, created!.id, content);
    return { id: created!.id };
  }, { exclusive: true });
}

/** An empty draft. Throws FitRefused for a name that does not fit. */
export async function createDoctrine(sql: Sql, accountId: string, roomId: string, name: string): Promise<{ id: string } | 'FULL' | Refusal> {
  return begin(sql, accountId, roomId, { name: checked(nameSchema, name), note: '', positions: [] });
}

/** A draft with what is published, or else with the draft. Nobody learns from it that there is another one, or who has copied it. */
export async function copyTo(sql: Sql, accountId: string, id: string, roomId: string): Promise<{ id: string } | 'FULL' | Refusal> {
  // One room after the other: nobody waits for a second one while holding the first.
  const allowed = await inDoctrine<true>(sql, accountId, id, 'fc', async () => true);
  if (allowed !== true) return allowed;
  const source = await getDoctrine(sql, accountId, id);
  if (!source) return 'NOT_FOUND';
  const positions = source.positions.map((position) => ({ ...position, fits: position.fits.map((fit) => ({ ...fit, key: crypto.randomUUID() as string })) }));
  return begin(sql, accountId, roomId, { name: source.name, note: source.note, positions });
}

/** CHANGED: somebody has saved, added or published since `revision`. Throws FitRefused for what does not fit. */
export async function saveDraft(sql: Sql, accountId: string, id: string, draft: DraftInput, revision: number): Promise<{ revision: number } | 'CHANGED' | Refusal> {
  // Who may not write learns nothing about what is wrong with it.
  const parsed = draftSchema.safeParse(draft);
  return inDoctrine<{ revision: number } | 'CHANGED'>(sql, accountId, id, 'fc', async (tx, doctrine) => {
    if (doctrine.revision !== revision) return 'CHANGED';
    if (!parsed.success) throw new FitRefused(400, parsed.error.issues[0]!.message);
    const known = new Map((await contentOf(tx, id)).positions.flatMap(({ fits }) => fits.map((fit) => [fit.key, fit] as const)));
    const { name, note, positions } = parsed.data;
    if (positions.some(({ fits }) => fits.some(({ key }) => !known.has(key)))) return 'CHANGED';
    return { revision: await writeDraft(tx, id, { name, note, positions: positions.map((position) => ({
      ...position,
      fits: position.fits.map(({ withoutRefits, ...fit }) => {
        const stored = known.get(fit.key)!;
        return { ...stored, ...fit, refits: withoutRefits ? [] : stored.refits };
      }),
    })) }) };
  });
}

/** Nothing is changed and logged when it is like this already. */
const change = (
  sql: Sql, accountId: string, id: string, kind: LogKind, write: (tx: Query, doctrine: Locked) => Promise<{ count: number }>, options?: Parameters<typeof inDoctrine>[5],
): Promise<true | Refusal> =>
  inDoctrine<true>(sql, accountId, id, 'manager', async (tx, doctrine, actor) => {
    const { count } = await write(tx, doctrine);
    if (count > 0) {
      // Only one that is there for all gets answers, and then anew.
      await forgetAnswers(tx, id);
      await writeLog(tx, doctrine.roomId, { kind, actor: actor.characterId, doctrineId: id });
    }
    return true;
  }, options);

export const setVisibility = (sql: Sql, accountId: string, id: string, visibility: Doctrine['visibility']) =>
  change(sql, accountId, id, 'visibility', (tx) => tx`update doctrine set visibility = ${visibility} where id = ${id} and visibility <> ${visibility}`);

/** Out of the way, but there for all who could read it. With false back again. */
export const archive = (sql: Sql, accountId: string, id: string, archived: boolean) =>
  change(sql, accountId, id, archived ? 'archived' : 'restored', (tx) => tx`update doctrine set archived = ${archived} where id = ${id} and archived <> ${archived}`);

/**
 * For all, at once. Who leads can bring it back for RESTORE_DAYS, but not one that was never published, and only the
 * newest MAX_DELETED of the room: else copying and deleting would fill the database.
 */
export const remove = (sql: Sql, accountId: string, id: string) =>
  change(sql, accountId, id, 'deleted', async (tx, { roomId }) => {
    const { count } = await tx`delete from doctrine where id = ${id} and not exists (select from doctrine_version where doctrine_id = doctrine.id and number is not null)`;
    if (count === 0) {
      await tx`update doctrine set deleted_at = now() where id = ${id}`;
      await tx`delete from doctrine where id in (select id from doctrine where room_id = ${roomId} and deleted_at is not null order by deleted_at desc, id offset ${MAX_DELETED})`;
    }
    return { count: 1 };
  }, { askFirst: true, exclusive: true });

export const restore = (sql: Sql, accountId: string, id: string): Promise<true | 'FULL' | Refusal> =>
  inDoctrine<true | 'FULL'>(sql, accountId, id, 'lead', async (tx, { roomId }, actor) => {
    if (await isFull(tx, roomId)) return 'FULL';
    await tx`update doctrine set deleted_at = null where id = ${id}`;
    await writeLog(tx, roomId, { kind: 'restored', actor: actor.characterId, doctrineId: id });
    return true;
  }, { exclusive: true, deleted: true });
