// What a player who reads English is told about the login, the permissions and the end of the account, while others read German.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { ACCESS_TEXTS } from '../../src/lib/access.ts';
import { readLocaleFrom } from '../../src/lib/i18n.ts';
import type { Client } from './harness.ts';
import { startRooms, type RoomWorld } from './room-cast.ts';

const [MARA, ALPHA] = [90000001, 90000002];
let world: RoomWorld;
beforeAll(async () => void (world = await startRooms()), 120_000);
afterAll(() => world?.stop());
beforeEach(() => world.reset());

const english = { 'accept-language': 'en' };
const post = (client: Client, path: string, fields: Record<string, string>, headers: Record<string, string> = english) => client.fetch(path, { method: 'POST', headers, body: new URLSearchParams(fields) });
/** As it is read: without the marks of Svelte and with single spaces. */
const plain = (text: string) => text.replace(/<!--[^>]*-->/g, '').replace(/\s+/g, ' ');

test('a login that fails says why in the language of each one, also when many fail at once', async () => {
  const visitor = world.app.client();
  const [german, english] = ['Diese Anmeldung ist abgelaufen oder wurde schon benutzt. Starte sie noch einmal.', 'This login has expired or was already used. Start it again.'];
  const answers = await Promise.all(Array.from({ length: 20 }, async (_, i) => {
    const answer = await visitor.fetch('/auth/callback?state=x&code=y', { headers: { 'accept-language': i % 2 ? 'de' : 'en' } });
    return [answer.status, await answer.text()] as const;
  }));
  for (const [i, [status, text]] of answers.entries()) expect([status, text.includes(german), text.includes(english)], String(i)).toEqual([400, i % 2 === 1, i % 2 === 0]);
});

test('the permissions of a character are named in the language of each one, and a foreign character is an unknown one', async () => {
  const mara = await world.app.loginAs(MARA);
  await world.app.loginAs(ALPHA);
  const crew = async (language: string) => plain(await (await mara.fetch('/crew', { headers: { 'accept-language': language } })).text());
  const pages = await Promise.all(Array.from({ length: 10 }, (_, i) => crew(i % 2 ? 'de' : 'en')));
  for (const [i, page] of pages.entries()) {
    expect(page, String(i)).toContain(i % 2 ? 'Skills und Implantate für Mara Testpilot' : 'Skills and implants for Mara Testpilot');
    expect(page, String(i)).toContain(i % 2 ? '10 von 10 an' : '10 of 10 on');
  }
  const off = await post(mara, '/crew?/switch', { character: String(MARA), group: 'skills', on: 'false' });
  expect(plain(await off.text())).toContain('Switched off: Skills and implants. Fitsune no longer uses this and has deleted the data that belongs to it.');
  // Nothing is stored for this one.
  const plainOff = await post(mara, '/crew?/switch', { character: String(MARA), group: 'killmails', on: 'false' });
  expect(plain(await plainOff.text())).toContain('Switched off: Killmails. Fitsune no longer uses this.');

  const refused = await Promise.all([ALPHA, 95000000].map(async (character) => {
    const answer = await post(mara, '/crew?/unlink', { character: String(character) });
    return [answer.status, (await answer.text()).replaceAll(/nonce[-"=\w+/]*|__sveltekit_\w+|stamp:"\w+/g, '')];
  }));
  expect(refused[0]).toEqual(refused[1]);
  expect(refused[0]).toEqual([404, expect.stringContaining('This character is not in your crew.')]);
});

test('the account ends only with the typed name, in English, too', async () => {
  const mara = await world.app.loginAs(MARA);
  expect(plain(await (await mara.fetch('/konto', { headers: english })).text())).toContain('Type “Mara Testpilot” to confirm');
  const wrong = await post(mara, '/konto?/delete', { name: 'delete' });
  expect([wrong.status, plain(await wrong.text())]).toEqual([400, expect.stringContaining('The name is not right. Nothing was deleted.')]);
  const right = await post(mara, '/konto?/delete', { name: 'Mara Testpilot' });
  expect([right.status, plain(await right.text())]).toEqual([200, expect.stringContaining('Your account is deleted.')]);
  expect(await world.sql`select from character where id = ${MARA}`).toHaveLength(0);
});

test('who is turned away can delete in English, and only with the typed name', async () => {
  await world.app.loginAs(MARA);
  await world.sql`insert into access_entry (list, kind, eve_id, name) values ('blocked', 'character', ${MARA}, 'Mara Testpilot')`;
  try {
    const browser = world.app.client();
    expect((await browser.fetch(await browser.callbackFor(MARA))).headers.get('location')).toBe('/auth/abgelehnt');
    const page = plain(await (await browser.fetch('/auth/abgelehnt', { headers: english })).text());
    readLocaleFrom(() => 'en');
    expect(page).toContain(ACCESS_TEXTS.notWelcome);
    expect(page).toContain('Type “Mara Testpilot” to confirm');
    const wrong = await post(browser, '/auth/abgelehnt?/delete', { name: 'Mara' });
    expect([wrong.status, await wrong.text()]).toEqual([400, expect.stringContaining('The name is not right. Nothing was deleted.')]);
    const right = await post(browser, '/auth/abgelehnt?/delete', { name: 'Mara Testpilot' });
    expect([right.status, await right.text()]).toEqual([200, expect.stringContaining('Your data is deleted.')]);
    expect(await world.sql`select from character where id = ${MARA}`).toHaveLength(0);
  } finally {
    readLocaleFrom(() => 'de');
    await world.sql`delete from access_entry`;
  }
});

test('the privacy page and the log of a group say that the names of bans and invitations stay', async () => {
  const { clients, roomId } = await world.castRoom('friends');
  const page = async (path: string, language: string) => plain(await (await clients.lead.fetch(path, { headers: { 'accept-language': language } })).text());
  expect(await page('/datenschutz', 'de')).toContain('im Protokoll der Gruppe bleibt der Name bis zu 12 Monate, auch nach dem Aufheben und nachdem das Konto gelöscht ist');
  expect(await page('/datenschutz', 'en')).toContain('the log of the group keeps the name for up to 12 months, also after the end of the ban or invitation and after the account is deleted');
  expect(await page(`/gruppen/${roomId}`, 'de')).toContain('Bei Sperren und Einladungen bleibt der Name so lange wie der Eintrag, auch nach dem Aufheben und nachdem das Konto gelöscht ist.');
  expect(await page(`/gruppen/${roomId}`, 'en')).toContain('In entries about bans and invitations the name stays as long as the entry, also after the end of the ban or invitation and after the account is deleted.');
}, 60_000);

test('the privacy page names the cookies of the language and the theme in both languages', async () => {
  const page = async (language: string) => plain(await (await world.app.client().fetch('/datenschutz', { headers: { 'accept-language': language } })).text());
  expect(await page('de')).toContain('Ein drittes mit dem Namen „sprache“ gibt es auch ohne Anmeldung: Es merkt sich ein Jahr lang die Sprache, die du gewählt hast, und sonst nichts. Ein viertes mit dem Namen „design“ merkt sich genauso das Aussehen');
  expect(await page('en')).toContain('A third one with the name “sprache” exists without a login, too: for one year it remembers the language you have chosen, and nothing else. A fourth one with the name “design” remembers in the same way the look');
});
