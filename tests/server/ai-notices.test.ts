// What a player is told about shares and the own key: whom, what, how often, and what nobody may learn from it.
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { ADVISOR_TEXTS } from '../../src/lib/advisor/texts.ts';
import { deleteAccount, exportAccount } from '../../src/lib/server/account.ts';
import { book, finish, QUESTION_NANO, reserve, sweepQuestions } from '../../src/lib/server/advisor/budget.ts';
import { giveConsent } from '../../src/lib/server/advisor/consent.ts';
import { dropKey } from '../../src/lib/server/advisor/key.ts';
import { noteRefused, noticesOf, unreadOf } from '../../src/lib/server/advisor/notices.ts';
import { changeShare, characterCame, grantShare, revokeShare, setShareLimit, type Giver } from '../../src/lib/server/advisor/shares.ts';
import { unlinkCharacter } from '../../src/lib/server/auth/characters.ts';
import { lockCharacter, removeSold } from '../../src/lib/server/auth/ownership.ts';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import { getConfig } from '../../src/lib/server/config.ts';
import { connect, type Sql } from '../../src/lib/server/db.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { OWNER } from './ai-payers.ts';
import { testDatabase, type TestDatabase } from './database.ts';

const USD = 1_000_000_000;
const [NIGHT, EARLY, NPC, ALLIANCE] = [98000001, 98000002, 1000001, 99000001];
let [eve, database, sql, worker]: [FakeEve, TestDatabase, Sql, Sql] = [] as never;
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  ({ sql } = database);
  // Another process.
  worker = connect(database.url);
  const env = {
    ORIGIN: 'http://127.0.0.1:1', DATABASE_URL: database.url, EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, AI_URL: 'http://127.0.0.1:1', ANTHROPIC_API_KEY: 'sk-ant-operator', AI_MONTHLY_USD: '20', OWNER_CHARACTER_ID: String(OWNER),
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await worker?.end();
  await database?.drop();
  await eve?.stop();
});
beforeEach(async () => {
  for (const table of ['account', 'ai_month', 'ai_used', 'ai_share', 'ai_owner', 'eve_group']) await sql`delete from ${sql(table)}`;
  await sql`insert into eve_group (kind, eve_id, name, ticker, ceo_id, checked_at) values
    ('corporation', ${NIGHT}, 'Night', 'N', 90000001, now()), ('corporation', ${EARLY}, 'Early', 'E', 90000004, now()), ('corporation', ${NPC}, 'School', 'S', 3000001, now()), ('alliance', ${ALLIANCE}, 'All', 'A', null, now())`;
  Object.assign(getConfig().ai, { key: 'sk-ant-operator', monthlyNano: 20 * USD, owner: OWNER });
});

let last = 95500000;
async function character(accountId: string, { id = ++last, corporation = null as number | null, alliance = null as number | null, owner = 'h' } = {}): Promise<number> {
  await sql`insert into character (id, account_id, name, owner_hash, corporation_id, alliance_id, corporation_since, affiliation_checked_at, owner_confirmed_at)
    values (${id}, ${accountId}, ${`P${id}`}, ${owner}, ${corporation}, ${alliance}, now() - interval '30 days', now(), now())`;
  if (!eve.characters.some((one) => one.id === id)) eve.characters.push({ ...eve.characters[0]!, id, name: `P${id}`, owner: `owner-${id}`, corporation: corporation ?? NPC });
  await sql.begin((tx) => characterCame(tx, id));
  return id;
}
async function player(more: Parameters<typeof character>[1] = {}): Promise<Giver> {
  const [row] = await sql<{ id: string }[]>`insert into account default values returning id`;
  await giveConsent(sql, row!.id, 'anthropic');
  const characterId = await character(row!.id, more);
  await sql`update account set main_character_id = ${characterId} where id = ${row!.id}`;
  return { accountId: row!.id, characterId, operator: false };
}
const addKey = (accountId: string) => sql`insert into ai_key (account_id, ciphertext, key_id, last4) values (${accountId}, '\\x00', 'k1', 'test')`;
async function giver(nano = 5 * USD): Promise<Giver> {
  const one = await player();
  await addKey(one.accountId);
  await setShareLimit(sql, one.accountId, nano);
  return one;
}
const operator = async (): Promise<Giver> => ({ ...(await player({ id: OWNER })), operator: true });
async function share(by: Giver, target: number | Giver, perMonth = 10): Promise<string> {
  const kind = typeof target === 'object' ? 'character' : target === ALLIANCE ? 'alliance' : 'corporation';
  const granted = await grantShare(sql, by, { kind, eveId: typeof target === 'number' ? target : target.characterId, name: `N${typeof target === 'number' ? target : target.characterId}`, perMonth });
  if (typeof granted === 'string') throw new Error(granted);
  return granted.id;
}
async function running(who: Giver, payer: string | null = null): Promise<string> {
  const reserved = await reserve(sql, { accountId: who.accountId, characterId: who.characterId, text: 'SecretQuestion', pilotId: null, fitId: null, payer });
  if ('refused' in reserved) throw new Error(`Refused: ${reserved.refused}`);
  return reserved.id;
}
/** A question that has cost this. */
async function cost(who: Giver, nano: number): Promise<void> {
  const id = await running(who);
  await book(sql, id, nano);
  await finish(sql, id, { state: 'done', counts: true, result: null });
  await sql`update ai_question set created_at = created_at - interval '2 hours'`;
}
/** What the account sees at a visit, the oldest first: `kind why perMonth`. */
const told = async ({ accountId }: Giver) =>
  (await noticesOf(sql, accountId)).notices.toReversed().map(({ kind, why, perMonth }) => [kind, why, perMonth].filter((one) => one !== null).join(' ')).sort();
