import {
  calculate,
  import_fit,
  initSync,
  load_names,
  load_sde,
  post_load,
  save_esf,
  save_esi_fitting,
  type Calculation,
  type DogmaError,
  type EsiFitting,
  type EsiFittingItem,
  type Fit,
  type ImportedFit,
  type Options,
} from '@eveshipfit/dogma-engine';
import type { Sde, SdeType } from '@eveshipfit/sde-loader';
import { texts } from '../i18n.ts';
import { baseOf, isUnknown, withBases } from './abyss.ts';
import { FITTING_ATTR } from './attributes.ts';
import type { SkillLevels } from './skills.ts';

export type * from '@eveshipfit/dogma-engine';

/** For what has no name in the game data. */
const TEXTS = texts({ de: { type: (id: number) => `Typ ${id}` }, en: { type: (id) => `Type ${id}` } });
export const MAX_FIT_BYTES = 65_536;
/** The largest fit ESI can store. */
export const MAX_FIT_ITEMS = 512;
/** The import gets slow with thousands of lines, and it blocks the process. */
const MAX_FIT_LINES = 1000;
/** Each one costs another import. With more it is no fit of this game. */
const MAX_UNKNOWN = 100;

/** OUTDATED: a part that no longer goes there since EVE has changed. */
export type FitImportErrorCode = 'EMPTY' | 'TOO_LARGE' | 'UNKNOWN_TYPE' | 'OUTDATED' | 'NOT_A_FIT' | 'TIMEOUT';

export class FitImportError extends Error {
  readonly code: FitImportErrorCode;
  readonly typeName: string | undefined;

