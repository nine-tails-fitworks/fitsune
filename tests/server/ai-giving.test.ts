// The page on which a player shares the key, and what those with whom it is shared see of it. In the built app.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { giveConsent } from '../../src/lib/server/advisor/consent.ts';
import { ALPHA, MARA, say, startWorld, type World } from './advisor-world.ts';
import { OWNER } from './ai-payers.ts';
import type { Client } from './harness.ts';

const [DORA, GERO, HANNA] = [90000004, 90000007, 90000008];
const [NIGHT, NPC, ALLIANCE] = [98000001, 1000001, 99000001];
const KEY = 'sk-ant-api03-giver-0123456789abcdefghij-WXYZ';
const IDS = 'POST /universe/ids';

let world: World;
beforeAll(async () => {
  world = await startWorld();
  world.eve.characters.push({ ...world.eve.characters[0]!, id: OWNER, name: 'Olaf Testpilot', owner: 'the-owner', corporation: 98000003 });
});
afterAll(() => world?.stop());
beforeEach(() => world.reset());

/** As it is read: without the marks of Svelte and with single spaces. */
const plain = (text: string) => text.replace(/<!--[^>]*-->/g, '').replace(/\s+/g, ' ');
const post = (browser: Client, action: string, fields: Record<string, string> = {}, path = '/konto/ki') =>
  browser.fetch(`${path}?/${action}`, { method: 'POST', body: new URLSearchParams({ by: 'own', ...fields }) });
const html = async (browser: Client, path = '/konto/ki') => plain(await (await browser.fetch(path)).text());
const says = async (response: Response) => ({ status: response.status, text: plain(await response.text()) });
async function player(id: number) {
  const browser = await world.app.loginAs(id);
  const accountId = (await world.sql`select account_id from character where id = ${id}`)[0]!.account_id as string;
  await giveConsent(world.sql, accountId, 'anthropic');
  return { browser, accountId, id };
}
async function giver(id = GERO) {
  const one = await player(id);
  expect((await post(one.browser, 'saveKey', { provider: 'anthropic', key: KEY })).status).toBe(200);
  expect((await post(one.browser, 'limit', { usd: '5' })).status).toBe(200);
  return one;
}
const NAMES: Record<number, string> = { [MARA]: 'Mara Testpilot', [ALPHA]: 'Alpha Testpilot', [DORA]: 'Dora Testpilot', [NIGHT]: 'Attrappe Nachtschicht', [ALLIANCE]: 'Attrappe Bündnis', [NPC]: 'Attrappe Flugschule', [GERO]: 'Gero Testpilot', 98000003: 'Attrappe Fremde' };
const kindOf = (id: number) => (id === ALLIANCE ? 'alliance' : id === NIGHT || id === NPC || id === 98000003 ? 'corporation' : 'character');
const grant = ({ browser }: { browser: Client }, id: number, fields: Record<string, string> = {}) =>
  post(browser, 'grant', { kind: kindOf(id), id: String(id), name: NAMES[id]!, perMonth: '10', ...fields });
/** The value of the button that ends something, from the page that asks first. */
const sureOf = async (response: Response) => /name="sure" value="(\d+)"/.exec(plain(await response.text()))?.[1] ?? '';
/** Asks first, and then again when it counts. */
async function sure(browser: Client, action: string, fields: Record<string, string> = {}) {
  const value = await sureOf(await post(browser, action, fields));
  await new Promise((resolve) => setTimeout(resolve, 1100));
  return post(browser, action, { ...fields, sure: value });
}
/** Moves a character with all it brings into another account. */
async function move(id: number, accountId: string) {
  await world.sql`delete from session where character_id = ${id}`;
  await world.sql`update account set main_character_id = null where main_character_id = ${id}`;
  await world.sql`update character set account_id = ${accountId} where id = ${id}`;
}
const shares = () => world.sql<{ id: string; name: string; perMonth: number; open: boolean }[]>`select id, name, per_month as "perMonth", ended_at is null as open from ai_share order by created_at`;
const payersOn = async (browser: Client) => [...(await html(browser, '/berater')).matchAll(/<input[^>]*name="payer"[^>]*>/g)].map(([input]) => input);
const ended = () => expect.poll(async () => (await world.sql`select state from ai_question`)[0]!.state, { timeout: 10_000 }).not.toBe('running');

