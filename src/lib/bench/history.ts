import type { Fit } from '../sim/engine.ts';

const MAX_STEPS = 100;

/** The states of a fit while it is edited, each with what has led to it. At either end, undo and redo change nothing. */
export class History {
  #steps: { fit: Fit; text: string }[];
  #at = 0;

  constructor(fit: Fit) {
    this.#steps = [{ fit, text: '' }];
  }

  get fit(): Fit {
    return this.#steps[this.#at]!.fit;
  }

  /** What undo would take back, the newest first. Empty for a step without a name. */
  get past(): string[] {
    return this.#steps.slice(1, this.#at + 1).map(({ text }) => text).reverse();
  }

  /** What redo would do again, the next one first. */
  get future(): string[] {
    return this.#steps.slice(this.#at + 1).map(({ text }) => text);
  }

  /** Drops what was undone before. The very same fit is no change. */
  push(fit: Fit): void {
    if (fit === this.fit) return;
    this.#steps = [...this.#steps.slice(0, this.#at + 1), { fit, text: '' }].slice(-(MAX_STEPS + 1));
    this.#at = this.#steps.length - 1;
  }

  /** Says what has led to the fit of now. The first name stays. */
  name(text: string): void {
    this.#steps[this.#at]!.text ||= text;
  }

  undo(count = 1): Fit {
    this.#at = Math.max(0, this.#at - count);
    return this.fit;
  }

  redo(count = 1): Fit {
    this.#at = Math.min(this.#steps.length - 1, this.#at + count);
    return this.fit;
  }
}
