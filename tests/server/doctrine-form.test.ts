// The form of the editor, whose fields the sender chooses: none may hold up the server, and nobody reads what a fit was called before.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { RIFTER } from '../helpers.ts';
import { startRooms, type Cast, type RoomWorld } from './room-cast.ts';

let world: RoomWorld;
let cast: Cast;
beforeAll(async () => {
  world = await startRooms();
  cast = await world.castRoom('friends');
}, 120_000);
afterAll(() => world?.stop());

const STRANGE = '00000000-0000-4000-8000-000000000000';
test.each(['save', 'add', 'renew', 'publish'])('100,000 keys do not stop the server: %s', async (action) => {
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  for (const [who, id, status] of [['guest', STRANGE, 303], ['lead', STRANGE, 404], ['member', cast.doctrines.open.id, 404], ['lead', cast.doctrines.open.id, 400]] as const) {
    const start = performance.now();
    const answer = cast.clients[who].fetch(`/doktrin/${id}/bearbeiten?/${action}`, { method: 'POST', headers, body: 'key=&'.repeat(100_000), signal: AbortSignal.timeout(10_000) });
    expect((await answer).status, who).toBe(status);
    expect(performance.now() - start, who).toBeLessThan(3000);
  }
}, 60_000);

test('80,000 fits at once are refused before one is looked at, and 40 are not', async () => {
  const add = async (count: number) => (await cast.clients.lead.fetch(`/doktrin/${cast.doctrines.open.id}/bearbeiten?/add`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `revision=${await revision()}&name=D&note=&${'fit=x&'.repeat(count)}`,
  })).text();
  const revision = async () => (await world.sql`select revision from doctrine where id = ${cast.doctrines.open.id}`)[0]!.revision as number;
  expect(await add(80_000)).toContain('Mehr als 40 Fits auf einmal gehen nicht.');
  expect(await add(40)).toContain('Wähle Fits aus');
}, 30_000);

test('other fields without end cost no more than reading them', async () => {
  const keys = Array.from({ length: 40 }, () => `key=${crypto.randomUUID()}&`).join('');
  const start = performance.now();
  const answer = await cast.clients.lead.fetch(`/doktrin/${cast.doctrines.open.id}/bearbeiten?/save`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'x=&'.repeat(150_000) + keys, signal: AbortSignal.timeout(10_000),
  });
  expect(answer.status).toBe(409);
  expect(performance.now() - start).toBeLessThan(3000);
}, 30_000);

test('nobody but the FCs learns what a fit was called before, on no page', async () => {
  const { lead, member } = cast.clients;
  const post = (path: string, fields: Record<string, string>) => lead.fetch(path, { method: 'POST', body: new URLSearchParams(fields) });
  const made = async (answer: Promise<Response>) => (await answer).headers.get('location')!.split('/')[2]!;
  const id = await made(post(`/gruppen/${cast.roomId}?/createDoctrine`, { name: 'Umbenannt' }));
  const stored = async (doctrine: string) =>
    (await world.sql`select revision, doctrine_fit.id as fit, key from doctrine join doctrine_version on doctrine_id = doctrine.id left join doctrine_fit on version_id = doctrine_version.id where doctrine.id = ${doctrine}`)[0]!;
  const publish = async (doctrine: string) => {
    const { revision, key } = await stored(doctrine);
    const fields = { was: key, at: key, place: '1', count: '1', role: 'other', name: 'Neutral', note: '' };
    const answer = await post(`/doktrin/${doctrine}/bearbeiten?/publish`, {
      revision: String(revision), name: 'Umbenannt', note: '', change: '', key, ...Object.fromEntries(Object.entries(fields).map(([field, value]) => [`${field}.${key}`, value])),
    });
    expect(await answer.text()).toContain('Version 1 ist veröffentlicht.');
  };
  await post(`/doktrin/${id}/bearbeiten?/add`, { revision: String((await stored(id)).revision), name: 'Umbenannt', note: '', text: RIFTER.replace('Example', 'Alt von Erwin') });
  await publish(id);
  const copy = await made(post(`/doktrin/${id}?/copy`, { room: cast.roomId }));
  await publish(copy);
  for (const doctrine of [id, copy]) {
    const { fit } = await stored(doctrine);
    for (const [path, shows] of [
      [`/doktrin/${doctrine}`, 'Neutral'], [`/doktrin/${doctrine}/__data.json`, 'Neutral'], [`/doktrin/${doctrine}/text`, 'Neutral'], [`/doktrin/${doctrine}/text?fit=${fit}`, 'Neutral'],
      [`/doktrin/${doctrine}/text?einkauf=1`, ' 1'], [`/werkbank?doktrin=${fit}`, 'Neutral'], [`/werkbank/__data.json?doktrin=${fit}`, 'Neutral'],
      [`/flotte?doktrin=${doctrine}`, 'Neutral'], [`/flotte/__data.json?doktrin=${doctrine}`, 'Neutral'], [`/gruppen/${cast.roomId}`, doctrine],
    ] as const) {
      const answer = await member.fetch(path);
      const body = await answer.text();
      expect([path, answer.status, body.includes(shows), body.includes('Erwin')]).toEqual([path, 200, true, false]);
      if (path.includes('/text')) expect([answer.headers.get('content-type'), answer.headers.get('x-content-type-options')]).toEqual(['text/plain; charset=utf-8', 'nosniff']);
    }
  }
}, 60_000);