test('without a key the page explains one, and nothing can be shared', async () => {
  const { browser } = await player(GERO);
  const page = await html(browser);
  for (const text of ['Ein Abo wie Claude Pro oder Max ist kein Schlüssel', '100 US-Dollar', '0,50 US-Dollar', 'Geld oder ISK', 'Stand 29.12.2026']) expect(page, text).toContain(text);
  expect(page).not.toContain('Schlüssel des Betreibers');
  expect((await post(browser, 'limit', { usd: '5' })).status).toBe(409);
  expect(await says(await grant({ browser }, MARA))).toMatchObject({ status: 409, text: expect.stringContaining('Lege zuerst fest') });
  expect(await shares()).toHaveLength(0);
});

test('a giver finds a corporation, sees what it is, shares, changes and ends it after a second click', async () => {
  const one = await giver();
  const found = await says(await post(one.browser, 'search', { name: ' attrappe  nachtschicht ' }));
  // As EVE writes it, with its kind, and nothing is shared yet.
  expect(found.text).toContain('Attrappe Nachtschicht');
  expect(found.text).toMatch(/name="kind" value="corporation"/);
  expect(await shares()).toHaveLength(0);
  expect(await says(await post(one.browser, 'search', { name: 'Gibt es nicht' }))).toMatchObject({ status: 200, text: expect.stringContaining('EVE kennt nichts, das genau „Gibt es nicht“ heißt') });

  // The name is the one of EVE and not what the browser sends.
  expect((await grant(one, NIGHT, { name: 'ATTRAPPE NACHTSCHICHT', perMonth: '7' })).status).toBe(200);
  const [share] = await shares();
  expect(share).toMatchObject({ name: 'Attrappe Nachtschicht', perMonth: 7, open: true });
  expect((await grant(one, NIGHT)).status).toBe(409);
  expect((await post(one.browser, 'change', { share: share!.id, perMonth: '25' })).status).toBe(200);
  for (const perMonth of ['0', '1001', '1,5', 'x', '']) expect((await post(one.browser, 'change', { share: share!.id, perMonth })).status, perMonth).toBe(400);
  expect(await shares()).toMatchObject([{ perMonth: 25 }]);

  expect(await says(await post(one.browser, 'revoke', { share: share!.id }))).toMatchObject({ status: 200, text: expect.stringContaining('Ja, entziehen') });
  expect(await shares()).toMatchObject([{ open: true }]);
  expect((await sure(one.browser, 'revoke', { share: share!.id })).status).toBe(200);
  expect(await shares()).toMatchObject([{ open: false }]);
  for (const action of ['change', 'revoke']) expect((await post(one.browser, action, { share: share!.id, perMonth: '5' })).status, action).toBe(404);
  const page = await html(one.browser);
  for (const text of ['freigegeben, 7 Fragen', 'geändert auf 25 Fragen', 'entzogen']) expect(page, text).toContain(text);
});

test('the amount is checked, and one below a question is refused with the reason', async () => {
  const one = await giver();
  for (const usd of ['0', '0,49', '1001', '-5', 'x', '']) expect(await says(await post(one.browser, 'limit', { usd })), usd).toMatchObject({ status: 400, text: expect.stringContaining('mindestens 0,50 US-Dollar') });
  expect((await post(one.browser, 'limit', { usd: '12,50' })).status).toBe(200);
  expect(await world.sql`select share_nano::float8 as nano from ai_key`).toEqual([{ nano: 12_500_000_000 }]);
  expect(/<input[^>]*name="usd"[^>]*>/.exec(await html(one.browser))![0]).toContain('value="12,50"');
});

