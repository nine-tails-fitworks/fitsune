// What an FC gets about others, over the pages: against members whose skills and things are known to the test.
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { FLYABLE } from '../helpers.ts';
import { ALPHA, FIDO, HANNA, MANJA, MARA, place, placeRoom, post, startRooms, type RoomWorld } from './room-cast.ts';

const SCOPES = ['esi-skills.read_skills.v1', 'esi-clones.read_implants.v1', 'esi-assets.read_assets.v1'];
/** Of Alpha: a place, an amount and a level nobody else has. */
const PLACE = 'structure:1035000004711';
const AMOUNT = 7_654_321;

let world: RoomWorld;
let [room, doctrine, hidden, draft, alpha] = ['', '', '', '', ''];
beforeAll(async () => {
  world = await startRooms();
  const { app, sql } = world;
  const clients = { mara: await app.loginAs(MARA), manja: await app.loginAs(MANJA), fido: await app.loginAs(FIDO), alpha: await app.loginAs(ALPHA) };
  await Promise.all(Object.values(clients).map((client) => client.fetch('/gruppen')));
  await vi.waitFor(async () => expect(await sql`select from character where corporation_id is null or owner_confirmed_at <= corporation_since`).toHaveLength(0), { timeout: 20_000 });
  room = await placeRoom(sql, 'corporation', [MARA, MANJA, FIDO, ALPHA]);
  await sql`insert into appointment (room_id, character_id, role) values (${room}, ${FIDO}, 'fc'), (${room}, ${MANJA}, 'manager')`;
  alpha = (await sql`select account_id from character where id = ${ALPHA}`)[0]!.account_id as string;
  // An alt in the same room, which shares too.
  await place(sql, HANNA, { account: alpha, name: 'Hanna Testpilot' });
  await sql`insert into membership (room_id, character_id) values (${room}, ${HANNA})`;
  [doctrine, hidden, draft] = [await made('Offen', 1), await made('Nur FCs', 1, 'fcs'), await made('Im Entwurf', null)];

  const { sde } = initEngineFromFiles();
  const all5 = allSkills(sde, 5);
  const gunnery = sde.typeByName('Gunnery')!.id;
  for (const [id, skills] of [[ALPHA, { ...all5, [gunnery]: 2 }], [HANNA, all5]] as const) {
    await sql`insert into character_token (character_id, ciphertext, key_id, scopes) values (${id}, 'x', 'k1', ${SCOPES}) on conflict (character_id) do update set scopes = excluded.scopes`;
    await sql`delete from character_data where character_id = ${id}`;
    await sql`insert into character_data (character_id, kind, data, expires_at) values
      (${id}, 'skills', ${sql.json(skills)}, now() + interval '1 hour'), (${id}, 'implants', '[]', now() + interval '1 hour'), (${id}, 'assets', '{}', now() + interval '1 hour')`;
    await sql`insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity) values (${id}, 587, ${PLACE}, false, false, false, ${AMOUNT})`;
  }
}, 120_000);
afterAll(() => world?.stop());

async function made(name: string, number: number | null, visibility = 'all'): Promise<string> {
  const { sql } = world;
  const [row] = await sql`insert into doctrine (room_id, visibility) values (${room}, ${visibility}) returning id`;
  const [version] = await sql`insert into doctrine_version (doctrine_id, number, published_at, name) values (${row!.id}, ${number}, ${number && new Date()}, ${name}) returning id`;
  await sql`insert into doctrine_position (version_id, place, role, count, required) values (${version!.id}, 1, 'logistics', 1, true)`;
  await sql`insert into doctrine_fit (version_id, position, place, key, name, ship_type_id, esf) values (${version!.id}, 1, 1, gen_random_uuid(), 'Fit', 587, ${FLYABLE})`;
  return row!.id as string;
}