/** Visits, says what is new, and reads it. */
async function visit(who: Giver) {
  const seen = (await noticesOf(sql, who.accountId)).notices.filter(({ read }) => !read);
  await sql`update ai_notice set read_at = now() where account_id = ${who.accountId}`;
  return seen.map(({ kind, why, perMonth }) => [kind, why, perMonth].filter((one) => one !== null).join(' ')).sort();
}
const texts = async ({ accountId }: Giver) => (await noticesOf(sql, accountId)).notices.map(ADVISOR_TEXTS.notices.text);
const sell = ({ characterId, accountId }: Giver) => sql.begin(async (tx) => {
  await lockCharacter(tx, characterId, null);
  await removeSold(tx, characterId, accountId);
});

/** Runs `work` while something else has locked the account, for example an unlinking that waits for EVE. */
const holding = ({ accountId }: Giver, work: () => Promise<unknown>) => worker.begin(async (tx) => {
  await tx`select from account where id = ${accountId} for update`;
  await work();
});

describe('whoever gets a share', () => {
  test('is told once that it is granted, changed and revoked, with the names of the two characters', async () => {
    const [by, who, stranger] = [await giver(), await player(), await player()];
    const id = await share(by, who, 5);
    expect([await visit(who), await visit(who)]).toEqual([['granted 5'], []]);
    await changeShare(sql, by, id, 7);
    await changeShare(sql, by, id, 3);
    expect([await visit(who), await visit(who)]).toEqual([['changed 3'], []]);
    await revokeShare(sql, by, id);
    expect([await visit(who), await visit(who)]).toEqual([['ended revoked'], []]);
    for (const text of await texts(who)) {
      expect(text).toContain(`P${by.characterId}`);
      expect(text).toContain(`Charakter N${who.characterId}`);
    }
    expect([await told(stranger), await told(by)]).toEqual([[], []]);
  });

  test('of a corporation or alliance is told at the visit, also when it joins later, and nothing is written before', async () => {
    const [by, member, ally, late] = [await giver(), await player({ corporation: NIGHT }), await player({ corporation: EARLY, alliance: ALLIANCE }), await player({ corporation: EARLY })];
    await share(by, NIGHT, 5);
    await share(by, ALLIANCE, 2);
    expect(await sql`select from ai_notice`).toHaveLength(0);
    expect(await sql`select from ai_reached`).toHaveLength(0);
    expect([await visit(member), await visit(ally), await visit(late)]).toEqual([['granted 5'], ['granted 2'], []]);
    await sql`update character set corporation_id = ${NIGHT} where id = ${late.characterId}`;
    expect([await visit(late), await visit(late)]).toEqual([['granted 5'], []]);
  });

  test('that leaves the corporation is told so, and again when it comes back', async () => {
    const [by, who] = [await giver(), await player({ corporation: NIGHT })];
    await share(by, NIGHT, 5);
    await visit(who);
    await sql`update character set corporation_id = ${EARLY} where id = ${who.characterId}`;
    expect([await visit(who), await visit(who)]).toEqual([['ended left'], []]);
    await sql`update character set corporation_id = ${NIGHT} where id = ${who.characterId}`;
    expect(await visit(who)).toEqual(['granted 5']);
  });

  test('is told nothing by an old answer of EVE, neither that a share is there nor that it has gone', async () => {
    const [by, known, unknown] = [await giver(), await player({ corporation: NIGHT }), await player({ corporation: NIGHT })];
    await share(by, NIGHT);
    await visit(known);
    await sql`update character set affiliation_checked_at = now() - interval '5 hours', owner_confirmed_at = now() - interval '26 hours'`;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    eve.answers.set('POST /characters/affiliation', { status: 500 });
    try {
      expect([await visit(known), await visit(unknown)]).toEqual([[], []]);
    } finally {
      eve.answers.delete('POST /characters/affiliation');
      vi.restoreAllMocks();
    }
  });

  test('twice from one giver is told only what changes: the closest share counts, and one that goes on is no end', async () => {
    const [by, who] = [await giver(), await player({ corporation: NIGHT })];
    await share(by, NIGHT, 5);
    expect(await visit(who)).toEqual(['granted 5']);
    const same = await share(by, who, 5);
    expect(await visit(who)).toEqual([]);
    await changeShare(sql, by, same, 2);
    expect(await visit(who)).toEqual(['changed 2']);
    await revokeShare(sql, by, same);
    expect([await visit(who), await visit(who)]).toEqual([['changed 5'], []]);
  });

  test('is told of each giver on its own', async () => {
    const [one, two, who] = [await giver(), await giver(), await player()];
    await share(one, who, 1);
    const second = await share(two, who, 2);
    expect(await visit(who)).toEqual(['granted 1', 'granted 2']);
    await revokeShare(sql, two, second);
    expect(await visit(who)).toEqual(['ended revoked']);
  });

  test('comes back after a revoke: a new share is a new notice, also when nobody has looked meanwhile', async () => {
    const [by, who] = [await giver(), await player()];
    const id = await share(by, who);
    await visit(who);
    await revokeShare(sql, by, id);
    const again = await share(by, who);
    expect(await visit(who)).toEqual(['ended revoked', 'granted 10']);
    await revokeShare(sql, by, again);
    await share(by, who);
    await visit(who);
    // What came and went between two visits was never there.
    const other = await player();
    await revokeShare(sql, by, await share(by, other));
    expect(await visit(other)).toEqual([]);
  });

  test.each<[string, (by: Giver) => Promise<unknown>]>([
    ['the key', ({ accountId, characterId }) => dropKey(sql, accountId, characterId)],
    ['the account', ({ accountId }) => deleteAccount(sql, accountId)],
    ['nothing, but has been away for 90 days', async ({ accountId }) => {
      await sql`update account set last_visit_at = now() - interval '91 days' where id = ${accountId}`;
      await cleanUp(sql);
    }],
  ])('is told when the giver deletes %s, in the same words, before anything is gone', async (_, act) => {
    const [by, who, member, never] = [await giver(), await player({ corporation: NIGHT }), await player({ corporation: NIGHT }), await player({ corporation: NIGHT })];
    await share(by, who, 3);
    await share(by, NIGHT);
    await visit(who);
    await visit(member);
    await act(by);
    // Written already, without a visit.
    expect(await sql`select why, giver_name from ai_notice where kind = 'ended'`).toEqual([{ why: 'gone', giver_name: `P${by.characterId}` }, { why: 'gone', giver_name: `P${by.characterId}` }]);
    expect([await visit(who), await visit(member), await visit(never)]).toEqual([['ended gone'], ['ended gone'], []]);
    expect((await texts(who)).join()).toContain('Den Schlüssel dafür gibt es nicht mehr');
  });

  test('of the operator is told when the owner is gone, and not while its key only rests', async () => {
    const [owner, who] = [await operator(), await player()];
    await share(owner, who);
    expect(await visit(who)).toEqual(['granted 10']);
    getConfig().ai.key = null;
    expect(await visit(who)).toEqual([]);
    getConfig().ai.key = 'sk-ant-operator';
    expect(await visit(who)).toEqual([]);
    await deleteAccount(sql, owner.accountId);
    expect(await visit(who)).toEqual(['ended gone']);
  });
});

