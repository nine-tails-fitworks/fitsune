import type { Sde } from '@eveshipfit/sde-loader';
import { breather } from '../bench/implants.ts';
import type { Pilot } from '../bench/pilot.ts';
import { CALCULATED, forPilot, type OwnFit } from './fly.ts';

/** So long it calculates before the page has its turn, and so often the list is drawn anew: on a slow core that takes longer than a portion. */
const [PORTION_MS, SHOWN_MS] = [25, 400];

/** Calculates the hits of a search for a pilot, a few at a time, so that the page answers meanwhile. */
export class OwnValues {
  readonly #sde: Sde;
  /** Another one for each run, so that an old one ends. */
  #turn = 0;
  /** By the id of the hit. Null for one that cannot be read. */
  rows = $state.raw(new Map<string, OwnFit | null>());
  done = $state(0);

  constructor(sde: Sde) {
    this.#sde = sde;
  }

  start(hits: { id: string; esf: string }[], pilot: Pick<Pilot, 'skills'>, implants: number[]): void {
    this.stop();
    [this.rows, this.done] = [new Map(), 0];
    void this.#run(hits.slice(0, CALCULATED), pilot, implants, this.#turn);
  }

  stop(): void {
    this.#turn++;
  }

  async #run(hits: { id: string; esf: string }[], pilot: Pick<Pilot, 'skills'>, implants: number[], turn: number): Promise<void> {
    // Has a rest at once, so that what has started this is drawn before.
    const breathe = breather(undefined, PORTION_MS);
    const rows = new Map<string, OwnFit | null>();
    let shown = performance.now();
    for (const { id, esf } of hits) {
      await breathe();
      if (turn !== this.#turn) return;
      try {
        rows.set(id, forPilot(esf, pilot, implants, this.#sde));
      } catch (error) {
        console.error(error);
        rows.set(id, null);
      }
      if (rows.size < hits.length && performance.now() - shown < SHOWN_MS) continue;
      [this.rows, this.done] = [new Map(rows), rows.size];
      shown = performance.now();
    }
  }
}
