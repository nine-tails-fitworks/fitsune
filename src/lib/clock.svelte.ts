// Times on the clock of the player. The server does not know it, so until the page runs they are in UTC, and say so.
import { localTime, shownTime } from './bench/format.ts';

let runs = $state(false);
/** Once the first page has taken over what the server has written. */
export function startClock(): void {
  runs = true;
}
export const timeText = (at: Date | string): string => (runs ? localTime : shownTime)(new Date(at));
