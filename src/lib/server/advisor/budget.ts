// What the AI may cost, in nano-USD. Each question reserves its most before it starts, under the lock of its payer and
// month, so that questions at the same time cannot spend the same money. In doubt less is left, never more spent. The same
// lock guards ai_used. Questions with the own key have no such month.
import { MOST_QUESTIONS, QUESTION_NANO } from '../../advisor/money.ts';
import { questionSchema } from '../../advisor/question.ts';
import { locale } from '../../i18n.ts';
import type { Piece, Query, Sql } from '../db.ts';
import type { Rule } from '../limits.ts';
import { errorCode, log } from '../log.ts';
import { consentsOf } from './consent.ts';
import { noteSpent } from './notices.ts';
import { choose, limitOf, lockPayments, ownerAccount, payersOf, refreshPayers, type Payer } from './shares.ts';

export { QUESTION_NANO };
const PER_HOUR = 30;
const AT_ONCE = 3;
/** Of these. An own key may be slow on purpose, and one place stays for the others. */
const OWN_AT_ONCE = 2;
const REFUSED_PER_DAY = 5;
const HOUR = 3_600_000;
/** A question that has been running for longer is over. */
export const HANGS_MS = 600_000;

/** For the id of the character that is logged in, where a question comes in, counted when it has started: what is counted below goes with the account. */
export const QUESTION_RULES: Rule[] = [
  { name: 'questions per hour', max: PER_HOUR, windowMs: HOUR },
  { name: 'questions per day', max: 100, windowMs: 24 * HOUR },
];

/** NONE: nobody pays. GONE: the wished payer does not, whether or not there is one. CHOOSE: several could. UNCONFIRMED: EVE has not said lately where the player belongs. TALK: the one to go on with is gone. LONG: it has all the questions it may have. QUOTA: the questions of the share are used up. MONTH: the money of the payer is. TIGHT: running questions hold the rest of it. */
export type Refusal = 'NONE' | 'GONE' | 'CHOOSE' | 'UNCONFIRMED' | 'CONSENT' | 'TALK' | 'LONG' | 'QUOTA' | 'MONTH' | 'TIGHT' | 'RUNNING' | 'BUSY' | 'HOURLY' | 'PAUSED';
export type State = 'running' | 'done' | 'refused' | 'unreachable' | 'aborted';
export type Reserved = { id: string; own: boolean; left: number | null } | { refused: Refusal; until: Date | null };

export const thisMonth = (sql: Query) => sql`date_trunc('month', now() at time zone 'utc')::date`;

/** What a question is about, and what it is calculated with. `esf`: the fit as it is on the workbench. `noSkills` and `implants` as chosen there. `talk`: any question of the one it goes on with. */
export type About = { pilotId: number | null; fitId: string | null; noSkills?: boolean; implants?: string | null; esf?: string | null; place?: string | null; talk?: string | null };

/**
 * Starts a question in the language of whoever asks, or says why not and until when. `own`: the player's key pays. `left`: questions after this one, null
 * without such a limit. `payer` is only a wish, see payerSchema. `characterId` is the one that is logged in. At the cost of others the
 * question counts for the character that the share reaches, see payersOf, and stays used when the account is deleted. `place` is a
 * trade place of the account, null for the standard one. `talk`: any question of the talk that this one goes on with. Throws for a text that `questionSchema` refuses.
 */
