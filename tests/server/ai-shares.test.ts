// Who pays for a question: the own key, the operator for the owner, or somebody who shares a key.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { deleteAccount, exportAccount } from '../../src/lib/server/account.ts';
import { book, finish, QUESTION_NANO, reserve, sweepQuestions, usageOf } from '../../src/lib/server/advisor/budget.ts';
import { giveConsent } from '../../src/lib/server/advisor/consent.ts';
import { givingOf } from '../../src/lib/server/advisor/giving.ts';
import { dropKey } from '../../src/lib/server/advisor/key.ts';
import { noticesOf } from '../../src/lib/server/advisor/notices.ts';
import { acceptOwner, changeShare, characterCame, checkOwner, grantShare, lockPayments, MAX_SHARES, ownerAccount, payersOf, refreshPayers, revokeShare, setShareLimit, type Giver } from '../../src/lib/server/advisor/shares.ts';
import { unlinkCharacter } from '../../src/lib/server/auth/characters.ts';
import { lockCharacter, removeSold } from '../../src/lib/server/auth/ownership.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import { getConfig } from '../../src/lib/server/config.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { OWNER } from './ai-payers.ts';
import { testDatabase, type TestDatabase } from './database.ts';

const USD = 1_000_000_000;
const [NIGHT, EARLY, NPC, ALLIANCE] = [98000001, 98000002, 1000001, 99000001];
const AFFILIATION = 'POST /characters/affiliation';
let [eve, database, sql]: [FakeEve, TestDatabase, Sql] = [] as never;
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  ({ sql } = database);
  const env = {
    ORIGIN: 'http://127.0.0.1:1', DATABASE_URL: database.url, EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, AI_URL: 'http://127.0.0.1:1', ANTHROPIC_API_KEY: 'sk-ant-operator', AI_MONTHLY_USD: '20', OWNER_CHARACTER_ID: String(OWNER),
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
  await eve?.stop();
});
beforeEach(async () => {
  for (const table of ['account', 'ai_month', 'ai_used', 'ai_share', 'ai_owner', 'eve_group']) await sql`delete from ${sql(table)}`;
  await sql`insert into eve_group (kind, eve_id, name, ticker, ceo_id, checked_at) values
    ('corporation', ${NIGHT}, 'Night', 'N', 90000001, now()), ('corporation', ${EARLY}, 'Early', 'E', 90000004, now()), ('corporation', ${NPC}, 'School', 'S', 3000001, now()), ('alliance', ${ALLIANCE}, 'All', 'A', null, now())`;
  Object.assign(getConfig().ai, { key: 'sk-ant-operator', monthlyNano: 20 * USD, owner: OWNER });
  eve.requests.length = 0;
});

