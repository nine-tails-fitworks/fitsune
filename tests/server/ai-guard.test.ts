// What keeps a stranger with an open session from spending money, and a player from getting questions paid by somebody unwanted.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { giveConsent } from '../../src/lib/server/advisor/consent.ts';
import { ALPHA, MARA, startWorld, type World } from './advisor-world.ts';
import { OWNER, shareOperator } from './ai-payers.ts';
import { answerEve, type Client } from './harness.ts';

const GERO = 90000007;
const KEY = 'sk-ant-api03-giver-0123456789abcdefghij-WXYZ';
const STALE = 'Dafür muss deine Anmeldung bei EVE frisch sein.';
const LOGIN = 'Neu bei EVE anmelden';

let world: World;
beforeAll(async () => {
  world = await startWorld();
});
afterAll(() => world?.stop());
beforeEach(() => world.reset());

const plain = (text: string) => text.replace(/<!--[^>]*-->/g, '').replace(/\s+/g, ' ');
const post = (browser: Client, action: string, fields: Record<string, string> = {}) =>
  browser.fetch(`/konto/ki?/${action}`, { method: 'POST', body: new URLSearchParams({ by: 'own', ...fields }) });
const html = async (browser: Client, path = '/konto/ki') => plain(await (await browser.fetch(path)).text());
const age = (id: number) => world.sql`update session set created_at = now() - interval '16 minutes' where character_id = ${id}`;
const grant = (browser: Client, name = 'Mara Testpilot', id = MARA) => post(browser, 'grant', { kind: 'character', id: String(id), name, perMonth: '10' });
const openShares = () => world.sql<{ id: string; perMonth: number }[]>`select id, per_month as "perMonth" from ai_share where ended_at is null order by created_at`;
async function player(id: number) {
  const browser = await world.app.loginAs(id);
  const accountId = (await world.sql`select account_id from character where id = ${id}`)[0]!.account_id as string;
  await giveConsent(world.sql, accountId, 'anthropic');
  return { browser, accountId, id };
}
async function giver() {
  const one = await player(GERO);
  expect((await post(one.browser, 'saveKey', { provider: 'anthropic', key: KEY })).status).toBe(200);
  expect((await post(one.browser, 'limit', { usd: '5' })).status).toBe(200);
  expect((await grant(one.browser)).status).toBe(200);
  return one;
}

test('an old login neither stores a key nor lets anybody spend more, but takes away', async () => {
  const { browser } = await giver();
  const [share] = await openShares();
  expect(await html(browser)).not.toContain(LOGIN);
  await age(GERO);
  expect(await html(browser)).toContain(LOGIN);
  const before = await world.sql`select ciphertext, share_nano from ai_key`;
  for (const refused of [
    post(browser, 'saveKey', { provider: 'anthropic', key: `${KEY}x` }), post(browser, 'limit', { usd: '6' }),
    grant(browser, 'Alpha Testpilot', ALPHA), post(browser, 'change', { share: share!.id, perMonth: '11' }),
  ]) {
    const response = await refused;
    expect(response.status).toBe(403);
    expect(plain(await response.text())).toContain(STALE);
  }
  expect(await world.sql`select ciphertext, share_nano from ai_key`).toEqual(before);
  expect(await openShares()).toEqual([share]);
  // Less is always possible.
  expect((await post(browser, 'limit', { usd: '4' })).status).toBe(200);
  expect((await post(browser, 'change', { share: share!.id, perMonth: '9' })).status).toBe(200);
});

test('a new login is enough, and ends on the page that asked for it', async () => {
  const { browser } = await giver();
  await age(GERO);
  const back = async (fields: Record<string, string>) => {
    const started = await browser.fetch('/auth/login', { method: 'POST', body: new URLSearchParams(fields) });
    return (await browser.fetch(await answerEve(started.headers.get('location')!, GERO))).headers.get('location');
  };
  expect(await back({ back: 'ki' })).toBe('/konto/ki');
  expect((await post(browser, 'limit', { usd: '6' })).status).toBe(200);
  for (const [word, path] of [['crew', '/crew'], ['konto', '/konto'], ['zugang', '/konto/zugang']] as const) expect(await back({ back: word })).toBe(path);
  expect(await back({})).toBe('/');
  expect(await back({ back: 'toString' })).toBe('/');
  // Never an address that somebody else has thought of.
  expect(await back({ back: 'https://example.com' })).toBe('/');
});