describe('nobody learns more than before', () => {
  test('a sold character: its old account is told, the buyer nothing of it', async () => {
    const [by, who, buyer] = [await giver(), await player(), await player()];
    await share(by, who);
    await visit(who);
    await sell(who);
    await character(buyer.accountId, { id: who.characterId, owner: 'other' });
    expect([await visit(who), await visit(buyer), await visit(by)]).toEqual([['ended sold'], [], []]);
    expect(JSON.stringify(await sql`select * from ai_reached`)).toBe('[]');
  });

  test('a character that is unlinked and sold then: the buyer is told nothing either', async () => {
    const [by, who, buyer] = [await giver(), await player(), await player()];
    const alt = await character(who.accountId);
    await share(by, { ...who, characterId: alt });
    await visit(who);
    await unlinkCharacter(sql, who.accountId, alt);
    expect(await visit(who)).toEqual(['ended left']);
    await character(buyer.accountId, { id: alt, owner: 'other' });
    expect([await visit(who), await visit(buyer)]).toEqual([[], []]);
  });

  test('two characters of one giver: only the one that was told first is ever named, whatever goes and comes', async () => {
    const [by, who] = [await giver(), await player({ corporation: NIGHT })];
    const alt = { ...by, characterId: await character(by.accountId) };
    const first = await share(by, NIGHT, 5);
    expect(await visit(who)).toEqual(['granted 5']);
    const second = await share(alt, who, 3);
    expect(await visit(who)).toEqual(['changed 3']);
    await changeShare(sql, alt, second, 4);
    expect(await visit(who)).toEqual(['changed 4']);
    await revokeShare(sql, alt, second);
    expect([await visit(who), await visit(who)]).toEqual([['changed 5'], []]);
    // The same number: nothing has changed for the one who asks.
    const same = await share(alt, who, 5);
    expect(await visit(who)).toEqual([]);
    await revokeShare(sql, by, first);
    expect(await visit(who)).toEqual([]);
    expect(await texts(who)).toContain('Für dich gilt jetzt eine andere Freigabe: 4 Fragen im Monat, für Charakter N' + who.characterId + '.');
    await revokeShare(sql, alt, same);
    expect(await visit(who)).toEqual(['ended revoked']);
    const { aiNotices } = JSON.parse(await new Response(await exportAccount(sql, who.accountId)).text());
    expect(JSON.stringify([aiNotices, await texts(who)])).not.toContain(`P${alt.characterId}`);
    expect((await texts(who)).filter((text) => text.includes(`P${by.characterId}`))).toHaveLength(2);
  });

  test.each(['sells its character', 'comes with another owner'])('that the operator %s is not told to those who had a share, also when they were busy', async (how) => {
    const [owner, member, busy, target] = [await operator(), await player({ corporation: NIGHT }), await player({ corporation: NIGHT }), await player()];
    await share(owner, NIGHT);
    await share(owner, target);
    for (const who of [member, busy, target]) await visit(who);
    await holding(busy, async () => {
      if (how === 'sells its character') return sell(owner);
      await unlinkCharacter(sql, owner.accountId, OWNER);
      await sql`delete from character where id = ${OWNER}`;
      await character((await player()).accountId, { id: OWNER, owner: 'other' });
    });
    for (const who of [member, busy, target]) expect(await visit(who)).toEqual(['ended gone']);
    expect(await sql`select distinct why from ai_share_log where kind = 'ended'`).toEqual([{ why: 'sold' }]);
  });

  test('the old player does not learn when the buyer of an unlinked character comes to Fitsune', async () => {
    const [by, who, buyer] = [await giver(), await player(), await player()];
    const alt = await character(who.accountId);
    await share(by, { ...who, characterId: alt });
    await visit(who);
    await unlinkCharacter(sql, who.accountId, alt);
    await character(buyer.accountId, { id: alt, owner: 'other' });
    expect(await sql`select from ai_notice where kind = 'ended'`).toHaveLength(0);
    expect([await visit(who), await visit(buyer)]).toEqual([['ended left'], []]);
  });

  test('neither a page nor the export holds an account of others, a key or a question, and another account has none of it', async () => {
    const [by, who, stranger] = [await giver(1.2 * USD), await player(), await player()];
    await share(by, who);
    await visit(who);
    await cost(who, 400_000_000);
    await cost(who, 400_000_000);
    await noteRefused(sql, by.accountId, (await sql`select stored_at::text as at from ai_key`)[0]!.at as string);
    const all = [];
    for (const { accountId } of [by, who]) {
      const { aiReached, aiNotices } = JSON.parse(await new Response(await exportAccount(sql, accountId)).text());
      expect(aiNotices.length).toBeGreaterThan(0);
      all.push(JSON.stringify([await noticesOf(sql, accountId), aiReached, aiNotices, await texts({ accountId } as Giver)]));
    }
    for (const secret of [by.accountId, who.accountId, 'sk-ant', 'test', 'SecretQuestion', 'key_mark', 'keyMark']) expect(all.join(), secret).not.toContain(secret);
    expect(await noticesOf(sql, stranger.accountId)).toEqual({ unread: 0, notices: [] });
    // They go with the account.
    await deleteAccount(sql, who.accountId);
    expect(await sql`select from ai_notice where account_id = ${who.accountId}`).toHaveLength(0);
    expect(await sql`select from ai_reached`).toHaveLength(0);
  });
});

