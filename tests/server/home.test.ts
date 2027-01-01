// The start page: everybody sees only what is theirs, and it is also there without a database.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startApp } from './harness.ts';
import { EVERYBODY, startRooms, type Cast, type RoomWorld } from './room-cast.ts';

let world: RoomWorld;
beforeAll(async () => {
  world = await startRooms();
}, 120_000);
afterAll(() => world?.stop());

test.each(['corporation', 'friends'] as const)('of the doctrines of a room, only those for all, and only for who is in it: %s', async (kind) => {
  await world.reset();
  const cast: Cast = await world.castRoom(kind);
  const inside = ['member', 'moderator', 'fc', 'manager', 'formerLead', 'lead', kind === 'friends' ? 'friend' : 'reader'];
  for (const who of EVERYBODY) {
    const answer = await cast.clients[who].fetch('/');
    const text = await answer.text();
    expect(answer.status, who).toBe(200);
    expect(text.includes(`href="/doktrin/${cast.doctrines.open.id}"`), who).toBe(inside.includes(who));
    for (const secret of ['Geheimes für FCs', 'Geheimes und Gelöschtes', 'im Entwurf']) expect(text, `${who}: ${secret}`).not.toContain(secret);
    if (!inside.includes(who)) expect(text, who).not.toContain('Geheime Doktrin');
  }
  await world.sql`update doctrine set archived = true where id = ${cast.doctrines.open.id}`;
  expect(await (await cast.clients.lead.fetch('/')).text()).not.toContain('Geheime Doktrin');
}, 120_000);

test('fits and lists of others are not there', async () => {
  const [mine, other] = [await world.app.loginAs(90000001), await world.app.loginAs(90000002)];
  const accounts = await world.sql<{ id: number; account: string }[]>`select id::int, account_id as account from character where id in (90000001, 90000002)`;
  const account = accounts.find(({ id }) => id === 90000001)!.account;
  const [list] = await world.sql`insert into shopping_list (account_id, name) values (${account}, 'Nur meine Liste') returning id`;
  await world.sql`insert into shopping_item (list_id, type_id, quantity, position) values (${list!.id}, 34, 5, 1)`;
  expect(await (await mine.fetch('/')).text()).toContain('Nur meine Liste');
  expect(await (await other.fetch('/')).text()).not.toContain('Nur meine Liste');
  // Nothing is left to buy.
  await world.sql`update shopping_item set done = true where list_id = ${list!.id}`;
  expect(await (await mine.fetch('/')).text()).not.toContain('Nur meine Liste');
}, 60_000);

test('without a database the page is there and says what Fitsune is', async () => {
  const app = await startApp();
  try {
    const answer = await app.client().fetch('/');
    expect([answer.status, (await answer.text()).includes('Die Werkstatt für deine EVE-Online-Fittings.')]).toEqual([200, true]);
  } finally {
    await app.stop();
  }
}, 60_000);