export async function reserve(
  sql: Sql,
  { accountId, characterId, pilotId, fitId, noSkills = false, implants = null, esf = null, place = null, payer: wish = null, talk = null, ...asked }: { accountId: string; characterId: number; text: string; payer?: string | null } & About,
): Promise<Reserved> {
  const text = questionSchema.parse(asked.text);
  const language = locale();
  // What a crash has left behind must not block the player until the worker comes.
  await sweepQuestions(sql);
  // No lock is held while EVE is asked.
  await refreshPayers(sql, accountId, wish);
  return sql.begin(async (tx) => {
    const no = (refused: Refusal, until: Date | null = null) => ({ refused, until });
    // From here on nobody else starts a question or changes a share, so everything counted below is true.
    await lockPayments(tx);
    // A deletion of the talk waits for the same lock, so it takes this question along or comes first.
    const [before] = talk === null ? [] : await tx<{ talkId: string }[]>`select talk_id as "talkId" from ai_question where id = ${talk} and account_id = ${accountId} and text is not null`;
    if (talk !== null && !before) return no('TALK');
    if (before) {
      const [{ count }] = (await tx`select count(*)::int from ai_question where talk_id = ${before.talkId} and text is not null`) as unknown as [{ count: number }];
      if (count >= MOST_QUESTIONS) return no('LONG');
    }
    const chosen = choose(await payersOf(tx, accountId, characterId), wish);
    if (typeof chosen === 'string') return no(chosen);
    if (!chosen.confirmed) return no('UNCONFIRMED');
    const { payerId, shareId } = chosen;
    const own = payerId === accountId;
    // Before their month, like a deletion of an account, which takes everything below it.
    const paying = await tx`select from account where id = ${accountId} or id = ${payerId} order by id for key share`;
    if (paying.length < (own || payerId === null ? 1 : 2)) return no('GONE');
    // A sale does not wait for payments: while this waited for the account, a character and its share may have gone.
    const payer = choose(await payersOf(tx, accountId, characterId), wish);
    if (typeof payer === 'string' || payer.id !== chosen.id || !payer.confirmed) return no('GONE');
    let [spent, reserved] = [0, 0];
    if (!own) {
      await tx`insert into ai_month (payer_id, month) values (${payerId}, ${thisMonth(tx)}) on conflict do nothing`;
      const [month] = await tx<{ spent: number; reserved: number }[]>`
        select spent, reserved from ai_month where payer_id is not distinct from ${payerId} and month = ${thisMonth(tx)} for update`;
      ({ spent, reserved } = month!);
    }
    if (!(await consentsOf(tx, accountId)).includes(payer.provider)) return no('CONSENT');

    const [seen] = await tx<{ refusedToday: number; running: boolean; everywhere: number; owned: number; oldest: Date | null; tomorrow: Date }[]>`
      select count(*) filter (where state = 'refused' and created_at >= date_trunc('day', now(), 'UTC'))::int as "refusedToday",
        coalesce(bool_or(state = 'running'), false) as running,
        (select count(*)::int from ai_question where state = 'running') as everywhere,
        (select count(*)::int from ai_question where state = 'running' and own) as owned,
        (select created_at from ai_question where account_id = ${accountId} and created_at > now() - interval '1 hour'
          order by created_at desc offset ${PER_HOUR - 1} limit 1) as oldest,
        date_trunc('day', now(), 'UTC') + interval '1 day' as tomorrow
      from ai_question where account_id = ${accountId}`;
    const { refusedToday, running, everywhere, owned, oldest, tomorrow } = seen!;
    const { left, until } = await usageOf(tx, accountId, payer);
    if (refusedToday >= REFUSED_PER_DAY) return no('PAUSED', tomorrow);
    if (running) return no('RUNNING');
    if (oldest) return no('HOURLY', new Date(oldest.getTime() + HOUR));
    if (left === 0) return no('QUOTA', until);
    const rest = own ? Infinity : (await limitOf(tx, payerId)) - spent - QUESTION_NANO;
    if (rest < 0) return no('MONTH', until);
    if (rest < reserved) return no('TIGHT');
    if (everywhere >= AT_ONCE || (own && owned >= OWN_AT_ONCE)) return no('BUSY');

    // Pilot and fit only if they are of this account.
    const [question] = await tx<{ id: string }[]>`
      insert into ai_question (account_id, character_id, owner_hash, month, text, locale, own, payer_id, share_id, reserved, place, esf, no_skills, implants, talk_id, pilot_id, fit_id)
      values (${accountId}, (select id from character where id = ${payer.characterId ?? characterId} and account_id = ${accountId}),
        (select owner_hash from character where id = ${payer.characterId ?? characterId} and account_id = ${accountId}),
        ${thisMonth(tx)}, ${text}, ${language}, ${own}, ${payerId}, ${shareId}, ${QUESTION_NANO}, ${place}, ${esf}, ${noSkills}, ${implants}, coalesce(${before?.talkId ?? null}::uuid, gen_random_uuid()),
        (select id from character where id = ${pilotId} and account_id = ${accountId}),
        (select id from fit where id = ${fitId} and account_id = ${accountId}))
      returning id`;
    if (!own) {
      await tx`update ai_month set reserved = reserved + ${QUESTION_NANO} where payer_id is not distinct from ${payerId} and month = ${thisMonth(tx)}`;
      const { count } = await tx`
        insert into ai_used (character_id, owner_hash, month, payer_id, used)
        select character_id, owner_hash, month, payer_id, 1 from ai_question where id = ${question!.id} and character_id is not null
        on conflict (character_id, owner_hash, month, payer_id) do update set used = ai_used.used + 1`;
      if (count === 0) throw new Error('A question that somebody else pays needs a character of the account');
    }
    return { id: question!.id, own, left: left === null ? null : left - 1 };
  });
}

