// Everybody who can stand before a room, each with an account of its own. For the tests of rooms and of all that is in them.
import { vi } from 'vitest';
import type { Sql } from '../../src/lib/server/db.ts';
import { startFakeEve, type FakeCharacter, type FakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER_ESF } from '../helpers.ts';
import { testDatabase } from './database.ts';
import { gameData } from './game-data.ts';
import { startApp, type App, type Client } from './harness.ts';

export const [NIGHT, EARLY, FOREIGN, GUESTS, NPC, ALLIANCE] = [98000001, 98000002, 98000003, 98000055, 1000001, 99000001];
export const [MARA, ALPHA, NEULING, DORA, EMIL, FRIDA, GERO, HANNA] = [90000001, 90000002, 90000003, 90000004, 90000005, 90000006, 90000007, 90000008];
export const [FIDO, MANJA, FERRY, FREYA, RITA, MILA, BRUNO] = [90000051, 90000052, 90000053, 90000054, 90000055, 90000056, 90000057];
/** One after the other: EVE is asked about the role of a character 30 times a minute at most, and many casts are made in that time. */
const NORAS = Array.from({ length: 12 }, (_, i) => 90000401 + i);

/** `formerLead` was a director 20 hours ago and is a plain member at EVE by now. `otherLead` is the CEO of another corporation of the alliance, `friend` is in a circle of friends and in no other room.
 * `reader` has joined nothing: it is in the corporation or alliance, of a circle in one that is invited. `banned` was a member until then. */
export type Who = 'guest' | 'foreign' | 'former' | 'banned' | 'reader' | 'member' | 'moderator' | 'fc' | 'manager' | 'formerLead' | 'lead' | 'otherLead' | 'friend';
export const EVERYBODY: Who[] = ['guest', 'foreign', 'former', 'banned', 'reader', 'member', 'moderator', 'fc', 'manager', 'formerLead', 'lead', 'otherLead', 'friend'];
export type Kind = 'corporation' | 'alliance' | 'friends';
export type Cast = {
  roomId: string;
  clients: Record<Who, Client>;
  /** Nobody for the guest. */
  ids: Record<Exclude<Who, 'guest'>, number>;
  /** Of the circle of friends that is there in every world. */
  invitation: string;
  /** Of the room: `open` is there for all and has a draft too, `hidden` only for FCs, `deleted` is deleted. */
  doctrines: Record<'open' | 'hidden' | 'deleted', { id: string; fit: string }>;
};
export type RoomWorld = { eve: FakeEve; sql: Sql; app: App; url: string; castRoom(kind: Kind): Promise<Cast>; reset(): Promise<void>; stop(): Promise<void> };

const CAST: Omit<Cast['ids'], 'formerLead'> = { foreign: GERO, former: FERRY, banned: BRUNO, reader: RITA, member: ALPHA, moderator: MILA, fc: FIDO, manager: MANJA, lead: MARA, otherLead: DORA, friend: FREYA };

/** The settings of a server that talks to this EVE and database, also for this process. */
export function settings(eve: FakeEve, databaseUrl: string): Record<string, string> {
  const env = {
    DATABASE_URL: databaseUrl,
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    EVE_SSO_URL: eve.url,
    EVE_ESI_URL: eve.url,
  };
  for (const [name, value] of Object.entries({ ...env, ORIGIN: 'http://127.0.0.1:1' })) vi.stubEnv(name, value);
  return env;
}

export const extraPilots = (): FakeCharacter[] =>
  ([...NORAS.map((id) => [id, 'Nora Testpilot', NIGHT] as const), ...([[FIDO, 'Fido Testpilot', NIGHT], [MANJA, 'Manja Testpilot', NIGHT], [FERRY, 'Ferry Testpilot', NIGHT], [FREYA, 'Freya Testpilot', FOREIGN],
    [RITA, 'Rita Testpilot', NIGHT], [MILA, 'Mila Testpilot', NIGHT], [BRUNO, 'Bruno Testpilot', NIGHT]] as const)])
    .map(([id, name, corporation]) => ({ id, name, corporation, owner: `owner-${id}`, skills: [], implants: [], fittings: [] }));

