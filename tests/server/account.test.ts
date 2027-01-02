import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { deleteAccount, exportAccount } from '../../src/lib/server/account.ts';
import { grantShare, revokeShare } from '../../src/lib/server/advisor/shares.ts';
import { getSso } from '../../src/lib/server/auth/sso.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { listGameFits, prepareGameFit, writeGameFit } from '../../src/lib/server/fits/game.ts';
import { createLink } from '../../src/lib/server/fits/links.ts';
import { readFit } from '../../src/lib/server/fits/reader.ts';
import { createFit, getFit, saveVersion, updateDetails } from '../../src/lib/server/fits/store.ts';
import { addItems } from '../../src/lib/server/lists.ts';
import { SCOPES } from '../../src/lib/server/scopes.ts';
import { accessToken, storeToken } from '../../src/lib/server/tokens.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER } from '../helpers.ts';
import { contents, testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const NEULING = 90000003;
const REVOKE = 'POST /v2/oauth/revoke';
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/130.0';

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let sql: Sql;
let app: App;
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  const env = {
    DATABASE_URL: database.url,
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    EVE_SSO_URL: eve.url,
    EVE_ESI_URL: eve.url,
    DATA_DIR: data.dir,
  };
  // The tests store tokens with the same settings as the app.
  for (const [name, value] of Object.entries({ ...env, ORIGIN: 'http://127.0.0.1:1' })) vi.stubEnv(name, value);
  app = await startApp(env);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.stop();
  await database?.drop();
  await eve?.stop();
  await data?.remove();
});
beforeEach(async () => {
  await sql`delete from account`;
  await sql`delete from login_attempt`;
  await sql`delete from security_event`;
  await sql`delete from ai_used`;
  eve.requests.length = 0;
});

const post = (browser: Client, path: string, fields: Record<string, string> = {}) =>
  browser.fetch(path, { method: 'POST', body: new URLSearchParams(fields) });
const remove = (browser: Client, name: string) => post(browser, '/konto?/delete', { name });
const page = async (browser: Client, path = '/konto') => (await browser.fetch(path)).text();
const isLoggedIn = async (browser: Client) => (await page(browser, '/')).includes('Angemeldet als');
const accountOf = async (characterId: number) =>
  (await sql`select account_id from character where id = ${characterId}`)[0]?.account_id as string;
