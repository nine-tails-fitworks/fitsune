// A stand-in for EVE's login and ESI, for zKillboard and for YouTube. Development and tests only: it checks no secret and never belongs into src/.
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import { exportJWK, exportSPKI, generateKeyPair, SignJWT, UnsecuredJWT, type JWK, type JWTPayload } from 'jose';
import { HUBS } from '../../src/lib/market/places.ts';
import { exampleTypes } from './killmails.ts';
import { exampleUniverse, type FakeUniverse } from './universe.ts';

/** Skills and fittings have the form of the ESI answers. */
export type FakeCharacter = {
  id: number;
  name: string;
  owner: string;
  corporation: number;
  /** Has the role in the game. For the CEO as well only when it is set. */
  director?: boolean;
  skills: { skill_id: number; trained_skill_level: number; active_skill_level: number; skillpoints_in_skill: number }[];
  implants: number[];
  /** None when it is left out. */
  assets?: FakeAsset[];
  /** What it calls its ships, by item. Any other is "None", as in ESI. */
  shipNames?: Record<number, string>;
  /** Gone since the list of assets was made. */
  unnamable?: number[];
  clones?: FakeClone[];
  fittings: {
    fitting_id: number;
    name: string;
    description: string;
    ship_type_id: number;
    items: { type_id: number; flag: string; quantity: number }[];
  }[];
};
export type FakeCorporation = { id: number; name: string; ticker: string; ceo: number; alliance?: number };
export type FakeAlliance = { id: number; name: string; ticker: string; executor?: number };
/** In the form of ESI, only what tests set: a single packaged piece in the hangar of Jita. */
export type FakeAsset = { type_id: number; item_id?: number; quantity?: number; location_id?: number; location_type?: string; location_flag?: string; is_singleton?: boolean; is_blueprint_copy?: boolean };
export type FakeClone = { jump_clone_id: number; name?: string; location_id: number; location_type: string; implants: number[] };
/** In the form of ESI, only what tests set. */
export type FakeOrder = { price: number; volume_remain: number; /** Needed at a station. */ location_id?: number; min_volume?: number; is_buy_order?: boolean; order_id?: number };
/** A player structure. `dock` and `trade` name the characters that may, undefined all. */
export type FakeStructure = { name: string; /** Its solar system, else Perimeter. */ system?: number; dock?: number[]; trade?: number[]; orders: (FakeOrder & { type_id: number })[] };
/** Changes to the tokens issued from now on. A claim set to undefined is left out. */
export type SignOptions = {
  key?: 'foreign';
  alg?: 'RS256' | 'ES256' | 'HS256' | 'none';
  kid?: string;
  iss?: string;
  aud?: string | string[];
  sub?: string;
  name?: string;
  owner?: string;
  scp?: string | string[];
  /** Seconds from now. */
  expiresIn?: number;
};
export type FakeRequest = { route: string; url: URL; headers: IncomingHttpHeaders; body: string };
export type FakeEve = {
  url: string;
  characters: FakeCharacter[];
  corporations: FakeCorporation[];
  alliances: FakeAlliance[];
  /** To another corporation, which ends the roles in the old one. */
  move(characterId: number, corporationId: number): void;
  /** To another owner. Like EVE, only from an NPC corporation. */
  sell(characterId: number, owner: string): void;
  /** The answer of the metadata route. */
  metadata: Record<string, unknown>;
  /** The answer of the key route. */
  jwks: { keys: JWK[] };
  requests: FakeRequest[];
  /** Orders by region and type, such as '10000002 587'. Any other type has a few at the trade hub of the region. */
  orders: Map<string, FakeOrder[]>;
  structures: Map<number, FakeStructure>;
  /** NPC stations with their region. */
  stations: Map<number, { name: string; region: number }>;
  /** Packaged volumes by type, 2500 for any other. Null: EVE leaves it out. */
  packagedVolumes: Map<number, number | null>;
  /** What EVE says each type is worth on average. At the start everything that is on the invented lost ships. */
  prices: { type_id: number; average_price?: number; adjusted_price?: number }[];
  /** Answers with orders of both kinds, whatever was asked for. */
  mixedOrders: boolean;
  /** The archive of zKillboard: the killmails of each day, by days like '20261224'. One without a time gets that day. */
  killmails: Map<string, unknown[]>;
  /** What the archive says about how many each day has, over the real numbers. */
  totals: Record<string, number>;
  /** zKillboard gives the killmail itself with its number. Without it only the hash, and ESI has the rest. */
  wholeKills: boolean;
  /** YouTube: the description of each video, and the videos of each channel. */
  videos: Map<string, string>;
  channels: Map<string, string[]>;
  /** Answers of a route in place of its own: a text as it is, anything else as JSON. */
  answers: Map<string, unknown>;
  /** What mutated things have rolled, by item. EVE does not know any other. */
  rolls: Map<number, { source_type_id: number; mutator_type_id: number; dogma_attributes: { attribute_id: number; value: number }[] }>;
  universe: FakeUniverse;
  /** Added to every ESI answer that can be cached, over its own headers. Undefined leaves one out. */
  esiHeaders: Record<string, string | undefined>;
  /** How long every answer takes. */
  delayMs: number;
  /**
   * Breaks a route such as 'GET /characters/{id}/skills' until the returned function is called. The answer repeats
   * what was sent and is no JSON, so 200 gives an unreadable answer. Status 0 never answers.
   */
  fail(route: string, status: number, headers?: Record<string, string>): () => void;
  /** Replaces all earlier options, {} goes back to good tokens. */
  signWith(options: SignOptions): void;
  stop(): Promise<void>;
};
type Grant = { characterId: number; clientId: string; scopes: string[] };