describe('the giver', () => {
  test('is told at 80 % and when nothing more can be asked, each once in a month, by what is booked and not by what is held back', async () => {
    const [by, who] = [await giver(), await player()];
    await share(by, who);
    const id = await running(who);
    await sql`update ai_month set spent = 3490000000`;
    await book(sql, id, 500_000_000);
    expect(await told(by), '3.99 of 5').toEqual([]);
    await finish(sql, id, { state: 'done', counts: true, result: null });
    await cost(who, 10_000_000);
    await cost(who, 10_000_000);
    expect(await told(by)).toEqual(['used80']);
    await cost(who, 490_000_000);
    expect(await told(by), '4.50 of 5 is enough for one more').toEqual(['used80']);
    await cost(who, 1);
    expect(await told(by)).toEqual(['used100', 'used80']);
    expect((await texts(by)).join()).toContain('reicht für keine Frage mehr');
    // Another month begins anew.
    await sql`update ai_notice set month = '2026-01-01'`;
    await sql`update ai_month set spent = 0, reserved = 0`;
    await sql`update ai_month set spent = 4000000000 - 1`;
    await cost(who, 1);
    expect((await told(by)).filter((one) => one === 'used80')).toHaveLength(2);
    expect(await visit(who)).toEqual(['granted 10']);
  });

  test('is told anew after the amount was raised, and the old notice goes', async () => {
    const [by, who] = [await giver(USD), await player()];
    await share(by, who);
    await cost(who, 300_000_000);
    await cost(who, 300_000_000);
    expect(await texts(by)).toEqual([expect.stringMatching(/reicht für keine Frage mehr\. Dafür müssen noch 0,50 US-Dollar übrig sein\.$/)]);
    await setShareLimit(sql, by.accountId, USD);
    expect(await told(by), 'the same amount').toEqual(['used100']);
    await setShareLimit(sql, by.accountId, 1.1 * USD - 1);
    expect(await told(by), 'still not enough for a question').toEqual(['used100']);
    await setShareLimit(sql, by.accountId, 1.1 * USD);
    expect(await told(by), 'just enough').toEqual([]);
    await setShareLimit(sql, by.accountId, 1.2 * USD);
    expect(await told(by)).toEqual([]);
    await cost(who, 200_000_000);
    expect(await told(by)).toEqual(['used100']);
  });

  test('is told of a question that has hung, and not of the own ones', async () => {
    const [by, who] = [await giver(QUESTION_NANO), await player()];
    await share(by, who);
    const own = await running(by);
    await book(sql, own, 400_000_000);
    expect(await told(by)).toEqual([]);
    const id = await running(who);
    await sql`update ai_question set created_at = created_at - interval '11 minutes' where id = ${id}`;
    await Promise.all([sweepQuestions(sql), sweepQuestions(worker)]);
    expect(await told(by)).toEqual(['used100']);
  });

  test('of the operator is the owner, and without one nobody is told', async () => {
    const [owner, who] = [await operator(), await player()];
    await share(owner, who);
    getConfig().ai.monthlyNano = USD;
    await cost(who, 400_000_000);
    await cost(who, 200_000_000);
    expect(await told(owner)).toEqual(['used100']);
    await noteRefused(sql, null, null);
    await noteRefused(worker, null, null);
    expect(await told(owner)).toEqual(['refused', 'used100']);
    getConfig().ai.key = 'sk-ant-another';
    await noteRefused(sql, null, null);
    expect(await told(owner)).toEqual(['refused', 'refused', 'used100']);
    getConfig().ai.owner = null;
    await noteRefused(sql, null, null);
    expect(await sql`select from ai_notice where operator and kind = 'refused'`).toHaveLength(2);
  });

  test('is told of a refused key once until it is replaced, also by two processes, and never of one that is gone', async () => {
    const by = await giver();
    const at = async () => (await sql`select stored_at::text as at from ai_key`)[0]!.at as string;
    const first = await at();
    await Promise.all(Array.from({ length: 8 }, (_, n) => noteRefused(n % 2 ? sql : worker, by.accountId, first)));
    expect(await told(by)).toEqual(['refused']);
    await sql`update ai_key set stored_at = now()`;
    await noteRefused(sql, by.accountId, first);
    expect(await told(by)).toEqual(['refused']);
    await noteRefused(sql, by.accountId, await at());
    expect(await told(by)).toEqual(['refused', 'refused']);
  });

  test('is told of an empty account at the provider once in a month', async () => {
    const by = await giver();
    const at = (await sql`select stored_at::text as at from ai_key`)[0]!.at as string;
    await Promise.all(Array.from({ length: 6 }, (_, n) => noteRefused(n % 2 ? sql : worker, by.accountId, at, 'empty')));
    expect(await told(by)).toEqual(['empty']);
    await sql`update ai_notice set key_mark = replace(key_mark, to_char(now() at time zone 'utc', 'YYYY-MM'), '2020-01')`;
    await noteRefused(sql, by.accountId, at, 'empty');
    expect(await told(by)).toEqual(['empty', 'empty']);
  });
});

