import { hasHead, shipsIn, splitFits } from '../../doctrine/text.ts';
import { MAX_FITS, MAX_POSITIONS } from '../../doctrine/types.ts';
import { texts } from '../../i18n.ts';
import { missingItems } from '../../bench/texts.ts';
import { FitImportError } from '../../sim/engine.ts';
import type { Sql } from '../db.ts';
import { textsInFile } from '../fits/game-file.ts';
import { readPasted, type ReadFit } from '../fits/reader.ts';
import { explain, reading } from '../fits/requests.ts';
import { serverSde } from '../fits/ships.ts';
import { FitRefused, fitsWithTag, getFit, refitTexts } from '../fits/store.ts';
import { contentOf, inDoctrine, writeDraft, type Content, type Refusal } from './store.ts';

export const MAX_TEXT = 262_144;

const TEXTS = texts({
  de: {
    noRoom: `Mehr als ${MAX_POSITIONS} Positionen und ${MAX_FITS} Fits gehen nicht.`,
    fits: (count: number) => (count === 1 ? '1 Fit' : `${count} Fits`),
    others: (count: number) => (count === 1 ? '1 weiterer Fit' : `${count} weitere Fits`),
    unknown: 'Das gibt es in deinen Fittings nicht.',
    before: 'Das steht vor dem ersten Fit und gehört zu keinem.',
    longName: 'Der Name ist zu lang (höchstens 200 Zeichen).',
    longText: 'Der Text ist zu lang (höchstens 256 KB).',
    notRead: 'Nicht mehr gelesen, aus demselben Grund.',
    noHead: 'Das ist kein Kopf wie [Rifter, Name].',
    /** Of the lines after such a line. */
    lost: (count: number) => (count === 1 ? 'Die Zeile danach fehlt jetzt.' : `Die ${count} Zeilen danach fehlen jetzt.`),
    lostInFit: (count: number) => `${count === 1 ? 'Die Zeile danach fehlt' : `Die ${count} Zeilen danach fehlen`} jetzt, sieh beim Fit davor nach.`,
    noFit: (count: number) => (count === 1 ? 'Die Zeile danach gehört zu keinem Fit.' : `Die ${count} Zeilen danach gehören zu keinem Fit.`),
    moreLines: (count: number) => (count === 1 ? '1 weitere Zeile mit [' : `${count} weitere Zeilen mit [`),
    noHeads: 'Auch das sind keine Köpfe.',
  },
  en: {
    noRoom: `You cannot have more than ${MAX_POSITIONS} positions and ${MAX_FITS} fits.`,
    fits: (count) => (count === 1 ? '1 fit' : `${count} fits`),
    others: (count) => (count === 1 ? '1 more fit' : `${count} more fits`),
    unknown: 'This does not exist in your fittings.',
    before: 'This stands before the first fit and belongs to none.',
    longName: 'The name is too long (at most 200 characters).',
    longText: 'The text is too long (at most 256 KB).',
    notRead: 'Not read any more, for the same reason.',
    noHead: 'This is not a header like [Rifter, Name].',
    lost: (count) => (count === 1 ? 'The line after it is missing now.' : `The ${count} lines after it are missing now.`),
    lostInFit: (count) => `${count === 1 ? 'The line after it is' : `The ${count} lines after it are`} missing now, check the fit before it.`,
    noFit: (count) => (count === 1 ? 'The line after it belongs to no fit.' : `The ${count} lines after it belong to no fit.`),
    moreLines: (count) => (count === 1 ? '1 more line with [' : `${count} more lines with [`),
    noHeads: 'These are not headers either.',
  },
});

export type Added = {
  added: number;
  refused: { name: string; reason: string }[];
  /** What Fitsune has left out of a fit that was added. */
  incomplete: { name: string; missing: string }[];
};

/**
 * Copies fits into the draft, each as a position of its own. Those of the account come with their refits, without note and tags. `replaces`:
 * the key of a fit that gets the state of the first one instead, and keeps its place, name and note.
 */
