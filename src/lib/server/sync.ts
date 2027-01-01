// Brings the skills and implants of an account up to date, without anybody having to ask for a single character.
import type { Synced } from '../sync.ts';
import { expediteAssets } from './assets.ts';
import type { Query, Sql } from './db.ts';
import { EsiError } from './esi.ts';
import { take } from './limits.ts';
import { errorCode, log } from './log.ts';
import { duePilots, loadPilot, type DuePilot } from './pilot.ts';
import { places } from './places.ts';
import { TokenError } from './tokens.ts';

// Characters of all accounts together. Each may hold one of the 4 places for refreshing tokens, and what somebody clicks
// needs one too.
// shortcut: some 200 characters a minute at 0.5 s each, raise both numbers when syncs begin to wait
const background = places(2);
/** A character is not asked for again within this time, whatever came of it. */
const REST_MS = 60_000;
// Skills and implants are two calls each, so 10 of the 30 a minute stay for what the player clicks. Clones and the names
// of places are no part of these 30, see BULK_CALLS in esi.ts.
const CHARACTERS = { name: 'synced characters', max: 10, windowMs: REST_MS };
// While EVE hangs, nothing new starts after this time.
const START_MS = 30_000;
const MAX_KNOWN = 10_000;

/** The last try for each character. `done` says whether it worked, and never rejects. */
// shortcut: kept per process, move to the database when a second server runs
const tries = new Map<number, { at: number; done: Promise<boolean> }>();

/** The next sync takes this character without a rest, because what it may do has just changed. */
export function expedite(characterId: number): void {
  tries.delete(characterId);
  expediteAssets(characterId);
}

/** See Synced. `left`: there is data of a character whose grant has ended, so it only gets older. */
export async function pilotState(sql: Query, accountId: string): Promise<Pick<Synced, 'stamp' | 'at'> & { left: boolean }> {
  const [row] = await sql<{ stamp: string; at: Date | null; left: boolean }[]>`
    select min(fetched_at) filter (where kind = 'skills') as at,
      coalesce(bool_or(kind is not null and character_token.character_id is null), false) as left,
      md5(coalesce(string_agg(concat_ws(' ', character.id, groups_off, character_token.character_id, kind, fetched_at), ',' order by character.id, kind), '')) as stamp
    from character
      left join character_token on character_token.character_id = character.id
      -- No page changes by itself because of the assets: who shows them asks for them. The groups ask for the director
      -- themselves, and with it every look at them would load skills again.
      left join character_data on character_data.character_id = character.id and kind not in ('assets', 'director')
    where account_id = ${accountId}`;
  return { stamp: row!.stamp, at: row!.at?.toISOString() ?? null, left: row!.left };
}

/**
 * Fetches what is past its Expires, the main first, then what has waited longest. Two calls at once share the work.
 * `failed` names the characters that have no newer data although it is due.
 */
export async function syncAccount(sql: Sql, accountId: string): Promise<Omit<Synced, 'failed'> & { failed: string[]; left: boolean }> {
  const due = await duePilots(sql, accountId);
  const lastTry = ({ id, fetchedAt }: DuePilot) => tries.get(id)?.at ?? fetchedAt?.getTime() ?? 0;
  const open = due
    .filter(({ id }) => (tries.get(id)?.at ?? 0) <= Date.now() - REST_MS)
    .sort((a, b) => Number(b.isMain) - Number(a.isMain) || lastTry(a) - lastTry(b));
  const until = Date.now() + START_MS;
  while (open.length > 0 && (await background.take())) {
    try {
      // Another call may have started it since.
      const { id } = open[0]!;
      if ((tries.get(id)?.at ?? 0) > Date.now() - REST_MS) {
        open.shift();
        continue;
      }
      if (Date.now() > until || !take(CHARACTERS, accountId)) break;
      open.shift();
      const done = load(sql, accountId, id);
      tries.delete(id);
      tries.set(id, { at: Date.now(), done });
      if (tries.size > MAX_KNOWN) tries.delete(tries.keys().next().value!);
      await done;
    } finally {
      background.leave();
    }
  }

  // Also those that another call has started.
  const results = await Promise.all(due.map(async ({ id, name }) => ({ name, ok: await tries.get(id)?.done })));
  return {
    ...(await pilotState(sql, accountId)),
    failed: results.filter(({ ok }) => ok === false).map(({ name }) => name),
    // One that has failed had its turn.
    more: due.some(({ id, since }) => !since && !tries.has(id)),
    behind: due.some(({ id, since }) => (tries.get(id)?.at ?? 0) <= (since?.getTime() ?? 0)),
  };
}

/** One that fails must not stop the others. */
async function load(sql: Sql, accountId: string, characterId: number): Promise<boolean> {
  try {
    return !(await loadPilot(sql, accountId, characterId))?.stale;
  } catch (error) {
    // These two are in the log already.
    if (!(error instanceof EsiError || error instanceof TokenError)) {
      log('error', 'sync failed', { characterId, reason: errorCode(error) });
    }
    return false;
  }
}
