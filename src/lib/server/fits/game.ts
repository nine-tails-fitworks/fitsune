import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LATER_TEXTS } from '../../bench/latertexts.ts';
import { texts } from '../../i18n.ts';
import { oneLine, type EsiFitting } from '../../sim/engine.ts';
import type { Loss } from '../../sim/losses.ts';
import type { Query, Sql } from '../db.ts';
import { esi } from '../esi.ts';
import { GROUPS } from '../scopes.ts';
import { accessToken, requireGrant } from '../tokens.ts';
import { readFit, readPasted, type ReadFit } from './reader.ts';
import { serverSde } from './ships.ts';
import { createFit, getFit } from './store.ts';

const typeId = z.int().positive();
const gameFitSchema = z.object({
  fitting_id: z.int(),
  name: z.string(),
  description: z.string(),
  ship_type_id: typeId,
  items: z.array(z.object({ type_id: typeId, flag: z.string(), quantity: z.int().min(0) })),
});
export type GameFit = z.infer<typeof gameFitSchema>;
export type Warning = { code: Loss | 'name' | 'description' | 'too_many'; message: string };
export type GamePreview = { body: EsiFitting; warnings: Warning[] };
/** `confirmation` is the id that writes exactly this, once. */
export type PreparedFit = GamePreview & { version: number; confirmation: string };
/** USED: the confirmation is unknown, expired or taken, perhaps by a write that worked. CHANGED: the fit is another one now. */
export type Written = { fittingId: number } | { refused: 'USED' | 'CHANGED'; now: PreparedFit };

const GROUP = 'fitting';
const READ = GROUPS.fitsRead.scopes[0];
const WRITE = GROUPS.fitsWrite.scopes[0];
// The limits of ESI.
const MAX_NAME = 50;
const MAX_DESCRIPTION = 500;
const MAX_ENTRIES = 512;
const CHARGE = 8;

const TEXTS = texts({
  de: {
    loss: (what: string) => `Das Spiel speichert das nicht: ${what}.`,
    name: (name: string) => `Der Name wird auf ${MAX_NAME} Zeichen gekürzt: „${name}“`,
    description: `Die Notiz wird auf ${MAX_DESCRIPTION} Zeichen gekürzt.`,
    tooMany: (missing: number) => `Das Spiel speichert höchstens ${MAX_ENTRIES} Einträge. Es fehlen die letzten ${missing}, zuerst die aus dem Frachtraum.`,
  },
  en: {
    loss: (what) => `The game does not save this: ${what}.`,
    name: (name) => `The name is shortened to ${MAX_NAME} characters: “${name}”`,
    description: `The note is shortened to ${MAX_DESCRIPTION} characters.`,
    tooMany: (missing) => `The game saves at most ${MAX_ENTRIES} entries. The last ${missing === 1 ? 'one is' : `${missing} are`} left out, those in the cargo hold first.`,
  },
});

// shortcut: kept per process, move to the database when a second server runs
const lists = new Map<string, { fits: GameFit[]; expiresAt: Date }>();
// A list can take megabytes. Beyond this many the oldest one is asked for again.
const MAX_LISTS = 100;
/** Questions EVE has not answered yet. Boxes of many fits can want the same list at once. */
const asking = new Map<string, Promise<GameFit[]>>();

/** For a character whose fits may not be read any more, or have changed. */
export function forgetGameFits(accountId: string, characterId: number): void {
  const key = `${accountId} ${characterId}`;
  lists.delete(key);
  asking.delete(key);
}