test('a session that somebody else has got hold of never becomes a login of theirs', async () => {
  const { browser } = await giver();
  await age(GERO);
  const crew = (action: string, fields: Record<string, string> = {}) => browser.fetch(`/crew?/${action}`, { method: 'POST', body: new URLSearchParams(fields) });
  const linked = await crew('link');
  expect((await browser.fetch(await answerEve(linked.headers.get('location')!, ALPHA))).headers.get('location')).toBe('/crew');
  const own = String(ALPHA);
  for (const refused of [await crew('loginRight', { character: own, allowed: 'true' }), await crew('main', { character: own, shownMain: String(GERO) })]) {
    expect(refused.status).toBe(403);
    expect(plain(await refused.text())).toContain('<input type="hidden" name="back" value="crew"');
  }
  expect(await world.sql`select login_allowed from character where id = ${ALPHA}`).toEqual([{ login_allowed: false }]);
  expect(await world.sql`select main_character_id from account`).toEqual([{ main_character_id: GERO }]);
  const gone = await browser.fetch('/konto?/delete', { method: 'POST', body: new URLSearchParams({ name: 'Gero Testpilot' }) });
  expect(gone.status).toBe(403);
  expect(await world.sql`select from account`).toHaveLength(1);
  // Taking a right away is always possible.
  expect((await crew('loginRight', { character: own, allowed: 'false' })).status).toBe(200);
});

test('who refuses a giver gets nothing more from there, also by a new share, until it is withdrawn', async () => {
  const from = await giver();
  const mara = await player(MARA);
  const [share] = await openShares();
  expect(await html(mara.browser)).toContain('Gero Testpilot hat dir Fragen an den Berater freigegeben');
  // Another account cannot do it, and nobody by a share that does not reach it.
  expect((await post((await player(ALPHA)).browser, 'refuse', { share: share!.id })).status).toBe(404);
  const said = await post(mara.browser, 'refuse', { share: share!.id });
  expect(said.status).toBe(200);
  expect(plain(await said.text())).toContain('Gero Testpilot ist abgelehnt.');
  expect(await html(mara.browser, '/berater')).toContain('Für deine Fragen zahlt gerade niemand.');
  expect((await post(mara.browser, 'refuse', { share: share!.id })).status).toBe(404);

  // The giver sees it nowhere.
  expect(await html(from.browser)).not.toMatch(/abgelehnt/i);
  await world.sql`update ai_share set ended_at = now(), owner_hash = null, giver_name = null`;
  expect((await grant(from.browser)).status).toBe(200);
  const page = await html(mara.browser);
  expect(page).toContain('Wieder zulassen');
  // No notice of what does not reach the account.
  expect(await world.sql`select kind from ai_notice where account_id = ${mara.accountId}`).toEqual([{ kind: 'granted' }]);

  const refusal = (await world.sql`select id from ai_refusal`)[0]!.id as string;
  expect((await post(from.browser, 'allow', { refusal })).status).toBe(404);
  expect((await post(mara.browser, 'allow', { refusal })).status).toBe(200);
  expect(await html(mara.browser, '/berater')).toContain('Gero Testpilot bezahlt deine Fragen');
  expect(await world.sql`select from ai_notice where account_id = ${mara.accountId}`).toHaveLength(2);
});

test('the operator can be refused like anybody else', async () => {
  const mara = await player(MARA);
  await shareOperator(world.sql, MARA);
  expect(OWNER).toBeGreaterThan(0);
  const [share] = await openShares();
  expect((await post(mara.browser, 'refuse', { share: share!.id })).status).toBe(200);
  expect(await html(mara.browser, '/berater')).toContain('Für deine Fragen zahlt gerade niemand.');
  const refusal = (await world.sql`select id, giver_id from ai_refusal`)[0]!;
  expect(refusal.giver_id).toBeNull();
  expect((await post(mara.browser, 'allow', { refusal: refusal.id })).status).toBe(200);
  expect(await html(mara.browser, '/berater')).not.toContain('Für deine Fragen zahlt gerade niemand.');
});