/** The corporation of nobody, where a sold character has to be. */
const NPC_CORPORATION = 1000001;
const ORDERS_PER_PAGE = 1000;

const SCOPES: Record<string, string> = {
  'GET /characters/{id}/skills': 'esi-skills.read_skills.v1',
  'GET /characters/{id}/implants': 'esi-clones.read_implants.v1',
  'GET /characters/{id}/clones': 'esi-clones.read_clones.v1',
  'GET /characters/{id}/assets': 'esi-assets.read_assets.v1',
  'POST /characters/{id}/assets/names': 'esi-assets.read_assets.v1',
  'GET /characters/{id}/fittings': 'esi-fittings.read_fittings.v1',
  'POST /characters/{id}/fittings': 'esi-fittings.write_fittings.v1',
  'GET /characters/{id}/roles': 'esi-characters.read_corporation_roles.v1',
  'GET /characters/{id}/search': 'esi-search.search_structures.v1',
  'GET /markets/structures/{id}': 'esi-markets.structure_markets.v1',
  'GET /universe/structures/{id}': 'esi-universe.read_structures.v1',
};

/**
 * With `rotateRefreshTokens: false` a refresh keeps the old refresh token valid and its answer names none.
 * With `refreshTokenWithoutScopes: false` a login without scopes gets no refresh token.
 */
