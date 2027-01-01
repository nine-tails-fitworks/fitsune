// When which prices are asked for. A visitor has only so many questions for EVE, see server/esi.ts.
import type { Answered, Why } from './parts.ts';
import { AGAIN_MS, cents, type Offer, type Reason } from './price.ts';

export type Need = { type: number; quantity: number };
/** `at` in ms of this computer. `pending`: EVE is still being asked, more may come in a few seconds. */
export type Asked =
  | { at: number | null; pending: boolean; why?: Reason | null; items: ({ type: number } & Offer)[] }
  | { problem: 'busy' | 'failed'; waitMs?: number };

/** After a change this long nothing else has to happen. */
const REST_MS = 500;
/** The other places wait until somebody has stopped trying parts. */
const OTHERS_REST_MS = 4000;
/** With the next thing somebody does they are asked for again. EVE has new ones every 5 minutes. */
const OLD_MS = { chosen: 5 * 60_000, others: 15 * 60_000, unknown: 60_000 };
/** So many questions a visitor has in 15 minutes, see server/esi.ts. */
const QUESTIONS = 500;
/** The other places get this many of them, the rest is for the chosen one. */
const OTHERS_MOST = 300;
/** So long the server has the orders of a type, whatever quantity is wanted. */
const KEPT_MS = 5 * 60_000;
const WINDOW_MS = 15 * 60_000;
/** While somebody keeps changing things the chosen place asks for everything this often in that time. */
const TURNS = WINDOW_MS / KEPT_MS;
/** So many that might take the place of a part are asked for at once: those in sight have their price soon, and closing the window saves the rest. */
const MAYBE_AT_ONCE = 10;
/** The endpoint takes no more at once. */
const MOST = 300;

type Entry = { offer: Offer; at: number | null; why: Why | null; answered: number; tries: number; next: number };
const NOT_KNOWN: Offer = { state: 'unknown', found: 0, total: 0 };
const keyOf = (place: string, { type, quantity }: Need) => `${place} ${type} ${quantity}`;

/** Asks for the prices that are wanted and not known. An answer is kept under its place, type and quantity, so a late one cannot get to another fit. */
export class PriceLoader {
  readonly #ask: (place: string, items: Need[]) => Promise<Asked>;
  readonly #changed: () => void;
  readonly #known = new Map<string, Entry>();
  readonly #running = new Set<string>();
  /** The first one is the chosen one. */
  #places: string[] = [];
  #items: Need[] = [];
  /** What might take the place of a part, the first in sight first. Only at the chosen place, and after everything of the fit. */
  #maybe: Need[] = [];
  /** Nothing is asked before. */
  #from = 0;
  #othersFrom = 0;
  /** After too many questions, in ms of this computer. */
  pausedUntil = 0;
  /** What was asked beyond the fit itself at the chosen place. */
  #extra: { time: number; count: number }[] = [];
  /** When a type was asked for at a place. */
  readonly #asked = new Map<string, number>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** The other places have had their share of the questions for now. */
  resting = false;
  /** More of what might take the place of a part would take questions from the fit itself. */
  enough = false;

  constructor(ask: (place: string, items: Need[]) => Promise<Asked>, changed: () => void) {
    this.#ask = ask;
    this.#changed = changed;
  }

