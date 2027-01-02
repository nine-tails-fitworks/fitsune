import { z } from 'zod';
import { esfOf } from '../../doctrine/text.ts';
import { number } from '../../bench/format.ts';
import { texts } from '../../i18n.ts';
import { oneLine } from '../../sim/engine.ts';
import type { Query, Sql } from '../db.ts';
import type { ReadFit } from './reader.ts';

export type StoredFit = {
  id: string;
  name: string;
  shipTypeId: number;
  note: string;
  tags: string[];
  origin: 'editor' | 'text' | 'game' | 'library' | 'advisor' | 'doctrine';
  updatedAt: Date;
  /** The version `esf` is from, and the newest one. */
  version: number;
  newest: number;
  esf: string;
};
export type FitVersion = { number: number; createdAt: Date };

export const MAX_FITS = 2000;
/** Their page calculates all of them. */
export const MAX_REFITS = 10;
export const MAX_VERSIONS = 50;
/** Of all fits of an account together. Beyond it the oldest go, but the newest of each fit always stays. */
export const MAX_ALL_VERSIONS = 10_000;

const TEXTS = texts({
  de: {
    oldName: (name: string) => `Aus „${name}“ lässt sich der frühere Name nicht sicher entfernen. Füge den Fit als Text neu ein.`,
    nameTooLong: 'Der Name ist zu lang (höchstens 200 Zeichen).',
    noName: 'Der Name fehlt.',
    noteTooLong: (max: number) => `Die Notiz ist zu lang (höchstens ${number(max)} Zeichen).`,
    tooManyTags: 'Das sind zu viele Tags (höchstens 20).',
    tagTooLong: 'Ein Tag ist zu lang (höchstens 50 Zeichen).',
    tooMany: `Du hast schon ${MAX_FITS} Fits. Lösche einen, bevor du einen neuen anlegst.`,
    tooManyRefits: `Ein Fit hat höchstens ${MAX_REFITS} Refits.`,
    noRefit: 'Das geht nicht: Ein Refit braucht dasselbe Schiff, und weder ein Refit noch ein Fit mit eigenen Refits kann dazukommen.',
  },
  en: {
    oldName: (name) => `The earlier name cannot be removed safely from “${name}”. Paste the fit again as text.`,
    nameTooLong: 'The name is too long (at most 200 characters).',
    noName: 'The name is missing.',
    noteTooLong: (max) => `The note is too long (at most ${number(max)} characters).`,
    tooManyTags: 'These are too many tags (at most 20).',
    tagTooLong: 'A tag is too long (at most 50 characters).',
    tooMany: `You already have ${MAX_FITS} fits. Delete one before you create a new one.`,
    tooManyRefits: `A fit has at most ${MAX_REFITS} refits.`,
    noRefit: 'This is not possible: a refit needs the same ship, and neither a refit nor a fit with refits of its own can be added.',
  },
});

/** Why something is not done, in words for the user. */
export class FitRefused extends Error {
  override name = 'FitRefused';
  status: 400 | 409 | 429;
  constructor(status: FitRefused['status'], message: string) {
    super(message);
    this.status = status;
  }
}

/** The text of a fit for others, with the name it has now. Refused rather than given out with an older one. */
export function renamedEsf(fit: { name: string; esf: string }): string {
  const esf = esfOf(fit);
  if (esf === null) throw new FitRefused(409, TEXTS.oldName(fit.name));
  return esf;
}

// The database counts characters, and JavaScript counts some of them twice.
const atMost = (max: number) => (text: string) => [...text].length <= max;
/** Before anything looks at the text, which can be as long as a whole request. */
const MAX_NAME = 1000;
// These are made once for everybody, so each looks up its words when it refuses something.
const nameTooLong = { error: () => TEXTS.nameTooLong };
export const nameSchema = z
  .string()
  .max(MAX_NAME, nameTooLong)
  .transform(oneLine)
  .refine((name) => name !== '', { error: () => TEXTS.noName })
  .refine(atMost(200), nameTooLong);
