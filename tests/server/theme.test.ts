// How Fitsune looks: chosen here, or by the link of another site.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startRooms, type RoomWorld } from './room-cast.ts';

let world: RoomWorld;
beforeAll(async () => {
  world = await startRooms();
}, 120_000);
afterAll(() => world?.stop());

const CENTRAL = /^design=central;(?=.*Max-Age=31536000)(?=.*Path=\/)(?=.*HttpOnly)(?=.*Secure)(?=.*SameSite=Lax)/i;

test('the theme is chosen on any page and stays, also without a login', async () => {
  const client = world.app.client();
  expect(await (await client.fetch('/')).text()).toContain('data-theme="werkstatt"');
  const chosen = await client.fetch('/design', { method: 'POST', headers: { referer: `${world.app.url}/bibliothek?schiff=587` }, body: new URLSearchParams({ design: 'central' }) });
  expect([chosen.status, chosen.headers.get('location')]).toEqual([303, '/bibliothek?schiff=587']);
  expect(chosen.headers.getSetCookie().join()).toMatch(CENTRAL);
  expect(await (await client.fetch('/')).text()).toContain('data-theme="central"');
  // A page with an error too.
  expect(await (await client.fetch('/gibt-es-nicht')).text()).toContain('data-theme="central"');
});

test.each([
  ['/?theme=central', '/'],
  ['/?theme=CENTRAL', '/'],
  ['/bibliothek?schiff=587&theme=central&typ=pvp', '/bibliothek?schiff=587&typ=pvp'],
  // A page for players who are logged in: it is kept, and then comes what always comes.
  ['/fits?theme=central', '/fits'],
  ['/gibt-es-nicht?theme=central', '/gibt-es-nicht'],
  ['/x/..//example.com/?theme=central', '/example.com/'],
  ['/%5Cexample.com?theme=central', '/%5Cexample.com'],
])('a link from outside sets it and goes on without it: %s', async (path, location) => {
  const client = world.app.client();
  const answer = await client.fetch(path);
  expect([answer.status, answer.headers.get('location'), answer.headers.get('cache-control')]).toEqual([303, location, 'private, no-store']);
  expect(answer.headers.getSetCookie().join()).toMatch(CENTRAL);
  expect(await (await client.fetch('/')).text()).toContain('data-theme="central"');
  // And back.
  await client.fetch('/?theme=workshop');
  expect(await (await client.fetch('/')).text()).toContain('data-theme="werkstatt"');
});

test.each(['', 'x', '"><script>', 'constructor', '__proto__'])('a theme nobody knows changes nothing: %s', async (theme) => {
  const answer = await world.app.client().fetch(`/?${new URLSearchParams({ theme })}`);
  expect([answer.status, answer.headers.getSetCookie()]).toEqual([200, []]);
  expect(await answer.text()).toContain('data-theme="werkstatt"');
  const posted = await world.app.client().fetch('/design', { method: 'POST', body: new URLSearchParams({ design: theme }) });
  expect([posted.status, posted.headers.getSetCookie()]).toEqual([400, []]);
  // Somebody has changed the cookie by hand.
  const client = world.app.client();
  client.cookies.set('design', encodeURIComponent(theme));
  expect(await (await client.fetch('/')).text()).toContain('data-theme="werkstatt"');
});

test('a form that is sent does not change it', async () => {
  const answer = await world.app.client().fetch('/auth/logout?theme=central', { method: 'POST' });
  expect(answer.headers.getSetCookie().join()).not.toContain('design=');
});