test('no page, answer, log or export of others has more than a name, yes, no or unknown', async () => {
  const { app, sql } = world;
  const own = await app.loginAs(ALPHA);
  const share = (character: number, what: string, on = 'true') => post(own, `/gruppen/${room}?/share&freigaben`, { character: String(character), what, on });
  const others = { fido: await app.loginAs(FIDO), manja: await app.loginAs(MANJA), mara: await app.loginAs(MARA) };

  // Before anybody shares there is nothing but the count.
  const before = await (await others.fido.fetch(`/doktrin/${doctrine}`)).text();
  expect(before).toContain('Noch gibt niemand etwas frei');
  expect(before).not.toMatch(/Alpha Testpilot|Hanna Testpilot/);

  for (const [character, what] of [[ALPHA, 'fly'], [ALPHA, 'ready'], [HANNA, 'fly']] as const) expect((await share(character, what)).status).toBe(200);
  for (const values of [{ what: 'skills', on: 'true' }, { what: 'fly', on: 'yes' }, { what: 'fly' }]) {
    expect((await post(own, `/gruppen/${room}?/share`, { character: String(ALPHA), ...values } as Record<string, string>)).status).toBe(400);
  }

  await others.fido.fetch(`/doktrin/${doctrine}`);
  const state = async () => (await others.fido.fetch(`/doktrin/${doctrine}/stand`)).text();
  await vi.waitFor(async () => expect(JSON.parse(await state())).toEqual({ done: 2, of: 2, slow: 0 }), { timeout: 20_000, interval: 200 });

  const pages: string[] = [];
  const ledRoom = new Set<string>();
  for (const client of Object.values(others)) {
    for (const path of [`/doktrin/${doctrine}`, `/doktrin/${doctrine}/stand`, `/doktrin/${doctrine}/text`, `/doktrin/${hidden}`, `/doktrin/${draft}`, `/gruppen/${room}`, `/gruppen/${room}?freigaben`, '/konto/export']) {
      const text = await (await client.fetch(path)).text();
      pages.push(text);
      if (client === others.mara && path.startsWith('/gruppen/')) ledRoom.add(text);
    }
  }
  const [seen] = pages;
  expect(seen).toMatch(/Logistik: [^]{0,400}\d von 2 (kann|können) das fliegen/);
  // The page writes a name when its position is opened. Until then it is only in the data for that.
  expect(seen).not.toMatch(/(Alpha|Hanna) Testpilot</);
  expect(seen).toMatch(/name:"Alpha Testpilot",answers:\{"[\w-]+":\{fly:"(yes|no)",ready:"no",at:[^{}]+\}\}\}/);
  expect(seen).toMatch(/name:"Hanna Testpilot",answers:\{"[\w-]+":\{fly:"yes",ready:"not_shared",at:[^{}]+\}\}\}/);
  expect(seen).toContain('3 haben nichts freigegeben');
  // The data behind the page: only these words beside the name.
  expect(seen).not.toMatch(/characterId|account_?[iI]d|can_?[fF]ly|skills_?[aA]t|assets_?[aA]t|missingSkills|violations|asked:|rigs/);

  const [[at]] = [await sql`select fetched_at from character_data where character_id = ${ALPHA} and kind = 'skills'`];
  const secrets = [alpha, String(ALPHA), String(HANNA), '1035000004711', String(AMOUNT), '7.654.321', (at!.fetched_at as Date).toISOString(), 'fehlt zum'];
  for (const text of [...pages, app.stdout(), app.stderr()]) for (const secret of secrets) {
    // Who leads sees the members with their numbers in the forms for appointing them, as before.
    if (ledRoom.has(text) && [String(ALPHA), String(HANNA)].includes(secret)) continue;
    expect(text.includes(secret), `${secret} in ${text.slice(0, 80)}`).toBe(false);
  }
  // In the log of the server there is nothing about rooms or doctrines.
  for (const id of [room, doctrine, hidden, draft]) expect(app.stdout() + app.stderr()).not.toContain(id);
  // And nothing in the log of the room.
  expect((await sql`select kind from room_log`).map(({ kind }) => kind)).toEqual([]);

  // One for FCs and a draft say nothing about anybody.
  for (const id of [hidden, draft]) {
    const text = await (await others.fido.fetch(`/doktrin/${id}`)).text();
    expect(text).not.toMatch(/Wer kann das fliegen|Alpha Testpilot|Hanna Testpilot/);
    expect((await others.fido.fetch(`/doktrin/${id}/stand`)).status).toBe(404);
  }
  // A plain member sees the doctrine, and nothing about others.
  const member = await (await own.fetch(`/doktrin/${doctrine}`)).text();
  expect(member).not.toContain('Wer kann das fliegen');
  expect((await own.fetch(`/doktrin/${doctrine}/stand`)).status).toBe(404);

  // The own page says the same as that of the FC, and why it is worth a thought.
  const mine = await (await own.fetch(`/gruppen/${room}?freigaben`)).text();
  expect(mine).toContain('Viele Antworten zusammen verraten mehr');
  expect(mine).toMatch(/fliegen: (ja|nein), bereit: nein/);
  const words = (html: string) => [...html.matchAll(/fly:"\w+",ready:"\w+",at:[^{},]+/g)].map(([text]) => text);
  expect(words(seen!)).toHaveLength(2);
  expect(words(mine)).toEqual(words(seen!));
  // On the first page of the room there are only the switches, and nothing is asked for them.
  const front = await (await own.fetch(`/gruppen/${room}`)).text();
  expect(front).toContain('Meine Freigaben (3 an)');
  expect(words(front)).toEqual([]);

  // Off, and the next look of the FC has nothing of it.
  expect((await share(ALPHA, 'fly', 'false')).status).toBe(200);
  expect(await sql`select from readiness where character_id = ${ALPHA}`).toHaveLength(0);
  await share(ALPHA, 'ready', 'false');
  expect(await (await others.fido.fetch(`/doktrin/${doctrine}`)).text()).not.toContain('Alpha Testpilot');
  // Becoming one for FCs deletes the rest.
  expect((await post(others.manja, `/doktrin/${doctrine}?/visibility`, { visibility: 'fcs' })).status).toBe(200);
  expect(await sql`select from readiness`).toHaveLength(0);

  // Nobody can take a question back: its player still sees it, and the FC does not see that.
  const later = await (await own.fetch(`/gruppen/${room}?freigaben`)).text();
  expect(later).toContain('In den letzten 30 Tagen gefragt');
  expect(later).toContain('inzwischen gelöscht oder nur noch für FCs');
  for (const client of Object.values(others)) {
    for (const path of [`/gruppen/${room}`, `/gruppen/${room}?freigaben`, `/doktrin/${doctrine}`]) {
      expect(await (await client.fetch(path)).text(), path).not.toMatch(/In den letzten 30 Tagen gefragt|inzwischen gelöscht oder/);
    }
  }

  // Beside leaving there is a way to end it all, also while EVE does not say whose character it is and the room is closed.
  await share(HANNA, 'ready');
  expect(await (await own.fetch('/gruppen')).text()).toContain('Nichts mehr zeigen');
  await sql`update character set affiliation_checked_at = now() - interval '9 days', owner_confirmed_at = null where id = ${HANNA}`;
  expect((await post(own, '/gruppen?/hide', { room, character: String(HANNA) })).status).toBe(200);
  expect(await sql`select from membership where share_fly or share_ready`).toHaveLength(0);
  expect(await (await own.fetch('/gruppen')).text()).not.toContain('Nichts mehr zeigen');
});