let last = 95000000;
/** Another character in this account, which EVE has just been asked about. */
async function character(accountId: string, { id = ++last, corporation = NIGHT as number | null, alliance = null as number | null, owner = 'h' } = {}): Promise<number> {
  await sql`insert into character (id, account_id, name, owner_hash, corporation_id, alliance_id, corporation_since, affiliation_checked_at, owner_confirmed_at)
    values (${id}, ${accountId}, 'P', ${owner}, ${corporation}, ${alliance}, now() - interval '30 days', now(), now())`;
  if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name: 'P', owner: `owner-${id}`, corporation: corporation ?? NPC });
  await sql.begin((tx) => characterCame(tx, id));
  return id;
}
type Player = Giver;
async function player(more: Parameters<typeof character>[1] = {}): Promise<Player> {
  const [row] = await sql<{ id: string }[]>`insert into account default values returning id`;
  await giveConsent(sql, row!.id, 'anthropic');
  return { accountId: row!.id, characterId: await character(row!.id, more), operator: false };
}
const addKey = (accountId: string) => sql`insert into ai_key (account_id, ciphertext, key_id, last4) values (${accountId}, '\\x00', 'k1', 'test')`;
/** Somebody with a key and an amount for shares. */
async function giver(nano = 5 * USD): Promise<Player> {
  const one = await player({ corporation: null });
  await addKey(one.accountId);
  await setShareLimit(sql, one.accountId, nano);
  return one;
}
const operator = async (): Promise<Giver> => ({ ...(await player({ id: OWNER, corporation: null })), operator: true });
type Target = number | Player;
async function share(by: Giver, target: Target, perMonth = 10, kind: 'character' | 'corporation' | 'alliance' = typeof target === 'number' ? 'corporation' : 'character'): Promise<string> {
  const granted = await grantShare(sql, by, { kind, eveId: typeof target === 'number' ? target : target.characterId, name: 'Somebody', perMonth });
  if (typeof granted === 'string') throw new Error(granted);
  return granted.id;
}
const ask = ({ accountId, characterId }: Player, payer: string | null = null) => reserve(sql, { accountId, characterId, text: 'Which fit?', pilotId: null, fitId: null, payer });
async function running(who: Player, payer: string | null = null): Promise<string> {
  const reserved = await ask(who, payer);
  if ('refused' in reserved) throw new Error(`Refused: ${reserved.refused}`);
  return reserved.id;
}
const end = (id: string, counts = true) => finish(sql, id, { state: 'done', counts, result: null });
async function asked(who: Player, payer: string | null = null): Promise<string> {
  const id = await running(who, payer);
  await end(id);
  return id;
}
const sell = ({ characterId, accountId }: Player) => sql.begin(async (tx) => {
  await lockCharacter(tx, characterId, null);
  await removeSold(tx, characterId, accountId);
});
const whys = async () => (await sql<{ why: string }[]>`select why from ai_share_log where kind = 'ended' order by id`).map(({ why }) => why);
const refusal = async (who: Player, payer: string | null = null) => {
  const reserved = await ask(who, payer);
  return 'refused' in reserved ? reserved.refused : 'STARTED';
};
/** Of this payer in all months. */
async function paid(payerId: string | null) {
  const [row] = await sql<{ spent: number; reserved: number }[]>`
    select coalesce(sum(spent), 0)::bigint as spent, coalesce(sum(reserved), 0)::bigint as reserved from ai_month where payer_id is not distinct from ${payerId}`;
  return { ...row! };
}
const older = (who: Player, by: string) => sql`update character set affiliation_checked_at = affiliation_checked_at - ${by}::interval where account_id = ${who.accountId}`;
const calls = () => eve.requests.filter(({ route }) => route === AFFILIATION).length;
/** Until so many wait for a lock. */
const waiting = (count: number) => expect.poll(async () => (await sql`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length).toBe(count);

describe('the owner', () => {
  test('asks with the key of the operator up to its amount, and nobody else does', async () => {
    const [owner, other] = [await operator(), await player()];
    expect(await ask(owner)).toEqual({ id: expect.any(String), own: false, left: null });
    expect(await paid(null)).toEqual({ spent: 0, reserved: QUESTION_NANO });
    expect(await refusal(other)).toBe('NONE');
    expect(await refusal(other, 'operator')).toBe('GONE');
    getConfig().ai.monthlyNano = 2 * QUESTION_NANO - 1;
    await sql`update ai_question set state = 'done', ended_at = now()`;
    expect(await refusal(owner)).toBe('TIGHT');
  });

  test('is whoever has the character now, and without the setting nobody', async () => {
    const [owner, other] = [await operator(), await player()];
    await share(owner, other);
    expect(await ownerAccount(sql)).toBe(owner.accountId);
    getConfig().ai.owner = null;
    expect([await refusal(owner), await refusal(other)]).toEqual(['NONE', 'NONE']);
    getConfig().ai.owner = OWNER;
    await sql`update character set account_id = ${other.accountId} where id = ${OWNER}`;
    expect(await refusal(owner)).toBe('NONE');
    expect(await ask(other)).toMatchObject({ left: null });
  });

  test.each([{ key: null }, { monthlyNano: 0 }])('without a key or an amount pays nothing: %j', async (ai) => {
    const [owner, other] = [await operator(), await player()];
    await share(owner, other);
    Object.assign(getConfig().ai, ai);
    expect([await refusal(owner), await refusal(other)]).toEqual(['NONE', 'NONE']);
    expect(await grantShare(sql, owner, { kind: 'corporation', eveId: NIGHT, name: 'Night' })).toBe('NO_LIMIT');
  });
});

test('the start says when no account holds the character of the settings, without its id, and only then', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const out = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const lines = () => [...warn.mock.calls, ...out.mock.calls].map(String);
    await checkOwner(sql);
    expect(lines()).toEqual([expect.stringContaining('OWNER_CHARACTER_ID')]);
    expect(lines().join()).not.toContain(String(OWNER));
    await operator();
    await checkOwner(sql);
    getConfig().ai.owner = null;
    await checkOwner(sql);
    expect(lines()).toHaveLength(1);
  } finally {
    vi.restoreAllMocks();
  }
});

describe('the character of the owner is sold', () => {
  test.each<[string, (owner: Player) => Promise<unknown>]>([
    ['while it is in Fitsune', sell],
    ['after its account was deleted', ({ accountId }) => deleteAccount(sql, accountId)],
    ['after it was unlinked', async ({ accountId, characterId }) => {
      await sql`update account set main_character_id = ${await character(accountId)} where id = ${accountId}`;
      await unlinkCharacter(sql, accountId, characterId);
    }],
  ])('%s: nobody is the owner until somebody at the server says so', async (_, leave) => {
    const [owner, friend] = [await operator(), await player()];
    const id = await share(owner, friend);
    await leave(owner);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const buyer = { ...(await player({ id: OWNER, corporation: null, owner: 'secret-hash' })), operator: true };
    const said = JSON.stringify([warn.mock.calls, log.mock.calls]);
    warn.mockRestore();
    log.mockRestore();
    expect(said).not.toContain('secret-hash');
    expect(await ownerAccount(sql)).toBe(null);
    expect([await refusal(buyer), await refusal(buyer, 'operator'), await refusal(friend, id)]).toEqual(['NONE', 'GONE', 'GONE']);
    expect(await grantShare(sql, buyer, { kind: 'corporation', eveId: NIGHT, name: 'N' })).toBe('GONE');
    expect(await whys()).toHaveLength(1);

    expect(await acceptOwner(sql)).toBe('P');
    expect(await refusal(buyer)).toBe('STARTED');
    expect(await refusal(friend, id)).toBe('GONE');
  });

  test('the owner who comes back is still the owner, with the shares', async () => {
    const [owner, friend] = [await operator(), await player()];
    const id = await share(owner, friend);
    await sql`update account set main_character_id = ${await character(owner.accountId)} where id = ${owner.accountId}`;
    await unlinkCharacter(sql, owner.accountId, OWNER);
    expect(await refusal(friend, id)).toBe('GONE');
    await character(owner.accountId, { id: OWNER, corporation: null });
    expect(await refusal(friend, id)).toBe('STARTED');
  });

  test('another character in the settings needs no word from the server', async () => {
    const [owner, other] = [await operator(), await player()];
    await sell(owner);
    getConfig().ai.owner = other.characterId;
    expect(await refusal(other)).toBe('STARTED');
    getConfig().ai.owner = OWNER;
    await player({ id: OWNER, owner: 'other' });
    expect(await ownerAccount(sql)).toBe(null);
  });

  test('without the character or the setting there is nothing to accept', async () => {
    expect(await acceptOwner(sql)).toBe(null);
    await operator();
    getConfig().ai.owner = null;
    expect(await acceptOwner(sql)).toBe(null);
  });
});

describe('who is chosen', () => {
  test('the own key, then the only share, and of several the player has to choose one', async () => {
    const [first, second, who] = [await giver(), await giver(), await player()];
    const one = await share(first, who);
    expect(await ask(who)).toMatchObject({ own: false, left: 9 });
    await sql`update ai_question set state = 'done', ended_at = now()`;
    const two = await share(second, who);
    expect(await refusal(who)).toBe('CHOOSE');
    const id = await asked(who, two);
    expect((await sql`select payer_id, share_id, own from ai_question where id = ${id}`)[0]).toEqual({ payer_id: second.accountId, share_id: two, own: false });
    await addKey(who.accountId);
    expect(await asked(who)).toBeDefined();
    expect((await sql`select payer_id, share_id, own from ai_question order by created_at desc limit 1`)[0]).toEqual({ payer_id: who.accountId, share_id: null, own: true });
    // Also with an own key, but only when it is wished.
    expect(await ask(who, one)).toMatchObject({ own: false });
  });

  test('a payer that is gone, of somebody else or unknown looks the same, and nobody takes its place', async () => {
    const [first, second, who, other] = [await giver(), await giver(), await player(), await player()];
    const [ended, foreign] = [await share(first, who), await share(first, other)];
    await share(second, who);
    await revokeShare(sql, first, ended);
    for (const wish of [ended, foreign, randomUUID(), 'own', 'operator']) expect(await ask(who, wish), wish).toEqual({ refused: 'GONE', until: null });
    expect(await sql`select from ai_question`).toHaveLength(0);
  });

  test('a giver does not reach itself with a share', async () => {
    const one = await giver();
    await sql`update character set corporation_id = ${NIGHT} where id = ${one.characterId}`;
    const id = await share(one, NIGHT);
    expect((await payersOf(sql, one.accountId)).map(({ id }) => id)).toEqual(['own']);
    expect(await refusal(one, id)).toBe('GONE');
  });
});

describe('what is counted', () => {
  test('several shares of one giver are one payer, and the closest one says how many', async () => {
    const [by, who] = [await giver(), await player({ alliance: ALLIANCE })];
    await share(by, ALLIANCE, 3, 'alliance');
    await share(by, NIGHT, 9);
    expect(await ask(who)).toMatchObject({ left: 8 });
    await sql`update ai_question set state = 'done', ended_at = now()`;
    const own = await share(by, who, 2);
    expect(await payersOf(sql, who.accountId)).toMatchObject([{ id: own, perMonth: 2, confirmed: true }]);
    expect(await ask(who)).toMatchObject({ left: 0 });
    await sql`update ai_question set state = 'done', ended_at = now()`;
    expect(await refusal(who)).toBe('QUOTA');
  });

  test('over all characters, per giver, and not anew for a character that leaves and comes back', async () => {
    const [first, second, who] = [await giver(), await giver(), await player()];
    const [one, two] = [await share(first, NIGHT, 3), await share(second, NIGHT, 3)];
    await asked(who, one);
    const alt = await character(who.accountId);
    await asked({ ...who, characterId: alt }, one);
    expect(await ask(who, two)).toMatchObject({ left: 2 });
    await sql`update ai_question set state = 'done', ended_at = now()`;
    const left = async (accountId: string, giver: Player) => (await usageOf(sql, accountId, { payerId: giver.accountId, perMonth: 3 })).left;
    expect([await left(who.accountId, first), await left(who.accountId, second)]).toEqual([1, 2]);
    // Taking the character out gives the account nothing back.
    await sql`delete from character where id = ${alt}`;
    expect(await left(who.accountId, first)).toBe(1);
    // Deleting the account neither.
    await deleteAccount(sql, who.accountId);
    const back = await player({ id: who.characterId });
    expect([await left(back.accountId, first), await left(back.accountId, second)]).toEqual([2, 2]);
  });

  test('each payer has its own money, and the giver sees what each character has cost', async () => {
    const [first, second, who] = [await giver(), await giver(), await player()];
    const [one, two] = [await share(first, who), await share(second, who)];
    const id = await running(who, one);
    await book(sql, id, 700);
    expect([await paid(first.accountId), await paid(second.accountId), await paid(null)]).toEqual([{ spent: 700, reserved: QUESTION_NANO - 700 }, { spent: 0, reserved: 0 }, { spent: 0, reserved: 0 }]);
    // Nothing of the answer counts, but the money does.
    await end(id, false);
    const hanging = await running(who, two);
    await sql`update ai_question set created_at = created_at - interval '11 minutes' where id = ${hanging}`;
    await sweepQuestions(sql);
    expect([await paid(first.accountId), await paid(second.accountId)]).toEqual([{ spent: 700, reserved: 0 }, { spent: QUESTION_NANO, reserved: 0 }]);
    expect(await sql`select character_id, used, spent from ai_used where payer_id = ${first.accountId}`).toEqual([{ character_id: who.characterId, used: 0, spent: 700 }]);
    expect(await sql`select used, spent from ai_used where payer_id = ${second.accountId}`).toEqual([{ used: 1, spent: QUESTION_NANO }]);
  });

  test('the giver does not use up the amount for the others', async () => {
    const [by, who] = [await giver(QUESTION_NANO), await player()];
    await share(by, who);
    const id = await running(by);
    await book(sql, id, 400_000_000);
    await end(id);
    expect(await paid(by.accountId)).toEqual({ spent: 0, reserved: 0 });
    expect(await refusal(who)).toBe('STARTED');
  });

  test('a question over the end of the month belongs to the one it began in', async () => {
    const [by, who] = [await giver(QUESTION_NANO), await player()];
    const id = await share(by, who, 1);
    const question = await running(who, id);
    for (const table of ['ai_month', 'ai_question', 'ai_used']) await sql`update ${sql(table)} set month = '2026-01-01'`;
    await sql`insert into ai_month (payer_id, month, reserved) values (null, '2026-01-01', 5)`;
    await book(sql, question, 300);
    await end(question, false);
    expect(await sql`select payer_id, spent, reserved from ai_month order by reserved`).toEqual([{ payer_id: by.accountId, spent: 300, reserved: 0 }, { payer_id: null, spent: 0, reserved: 5 }]);
    expect(await sql`select used, spent from ai_used`).toEqual([{ used: 0, spent: 300 }]);
    expect(await ask(who, id)).toMatchObject({ left: 0 });
  });
});

test('the buyer of a character learns nothing of what the seller has asked, and the giver still sees one character', async () => {
  const [by, who, buyer] = [await giver(), await player(), await player({ corporation: null })];
  await share(by, NIGHT, 5);
  for (let n = 0; n < 2; n++) await book(sql, await running(who), 1000).then(() => sql`update ai_question set state = 'done', ended_at = now()`);
  await sell(who);
  await character(buyer.accountId, { id: who.characterId, owner: 'other' });
  const bought = { ...buyer, characterId: who.characterId };
  const free = async () => JSON.parse(await new Response(await exportAccount(sql, buyer.accountId)).text()).freeQuestions;
  expect(await free()).toEqual([]);
  const [payer] = await payersOf(sql, buyer.accountId);
  expect(await usageOf(sql, buyer.accountId, payer!)).toMatchObject({ left: 5 });
  await end(await running(bought));
  expect(await free()).toEqual([expect.objectContaining({ used: 1, spent: 0 })]);
  expect((await givingOf(sql, by.accountId, false)).people).toEqual([{ id: who.characterId, name: 'P', used: 3, spent: 2000 }]);
});

describe('at the same moment', () => {
  test('the cleanup of old keys locks accounts in the order of a sale', async () => {
    // The higher id lies first in the table.
    const ids = ['bbbbbbbb-0000-4000-8000-000000000000', 'aaaaaaaa-0000-4000-8000-000000000000'];
    for (const id of ids) {
      await sql`insert into account (id, last_visit_at) values (${id}, now() - interval '91 days')`;
      await addKey(id);
    }
    let cleaning: ReturnType<typeof cleanUp> | undefined;
    await sql.begin(async (tx) => {
      await tx`select from account where id = ${ids[1]!} for update`;
      cleaning = cleanUp(sql);
      await waiting(1);
      await tx`select from account where id = ${ids[0]!} for update nowait`;
    });
    expect((await cleaning!).ownKeys).toBe(2);
  });

  test('the last money of a giver is given out once', async () => {
    const [by, others] = [await giver(2 * QUESTION_NANO - 1), await Promise.all(Array.from({ length: 12 }, () => player()))];
    await share(by, NIGHT);
    const refusals = await Promise.all(others.map((who) => refusal(who)));
    expect(refusals.filter((one) => one === 'STARTED')).toHaveLength(1);
    expect(refusals.filter((one) => one === 'TIGHT')).toHaveLength(11);
    expect(await paid(by.accountId)).toEqual({ spent: 0, reserved: QUESTION_NANO });
  });

  test('the last question of a share is asked once, whichever character and share it names', async () => {
    const [by, who] = [await giver(), await player({ alliance: ALLIANCE })];
    await share(by, NIGHT, 1);
    await share(by, ALLIANCE, 1, 'alliance');
    const alt = { ...who, characterId: await character(who.accountId, { alliance: ALLIANCE }) };
    const answers = await Promise.all(Array.from({ length: 12 }, (_, n) => ask(n % 2 ? who : alt).then(async (one) => {
      if ('id' in one) await end(one.id);
      return 'refused' in one ? one.refused : 'STARTED';
    })));
    expect(answers.filter((one) => one === 'STARTED')).toHaveLength(1);
    expect(await sql`select sum(used)::int as used from ai_used`).toEqual([{ used: 1 }]);
    expect(await refusal(who)).toBe('QUOTA');
  });

  test('whoever revokes, lowers the amount or deletes the key first is heard first', async () => {
    const by = await giver();
    await sql`insert into ai_month (payer_id, month, spent) values (${by.accountId}, date_trunc('month', now() at time zone 'utc')::date, 1)`;
    const ways: [(id: string) => Promise<unknown>, string][] = [
      [() => setShareLimit(sql, by.accountId, QUESTION_NANO), 'MONTH'],
      [(id) => revokeShare(sql, by, id), 'GONE'],
      [() => dropKey(sql, by.accountId), 'GONE'],
    ];
    for (const [way, refused] of ways) {
      const who = await player();
      const id = await share(by, who);
      let both: Promise<unknown[]> | undefined;
      await sql.begin(async (tx) => {
        await lockPayments(tx);
        const first = way(id);
        await waiting(1);
        both = Promise.all([first, refusal(who, id)]);
        await waiting(2);
      });
      expect((await both!)[1]).toBe(refused);
      await setShareLimit(sql, by.accountId, 5 * USD);
    }
  });

  test('a booking waits for the account of the giver before it holds anything that goes with it', async () => {
    const [by, who] = [await giver(), await player()];
    const id = await running(who, await share(by, who));
    let booking: Promise<void> | undefined;
    await sql.begin(async (tx) => {
      // As a deletion does.
      await tx`select from account where id = ${by.accountId} for update`;
      booking = book(sql, id, 1000);
      await waiting(1);
      for (const table of ['ai_month', 'ai_used', 'ai_question']) await tx`select from ${tx(table)} for update nowait`;
    });
    await booking;
    expect(await paid(by.accountId)).toEqual({ spent: 1000, reserved: QUESTION_NANO - 1000 });
  });

  test('a share that ends by a sale while a question of another character waits pays for nothing', async () => {
    const [by, who] = [await giver(), await player()];
    const alt = await character(who.accountId, { corporation: null });
    const id = await share(by, who);
    let asking: Promise<string> | undefined;
    await sql.begin(async (tx) => {
      await lockCharacter(tx, who.characterId, null);
      asking = refusal({ ...who, characterId: alt }, id);
      await waiting(1);
      await removeSold(tx, who.characterId, who.accountId);
    });
    expect(await asking).toBe('GONE');
    expect(await sql`select from ai_question`).toHaveLength(0);
  });

  test('deleting the key waits for a deletion of the account and does not get in its way', async () => {
    const by = await giver();
    await share(by, NIGHT);
    let drop: Promise<void> | undefined;
    await sql.begin(async (tx) => {
      await tx`select from account where id = ${by.accountId} for update`;
      await tx`select from character where id = ${by.characterId} for update`;
      drop = dropKey(sql, by.accountId, by.characterId);
      await waiting(1);
      await tx`delete from account where id = ${by.accountId}`;
    });
    await drop;
    expect(await sql`select from account where id = ${by.accountId}`).toHaveLength(0);
  });

  test('givers and players who delete their accounts while questions start, cost and end stop nobody else', async () => {
    const givers = await Promise.all(Array.from({ length: 4 }, () => giver()));
    const players = await Promise.all(Array.from({ length: 8 }, () => player()));
    for (const by of givers) await share(by, NIGHT, 1000);
    const work = players.map(async (who, n) => {
      for (let round = 0; round < 6; round++) {
        const [payer] = (await payersOf(sql, who.accountId)).slice(n % 2);
        const reserved = payer ? await ask(who, payer.id) : null;
        if (!reserved || 'refused' in reserved) continue;
        await book(sql, reserved.id, 1000);
        await end(reserved.id, round % 2 === 0);
      }
    });
    await Promise.all([...work, ...givers.slice(0, 2).map(({ accountId }) => deleteAccount(sql, accountId)), deleteAccount(sql, players[7]!.accountId)]);
    expect(await sql`select from ai_question where state = 'running'`).toHaveLength(0);
    for (const { accountId } of givers.slice(0, 2)) expect(await paid(accountId)).toEqual({ spent: 0, reserved: 0 });
    // Whose account went while it asked has left its reservation behind, and nobody else.
    const [open] = await sql<{ open: number }[]>`select sum(reserved)::bigint as open from ai_month`;
    expect(open!.open).toBeLessThanOrEqual(QUESTION_NANO);
  });
});

describe('while a question runs', () => {
  test('whoever deletes the account leaves nothing held back: the rest is spent, the giver is told, and a late answer costs nothing more', async () => {
    const [by, who] = [await giver(USD), await player()];
    await share(by, who);
    const id = await running(who);
    await book(sql, id, 1000);
    await deleteAccount(sql, who.accountId);
    expect(await paid(by.accountId)).toEqual({ spent: QUESTION_NANO, reserved: 0 });
    expect(await sql`select used, spent from ai_used`).toEqual([{ used: 1, spent: QUESTION_NANO }]);
    expect((await noticesOf(sql, by.accountId)).notices).toEqual([]);
    await book(sql, id, 5000);
    expect(await end(id)).toBe(false);
    expect(await paid(by.accountId)).toEqual({ spent: QUESTION_NANO, reserved: 0 });
    // Nothing is left for another one.
    const other = await player();
    await share(by, other);
    await running(other);
    await deleteAccount(sql, other.accountId);
    expect(await paid(by.accountId)).toEqual({ spent: 2 * QUESTION_NANO, reserved: 0 });
    expect((await noticesOf(sql, by.accountId)).notices.map(({ kind }) => kind)).toEqual(['used100']);
  });

  test('two who ask at the cost of each other can delete their accounts together', async () => {
    for (let round = 0; round < 10; round++) {
      const [one, two] = [await giver(), await giver()];
      const [first, second] = [await share(one, two), await share(two, one)];
      await running(one, second);
      await running(two, first);
      const done = await Promise.all([deleteAccount(sql, one.accountId), deleteAccount(sql, two.accountId)]);
      expect(done.map(({ deleted }) => deleted)).toEqual([true, true]);
      expect(await sql`select from ai_month`).toHaveLength(0);
    }
  });

  test('a deletion does not wait for a giver who is busy', async () => {
    const [by, who] = [await giver(USD), await player()];
    await share(by, who);
    await running(who);
    await sql.begin(async (tx) => {
      await tx`select from account where id = ${by.accountId} for update`;
      const start = Date.now();
      await deleteAccount(sql, who.accountId);
      expect(Date.now() - start).toBeLessThan(2000);
    });
    expect(await paid(by.accountId)).toEqual({ spent: QUESTION_NANO, reserved: 0 });
  });

  test('the character is sold: its cost still counts for the seller', async () => {
    const [by, who, buyer] = [await giver(), await player(), await player()];
    await share(by, NIGHT, 3);
    const id = await running(who);
    await sell(who);
    await character(buyer.accountId, { id: who.characterId, owner: 'other' });
    const theirs = await running({ ...buyer, characterId: who.characterId });
    await book(sql, id, 700);
    await end(id);
    await book(sql, theirs, 40);
    await end(theirs);
    expect(await sql`select owner_hash, used, spent from ai_used order by spent`).toEqual([{ owner_hash: 'other', used: 1, spent: 40 }, { owner_hash: 'h', used: 1, spent: 700 }]);
  });

  test('the giver sees its cost also when the character is unlinked meanwhile, and it can be given back', async () => {
    const [by, who] = [await giver(), await player()];
    const alt = await character(who.accountId);
    await sql`update account set main_character_id = ${who.characterId} where id = ${who.accountId}`;
    await share(by, NIGHT);
    const id = await running({ ...who, characterId: alt });
    await unlinkCharacter(sql, who.accountId, alt);
    await book(sql, id, 1000);
    await end(id, false);
    expect(await sql`select character_id, used, spent from ai_used`).toEqual([{ character_id: alt, used: 0, spent: 1000 }]);
  });

  test.each<[string, (by: Player, id: string) => Promise<unknown>]>([
    ['revokes', (by, id) => revokeShare(sql, by, id)],
    ['lowers the numbers', async (by, id) => void (await changeShare(sql, by, id, 1), await setShareLimit(sql, by.accountId, 1))],
    ['deletes the key', (by) => dropKey(sql, by.accountId)],
    ['deletes the account', (by) => deleteAccount(sql, by.accountId)],
  ])('the giver %s: it can be booked and ended, and there is no next one', async (how, act) => {
    const [by, who] = [await giver(), await player()];
    const id = await share(by, who);
    const question = await running(who, id);
    await act(by, id);
    await book(sql, question, 1234);
    expect(await end(question)).toBe(true);
    expect((await sql`select state, spent from ai_question where id = ${question}`)[0]).toEqual({ state: 'done', spent: 1234 });
    expect(await paid(by.accountId)).toEqual({ spent: how === 'deletes the account' ? 0 : 1234, reserved: 0 });
    expect(await refusal(who, id)).toBe(how === 'lowers the numbers' ? 'QUOTA' : 'GONE');
  });
});

describe('who belongs to a corporation or alliance', () => {
  test('any character of the account is enough, and a corporation of the game or an unknown one never', async () => {
    const [by, who] = [await giver(), await player({ corporation: NPC })];
    await share(by, NPC);
    await share(by, EARLY);
    expect(await refusal(who)).toBe('NONE');
    await character(who.accountId, { corporation: EARLY });
    expect(await refusal(who)).toBe('STARTED');
    expect(calls()).toBe(0);
  });

  test('whoever has left is asked about once, and has no right any more', async () => {
    const [by, who] = [await giver(), await player()];
    const id = await share(by, NIGHT);
    await asked(who, id);
    eve.move(who.characterId, 98000003);
    await older(who, '61 minutes');
    expect(await refusal(who, id)).toBe('GONE');
    expect(calls()).toBe(1);
    expect(await refusal(who)).toBe('NONE');
  });

  test('without an answer of EVE the last one counts for 3 hours, then nobody pays until EVE answers', async () => {
    const [by, who] = [await giver(), await player()];
    const id = await share(by, NIGHT);
    const quiet = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    eve.answers.set(AFFILIATION, { status: 500 });
    try {
      await older(who, '2 hours 50 minutes');
      await asked(who, id);
      await older(who, '11 minutes');
      expect(await refusal(who, id)).toBe('UNCONFIRMED');
      expect(await refusal(who)).toBe('UNCONFIRMED');
    } finally {
      eve.answers.delete(AFFILIATION);
      quiet.mockRestore();
      warn.mockRestore();
    }
  });

  test('an old answer is asked for once more, and then counts', async () => {
    const [by, who] = [await giver(), await player()];
    const id = await share(by, NIGHT);
    await older(who, '20 hours');
    expect(await payersOf(sql, who.accountId)).toMatchObject([{ id, confirmed: false }]);
    expect(await refusal(who, id)).toBe('STARTED');
    expect(calls()).toBe(1);
  });

  test('a character whose owner EVE has not confirmed gives no right, except where it was meant itself', async () => {
    const [by, who] = [await giver(), await player()];
    const id = await share(by, NIGHT);
    await sql`update character set owner_confirmed_at = now() - interval '25 hours' where id = ${who.characterId}`;
    expect(await refusal(who, id)).toBe('UNCONFIRMED');
    expect(await refusal(who, await share(by, who))).toBe('STARTED');
  });

  test('EVE is asked only when somebody shares with a group and what it said is too old, and a page does not wait for it', async () => {
    const [by, who, late] = [await giver(), await player(), await player()];
    await older(who, '5 hours');
    const person = await share(by, who);
    await refreshPayers(sql, who.accountId);
    expect(calls(), 'only a share for a person').toBe(0);
    await revokeShare(sql, by, person);
    const [unpaid] = await sql<{ id: string }[]>`insert into ai_share (giver_id, kind, eve_id, name) values (${late.accountId}, 'corporation', ${NIGHT}, 'N') returning id`;
    await refreshPayers(sql, who.accountId);
    expect(calls(), 'a giver without a key').toBe(0);
    await sql`delete from ai_share where id = ${unpaid!.id}`;
    await share(by, NIGHT);
    await refreshPayers(sql, late.accountId);
    expect(calls(), 'known for less than an hour').toBe(0);
    await sql.begin(async (tx) => {
      // What EVE says cannot be stored, as long as this holds the character.
      await tx`select from character where id = ${who.characterId} for update`;
      const began = performance.now();
      await refreshPayers(sql, who.accountId, null, 300);
      expect(performance.now() - began).toBeLessThan(2000);
    });
    await expect.poll(calls).toBe(1);
  });

  test('EVE is not asked for a question with the own key', async () => {
    const [by, who] = [await giver(), await player()];
    await share(by, NIGHT);
    await addKey(who.accountId);
    await older(who, '5 hours');
    await asked(who);
    expect(calls()).toBe(0);
  });

  test('a person keeps the share in another account, and a sold character loses it', async () => {
    const [by, who, other] = [await giver(), await player(), await player()];
    const id = await share(by, who);
    await sql`update character set account_id = ${other.accountId} where id = ${who.characterId}`;
    expect([await refusal(who, id), await refusal(other, id)]).toEqual(['GONE', 'STARTED']);
    await sql.begin(async (tx) => {
      await lockCharacter(tx, who.characterId, null);
      await removeSold(tx, who.characterId, other.accountId);
    });
    const buyer = await player({ id: who.characterId });
    expect(await refusal(buyer, id)).toBe('GONE');
    expect(await sql`select kind, why from ai_share_log where share_id = ${id} order by id`).toEqual([{ kind: 'granted', why: null }, { kind: 'ended', why: 'sold' }]);
  });
});

describe('a share for a character is for its player', () => {
  const again = (who: Player, owner?: string) => player({ id: who.characterId, corporation: null, owner });

  test.each<[string, (who: Player) => Promise<unknown>]>([
    ['the account was deleted', ({ accountId }) => deleteAccount(sql, accountId)],
    ['the character was unlinked', async ({ accountId, characterId }) => {
      await sql`update account set main_character_id = ${await character(accountId)} where id = ${accountId}`;
      await unlinkCharacter(sql, accountId, characterId);
    }],
  ])('%s: whoever buys it gets nothing, and the player who comes back keeps it', async (_, leave) => {
    const [by, who] = [await giver(), await player()];
    const id = await share(by, who);
    await leave(who);
    const back = await again(who);
    expect(await refusal(back, id)).toBe('STARTED');
    await deleteAccount(sql, back.accountId);
    const buyer = await again(who, 'other');
    expect([await refusal(buyer, id), await refusal(buyer)]).toEqual(['GONE', 'NONE']);
    expect(await whys()).toEqual(['sold']);
    // Nothing of the player is kept longer than the share.
    expect(await sql`select owner_hash from ai_share`).toEqual([{ owner_hash: null }]);
  });

  test('that Fitsune does not know yet: it is for the first who logs in with it', async () => {
    const by = await giver();
    const id = await grantShare(sql, by, { kind: 'character', eveId: ++last, name: 'New' });
    const who = await player({ id: last, corporation: null });
    expect(await payersOf(sql, who.accountId)).toMatchObject([id]);
    await deleteAccount(sql, who.accountId);
    expect(await refusal(await again(who, 'other'))).toBe('NONE');
    expect(await whys()).toEqual(['sold']);
  });

  test('another owner is refused by the share itself, not only when the character comes', async () => {
    const [by, who] = [await giver(), await player()];
    const id = await share(by, who);
    await sql`update character set owner_hash = 'other' where id = ${who.characterId}`;
    expect(await refusal(who, id)).toBe('GONE');
  });

  test('sharing waits for the login that brings the character', async () => {
    const [by, account] = [await giver(), await player()];
    const id = ++last;
    let granting: Promise<string> | undefined;
    await sql.begin(async (tx) => {
      await lockCharacter(tx, id, null);
      await tx`insert into character (id, account_id, name, owner_hash) values (${id}, ${account.accountId}, 'P', 'h')`;
      await characterCame(tx, id);
      granting = share(by, { ...account, characterId: id });
      await waiting(1);
    });
    const granted = await granting;
    expect(await payersOf(sql, account.accountId)).toMatchObject([{ id: granted }]);
  });
});

describe('giving', () => {
  test('every grant, change and end is written down with who and why', async () => {
    const by = await giver();
    const id = await share(by, NIGHT, 5);
    expect(await grantShare(sql, by, { kind: 'corporation', eveId: NIGHT, name: 'Night' })).toBe('EXISTS');
    expect(await changeShare(sql, by, id, 7)).toBe('CHANGED');
    expect([await revokeShare(sql, by, id), await revokeShare(sql, by, id), await changeShare(sql, by, id, 8)]).toEqual(['REVOKED', 'GONE', 'GONE']);
    expect(await sql`select kind, why, per_month, actor_id from ai_share_log where share_id = ${id} order by id`).toEqual([
      { kind: 'granted', why: null, per_month: 5, actor_id: by.characterId },
      { kind: 'changed', why: null, per_month: 7, actor_id: by.characterId },
      { kind: 'ended', why: 'revoked', per_month: null, actor_id: by.characterId },
    ]);
    // It can be given again, as a new one.
    expect(await share(by, NIGHT)).not.toBe(id);
  });

  test('nobody gives, changes or ends what is of somebody else', async () => {
    const [owner, by, other] = [await operator(), await giver(), await giver()];
    const [mine, operators] = [await share(by, NIGHT), await share(owner, NIGHT)];
    for (const [who, id] of [[other, mine], [other, operators], [{ ...other, operator: true }, operators], [{ ...owner, operator: false }, operators], [owner, mine]] as const) {
      expect([await changeShare(sql, who, id, 1000), await revokeShare(sql, who, id)]).toEqual(['GONE', 'GONE']);
    }
    expect(await grantShare(sql, { ...other, operator: true }, { kind: 'corporation', eveId: EARLY, name: 'E' })).toBe('GONE');
    expect(await sql`select per_month, ended_at from ai_share`).toEqual([{ per_month: 10, ended_at: null }, { per_month: 10, ended_at: null }]);
  });

  test('without a key or an amount nothing is shared, and there is an end to it', async () => {
    const who = await player();
    const night = { kind: 'corporation', eveId: NIGHT, name: 'Night' } as const;
    expect([await setShareLimit(sql, who.accountId, USD), await grantShare(sql, who, night)]).toEqual(['NO_KEY', 'NO_LIMIT']);
    await addKey(who.accountId);
    expect(await grantShare(sql, who, night)).toBe('NO_LIMIT');
    expect([await setShareLimit(sql, who.accountId, QUESTION_NANO - 1), await grantShare(sql, who, night)]).toEqual(['LOW', 'NO_LIMIT']);
    expect(await setShareLimit(sql, who.accountId, QUESTION_NANO)).toBe('SET');
    for (const nano of [0, -1, 0.5, NaN, 1000 * USD + 1]) await expect(setShareLimit(sql, who.accountId, nano), String(nano)).rejects.toThrow();
    for (const perMonth of [0, 1001, 1.5]) await expect(grantShare(sql, who, { ...night, perMonth })).rejects.toThrow();
    await sql`insert into ai_share (giver_id, kind, eve_id, name) select ${who.accountId}, 'character', n, 'P' from generate_series(1, ${MAX_SHARES}::int) n`;
    expect(await grantShare(sql, who, night)).toBe('FULL');
  });

  test('the shares end with the key, also after 90 days, and a new key does not bring them back', async () => {
    const [first, second, who] = [await giver(), await giver(), await player()];
    const [one, two] = [await share(first, who), await share(second, who)];
    await dropKey(sql, first.accountId, first.characterId);
    await sql`update account set last_visit_at = now() - interval '91 days' where id = ${second.accountId}`;
    expect(await cleanUp(sql)).toMatchObject({ ownKeys: 1, failed: 0 });
    for (const by of [first, second]) {
      await addKey(by.accountId);
      await setShareLimit(sql, by.accountId, USD);
    }
    expect([await refusal(who), await refusal(who, one), await refusal(who, two)]).toEqual(['NONE', 'GONE', 'GONE']);
    expect(await sql`select why, actor_id from ai_share_log where kind = 'ended' order by id`).toEqual([{ why: 'key', actor_id: first.characterId }, { why: 'key', actor_id: null }]);
    await cleanUp(sql, new Date(Date.now() + 360 * 86_400_000), { skipAccounts: true });
    expect(await sql`select from ai_share`).toHaveLength(2);
    await cleanUp(sql, new Date(Date.now() + 370 * 86_400_000), { skipAccounts: true });
    expect(await sql`select from ai_share`).toHaveLength(0);
  });

  test('the shares of the operator end with the account of the owner, those of a player go with it', async () => {
    const [owner, by, who] = [await operator(), await giver(), await player()];
    const id = await share(owner, who);
    await share(by, who);
    await deleteAccount(sql, by.accountId);
    expect(await sql`select id from ai_share`).toEqual([{ id }]);
    await deleteAccount(sql, owner.accountId);
    expect(await sql`select why from ai_share_log where kind = 'ended'`).toEqual([{ why: 'account' }]);
    await operator();
    expect(await refusal(who, id)).toBe('GONE');
  });
});

test('a question counts for the member that has asked, and for a member when another character has asked', async () => {
  const [by, who] = [await giver(), await player({ corporation: EARLY })];
  const members = [await character(who.accountId), await character(who.accountId)];
  await share(by, NIGHT);
  for (const characterId of [members[1]!, who.characterId]) await asked({ ...who, characterId });
  expect(await sql`select character_id, used from ai_used order by character_id`).toEqual(members.map((character_id) => ({ character_id, used: 1 })));
});

test('a member whose corporation is not stored yet can ask at once, although its affiliation is new', async () => {
  const [by, who] = [await giver(), await player()];
  await share(by, NIGHT);
  await sql`delete from eve_group where eve_id = ${NIGHT}`;
  await refreshPayers(sql, who.accountId);
  expect(await payersOf(sql, who.accountId)).toMatchObject([{ payerId: by.accountId, confirmed: true }]);
  expect(await refusal(who)).toBe('STARTED');
});