describe('a notice is never more important than what it is about', () => {
  test('a member whose account is locked holds up neither the revoke nor the key, and is told at the next visit', async () => {
    const [by, other, member, busy] = [await giver(), await giver(), await player({ corporation: NIGHT }), await player({ corporation: NIGHT })];
    const id = await share(by, NIGHT);
    await share(other, NIGHT, 3);
    for (const who of [member, busy]) await visit(who);
    await holding(busy, async () => {
      const start = Date.now();
      await revokeShare(sql, by, id);
      await dropKey(sql, other.accountId);
      expect(Date.now() - start).toBeLessThan(2000);
      expect(await visit(member)).toEqual(['ended gone', 'ended revoked']);
    });
    expect([await visit(busy), await visit(busy)]).toEqual([['ended gone', 'ended revoked'], []]);
  });

  test('a deletion that waits holds up no other payment', async () => {
    const [by, who, leaving] = [await giver(), await player(), await giver()];
    const id = await share(by, who);
    let deletion: Promise<unknown> | undefined;
    await holding(leaving, async () => {
      deletion = deleteAccount(sql, leaving.accountId);
      await new Promise((resolve) => setTimeout(resolve, 200));
      const start = Date.now();
      expect(await changeShare(sql, by, id, 7)).toBe('CHANGED');
      expect(Date.now() - start).toBeLessThan(1000);
    });
    await deletion;
  });

  test('when it cannot be written, money is booked, shares end, and pages and questions go on', async () => {
    const [by, who] = [await giver(), await player()];
    const id = await share(by, who);
    await visit(who);
    const lines: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((line: string) => void lines.push(line));
    vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line));
    await sql.unsafe(`create function no_notice() returns trigger language plpgsql as $$ begin raise exception 'no'; end $$;
      create trigger no_notice before insert on ai_notice for each row execute function no_notice()`);
    try {
      const question = await running(who);
      await sql`update ai_month set spent = 4000000000`;
      await book(sql, question, 100_000_000);
      expect(await sql`select spent from ai_month`).toEqual([{ spent: 4_100_000_000 }]);
      await sql`update ai_question set created_at = created_at - interval '11 minutes'`;
      expect(await sweepQuestions(sql)).toBe(1);
      expect(await revokeShare(sql, by, id)).toBe('REVOKED');
      expect(await noticesOf(sql, who.accountId)).toMatchObject({ unread: 0, notices: [{ kind: 'granted' }] });
      expect(lines.join()).toContain('P0001');
      expect(lines.join()).not.toContain(who.accountId);
    } finally {
      await sql`drop function no_notice cascade`;
    }
    // Nothing is lost for the one who had the share.
    expect(await visit(who)).toEqual(['ended revoked']);
    await sql`alter table ai_notice rename to ai_notice_away`;
    try {
      expect(await noticesOf(sql, who.accountId)).toEqual({ unread: 0, notices: [] });
    } finally {
      await sql`alter table ai_notice_away rename to ai_notice`;
      vi.restoreAllMocks();
    }
  });
});