test('what makes no sense is not shared: an invented id, a corporation of the game, the own character, and while EVE is silent', async () => {
  const one = await giver();
  expect((await grant(one, NIGHT, { id: String(NIGHT + 1) })).status).toBe(404);
  expect((await grant(one, NIGHT, { kind: 'alliance' })).status).toBe(404);
  expect((await grant(one, NIGHT, { by: 'operator' })).status).toBe(404);
  expect((await grant(one, NIGHT, { perMonth: '0' })).status).toBe(400);
  expect(await says(await grant(one, NPC))).toMatchObject({ status: 409, text: expect.stringContaining('gehört zum Spiel') });
  expect(await says(await grant(one, GERO))).toMatchObject({ status: 409, text: expect.stringContaining('dein eigener Charakter') });
  const works = world.eve.fail(IDS, 500);
  // Remembered for a minute, so a name that no other test needs.
  expect((await grant(one, 98000003)).status).toBe(503);
  works();
  expect(await shares()).toHaveLength(0);
});

test('for a character it says before the grant for whom that is, and not whether Fitsune knows it', async () => {
  const one = await giver();
  const search = async () => (await says(await post(one.browser, 'search', { name: 'Mara Testpilot' }))).text.replace(/nonce="[^"]*"/g, '');
  const unknown = await search();
  await player(MARA);
  expect(unknown).toContain('der sich als Erster');
  // Otherwise anybody could look up who uses Fitsune.
  expect(await search()).toBe(unknown);
});

test('who has a share sees the giver and what the giver sees, never the account; others see nothing', async () => {
  const [one, member, stranger] = [await giver(), await player(MARA), await player(HANNA)];
  expect((await grant(one, NIGHT)).status).toBe(200);
  const [share] = await shares();
  await html(member.browser, '/berater');
  const page = await html(member.browser, '/berater');
  expect(page).toContain('noch 10 von 10 Fragen');
  expect(page).toContain('Konto von Gero Testpilot bei Anthropic');
  expect(await payersOn(member.browser)).toEqual([expect.stringMatching(new RegExp(`(?=.*type="hidden").*value="${share!.id}"`))]);
  for (const path of ['/berater', '/berater/__data.json', '/konto', '/konto/ki', '/konto/ki/__data.json']) expect(await html(member.browser, path), path).not.toContain(one.accountId);
  const other = await html(stranger.browser, '/berater');
  expect(other).toContain('Für deine Fragen zahlt gerade niemand');
  expect(other).not.toContain('Gero Testpilot');
  // The member is told of it, but it is no share of its own.
  expect(await html(member.browser)).toContain('Niemanden.');
  expect(await html(stranger.browser)).not.toContain('Attrappe Nachtschicht');
  for (const { browser } of [member, stranger]) {
    for (const [action, fields] of [['change', { perMonth: '5' }], ['revoke', {}], ['revoke', { sure: '1' }]] as const) {
      for (const id of [share!.id, randomUUID(), 'x']) expect((await post(browser, action, { share: id, ...fields })).status, action).toBe(404);
    }
  }
  expect(await shares()).toMatchObject([{ perMonth: 10, open: true }]);
});

