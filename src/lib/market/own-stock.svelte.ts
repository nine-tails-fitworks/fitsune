import { stock, type OwnStock, type Stock } from './stock.ts';
import type { Need } from './loader.ts';

/** After a change this long nothing else has to happen. */
const REST_MS = 500;
/** When to ask again while EVE has not answered everything: hundreds of pages take minutes. After the last one it ends. */
const AGAIN_MS = [3000, 5000, 10_000, 20_000, 30_000, 60_000, 60_000, 60_000];
/** With the next thing somebody does it is asked for again. EVE has a new list every hour, but a character may have been switched on. */
const OLD_MS = 5 * 60_000;
/** The endpoint takes no more at once. */
const MOST = 500;

/** What the account owns of the wanted types. Asks the server, which asks EVE when it is time. */
export class OwnStockLoader {
  /** Of the last answer, for its types only. */
  known = $state.raw<OwnStock | null>(null);
  failed = $state(false);
  /** Something is still missing, and nobody asks again by itself. */
  ended = $state(false);
  /** An answer is on its way, or it asks again by itself. */
  asks = $state(false);
  #types = $state.raw(new Set<number>());
  #open: number[] | 'schiffe' = [];
  #wanted = '';
  #asked = 0;
  /** An answer to anything but the last question is outdated. */
  #turn = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  /** Called whenever somebody does something. With 'schiffe' the answer has everything about all ships but the ships. `stamp`: another one when the characters have changed. */
  want(needs: Need[] | 'schiffe', stamp = ''): void {
    const types = needs === 'schiffe' ? needs : [...new Set(needs.map(({ type }) => type))].sort((a, b) => a - b).slice(0, MOST);
    if (types.length === 0) return;
    const wanted = `${types} ${stamp}`;
    if (wanted === this.#wanted && Date.now() - this.#asked < OLD_MS) return;
    const rest = this.#wanted === '' ? 0 : REST_MS;
    [this.#wanted, this.#asked] = [wanted, Date.now()];
    this.#open = types;
    this.#ask(rest);
  }

  /** Once more, because somebody wants it. */
  retry(): void {
    this.#asked = Date.now();
    this.#ask(0);
  }

  #ask(rest: number): void {
    clearTimeout(this.#timer);
    const [types, turn] = [this.#open, ++this.#turn];
    [this.failed, this.ended, this.asks] = [false, false, true];
    this.#timer = setTimeout(() => void this.#load(types, turn, 0), rest);
  }

  /** Whether the last answer says something about this type. What it does not know is not the same as nothing. */
  has(type: number): boolean {
    return this.known !== null && this.#types.has(type);
  }

  /** Nothing of it may be left when somebody else is logged in. */
  clear(): void {
    clearTimeout(this.#timer);
    this.#turn++;
    [this.known, this.failed, this.ended, this.asks, this.#types, this.#wanted] = [null, false, false, false, new Set(), ''];
  }

  /** Null until there is an answer. Types that are not in it yet are left out. Without `at` the place is suggested. */
  of(needs: Need[], hull: number | null, fitted: boolean, at?: string): Stock | null {
    return this.known && this.known.at !== null ? stock(this.known.assets, needs.filter(({ type }) => this.#types.has(type)), { hull, fitted, ...(at !== undefined && { at }) }) : null;
  }

  async #load(types: number[] | 'schiffe', turn: number, tries: number): Promise<void> {
    let answer: OwnStock | null = null;
    try {
      const response = await fetch(`/bestand?types=${types}`, { redirect: 'error', headers: { accept: 'application/json' } });
      if (response.ok) answer = (await response.json()) as OwnStock;
    } catch {
      // Says so in the panel.
    }
    if (turn !== this.#turn) return;
    if (answer) [this.known, this.#types] = [answer, new Set(types === 'schiffe' ? [] : types)];
    const open = !answer || answer.pending;
    const again = open || answer?.naming ? AGAIN_MS[tries] : undefined;
    // A name that does not come is no reason to complain.
    [this.failed, this.ended, this.asks] = [!answer, open && again === undefined, again !== undefined];
    if (again !== undefined) this.#timer = setTimeout(() => void this.#load(types, turn, tries + 1), again);
  }
}
