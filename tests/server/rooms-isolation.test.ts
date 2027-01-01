import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { contents } from './database.ts';
import { ROOM_ROUTES } from './room-routes.ts';
import { EVERYBODY, startRooms, type Kind, type RoomWorld, type Who } from './room-cast.ts';

let world: RoomWorld;
beforeAll(async () => void (world = await startRooms()), 120_000);
afterAll(() => world?.stop());
beforeEach(() => world.reset());

const NOWHERE = '00000000-0000-4000-8000-000000000000';
/** Never seen by who has no access, nor by a plain member. Nobody at all sees the one who only reads. */
const NAMES = ['Mara Testpilot', 'Alpha Testpilot', 'Fido Testpilot', 'Manja Testpilot', 'Dora Testpilot', 'Freya Testpilot', 'Nora Testpilot', 'Gero Testpilot', 'Ferry Testpilot', 'Rita Testpilot', 'Mila Testpilot', 'Bruno Testpilot'];
/** Tables of facts about the one who asks, which reading a page brings up to date. */
const FACTS = ['character', 'character_data', 'character_token', 'eve_group', 'session', 'account'];

const kinds: Kind[] = ['corporation', 'alliance', 'friends'];
test.each(ROOM_ROUTES.flatMap((entry) => kinds.map((kind) => ({ ...entry, kind }))))('$route, room of kind $kind: each of the cast gets what it may have', async ({ route, path, fields, expected, kind }) => {
  const cast = await world.castRoom(kind);
  const { sql } = world;
  /** What stands in the address of something that is not there. */
  const nowhere = (text: string) => [cast.roomId, ...Object.values(cast.doctrines).flatMap(({ id, fit }) => [id, fit])].reduce((rest, id) => rest.replaceAll(id, NOWHERE), text);
  const [method, address] = route.split(' ') as [string, string];
  const accounts = (await sql`select id from account`).map(({ id }) => id as string);
  const nameOf = new Map((await sql`select id, name from character`).map(({ id, name }) => [id as number, name as string]));
  const [ended] = await sql`select id from room_ended where character_id = ${cast.ids.former}`;
  const known = expected[kind];
  // First those who may not, because the others change something. The lead last.
  const order = EVERYBODY.toSorted((a, b) => Number(known[a] < 400 && a !== 'guest') - Number(known[b] < 400 && b !== 'guest') || Number(a === 'lead') - Number(b === 'lead'));
  for (const who of order) {
    const own = who === 'guest' ? 0 : cast.ids[who];
    const url = path?.(cast, who) ?? address;
    const send = (target: string) =>
      cast.clients[who].fetch(target, method === 'GET' ? {} : { method, body: new URLSearchParams(fields?.(cast, own, ended!.id as string)) });
    const before = await contents(sql);
    const response = await send(url);
    const answer = `${response.headers.get('location')}\n${await response.text()}`;
    expect(response.status, who).toBe(known[who]);
    if (who === 'guest' && known[who] === 303) expect(response.headers.get('location')).toBe('/');
    // Nobody is told about accounts, not even about the own one.
    for (const id of accounts) expect(answer, who).not.toContain(id);
    const joined = kind === 'corporation' ? ['reader', 'member', 'moderator', 'fc', 'manager', 'formerLead', 'lead'] : ['reader', 'member', 'moderator', 'fc', 'manager', 'formerLead', 'lead', kind === 'alliance' ? 'otherLead' : 'friend'];
    if (!joined.includes(who)) {
      expect(answer, who).not.toContain(cast.roomId);
      // Both have a notice with the name of the room, and nothing else.
      if (who !== 'former' && who !== 'banned') expect(answer, who).not.toContain('Geheimer Raum');
      expect(answer, who).not.toMatch(/Geheime Doktrin|Geheimer Fit/);
    }
    if (!joined.includes(who) || ['reader', 'member', 'moderator', 'formerLead', 'otherLead', 'friend'].includes(who)) expect(answer, who).not.toMatch(/Geheimes für FCs|im Entwurf/);
    if (who !== 'lead') expect(answer, who).not.toContain('Geheimes und Gelöschtes');
    // Once it has taken part, those who may see the members see it.
    if (who !== 'reader' && !route.endsWith('/join')) expect(answer, who).not.toContain('Rita Testpilot');
    if (who !== 'lead' && who !== 'manager' && who !== 'moderator') for (const name of NAMES.filter((one) => one !== nameOf.get(own))) expect(answer, `${who} ${name}`).not.toContain(name);
    if (known[who] >= 400) {
      const after = await contents(sql);
      for (const table of Object.keys(before).filter((name) => !FACTS.includes(name))) expect(after[table], `${who} ${table}`).toEqual(before[table]);
    }
    if (known[who] === 404 && path) {
      // Word for word what an unknown room gives.
      const unknown = await send(nowhere(url));
      const plain = (text: string) => nowhere(text).replaceAll(/nonce[-"=\w+/]*|__sveltekit_\w+|stamp:"\w+/g, '');
      expect([unknown.status, plain(`${unknown.headers.get('location')}\n${await unknown.text()}`)], who).toEqual([404, plain(answer)]);
    }
  }
});

test('the matrix knows everybody', () => {
  for (const { route, expected } of ROOM_ROUTES) for (const kind of kinds) expect(Object.keys(expected[kind]).toSorted(), route).toEqual(EVERYBODY.toSorted() satisfies Who[]);
});