export async function startFakeEve(
  options: { port?: number; rotateRefreshTokens?: boolean; refreshTokenWithoutScopes?: boolean } = {},
): Promise<FakeEve> {
  const { port = 0, rotateRefreshTokens = true, refreshTokenWithoutScopes = true } = options;
  const [rsa, ec, foreign] = await Promise.all([generateKeyPair('RS256'), generateKeyPair('ES256'), generateKeyPair('RS256')]);
  const kids = { RS256: 'JWT-Signature-Key', ES256: randomUUID() };
  const jwks: { keys: JWK[] } = {
    keys: [
      { ...(await exportJWK(rsa.publicKey)), alg: 'RS256', use: 'sig', kid: kids.RS256 },
      { ...(await exportJWK(ec.publicKey)), alg: 'ES256', use: 'sig', kid: kids.ES256 },
    ],
  };

  const characters = exampleCharacters();
  const corporations: FakeCorporation[] = [
    { id: 98000001, name: 'Attrappe Nachtschicht', ticker: 'NACHT', ceo: 90000001, alliance: 99000001 },
    { id: 98000002, name: 'Attrappe Frühschicht', ticker: 'FRUEH', ceo: 90000004, alliance: 99000001 },
    { id: 98000003, name: 'Attrappe Fremde', ticker: 'FREMD', ceo: 90000007 },
    { id: NPC_CORPORATION, name: 'Attrappe Flugschule', ticker: 'SCHUL', ceo: 3000001 },
  ];
  const alliances: FakeAlliance[] = [{ id: 99000001, name: 'Attrappe Bündnis', ticker: 'BUND', executor: 98000001 }];
  const requests: FakeRequest[] = [];
  const failures = new Map<string, { status: number; headers: Record<string, string> }>();
  const codes = new Map<string, Grant>();
  const refreshTokens = new Map<string, Grant>();
  const accessTokens = new Map<string, { grant: Grant; expires: number }>();
  let signing: SignOptions = {};
  const esiHeaders: FakeEve['esiHeaders'] = {};
  const CACHE_SECONDS: Record<string, number> = {
    'GET /characters/{id}/skills': 60,
    'GET /characters/{id}/implants': 120,
    'GET /characters/{id}/clones': 120,
    'GET /characters/{id}/assets': 3600,
    'GET /dogma/dynamic/items/{type}/{id}': 3600,
    'GET /characters/{id}/fittings': 300,
    'GET /characters/{id}/roles': 3600,
    'GET /corporations/{id}': 3600,
    'GET /alliances/{id}': 3600,
    'GET /markets/{id}/orders': 300,
    'GET /markets/structures/{id}': 300,
    'GET /markets/prices': 3600,
    'GET /killmails/{id}/{hash}': 3600,
    'GET /characters/{id}/search': 3600,
    'GET /universe/structures/{id}': 3600,
    'GET /universe/stations/{id}': 3600,
    'GET /universe/systems/{id}': 3600,
    'GET /universe/constellations/{id}': 3600,
    'GET /universe/types/{id}': 3600,
  };
  const orders: FakeEve['orders'] = new Map();
  const killmails: FakeEve['killmails'] = new Map();
  const videos: FakeEve['videos'] = new Map([[EXAMPLE_VIDEO, EXAMPLE_DESCRIPTION]]);
  const channels: FakeEve['channels'] = new Map();
  const answers: FakeEve['answers'] = new Map();
  const rolls: FakeEve['rolls'] = new Map();
  const universe = exampleUniverse();
  const structures: FakeEve['structures'] = new Map([
    [1_030_000_000_001, { name: 'Perimeter - Attrappe Handelshof', orders: [34, 587].map((type_id) => ({ type_id, price: 900 + type_id, volume_remain: 1000 })) }],
  ]);
  const stations: FakeEve['stations'] = new Map([
    ...HUBS.map(({ id, name, region }) => [id, { name, region }] as const),
    [60000001, { name: 'Perimeter VII - Attrappe Lagerhaus', region: 10000002 }],
  ]);

  const packagedVolumes: FakeEve['packagedVolumes'] = new Map();

  /** Like ESI: ETag, Expires and the rate limit of the group, and 304 without a body for a known ETag. */
  function cached(route: string, headers: IncomingHttpHeaders, response: ServerResponse, body: unknown, more: Record<string, string> = {}): void {
    const text = JSON.stringify(body);
    const etag = `"${createHash('sha256').update(text).digest('hex')}"`;
    const unchanged = headers['if-none-match'] === etag;
    const all: FakeEve['esiHeaders'] = {
      'content-type': 'application/json',
      etag,
      expires: new Date(Date.now() + CACHE_SECONDS[route]! * 1000).toUTCString(),
      'x-ratelimit-group': route.endsWith('fittings') ? 'fitting' : 'char-detail',
      'x-ratelimit-limit': '600/15m',
      'x-ratelimit-remaining': '599',
      ...more,
      ...esiHeaders,
    };
    response.writeHead(unchanged ? 304 : 200, Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)));
    response.end(unchanged ? undefined : text);
  }

  async function sign(grant: Grant, expires: number): Promise<string> {
    const character = characters.find((c) => c.id === grant.characterId)!;
    const { key, alg = 'RS256', kid, expiresIn: _, ...claims } = signing;
    const payload: JWTPayload = {
      iss: url,
      aud: [grant.clientId, 'EVE Online'],
      sub: `CHARACTER:EVE:${character.id}`,
      name: character.name,
      owner: character.owner,
      // EVE leaves the claim out without scopes and sends a plain string for one.
      scp: grant.scopes.length > 1 ? grant.scopes : grant.scopes[0],
      jti: randomUUID(),
      iat: Math.floor(Date.now() / 1000),
      exp: expires,
      ...claims,
    };
    if (alg === 'none') return new UnsecuredJWT(payload).encode();
    if (alg === 'HS256') {
      const secret = new TextEncoder().encode(await exportSPKI(rsa.publicKey));
      return new SignJWT(payload).setProtectedHeader({ alg, kid: kid ?? kids.RS256 }).sign(secret);
    }
    const own = alg === 'ES256' ? ec : rsa;
    return new SignJWT(payload)
      .setProtectedHeader({ alg, typ: 'JWT', kid: kid ?? kids[alg] })
      .sign((key === 'foreign' ? foreign : own).privateKey);
  }

  async function issue(response: ServerResponse, grant: Grant, refreshToken: string | undefined) {
    const expires = Math.floor(Date.now() / 1000) + (signing.expiresIn ?? 1200);
    const accessToken = await sign(grant, expires);
    accessTokens.set(accessToken, { grant, expires });
    if (refreshToken) refreshTokens.set(refreshToken, grant);
    json(response, 200, { access_token: accessToken, expires_in: 1200, token_type: 'Bearer', refresh_token: refreshToken });
  }

  async function answer({ route, url, headers, body }: FakeRequest, response: ServerResponse): Promise<void> {
    const form = new URLSearchParams(body);
    const paged = <T>(all: T[], more: Record<string, string>, shape: (one: T, index: number) => unknown = (one) => one) => {
      const page = Number(url.searchParams.get('page') ?? 1);
      const pages = Math.max(1, Math.ceil(all.length / ORDERS_PER_PAGE));
      if (page > pages) return json(response, 404, { error: 'Requested page does not exist!' });
      const start = (page - 1) * ORDERS_PER_PAGE;
      return cached(route, headers, response, all.slice(start, start + ORDERS_PER_PAGE).map((one, i) => shape(one, start + i)), { 'x-pages': String(pages), ...more });
    };
    // Seen on 2026-12-26: newer versions of ESI have none of the static data any more.
    if (/^GET \/universe\/(stations|systems|constellations|regions|types|factions)\b/.test(route) && String(headers['x-compatibility-date']) > '2026-08-18') {
      return json(response, 404, { error: 'Page not found' });
    }
    if (route === 'GET /.well-known/oauth-authorization-server') return json(response, 200, metadata);
    if (route === 'GET /oauth/jwks') return json(response, 200, jwks);

    if (route === 'GET /v2/oauth/authorize') {
      const buttons = characters.map((c) => `<p><button name="character" value="${c.id}">${escapeHtml(c.name)}</button></p>`);
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      // Without an action the form goes to this address, with state and scopes.
      response.end(`<!doctype html><html lang="de"><title>EVE-Attrappe</title><h1>Als wer anmelden?</h1><form method="post">${buttons.join('')}</form></html>`);
      return;
    }
    if (route === 'POST /v2/oauth/authorize') {
      const query = url.searchParams;
      const [clientId, redirectUri, state] = [query.get('client_id'), query.get('redirect_uri'), query.get('state')];
      const characterId = Number(form.get('character'));
      if (query.get('response_type') !== 'code' || !clientId || !redirectUri || !state || !characters.some((c) => c.id === characterId)) {
        return json(response, 400, { error: 'invalid_request' });
      }
      const code = randomUUID();
      codes.set(code, { characterId, clientId, scopes: (query.get('scope') ?? '').split(' ').filter(Boolean) });
      const target = new URL(redirectUri);
      target.searchParams.set('code', code);
      target.searchParams.set('state', state);
      response.writeHead(302, { location: target.href }).end();
      return;
    }

    if (route === 'POST /v2/oauth/token' || route === 'POST /v2/oauth/revoke') {
      const [clientId, secret] = Buffer.from(headers.authorization?.replace(/^Basic /, '') ?? '', 'base64').toString().split(':');
      if (!clientId || !secret) return json(response, 401, { error: 'invalid_client' });
      if (route === 'POST /v2/oauth/revoke') {
        const revoked = refreshTokens.get(form.get('token') ?? '');
        // Like EVE, observed on 2026-12-24: it ends every refresh token the application has for this character. ESI still
        // took an access token right after it.
        for (const [token, grant] of refreshTokens) {
          if (grant.characterId === revoked?.characterId && grant.clientId === revoked.clientId) refreshTokens.delete(token);
        }
        response.writeHead(200).end();
        return;
      }
      const isCode = form.get('grant_type') === 'authorization_code';
      if (!isCode && form.get('grant_type') !== 'refresh_token') return json(response, 400, { error: 'unsupported_grant_type' });
      const store = isCode ? codes : refreshTokens;
      const presented = form.get(isCode ? 'code' : 'refresh_token') ?? '';
      const grant = store.get(presented);
      if (!grant || grant.clientId !== clientId) {
        return json(response, 400, { error: 'invalid_grant', error_description: `Unknown: ${presented}` });
      }
      if (isCode || rotateRefreshTokens) store.delete(presented);
      const withRefreshToken = isCode ? refreshTokenWithoutScopes || grant.scopes.length > 0 : rotateRefreshTokens;
      return issue(response, grant, withRefreshToken ? randomUUID() : undefined);
    }

    if (route === 'GET /history/totals.json') {
      return zipped(response, { ...Object.fromEntries([...killmails].map(([day, all]) => [day, all.length])), ...eve.totals });
    }
    if (route === 'GET /history/raw/{day}.json') {
      const name = /\d{8}/.exec(url.pathname)![0];
      const killmail_time = name.replace(/(....)(..)(..)/, '$1-$2-$3T18:00:00Z');
      const day = killmails.get(name)?.map((one) => ({ killmail_time, ...(one as { killmail_id?: number }) }));
      // By number, as there.
      return day ? zipped(response, Object.fromEntries(day.map((one, i) => [one.killmail_id ?? i, one]))) : json(response, 404, {});
    }

    if (answers.has(route)) {
      const given = answers.get(route);
      response.writeHead(200, { 'content-type': 'application/json' }).end(typeof given === 'string' ? given : JSON.stringify(given));
      return;
    }
    const kill = /^GET \/(api\/killID|killmails)/.test(route) ? Number(/\d+/.exec(url.pathname)![0]) : null;
    const mail = kill === null ? undefined : [...killmails.values()].flat().find((one) => (one as { killmail_id?: number }).killmail_id === kill);
    if (route === 'GET /api/killID/{id}/') {
      return zipped(response, mail ? [{ ...(eve.wholeKills ? (mail as object) : { killmail_id: kill }), zkb: { hash: killHash(kill!), locationID: 40000001, points: 1 } }] : []);
    }
    if (route === 'GET /killmails/{id}/{hash}') {
      return mail && url.pathname.endsWith(killHash(kill!)) ? cached(route, headers, response, mail) : json(response, 422, { error: 'Invalid killmail_id and/or killmail_hash' });
    }
    if (route.startsWith('GET /youtube/v3/')) {
      const what = route.slice('GET /youtube/v3/'.length);
      const query = url.searchParams;
      if (!headers['x-goog-api-key'] || query.has('key')) return json(response, 403, { error: { code: 403, errors: [{ reason: 'forbidden' }] } });
      const list = (kind: string, items: unknown[]) => json(response, 200, { kind: `youtube#${kind}ListResponse`, items });
      const wanted = (query.get('id') ?? '').split(',');
      if (what === 'videos') return list('video', wanted.flatMap((id) => (videos.has(id) ? [{ id, snippet: { title: 'Titel Erfunden', channelTitle: 'Kanal Erfunden', description: videos.get(id) } }] : [])));
      if (what === 'channels') return list('channel', wanted.flatMap((id) => (channels.has(id) ? [{ id, contentDetails: { relatedPlaylists: { uploads: `UU${id.slice(2)}` } } }] : [])));
      const uploads = channels.get(`UC${(query.get('playlistId') ?? '').slice(2)}`);
      if (what !== 'playlistItems' || !uploads) return json(response, 404, { error: { code: 404, errors: [{ reason: 'playlistNotFound' }] } });
      return list('playlistItem', uploads.slice(0, Number(query.get('maxResults') ?? 5)).map((videoId) => ({ contentDetails: { videoId } })));
    }

    if (route === 'GET /markets/{id}/orders') {
      const region = Number(url.pathname.split('/')[2]);
      const type = Number(url.searchParams.get('type_id'));
      const kind = url.searchParams.get('order_type') ?? 'all';
      const all = (orders.get(`${region} ${type}`) ?? exampleOrders(region, type))
        .map((order, i) => ({ ...asOrder(order, i), system_id: 30000142, type_id: type, ...order }))
        .filter(({ is_buy_order }) => eve.mixedOrders || kind === 'all' || is_buy_order === (kind === 'buy'));
      return paged(all, { 'x-ratelimit-group': 'market-order', 'x-ratelimit-limit': '12000/15m', 'x-ratelimit-remaining': '11998' });
    }
    const id = Number(url.pathname.split('/').at(-1));
    const place = {
      'GET /universe/regions/{id}': universe.regions.find((one) => one.region_id === id),
      'GET /universe/constellations/{id}': universe.constellations.find((one) => one.constellation_id === id),
      'GET /universe/systems/{id}': universe.systems.find((one) => one.system_id === id),
    }[route];
    if (place) return json(response, 200, place);
    // Any other place: the numbers of systems and constellations have the region in them, that is enough here.
    if (route === 'GET /universe/stations/{id}') {
      const station = stations.get(id);
      if (!station) return json(response, 404, { error: 'Station not found' });
      return cached(route, headers, response, { station_id: id, name: station.name, system_id: station.region + 20_000_000, type_id: 1531 });
    }
    if (route === 'GET /universe/systems/{id}') return cached(route, headers, response, { system_id: id, name: 'System', constellation_id: id - 10_000_000 });
    if (route === 'GET /universe/constellations/{id}') return cached(route, headers, response, { constellation_id: id, name: 'Constellation', region_id: id - 10_000_000 });

    if (route === 'POST /characters/affiliation') {
      const ids = JSON.parse(body) as number[];
      const found = ids.map((one) => characters.find((c) => c.id === one));
      // Like ESI, one id it does not know fails them all, and the answer has no Expires.
      if (ids.length < 1 || ids.length > 1000 || new Set(ids).size < ids.length || found.includes(undefined)) return json(response, 400, { error: 'Invalid character ID' });
      return json(response, 200, found.map((c) => ({ character_id: c!.id, corporation_id: c!.corporation, alliance_id: corporations.find((one) => one.id === c!.corporation)?.alliance })));
    }
    if (route === 'POST /universe/ids') {
      const wanted = (JSON.parse(body) as string[]).map((name) => name.toLowerCase());
      const found = Object.entries({ characters, corporations, alliances })
        .map(([kind, all]) => [kind, all.filter(({ name }) => wanted.includes(name.toLowerCase())).map(({ id, name }) => ({ id, name }))] as const);
      // Like ESI, a kind without a match is left out.
      return json(response, 200, Object.fromEntries(found.filter(([, all]) => all.length > 0)));
    }
    if (route === 'GET /corporations/{id}') {
      const corporation = corporations.find((one) => one.id === id);
      if (!corporation) return json(response, 404, { error: 'Corporation not found' });
      const { name, ticker, ceo, alliance } = corporation;
      return cached(route, headers, response, { name, ticker, ceo_id: ceo, alliance_id: alliance, member_count: 1, tax_rate: 0.1 });
    }
    if (route === 'GET /alliances/{id}') {
      const alliance = alliances.find((one) => one.id === id);
      if (!alliance) return json(response, 404, { error: 'Alliance not found' });
      return cached(route, headers, response, { name: alliance.name, ticker: alliance.ticker, executor_corporation_id: alliance.executor, creator_id: 90000001 });
    }
    if (route === 'GET /universe/types/{id}') {
      const packaged_volume = packagedVolumes.get(id) === null ? undefined : (packagedVolumes.get(id) ?? 2500);
      return cached(route, headers, response, { type_id: id, name: 'Type', description: '', group_id: 25, published: true, volume: 27_289, packaged_volume });
    }

    if (route === 'GET /markets/prices') return cached(route, headers, response, eve.prices);
    if (route === 'GET /universe/regions') return json(response, 200, universe.regions.map((one) => one.region_id));
    if (route === 'GET /universe/constellations') return json(response, 200, universe.constellations.map((one) => one.constellation_id));
    if (route === 'GET /universe/factions') return json(response, 200, universe.factions);

    if (route === 'GET /dogma/dynamic/items/{type}/{id}') {
      const roll = rolls.get(id);
      return roll ? cached(route, headers, response, { created_by: 90000001, dogma_effects: [], ...roll }) : json(response, 404, { error: 'Item not found' });
    }

    const scope = SCOPES[route];
    if (!scope) return json(response, 404, { error: 'Not found' });
    const access = accessTokens.get(headers.authorization?.replace(/^Bearer /, '') ?? '');
    if (!access || access.expires * 1000 <= Date.now()) return json(response, 401, { error: 'token is not valid' });
    const character = characters.find((c) => c.id === access.grant.characterId);
    if (!character || (route.includes('/characters/') && character.id !== Number(url.pathname.split('/')[2])) || !access.grant.scopes.includes(scope)) {
      return json(response, 403, { error: 'token is not valid for this character or scope' });
    }
    const may = (who: number[] | undefined) => who === undefined || who.includes(character.id);
    if (route === 'GET /characters/{id}/search') {
      const text = (url.searchParams.get('search') ?? '').toLowerCase();
      if (text.length < 3) return json(response, 400, { error: 'search is too short' });
      const matches = [...structures].filter(([, { name, dock }]) => may(dock) && name.toLowerCase().includes(text)).map(([key]) => key);
      const found = { structure: matches, station: [...stations].filter(([, { name }]) => name.toLowerCase().includes(text)).map(([key]) => key) };
      const wanted = (url.searchParams.get('categories') ?? '').split(',');
      // Like ESI, a category without a match is left out.
      return cached(route, headers, response, Object.fromEntries(Object.entries(found).filter(([kind, ids]) => wanted.includes(kind) && ids.length > 0)));
    }
    const structure = structures.get(id);
    if (route === 'GET /universe/structures/{id}') {
      if (!structure || !may(structure.dock)) return json(response, 403, { error: 'Forbidden' });
      return cached(route, headers, response, { name: structure.name, owner_id: 98000001, solar_system_id: structure.system ?? 30000144, type_id: 35833, position: { x: 1, y: 2, z: 3 } });
    }
    if (route === 'GET /markets/structures/{id}') {
      if (!structure || !may(structure.trade)) return json(response, 403, { error: 'Forbidden' });
      return paged(structure.orders, {}, (order, i) => ({ ...asOrder(order, i), location_id: id, ...order }));
    }
    if (route === 'GET /characters/{id}/skills') {
      const total_sp = character.skills.reduce((sum, skill) => sum + skill.skillpoints_in_skill, 0);
      return cached(route, headers, response, { skills: character.skills, total_sp });
    }
    if (route === 'GET /characters/{id}/roles') {
      return cached(route, headers, response, { roles: [...(character.director ? ['Director'] : []), 'Hangar_Take_1'], roles_at_base: [], roles_at_hq: [], roles_at_other: [] });
    }
    if (route === 'GET /characters/{id}/implants') return cached(route, headers, response, character.implants);
    if (route === 'GET /characters/{id}/clones') {
      return cached(route, headers, response, { home_location: { location_id: HUBS[0]!.id, location_type: 'station' }, jump_clones: character.clones ?? [] });
    }
    if (route === 'GET /characters/{id}/assets') {
      return paged(character.assets ?? [], { 'x-ratelimit-group': 'char-asset' }, (asset, i) => ({
        item_id: 1_000_000_000 + i, location_id: HUBS[0]!.id, location_type: 'station', location_flag: 'Hangar', quantity: 1, is_singleton: false, ...asset,
      }));
    }
    if (route === 'POST /characters/{id}/assets/names') {
      const ids = JSON.parse(body) as number[];
      const own = new Set((character.assets ?? []).map(({ item_id }, i) => item_id ?? 1_000_000_000 + i));
      // Like ESI, one it does not know fails them all.
      if (ids.length < 1 || ids.length > 1000 || new Set(ids).size < ids.length || !ids.every((one) => own.has(one) && !character.unnamable?.includes(one))) return json(response, 404, { error: 'Invalid IDs in the request' });
      return json(response, 200, ids.map((item_id) => ({ item_id, name: character.shipNames?.[item_id] ?? 'None' })));
    }
    if (route === 'GET /characters/{id}/fittings') return cached(route, headers, response, character.fittings);
    const fitting_id = Math.max(0, ...character.fittings.map((f) => f.fitting_id)) + 1;
    character.fittings.push({ ...JSON.parse(body), fitting_id });
    json(response, 201, { fitting_id });
  }

  const server = createServer(async (incoming, response) => {
    try {
      let body = '';
      for await (const chunk of incoming.setEncoding('utf8')) body += chunk;
      const address = new URL(url + incoming.url);
      const route = `${incoming.method} ${address.pathname.replace(/^\/(characters|markets)\/\d+\//, '/$1/{id}/').replace(/^\/(corporations|alliances)\/\d+$/, '/$1/{id}').replace(/^\/(markets|universe)\/([a-z]+)\/\d+$/, '/$1/$2/{id}').replace(/^\/dogma\/dynamic\/items\/\d+\/\d+$/, '/dogma/dynamic/items/{type}/{id}').replace(/\/raw\/\d{8}\./, '/raw/{day}.').replace(/^\/api\/killID\/\d+\/$/, '/api/killID/{id}/').replace(/^\/killmails\/\d+\/\w+$/, '/killmails/{id}/{hash}')}`;
      const request = { route, url: address, headers: incoming.headers, body };
      requests.push(request);
      if (eve.delayMs) await sleep(eve.delayMs);
      const failure = failures.get(route);
      if (!failure) return await answer(request, response);
      if (failure.status === 0) return;
      response.writeHead(failure.status, failure.headers);
      response.end(`Broken: ${body} ${incoming.headers.authorization} ${incoming.headers['x-goog-api-key'] ?? ''}`);
    } catch (error) {
      if (!response.headersSent) response.writeHead(500);
      response.end(String(error));
    }
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const metadata = {
    issuer: url,
    authorization_endpoint: `${url}/v2/oauth/authorize`,
    token_endpoint: `${url}/v2/oauth/token`,
    revocation_endpoint: `${url}/v2/oauth/revoke`,
    jwks_uri: `${url}/oauth/jwks`,
  };

  const eve: FakeEve = {
    url,
    characters,
    corporations,
    alliances,
    move(characterId, corporationId) {
      Object.assign(characters.find((c) => c.id === characterId)!, { corporation: corporationId, director: false });
    },
    sell(characterId, owner) {
      eve.move(characterId, NPC_CORPORATION);
      characters.find((c) => c.id === characterId)!.owner = owner;
    },
    metadata,
    jwks,
    requests,
    orders,
    structures,
    stations,
    packagedVolumes,
    prices: exampleTypes().map((type_id) => ({ type_id, average_price: 900 + type_id, adjusted_price: 800 + type_id })),
    mixedOrders: false,
    killmails,
    totals: {},
    wholeKills: false,
    videos,
    channels,
    answers,
    rolls,
    universe,
    esiHeaders,
    delayMs: 0,
    fail(route, status, headers = {}) {
      const failure = { status, headers };
      failures.set(route, failure);
      return () => void (failures.get(route) === failure && failures.delete(route));
    },
    signWith: (options) => void (signing = options),
    async stop() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
  return eve;
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

function zipped(response: ServerResponse, body: unknown): void {
  response.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' }).end(gzipSync(JSON.stringify(body)));
}

const killHash = (id: number) => createHash('sha1').update(String(id)).digest('hex');

/** For npm run dev. */
export const EXAMPLE_VIDEO = 'Attrappe-01';
const EXAMPLE_DESCRIPTION = `Ein erfundenes Video.

[Rifter, Aus dem Video]
Damage Control II
Gyrostabilizer II

1MN Afterburner II
Warp Scrambler II

200mm AutoCannon II, Hail S
200mm AutoCannon II, Hail S

Bis zum nächsten Mal!`;

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** What ESI says about every order. */
const asOrder = (order: FakeOrder, i: number) => ({
  duration: 90,
  is_buy_order: false,
  issued: '2026-12-01T12:00:00Z',
  min_volume: 1,
  order_id: 7_000_000_000 + i,
  range: 'region',
  volume_total: order.volume_remain,
});

/** Two sellers at the trade hub, a cheaper one elsewhere in the region and somebody who buys. */
function exampleOrders(region: number, type: number): FakeOrder[] {
  const hub = HUBS.findIndex((place) => place.region === region);
  if (hub < 0) return [];
  const location_id = HUBS[hub]!.id;
  const price = 1000 + type + 100 * hub;
  return [
    { price: price + 50.5, volume_remain: 1000, location_id },
    { price, volume_remain: 5, location_id },
    { price: price - 100, volume_remain: 1000, location_id: 60000001 },
    { price: price - 200, volume_remain: 1000, location_id, is_buy_order: true },
  ];
}

function exampleCharacters(): FakeCharacter[] {
  const skill = (skill_id: number, trained: number, active = trained) => ({
    skill_id,
    trained_skill_level: trained,
    active_skill_level: active,
    skillpoints_in_skill: 1000 * trained,
  });
  // 3300 Gunnery, 3327 Spaceship Command, 3413 Power Grid Management, 3426 CPU Management
  return [
    { id: 90000001, name: 'Mara Testpilot', owner: 'owner-mara', corporation: 98000001, skills: [skill(3300, 5), skill(3327, 5), skill(3413, 5), skill(3426, 5)], implants: [], fittings: [] },
    { id: 90000002, name: 'Alpha Testpilot', owner: 'owner-alpha', corporation: 98000001, skills: [skill(3300, 5, 3), skill(3327, 4, 3)], implants: [], fittings: [] },
    { id: 90000003, name: 'Neuling Testpilot', owner: 'owner-neuling', corporation: NPC_CORPORATION, skills: [], implants: [], fittings: [] },
    { id: 90000004, name: 'Dora Testpilot', owner: 'owner-dora', corporation: 98000002, skills: [skill(3300, 4)], implants: [], fittings: [] },
    { id: 90000005, name: 'Emil Testpilot', owner: 'owner-emil', corporation: 98000001, director: true, skills: [skill(3300, 4)], implants: [], fittings: [] },
    { id: 90000006, name: 'Frida Testpilot', owner: 'owner-frida', corporation: 98000002, director: true, skills: [skill(3300, 3)], implants: [], fittings: [] },
    { id: 90000007, name: 'Gero Testpilot', owner: 'owner-gero', corporation: 98000003, skills: [skill(3300, 3)], implants: [], fittings: [] },
    { id: 90000008, name: 'Hanna Testpilot', owner: 'owner-hanna', corporation: 98000003, skills: [], implants: [], fittings: [] },
  ];
}
