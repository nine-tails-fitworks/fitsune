import { RESTORE_DAYS } from '../doctrine/types.ts';
import { deleteAccount, revokeAll } from './account.ts';
import { sweepQuestions } from './advisor/budget.ts';
import { endShares, lockPayments } from './advisor/shares.ts';
import { valid } from './auth/sessions.ts';
import { getConfig } from './config.ts';
import { ASKED_DAYS } from './doctrines/readiness.ts';
import type { Sql } from './db.ts';
import { expireLibrary, expireVideos } from './library/store.ts';
import { errorCode, log } from './log.ts';
import { forgetNames } from './market/names.ts';
import { forgetStructures } from './market/places.ts';
import { endBanned, endUnused } from './rooms/membership.ts';
import { takeToken } from './tokens.ts';

/** Counts only, so that it can go into the log. */
export type CleanupReport = {
  expiredLogins: number;
  loginAttempts: number;
  events: number;
  /** Prices nobody has asked for again, by station and type or by structure. */
  orders: number;
  /** Finds of the library older than 60 days or from videos nobody has asked for again, and the fits without any other. */
  sightings: number;
  libraryFits: number;
  /** Questions to the adviser older than 90 days. */
  questions: number;
  /** Own keys for the AI of accounts without a visit for 90 days. */
  ownKeys: number;
  /** Lines in the logs of rooms after 12 months. */
  roomLog: number;
  /** Doctrines 30 days after somebody has deleted them. */
  doctrines: number;
  /** Rooms nobody has been in for 12 months. */
  rooms: number;
  /** Accounts whose tokens, character data and memberships in corporations and alliances went after 90 days without a visit. */
  inactive: number;
  /** Accounts deleted after 24 months without a visit. */
  accounts: number;
  /** Tokens deleted here that EVE did not confirm as ended. */
  notRevoked: number;
  /** Steps and accounts that failed. The next run tries them again. */
  failed: number;
};

// Accounts per step and run, so that one run ends. The rest follows in the next one.
const MAX_ACCOUNTS = 500;
// While EVE is down, every further account would lose its token without ending it there.
const MAX_FAILED_REVOCATIONS = 5;

/**
 * Deletes what is too old. `now` is the time all boundaries count from. `signal` stops between two accounts,
 * `skipAccounts` leaves them all alone.
 */
