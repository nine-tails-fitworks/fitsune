import { untrack } from 'svelte';
import { MediaQuery } from 'svelte/reactivity';
import { remember, remembered } from './remember.ts';

export const PANELS = ['values', 'ammo', 'target', 'costs', 'holds', 'pilot'] as const;
/** `work`, the adviser, is only there while somebody has it open. */
export type PanelName = (typeof PANELS)[number] | 'work';

/** From 1800 px on the panels right of the slots stand in these columns, and each folds to a strip. */
export const COLUMNS = ['values', 'target', 'ammo'] as const;
export type Column = (typeof COLUMNS)[number];

/** The adviser takes the column of the ammunition. */
const columnOf = (name: PanelName) => (name === 'holds' ? 'values' : name === 'work' ? 'ammo' : name);

/** Which panel stands beside the slots where there is room for one. In wide and in narrow windows all of them are there. */
export class Tabs {
  /** The same widths as in the styles of Bench.svelte. */
  #oneOnly = new MediaQuery('(min-width: 1000px) and (max-width: 1799.98px)');
  /** False on the server, which does not know what this browser remembers. */
  started = $state(false);
  chosen = $state<PanelName>('values');
  #allThere = new MediaQuery('(min-width: 1800px)');
  #folded = $state.raw<readonly Column[]>([]);
  /** What somebody has folded, also while the page itself has opened it again. */
  #kept: readonly Column[] = [];
  #there: () => readonly PanelName[];
  /** The adviser is open. */
  works = $state(false);
  /** Which of the two a wide window shows then. */
  #front = $state<'work' | 'ammo'>('work');
  /** The panel that was chosen before it. */
  #before: PanelName = 'values';

  /** `there` gives the panels that have something to show. The pilot always has. */
  constructor(there: () => readonly PanelName[]) {
    this.#there = there;
  }

  get there(): readonly PanelName[] {
    return this.#there();
  }

  get current(): PanelName {
    return this.there.includes(this.chosen) ? this.chosen : 'pilot';
  }

  get on(): boolean {
    return this.started && this.#oneOnly.current;
  }

  isFolded(column: Column): boolean {
    return this.started && this.#allThere.current && this.#folded.includes(column);
  }

  /** Whether it has to leave its column to the other one. */
  isBehind(name: PanelName): boolean {
    return this.works && (name === 'work' || name === 'ammo') && this.#front !== name;
  }

  /** Whether somebody can see it now. */
  sees(name: PanelName): boolean {
    if (this.#allThere.current && this.isBehind(name)) return false;
    return this.on ? this.current === name : !COLUMNS.some((column) => column === columnOf(name) && this.isFolded(column));
  }

  start(): void {
    this.#kept = COLUMNS.filter((column) => remembered('folded')?.split(' ').includes(column));
    this.#folded = this.#kept;
    const last = PANELS.find((name) => name === remembered('panel'));
    if (last) this.chosen = last;
    this.started = true;
  }

  fold(column: Column): void {
    const folds = !this.#folded.includes(column);
    const changed = (list: readonly Column[]) => [...list.filter((one) => one !== column), ...(folds ? [column] : [])];
    this.#folded = changed(this.#folded);
    this.#kept = changed(this.#kept);
    remember('folded', this.#kept.join(' '));
  }

  /** What leads into a panel brings it into sight. That is not remembered. */
  show(name: PanelName): void {
    this.chosen = name;
    if (name === 'work' || name === 'ammo') this.#front = name;
    // Also called in effects, which must not run again when a column is folded.
    this.#folded = untrack(() => this.#folded).filter((column) => column !== columnOf(name));
  }

  /** What somebody chooses is remembered. What the page opens by itself is not: then it calls `show`. */
  choose(name: PanelName): void {
    this.show(name);
    if (this.there.length > 1 && name !== 'work') remember('panel', name);
  }

  /** Brings the adviser into sight. */
  open(): void {
    if (!this.works) this.#before = this.chosen;
    this.works = true;
    this.show('work');
  }

  close(): void {
    if (!this.works) return;
    this.works = false;
    if (this.chosen === 'work') this.chosen = this.#before;
    this.#folded = this.#kept;
  }
}