test('with several givers the player has to choose, and only the chosen one pays', async () => {
  const [one, two, member] = [await giver(GERO), await giver(DORA), await player(MARA)];
  expect((await grant(one, NIGHT)).status).toBe(200);
  expect((await grant(two, MARA, { perMonth: '3' })).status).toBe(200);
  const [night, mara] = await shares();
  await html(member.browser, '/berater');
  const choices = await payersOn(member.browser);
  expect(choices).toHaveLength(2);
  for (const input of choices) expect(input).toMatch(/(?=.*type="radio").*required/);
  expect(choices.join()).not.toContain('checked');
  const page = await html(member.browser, '/berater');
  for (const text of ['Gero Testpilot', 'Dora Testpilot', 'noch 3 von 3 Fragen', 'noch 10 von 10 Fragen']) expect(page, text).toContain(text);

  expect((await post(member.browser, 'ask', { text: 'Was?', pilot: 'all5' }, '/berater')).status).toBe(409);
  world.ai.script([say()]);
  expect((await post(member.browser, 'ask', { text: 'Was?', pilot: 'all5', payer: mara!.id }, '/berater')).status).toBe(303);
  expect(await world.sql`select payer_id, share_id from ai_question`).toEqual([{ payer_id: two.accountId, share_id: mara!.id }]);
  await ended();

  // Used up: it cannot be chosen any more, the other one can.
  await world.sql`update ai_used set used = 3`;
  const left = await payersOn(member.browser);
  expect(left.find((input) => input.includes(mara!.id))).toContain('disabled');
  expect(left.find((input) => input.includes(night!.id))).not.toContain('disabled');
  // The own key comes first, and the others stay to choose.
  await post(member.browser, 'saveKey', { provider: 'anthropic', key: KEY });
  const own = await payersOn(member.browser);
  expect(own).toHaveLength(3);
  expect(own.filter((input) => input.includes('checked'))).toEqual([expect.stringContaining('value="own"')]);
});

test('the giver sees who has asked how often and at what cost, and never the text', async () => {
  const [one, member] = [await giver(), await player(MARA)];
  expect((await grant(one, NIGHT)).status).toBe(200);
  await html(member.browser, '/berater');
  world.ai.script([say({ text: 'SecretAnswer' })]);
  expect((await post(member.browser, 'ask', { text: 'SecretQuestion', pilot: 'all5' }, '/berater')).status).toBe(303);
  await ended();
  await world.sql`update ai_used set spent = 123000000`;
  for (const path of ['/konto/ki', '/konto/ki/__data.json']) {
    const text = await html(one.browser, path);
    expect(text).not.toContain('Secret');
    expect(text).not.toContain(member.accountId);
    expect(text).toContain('Mara Testpilot');
  }
  // In doubt more, like everywhere with money.
  expect(await html(one.browser)).toContain('0,13 US-Dollar');
  // Somebody who has deleted the account is still counted.
  await world.sql`delete from account where id = ${member.accountId}`;
  expect(await html(one.browser)).toContain('nicht mehr in Fitsune');
});

test('only the owner has a second part, for the key of the operator', async () => {
  const [owner, other] = [await player(OWNER), await player(MARA)];
  const page = await html(owner.browser);
  expect(page).toContain('Schlüssel des Betreibers');
  expect(page).toContain('20,00 US-Dollar');
  expect((await grant(owner, MARA, { by: 'operator' })).status).toBe(200);
  expect(await world.sql`select giver_id from ai_share`).toEqual([{ giver_id: null }]);
  expect(await html(other.browser, '/berater')).toContain('Olaf Testpilot');
  const [share] = await shares();
  for (const { browser, by } of [{ ...other, by: 'operator' }, { ...other, by: 'own' }, { ...owner, by: 'own' }]) {
    expect((await post(browser, 'revoke', { by, share: share!.id, sure: '1' })).status).toBe(404);
  }
  expect((await post(other.browser, 'search', { by: 'operator', name: 'Mara Testpilot' })).status).toBe(404);
  expect((await post(owner.browser, 'revoke', { by: 'operator', share: share!.id, sure: '1' })).status).toBe(200);
});

test('the names of others are text and nothing else', async () => {
  world.eve.corporations.push({ id: 98000099, name: '<b>Böse</b>', ticker: 'X', ceo: 90000007 });
  const one = await giver();
  const found = await says(await post(one.browser, 'search', { name: '<b>Böse</b>' }));
  world.eve.corporations.pop();
  expect(found.text).toContain('&lt;b>Böse&lt;/b>');
  expect(found.text).not.toContain('<b>Böse');
});