export async function cleanUp(
  sql: Sql,
  now = new Date(),
  { signal, limit = MAX_ACCOUNTS, skipAccounts = false }: { signal?: AbortSignal; limit?: number; skipAccounts?: boolean } = {},
): Promise<CleanupReport> {
  const report: CleanupReport = {
    expiredLogins: 0,
    loginAttempts: 0,
    events: 0,
    orders: 0,
    sightings: 0,
    libraryFits: 0,
    questions: 0,
    ownKeys: 0,
    roomLog: 0,
    doctrines: 0,
    rooms: 0,
    inactive: 0,
    accounts: 0,
    notRevoked: 0,
    failed: 0,
  };
  const step = async (name: string, run: () => Promise<void>) => {
    if (signal?.aborted) return;
    try {
      await run();
    } catch (error) {
      report.failed++;
      log('warn', 'cleanup failed', { step: name, reason: errorCode(error) });
    }
  };

  await step('expired logins', async () => {
    report.expiredLogins = (await sql`delete from session where not (${valid(sql, now)})`).count;
  });
  await step('login attempts', async () => {
    report.loginAttempts = (await sql`delete from login_attempt where expires_at < ${now}`).count;
  });
  await step('events', async () => {
    report.events = (await sql`delete from security_event where at < ${now}::timestamptz - interval '90 days'`).count;
  });
  // Until then they are the last state to show while EVE is down.
  await step('orders', async () => {
    report.orders = (await sql`delete from market_orders where expires_at < ${now}::timestamptz - interval '1 day'`).count;
    // A structure nobody has access to any more is nobody's business.
    report.orders += (await sql`
      delete from structure_market where expires_at < ${now}::timestamptz - interval '1 day'
        or not exists (select from structure_access where structure_id = structure_market.structure_id)`).count;
  });
  await step('library', async () => {
    for (const expire of [expireVideos, expireLibrary]) {
      const { sightings, fits } = await expire(sql, now);
      report.sightings += sightings;
      report.libraryFits += fits;
    }
  });
  await step('questions', async () => {
    await sweepQuestions(sql, now);
    report.questions = (await sql`
      delete from ai_question where state <> 'running' and created_at < ${now}::timestamptz - interval '90 days'`).count;
    await sql`delete from ai_used where month < date_trunc('month', ${now}::timestamptz at time zone 'utc')`;
    await sql`delete from ai_notice where at < ${now}::timestamptz - interval '90 days'`;
    await sql`delete from ai_share where ended_at < ${now}::timestamptz - interval '12 months'`;
  });
  await step('own keys', async () => {
    if (skipAccounts) return;
    // A visit that is storing the date right now is waited for and then counts.
    report.ownKeys = await sql.begin(async (tx) => {
      await lockPayments(tx);
      const away = await tx<{ id: string }[]>`
        select id from account where last_visit_at < ${now}::timestamptz - interval '90 days'
          and exists (select from ai_key where account_id = account.id) order by id for update`;
      const ids = away.map(({ id }) => id);
      await endShares(tx, tx`giver_id = any(${ids})`, 'key');
      return (await tx`delete from ai_key where account_id = any(${ids})`).count;
    });
  });

  await step('fit links', async () => {
    await sql`delete from fit_link where expires_at < ${now}`;
  });

  await step('rooms', async () => {
    report.roomLog = (await sql`delete from room_log where at < ${now}::timestamptz - interval '12 months'`).count;
    report.doctrines = (await sql`delete from doctrine where deleted_at < ${now}::timestamptz - ${RESTORE_DAYS} * interval '1 day'`).count;
    await sql`delete from invitation where expires_at < ${now}`;
    await sql`delete from room_ended where at < ${now}::timestamptz - interval '30 days'`;
    await sql`delete from readiness_asked where day <= (${now}::timestamptz at time zone 'UTC')::date - ${ASKED_DAYS}::int`;
    // A ban that slept while somebody led, and counts since.
    for (const { id } of await sql<{ id: number }[]>`select distinct character_id as id from membership where is_banned(room_id, character_id) order by 1`) {
      await sql.begin(async (tx) => {
        await tx`select from character where id = ${id} for no key update`;
        await endBanned(tx, id);
      });
    }
    // Memberships also end with their character, so this is looked up and not kept by whoever ends one.
    const members = sql`exists (select from membership where room_id = room.id)`;
    await sql`update room set empty_since = case when not ${members} then ${now}::timestamptz end where ${members} = (empty_since is not null)`;
    report.rooms = (await sql`delete from room where empty_since < ${now}::timestamptz - interval '12 months' and not ${members}`).count;
  });

  let failedInARow = 0;
  const onRevocation = (confirmed: boolean) => {
    // Cut off by the stop: that says nothing about EVE.
    if (!confirmed && signal?.aborted) return;
    failedInARow = confirmed ? 0 : failedInARow + 1;
    if (failedInARow === MAX_FAILED_REVOCATIONS) log('warn', 'account steps ended', { reason: 'revocations fail' });
  };
  const ended = () => skipAccounts || failedInARow >= MAX_FAILED_REVOCATIONS;

  // In random order, so that accounts that always fail cannot keep the others out of the limit.
  await step('old accounts', async () => {
    const [row] = await sql<{ since: Date }[]>`select ${now}::timestamptz - interval '24 months' as since`;
    const { since } = row!;
    const accounts = await sql<{ id: string }[]>`
      select id from account where last_visit_at < ${since} order by random() limit ${limit}`;
    for (const { id } of accounts) {
      if (ended()) break;
      await step('old account', async () => {
        const { deleted, notRevoked } = await deleteAccount(sql, id, { inactiveSince: since, signal, onRevocation });
        if (deleted) report.accounts++;
        report.notRevoked += notRevoked.length;
      });
    }
  });
  await step('inactive accounts', async () => {
    const [row] = await sql<{ since: Date }[]>`select ${now}::timestamptz - interval '90 days' as since`;
    const { since } = row!;
    // Without its key a token could be deleted but not ended at EVE. Most likely TOKEN_KEYS is out of date here.
    const keyIds = getConfig().tokenKeys.map(({ id }) => id);
    const accounts = await sql<{ id: string }[]>`
      select id from account where last_visit_at < ${since} and exists (
        select from character where account_id = account.id and (
          exists (select from character_token where character_id = character.id and key_id = any(${keyIds}))
          or exists (select from character_data where character_id = character.id)
          or exists (select from structure_access where character_id = character.id)
          or exists (select from membership join room on room.id = room_id
            where character_id = character.id and (kind <> 'friends' or as_guest or share_fly or share_ready or lead_character_id = character.id))))
      order by random() limit ${limit}`;
    for (const { id } of accounts) {
      if (ended()) break;
      await step('inactive account', async () => {
        const taken = await takeGrants(sql, id, since, keyIds);
        if (!taken) return;
        report.inactive++;
        forgetNames(id);
        const confirmed = await revokeAll(taken, { signal, onRevocation, anonymous: true });
        report.notRevoked += confirmed.filter((ok) => !ok).length;
      });
    }
    const left = await sql<{ keyId: string; count: number }[]>`
      select key_id as "keyId", count(*)::int as count
      from character_token join character on character.id = character_id join account on account.id = account_id
      where last_visit_at < ${since} and key_id <> all(${keyIds}) group by key_id order by key_id`;
    if (left.length > 0 && !skipAccounts) {
      const count = left.reduce((sum, row) => sum + row.count, 0);
      log('error', 'tokens left alone', { reason: 'TOKEN_KEYS lacks their key', count, keyIds: left.map(({ keyId }) => keyId) });
    }
  });
  return report;
}

/** Ends the memberships, deletes character data, the access to structures and the tokens of these keys, and gives the tokens. Null if the account was visited since it was chosen. */
async function takeGrants(sql: Sql, accountId: string, since: Date, keyIds: string[]) {
  return sql.begin(async (tx) => {
    // Account, character, token like everywhere. A visit that holds the row is waited for and then counts.
    const found = await tx`select from account where id = ${accountId} and last_visit_at < ${since} for update`;
    if (found.length === 0) return null;
    const characters = await tx<{ id: number }[]>`select id from character where account_id = ${accountId} order by id`;
    const tokens = [];
    for (const { id } of characters) tokens.push({ id, token: await takeToken(tx, id, keyIds) });
    await tx`delete from character_data using character where character.id = character_id and account_id = ${accountId}`;
    for (const { id } of characters) await forgetStructures(tx, accountId, id);
    await endUnused(tx, accountId);
    return tokens;
  });
}