const revocations = () => eve.requests.filter((request) => request.route === REVOKE);
async function linkCallback(browser: Client, characterId: number): Promise<string> {
  const response = await post(browser, '/crew?/link');
  return answerEve(response.headers.get('location')!, characterId);
}
async function link(browser: Client, characterId: number): Promise<void> {
  expect((await browser.fetch(await linkCallback(browser, characterId))).status).toBe(303);
}
async function giveToken(characterId: number): Promise<string> {
  const callback = await answerEve((await getSso().authorizeUrl('state', SCOPES)).href, characterId);
  const { refreshToken } = await getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
  expect(await storeToken(sql, characterId, { refreshToken: refreshToken! }, SCOPES)).toBe(true);
  return refreshToken!;
}
/** Mara as main with Alpha as alt, both with a token, data, and a fit with two versions. */
async function crew() {
  const browser = await app.loginAs(MARA);
  await link(browser, ALPHA);
  const tokens = [await giveToken(MARA), await giveToken(ALPHA)];
  const accountId = await accountOf(MARA);
  await sql`insert into character_data (character_id, kind, data, etag, expires_at) values
    (${MARA}, 'skills', ${sql.json({ 3300: 5 })}, 'etag-secret', now() + interval '1 hour'),
    (${MARA}, 'implants', ${sql.json([10216])}, 'etag-secret', now() + interval '1 hour')`;
  await sql`insert into market_place (account_id, kind, place_id, position, isk_per_m3, name, region_id) values (${accountId}, 'station', 60000001, 0, 12.5, 'Depot', 10000002)`;
  await sql`insert into structure_access (character_id, structure_id, name, proved_at) values (${MARA}, 1030000000001, 'Hof', now())`;
  await sql`insert into character_data (character_id, kind, data, expires_at) values (${MARA}, 'assets', '{}', now())`;
  await sql`insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity) values (${MARA}, 587, 'station:60000001', false, false, true, 3)`;
  await sql`insert into built_ship (character_id, ship_type_id, rigs, count) values (${MARA}, 587, '{31117,31117}', 2)`;
  await sql`insert into own_ship (character_id, item_id, ship_type_id, place, name, content, left_out) values (${MARA}, 77, 587, 'station:60000001', 'Fuchsfeuer', ${sql.json([{ flag: 'HiSlot0', type: 484, quantity: 1 }])}, 0)`;
  await sql`insert into place_name (character_id, kind, place, name, system_id) values (${MARA}, 'assets', 'station:60000001', 'Depot', 30000001)`;
  await addItems(sql, accountId, { name: 'My list' }, [{ type: 587, quantity: 3 }]);
  await sql`insert into ai_consent (account_id, version) values (${accountId}, 1)`;
  await sql`insert into ai_key (account_id, ciphertext, key_id, last4, share_nano) values (${accountId}, 'cipher-secret', 'k1', 'WXYZ', 5000000000)`;
  await sql`insert into ai_month (month, payer_id, spent) values ('2026-01-01', ${accountId}, 9)`;
  const by = { accountId, characterId: MARA, operator: false };
  const { id: shareId } = (await grantShare(sql, by, { kind: 'corporation', eveId: 98000001, name: 'My corporation' })) as { id: string };
  await revokeShare(sql, by, shareId);
  await sql`insert into ai_refusal (account_id, giver_name) values (${accountId}, 'Gero')`;
  await sql`insert into ai_reached (account_id, share_id, giver_name, kind, name, per_month) values (${accountId}, ${shareId}, 'Gero', 'corporation', 'My corporation', 5)`;
  await sql`insert into ai_notice (account_id, kind, operator, giver_name, share_kind, name, per_month) values (${accountId}, 'granted', false, 'Gero', 'corporation', 'My corporation', 5)`;
  await sql`insert into ai_month (month) values ('2026-01-01') on conflict do nothing`;
  const read = await readFit(RIFTER);
  const { fitId } = await createFit(sql, accountId, read, { origin: 'game', originHash: 'hash-secret', note: 'My note' });
  await saveVersion(sql, accountId, fitId, read);
  await updateDetails(sql, accountId, fitId, { name: 'My fit', note: 'My note', tags: ['pvp'] });
  await sql`insert into ai_used (character_id, owner_hash, month, used) values (${MARA}, (select owner_hash from character where id = ${MARA}), '2026-01-01', 3)`;
  await sql`insert into ai_question (account_id, character_id, month, text, esf, no_skills, implants, place, pilot_id, fit_id, own, payer_id, state, reserved, spent, result, ended_at)
    values (${accountId}, ${MARA}, '2026-01-01', 'My question', '%esf/1', true, 'fit', 'station:60003760', ${MARA}, ${fitId}, true, ${accountId}, 'done', 500, 7, '{"text":"An answer"}', now())`;
  const { token: linkToken } = (await createLink(sql, accountId, fitId))!;
  return { browser, accountId, fitId, tokens, linkToken };
}
/** Rows per table, without the list of migrations, the monthly sums of the AI, which name nobody, and the free questions, which stay on purpose until the month is over. */
async function rows(): Promise<Record<string, number>> {
  const tables = await sql<{ name: string }[]>`
    select table_name as name from information_schema.tables where table_schema = 'public' and table_name not in ('migration', 'ai_month', 'ai_used')`;
  const counts = await Promise.all(
    tables.map(async ({ name }) => [name, (await sql`select count(*)::int as n from ${sql(name)}`)[0]!.n as number] as const),
  );
  return Object.fromEntries(counts.filter(([, n]) => n > 0));
}
const events = () => sql`select account_id, kind from security_event where kind = 'account_deleted'`;
const lockWaiters = async () =>
  (await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n;

test('lists sessions with device and time, and ends one or all', async () => {
  const first = app.client();
  await first.fetch(await first.callbackFor(MARA), { headers: { 'user-agent': FIREFOX } });
  const second = await app.loginAs(MARA);
  const third = await app.loginAs(MARA);
  const sessions = await sql`select id from session order by created_at`;

  const html = await page(first);
  expect(html).toContain('Firefox, Windows');
  expect(html).toContain('Unbekanntes Gerät');
  expect(html).toContain('UTC');
  expect(html.match(/diese Sitzung/g)).toHaveLength(1);
  for (const { id } of sessions) expect(html).toContain(`value="${id}"`);

  for (const id of ['nonsense', '00000000-0000-4000-8000-000000000000', '']) {
    expect((await post(first, '/konto?/end', { session: id })).status).toBe(404);
  }
  expect((await post(first, '/konto?/end', { session: sessions[1]!.id })).status).toBe(200);
  expect(await isLoggedIn(second)).toBe(false);
  expect(await isLoggedIn(first)).toBe(true);

  // Ending the current one logs out.
  const response = await post(first, '/konto?/end', { session: sessions[0]!.id });
  expect(await response.text()).not.toContain('Angemeldet als');
  expect(first.cookies.has('__Host-session')).toBe(false);
  expect(await isLoggedIn(third)).toBe(true);

  const fourth = await app.loginAs(MARA);
  expect((await post(fourth, '/konto?/endAll')).status).toBe(200);
  expect(fourth.cookies.has('__Host-session')).toBe(false);
  expect(await sql`select from session`).toHaveLength(0);
  expect(await isLoggedIn(third)).toBe(false);
});

test('the page warns not to pass the export on before it offers the download', async () => {
  const html = await (await (await app.loginAs(ALPHA)).fetch('/konto')).text();
  const closed = /<details class="export[^>]*>.*?<\/details>/s.exec(html)?.[0] ?? '';
  expect(closed).not.toMatch(/^<details[^>]* open/);
  expect(closed).toMatch(/Gib diese Datei nicht weiter\..*href="\/konto\/export"/s);
  expect(html.split('href="/konto/export"')).toHaveLength(2);
});

test('the export has fits, characters and skills but no token, owner value or session hash', async () => {
  const { browser, tokens, linkToken } = await crew();
  const response = await browser.fetch('/konto/export');
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('application/json');
  expect(response.headers.get('content-disposition')).toBe('attachment; filename="fitsune-export.json"');
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  const text = await response.text();
  const account = JSON.parse(text);
  expect(account.characters.map(({ name }: { name: string }) => name).toSorted()).toEqual(['Alpha Testpilot', 'Mara Testpilot']);
  const mara = account.characters.find(({ id }: { id: number }) => id === MARA);
  expect(mara.scopes.toSorted()).toEqual(SCOPES.toSorted());
  expect(mara.data.map(({ kind, data }: { kind: string; data: unknown }) => [kind, data])).toEqual([
    ['assets', {}],
    ['implants', [10216]],
    ['skills', { 3300: 5 }],
  ]);
  expect(mara.assets).toEqual([{ typeId: 587, place: 'station:60000001', quantity: 3, fitted: false, blueprintCopy: false, assembled: true }]);
  expect(mara.ships).toEqual([{ shipTypeId: 587, rigs: [31117, 31117], count: 2 }]);
  expect(mara.ownShips).toEqual([{ itemId: 77, shipTypeId: 587, place: 'station:60000001', name: 'Fuchsfeuer', content: [{ flag: 'HiSlot0', type: 484, quantity: 1 }], leftOut: 0 }]);
  expect(mara.placeNames).toMatchObject([{ kind: 'assets', place: 'station:60000001', name: 'Depot', systemId: 30000001 }]);
  expect(account.fits).toMatchObject([{ name: 'My fit', note: 'My note', tags: ['pvp'] }]);
  expect(account.fits[0].versions.map(({ number }: { number: number }) => number)).toEqual([1, 2]);
  expect(account.sessions).toHaveLength(1);
  expect(account.events.map(({ kind }: { kind: string }) => kind)).toContain('linked');

  const [session] = await sql`select token_hash from session`;
  const [token] = await sql`select ciphertext from character_token limit 1`;
  const [shared] = await sql`select token_hash from fit_link`;
  expect(account.fits[0].links).toMatchObject([{ name: 'My fit' }]);
  const secrets = [...tokens, linkToken, 'owner-mara', 'owner-alpha', 'etag-secret', 'cipher-secret', 'WXYZ', 'hash-secret', '"k1"', browser.cookies.get('__Host-session')!];
  for (const bytes of [session!.token_hash as Buffer, token!.ciphertext as Buffer, shared!.token_hash as Buffer]) {
    secrets.push(bytes.toString('hex'), bytes.toString('base64'), JSON.stringify([...bytes]));
  }
  for (const secret of secrets) expect(text).not.toContain(secret);
});

test('every column of the database is either exported or named as left out', async () => {
  const { accountId } = await crew();
  await sql`delete from character where id = ${ALPHA}`;
  await sql`delete from fit_version where number = 1`;
  await sql`delete from character_data where kind = 'implants'`;
  // Moving its rows would take the assets away.
  await sql`update character_data set data = '{}', etag = null, fetched_at = '2026-01-01', expires_at = '2026-01-01'`;
  await sql`delete from security_event where kind <> 'linked'`;
  await sql`update character set corporation_id = 98000001, alliance_id = 99000001, corporation_since = now() - interval '1 day', affiliation_checked_at = now()`;
  const [room] = await sql`insert into room (kind, account_id, name) values ('friends', ${accountId}, 'Kreis') returning id`;
  await sql`insert into membership (room_id, character_id, share_fly) values (${room!.id}, ${MARA}, true)`;
  await sql`update room set lead_character_id = ${MARA} where id = ${room!.id}`;
  await sql`insert into invitation (room_id, token_hash) values (${room!.id}, 'x')`;
  await sql`insert into appointment (room_id, character_id, role) values (${room!.id}, ${MARA}, 'fc')`;
  await sql`insert into room_ban (room_id, kind, eve_id, name, by_lead) values (${room!.id}, 'character', 90000099, 'Fremder', true)`;
  await sql`insert into room_guest (room_id, kind, eve_id, name) values (${room!.id}, 'corporation', 98000099, 'Fremde Corp')`;
  await sql`insert into circle_seen (account_id, room_id, hidden) values (${accountId}, ${room!.id}, true)`;
  await sql`insert into room_ended (character_id, kind, name) values (${MARA}, 'corporation', 'Alte Corp')`;
  await sql`insert into room_declined (character_id, kind, eve_id, what) values (${MARA}, 'corporation', 98000098, 'fly')`;
  const [doctrine] = await sql`insert into doctrine (room_id, created_by) values (${room!.id}, ${MARA}) returning id`;
  const [version] = await sql`insert into doctrine_version (doctrine_id, number, published_at, name, note, change) values (${doctrine!.id}, 1, now(), 'Doktrin', 'Notiz', 'neu') returning id`;
  await sql`insert into doctrine_position (version_id, place, role, count, required) values (${version!.id}, 1, 'damage', 3, true)`;
  await sql`insert into doctrine_fit (version_id, position, place, key, name, ship_type_id, esf, note) values (${version!.id}, 1, 1, gen_random_uuid(), 'Fit', 587, 'x', 'y')`;
  await sql`insert into doctrine_refit (fit_id, place, name, esf) select id, 1, 'Refit', 'z' from doctrine_fit`;
  await sql`insert into readiness (room_id, character_id, doctrine_fit_id, can_fly, ready, skills_at, assets_at, build) select ${room!.id}, ${MARA}, id, true, false, now(), now(), '14.0.0' from doctrine_fit`;
  await sql`insert into readiness_asked (room_id, character_id, doctrine_id, version_id, day, doctrine, fits) values (${room!.id}, ${MARA}, ${doctrine!.id}, ${version!.id}, '2026-01-01', 'Doktrin', 1)`;
  const account = JSON.parse(await whole(await exportAccount(sql, accountId)));
  const { state, ...begun } = account.doctrines[0];
  const [membership] = account.characters[0].rooms.memberships;
  const [answer] = membership.answers;
  const exported = {
    readiness: { ...answer, skillsAt: new Date(answer.skillsAt).toISOString(), assetsAt: new Date(answer.assetsAt).toISOString() },
    account: account.account,
    character: account.characters[0],
    character_token: account.characters[0],
    character_data: account.characters[0].data[0],
    // A day as the database driver reads it.
    readiness_asked: { ...membership.asked[0], day: new Date(membership.asked[0].day).toISOString() },
    asset: account.characters[0].assets[0],
    built_ship: account.characters[0].ships[0],
    own_ship: account.characters[0].ownShips[0],
    place_name: account.characters[0].placeNames[0],
    structure_access: account.characters[0].structures[0],
    market_place: account.places[0],
    shopping_list: account.lists[0],
    shopping_item: account.lists[0].items[0],
    fit: account.fits[0],
    fit_version: account.fits[0].versions[0],
    fit_link: account.fits[0].links[0],
    session: account.sessions[0],
    security_event: account.events[0],
    ai_consent: account.aiConsent[0],
    ai_key: account.aiKey,
    ai_question: account.questions[0],
    ai_used: account.freeQuestions[0],
    ai_share: account.aiShares[0],
    // The time as the database writes it into JSON.
    ai_share_log: { ...account.aiShares[0].log[0], at: new Date(account.aiShares[0].log[0].at).toISOString() },
    ai_reached: account.aiReached[0],
    ai_refusal: account.aiRefusals[0],
    ai_notice: account.aiNotices[0],
    membership,
    // The date as the database writes it into JSON.
    appointment: { ...membership.appointments[0], at: new Date(membership.appointments[0].at).toISOString() },
    room: { ...membership, ...account.circles[0] },
    invitation: Object.fromEntries(Object.entries(account.circles[0].invitations[0] as Record<string, string>).map(([key, at]) => [key, new Date(at).toISOString()])),
    room_ban: { ...account.circles[0].banned[0], at: new Date(account.circles[0].banned[0].at).toISOString() },
    room_guest: { ...account.circles[0].invited[0], at: new Date(account.circles[0].invited[0].at).toISOString() },
    room_ended: account.characters[0].rooms.endedMemberships[0],
    room_declined: account.characters[0].rooms.declined[0],
    circle_seen: account.invitedCircles[0],
    doctrine: { ...begun, ...state },
    doctrine_version: state,
    doctrine_position: state.positions[0],
    doctrine_fit: state.positions[0].fits[0],
    doctrine_refit: state.positions[0].fits[0].refits[0],
  } as Record<string, object>;
  /** Columns whose key in the export is not their own name in camel case. */
  const RENAMED: Record<string, string> = { 'asset.copy': 'blueprintCopy', 'character_token.updated_at': 'permissionsUpdatedAt', 'fit.parent_id': 'refitOf', 'doctrine.created_by': 'characterId', 'doctrine_version.number': 'version' };
  /** With the reason. */
  const LEFT_OUT: Record<string, string> = {
    'character.account_id': 'the export is of one account',
    'character.owner_hash': 'owner value of EVE',
    'character.affiliation_failures': 'counter for the pauses between calls',
    'asset.character_id': 'given by the character it is listed in',
    'asset.kind': 'always the same',
    'built_ship.character_id': 'given by the character it is listed in',
    'built_ship.kind': 'always the same',
    'own_ship.character_id': 'given by the character it is listed in',
    'own_ship.kind': 'always the same',
    'place_name.character_id': 'given by the character it is listed in',
    'character_data.kind': 'one of several rows, see the test above',
    'character_token.character_id': 'given by the character it is listed in',
    'character_token.ciphertext': 'the token',
    'character_token.key_id': 'key id',
    'character_data.character_id': 'given by the character it is listed in',
    'character_data.etag': 'etag, of no use outside',
    'structure_access.character_id': 'given by the character it is listed in',
    'market_place.account_id': 'the export is of one account',
    'shopping_list.account_id': 'the export is of one account',
    'shopping_item.list_id': 'given by the list it is on',
    'session.token_hash': 'hash of the cookie',
    'session.account_id': 'the export is of one account',
    'fit.account_id': 'the export is of one account',
    'fit.origin_hash': 'hash',
    'fit.origin_listed': 'hash',
    'fit_version.fit_id': 'given by the fit it is listed in',
    'fit_link.id': 'internal',
    'fit_link.fit_id': 'given by the fit it is listed in',
    'fit_link.account_id': 'the export is of one account',
    'fit_link.token_hash': 'hash of the link',
    'security_event.id': 'internal counter over all accounts',
    'security_event.account_id': 'the export is of one account',
    'ai_consent.account_id': 'the export is of one account',
    'ai_key.account_id': 'the export is of one account',
    'ai_key.ciphertext': 'the key',
    'ai_key.key_id': 'key id',
    'ai_key.last4': 'part of the key',
    'ai_question.account_id': 'the export is of one account',
    'ai_question.payer_id': 'somebody else, or the account itself, which the export says',
    'ai_question.share_id': 'of somebody else',
    'ai_used.owner_hash': 'owner value of EVE',
    'ai_question.owner_hash': 'owner value of EVE',
    'ai_used.payer_id': 'somebody else',
    'ai_owner.character_id': 'of the operator and not of the player',
    'ai_owner.owner_hash': 'owner value of EVE',
    'ai_share.owner_hash': 'owner value of EVE, of somebody else',
    'ai_share.id': 'internal',
    'ai_share.giver_id': 'the export is of one account, and says when it is the operator',
    'ai_share_log.id': 'internal',
    'ai_share_log.share_id': 'given by the share it is listed in',
    'ai_refusal.id': 'internal',
    'ai_refusal.account_id': 'the export is of one account',
    'ai_refusal.giver_id': 'somebody else',
    'ai_reached.account_id': 'the export is of one account',
    'ai_reached.giver_id': 'somebody else',
    'ai_reached.share_id': 'of somebody else',
    'ai_notice.id': 'internal',
    'ai_notice.account_id': 'the export is of one account',
    'ai_notice.key_mark': 'hash of a key',
    'ai_question.month': 'given by the time it began',
    'ai_question.reserved': 'the same for every question, and over once it has ended',
    'membership.character_id': 'given by the character it is listed in',
    'readiness.room_id': 'given by the membership it is listed in',
    'readiness.character_id': 'given by the character it is listed in',
    'readiness_asked.room_id': 'given by the membership it is listed in',
    'readiness_asked.character_id': 'given by the character it is listed in',
    'appointment.room_id': 'given by the membership it is listed in',
    'appointment.character_id': 'given by the membership it is listed in',
    'appointment.by_character_id': 'somebody else',
    'room.eve_id': 'of the group and not of the player',
    'room.account_id': 'the export is of one account',
    'room.last_lead_id': 'only for the next choice of who leads',
    'room.offered_to': 'somebody else, the export says only that there is an offer',
    'invitation.id': 'internal',
    'invitation.room_id': 'given by the circle it is listed in',
    'invitation.token_hash': 'hash of the link',
    'room.empty_since': 'of the group and not of the player',
    'membership.as_guest': 'only for the end of the membership',
    'room_ban.room_id': 'given by the circle it is listed in',
    'room_ban.eve_id': 'somebody else, the name says who',
    'room_ban.by_character_id': 'somebody else',
    'room_ban.by_lead': 'only for who may lift it',
    'room_guest.room_id': 'given by the circle it is listed in',
    'room_guest.eve_id': 'somebody else, the name says who',
    'room_ended.id': 'internal',
    'circle_seen.account_id': 'the export is of one account',
    'room_ended.character_id': 'given by the character it is listed in',
    'room_declined.character_id': 'given by the character it is listed in',
    'doctrine.deleted_at': 'one that is deleted is not exported',
    'doctrine_version.id': 'internal',
    'doctrine_version.doctrine_id': 'given by the doctrine it is listed in',
    'doctrine_position.version_id': 'given by the doctrine it is listed in',
    'doctrine_position.place': 'given by the order',
    'doctrine_fit.version_id': 'given by the doctrine it is listed in',
    'doctrine_fit.position': 'given by the position it is listed in',
    'doctrine_fit.place': 'given by the order',
    'doctrine_refit.fit_id': 'given by the fit it is listed in',
    'doctrine_refit.place': 'given by the order',
    ...Object.fromEntries(['id', 'room_id', 'at', 'kind', 'actor_id', 'subject_id', 'role', 'doctrine_id', 'name'].map((name) => [`room_log.${name}`, 'belongs to the group, and names others'])),
    ...Object.fromEntries(['access_setting.one', 'access_setting.only_listed', ...['id', 'list', 'kind', 'eve_id', 'name', 'note', 'created_at'].map((name) => `access_entry.${name}`)].map((name) => [name, 'only in the export of the operator, see access.test.ts'])),
    'login_attempt.state_hash': 'login in progress for 10 minutes: hash of the state',
    'login_attempt.browser_hash': 'login in progress: hash of a cookie',
    'login_attempt.purpose': 'login in progress',
    'login_attempt.account_id': 'login in progress',
    'login_attempt.character_id': 'login in progress',
    'login_attempt.expires_at': 'login in progress',
    'login_attempt.used': 'login in progress',
  };
  const columns = await sql<{ table: string; column: string }[]>`
    select table_name as table, column_name as column from information_schema.columns
    where table_schema = 'public' and table_name not in ('migration', 'market_orders', 'library_fit', 'library_sighting', 'library_day', 'library_price', 'type_price', 'library_archive', 'library_video', 'library_youtube', 'npc_seen', 'structure_market', 'structure_order', 'packaged_volume', 'ai_month', 'eve_group')
      and table_name in (select table_name from information_schema.tables where table_type = 'BASE TABLE')`;
  const names = columns.map(({ table, column }) => `${table}.${column}`);
  expect(Object.keys(LEFT_OUT).filter((name) => !names.includes(name))).toEqual([]);

  for (const { table, column } of columns) {
    const name = `${table}.${column}`;
    if (name in LEFT_OUT) continue;
    const key = RENAMED[name] ?? column.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());
    expect(exported[table], name).toHaveProperty(key);
    const [row] = await sql`select ${sql(column)} as value from ${sql(table)}
      ${table === 'character' ? sql`where id = ${MARA}` : sql``} limit 1`;
    expect((exported[table] as Record<string, unknown>)[key], name).toEqual(JSON.parse(JSON.stringify(row!.value)));
  }
});

