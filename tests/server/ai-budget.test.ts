import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { deleteAccount } from '../../src/lib/server/account.ts';
import { book, finish, QUESTION_NANO, QUESTION_RULES, reserve, sweepQuestions, usageOf } from '../../src/lib/server/advisor/budget.ts';
import { giveConsent, withdrawConsent } from '../../src/lib/server/advisor/consent.ts';
import { forgetTalk } from '../../src/lib/server/advisor/questions.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import { getConfig } from '../../src/lib/server/config.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { requireTake } from '../../src/lib/server/limits.ts';
import { OWNER, shareOperator } from './ai-payers.ts';
import { testDatabase, type TestDatabase } from './database.ts';

const USD = 1_000_000_000;
let database: TestDatabase;
let sql: Sql;
beforeAll(async () => {
  database = await testDatabase();
  sql = database.sql;
  const env = {
    ORIGIN: 'http://127.0.0.1:1', DATABASE_URL: database.url, EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`, EVE_SSO_URL: 'http://127.0.0.1:1', EVE_ESI_URL: 'http://127.0.0.1:1', AI_URL: 'http://127.0.0.1:1', ANTHROPIC_API_KEY: 'sk-ant-operator', AI_MONTHLY_USD: '20', OWNER_CHARACTER_ID: String(OWNER),
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
});
beforeEach(async () => {
  await sql`delete from account`;
  await sql`delete from ai_month`;
  await sql`delete from ai_used`;
  await sql`delete from ai_share`;
  Object.assign(getConfig().ai, { key: 'sk-ant-operator', monthlyNano: 20 * USD });
});

let lastCharacter = 1000;
/** An account with one character that has agreed and may ask 10 questions at the cost of the operator, with an own key if it is wanted. */
async function player({ own = false, consent = true, character = ++lastCharacter } = {}): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into account default values returning id`;
  await sql`insert into character (id, account_id, name, owner_hash) values (${character}, ${row!.id}, 'P', 'h')`;
  await shareOperator(sql, character);
  if (consent) await giveConsent(sql, row!.id, 'anthropic');
  if (own) await sql`insert into ai_key (account_id, ciphertext, key_id, last4) values (${row!.id}, '\\x00', 'k1', 'test')`;
  return row!.id;
}
const characterOf = async (accountId: string) => (await sql<{ id: number }[]>`select id from character where account_id = ${accountId} order by id desc limit 1`)[0]!.id;
const ask = async (accountId: string, more: { text?: string; pilotId?: number; fitId?: string; characterId?: number; place?: string; talk?: string } = {}) =>
  reserve(sql, { accountId, characterId: await characterOf(accountId), text: 'Which fit?', pilotId: null, fitId: null, ...more });
const usage = (accountId: string) => usageOf(sql, accountId, { payerId: null, perMonth: 10 });
/** Reserves and must get it. */
async function running(accountId: string): Promise<string> {
  const reserved = await ask(accountId);
  if ('refused' in reserved) throw new Error(`Refused: ${reserved.refused}`);
  return reserved.id;
}
const done = { state: 'done', counts: true, result: { text: 'x' } } as const;
/** Asks and ends, at once. */
async function asked(accountId: string, end: { state: 'done' | 'refused' | 'unreachable'; counts: boolean } = done): Promise<string> {
  const id = await running(accountId);
  expect(await finish(sql, id, { result: null, ...end })).toBe(true);
  return id;
}
/** The month of today, or the only other one. Fails when what is reserved is not what is open for the running questions. */
async function month(): Promise<{ spent: number; reserved: number }> {
  const [row] = await sql<{ spent: number; reserved: number; open: number }[]>`
    select spent, reserved, (select coalesce(sum(greatest(q.reserved - q.spent, 0)), 0)::bigint from ai_question q where not own and state = 'running') as open from ai_month`;
  const { spent, reserved, open } = row ?? { spent: 0, reserved: 0, open: 0 };
  expect(reserved).toBe(open);
  return { spent, reserved };
}
const question = async (id: string) => (await sql`select * from ai_question where id = ${id}`)[0]!;
const older = (id: string, by: string) => sql`update ai_question set created_at = created_at - ${by}::interval where id = ${id}`;
const nextMonth = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
};

test('a question reserves half a dollar, books what it costs and gives the rest back', async () => {
  const account = await player();
  const reserved = await ask(account);
  expect(reserved).toEqual({ id: expect.any(String), own: false, left: 9 });
  const { id } = reserved as { id: string };
  expect(await month()).toEqual({ spent: 0, reserved: QUESTION_NANO });
  await book(sql, id, 100);
  expect(await month()).toEqual({ spent: 100, reserved: QUESTION_NANO - 100 });
  await book(sql, id, 23);
  expect(await month()).toEqual({ spent: 123, reserved: QUESTION_NANO - 123 });
  expect(await finish(sql, id, { state: 'done', counts: true, result: { text: 'Take this.' } })).toBe(true);
  expect(await month()).toEqual({ spent: 123, reserved: 0 });
  expect(await question(id)).toMatchObject({ state: 'done', counts: true, spent: 123, result: { text: 'Take this.' }, text: 'Which fit?', ended_at: expect.any(Date) });
});

test('50 at once with room for 3 give exactly 3', async () => {
  getConfig().ai.monthlyNano = 3 * QUESTION_NANO + (QUESTION_NANO - 1);
  const accounts = await Promise.all(Array.from({ length: 50 }, () => player()));
  const answers = await Promise.all(accounts.map((account) => ask(account)));
  expect(answers.filter((answer) => 'id' in answer)).toHaveLength(3);
  expect(await month()).toEqual({ spent: 0, reserved: 3 * QUESTION_NANO });
  expect(await sql`select from ai_question`).toHaveLength(3);
});

test('50 at once with room in the month give 3 on the server, the others wait their turn', async () => {
  const accounts = await Promise.all(Array.from({ length: 50 }, () => player()));
  const answers = await Promise.all(accounts.map((account) => ask(account)));
  const refused = answers.filter((answer) => 'refused' in answer);
  expect(refused).toHaveLength(47);
  expect(new Set(refused.map(({ refused }) => refused))).toEqual(new Set(['BUSY']));
});

test('own keys leave one place for the others', async () => {
  const [one, two, three] = [await player({ own: true }), await player({ own: true }), await player({ own: true })];
  await running(one);
  await running(two);
  expect(await ask(three)).toMatchObject({ refused: 'BUSY' });
  await running(await player());
});

test('one account asks 20 times at once and gets one', async () => {
  const account = await player();
  const answers = await Promise.all(Array.from({ length: 20 }, () => ask(account)));
  expect(answers.filter((answer) => 'id' in answer)).toHaveLength(1);
  expect(answers.filter((answer) => 'refused' in answer && answer.refused === 'RUNNING')).toHaveLength(19);
});

test('spent and reserved never exceed the limit, whatever happens in between', async () => {
  const limit = 2 * USD;
  getConfig().ai.monthlyNano = limit;
  const accounts = await Promise.all(Array.from({ length: 12 }, () => player()));
  const open: string[] = [];
  let ran = 0;
  for (let step = 0; step < 120; step++) {
    const what = randomInt(4);
    if (what === 0 || open.length === 0) {
      const reserved = await ask(accounts[randomInt(accounts.length)]!);
      if ('id' in reserved) open.push(reserved.id);
      if ('id' in reserved) ran++;
    } else if (what === 1) {
      const id = open[randomInt(open.length)]!;
      await book(sql, id, randomInt(QUESTION_NANO - (await question(id)).spent + 1));
    } else if (what === 2) {
      await finish(sql, open.splice(randomInt(open.length), 1)[0]!, { ...done, counts: randomInt(2) === 0 });
    } else {
      // Left behind by a crash.
      const [id] = open.splice(randomInt(open.length), 1);
      await older(id!, '11 minutes');
      await sweepQuestions(sql, new Date());
    }
    const { spent, reserved } = await month();
    expect(spent + reserved).toBeLessThanOrEqual(limit);
  }
  expect(ran).toBeGreaterThan(3);
});

test('booking and ending the same question at once loses nothing', async () => {
  const id = await running(await player());
  await Promise.all([...Array.from({ length: 10 }, () => book(sql, id, 1000))]);
  expect(await month()).toEqual({ spent: 10_000, reserved: QUESTION_NANO - 10_000 });
  const ends = await Promise.all(Array.from({ length: 5 }, () => finish(sql, id, done)));
  expect(ends.filter(Boolean)).toHaveLength(1);
  expect(await month()).toEqual({ spent: 10_000, reserved: 0 });
});

test('a question that costs more than its reservation is counted in full', async () => {
  const id = await running(await player());
  await book(sql, id, QUESTION_NANO + 7);
  expect(await month()).toEqual({ spent: QUESTION_NANO + 7, reserved: 0 });
  await finish(sql, id, done);
  expect(await month()).toEqual({ spent: QUESTION_NANO + 7, reserved: 0 });
});

test.each([0, 1000])('a crash after %i nano-USD costs the reservation once, and a late end changes nothing', async (booked) => {
  const account = await player();
  const id = await running(account);
  if (booked) await book(sql, id, booked);
  await older(id, '9 minutes');
  expect(await sweepQuestions(sql, new Date())).toBe(0);
  expect((await question(id)).state).toBe('running');
  await older(id, '2 minutes');
  const swept = await Promise.all([sweepQuestions(sql, new Date()), sweepQuestions(sql, new Date())]);
  expect(swept.toSorted()).toEqual([0, 1]);
  expect(await month()).toEqual({ spent: QUESTION_NANO, reserved: 0 });
  const before = await question(id);
  expect(before).toMatchObject({ state: 'aborted', spent: QUESTION_NANO, result: null });
  expect(await finish(sql, id, done)).toBe(false);
  // Already paid by the whole reservation.
  await book(sql, id, 500);
  expect(await question(id)).toEqual(before);
  expect(await month()).toEqual({ spent: QUESTION_NANO, reserved: 0 });
  // The account can ask again.
  await running(account);
});

test('a question that hangs blocks its account for 10 minutes at most, also without the worker', async () => {
  const account = await player();
  const id = await running(account);
  expect(await ask(account)).toEqual({ refused: 'RUNNING', until: null });
  await older(id, '11 minutes');
  expect(await ask(account)).toMatchObject({ id: expect.any(String) });
  expect((await question(id)).state).toBe('aborted');
});

test('a question over the end of the month counts for the month it began in', async () => {
  const [old, other] = [await player(), await player()];
  const [first, second] = [await running(old), await running(other)];
  // As if both had begun in the last month.
  await sql`insert into ai_month (month, reserved) values ('2026-01-01', ${2 * QUESTION_NANO})`;
  await sql`update ai_question set month = '2026-01-01'`;
  await sql`update ai_used set month = '2026-01-01'`;
  await sql`update ai_month set reserved = 0 where month <> '2026-01-01'`;
  await book(sql, first, 1000);
  await finish(sql, first, done);
  await older(second, '11 minutes');
  await sweepQuestions(sql, new Date());
  const months = await sql`select month::text, spent, reserved from ai_month order by month`;
  expect(months).toMatchObject([{ month: '2026-01-01', spent: 1000 + QUESTION_NANO, reserved: 0 }, { spent: 0, reserved: 0 }]);
  // The quota of this month is untouched.
  expect(await ask(old)).toMatchObject({ left: 9 });
});

test('a full month refuses until the next one, and a lower limit does so at once', async () => {
  const [first, second] = [await player(), await player()];
  const id = await running(first);
  await book(sql, id, 400_000_000);
  await finish(sql, id, done);
  getConfig().ai.monthlyNano = 400_000_000 + QUESTION_NANO;
  await asked(second);
  getConfig().ai.monthlyNano--;
  expect(await ask(second)).toEqual({ refused: 'MONTH', until: nextMonth() });
  expect(await month()).toEqual({ spent: 400_000_000, reserved: 0 });
});

test('10 free questions in a month, then none until the next', async () => {
  const account = await player();
  for (let n = 1; n <= 10; n++) {
    expect(await usage(account)).toEqual({ left: 11 - n, until: nextMonth() });
    // Not within one hour, but in this month.
    await sql`update ai_question set created_at = created_at - interval '2 hours'`;
    const reserved = await ask(account);
    expect(reserved).toMatchObject({ left: 10 - n });
    await finish(sql, (reserved as { id: string }).id, done);
  }
  await sql`update ai_question set created_at = created_at - interval '2 hours'`;
  expect(await usage(account)).toMatchObject({ left: 0 });
  expect(await ask(account)).toEqual({ refused: 'QUOTA', until: nextMonth() });
  expect(await ask(await player())).toMatchObject({ left: 9 });
  // What was asked in another month does not count.
  await sql`insert into ai_month (month) values ('2026-01-01')`;
  await sql`update ai_used set month = '2026-01-01'`;
  await sql`update ai_question set month = '2026-01-01'`;
  expect(await ask(account)).toMatchObject({ left: 9 });
});

test('whoever deletes the account and comes back has not got new free questions, until the month is over', async () => {
  const [first, neighbour] = [await player({ character: 7 }), await player()];
  for (let n = 0; n < 3; n++) await asked(first);
  await deleteAccount(sql, first);
  // Nothing but the character with its owner, the month and a number is left.
  const month = (await sql`select date_trunc('month', now() at time zone 'utc')::date::text as month`)[0]!.month;
  expect(await sql`select character_id, month::text, used from ai_used`).toEqual([{ character_id: 7, month, used: 3 }]);
  expect(Object.keys((await sql`select * from ai_used`)[0]!)).toEqual(['character_id', 'month', 'used', 'payer_id', 'owner_hash', 'spent']);

  const back = await player({ character: 7 });
  expect(await usage(back)).toMatchObject({ left: 7 });
  expect(await ask(back)).toMatchObject({ left: 6 });
  expect(await usage(neighbour)).toMatchObject({ left: 10 });
  // In another account it brings its number along.
  await sql`update character set account_id = ${neighbour} where id = 7`;
  expect(await usage(neighbour)).toMatchObject({ left: 6 });

  await cleanUp(sql);
  expect(await sql`select from ai_used`).toHaveLength(1);
  await cleanUp(sql, nextMonth());
  expect(await sql`select from ai_used`).toHaveLength(0);
});

test('deleting the account while a question runs gives nothing back either', async () => {
  const first = await player({ character: 8 });
  const id = await running(first);
  await deleteAccount(sql, first);
  expect(await finish(sql, id, { state: 'unreachable', counts: false, result: null })).toBe(false);
  expect(await ask(await player({ character: 8 }))).toMatchObject({ left: 8 });
});

test('the limits of the endpoint are per character, whatever happens to the account', () => {
  const event = { setHeaders: vi.fn() };
  const once = (character: number) => QUESTION_RULES.forEach((rule) => requireTake(rule, String(character), event, 'Fragen'));
  for (let n = 0; n < 30; n++) once(9);
  expect(() => once(9)).toThrow(expect.objectContaining({ status: 429 }));
  once(10);
});

test.each<[string, unknown, unknown]>([
  ['a NUL', { text: 'a\0b' }, { text: 'ab' }],
  ['half a surrogate pair', { text: 'a\ud83d', cards: ['\udc00 🚀'] }, { text: 'a\ufffd', cards: ['\ufffd 🚀'] }],
  ['a name nobody can store', { 'a\0b': 1 }, null],
  ['a number nobody can write', { cost: 1n }, null],
])('%s in the result leaves no question running', async (_, result, stored) => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const id = await running(await player());
  await book(sql, id, 1234);
  expect(await finish(sql, id, { ...done, result })).toBe(true);
  expect(await question(id)).toMatchObject({ state: 'done', spent: 1234, result: stored });
  expect(await month()).toEqual({ spent: 1234, reserved: 0 });
  expect(error).toHaveBeenCalledTimes(stored === null ? 1 : 0);
  error.mockRestore();
});