export async function addFits(
  sql: Sql, accountId: string, id: string, source: { fitIds: string[] } | { tag: string } | { text: string } | { /** What the game has exported. */ file: string }, replaces?: string,
): Promise<Added | 'CHANGED' | Refusal> {
  // Before anything is read, which takes long.
  const free = await inDoctrine(sql, accountId, id, 'fc', async (tx) => {
    const { positions } = await contentOf(tx, id);
    return replaces ? 1 : Math.min(MAX_POSITIONS - positions.length, MAX_FITS - positions.flatMap(({ fits }) => fits).length);
  });
  if (typeof free !== 'number') return free;

  const { given, more, unknown = 0, before, headless = [] } = await givenBy(sql, accountId, source, free);
  const result: Added = { added: 0, refused: [], incomplete: [] };
  if (unknown > 0) result.refused.push({ name: TEXTS.fits(unknown), reason: TEXTS.unknown });
  if (before) result.refused.push({ name: titleOf(before), reason: TEXTS.before });
  result.refused.push(...headless);
  const read: Content['positions'][number]['fits'] = [];
  for (const [i, { name, text, unknown: parts = [], refits = [] }] of given.entries()) {
    try {
      const fit = await reading(accountId, () => readPasted(text));
      const called = name ?? fit.name;
      if ([...called].length > 200) throw new FitRefused(400, TEXTS.longName);
      if (fit.missing.length + parts.length > 0) result.incomplete.push({ name: called, missing: missingItems([...fit.missing, ...parts]).trim() });
      read.push({ key: crypto.randomUUID(), name: called, shipTypeId: fit.shipTypeId, esf: fit.esf, note: '', refits });
    } catch (error) {
      result.refused.push({ name: name ?? titleOf(text), reason: explain(error).message });
      // Anything else than the fit itself would stop the next one too.
      if (error instanceof FitImportError || (error instanceof FitRefused && error.status === 400)) continue;
      const left = given.length - i - 1;
      if (left > 0) result.refused.push({ name: TEXTS.others(left), reason: TEXTS.notRead });
      break;
    }
  }
  if (more > 0) result.refused.push({ name: TEXTS.others(more), reason: TEXTS.noRoom });
  if (read.length === 0) return result;

  return inDoctrine<Added | 'CHANGED'>(sql, accountId, id, 'fc', async (tx) => {
    const content = await contentOf(tx, id);
    if (replaces) {
      const fit = content.positions.flatMap(({ fits }) => fits).find(({ key }) => key === replaces);
      if (!fit) return 'CHANGED';
      Object.assign(fit, { esf: read[0]!.esf, shipTypeId: read[0]!.shipTypeId, refits: read[0]!.refits });
    } else {
      content.positions.push(...read.map((fit) => ({ role: 'other' as const, count: 1, required: true, fits: [fit] })));
      // Somebody else was quicker.
      if (content.positions.length > MAX_POSITIONS || content.positions.flatMap(({ fits }) => fits).length > MAX_FITS) return 'CHANGED';
    }
    await writeDraft(tx, id, content);
    return { ...result, added: read.length };
  });
}

/** Of the lines that look like a header and are none, only so many are named one by one. */
const MOST_NAMED = 20;

/** What to say about the parts of a text that start with no header, and about the lines that are lost with them. */
function withoutHead(fits: string[]): Added['refused'] {
  const first = fits.findIndex(hasHead);
  const found = fits.flatMap((text, i) => (hasHead(text) ? [] : [{ name: titleOf(text), after: text.split('\n').filter((line) => line.trim()).length - 1, inFit: first >= 0 && i > first }]));
  const named = found.slice(0, MOST_NAMED).map(({ name, after, inFit }) => (
    { name, reason: after === 0 ? TEXTS.noHead : `${TEXTS.noHead} ${inFit ? TEXTS.lostInFit(after) : TEXTS.noFit(after)}` }));
  const rest = found.slice(MOST_NAMED);
  if (rest.length === 0) return named;
  const after = rest.reduce((sum, one) => sum + one.after, 0);
  return [...named, { name: TEXTS.moreLines(rest.length), reason: after === 0 ? TEXTS.noHeads : `${TEXTS.noHeads} ${TEXTS.lost(after)}` }];
}

/** At most `free` of them. `more`: so many others there are. `before`: what stands before the first one in a text. `headless`: what cannot even be tried, and why. */
async function givenBy(sql: Sql, accountId: string, source: Parameters<typeof addFits>[3], free: number): Promise<{ given: { name?: string; text: string; unknown?: ReadFit['missing']; refits?: { name: string; esf: string }[] }[]; more: number; unknown?: number; before?: string; headless?: Added['refused'] }> {
  if ('tag' in source) {
    const fits = await fitsWithTag(sql, accountId, source.tag, Math.max(1, free));
    const given = [];
    for (const { id, name, esf } of fits.slice(0, free)) given.push({ name, text: esf, refits: await refitTexts(sql, accountId, id) });
    return { given, more: (fits[0]?.all ?? 0) - Math.min(free, fits.length) };
  }
  if ('fitIds' in source) {
    const ids = [...new Set(source.fitIds)];
    const given = [];
    let unknown = 0;
    for (const fitId of ids.slice(0, free)) {
      const fit = await getFit(sql, accountId, fitId);
      if (fit) given.push({ name: fit.name, text: fit.esf, refits: await refitTexts(sql, accountId, fitId) });
      else unknown++;
    }
    return { given, unknown, more: ids.length - Math.min(free, ids.length) };
  }
  if ('file' in source) {
    const { given, more, refused } = await textsInFile(source.file, free);
    return { given, more, headless: refused };
  }
  if (Buffer.byteLength(source.text) > MAX_TEXT) throw new FitRefused(400, TEXTS.longText);
  // What is no EFT is one fit in another form.
  const sde = await serverSde();
  // Without game data no fit can be read, and that is said about each.
  const { before, fits: found } = splitFits(source.text, sde ? shipsIn(sde) : () => true);
  if (found.length === 0) return { given: before ? [{ text: source.text }] : [], more: 0 };
  const fits = found.filter(hasHead);
  return { before, headless: withoutHead(found), given: fits.slice(0, free).map((text) => ({ text })), more: fits.length - Math.min(free, fits.length) };
}

/** What stands at its start, for one that could not be read. */
const titleOf = (text: string) => [...text.trim().split('\n')[0]!].slice(0, 80).join('');