/**
 * Questions this payer still pays for this account in this month, null without such a limit, and when there are new ones.
 * Counted over all of its characters, and over its own questions: a character that has left the account takes its number along.
 */
export async function usageOf(sql: Query, accountId: string, { payerId, perMonth }: Pick<Payer, 'payerId' | 'perMonth'>): Promise<{ left: number | null; until: Date }> {
  const [row] = await sql<{ used: number; until: Date }[]>`
    select date_trunc('month', now(), 'UTC') + interval '1 month' as until, greatest(
      (select coalesce(sum(used), 0) from ai_used join character on character.id = character_id and character.owner_hash = ai_used.owner_hash
        where account_id = ${accountId} and month = ${thisMonth(sql)} and payer_id is not distinct from ${payerId}),
      (select count(*) from ai_question
        where account_id = ${accountId} and month = ${thisMonth(sql)} and payer_id is not distinct from ${payerId} and counts))::int as used`;
  return { left: perMonth === null ? null : Math.max(perMonth - row!.used, 0), until: row!.until };
}

/** Moves what a round has cost from the reservation to what is spent. After `finish` or the sweep it does nothing. */
export async function book(sql: Sql, id: string, nano: number): Promise<void> {
  if (!Number.isSafeInteger(nano) || nano < 0) throw new RangeError('Not an amount of money');
  const booked = await change(sql, id, async (tx, question) => {
    const { own, open, inUsed } = question;
    await tx`update ai_question set spent = spent + ${nano} where id = ${id}`;
    if (own) return;
    await spend(tx, question, nano, Math.min(nano, open));
    await tx`update ai_used set spent = spent + ${nano} where ${inUsed}`;
  });
  if (!booked) log('warn', 'question booked after its end', { id, nano });
}

type End = { state: Exclude<State, 'running'>; /** Uses up a question of the share. */ counts: boolean; result: unknown };

/** Ends a question and gives back what is left of its reservation, also when the result cannot be stored. False when it had ended already. */
export async function finish(sql: Sql, id: string, end: End): Promise<boolean> {
  try {
    return await store(sql, id, { ...end, result: storable(end.result) });
  } catch (error) {
    if (end.result === null) throw error;
    log('error', 'result not stored', { id, reason: errorCode(error) });
    return store(sql, id, { ...end, result: null });
  }
}

/** PostgreSQL takes neither NUL nor half of a surrogate pair. */
const storable = (result: unknown): unknown =>
  JSON.parse(JSON.stringify(result, (_, value: unknown) => (typeof value === 'string' ? value.replaceAll('\0', '').toWellFormed() : value)));

async function store(sql: Sql, id: string, { state, counts, result }: End): Promise<boolean> {
  return change(sql, id, async (tx, { own, open, inMonth, inUsed }) => {
    // Nothing of the answer when the player has deleted the question meanwhile.
    await tx`update ai_question set state = ${state}, counts = ${counts}, result = case when text is not null then ${result === null ? null : tx.json(result as never)}::jsonb end, ended_at = now() where id = ${id}`;
    if (own) return;
    await tx`update ai_month set reserved = reserved - ${open} where ${inMonth}`;
    if (!counts) await tx`update ai_used set used = used - 1 where ${inUsed} and used > 0`;
  });
}

