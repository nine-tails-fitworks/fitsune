const MAX_WAIT_MS = 10_000;

/**
 * At most `max` things at once in this process, the others wait in line. `take` gives false when no place got free in
 * the time, when `maxWaiting` wait already, or when `gone` aborts. After true, `leave` has to follow.
 */
export function places(
  max: number,
  { maxWaiting = Infinity, waitMs = MAX_WAIT_MS } = {},
): { take(gone?: AbortSignal, atMostMs?: number): Promise<boolean>; leave(): void } {
  let taken = 0;
  const waiting: (() => void)[] = [];
  return {
    async take(gone, atMostMs = waitMs) {
      if (gone?.aborted) return false;
      if (taken < max) {
        taken++;
        return true;
      }
      if (waiting.length >= maxWaiting) return false;
      return new Promise((resolve) => {
        const enter = () => resolve(true);
        waiting.push(enter);
        const giveUp = () => {
          const index = waiting.indexOf(enter);
          if (index >= 0) waiting.splice(index, 1);
          // Without effect for one that has entered.
          resolve(false);
        };
        AbortSignal.timeout(atMostMs).addEventListener('abort', giveUp);
        gone?.addEventListener('abort', giveUp);
      });
    },
    /** Hands the place to the one who waits longest. */
    leave() {
      const next = waiting.shift();
      if (next) next();
      else taken--;
    },
  };
}

/** A line like `places` for each visitor. Null when there was no place for `run`. */
export function placesEach(max: number, options?: Parameters<typeof places>[1]) {
  const lines = new Map<string, { line: ReturnType<typeof places>; users: number }>();
  return async <T>(visitor: string, run: () => Promise<T>, gone?: AbortSignal): Promise<T | null> => {
    const own = lines.get(visitor) ?? { line: places(max, options), users: 0 };
    lines.set(visitor, own);
    own.users++;
    try {
      if (!(await own.line.take(gone))) return null;
      try {
        return await run();
      } finally {
        own.line.leave();
      }
    } finally {
      if (--own.users === 0) lines.delete(visitor);
    }
  };
}