/** The fits a character has saved in the game. Throws a TokenError or an EsiError. */
export async function listGameFits(sql: Sql, accountId: string, characterId: number): Promise<GameFit[]> {
  // Also for a list that is known: the permission may be gone.
  const token = await accessToken(sql, accountId, characterId, READ);
  const key = `${accountId} ${characterId}`;
  const known = lists.get(key);
  if (known && known.expiresAt.getTime() > Date.now()) return known.fits;
  let asked = asking.get(key);
  if (!asked) {
    const mine = askForFits(sql, accountId, characterId, token, (fits, expiresAt) => {
      // Forgotten in the meantime: then it is the list from before.
      if (asking.get(key) !== mine) return;
      lists.delete(key);
      lists.set(key, { fits, expiresAt });
      if (lists.size > MAX_LISTS) lists.delete(lists.keys().next().value!);
    }).finally(() => asking.get(key) === mine && asking.delete(key));
    asking.set(key, (asked = mine));
  }
  const fits = await asked;
  // It may have been switched off while EVE answered.
  await requireGrant(sql, accountId, characterId, READ);
  return fits;
}

async function askForFits(sql: Sql, accountId: string, characterId: number, token: string, keep: (fits: GameFit[], expiresAt: Date) => void): Promise<GameFit[]> {
  const answer = await esi(
    { path: `/characters/${characterId}/fittings`, schema: z.array(gameFitSchema), group: GROUP },
    { token, characterId, accountId, granted: () => requireGrant(sql, accountId, characterId, READ) },
  );
  // Without an ETag in the question ESI never answers "unchanged".
  if (answer.status === 'unchanged') return [];
  const fits = answer.data.map((fit) => ({ ...fit, name: oneLine(fit.name) }));
  keep(fits, answer.expiresAt);
  return fits;
}

/**
 * Copies a fit from the game. The same unchanged fit exists once per account: `created` is false when it is there.
 * `missing` stays in the game only. Null: the game has no such fit. Throws what listGameFits, readPasted and createFit throw.
 */
export async function importGameFit(
  sql: Sql,
  accountId: string,
  characterId: number,
  fittingId: number,
): Promise<{ fitId: string; created: boolean; missing: ReadFit['missing'] } | null> {
  const fitting = (await listGameFits(sql, accountId, characterId)).find(({ fitting_id }) => fitting_id === fittingId);
  return fitting ? storeGameFit(sql, accountId, fitting) : null;
}

/** Copies a fit as the game describes it. Of one that is there already only the tags are new. */
export async function storeGameFit(sql: Sql, accountId: string, fitting: Omit<GameFit, 'fitting_id'>, tags: string[] = []): Promise<{ fitId: string; created: boolean; missing: ReadFit['missing'] }> {
  const fit = await readPasted(JSON.stringify(fitting));
  const originHash = sha256(`${fit.name}\n${withoutStarts(fit)}`);
  const result = await createFit(sql, accountId, fit, { origin: 'game', originHash, note: fitting.description, tags });
  // Else the next one with the same content, but other parts nobody knows, would make this one new again.
  if (result.created || (await takenFits(sql, accountId))(fitting) === null) {
    await sql`update fit set origin_listed = ${listedHash(fitting)} where id = ${result.fitId} and account_id = ${accountId}`;
  }
  return { ...result, missing: fit.missing };
}

/** The same for the same fit in the list of the game. */
const listedHash = ({ ship_type_id, name, items }: Omit<GameFit, 'fitting_id'>) =>
  sha256(JSON.stringify([ship_type_id, name, items.map(({ flag, type_id, quantity }) => `${flag} ${type_id} ${quantity}`).sort()]));

const contentOf = (hull: string, name: string, parts: [name: string, quantity: number][]) => {
  const counts = new Map<string, number>();
  for (const [part, quantity] of parts) counts.set(part, (counts.get(part) ?? 0) + quantity);
  return JSON.stringify([hull, name, [...counts].sort(([a], [b]) => (a < b ? -1 : 1))]);
};

/**
 * Gives the own fit that was copied from a fit in the game and is the same as it was then. Reading hundreds of fits for the
 * hash they were stored with takes seconds, so this compares what the list had then, or else the name, the hull and the parts.
 * shortcut: a fit whose parts have only changed their slots counts as copied. Copying decides by the hash and says what is right.
 * Compare only the hash of the list once all fits have one.
 */
