// What Discord and others show of a link to Fitsune.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startRooms, type RoomWorld } from './room-cast.ts';

let world: RoomWorld;
beforeAll(async () => {
  world = await startRooms();
}, 120_000);
afterAll(() => world?.stop());

const head = async (path: string, language?: string) => {
  // As a bot asks: without a login, and most name no language.
  const answer = await fetch(`${world.app.url}${path}`, { headers: { 'user-agent': 'Discordbot/2.0', ...(language && { 'accept-language': language }) } });
  return Object.fromEntries([...(await answer.text()).matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)"/g)].map(([, key, value]) => [key, value]));
};

test('a link has a title, a text and a picture that is there', async () => {
  const tags = await head('/');
  expect(tags).toMatchObject({ 'og:title': 'Fitsune: the workshop for EVE Online fittings', 'twitter:card': 'summary_large_image' });
  expect(tags['og:description']).toContain('Build fits');
  expect((await head('/', 'de'))['og:title']).toBe('Fitsune: die Werkstatt für EVE-Online-Fittings');
  expect(tags['og:image']).toBe(`${world.app.url}/preview.png`);
  const picture = await fetch(tags['og:image']!);
  expect([picture.status, picture.headers.get('content-type')]).toEqual([200, 'image/png']);
  const bytes = Buffer.from(await picture.arrayBuffer());
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([Number(tags['og:image:width']), Number(tags['og:image:height'])]);
});

test('a page that not everybody may read gives the same, and no placeholder is left', async () => {
  expect(await head('/doktrin/00000000-0000-4000-8000-000000000000')).toEqual(await head('/'));
  expect(await (await world.app.client().fetch('/ueber')).text()).not.toContain('%fitsune.');
});