test('what is wrong is said in the language of each one, also at the same time, and a hidden doctrine is an unknown one in both', async () => {
  const [{ revision }] = (await world.sql`select revision from doctrine where id = ${cast.doctrines.open.id}`) as unknown as [{ revision: number }];
  const key = crypto.randomUUID();
  const save = async (language: string) => (await cast.clients.lead.fetch(`/doktrin/${cast.doctrines.open.id}/bearbeiten?/save`, {
    method: 'POST', headers: { 'accept-language': language }, body: new URLSearchParams({ revision: String(revision), name: 'D', note: '', key, [`name.${key}`]: 'x', [`role.${key}`]: 'other', [`count.${key}`]: '999' }),
  })).text();
  const [german, english] = ['Die Anzahl muss eine ganze Zahl von 1 bis 256 sein.', 'The number must be a whole number from 1 to 256.'];
  const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => save(i % 2 ? 'de' : 'en')));
  for (const [i, answer] of answers.entries()) expect([answer.includes(german), answer.includes(english)], String(i)).toEqual(i % 2 ? [true, false] : [false, true]);

  const plain = async (id: string) => {
    const answer = await cast.clients.foreign.fetch(`/doktrin/${id}`, { headers: { 'accept-language': 'en' } });
    return [answer.status, (await answer.text()).replaceAll(id, '').replaceAll(/nonce[-"=\w+/]*|__sveltekit_\w+|stamp:"\w+/g, '')];
  };
  const hidden = await plain(cast.doctrines.open.id);
  expect(hidden).toEqual(await plain(STRANGE));
  expect(hidden[1]).toContain('This doctrine does not exist.');
});

test('the file of the game becomes fits of the draft, and nothing of it is stored in the own fittings', async () => {
  const { sql } = world;
  const made = await cast.clients.lead.fetch(`/gruppen/${cast.roomId}?/createDoctrine`, { method: 'POST', body: new URLSearchParams({ name: 'Aus der Datei' }) });
  const id = made.headers.get('location')!.split('/')[2]!;
  const fitting = (name: string, ship = 'Rifter', module = '125mm Gatling AutoCannon II') =>
    `<fitting name="${name}"><description value="Geheime Notiz"/><shipType value="${ship}"/><hardware slot="hi slot 0" type="${module}"/><hardware qty="5" slot="cargo" type="Damage Control II"/></fitting>`;
  const add = async (who: 'lead' | 'member', file: string) => {
    const [{ revision }] = (await sql`select revision from doctrine where id = ${id}`) as unknown as [{ revision: number }];
    const body = new FormData();
    for (const [name, value] of Object.entries({ revision: String(revision), name: 'Aus der Datei', note: '' })) body.set(name, value);
    for (const key of (await sql`select key from doctrine_fit join doctrine_version on version_id = doctrine_version.id where doctrine_id = ${id}`).map(({ key }) => key as string)) {
      for (const [name, value] of Object.entries({ key })) body.append(name, value);
      for (const [name, value] of Object.entries({ was: key, at: key, place: '1', count: '1', role: 'other', name: 'Da', note: '' })) body.set(`${name}.${key}`, value);
    }
    body.set('file', new File([file], 'x.xml', { type: 'text/xml' }));
    const answer = await cast.clients[who].fetch(`/doktrin/${id}/bearbeiten?/add`, { method: 'POST', body });
    return [answer.status, await answer.text()] as const;
  };
  const [status, text] = await add('lead', `<?xml version="1.0"?><fittings>${fitting('Erster')}${fitting('Zweiter &lt;b&gt;', 'Rifter', 'Gibt es nicht')}${fitting('Falsch', 'Kein Schiff')}</fittings>`);
  expect(status).toBe(200);
  expect(text).toContain('2 Fits sind dazugekommen.');
  expect(text).toMatch(/Falsch:<\/strong> Dieses Schiff kennt Fitsune nicht\./);
  expect(text).toMatch(/Zweiter &lt;b[^:]*:<\/strong> [^<]*Gibt es nicht/);
  const stored = await sql`select doctrine_fit.name, doctrine_fit.note, esf from doctrine_fit join doctrine_version on version_id = doctrine_version.id where doctrine_id = ${id} order by position`;
  expect(stored.map(({ name, note }) => [name, note])).toEqual([['Erster', ''], ['Zweiter <b>', '']]);
  expect(stored[0]!.esf).toMatch(/125mm Gatling AutoCannon II[^]*5x Damage Control II/);
  expect(await sql`select from fit`).toHaveLength(0);

  const count = async () => (await sql`select from doctrine_fit join doctrine_version on version_id = doctrine_version.id where doctrine_id = ${id}`).length;
  expect(await add('lead', '<html></html>')).toEqual([400, expect.stringContaining('Das ist keine Datei mit Fits aus dem Spiel.')]);
  expect(await add('lead', `<fittings>${' '.repeat(500_001)}</fittings>`)).toEqual([400, expect.stringContaining('Die Datei ist zu groß')]);
  expect((await add('member', `<fittings>${fitting('Fremd')}</fittings>`))[0]).toBe(404);
  expect(await count()).toBe(2);
  // Only as many as there is room for, and the rest is named.
  const [, full] = await add('lead', `<fittings>${Array.from({ length: 45 }, (_, i) => fitting(`Nummer ${i}`)).join('')}</fittings>`);
  expect(full).toMatch(/\d+ Fits sind dazugekommen\./);
  expect(full).toMatch(/\d+ weitere Fits:<\/strong> Mehr als/);
}, 60_000);