test('the giver sees the character that the share is for, and never another one of the player', async () => {
  const [one, alpha] = [await giver(), await player(ALPHA)];
  await player(MARA);
  await move(MARA, alpha.accountId);
  expect((await grant(one, MARA)).status).toBe(200);
  world.ai.script([say()]);
  // Logged in with the other one.
  expect((await post(alpha.browser, 'ask', { text: 'Was?', pilot: String(ALPHA) }, '/berater')).status).toBe(303);
  await ended();
  expect(await world.sql`select character_id from ai_used`).toEqual([{ character_id: MARA }]);
  for (const path of ['/konto/ki', '/konto/ki/__data.json', '/konto/export']) {
    const text = await html(one.browser, path);
    expect(text, path).not.toContain('Alpha Testpilot');
    expect(text, path).not.toContain(String(ALPHA));
  }
  expect(await html(one.browser)).toMatch(/Wer diesen Monat gefragt hat.*Mara Testpilot/);
  // It counts against the number of the player all the same.
  expect(await html(alpha.browser, '/berater')).toContain('noch 9 von 10 Fragen');
});

test('whoever gets a share sees the character that gave it, also after it has left, and never another one', async () => {
  const [one, member] = [await giver(), await player(MARA)];
  await player(DORA);
  await move(DORA, one.accountId);
  await world.sql`update account set main_character_id = ${DORA} where id = ${one.accountId}`;
  expect((await grant(one, MARA)).status).toBe(200);
  expect(await html(member.browser, '/berater')).toContain('Gero Testpilot bezahlt');
  await world.sql`delete from session where character_id = ${GERO}`;
  await world.sql`delete from character where id = ${GERO}`;
  const page = await html(member.browser, '/berater');
  expect(page).toContain('Gero Testpilot bezahlt');
  expect(page).not.toContain('Dora Testpilot');
  // Its own log does not claim that nobody has done it.
  const [session] = [await world.app.loginAs(DORA)];
  expect(await html(session)).toContain('nicht mehr in deinem Konto');
});

test('a double click ends neither a share nor the key, and the key says what ends with it', async () => {
  const one = await giver();
  expect((await grant(one, MARA)).status).toBe(200);
  expect((await grant(one, NIGHT)).status).toBe(200);
  const [share] = await shares();
  for (const [action, fields] of [['revoke', { share: share!.id }], ['dropKey', {}]] as const) {
    const first = await post(one.browser, action, fields);
    const again = await says(await post(one.browser, action, { ...fields, sure: await sureOf(first) }));
    expect(again, action).toMatchObject({ status: 200, text: expect.stringMatching(/Ja, (entziehen|löschen)/) });
    expect((await says(await post(one.browser, action, { ...fields, sure: 'no' }))).text, action).toMatch(/bleibt/);
  }
  expect(await shares()).toMatchObject([{ open: true }, { open: true }]);
  expect((await says(await post(one.browser, 'dropKey'))).text).toContain('Damit enden 2 Freigaben');
  expect((await says(await sure(one.browser, 'dropKey'))).text).toContain('Dein Schlüssel ist gelöscht.');
  expect(await shares()).toMatchObject([{ open: false }, { open: false }]);
});

test('after a revoke it names the shares that go on, from what EVE says about everybody', async () => {
  const one = await giver();
  for (const id of [MARA, NIGHT, ALLIANCE]) expect((await grant(one, id)).status).toBe(200);
  const [mara, night] = await shares();
  // Nobody has seen Mara in Fitsune.
  expect((await says(await sure(one.browser, 'revoke', { share: mara!.id }))).text).toContain('Weiter fragen darf er über deine Freigabe für Attrappe Nachtschicht und Attrappe Bündnis.');
  expect((await says(await sure(one.browser, 'revoke', { share: night!.id }))).text).toContain('Wer auch zu einer anderen deiner Freigaben gehört');
});