/** Ends what has been running for more than 10 minutes. Its whole reservation counts as spent. Gives how many. */
export async function sweepQuestions(sql: Sql, now: Date | null = null): Promise<number> {
  const hanging = await sql<{ id: string }[]>`
    select id from ai_question where state = 'running' and created_at < coalesce(${now}::timestamptz, now()) - make_interval(secs => ${HANGS_MS / 1000})`;
  let ended = 0;
  for (const { id } of hanging) {
    if (await change(sql, id, abort)) ended++;
  }
  return ended;
}

async function abort(tx: Query, question: Running): Promise<void> {
  const { id, own, open, inUsed } = question;
  await tx`update ai_question set state = 'aborted', spent = spent + ${open}, ended_at = now() where id = ${id}`;
  if (own) return;
  await spend(tx, question, open, open);
  await tx`update ai_used set spent = spent + ${open} where ${inUsed}`;
}

/** Ends the running question of an account that is deleted in this transaction, which has locked it. Its whole reservation counts as spent: afterwards nothing knows of it. */
export async function abortFor(tx: Query, accountId: string): Promise<void> {
  // With the months that go with the account, in one order: two who pay for each other can go at the same time.
  await tx`select from ai_month where payer_id = ${accountId} or exists (select from ai_question
    where account_id = ${accountId} and state = 'running' and not own and ai_question.month = ai_month.month and ai_question.payer_id is not distinct from ai_month.payer_id)
    order by payer_id, month for update`;
  const [question] = await tx<{ id: string }[]>`select id from ai_question where account_id = ${accountId} and state = 'running'`;
  if (question) await changeLocked(tx, question.id, abort);
}

type Row = { id: string; own: boolean; month: string; payerId: string | null; characterId: number | null; ownerHash: string | null; /** What is left of the reservation. */ open: number };
/** `inMonth` and `inUsed` find what its payer has paid in its month, in all and for the character that has asked. */
type Running = Omit<Row, 'characterId' | 'ownerHash'> & Record<'inMonth' | 'inUsed', Piece>;

/** Books on the month of the payer, and tells it when little or nothing is left. */
async function spend(tx: Query, { payerId, month, inMonth }: Running, nano: number, released: number): Promise<void> {
  const [row] = await tx<{ spent: number }[]>`update ai_month set spent = spent + ${nano}, reserved = reserved - ${released} where ${inMonth} returning spent`;
  if (row) await noteSpent(tx, payerId, month, row.spent);
}

/** Runs `apply` on a question that is still running, with the account of its payer or the owner, the month and itself locked, in this order everywhere. */
async function change(sql: Sql, id: string, apply: (tx: Query, question: Running) => Promise<void>): Promise<boolean> {
  return sql.begin(async (tx) => {
    await tx`select from account where id = coalesce((select payer_id from ai_question where id = ${id}), ${await ownerAccount(tx)}::uuid) for key share`;
    await tx`select from ai_month where exists (select from ai_question
      where id = ${id} and not own and ai_question.month = ai_month.month and ai_question.payer_id is not distinct from ai_month.payer_id) for update`;
    return changeLocked(tx, id, apply);
  });
}

async function changeLocked(tx: Query, id: string, apply: (tx: Query, question: Running) => Promise<void>): Promise<boolean> {
  const [question] = await tx<Row[]>`
    select id, own, month::text, payer_id as "payerId", character_id as "characterId", owner_hash as "ownerHash", greatest(reserved - spent, 0) as open from ai_question where id = ${id} and state = 'running' for update`;
  if (!question) return false;
  const { characterId, ownerHash, ...rest } = question;
  const inMonth = tx`payer_id is not distinct from ${rest.payerId} and month = ${rest.month}`;
  await apply(tx, { ...rest, inMonth, inUsed: tx`character_id = ${characterId} and owner_hash = ${ownerHash} and ${inMonth}` });
  return true;
}
