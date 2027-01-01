// A doctrine as text and as parts to buy, and the fits in a text that somebody pastes.
import type { Sde } from '@eveshipfit/sde-loader';
import type { Part } from '../market/parts.ts';
import type { DoctrineFit, Position } from './types.ts';

/** `[Hull, name]`, also a broken one or a time stamp: what follows it would change the fit before it. An empty slot is no header, and `[1] …` see below. */
const HEADER = /^\[(?!\d+\]|empty |leere)/i;

/** Whether a fit from `splitFits` starts with `[Hull, …`. Any other one is what stands behind a heading, a time stamp or a broken header. */
export const hasHead = (fit: string): boolean => /^\[[^[\],\n]+,/.test(fit);

const [SHIP, STRUCTURE] = [6, 65];
/** Whether a name is one of a ship or structure. The engine does not mind capitals. */
export function shipsIn(sde: Sde): (name: string) => boolean {
  let names: Set<string> | undefined;
  return (name) => (names ??= new Set([...sde.types()].flatMap((type) => ([SHIP, STRUCTURE].includes(type.categoryId) ? [type.name.toLowerCase()] : [])))).has(name.trim().toLowerCase());
}

/**
 * A line with `[Hull, name]` behind something else, as in Discord or a list, from its bracket on and without the signs that
 * make it bold or code. Only with a real ship: `Rigs [T1, cheap]` is a remark, and what stands below it belongs to the fit
 * before. Not behind a quote: there it is part of a name in another form of a fit.
 */
function headIn(line: string, isShip: (name: string) => boolean): string {
  if (!line.includes('[') || /^\[[^[\],{}]+,/.test(line)) return line;
  const at = [...line.matchAll(/\[([^[\],{}]+),/g)].find(([, name]) => isShip(name!))?.index ?? 0;
  if (at < 1 || line.lastIndexOf(']') < at || line.lastIndexOf('"', at) >= 0) return line;
  return line.slice(at).replace(/(?<=\])[*_~`|]+$/, '');
}

/**
 * Each fit in a text with other things around it, as it stands there. One goes from its header to the next header: what
 * is between two fits belongs to the one before it, and whoever reads that one says what it does not know. `before` is
 * what stands before the first one, all of it when there is none. What stands before a header on its line is left out.
 * A line `[1] …` belongs to a fit in which a module has the mark `[1]`: it says what that one has rolled. In any other
 * fit it is a heading, and ends it like a header.
 */
export function splitFits(text: string, isShip: (name: string) => boolean): { before: string; fits: string[] } {
  const blocks: string[][] = [[]];
  let marks = new Set<string>();
  for (const line of text.split(/\r\n|\r|\n/).map((one) => headIn(one.trim(), isShip))) {
    const mark = /^\[\d+\]/.exec(line)?.[0];
    if (HEADER.test(line) || (mark && blocks.length > 1 && !marks.has(mark))) {
      blocks.push([line]);
      marks = new Set();
    } else {
      blocks.at(-1)!.push(line);
      if (line.includes('[')) for (const [one] of line.matchAll(/(?<=\S )\[\d+\]/g)) marks.add(one);
    }
  }
  const [before, ...fits] = blocks.map((lines) => lines.join('\n').trim());
  return { before: before!, fits };
}

/** The first lines of esf/1: the hull, the name in quotes, in which a quote is two, and the mode of a ship that has one. */
const ESF_HEAD = /^(%esf\/1\n[^\n"]+?)(?: "(?:[^"\n]|"")*")?( \/[^\n"/]+)?(?=\n|$)/;

/**
 * What is stored of a fit, with the name it has in the doctrine: whoever may read the content does not learn how it was
 * called among somebody's own fits. Null when it is not certain where the old name stands.
 */
export const esfOf = ({ name, esf }: Pick<DoctrineFit, 'name' | 'esf'>): string | null =>
  ESF_HEAD.test(esf) && !name.includes('\n') ? esf.replace(ESF_HEAD, (_, hull: string, mode = '') => `${hull} "${name.replaceAll('"', '""')}"${mode}`) : null;

/** With the name it has in the doctrine. Only one that ends no header and starts none can be read again. */
export const eftOf = ({ name }: Pick<DoctrineFit, 'name'>, eft: string): string =>
  eft.replace(/^\[([^,\]]+),.*/, (_, hull: string) => `[${hull}, ${name.replaceAll('[', '(').replaceAll(']', ')')}]`);

type Positions = { positions: Position[] };

/** Whether the esf/1 has values of mutated modules, like `Gyrostabilizer II +Unstable {damageMultiplier 1.2}`. */
export const hasRolled = (esf: string) => /^[^"\n]+ \+[^"\n]+ \{/m.test(esf);

/** All fits as EFT one after the other. `read` is what the engine says about each, by id. */
export const writeDoctrine = ({ positions }: Positions, read: ReadonlyMap<string, { eft: string; eftRolled: string | null }>, isRolled = false): string =>
  positions.flatMap(({ fits }) => fits.map((fit) => writeFit(fit, read.get(fit.id)!, isRolled))).join('\n\n\n');

/** `isRolled`: with the values of mutated modules, which the game does not know. */
export const writeFit = (fit: Pick<DoctrineFit, 'name'>, { eft, eftRolled }: { eft: string; eftRolled: string | null }, isRolled: boolean) => eftOf(fit, (isRolled && eftRolled) || eft);

/** The first fit of each position as often as it is needed. */
export const doctrineParts = ({ positions }: Positions, read: ReadonlyMap<string, { parts: Part[] }>): Part[] =>
  positions.flatMap(({ count, fits }) => read.get(fits[0]!.id)!.parts.map((part) => ({ ...part, quantity: part.quantity * count })));