test('it says before the question when the money is used up or EVE has not confirmed the corporation', async () => {
  const [one, member] = [await giver(), await player(MARA)];
  expect((await grant(one, NIGHT)).status).toBe(200);
  await html(member.browser, '/berater');
  await world.sql`update character set affiliation_checked_at = now() - interval '5 hours', owner_confirmed_at = now() - interval '5 hours', corporation_since = now() - interval '9 hours' where id = ${MARA}`;
  const works = world.eve.fail('POST /characters/affiliation', 500);
  expect(await html(member.browser, '/berater')).toContain('EVE hat gerade nicht bestätigt');
  works();
  await world.sql`update character set affiliation_checked_at = now(), owner_confirmed_at = now() where id = ${MARA}`;
  await world.sql`insert into ai_month (payer_id, month, spent) values (${one.accountId}, date_trunc('month', now() at time zone 'utc')::date, 4900000000)`;
  const page = await html(member.browser, '/berater');
  expect(page).toContain('der freigegebene Betrag ist aufgebraucht');
  expect(page).not.toContain('name="text"');
});

test('what has ended elsewhere keeps the page and says so', async () => {
  const one = await giver();
  const answer = await says(await post(one.browser, 'change', { share: randomUUID(), perMonth: '5' }));
  expect(answer).toMatchObject({ status: 404, text: expect.stringContaining('Diese Freigabe gibt es nicht oder nicht mehr.') });
  expect(answer.text).toContain('Dein Schlüssel für andere');
});

test('while the question of somebody else holds the rest, the amount is tight and not used up', async () => {
  const [one, member] = [await giver(), await player(MARA)];
  expect((await grant(one, MARA)).status).toBe(200);
  await world.sql`insert into ai_month (payer_id, month, spent, reserved) values (${one.accountId}, date_trunc('month', now() at time zone 'utc')::date, 4100000000, 500000000)`;
  const page = await html(member.browser, '/berater');
  expect(page).toContain('Versuche es in ein paar Minuten noch einmal');
  expect(page).not.toContain('aufgebraucht');
  expect(page).toContain('name="text"');
  const answer = await says(await post(member.browser, 'ask', { text: 'Was fliege ich?', pilot: 'all5' }, '/berater'));
  expect(answer.status).toBe(503);
  expect(answer.text).not.toContain('aufgebraucht');
  expect(answer.text).toMatch(/<textarea[^>]*name="text"[^>]*>Was fliege ich\?/);
  await world.sql`update ai_month set reserved = 0`;
  expect(await html(member.browser, '/berater')).toContain('noch 10 von 10 Fragen');
});

test('a typed question stays on the page when nobody pays any more', async () => {
  const [one, member] = [await giver(), await player(MARA)];
  expect((await grant(one, MARA)).status).toBe(200);
  const [share] = await shares();
  await world.sql`update ai_share set ended_at = now(), owner_hash = null, giver_name = null`;
  const answer = await says(await post(member.browser, 'ask', { text: 'Was fliege ich <b>heute</b>?', pilot: 'all5', payer: share!.id }, '/berater'));
  expect(answer.status).toBe(404);
  expect(answer.text).toContain('Für deine Fragen zahlt gerade niemand');
  expect(answer.text).toMatch(/<textarea[^>]*readonly[^>]*>Was fliege ich &lt;b>heute&lt;\/b>\?/);
  expect(await html(member.browser, '/berater')).not.toContain('<textarea');
});

