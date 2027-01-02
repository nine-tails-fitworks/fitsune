// Each answer is in the language of its player, also when several ask at once.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startRooms, type RoomWorld } from './room-cast.ts';

let world: RoomWorld;
beforeAll(async () => {
  world = await startRooms();
}, 120_000);
afterAll(() => world?.stop());

const page = async (headers: Record<string, string>) => (await world.app.client().fetch('/', { headers })).text();

test('the browser says the language, and the choice counts more', async () => {
  expect(await page({ 'accept-language': 'de-DE,de' })).toMatch(/<html lang="de" data-language="de" data-theme="werkstatt">[^]*Ohne Anmeldung ausprobieren/);
  expect(await page({ 'accept-language': 'en-US,en' })).toMatch(/<html lang="en" data-language="en" data-theme="werkstatt">[^]*Try it without logging in/);
  const client = world.app.client();
  const chosen = await client.fetch('/sprache', { method: 'POST', headers: { referer: `${world.app.url}/bibliothek?schiff=587` }, body: new URLSearchParams({ sprache: 'en' }) });
  expect([chosen.status, chosen.headers.get('location')]).toEqual([303, '/bibliothek?schiff=587']);
  expect(chosen.headers.getSetCookie().join()).toMatch(/^sprache=en;(?=.*HttpOnly)(?=.*Secure)(?=.*SameSite=Lax)/i);
  expect((await client.fetch('/sprache', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(400);
  // The client asks for German.
  expect(await (await client.fetch('/')).text()).toContain('<html lang="en" data-language="en" ');
  expect(await (await client.fetch('/gibt-es-nicht')).text()).toContain('Page not found');
});

test('many at once do not get the language of somebody else', async () => {
  const pages = await Promise.all(Array.from({ length: 40 }, (_, i) => page({ 'accept-language': i % 2 ? 'de' : 'en' })));
  for (const [i, text] of pages.entries()) expect([text.includes('Die Werkstatt für'), text.includes('The workshop for')], String(i)).toEqual(i % 2 ? [true, false] : [false, true]);
}, 60_000);

test.each([
  ['https://example.com/x', '/'],
  ['//example.com/x', '/'],
  ['/\\example.com', '/'],
  ['javascript:alert(1)', '/'],
  ['', '/'],
])('the way back never leaves Fitsune: %s', async (referer, location) => {
  const answer = await world.app.client().fetch('/sprache', { method: 'POST', headers: { referer }, body: new URLSearchParams({ sprache: 'de' }) });
  expect([answer.status, answer.headers.get('location')]).toEqual([303, location]);
});

test('an unknown language is refused and sets nothing', async () => {
  const answer = await world.app.client().fetch('/sprache', { method: 'POST', body: new URLSearchParams({ sprache: '<b>' }) });
  expect([answer.status, answer.headers.getSetCookie()]).toEqual([400, []]);
});

test('what the workbench asks the server for is refused in English', async () => {
  const client = await world.app.loginAs(90000001);
  const said = async (path: string) => {
    const answer = await client.fetch(path, { headers: { 'accept-language': 'en', accept: 'application/json' } });
    const text = await answer.text();
    return [answer.status, text.startsWith('{') ? (JSON.parse(text) as { message: string }).message : text];
  };
  expect(await said('/pilot/1')).toEqual([404, 'There are no skills for this character.']);
  expect(await said('/ziel/x')).toEqual([404, 'This fit does not exist.']);
  expect(await said('/daten/0/sde.dat')).toEqual([404, 'This game data does not exist.']);
  expect((await said('/werkbank?frage=x'))[1]).toContain('This proposal does not exist.');
});