test('the export has a limit per account', async () => {
  const browser = await app.loginAs(MARA);
  for (let n = 0; n < 10; n++) expect((await browser.fetch('/konto/export')).status).toBe(200);
  expect((await browser.fetch('/konto/export')).status).toBe(429);
  expect((await (await app.loginAs(ALPHA)).fetch('/konto/export')).status).toBe(200);
});

test('deleting needs the typed name of the character that is logged in', async () => {
  const { browser } = await crew();
  await post(browser, '/crew?/loginRight', { character: String(ALPHA), allowed: 'true' });
  const alt = await app.loginAs(ALPHA);
  const before = await rows();
  for (const name of ['Mara Testpilot', 'alpha testpilot', 'Alpha  Testpilot', '']) {
    const response = await remove(alt, name);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Der Name stimmt nicht. Es wurde nichts gelöscht.');
  }
  expect(await rows()).toEqual(before);
  expect(revocations()).toHaveLength(0);

  // Also without a main.
  await sql`update account set main_character_id = null`;
  const response = await remove(alt, '  Alpha Testpilot ');
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('Dein Konto ist gelöscht.');
  expect(await sql`select from account`).toHaveLength(0);
});

test('deleting revokes every token and leaves no row but anonymous events', async () => {
  const { browser, tokens } = await crew();
  const other = await app.loginAs(MARA);
  await post(browser, '/crew?/link');
  const response = await remove(browser, 'Mara Testpilot');
  const html = await response.text();
  expect(html).toContain('Dein Konto ist gelöscht.');
  expect(html).not.toContain('Third-Party Applications');
  expect(html).not.toContain('Angemeldet als');
  expect(browser.cookies.has('__Host-session')).toBe(false);
  expect(await isLoggedIn(other)).toBe(false);
  // The second login has replaced Mara's.
  const revoked = revocations().map(({ body }) => new URLSearchParams(body).get('token'));
  expect(revoked).toHaveLength(2);
  expect(revoked).toContain(tokens[1]);
  expect(revoked).not.toContain(tokens[0]);
  expect(Object.keys(await rows())).toEqual(['security_event']);
  expect(await sql`select from security_event where account_id is not null`).toHaveLength(0);
  expect(await events()).toEqual([{ account_id: null, kind: 'account_deleted' }]);
});