test('a booking takes the month before the question, like everybody', async () => {
  const id = await running(await player());
  let ending: Promise<boolean> | undefined;
  await sql.begin(async (tx) => {
    await tx`select from ai_month for update`;
    ending = finish(sql, id, done);
    await expect.poll(async () => (await sql`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length).toBe(1);
    await tx`select from ai_question where id = ${id} for update nowait`;
  });
  expect(await ending).toBe(true);
});

test('a question with an own key leaves no number behind, and nobody asks as the character of somebody else', async () => {
  const [mine, theirs] = [await player({ own: true }), await player()];
  await asked(mine);
  expect(await sql`select from ai_used`).toHaveLength(0);
  // It counts for the character that the share is for, whoever claims to ask.
  expect(await ask(theirs, { characterId: await characterOf(mine) })).toMatchObject({ left: 9 });
  expect(await sql`select character_id from ai_used`).toEqual([{ character_id: await characterOf(theirs) }]);
  expect(await sql`select character_id from ai_question where account_id = ${theirs}`).toEqual([{ character_id: await characterOf(theirs) }]);
});

test('a text that is no question never reaches the database', async () => {
  const account = await player();
  for (const text of ['', '  ', 'x'.repeat(1001), 'a\0b']) await expect(ask(account, { text })).rejects.toThrow();
  expect(await sql`select from ai_question`).toHaveLength(0);
  await finish(sql, ((await ask(account, { text: '🚀'.repeat(1000) })) as { id: string }).id, done);
});

test('overload uses up no free question, but what was booked stays spent', async () => {
  const account = await player();
  const id = await running(account);
  await book(sql, id, 1234);
  await finish(sql, id, { state: 'unreachable', counts: false, result: null });
  expect(await month()).toEqual({ spent: 1234, reserved: 0 });
  expect(await usage(account)).toMatchObject({ left: 10 });
});

test.each([false, true])('30 questions in an hour, also those that count for nothing (own key: %s)', async (own) => {
  const account = await player({ own });
  const ids: string[] = [];
  for (let n = 0; n < 30; n++) ids.push(await asked(account, { state: 'unreachable', counts: false }));
  await older(ids[0]!, '10 minutes');
  const { created_at } = await question(ids[0]!);
  expect(await ask(account)).toEqual({ refused: 'HOURLY', until: new Date(created_at.getTime() + 3_600_000) });
  await older(ids[0]!, '51 minutes');
  expect(await ask(account)).toMatchObject({ own });
});

describe('a question that goes on with a talk', () => {
  const talkOf = async (id: string) => (await question(id)).talk_id as string;

  test('joins it, whichever question of it is named, and counts like any other', async () => {
    const account = await player();
    const [first, other] = [await asked(account), await asked(account)];
    const second = (await ask(account, { talk: first })) as { id: string; left: number };
    expect(second.left).toBe(7);
    expect(await month()).toEqual({ spent: 0, reserved: QUESTION_NANO });
    await finish(sql, second.id, done);
    const third = (await ask(account, { talk: second.id })) as { id: string };
    expect(await Promise.all([second.id, third.id].map(talkOf))).toEqual(Array(2).fill(await talkOf(first)));
    expect(await talkOf(other)).not.toBe(await talkOf(first));
    expect(await ask(account, { talk: first })).toEqual({ refused: 'RUNNING', until: null });
  });

  test('one of somebody else, a deleted and an unknown one are all the same, and cost nothing', async () => {
    const [account, stranger] = [await player(), await player()];
    const [theirs, gone] = [await asked(stranger), await asked(account)];
    expect(await forgetTalk(sql, account, gone)).toBe(true);
    for (const talk of [theirs, gone, randomUUID()]) expect(await ask(account, { talk })).toEqual({ refused: 'TALK', until: null });
    expect(await month()).toEqual({ spent: 0, reserved: 0 });
  });

  test('two at once: one wins', async () => {
    const account = await player();
    const talk = await asked(account);
    const answers = await Promise.all([1, 2].map(() => ask(account, { talk })));
    expect(answers.map((answer) => ('refused' in answer ? answer.refused : 'id')).sort()).toEqual(['RUNNING', 'id']);
  });

  test('a deletion at the same moment leaves no text behind', async () => {
    const account = await player();
    const talk = await asked(account);
    await Promise.all([ask(account, { talk }), forgetTalk(sql, account, talk)]);
    expect(await sql`select from ai_question where text is not null`).toHaveLength(0);
  });
});

test('5 refused questions pause the account until the next day', async () => {
  const account = await player({ own: true });
  for (let n = 0; n < 4; n++) await asked(account, { state: 'refused', counts: true });
  await asked(account);
  const last = await asked(account, { state: 'refused', counts: true });
  const now = new Date();
  expect(await ask(account)).toEqual({ refused: 'PAUSED', until: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)) });
  await asked(await player());
  await older(last, '1 day');
  expect(await ask(account)).toMatchObject({ own: true });
});

test('an own key touches neither the month nor the free questions, and works with the limit 0', async () => {
  Object.assign(getConfig().ai, { key: null, monthlyNano: 0 });
  const [guest, owner] = [await player(), await player({ own: true })];
  expect(await ask(guest)).toEqual({ refused: 'NONE', until: null });
  const reserved = await ask(owner);
  expect(reserved).toEqual({ id: expect.any(String), own: true, left: null });
  const { id } = reserved as { id: string };
  await book(sql, id, 1000);
  expect(await month()).toEqual({ spent: 0, reserved: 0 });
  await finish(sql, id, done);
  expect((await question(id)).spent).toBe(1000);
  await older(await running(owner), '11 minutes');
  await sweepQuestions(sql, new Date());
  expect(await month()).toEqual({ spent: 0, reserved: 0 });
  expect(await usage(owner)).toMatchObject({ left: 10 });
});

test('without a key or without a limit of the operator nothing can cost anything', async () => {
  const account = await player();
  for (const ai of [{ key: 'sk-ant-operator', monthlyNano: 0 }, { key: null, monthlyNano: 20 * USD }]) {
    Object.assign(getConfig().ai, ai);
    expect(await ask(account)).toEqual({ refused: 'NONE', until: null });
  }
  expect(await sql`select from ai_question`).toHaveLength(0);
});

test('nobody asks without having agreed', async () => {
  const account = await player({ consent: false, own: true });
  expect(await ask(account)).toEqual({ refused: 'CONSENT', until: null });
  await giveConsent(sql, account, 'anthropic');
  await asked(account);
  await withdrawConsent(sql, account);
  expect(await ask(account)).toEqual({ refused: 'CONSENT', until: null });
});

test('a refused question leaves nothing behind', async () => {
  getConfig().ai.monthlyNano = QUESTION_NANO - 1;
  expect(await ask(await player())).toMatchObject({ refused: 'MONTH' });
  expect(await sql`select from ai_question`).toHaveLength(0);
  expect(await month()).toEqual({ spent: 0, reserved: 0 });
});

test('a pilot or a fit of somebody else is not stored with the question', async () => {
  const [mine, theirs] = [await player(), await player()];
  const fits: string[] = [];
  for (const [account, pilot] of [[mine, 1], [theirs, 2]] as const) {
    await sql`insert into character (id, account_id, name, owner_hash) values (${pilot}, ${account}, 'P', 'h')`;
    fits.push((await sql`insert into fit (account_id, name, ship_type_id, origin) values (${account}, 'f', 587, 'text') returning id`)[0]!.id as string);
  }
  const own = await ask(mine, { pilotId: 1, fitId: fits[0] });
  expect(await question((own as { id: string }).id)).toMatchObject({ pilot_id: 1, fit_id: fits[0] });
  await finish(sql, (own as { id: string }).id, done);
  const foreign = await ask(mine, { pilotId: 2, fitId: fits[1] });
  expect(await question((foreign as { id: string }).id)).toMatchObject({ pilot_id: null, fit_id: null });
});

test('no money is booked that is no whole number', async () => {
  const id = await running(await player());
  for (const bad of [-1, 0.5, NaN, Infinity]) await expect(book(sql, id, bad), String(bad)).rejects.toThrow(RangeError);
  expect(await month()).toEqual({ spent: 0, reserved: QUESTION_NANO });
});

test('the questions go with the account, and what a running one has reserved is not given out again', async () => {
  const account = await player();
  await asked(account);
  const id = await running(account);
  await deleteAccount(sql, account);
  expect(await sql`select from ai_question`).toHaveLength(0);
  await book(sql, id, 1000);
  expect(await finish(sql, id, done)).toBe(false);
  expect((await sql`select spent + reserved as used from ai_month`)[0]!.used).toBe(QUESTION_NANO);
});

test('the cleanup ends questions that hang and deletes them all after 90 days', async () => {
  const [account, other] = [await player(), await player()];
  const [old, kept, hanging] = [await asked(account), await asked(account), await running(other)];
  await older(old, '90 days 1 minute');
  await older(kept, '89 days');
  await older(hanging, '11 minutes');
  expect(await cleanUp(sql)).toMatchObject({ questions: 1, failed: 0 });
  expect((await sql`select id from ai_question`).map(({ id }) => id).sort()).toEqual([kept, hanging].sort());
  expect((await question(hanging)).state).toBe('aborted');
  expect(await month()).toMatchObject({ reserved: 0 });
});

test('the limits per account are in the question of each SQL', async () => {
  // B has used up everything there is, A nothing.
  const [a, b] = [await player(), await player()];
  for (let n = 0; n < 30; n++) await asked(b, n < 20 ? { state: 'unreachable', counts: false } : done);
  expect(await ask(b)).toMatchObject({ refused: 'HOURLY' });
  expect(await ask(a)).toMatchObject({ left: 9 });
});

test('free questions count over all characters of an account', async () => {
  const accountId = await player();
  await asked(accountId);
  // The next one is asked with the newest character.
  await sql`insert into character (id, account_id, name, owner_hash) values (${++lastCharacter}, ${accountId}, 'Q', 'h')`;
  await asked(accountId);
  // For the character that the share is for, also when the other one has asked.
  expect(await sql`select used from ai_used`).toEqual([{ used: 2 }]);
  expect(await usage(accountId)).toMatchObject({ left: 8 });
});
