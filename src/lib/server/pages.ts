// Lists that ESI gives in pages: all of them or nothing.
import { EsiError, type EsiAnswer } from './esi.ts';

const MAX_PAGES = 500;
/** So many entries ESI puts on a page. */
const FULL_PAGE = 1000;

export type FreshPage<T> = EsiAnswer<T> & { status: 'fresh' };

/** Hands over every page once, in any order, and gives the time the first of them expires. Throws when one is missing, and then what came before is worth nothing. */
export async function allPages<T>(ask: (page: number) => Promise<FreshPage<T[]>>, atOnce: number, add: (entries: T[]) => void): Promise<Date> {
  const first = await ask(1);
  // A full page that does not say how many there are may not be the only one.
  const pages = first.pages ?? (first.data.length < FULL_PAGE ? 1 : NaN);
  if (!(pages >= 1 && pages <= MAX_PAGES)) throw new EsiError('UNEXPECTED_ANSWER');
  let { expiresAt } = first;
  add(first.data);
  let next = 2;
  const work = async () => {
    while (next <= pages) {
      try {
        const answer = await ask(next++);
        // Another number of pages than before: they do not belong together.
        if (answer.pages !== pages) throw new EsiError('UNEXPECTED_ANSWER');
        if (answer.expiresAt < expiresAt) expiresAt = answer.expiresAt;
        add(answer.data);
      } catch (error) {
        next = Infinity;
        throw error;
      }
    }
  };
  // All of them end before this does, so that a second try never runs beside the first.
  const failed = (await Promise.allSettled(Array.from({ length: atOnce }, work))).find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
  return expiresAt;
}

/**
 * A load can take longer than EVE keeps its pages, and then their number may change in the middle. One more try gets the
 * new ones. What failed at EVE is not sent again, see esi().
 */
export const twice = <T>(load: () => Promise<T>): Promise<T> =>
  load().catch((error: unknown) => {
    if (error instanceof EsiError && (error.code === 'REJECTED' || error.code === 'UNEXPECTED_ANSWER')) return load();
    throw error;
  });