describe('at the same moment', () => {
  test('visits of one account in two processes write each notice once', async () => {
    const [one, two, who] = [await giver(), await giver(), await player({ corporation: NIGHT })];
    const [id] = [await share(one, NIGHT), await share(two, NIGHT, 3)];
    const visits = () => Promise.all(Array.from({ length: 12 }, (_, n) => unreadOf(n % 2 ? sql : worker, who.accountId)));
    expect(await visits()).toEqual(Array(12).fill(2));
    await changeShare(sql, one, id, 4);
    expect(await visits()).toEqual(Array(12).fill(3));
    await Promise.all([visits(), revokeShare(worker, one, id), dropKey(sql, two.accountId)]);
    await visits();
    expect((await told(who)).filter((text) => text.startsWith('ended'))).toEqual(['ended gone', 'ended revoked']);
    expect(await sql`select from ai_reached`).toHaveLength(0);
  });

  test('bookings that pass 80 % together say it once', async () => {
    const [by, ...others] = [await giver(), await player({ corporation: NIGHT }), await player({ corporation: NIGHT }), await player({ corporation: NIGHT })];
    await share(by, NIGHT);
    const ids = [];
    for (const who of others) ids.push(await running(who));
    await sql`update ai_month set spent = 3950000000 - 1`;
    await Promise.all(ids.map((id, n) => book(n % 2 ? sql : worker, id, 100_000_000)));
    expect(await told(by)).toEqual(['used80']);
  });

  test('the character of the operator is sold while somebody who shares with it deletes the account', async () => {
    for (let round = 0; round < 8; round++) {
      const [owner, one] = [await operator(), await giver()];
      await share(owner, one);
      await share(one, owner);
      await visit(owner);
      await visit(one);
      const [, { deleted }] = await Promise.all([sell(owner), deleteAccount(worker, one.accountId)]);
      expect(deleted).toBe(true);
      await sql`delete from account`;
      await sql`delete from ai_owner`;
    }
  });

  test('two who share with each other can delete their accounts together', async () => {
    for (let round = 0; round < 5; round++) {
      const [one, two] = [await giver(), await giver()];
      await share(one, two);
      await share(two, one);
      await visit(one);
      await visit(two);
      const done = await Promise.all([deleteAccount(sql, one.accountId), deleteAccount(worker, two.accountId)]);
      expect(done.map(({ deleted }) => deleted)).toEqual([true, true]);
    }
    expect(await sql`select from ai_notice`).toHaveLength(0);
  });
});

