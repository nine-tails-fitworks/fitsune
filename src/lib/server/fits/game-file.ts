// The file that the fitting window of the game writes with "Export". Other programs write the same form.
import { texts } from '../../i18n.ts';
import { missingItems } from '../../bench/texts.ts';
import { FitImportError, oneLine } from '../../sim/engine.ts';
import type { Rule } from '../limits.ts';
import type { Sql } from '../db.ts';
import { storeGameFit, takenFits, type GameFit } from './game.ts';
import { ReaderError } from './reader.ts';
import { explain, reading } from './requests.ts';
import { serverTypes } from './ships.ts';
import { addTag, FitRefused } from './store.ts';

/** In bytes. A whole form may have 512 KB, the default of adapter-node. */
export const MAX_FILE = 500_000;
/** Its own limit: one file has many fits. They are read one after the other, so others get their turn in between. */
const FILE_FITS: Rule = { name: 'fits of files', max: 500, windowMs: 3_600_000 };
/** Whoever stands between the player and Fitsune may not wait longer for an answer than this and a bit. */
const MAX_MS = 20_000;

const TEXTS = texts({
  de: { noShip: 'Dieses Schiff kennt Fitsune nicht.', notRead: 'Das ist keine Datei mit Fits aus dem Spiel.' },
  en: { noShip: 'Fitsune does not know this ship.', notRead: 'This is not a file with fits from the game.' },
});

