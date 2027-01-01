// Shopping lists as text: what players paste, and what the multibuy window of the game takes.
import { oneLine } from '../sim/engine.ts';
import type { Need } from './loader.ts';

/** The endpoint for prices takes no more of one type. */
export const MAX_QUANTITY = 1_000_000_000;

// 1.000, 1,000 and 1 000, whatever the language of the game is.
const GROUPED = String.raw`\d{1,3}(?:[., '’]\d{3}){1,3}`;
const PLAIN = String.raw`\d{1,12}`;
const NUMBER = new RegExp(`^(?:${GROUPED}|${PLAIN})$`);
/** Nothing with a meaning is longer, and reading it could take long. */
const MAX_LINE = 300;
/** A name can have numbers at both ends, so each way to read a line is tried. */
const FORMS: [RegExp, name: number, quantity: number][] = [
  [new RegExp(`^(.+[^,]),? [x×]?(${PLAIN})$`, 'i'), 1, 2],
  [new RegExp(`^(.+?),? (?:[x×] ?)?(${GROUPED}|${PLAIN})$`, 'i'), 1, 2],
  [new RegExp(`^(${PLAIN}) ?[x×]? (.+)$`, 'i'), 2, 1],
  [new RegExp(`^(${GROUPED}) ?[x×]? (.+)$`, 'i'), 2, 1],
];

/** NaN when it is no number of pieces. */
export function quantityIn(text: string): number {
  const value = NUMBER.test(text) ? Number(text.replaceAll(/\D/g, '')) : NaN;
  return value >= 1 && value <= MAX_QUANTITY ? value : NaN;
}

/**
 * Reads `Name 5`, `Name x5`, `5 Name`, a table from the game and EFT, mixed as they come. `resolve` gives the type of a
 * name. `loaded`: so many of a charge are in a module. A type that comes twice is one item. A line, or the part of it, that
 * makes no sense is in `unknownLines`, so that it can be shown.
 */
export function readList(
  text: string,
  resolve: (name: string) => number | undefined,
  loaded: (module: number, charge: number) => number = () => 1,
): { items: Need[]; unknownLines: string[] } {
  const items = new Map<number, number>();
  const unknownLines: string[] = [];
  const add = (type: number, quantity: number) => items.set(type, (items.get(type) ?? 0) + quantity);
  // The game marks translated names with a star.
  const typeOf = (name: string) => resolve(name) ?? (name.endsWith('*') ? resolve(name.slice(0, -1)) : undefined);

  /** Whether the line has a meaning. */
  const read = (cells: string[]): boolean => {
    const [first = '', second = ''] = cells;
    if (cells.filter(Boolean).length > 1) {
      // The game leaves the number out for a single assembled one, and then other columns with words follow.
      const others = cells.slice(2).filter(Boolean);
      const later = others.some((cell) => /\p{L}/u.test(cell)) ? '1' : others.join(' and ');
      const [name, quantity] = NUMBER.test(first) && typeOf(first) === undefined ? [second, first] : [first, second || later];
      const type = typeOf(name);
      if (type === undefined || Number.isNaN(quantityIn(quantity))) return false;
      return add(type, quantityIn(quantity)), true;
    }
    const line = cells.find(Boolean)!.replace(/ \[\d+\]$/, '').replace(/ ?\/offline$/i, '');
    const whole = typeOf(line);
    if (whole !== undefined) return add(whole, 1), true;
    for (const [form, name, quantity] of FORMS) {
      const found = form.exec(line);
      const type = found && typeOf(found[name]!);
      if (type && !Number.isNaN(quantityIn(found[quantity]!))) return add(type, quantityIn(found[quantity]!)), true;
    }
    // A module with what is loaded.
    for (let at = line.lastIndexOf(', '); at > 0; at = line.lastIndexOf(', ', at - 1)) {
      const module = typeOf(line.slice(0, at).replace(/ ?\/offline$/i, ''));
      if (module === undefined) continue;
      // No charge but a quantity that makes no sense.
      if (/^[x×]?[^\p{L}]*$/iu.test(line.slice(at + 2))) return false;
      const charge = typeOf(line.slice(at + 2));
      add(module, 1);
      if (charge === undefined) unknownLines.push(line.slice(at + 2));
      else add(charge, loaded(module, charge));
      return true;
    }
    return false;
  };

  /** In what an EFT has at its end for a mutated module, which stands among the others already. */
  let mutation = false;
  let inFit = false;
  for (const raw of text.split(/\r\n|[\n\r\u2028\u2029]/)) {
    const cells = raw.split('\t').map(oneLine);
    const line = cells.filter(Boolean).join(' ');
    if (line === '') {
      mutation = false;
      continue;
    }
    if (inFit && /^\[\d+\] /.test(line)) mutation = true;
    if (mutation || /^\[empty [^\]]*\]$/i.test(line)) continue;
    const ship = /^\[([^,\]]+),.*\]$/.exec(line)?.[1];
    inFit ||= ship !== undefined;
    if (line.length > MAX_LINE || !read(ship === undefined ? cells : [ship])) unknownLines.push(line);
  }
  return { items: [...items].map(([type, quantity]) => ({ type, quantity })), unknownLines };
}

/** One line for each item, as the multibuy window of the game takes it. */
export const writeMultibuy = (items: { name: string; quantity: number }[]): string =>
  items.map(({ name, quantity }) => `${oneLine(name)} ${quantity}`).join('\n');