test('a visit without news writes nothing, and a notice goes after 90 days while what is known stays', async () => {
  const [by, who] = [await giver(), await player()];
  await share(by, who);
  await visit(who);
  const [before] = await sql`select xmin::text from ai_reached`;
  for (let n = 0; n < 3; n++) expect(await unreadOf(sql, who.accountId)).toBe(0);
  expect(await sql`select xmin::text from ai_reached`).toEqual([before]);
  await cleanUp(sql, new Date(Date.now() + 89 * 86_400_000), { skipAccounts: true });
  expect(await sql`select from ai_notice`).toHaveLength(1);
  await cleanUp(sql, new Date(Date.now() + 91 * 86_400_000), { skipAccounts: true });
  expect(await sql`select from ai_notice`).toHaveLength(0);
  expect(await visit(who)).toEqual([]);
});

test('a member that EVE has not been asked about for an hour is found without opening the adviser', async () => {
  const [by, who] = [await giver(), await player({ corporation: EARLY })];
  await share(by, NIGHT);
  eve.move(who.characterId, NIGHT);
  await sql`update character set affiliation_checked_at = now() - interval '2 hours' where id = ${who.characterId}`;
  await unreadOf(sql, who.accountId);
  await expect.poll(async () => (await sql`select corporation_id as id from character where id = ${who.characterId}`)[0]!.id).toBe(NIGHT);
  // A move has to be confirmed by the owner too, which needs a token that nobody has here.
  await sql`update character set owner_confirmed_at = now() + interval '1 second' where id = ${who.characterId}`;
  expect(await unreadOf(sql, who.accountId)).toBe(1);
});