export const post = (client: Client, path: string, fields: Record<string, string> = {}) =>
  client.fetch(path, { method: 'POST', body: new URLSearchParams(fields) });

/** As if EVE had said 20 hours ago that this one is a director. */
export const directorOnce = (sql: Sql, id: number) => sql`insert into character_data (character_id, kind, data, fetched_at, expires_at)
  values (${id}, 'director', jsonb_build_object('since', now() - interval '3 days'), now() - interval '20 hours', now() - interval '19 hours')
  on conflict (character_id, kind) do update set data = excluded.data, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at`;

/** As if EVE had been asked about these characters this long ago. */
export const age = (sql: Sql, by: string, ...ids: number[]) => sql`
  update character set affiliation_checked_at = affiliation_checked_at - ${by}::interval, corporation_since = corporation_since - ${by}::interval
  where id = any(${ids})`;

export async function startRooms(): Promise<RoomWorld> {
  const [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  const data = await gameData();
  eve.characters.push(...extraPilots());
  eve.corporations.push({ ...eve.corporations.find(({ id }) => id === FOREIGN)!, id: GUESTS, name: 'Gästeliste', ticker: 'GAST', alliance: undefined });
  const known = JSON.stringify([eve.characters, eve.corporations, eve.alliances]);
  const { sql } = database;
  const app = await startApp({ ...settings(eve, database.url), DATA_DIR: data.dir });

  async function ok(response: Promise<Response>, status: number): Promise<Response> {
    const answer = await response;
    if (answer.status !== status) throw new Error(`${status} expected and not ${answer.status}: ${(await answer.text()).slice(0, 200)}\n${(app.stdout() + app.stderr()).slice(-2000)}`);
    return answer;
  }

  let casts = 0;
  async function castRoom(kind: Kind): Promise<Cast> {
    const IDS: Cast['ids'] = { ...CAST, formerLead: NORAS[casts++ % NORAS.length]! };
    if (kind === 'friends') eve.move(IDS.reader, GUESTS);
    const entries = await Promise.all(Object.entries(IDS).map(async ([who, id]) => [who, await app.loginAs(id)] as const));
    const clients = { guest: app.client(), ...Object.fromEntries(entries) } as Cast['clients'];
    // Asks EVE where they belong. The page waits 3 seconds for it, and a busy computer needs longer for all of them.
    await vi.waitFor(async () => {
      await Promise.all(entries.map(([, client]) => ok(client.fetch('/gruppen'), 200)));
      const open = await sql`select id from character where corporation_id is null or owner_confirmed_at is null or owner_confirmed_at <= corporation_since
        or not exists (select from eve_group where kind = 'corporation' and eve_id = corporation_id and (ceo_id <> character.id or checked_at > corporation_since))
        or alliance_id is not null and not exists (select from eve_group where kind = 'alliance' and eve_id = alliance_id)`;
      if (open.length > 0) throw new Error(`not known yet: ${JSON.stringify(open)}`);
    }, { timeout: 20_000, interval: 200 });
    const owner = kind === 'friends' ? IDS.lead : IDS.friend;
    const [circle] = await sql`insert into room (kind, account_id, name)
      select 'friends', account_id, ${kind === 'friends' ? 'Geheimer Raum' : 'Anderer Kreis'} from character where id = ${owner} returning id`;
    /** Who leads has to be in it. */
    const lead = () => sql`update room set lead_character_id = ${owner}, last_lead_id = ${owner}, offered_to = ${kind === 'friends' ? IDS.member : null} where id = ${circle!.id}`;
    const [open] = await sql`insert into invitation (room_id, token_hash) values (${circle!.id}, 'offen') returning id`;
    const invitation = open!.id as string;
    const appointAll = async (roomId: string) => {
      for (const role of ['fc', 'manager', 'moderator'] as const) await ok(post(clients.lead, `/gruppen/${roomId}?/appoint`, { character: String(IDS[role]), role }), 200);
      await ok(post(clients.lead, `/gruppen/${roomId}?/ban`, { character: String(IDS.banned) }), 200);
    };
    if (kind === 'friends') {
      const roomId = circle!.id as string;
      for (const who of ['lead', 'member', 'fc', 'manager', 'moderator', 'banned', 'formerLead', 'friend'] as const) await sql`insert into membership (room_id, character_id) values (${roomId}, ${IDS[who]})`;
      await lead();
      await sql`insert into room_guest (room_id, kind, eve_id, name) values (${roomId}, 'corporation', ${GUESTS}, 'Gästeliste')`;
      await appointAll(roomId);
      await sql`insert into room_ended (character_id, kind, name) values (${IDS.former}, 'friends', 'Geheimer Raum')`;
      return { roomId, clients, ids: IDS, invitation, doctrines: await castDoctrines(sql, roomId) };
    }
    await sql`insert into membership (room_id, character_id) values (${circle!.id}, ${IDS.friend})`;
    await lead();
    const opened = await ok(post(clients.lead, '/gruppen?/open', { kind, character: String(IDS.lead) }), 303);
    const roomId = opened.headers.get('location')!.split('/').at(-1)!;
    // Easier to look for than the name of a corporation, which stands on other pages too.
    await sql`update room set name = 'Geheimer Raum' where id = ${roomId}`;
    // Only reads, and wants it to stay like that. Everybody else of the corporation takes part with a visit.
    if (kind === 'corporation') await ok(post(clients.reader, '/gruppen?/leave', { room: roomId, character: String(IDS.reader) }), 200);
    const joining = ['member', 'fc', 'manager', 'moderator', 'banned', 'formerLead', 'former', ...(kind === 'alliance' ? ['otherLead' as const] : [])] as const;
    for (const who of joining) await ok(post(clients[who], '/gruppen?/join', { room: roomId, character: String(IDS[who]) }), 200);
    // What FCs see of those who share has tests of its own. Here nobody does, so every name is one too many.
    await sql`update membership set share_fly = false`;
    await appointAll(roomId);
    await directorOnce(sql, IDS.formerLead);
    eve.move(IDS.former, FOREIGN);
    await age(sql, '61 minutes', IDS.former);
    await ok(clients.former.fetch('/gruppen'), 200);
    return { roomId, clients, ids: IDS, invitation, doctrines: await castDoctrines(sql, roomId) };
  }

  return {
    eve, sql, app, url: database.url, castRoom,
    async reset() {
      await sql`delete from room`;
      await sql`delete from account`;
      await sql`delete from eve_group`;
      await sql`delete from security_event`;
      for (const [i, list] of [eve.characters, eve.corporations, eve.alliances].entries()) list.splice(0, Infinity, ...(JSON.parse(known) as never[][])[i]!);
    },
    async stop() {
      vi.unstubAllEnvs();
      await app.stop();
      await database.drop();
      await eve.stop();
      await data.remove();
    },
  };
}

async function castDoctrines(sql: Sql, roomId: string): Promise<Cast['doctrines']> {
  const one = async (name: string, more: object = {}) => {
    const [doctrine] = await sql`insert into doctrine ${sql({ room_id: roomId, ...more })} returning id`;
    const id = doctrine!.id as string;
    let fit = '';
    // Published, and then a draft.
    for (const number of [1, null]) {
      const [version] = await sql`insert into doctrine_version (doctrine_id, number, published_at, name) values (${id}, ${number}, ${number && new Date()}, ${number ? name : `${name} im Entwurf`}) returning id`;
      await sql`insert into doctrine_position (version_id, place, role, count, required) values (${version!.id}, 1, 'damage', 2, true)`;
      const [stored] = await sql`insert into doctrine_fit (version_id, position, place, key, name, ship_type_id, esf) values (${version!.id}, 1, 1, ${KEY}, 'Geheimer Fit', 587, ${RIFTER_ESF}) returning id`;
      if (number) fit = stored!.id as string;
    }
    return { id, fit };
  };
  return { open: await one('Geheime Doktrin'), hidden: await one('Geheimes für FCs', { visibility: 'fcs' }), deleted: await one('Geheimes und Gelöschtes', { deleted_at: new Date() }) };
}
export const KEY = '11111111-1111-4111-8111-111111111111';

type Placed = {
  /** Beside others of this account, else in one of its own. */
  account?: string;
  name?: string;
  corporation?: number;
  alliance?: number | null;
  /** How long ago EVE was asked, named the owner, and was first seen to name this corporation. */
  checked?: string;
  owner?: string;
  since?: string;
  /** Has the proof of a director, this old. */
  director?: string;
};

/** A character as it is after EVE was asked, without asking. Gives its account. */
export async function place(
  sql: Sql,
  id: number,
  { account, name = `Pilot ${id}`, corporation = NIGHT, alliance = ALLIANCE, checked = '5 minutes', owner = '4 minutes', since = '10 days', director }: Placed = {},
): Promise<string> {
  const accountId = account ?? ((await sql`insert into account default values returning id`)[0]!.id as string);
  await sql`insert into character (id, account_id, name, owner_hash, corporation_id, alliance_id, corporation_since, affiliation_checked_at, owner_confirmed_at)
    values (${id}, ${accountId}, ${name}, ${`owner-${id}`}, ${corporation}, ${alliance}, now() - ${since}::interval, now() - ${checked}::interval, now() - ${owner}::interval)`;
  if (director) {
    await sql`insert into character_token (character_id, ciphertext, key_id, scopes) values (${id}, 'x', 'k1', '{esi-characters.read_corporation_roles.v1}')`;
    await sql`insert into character_data (character_id, kind, data, fetched_at, expires_at) values (${id}, 'director',
      jsonb_build_object('since', now() - ${director}::interval - interval '2 hours'), now() - ${director}::interval, now() + interval '50 minutes')`;
  }
  return accountId;
}

/** The corporations and the alliance of the fake EVE: Mara, Dora and Gero lead a corporation, and that of Mara the alliance. */
export async function placeGroups(sql: Sql, checked = '5 minutes'): Promise<void> {
  await sql`insert into eve_group (kind, eve_id, name, ticker, ceo_id, executor_id, checked_at)
    select kind, eve_id, name, 'T', ceo_id, executor_id, now() - ${checked}::interval from (values
      ('corporation', ${NIGHT}::bigint, 'Nachtschicht', ${MARA}::bigint, null::bigint), ('corporation', ${EARLY}, 'Frühschicht', ${DORA}, null),
      ('corporation', ${FOREIGN}, 'Fremde', ${GERO}, null), ('corporation', ${NPC}, 'Flugschule', 3000001, null),
      ('alliance', ${ALLIANCE}, 'Bündnis', null, ${NIGHT})) as known (kind, eve_id, name, ceo_id, executor_id)`;
}

/** A room with these characters in it, in this order. Of a circle, who leads has to be one of them, else nobody does. */
export async function placeRoom(sql: Sql, kind: Kind, members: number[], owner?: { account: string; lead: number }): Promise<string> {
  const [room] = await sql`insert into room (kind, eve_id, name, account_id)
    values (${kind}, ${{ corporation: NIGHT, alliance: ALLIANCE, friends: null }[kind]}, 'Geheimer Raum', ${owner?.account ?? null}) returning id`;
  for (const [i, id] of members.entries()) await sql`insert into membership (room_id, character_id, joined_at) values (${room!.id}, ${id}, now() - interval '1 day' + ${i} * interval '1 minute')`;
  if (owner && members.includes(owner.lead)) await sql`update room set lead_character_id = ${owner.lead}, last_lead_id = ${owner.lead} where id = ${room!.id}`;
  return room!.id as string;
}