  constructor(code: FitImportErrorCode, message: string, options: { typeName?: string; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = 'FitImportError';
    this.code = code;
    this.typeName = options.typeName;
  }
}

const FIGHTER = 87;

let loadedBuild: number | undefined;
/** The same data as the engine has. */
export let loadedSde: Sde;

/** Starts the engine and returns the SDE build. The engine takes its data once per process, so later calls change nothing. */
export function initEngine(input: { wasm: BufferSource | WebAssembly.Module; sde: Sde; names?: Uint8Array }): number {
  if (loadedBuild !== undefined) return loadedBuild;
  initSync({ module: input.wasm });
  const build = load_sde(input.sde.bytes);
  if (input.names) load_names(input.names);
  loadedBuild = build;
  loadedSde = input.sde;
  return build;
}

/**
 * Reads a pasted fit in any format the engine knows.
 * The engine derives module states from skills on import. They are read with all skills at V, so the same text gives
 * the same fit for every pilot and no module is switched off silently.
 * `stopped`: propulsion modules that are only online here, because the text has another one running before them.
 */
export function importFit(text: string, all5: SkillLevels, pilot: SkillLevels = all5): ImportedFit & { stopped: number[] } {
  // Before anything looks at the text.
  if (new TextEncoder().encode(text).length > MAX_FIT_BYTES) {
    throw new FitImportError('TOO_LARGE', `The fit is larger than ${MAX_FIT_BYTES} bytes.`);
  }
  const trimmed = tidy(text.trim());
  if (trimmed === '') throw new FitImportError('EMPTY', 'The fit is empty.');
  if (!trimmed.startsWith('{') && trimmed.split('\n', MAX_FIT_LINES + 1).length > MAX_FIT_LINES) {
    throw new FitImportError('TOO_LARGE', `The fit has more than ${MAX_FIT_LINES} lines.`);
  }
  // The engine would read the first one and drop the others without a word.
  // Only blanks before the header: \s would run across line breaks, from every one of them again.
  if ((trimmed.match(/^[^\S\r\n\u2028\u2029]*%esf\//gm)?.length ?? 0) > 1) throw new FitImportError('NOT_A_FIT', 'more than one fit');
  if (trimmed.startsWith('[') && trimmed.split('\n').some((line, i) => i > 0 && /^\[[^\],]+,[^\]]*\]$/.test(line))) {
    throw new FitImportError('NOT_A_FIT', 'more than one fit');
  }
  try {
    const imported = import_fit(trimmed, { skills: all5 });
    if (imported.fit.items.length > MAX_FIT_ITEMS) {
      throw new FitImportError('TOO_LARGE', `The fit has more than ${MAX_FIT_ITEMS} items.`);
    }
    const name = oneLine(imported.fit.name ?? '');
    const hasStates = imported.format === 'esf' || imported.format === 'esf_link';
    const { items, stopped } = oneDrive(hasStates ? imported.fit : withKnownStates(imported.fit));
    return { ...imported, fit: withPilot({ ...imported.fit, name, items }, all5, pilot), stopped };
  } catch (error) {
    throw asImportError(error);
  }
}

/**
 * With the states an import gives when it knows the values: without them the engine lets some mutated modules never run, and
 * takes mutated drones for ones that need no bandwidth. All drones share that, so all of them are asked again.
 */
function withKnownStates(fit: Fit): Fit {
  type Item = Fit['items'][number];
  const isAsked = (item: Item) => isUnknown(item, loadedSde);
  if (!fit.items.some(isAsked)) return fit;
  const isDrone = ({ slot }: Item) => slot.type === 'drone_bay';
  const others = fit.items.filter((item) => !isDrone(item));
  // One stack again of what the import has split.
  const stacks = new Map<string, Item>();
  for (const item of fit.items.filter(isDrone)) {
    const key = JSON.stringify([item.type_id, item.mutation?.base, ...(item.mutation?.attributes instanceof Map ? item.mutation.attributes : [])]);
    stacks.set(key, { ...item, state: 'active', quantity: (stacks.get(key)?.quantity ?? 0) + (item.quantity ?? 1) });
  }
  const asked = others.map((item): Item => (isAsked(item) && item.state !== 'offline' ? { ...item, state: 'active' } : item));
  const { items } = post_load(withBases({ ...fit, items: [...asked, ...stacks.values()] }, loadedSde));
  const stateIn = ({ slot, state }: Item) => items.find((other) => other.slot.type === slot.type && 'index' in slot && 'index' in other.slot && other.slot.index === slot.index)?.state ?? state;
  // They come in the same order, only split.
  const flying = items.filter(isDrone);
  const drones = [...stacks.values()].flatMap((stack) => {
    const parts: Item[] = [];
    for (let left = stack.quantity!; left > 0; left -= parts.at(-1)!.quantity!) {
      const { quantity = 1, state } = flying.shift()!;
      parts.push({ ...stack, quantity, state });
    }
    return parts;
  });
  return { ...fit, items: [...others.map((item) => (isAsked(item) ? { ...item, state: stateIn(item) } : item)), ...drones] };
}

/** With the states an import of today gives, for a fit in which nobody has chosen any. The same fit when it has nothing mutated without values. */
export function withStatesAnew(fit: Fit, sde: Sde): Fit {
  if (!fit.items.some((item) => isUnknown(item, sde))) return fit;
  return { ...fit, items: oneDrive(withKnownStates(fit)).items.map((item) => waiting(item, sde)) };
}

/** A module for moments does not run from the start. */
const waiting = <T extends Fit['items'][number]>(item: T, sde: Sde): T =>
  item.state === 'active' && sde.type(item.type_id) && isMomentary(baseOf(item, sde)!) ? { ...item, state: 'online' } : item;

/** Of several running propulsion modules only the first one goes on. The states of esf/1 are taken as they are written. */
function oneDrive(fit: Fit): { items: Fit['items']; stopped: number[] } {
  const running = fit.items.filter(({ slot, state }) => slot.type === 'medium' && (state === 'active' || state === 'overload'));
  if (running.length < 2) return { items: fit.items, stopped: [] };
  const { items } = calculateFit(fit);
  const isDrive = (item: Fit['items'][number]) => {
    const { attributes } = items[fit.items.indexOf(item)]!;
    return attributes.get(FITTING_ATTR.maxGroupActive)?.value === 1 && (attributes.get(FITTING_ATTR.speedFactor)?.value ?? 0) > 0;
  };
  const later = running.filter(isDrive).slice(1);
  return { items: fit.items.map((item) => (later.includes(item) ? { ...item, state: 'online' } : item)), stopped: later.map(({ type_id }) => type_id) };
}

/** An EFT as the engine takes it: no blanks at the ends of lines, and the sign for a module that is off in small letters. */
function tidy(text: string): string {
  if (!text.startsWith('[')) return text;
  return text.split('\n').map((line) => line.trimEnd().replace(/\/offline(?=$| \[\d+\]$)/i, '/offline')).join('\n');
}

/**
 * Whether a module is there for moments only, like an Assault Damage Control or a jump drive, or stops the ship, like a siege
 * module or a cyno. Active from the start its values would look like those the ship always has. Launchers count as weapons.
 * Of a mutated module only the type before the mutation says it, see `baseOf`.
 */
export const isMomentary = ({ attributes }: SdeType) =>
  (attributes.get(FITTING_ATTR.disallowRepeatingActivation) === 1 && !attributes.has(FITTING_ATTR.chargeGroup1)) || attributes.get(FITTING_ATTR.speedFactor) === -100;

export type Missing = { name: string; quantity: number }[];

/**
 * Like `importFit`, but parts that are not in the game data are left out. `missing` names everything of the text that is not
 * in the fit. A text without a known ship is refused all the same. Of the formats only esf/1 knows active and online, in the
 * others momentary modules are online.
 */
export function importKnown(text: string, all5: SkillLevels, sde: Sde): ReturnType<typeof importFit> & { missing: Missing } {
  const missing = new Map<string, number>();
  const leave: Leave = (name, quantity) => missing.set(name, (missing.get(name) ?? 0) + quantity);
  const listed = () => [...missing].map(([name, quantity]) => ({ name, quantity }));
  let imported: ReturnType<typeof importFit> | undefined;
  let rest = withoutHeadings(text.trim(), leave);
  for (let tries = 0; !imported; tries++) {
    try {
      imported = importFit(rest, all5);
    } catch (error) {
      const less = error instanceof FitImportError && tries < MAX_UNKNOWN ? withoutUnknown(rest, error, leave) : rest;
      if (less === rest) throw error;
      rest = less;
    }
  }
  // JSON brings ids, and the engine accepts any number.
  const { ship } = imported.fit;
  if (!sde.type(ship.type_id)) throw new FitImportError('UNKNOWN_TYPE', `Unknown item: ${ship.type_id}`, { typeName: String(ship.type_id) });
  const hasStates = imported.format === 'esf' || imported.format === 'esf_link';
  const items = imported.fit.items.flatMap((given) => {
    const type = sde.type(given.type_id);
    const item = hasStates ? given : waiting(given, sde);
    const { charge, ...module } = item;
    if (!type) return leave(TEXTS.type(item.type_id), item.quantity ?? 1), [];
    if (!charge || sde.type(charge.type_id)) return [item];
    return leave(TEXTS.type(charge.type_id), 1), [module];
  });
  const read = { ...imported, fit: { ...imported.fit, items } };
  // Here the engine skips places it does not know, too.
  return { ...read, missing: read.format === 'esi_fitting' ? leftOut(text, read, sde) : listed() };
}

type Leave = (name: string, quantity: number) => void;

/** An EFT without lines like `[1] Second row` that no module refers to: what stands below them would go with them as what `[1]` has rolled. */
function withoutHeadings(text: string, leave: Leave): string {
  if (!text.startsWith('[')) return text;
  const lines = text.split('\n');
  const marks = new Set(lines.map((line) => / (\[\d+\])$/.exec(line.trimEnd())?.[1]));
  const rest: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const mark = /^\[\d+\](?= |$)/.exec(line)?.[0];
    if (i === 0 || !mark || marks.has(mark)) {
      rest.push(line);
      continue;
    }
    const name = line.slice(mark.length).trim();
    if (name) leave(name, 1);
    // A real one, only its module is not there: the mutaplasmid and its values go as well.
    if (/ Mutaplasmid$/.test(lines[i + 1]?.trimEnd() ?? '')) i += /^\s*\w+ -?\d/.test(lines[i + 2] ?? '') ? 2 : 1;
  }
  return rest.join('\n');
}

/** The text without what the import has failed on. Unchanged when that is no part of the fit. */
function withoutUnknown(text: string, { code, message, typeName }: FitImportError, leave: Leave): string {
  const line = /esf\/1: line (\d+): (?:no mutaplasmid for|unknown attribute) /.exec(message)?.[1];
  if (line) {
    const lines = text.split('\n');
    const [, quantity, name] = /^(?:(\d+)x )?(.*?)(?: \+.*)?$/.exec(lines.splice(Number(line) - 1, 1)[0]!.trim())!;
    leave(name!, Number(quantity ?? 1));
    return lines.join('\n');
  }
  const noRoll = code === 'NOT_A_FIT' && /^EFT: (?:invalid mutation )?\[(\d+)\]/.exec(message)?.[1];
  if (noRoll) return withoutMutated(text, noRoll, leave);
  if (code !== 'UNKNOWN_TYPE') return text;
  // The base or the mutaplasmid in what an EFT has at its end for a mutated module.
  const lines = text.startsWith('[') ? text.split('\n') : [];
  const at = lines.findIndex((one, i) => i > 0 && (one.replace(/^\[\d+\] /, '').trim() === typeName && (/^\[\d+\] /.test(one) || /^\[\d+\] /.test(lines[i - 1]!))));
  const number = at < 0 ? undefined : (/^\[(\d+)\] /.exec(lines[at]!) ?? /^\[(\d+)\] /.exec(lines[at - 1]!))![1];
  return number ? withoutMutated(text, number, leave) : without(text, typeName!, leave);
}

/** An EFT without its mutated module of this number. */
function withoutMutated(text: string, number: string, leave: Leave): string {
  const lines = text.split('\n');
  const start = lines.findIndex((line, i) => i > 0 && line.startsWith(`[${number}] `));
  if (start < 0) return text;
  const length = lines.slice(start + 1).findIndex((line) => line.trim() === '' || line.startsWith('['));
  lines.splice(start, length < 0 ? lines.length : length + 1);
  const module = lines.findIndex((line, i) => i > 0 && line.trimEnd().endsWith(` [${number}]`));
  if (module >= 0) leave(lines.splice(module, 1)[0]!.replace(/ \[\d+\]\s*$/, '').replace(/ \/offline$/i, ''), 1);
  return lines.join('\n');
}

/** The text without this item or charge, as often as it is there. Unchanged when it is not found. */
function without(text: string, name: string, leave: Leave): string {
  if (/^\d+:/.test(text)) {
    const parts = text.split(':').filter((part, i) => {
      const [id, quantity] = part.split(';');
      if (i === 0 || id!.replace(/_$/, '') !== name) return true;
      leave(name, Number(quantity) || 1);
      return false;
    });
    return parts.join(':');
  }
  const lines = text.split('\n').flatMap((line, i) => {
    if (i === 0) return [line];
    const [before, after] = around(line, line.indexOf(name), name);
    const quantity = /^(\d+)x$/.exec(before)?.[1] ?? /^\s+x(\d+)/.exec(after)?.[1];
    if ((before === '' || /^\d+x$/.test(before)) && /^(?:$|\s*,|\s+(?:x\d|[/[:!@+]))/.test(after)) {
      leave(`${name}${after.replace(/^\s+x\d+/, '').replace(/\s[/!@+].*$/, '').trimEnd()}`, Number(quantity ?? 1));
      return [];
    }
    const [module, rest] = around(line, line.lastIndexOf(name), name);
    if (!/[,:]$/.test(module) || !/^(?:$|\s+[/[!@])/.test(rest)) return [line];
    leave(name, 1);
    return [module.slice(0, -1).trimEnd() + rest];
  });
  return lines.join('\n');
}

const around = (line: string, at: number, name: string): [before: string, after: string] =>
  at < 0 ? ['?', '?'] : [line.slice(0, at).trim(), line.slice(at + name.length).trimEnd()];

/**
 * The same fit with another pilot. `all5` has to list every skill: what the pilot does not have is filled in as level 0,
 * because the engine applies the hull bonuses of a skill it does not know as if it were at level I.
 */
export function withPilot(fit: Fit, all5: SkillLevels, pilot: SkillLevels): Fit {
  const untrained = Object.fromEntries(Object.keys(all5).map((id) => [id, 0]));
  return { ...fit, character: { skills: { ...untrained, ...pilot } } };
}

/**
 * Without line breaks, which would add lines to an EFT, and without control characters and those that turn the text
 * around. Empty when nothing of it can be seen. U+2800 is an empty Braille sign.
 */
export function oneLine(text: string): string {
  const line = text.replaceAll(/\s+/g, ' ').replaceAll(/[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu, '').trim();
  return /[^\s\u2800\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(line) ? line : '';
}

/** The same fit with these implants instead of its own. Boosters stay. Implants the game data does not know are left out. */
export function withImplants(fit: Fit, implants: number[], sde: Sde): Fit {
  const others = fit.items.filter(({ slot }) => slot.type !== 'implant');
  const worn = implants.flatMap((type_id): Fit['items'] => {
    const index = sde.type(type_id)?.attributes.get(FITTING_ATTR.implantness);
    return index === undefined ? [] : [{ type_id, slot: { type: 'implant', index }, state: 'online' }];
  });
  return { ...fit, items: [...others, ...worn] };
}

/**
 * Items asked to be active get the state an import gives them, with all skills at V like `importFit`.
 * Of modules that exclude each other the first one wins. The engine also moves fighters from the bay into free tubes.
 * Only for the states: a mutated item without its values comes back with those of its base.
 */
export function withImportStates(fit: Fit, all5: SkillLevels): Fit {
  return post_load({ ...withBases(fit, loadedSde), character: { skills: all5 } });
}

/** The one place where fits are calculated: mutated items without their values count like an ordinary module, see `withBases`. */
export function calculateFit(fit: Fit, options?: Options): Calculation {
  return calculate(withBases(fit, loadedSde), options);
}

/** Throws a FitImportError for a fit the format cannot say: the import accepts more than this can write. */
export function exportEsf(fit: Fit): string {
  try {
    return save_esf(fit);
  } catch (error) {
    throw asImportError(error);
  }
}

/** ESI knows no implants and boosters. The engine would put them into the cargo hold, where they die with the ship. */
export function exportEsiFitting(fit: Fit): EsiFitting {
  return save_esi_fitting({ ...fit, items: fit.items.filter(({ slot }) => slot.type !== 'implant' && slot.type !== 'booster') });
}

/** The items of an ESI fitting that are not in the fit read from it: the engine skips flags it does not know. */
export function missingFromEsi(fitting: EsiFitting, fit: Fit): EsiFittingItem[] {
  // The engine writes these under another flag than it reads them.
  const written = (flag: string) => flag.replace(/^FighterTube\d+$/, 'FighterBay').replace(/^(Implant|Booster)$/, 'Cargo');
  const place = ({ flag, type_id }: EsiFittingItem) => `${written(flag)} ${type_id}`;
  const left = new Map<string, number>();
  for (const item of save_esi_fitting(fit).items) left.set(place(item), (left.get(place(item)) ?? 0) + item.quantity);
  return fitting.items.flatMap((item) => {
    const there = left.get(place(item)) ?? 0;
    // In a slot only the presence counts: the engine does not keep how many charges are loaded.
    const inSlot = /\d$/.test(written(item.flag));
    const taken = inSlot && there > 0 ? item.quantity : Math.min(there, item.quantity);
    if (!inSlot) left.set(place(item), there - taken);
    return taken < item.quantity ? [{ ...item, quantity: item.quantity - taken }] : [];
  });
}

/** By name what an ESI fitting has and the fit read from it has not. */
function leftOut(text: string, { fit }: ImportedFit, sde: Sde): Missing {
  return missingFromEsi(JSON.parse(text.trim()) as EsiFitting, fit).map(({ type_id, quantity }) => ({ name: sde.type(type_id)?.name ?? TEXTS.type(type_id), quantity }));
}

/**
 * Why the server refuses to store the fit, null for one that is up to date. The game keeps old fits as they were, and
 * no format can store these parts in the place they had.
 */
export function outdatedPart(fit: Fit, sde: Sde): FitImportError | null {
  for (const { slot, type_id } of fit.items) {
    const type = sde.type(type_id);
    const isOld = slot.type === 'subsystem' ? type?.published === false : slot.type === 'drone_bay' && type?.categoryId === FIGHTER;
    if (isOld) return new FitImportError('OUTDATED', `Outdated item: ${type!.name}`, { typeName: type!.name });
  }
  return null;
}

function asImportError(error: unknown): unknown {
  if (!isDogmaError(error)) return error;
  if (error.code !== 'UNKNOWN_TYPE') return new FitImportError('NOT_A_FIT', error.message, { cause: error });
  // For esf the engine gives the name in the message only.
  const typeName = error.type_name ?? error.type_id?.toString() ?? /unknown type "(.*)"$/s.exec(error.message)?.[1] ?? error.message;
  return new FitImportError('UNKNOWN_TYPE', `Unknown item: ${typeName}`, { typeName, cause: error });
}

function isDogmaError(error: unknown): error is DogmaError {
  return error instanceof Error && error.name === 'DogmaError';
}