export const noteSchema = (max: number) => {
  const tooLong = { error: () => TEXTS.noteTooLong(max) };
  return z
    .string()
    // Line breaks of a form have two characters, and so have some others.
    .max(2 * max, tooLong)
    // PostgreSQL takes no NUL. The other control characters and those that turn the text around have no use in a note either.
    .transform((note) => note.replaceAll('\r\n', '\n').replaceAll(/(?![\n\t])[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu, ''))
    .refine(atMost(max), tooLong);
};
const tagsSchema = z
  .array(z.string().transform(oneLine))
  .transform((tags) => [...new Set(tags.filter(Boolean))])
  .refine((tags) => tags.length <= 20, { error: () => TEXTS.tooManyTags })
  .refine((tags) => tags.every(atMost(50)), { error: () => TEXTS.tagTooLong });
const detailsSchema = z.object({ name: nameSchema, note: noteSchema(10_000), tags: tagsSchema });
export type FitDetails = z.infer<typeof detailsSchema>;

function checked(details: FitDetails): FitDetails {
  const parsed = detailsSchema.safeParse(details);
  if (!parsed.success) throw new FitRefused(400, parsed.error.issues[0]!.message);
  return parsed.data;
}

/**
 * Stores a fit as version 1. With `originHash` the account gets it only once: `created` is false when it is there
 * already, and then it gets the tags too. Throws FitRefused when the account is full or the name or note is too long.
 */
export async function createFit(
  sql: Sql,
  accountId: string,
  fit: Pick<ReadFit, 'esf' | 'name' | 'shipTypeId'>,
  source: { origin: 'text' | 'editor' | 'library' | 'doctrine'; note?: string } | { origin: 'game' | 'advisor'; originHash: string; note: string; tags?: string[] },
): Promise<{ fitId: string; created: boolean }> {
  const { origin, originHash, ...given } = { originHash: null, note: '', tags: [], ...source };
  const { name, note, tags } = checked({ name: fit.name, ...given });
  return sql.begin(async (tx) => {
    await tx`select from account where id = ${accountId} for update`;
    const [known] = await tx<{ id: string }[]>`
      select id from fit where account_id = ${accountId} and origin = ${origin} and origin_hash = ${originHash}`;
    if (known) {
      await addTags(tx, accountId, [known.id], tags);
      return { fitId: known.id, created: false };
    }
    const [row] = await tx<{ count: number }[]>`select count(*)::int as count from fit where account_id = ${accountId}`;
    if (row!.count >= MAX_FITS) {
      throw new FitRefused(409, TEXTS.tooMany);
    }
    const [created] = await tx<{ id: string }[]>`
      insert into fit (account_id, name, ship_type_id, note, tags, origin, origin_hash)
      values (${accountId}, ${name}, ${fit.shipTypeId}, ${note}, ${tags}, ${origin}, ${originHash}) returning id`;
    await tx`insert into fit_version (fit_id, number, ship_type_id, esf) values (${created!.id}, 1, ${fit.shipTypeId}, ${fit.esf})`;
    return { fitId: created!.id, created: true };
  });
}

const addTags = (sql: Query, accountId: string, fitIds: string[], tags: string[]) => sql`
  update fit set tags = tags || array(select unnest(${tags}::text[]) except select unnest(tags)), updated_at = now()
  where account_id = ${accountId} and id = any(${fitIds}::uuid[]) and not tags @> ${tags}::text[] and cardinality(tags) < 20`;

/** One more tag for these own fits. A fit with 20 stays as it is. */
export async function addTag(sql: Query, accountId: string, fitIds: string[], tag: string): Promise<void> {
  const tags = tagsSchema.safeParse([tag]);
  if (!tags.success) throw new FitRefused(400, tags.error.issues[0]!.message);
  await addTags(sql, accountId, fitIds, tags.data);
}

/**
 * Gives the number of the new version, null for a fit that is not in this account. The one before it is the newest
 * there was until now, also when several save at once. Name, note and tags stay.
 */
export async function saveVersion(
  sql: Sql,
  accountId: string,
  fitId: string,
  fit: Pick<ReadFit, 'esf' | 'shipTypeId'>,
): Promise<number | null> {
  return sql.begin(async (tx) => {
    if (!(await lockFit(tx, accountId, fitId))) return null;
    return addVersion(tx, accountId, fitId, fit);
  });
}

/** Makes an old version the newest one, as a copy. Null: no such fit in this account or no such version. */
export async function restoreVersion(
  sql: Sql,
  accountId: string,
  fitId: string,
  number: number,
): Promise<number | null> {
  return sql.begin(async (tx) => {
    if (!(await lockFit(tx, accountId, fitId))) return null;
    const [old] = await tx<{ esf: string; shipTypeId: number }[]>`
      select esf, fit_version.ship_type_id as "shipTypeId" from fit_version join fit on fit.id = fit_id
      where fit_id = ${fitId} and account_id = ${accountId} and number = ${number}`;
    return old ? addVersion(tx, accountId, fitId, old) : null;
  });
}

/** Newest first, without the texts of the fits. `refitOf`: the name of the fit it is a refit of. */
export async function listFits(sql: Query, accountId: string): Promise<(Omit<StoredFit, 'esf' | 'version' | 'newest' | 'note'> & { refitOf: string | null })[]> {
  return sql<(Omit<StoredFit, 'esf' | 'version' | 'newest' | 'note'> & { refitOf: string | null })[]>`
    select fit.id, fit.name, fit.ship_type_id as "shipTypeId", fit.tags, fit.origin, fit.updated_at as "updatedAt", main.name as "refitOf"
    from fit left join fit main on main.id = fit.parent_id where fit.account_id = ${accountId} order by fit.updated_at desc, fit.id`;
}

type Named = { id: string; name: string };
/** `main`: what this fit is a refit of. `refits`: its own, by name. `others`: what could become one. Only one of them ever has something for a refit. */
export type Refits = { main: Named | null; refits: Named[]; others: Named[] };
export async function refitsOf(sql: Query, accountId: string, fitId: string): Promise<Refits> {
  const [main] = await sql<Named[]>`select main.id, main.name from fit join fit main on main.id = fit.parent_id where fit.id = ${fitId} and fit.account_id = ${accountId}`;
  if (main) return { main, refits: [], others: [] };
  const rows = await sql<(Named & { mine: boolean })[]>`
    select other.id, other.name, other.parent_id is not null as mine
    from fit join fit other on other.account_id = fit.account_id and other.id <> fit.id
    where fit.id = ${fitId} and fit.account_id = ${accountId}
      and (other.parent_id = fit.id or other.parent_id is null and other.ship_type_id = fit.ship_type_id and not exists (select from fit child where child.parent_id = other.id))
    order by other.name, other.id`;
  const named = (mine: boolean) => rows.filter((row) => row.mine === mine).map(({ id, name }) => ({ id, name }));
  return { main: null, refits: named(true), others: named(false) };
}

/** Makes a fit a refit of `mainId`, or with null a fit like any other. False when one of them is not in this account. Throws FitRefused when they do not go together. */
export async function setRefit(sql: Sql, accountId: string, fitId: string, mainId: string | null): Promise<boolean> {
  return sql.begin(async (tx) => {
    // Two at once could make a refit of a refit.
    await tx`select from account where id = ${accountId} for update`;
    const fits = await tx<{ id: string; ship: number; isRefit: boolean; hasRefits: boolean }[]>`
      select id, ship_type_id as ship, parent_id is not null as "isRefit", exists (select from fit child where child.parent_id = fit.id) as "hasRefits"
      from fit where account_id = ${accountId} and id = any(${[fitId, mainId ?? fitId]}::uuid[])`;
    const [fit, main] = [fitId, mainId].map((id) => fits.find((one) => one.id === id));
    if (!fit || (mainId !== null && !main)) return false;
    if (main && (main === fit || main.ship !== fit.ship || main.isRefit || fit.isRefit || fit.hasRefits)) throw new FitRefused(409, TEXTS.noRefit);
    if (main) {
      const [row] = await tx<{ count: number }[]>`select count(*)::int as count from fit where account_id = ${accountId} and parent_id = ${mainId}`;
      if (row!.count >= MAX_REFITS) throw new FitRefused(409, TEXTS.tooManyRefits);
    }
    await tx`update fit set parent_id = ${mainId} where id = ${fitId} and account_id = ${accountId}`;
    return true;
  });
}

/** So many fits the account has for each ship. */
export async function fitCounts(sql: Query, accountId: string): Promise<Map<number, number>> {
  const rows = await sql<{ ship: number; count: number }[]>`
    select ship_type_id as ship, count(*)::int as count from fit where account_id = ${accountId} group by ship_type_id`;
  return new Map(rows.map(({ ship, count }) => [ship, count]));
}

/** The newest versions of its refits, by name. */
export async function refitTexts(sql: Query, accountId: string, fitId: string): Promise<{ name: string; esf: string }[]> {
  return sql<{ name: string; esf: string }[]>`
    select name, esf from fit cross join lateral (select esf from fit_version where fit_id = fit.id order by number desc limit 1) as newest
    where account_id = ${accountId} and parent_id = ${fitId} order by name, id limit ${MAX_REFITS}`;
}

/** The newest versions of the fits with exactly this tag, the last changed first. A refit comes with its fit when that one has the tag too. `all`: so many there are. */
export async function fitsWithTag(sql: Query, accountId: string, tag: string, most: number): Promise<{ id: string; name: string; esf: string; all: number }[]> {
  return sql<{ id: string; name: string; esf: string; all: number }[]>`
    select id, name, esf, count(*) over ()::int as all
    from fit cross join lateral (select esf from fit_version where fit_id = fit.id order by number desc limit 1) as newest
    where account_id = ${accountId} and ${tag} = any(tags)
      and not exists (select from fit main where main.id = fit.parent_id and ${tag} = any(main.tags)) order by updated_at desc, id limit ${most}`;
}

/** The newest version unless a number is given. Null: no such fit in this account or no such version. */
export async function getFit(sql: Query, accountId: string, fitId: string, version?: number): Promise<StoredFit | null> {
  const [fit] = await sql<StoredFit[]>`
    select fit.id, name, fit_version.ship_type_id as "shipTypeId", note, tags, origin, updated_at as "updatedAt",
      number as version, newest, esf
    from fit
      cross join lateral (select max(number) as newest from fit_version where fit_id = fit.id) as latest
      join fit_version on fit_version.fit_id = fit.id and number = coalesce(${version ?? null}::int, newest)
    where fit.id = ${fitId} and account_id = ${accountId}`;
  return fit ?? null;
}

/** Newest first. */
export async function listVersions(sql: Query, accountId: string, fitId: string): Promise<FitVersion[]> {
  return sql<FitVersion[]>`
    select number, fit_version.created_at as "createdAt" from fit_version join fit on fit.id = fit_id
    where fit_id = ${fitId} and account_id = ${accountId} order by number desc`;
}

/** False for a fit that is not in this account. Throws FitRefused for details that do not fit. */
export async function updateDetails(sql: Query, accountId: string, fitId: string, details: FitDetails): Promise<boolean> {
  const { name, note, tags } = checked(details);
  const { count } = await sql`
    update fit set name = ${name}, note = ${note}, tags = ${tags}, updated_at = now()
    where id = ${fitId} and account_id = ${accountId}`;
  return count > 0;
}

/** With all its versions. False for a fit that is not in this account. */
export async function deleteFit(sql: Query, accountId: string, fitId: string): Promise<boolean> {
  const { count } = await sql`delete from fit where id = ${fitId} and account_id = ${accountId}`;
  return count > 0;
}

/** So that two saves at once get two numbers. */
export async function lockFit(tx: Query, accountId: string, fitId: string): Promise<boolean> {
  return (await tx`select from fit where id = ${fitId} and account_id = ${accountId} for update`).length > 0;
}

/** Needs the lock on the fit. */
async function addVersion(
  tx: Query,
  accountId: string,
  fitId: string,
  { esf, shipTypeId }: Pick<ReadFit, 'esf' | 'shipTypeId'>,
): Promise<number> {
  const [row] = await tx<{ number: number }[]>`
    insert into fit_version (fit_id, number, ship_type_id, esf)
    select ${fitId}, max(number) + 1, ${shipTypeId}, ${esf} from fit_version where fit_id = ${fitId} returning number`;
  const { number } = row!;
  await tx`delete from fit_version where fit_id = ${fitId} and number <= ${number - MAX_VERSIONS}`;
  await tx`delete from fit_version old using (
      select fit_id, number from fit_version version join fit on fit.id = fit_id where account_id = ${accountId}
      and exists (select from fit_version later where later.fit_id = version.fit_id and later.number > version.number)
      order by version.created_at desc, number desc offset ${MAX_ALL_VERSIONS}) gone
    where old.fit_id = gone.fit_id and old.number = gone.number`;
  // With another ship it is no refit any more, and has none.
  await tx`update fit set parent_id = null where account_id = ${accountId} and parent_id is not null and (id = ${fitId} or parent_id = ${fitId})
    and exists (select from fit changed where changed.id = ${fitId} and changed.ship_type_id <> ${shipTypeId})`;
  await tx`update fit set ship_type_id = ${shipTypeId}, updated_at = now()
    where id = ${fitId} and account_id = ${accountId}`;
  return number;
}