export async function takenFits(sql: Query, accountId: string): Promise<(fit: Omit<GameFit, 'fitting_id'>) => string | null> {
  const sde = await serverSde();
  // Of a fit with many versions the first one is gone.
  const rows = await sql<{ id: string; listed: string | null; esf: string | null }[]>`
    select fit.id, origin_listed as listed, esf from fit left join fit_version on fit_id = fit.id and number = 1
    where account_id = ${accountId} and origin = 'game'`;
  const byList = new Map(rows.map(({ id, listed }) => [listed, id]));
  const taken = new Map(rows.flatMap(({ id, esf }) => {
    const [, head = '', ...lines] = (esf ?? '').split('\n');
    const hull = /^([^"]+?) "((?:[^"]|"")*)"/.exec(head);
    const parts = lines.flatMap((line): [string, number][] => {
      const part = /^(?:(\d+)x )?(.+?)(?: [:@!+{].*)?$/.exec(line);
      return part ? [[part[2]!, Number(part[1] ?? 1)]] : [];
    });
    return hull ? [[contentOf(hull[1]!, hull[2]!.replaceAll('""', '"'), parts), id] as const] : [];
  }));
  return (fit) => {
    const { ship_type_id, name, items } = fit;
    const hull = sde?.type(ship_type_id)?.name ?? '';
    // The text of a fit does not say how much ammunition is loaded.
    const parts = items.filter(({ type_id, flag }) => !(/Slot\d$/.test(flag) && sde?.type(type_id)?.categoryId === CHARGE));
    return byList.get(listedHash(fit)) ?? taken.get(contentOf(hull, name || hull, parts.map(({ type_id, quantity }) => [sde?.type(type_id)?.name ?? String(type_id), quantity]))) ?? null;
  };
}

/**
 * The text without the mark of modules for moments, which start online: the game knows no states, and copies from the time
 * when they started active have to be found again.
 */
function withoutStarts({ esf, sheet }: ReadFit): string {
  const waiting = new Set(sheet.racks.flatMap(({ slots }) => slots.flatMap(({ part }) => (part?.state === 'online' && !part.heldBack ? [part.name] : []))));
  return esf.replaceAll(/^((?:\d+x )?(.*)) !on$/gm, (line, module: string, name: string) => (waiting.has(name) ? module : line));
}

/** What would be written, and everything that gets lost on the way. */
export function previewGameFit({ name, note, read }: { name: string; note: string; read: ReadFit }): GamePreview {
  // The cargo comes last, so that it is the first to go.
  const inCargo = ({ flag }: { flag: string }) => flag === 'Cargo';
  const items = [...read.esi.items.filter((item) => !inCargo(item)), ...read.esi.items.filter(inCargo)];
  const body: EsiFitting = {
    name: cut(name, MAX_NAME),
    description: cut(note, MAX_DESCRIPTION),
    ship_type_id: read.shipTypeId,
    items: items.slice(0, MAX_ENTRIES),
  };
  const warnings: Warning[] = read.losesInGame.map((code) => ({ code, message: TEXTS.loss(LATER_TEXTS.losses[code]) }));
  if (body.name !== name) {
    warnings.push({ code: 'name', message: TEXTS.name(body.name) });
  }
  if (body.description !== note) {
    warnings.push({ code: 'description', message: TEXTS.description });
  }
  if (items.length > MAX_ENTRIES) {
    warnings.push({ code: 'too_many', message: TEXTS.tooMany(items.length - MAX_ENTRIES) });
  }
  return { body, warnings };
}

type Confirmation = {
  /** Account, character and fit. */
  target: string;
  version: number;
  fingerprint: string;
  state: 'open' | 'taken' | 'written';
  expiresAt: number;
};
// shortcut: kept per process, move to the database when a second server runs. After a restart a new one is shown.
const confirmations = new Map<string, Confirmation>();
const CONFIRMATION_MS = 3_600_000;
const JUST_WRITTEN_MS = 60_000;
// Beyond this many the oldest one is forgotten. It then counts as used, so forgetting never writes twice.
const MAX_CONFIRMATIONS = 10_000;

const target = (accountId: string, characterId: number, fitId: string) => `${accountId} ${characterId} ${fitId}`;

/** What the newest version would be in the game, with a new confirmation for it. Null: not in this account. */
export async function prepareGameFit(sql: Sql, accountId: string, characterId: number, fitId: string): Promise<PreparedFit | null> {
  const now = await newest(sql, accountId, fitId);
  return now && issue(target(accountId, characterId, fitId), now);
}

type Newest = GamePreview & { version: number; fingerprint: string };

async function newest(sql: Sql, accountId: string, fitId: string): Promise<Newest | null> {
  const fit = await getFit(sql, accountId, fitId);
  if (!fit) return null;
  const read = await readFit(fit.esf);
  const preview = previewGameFit({ name: fit.name, note: fit.note, read });
  // Name and note have no versions, and new game data can change what gets lost. Without the words: another language is no other fit.
  const fingerprint = sha256(JSON.stringify([preview.body, preview.warnings.map(({ code }) => code), read.esi.items.length]));
  return { ...preview, version: fit.version, fingerprint };
}

function issue(target: string, { body, warnings, version, fingerprint }: Newest): PreparedFit {
  const confirmation = randomUUID();
  confirmations.set(confirmation, { target, version, fingerprint, state: 'open', expiresAt: Date.now() + CONFIRMATION_MS });
  if (confirmations.size > MAX_CONFIRMATIONS) confirmations.delete(confirmations.keys().next().value!);
  return { body, warnings, version, confirmation };
}

/** From here on nobody else can use it, whatever happens to the write. */
function takeConfirmation(id: string, target: string): Confirmation | null {
  const known = confirmations.get(id);
  if (known?.target !== target || known.state !== 'open' || known.expiresAt <= Date.now()) return null;
  known.state = 'taken';
  return known;
}

/** Whether this confirmation wrote this fit within the last minute. */
export function justWritten(accountId: string, fitId: string, confirmation: string): boolean {
  const known = confirmations.get(confirmation);
  const [account, , fit] = known?.target.split(' ') ?? [];
  return known?.state === 'written' && known.expiresAt > Date.now() && account === accountId && fit === fitId;
}

/**
 * Writes the newest version into the game if `confirmation` was given out for it. A confirmation counts once, also when
 * the write fails. Refused: nothing was sent, `now` has a new confirmation. Null: the fit is not in this account.
 * After an EsiError UNAVAILABLE or UNEXPECTED_ANSWER the fit may be in the game; after any other error it is not.
 */
export async function writeGameFit(
  sql: Sql,
  accountId: string,
  characterId: number,
  fitId: string,
  confirmed: true,
  confirmation: string,
): Promise<Written | null> {
  const wanted = target(accountId, characterId, fitId);
  const seen = confirmed && takeConfirmation(confirmation, wanted);
  const now = await newest(sql, accountId, fitId);
  if (!now) return null;
  if (!seen) return { refused: 'USED', now: issue(wanted, now) };
  if (now.version !== seen.version || now.fingerprint !== seen.fingerprint) return { refused: 'CHANGED', now: issue(wanted, now) };
  const token = await accessToken(sql, accountId, characterId, WRITE);
  // Whatever the answer is, the known list may be outdated: now, and when it was asked for while EVE was writing.
  const forgetList = () => forgetGameFits(accountId, characterId);
  forgetList();
  const answer = await esi(
    {
      method: 'POST',
      path: `/characters/${characterId}/fittings`,
      schema: z.object({ fitting_id: z.int() }),
      body: now.body,
      group: GROUP,
    },
    { token, characterId, accountId, granted: () => requireGrant(sql, accountId, characterId, WRITE) },
  ).finally(forgetList);
  if (answer.status !== 'fresh') throw new Error('A POST cannot be answered with "unchanged"');
  seen.state = 'written';
  seen.expiresAt = Date.now() + JUST_WRITTEN_MS;
  return { fittingId: answer.data.fitting_id };
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** Whole characters only, and at most `max` in every way of counting that ESI may use for them. */
function cut(text: string, max: number): string {
  let result = '';
  for (const character of text) {
    if (result.length + character.length > max) break;
    result += character;
  }
  return result;
}