  /** What is wanted from now on, each type once. Called whenever somebody does something. */
  want(places: string[], items: Need[], maybe: Need[] = []): void {
    const now = Date.now();
    const text = (all: Need[]) => all.map((need) => keyOf('', need)).join();
    if (this.#items.length > 0 && text(items) !== text(this.#items)) {
      this.#from = now + REST_MS;
      this.#othersFrom = now + OTHERS_REST_MS;
    }
    // Nobody waits for a place they have just chosen.
    if (this.#places.length > 0 && places[0] !== this.#places[0]) this.#from = now;
    [this.#places, this.#items, this.#maybe] = [places, items, maybe];
    for (const [i, place] of places.entries()) {
      for (const need of i === 0 ? [...items, ...maybe] : items) {
        const entry = this.#known.get(keyOf(place, need));
        if (!entry || entry.next < Infinity) continue;
        const old = entry.offer.state === 'unknown' ? OLD_MS.unknown : i === 0 ? OLD_MS.chosen : OLD_MS.others;
        if (now - entry.answered > old) [entry.tries, entry.next] = [0, now];
      }
    }
    this.#go();
  }

  /** Asks again for everything of the fit and for what has no price of the rest, or only for what has no price for this reason. What is known is shown until the answer. */
  retry(why?: Why): void {
    for (const place of this.#places) {
      for (const need of this.#items) {
        const entry = this.#known.get(keyOf(place, need));
        if (entry && (!why || (entry.offer.state === 'unknown' && entry.why === why))) [entry.tries, entry.next] = [0, Date.now()];
      }
    }
    // A price of what is only looked at is new enough.
    for (const need of this.#maybe) {
      const entry = this.#known.get(keyOf(this.#places[0] ?? '', need));
      if (entry?.offer.state === 'unknown' && (!why || entry.why === why)) [entry.tries, entry.next] = [0, Date.now()];
    }
    this.#changed();
    this.#go();
  }

  answer(place: string, need: Need): Answered | undefined {
    const entry = this.#known.get(keyOf(place, need));
    if (entry) return { offer: entry.offer, at: entry.at, why: entry.why, again: entry.next < Infinity };
    return this.pausedUntil > Date.now() ? { offer: NOT_KNOWN, at: null, why: 'busy', again: true } : undefined;
  }

  /**
   * Where more of a type is there, less of it is, too, at the price of the average. That is rather too high: the cheapest are sold first.
   * shortcut: wrong where a seller has a minimum above what is needed, see `buy`. Ask for the exact quantity as well, that answer counts.
   */
  guess(place: string, { type, quantity }: Need): Answered | undefined {
    const start = `${place} ${type} `;
    const more = [...this.#known]
      .flatMap(([key, { offer, at }]) => (offer.state === 'available' && key.startsWith(start) && offer.found > quantity ? [{ ...offer, at }] : []))
      .toSorted((a, b) => a.found - b.found)[0];
    return more && { offer: { state: 'available', found: quantity, total: cents((more.total / more.found) * quantity) / 100 }, at: more.at, why: null, again: false, guessed: true };
  }

  /** Until something is wanted again. What is known stays, and so does the pause: a page can show one fit after another. */
  stop(): void {
    this.#places = [];
    clearTimeout(this.#timer);
  }

  #go(): void {
    clearTimeout(this.#timer);
    const now = Date.now();
    const start = Math.max(this.#from, this.pausedUntil);
    const due = (place: string, needs = this.#items) =>
      needs.filter((need) => !this.#running.has(keyOf(place, need)) && (this.#known.get(keyOf(place, need))?.next ?? 0) <= now);
    const [chosen, ...others] = this.#places;
    const before = `${this.resting} ${this.enough}`;
    this.#extra = this.#extra.filter(({ time }) => time > now - WINDOW_MS);
    const spent = this.#extra.reduce((sum, { count }) => sum + count, 0);
    const left = QUESTIONS - TURNS * this.#items.length;
    const newOnes = (place: string, needs: Need[]) => needs.filter(({ type }) => (this.#asked.get(`${place} ${type}`) ?? -Infinity) <= now - KEPT_MS).length;
    if (chosen !== undefined && start <= now) {
      const items = due(chosen);
      for (let i = 0; i < items.length; i += MOST) void this.#send(chosen, items.slice(i, i + MOST));
      // An answer goes by the type, so another quantity of the same waits.
      const maybe = due(chosen, this.#maybe).filter(({ type }, i, all) => all.findIndex((one) => one.type === type) === i).slice(0, MAYBE_AT_ONCE);
      this.enough = false;
      if (maybe.length > 0 && ![...this.#running].some((key) => key.startsWith(`${chosen} `))) {
        const count = newOnes(chosen, maybe);
        this.enough = count > 0 && spent + count > left;
        if (!this.enough) {
          this.#extra.push({ time: now, count });
          void this.#send(chosen, maybe);
        }
      }
      if (this.#running.size === 0 && this.#othersFrom <= now) {
        this.resting = false;
        // Enough for one place, unless earlier fits have used it up. shortcut: beyond 125 types that can be too many, then the pause of the server helps.
        const most = Math.max(this.#items.length, Math.min(OTHERS_MOST, left));
        for (const place of others) {
          const items = due(place).slice(0, MOST);
          if (items.length === 0) continue;
          const count = newOnes(place, items);
          this.resting = spent + count > most;
          if (this.resting) break;
          this.#extra.push({ time: now, count });
          void this.#send(place, items);
          break;
        }
      }
    }
    if (`${this.resting} ${this.enough}` !== before) this.#changed();
    // An answer goes on by itself.
    const times = this.#places.flatMap((place, i) => {
      const from = Math.max(start, i > 0 ? this.#othersFrom : 0);
      return this.#items.flatMap((need) => (this.#running.has(keyOf(place, need)) ? [] : Math.max(from, this.#known.get(keyOf(place, need))?.next ?? 0)));
    });
    if (this.resting && this.#extra.length > 0) times.push(Math.max(this.#extra[0]!.time + WINDOW_MS, this.#othersFrom));
    if (chosen !== undefined && !this.enough) {
      times.push(...this.#maybe.flatMap((need) => (this.#running.has(keyOf(chosen, need)) ? [] : Math.max(start, this.#known.get(keyOf(chosen, need))?.next ?? 0))));
    }
    if (this.enough && this.#extra.length > 0) times.push(this.#extra[0]!.time + WINDOW_MS);
    const next = Math.min(...times.filter((time) => time > now));
    if (next < Infinity) this.#timer = setTimeout(() => this.#go(), next - now);
  }

  async #send(place: string, items: Need[]): Promise<void> {
    for (const need of items) {
      this.#running.add(keyOf(place, need));
      const type = `${place} ${need.type}`;
      // Counted from the first time: a repeat does not make the server keep it longer.
      if ((this.#asked.get(type) ?? -Infinity) <= Date.now() - KEPT_MS) this.#asked.set(type, Date.now());
    }
    const asked = await this.#ask(place, items);
    const now = Date.now();
    const wait = 'problem' in asked ? (asked.waitMs ?? 0) : 0;
    if (wait > 0) this.pausedUntil = now + wait;
    const offers = new Map('problem' in asked ? [] : asked.items.map(({ type, ...offer }) => [type, offer]));
    for (const need of items) {
      const key = keyOf(place, need);
      this.#running.delete(key);
      const before = this.#known.get(key);
      const tries = before?.tries ?? 0;
      const again = 'problem' in asked || asked.pending ? AGAIN_MS[tries] : undefined;
      const { offer, at } = 'problem' in asked ? (before ?? { offer: NOT_KNOWN, at: null }) : { offer: offers.get(need.type) ?? NOT_KNOWN, at: asked.at };
      const said = 'problem' in asked ? asked.problem : asked.why;
      const why = offer.state !== 'unknown' ? null : 'problem' in asked || again === undefined ? (said ?? 'eve') : null;
      this.#known.set(key, { offer, at, why, answered: now, tries: tries + 1, next: again === undefined ? Infinity : now + Math.max(again, wait) });
    }
    this.#changed();
    this.#go();
  }
}