type Item = { slot: string; name: string; quantity: number };
export type FileFit = { name: string; description: string; ship: string; items: Item[] };

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
/** Only what every file may have. A file cannot define others, so none can grow. */
const plain = (text: string) =>
  text.replaceAll(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,4}));/gi, (all, decimal?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? all;
    const code = decimal ? Number(decimal) : parseInt(hex!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
/** A game in another language writes the English name as a hint beside its own. */
const named = (text = '') => oneLine(/<localized hint="([^"]+)">/.exec(text)?.[1] ?? text);

/** The fits in such a file, without looking up what is in them. Null: it is none. */
export function fitsInFile(file: string): FileFit[] | null {
  if (!/<fittings[\s>]/.test(file)) return null;
  const fits: FileFit[] = [];
  let fit: FileFit | undefined;
  // No value has a "<" and no word has no end, so nothing is looked at twice, however broken the file is.
  for (const [, end, tag, attributes] of file.replaceAll(/<!--[^]*?(?:-->|$)/g, '').matchAll(/<(\/?)(\w{1,20})\b((?:"[^"<]*"|'[^'<]*'|[^"'<>])*)>/g)) {
    if (tag === 'fitting') {
      fit = undefined;
      if (end) continue;
    }
    const given = Object.fromEntries([...attributes!.matchAll(/\b(\w{1,20})\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, double, single]) => [name, plain(double ?? single ?? '')]));
    if (tag === 'fitting') fits.push((fit = { name: oneLine(given.name ?? ''), description: '', ship: '', items: [] }));
    else if (!fit || end) continue;
    else if (tag === 'description') fit.description = given.value ?? '';
    else if (tag === 'shipType') fit.ship = named(given.value);
    else if (tag === 'hardware') fit.items.push({ slot: given.slot ?? '', name: named(given.type), quantity: /^\d{1,9}$/.test(given.qty ?? '') ? Number(given.qty) : 1 });
  }
  return fits;
}

const SLOTS: Record<string, string> = { hi: 'HiSlot', med: 'MedSlot', low: 'LoSlot', rig: 'RigSlot', subsystem: 'SubSystemSlot', service: 'ServiceSlot' };
/** As ESI calls the place. What nobody knows goes to the cargo, where it is at least to be seen. */
function flagOf(slot: string): string {
  const [, rack, number] = /^(\w+) slot (\d)$/.exec(slot) ?? [];
  if (rack && Object.hasOwn(SLOTS, rack)) return `${SLOTS[rack]}${number}`;
  return { 'drone bay': 'DroneBay', 'fighter bay': 'FighterBay' }[slot] ?? 'Cargo';
}

/** It as ESI would describe it, and what nobody knows of it. Null: nobody knows the ship. */
function asGameFit(types: NonNullable<Awaited<ReturnType<typeof serverTypes>>>, { name, description, ship, items }: FileFit) {
  const hull = types.find(ship);
  if (!hull) return null;
  const found = items.map((item) => ({ ...item, type: types.find(item.name) }));
  const fitting: Omit<GameFit, 'fitting_id'> = {
    name, description, ship_type_id: hull,
    items: found.flatMap(({ type, slot, quantity }) => (type ? [{ type_id: type, flag: flagOf(slot), quantity }] : [])),
  };
  return { fitting, unknown: found.filter(({ type }) => !type) };
}

/** The fits of a file as texts for readPasted, at most `most` of them, without storing any. Throws FitRefused for what is no such file. */
export async function textsInFile(file: string, most: number) {
  const fits = fitsInFile(file);
  if (!fits?.length) throw new FitRefused(400, TEXTS.notRead);
  const types = await serverTypes();
  if (!types) throw new ReaderError('NO_DATA');
  const given: { name: string; text: string; unknown: Item[] }[] = [];
  const refused: { name: string; reason: string }[] = [];
  for (const fit of fits.slice(0, most)) {
    const name = fit.name || fit.ship;
    const read = asGameFit(types, fit);
    if (read) given.push({ name, text: JSON.stringify(read.fitting), unknown: read.unknown });
    else refused.push({ name, reason: TEXTS.noShip });
  }
  return { given, refused, more: fits.length - Math.min(most, fits.length) };
}

export type FromFile = {
  created: number;
  /** They were there already. */
  known: number;
  refused: { name: string; reason: string }[];
  /** What Fitsune does not know of a fit that was copied. */
  incomplete: { name: string; missing: string }[];
  /** Not read any more, and why. The same file goes on with them. */
  left: number;
  why: string | null;
};

/** Copies the fits of a file as those from the game, each only once per account, and gives all of them the tag. Throws FitRefused for what is no such file. */
export async function importFile(sql: Sql, accountId: string, file: string, tag: string): Promise<FromFile> {
  const fits = fitsInFile(file);
  if (!fits?.length) throw new FitRefused(400, TEXTS.notRead);
  // A tag that cannot be is said before anything is copied.
  if (tag) await addTag(sql, accountId, [], tag);
  const types = await serverTypes();
  if (!types) throw new ReaderError('NO_DATA');
  const ownOf = await takenFits(sql, accountId);
  const result: FromFile = { created: 0, known: 0, refused: [], incomplete: [], left: 0, why: null };
  const old: string[] = [];
  const until = Date.now() + MAX_MS;
  for (const [i, fit] of fits.entries()) {
    const called = fit.name || fit.ship;
    const read = asGameFit(types, fit);
    if (!read) {
      result.refused.push({ name: called, reason: TEXTS.noShip });
      continue;
    }
    const { fitting, unknown } = read;
    const own = ownOf(fitting);
    if (own) {
      old.push(own);
      continue;
    }
    if (Date.now() > until) {
      result.left = fits.length - i;
      break;
    }
    try {
      const { created, missing } = await reading(accountId, () => storeGameFit(sql, accountId, fitting, tag ? [tag] : []), FILE_FITS);
      result[created ? 'created' : 'known']++;
      if (created && missing.length + unknown.length > 0) result.incomplete.push({ name: called, missing: missingItems([...missing, ...unknown]).trim() });
    } catch (error) {
      const { message } = explain(error);
      if (error instanceof FitImportError || (error instanceof FitRefused && error.status === 400)) result.refused.push({ name: called, reason: message });
      else {
        // It would stop the next one too.
        [result.left, result.why] = [fits.length - i, message];
        break;
      }
    }
  }
  result.known += old.length;
  if (tag) await addTag(sql, accountId, old, tag);
  return result;
}