/** The number beside the link to the adviser, for eyes and for ears. */
const numberOn = async (browser: Client, path: string) => /<a href="\/berater"[^>]*>Berater(?:<span[^>]*aria-hidden="true"[^>]*>(\d+)<\/span><span[^>]*>\((\d+) neuer? Hinweise?\)<\/span>)?<\/a>/.exec(await html(browser, path))!.slice(1);
const noticesOn = async (browser: Client, path: string) => [...(await html(browser, path)).matchAll(/name="notice" value="([^"]+)"/g)].map(([, id]) => id!);

test('a notice shows as a number on every page and as text on two, until it is read, and only to its account', async () => {
  const [one, member, stranger] = [await giver(), await player(MARA), await player(HANNA)];
  expect((await grant(one, MARA, { perMonth: '5' })).status).toBe(200);
  for (const path of ['/werkbank', '/konto', '/berater', '/konto/ki']) expect(await numberOn(member.browser, path), path).toEqual(['1', '1']);
  for (const path of ['/berater', '/konto/ki']) {
    const page = await html(member.browser, path);
    expect(page).toContain('Gero Testpilot hat dir Fragen an den Berater freigegeben: bis zu 5 Fragen im Monat, für Charakter Mara Testpilot.');
    expect(await numberOn(stranger.browser, path)).toEqual([undefined, undefined]);
  }
  const [id] = await noticesOn(member.browser, '/berater');
  // Of somebody else, unknown and malformed look the same.
  const refused = [];
  for (const [browser, notice] of [[stranger.browser, id!], [member.browser, randomUUID()], [member.browser, 'x']] as const) {
    for (const path of ['/berater', '/konto/ki']) refused.push(await says(await post(browser, 'read', { notice }, path)));
  }
  for (const { status, text } of refused) expect([status, text.includes('Diesen Hinweis gibt es nicht oder nicht mehr.')]).toEqual([404, true]);
  expect(await numberOn(member.browser, '/konto')).toEqual(['1', '1']);

  // One that has come since the page was shown stays unread.
  await world.sql`update ai_share set per_month = 7`;
  await html(member.browser, '/konto');
  const answer = await says(await post(member.browser, 'read', { notice: id! }, '/berater'));
  expect(answer).toMatchObject({ status: 200, text: expect.stringContaining('Die Hinweise sind gelesen.') });
  expect(await numberOn(member.browser, '/konto')).toEqual(['1', '1']);
  const [second] = await noticesOn(member.browser, '/konto/ki');
  expect(second).not.toBe(id);
  expect((await post(member.browser, 'read', { notice: second! })).status).toBe(200);
  expect(await numberOn(member.browser, '/konto')).toEqual([undefined, undefined]);
  expect(await html(member.browser, '/berater')).toContain('Gelesene Hinweise');
  // Not for whoever is not logged in, and not from elsewhere.
  expect((await post(world.app.client('192.0.2.99'), 'read', { notice: id! }, '/berater')).status).toBe(303);
  expect((await member.browser.fetch('/berater?/read', { method: 'POST', body: new URLSearchParams({ notice: id! }), headers: { origin: 'https://elsewhere.invalid' } })).status).toBe(403);
});

test('a key that the provider refuses is told to its giver, and whoever has asked learns only that there is no answer', async () => {
  const [one, member] = [await giver(), await player(MARA)];
  expect((await grant(one, MARA)).status).toBe(200);
  world.ai.rejected.add(KEY);
  const asked = await post(member.browser, 'ask', { text: 'SecretQuestion', pilot: 'all5' }, '/berater');
  await ended();
  const answer = await html(member.browser, asked.headers.get('location')!);
  expect(answer).toContain('nicht erreichbar oder überlastet');
  expect(answer).not.toContain('Schlüssel ab');
  const page = await html(one.browser);
  expect(page).toContain('Der Anbieter der KI lehnt deinen Schlüssel ab.');
  for (const secret of ['SecretQuestion', 'key_mark', member.accountId]) expect(page).not.toContain(secret);
  expect(await numberOn(one.browser, '/konto')).toEqual(['1', '1']);
});