test('nothing kept in memory is of any use after the deletion', async () => {
  const { accountId, fitId } = await crew();
  eve.characters.find(({ id }) => id === MARA)!.fittings = [];
  expect(await accessToken(sql, accountId, MARA, SCOPES[0]!)).toBeTruthy();
  expect(await listGameFits(sql, accountId, MARA)).toEqual([]);
  const written = (await prepareGameFit(sql, accountId, MARA, fitId))!;
  expect(await writeGameFit(sql, accountId, MARA, fitId, true, written.confirmation)).toHaveProperty('fittingId');
  const open = (await prepareGameFit(sql, accountId, MARA, fitId))!;
  eve.requests.length = 0;

  expect(await deleteAccount(sql, accountId)).toEqual({ deleted: true, notRevoked: [] });
  await expect(accessToken(sql, accountId, MARA, SCOPES[0]!)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  await expect(listGameFits(sql, accountId, MARA)).rejects.toMatchObject({ code: 'NOT_GRANTED' });
  expect(await writeGameFit(sql, accountId, MARA, fitId, true, open.confirmation)).toBeNull();
  expect(eve.requests.filter(({ route }) => route.includes('characters'))).toHaveLength(0);
});

test('deleting works while EVE is down and names what stays open', async () => {
  const { browser } = await crew();
  const repair = eve.fail(REVOKE, 503);
  try {
    const response = await remove(browser, 'Mara Testpilot');
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('Alpha Testpilot und Mara Testpilot');
    expect(html).toContain('Third-Party Applications');
    expect(await sql`select from account`).toHaveLength(0);
  } finally {
    repair();
  }
});

test('deleting waits at most 10 seconds for EVE, also with many characters', async () => {
  const { accountId } = await crew();
  const repair = eve.fail(REVOKE, 0);
  // Longer than every timeout of a single request.
  const slow = vi.spyOn(getSso(), 'revoke').mockImplementation(() => new Promise(() => {}));
  try {
    const start = Date.now();
    const { notRevoked } = await deleteAccount(sql, accountId);
    expect(notRevoked.toSorted()).toEqual(['Alpha Testpilot', 'Mara Testpilot']);
    expect(Date.now() - start).toBeGreaterThanOrEqual(9_900);
    expect(Date.now() - start).toBeLessThan(12_000);
  } finally {
    slow.mockRestore();
    repair();
  }
}, 20_000);

test('a lock that is not free in time deletes nothing and revokes nothing', async () => {
  const { browser } = await crew();
  // The fixture knows of a share that has ended, and the first page says so.
  await page(browser);
  const before = await rows();
  eve.requests.length = 0;
  // What a refresh holds while EVE answers, here of the second character, after the first token is taken.
  await sql.begin(async (tx) => {
    await tx`select from character where id = ${ALPHA} for key share`;
    await tx`select from character_token where character_id = ${ALPHA} for update`;
    const response = await remove(browser, 'Mara Testpilot');
    expect(response.status).toBe(503);
  });
  expect(await rows()).toEqual(before);
  expect(revocations()).toHaveLength(0);
  expect(await isLoggedIn(browser)).toBe(true);
}, 20_000);

/**
 * Starts `first`, holds it just before its event is written, starts `second`, which then waits for the account, and
 * lets both finish.
 */
async function inOrder(first: () => Promise<Response>, ...second: (() => Promise<Response>)[]): Promise<Response[]> {
  let results!: Promise<Response[]>;
  await sql.begin(async (tx) => {
    await tx`lock table security_event in exclusive mode`;
    const started = first();
    await vi.waitFor(async () => expect(await lockWaiters()).toBe(1), 4000);
    const others = second.map((call) => call());
    await vi.waitFor(async () => expect(await lockWaiters()).toBe(1 + second.length), 4000);
    results = Promise.all([started, ...others]);
  });
  return results;
}

test('a login and a link that come during the deletion leave nothing in the old account', async () => {
  const { browser, accountId } = await crew();
  const linking = await linkCallback(browser, NEULING);
  const visitor = app.client();
  const login = await visitor.callbackFor(MARA);
  const [deleted, linked, loggedIn] = await inOrder(
    () => remove(browser, 'Mara Testpilot'),
    () => browser.fetch(linking),
    () => visitor.fetch(login),
  );
  expect([deleted!.status, linked!.status, loggedIn!.status]).toEqual([200, 400, 303]);
  // The login made a new account.
  const account = await accountOf(MARA);
  expect(account).not.toBe(accountId);
  expect(await sql`select id, account_id from character`).toEqual([{ id: MARA, account_id: account }]);
  expect(await sql`select character_id from character_token`).toEqual([{ character_id: MARA }]);
  expect(await sql`select from fit`).toHaveLength(0);
});

test('a deletion that comes during a link takes the linked character along', async () => {
  const { browser } = await crew();
  const linking = await linkCallback(browser, NEULING);
  const [linked, deleted] = await inOrder(
    () => browser.fetch(linking),
    () => remove(browser, 'Mara Testpilot'),
  );
  expect([linked!.status, deleted!.status]).toEqual([303, 200]);
  expect(Object.keys(await rows())).toEqual(['security_event']);
});

test('a deletion that comes during a login ends the new session too', async () => {
  const { browser } = await crew();
  const visitor = app.client();
  const login = await visitor.callbackFor(MARA);
  const [loggedIn, deleted] = await inOrder(
    () => visitor.fetch(login),
    () => remove(browser, 'Mara Testpilot'),
  );
  expect([loggedIn!.status, deleted!.status]).toEqual([303, 200]);
  expect(await isLoggedIn(visitor)).toBe(false);
  expect(Object.keys(await rows())).toEqual(['security_event']);
});

test('a deletion that comes while a character is granted anew revokes the new token too', async () => {
  const { browser, tokens } = await crew();
  const start = await post(browser, '/crew?/renew', { character: String(ALPHA) });
  const callback = await answerEve(start.headers.get('location')!, ALPHA);
  eve.requests.length = 0;
  const [granted, deleted] = await inOrder(
    () => browser.fetch(callback),
    () => remove(browser, 'Mara Testpilot'),
  );
  expect([granted!.status, deleted!.status]).toEqual([303, 200]);
  const revoked = revocations().map(({ body }) => new URLSearchParams(body).get('token'));
  // Mara's and the new one of Alpha, which replaced the old one.
  expect(revoked).toHaveLength(2);
  expect(revoked).toContain(tokens[0]);
  expect(revoked).not.toContain(tokens[1]);
  expect(Object.keys(await rows())).toEqual(['security_event']);
});

const whole = (stream: ReadableStream<Uint8Array>) => new Response(stream).text();

test('deleting one account leaves another alone', async () => {
  const { browser, accountId, fitId } = await crew();
  const cached = await accessToken(sql, accountId, MARA, SCOPES[0]!);
  const before = await contents(sql);

  await app.loginAs(NEULING);
  const token = await giveToken(NEULING);
  const other = await accountOf(NEULING);
  await createFit(sql, other, await readFit(RIFTER), { origin: 'text' });
  eve.requests.length = 0;
  expect(await deleteAccount(sql, other)).toEqual({ deleted: true, notRevoked: [] });

  expect(revocations().map(({ body }) => new URLSearchParams(body).get('token'))).toEqual([token]);
  const { security_event: events, ...after } = await contents(sql);
  const { security_event: known, ...expected } = before;
  expect(after).toEqual(expected);
  for (const row of known!) expect(events).toContainEqual(row);
  expect(events!.filter((row) => row.account_id !== null)).toHaveLength(known!.length);

  eve.requests.length = 0;
  expect(await accessToken(sql, accountId, MARA, SCOPES[0]!)).toBe(cached);
  expect(eve.requests).toHaveLength(0);
  expect(await isLoggedIn(browser)).toBe(true);
  expect(await getFit(sql, accountId, fitId)).toMatchObject({ name: 'My fit', newest: 2 });
});

/** Fits with 50 versions of 60 KB each: 3 MB per fit. */
async function largeFits(accountId: string, count: number): Promise<void> {
  await sql`
    insert into fit (account_id, name, ship_type_id, origin, created_at)
    select ${accountId}, 'Large ' || n, 587, 'text', now() + n * interval '1 second' from generate_series(1, ${count}::int) n`;
  await sql`
    insert into fit_version (fit_id, number, ship_type_id, esf)
    select id, number, 587, repeat('x', 60000) from fit, generate_series(1, 50) number
    where account_id = ${accountId} and name like 'Large %'`;
}
/** An export that counts its transactions. The one with the number `broken` fails. */
async function counted(accountId: string, broken = 0) {
  const counter = { reads: 0 };
  const begin = (...args: [string, never]) =>
    ++counter.reads === broken ? Promise.reject(new Error('The database is gone')) : sql.begin(...args);
  const query = (...args: [TemplateStringsArray, never]) => sql(...args);
  const reader = (await exportAccount(Object.assign(query, { begin }) as unknown as Sql, accountId)).getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  const next = async () => {
    const { done, value } = await reader.read();
    if (!done) chunks.push(decoder.decode(value));
    return !done;
  };
  return { counter, reader, chunks, next };
}
async function newAccount(): Promise<string> {
  await app.loginAs(MARA);
  return accountOf(MARA);
}

test('the export reads one fit at a time, only when asked, and holds no transaction', async () => {
  const accountId = await newAccount();
  await largeFits(accountId, 5);
  const { counter, chunks, next } = await counted(accountId);
  // The head and the first fit.
  await next();
  await next();
  await sleep(200);
  expect(counter.reads).toBe(2);
  const busy = await sql`
    select from pg_stat_activity where datname = current_database() and state <> 'idle' and pid <> pg_backend_pid()`;
  expect(busy).toHaveLength(0);

  // What has not been read yet is not in memory: changes still arrive.
  await sql`update fit set name = 'Changed' where name in ('Large 2', 'Large 3', 'Large 4')`;
  await sql`delete from fit where name = 'Large 5'`;
  while (await next());
  const { fits } = JSON.parse(chunks.join(''));
  expect(fits.map(({ name }: { name: string }) => name)).toEqual(['Large 1', 'Changed', 'Changed', 'Changed']);
  expect(fits.map(({ versions }: { versions: unknown[] }) => versions.length)).toEqual([50, 50, 50, 50]);
  expect(Math.max(...chunks.map((chunk) => chunk.length))).toBeLessThan(3_200_000);
});

test('the export reads one doctrine at a time, and leaves out one that is gone meanwhile', async () => {
  const accountId = await newAccount();
  const [room] = await sql`insert into room (kind, name, account_id) values ('friends', 'Kreis', ${accountId}) returning id`;
  await sql`insert into membership (room_id, character_id) values (${room!.id}, ${MARA})`;
  await sql`update room set lead_character_id = ${MARA}`;
  await sql`insert into doctrine (room_id, created_by, created_at) select ${room!.id}, ${MARA}, now() + n * interval '1 second' from generate_series(1, 4) n`;
  await sql`insert into doctrine_version (doctrine_id, name, note) select id, 'Doktrin ' || row_number() over (order by created_at), repeat('x', 5000) from doctrine`;
  const { counter, chunks, next } = await counted(accountId);
  await next();
  await next();
  await sleep(200);
  expect(counter.reads).toBe(2);
  await sql`update doctrine_version set name = 'Changed' where name in ('Doktrin 2', 'Doktrin 4')`;
  await sql`delete from doctrine where id in (select doctrine_id from doctrine_version where name = 'Doktrin 3')`;
  while (await next());
  const { doctrines, fits } = JSON.parse(chunks.join(''));
  expect(doctrines.map(({ state }: { state: { name: string } }) => state.name)).toEqual(['Doktrin 1', 'Changed', 'Changed']);
  expect(fits).toEqual([]);
  expect(chunks.filter((chunk) => chunk.includes('x'.repeat(5001)))).toEqual([]);
  expect(chunks.filter((chunk) => chunk.includes('"state"'))).toHaveLength(3);
});

test('a cancelled export stops reading', async () => {
  const accountId = await newAccount();
  await largeFits(accountId, 3);
  const { counter, reader, next } = await counted(accountId);
  await next();
  await next();
  await reader.cancel();
  await sleep(200);
  expect(counter.reads).toBe(2);
});

test('an export that fails in the middle does not end as valid JSON', async () => {
  const accountId = await newAccount();
  await largeFits(accountId, 3);
  const { chunks, next } = await counted(accountId, 3);
  await expect((async () => { while (await next()); })()).rejects.toThrow('The database is gone');
  expect(chunks.length).toBeGreaterThan(0);
  expect(() => JSON.parse(chunks.join(''))).toThrow();
});

test('an export sends nothing more once the account is deleted', async () => {
  const accountId = await newAccount();
  await largeFits(accountId, 3);
  const { chunks, next } = await counted(accountId);
  await next();
  await next();
  await deleteAccount(sql, accountId);
  await expect(next()).rejects.toThrow();
  expect(chunks).toHaveLength(2);
});

test('a download breaks off when the account is deleted while it runs', async () => {
  const browser = await app.loginAs(MARA);
  const accountId = await accountOf(MARA);
  await largeFits(accountId, 8);
  const response = await browser.fetch('/konto/export');
  const reader = response.body!.getReader();
  await reader.read();
  await sleep(300);
  await deleteAccount(sql, accountId);
  await expect((async () => { while (!(await reader.read()).done); })()).rejects.toThrow();
}, 20_000);

// One at a time, because only two changes of an account run at once.
test.each<[string, Record<string, string>]>([
  ['/crew?/link', {}],
  ['/crew?/renew', { character: String(ALPHA) }],
  ['/fits?/create', { text: RIFTER }],
  ['/fits?/importGame', { character: String(MARA), fitting: '7' }],
])('starting %s while the account is deleted answers like a missing session', async (path, fields) => {
  const { browser } = await crew();
  eve.characters.find(({ id }) => id === MARA)!.fittings = [
    { fitting_id: 7, name: 'From the game', description: '', ship_type_id: 587, items: [] },
  ];
  const [deleted, started] = await inOrder(
    () => remove(browser, 'Mara Testpilot'),
    () => post(browser, path, fields),
  );
  expect(deleted!.status).toBe(200);
  expect([started!.status, started!.headers.get('location')]).toEqual([303, '/']);
  expect(started!.headers.getSetCookie().join()).toMatch(/__Host-session=;.*Max-Age=0/);
  expect(Object.keys(await rows())).toEqual(['security_event']);
}, 20_000);

test('a second deletion that arrives just before the first is done ends the session', async () => {
  const { browser, accountId } = await crew();
  const output = app.stdout().length;
  // Holds the second click after its session is read, and before the name of the character is: its form is still on the way.
  const sent = Promise.withResolvers<void>();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      // The head of the request only leaves with the first piece.
      controller.enqueue(new TextEncoder().encode('name=Mara+'));
      await sent.promise;
      controller.enqueue(new TextEncoder().encode('Testpilot'));
      controller.close();
    },
  });
  // Reading the session notes the visit.
  await sql`update session set last_seen_at = now() - interval '1 hour'`;
  const second = browser.fetch('/konto?/delete', { method: 'POST', body, duplex: 'half', headers: { 'content-type': 'application/x-www-form-urlencoded' } } as RequestInit);
  await vi.waitFor(async () => expect(await sql`select from session where last_seen_at > now() - interval '1 minute'`).toHaveLength(1), 4000);
  // It is read twice, one right after the other.
  await sleep(300);
  await sql`delete from account where id = ${accountId}`;
  sent.resolve();
  const response = await second;
  expect([response.status, response.headers.get('location')]).toEqual([303, '/']);
  expect(browser.cookies.has('__Host-session')).toBe(false);
  expect(app.stdout().slice(output)).not.toContain('request failed');
});

test('an export that breaks off leaves a log line without content', async () => {
  const { accountId } = await crew();
  const lines = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const reader = (await exportAccount(sql, accountId)).getReader();
    await reader.read();
    await sql`delete from account where id = ${accountId}`;
    await expect(reader.read()).rejects.toThrow();
    expect(lines).toHaveBeenCalledTimes(1);
    const line = lines.mock.calls[0]![0] as string;
    expect(JSON.parse(line)).toMatchObject({ level: 'error', event: 'export failed' });
    for (const content of [accountId, 'Testpilot', 'My fit', 'My note']) expect(line).not.toContain(content);
  } finally {
    lines.mockRestore();
  }
});
