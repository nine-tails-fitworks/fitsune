// The fleet that is being put together, kept in this browser. It belongs to a login like the drafts of the workbench,
// and claimDrafts takes it away with them.
import { dropDraft, mayKeep, nameOf, rawDraft } from '../bench/draft.ts';
import { MOST_KINDS, MOST_SHIPS } from './fleet.ts';
import { isRole, type RoleName } from './roles.ts';

export const FLEET_KEY = 'flotte';

/** `pilot` is the id of an own character. `missing`: what the pasted text had and the fit has not. No skills and no names of people. */
export type Kept = { esf: string; name: string; role: RoleName; count: number; pilot?: number; missing?: string };

/** False when the browser keeps nothing, or when the page belongs to a login that has ended. */
export function saveFleet(ships: Kept[], login: string | null): boolean {
  if (!mayKeep(login)) return false;
  try {
    if (ships.length === 0) dropDraft(FLEET_KEY);
    else localStorage.setItem(nameOf(FLEET_KEY), JSON.stringify({ ships, ...(login === null && { guest: true }) }));
    return true;
  } catch {
    return false;
  }
}

/** A damaged one is thrown away, and it says so once. */
export function loadFleet(): Kept[] | 'damaged' | null {
  const text = rawDraft(FLEET_KEY);
  if (text === null) return null;
  const ships = parsed(text);
  if (!ships) dropDraft(FLEET_KEY);
  return ships ?? 'damaged';
}

function parsed(text: string): Kept[] | null {
  try {
    const { ships } = JSON.parse(text) as { ships: Kept[] };
    if (!Array.isArray(ships) || ships.length === 0 || ships.length > MOST_KINDS || !ships.every(isKept)) return null;
    if (ships.reduce((sum, { count }) => sum + count, 0) > MOST_SHIPS) return null;
    return ships.map(({ esf, name, role, count, pilot, missing }) => ({ esf, name, role, count, ...(pilot !== undefined && { pilot }), ...(missing && { missing }) }));
  } catch {
    return null;
  }
}

const isKept = ({ esf, name, role, count, pilot, missing }: Partial<Record<keyof Kept, unknown>>) =>
  typeof esf === 'string' &&
  typeof name === 'string' &&
  isRole(role) &&
  Number.isInteger(count) &&
  (count as number) > 0 &&
  (pilot === undefined || Number.isSafeInteger(pilot)) &&
  (missing === undefined || typeof missing === 'string');
