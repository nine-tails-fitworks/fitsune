import { createHash } from 'node:crypto';
import type { ZodType } from 'zod';
import { getConfig } from './config.ts';
import { request } from './http.ts';
import { free, networkOf, take, takeAll } from './limits.ts';
import { places } from './places.ts';

const COMPATIBILITY_DATE = '2026-11-19';
// The last version with the static data of the universe. shortcut: EVE can drop old versions, then this comes from the SDE.
const STATIC_DATE = '2026-08-18';
const STATIC = /^\/universe\/(stations|systems|constellations|regions|types|factions)(\/|$)/;
/** The version of ESI that has this path. */
export const versionFor = (path: string) => (STATIC.test(path) ? STATIC_DATE : COMPATIBILITY_DATE);
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_PAUSE_S = 900;
const MAX_CACHE_MS = 24 * 3_600_000;
// For a header that is missing or makes no sense.
const DEFAULT_S = 60;
// Keeps one account from using up what EVE allows this whole server.
const CALLS = { name: 'esi calls', max: 30, windowMs: 60_000 };
/**
 * Calls without a token. ESI gives 12000 tokens in 15 minutes for the market, a good answer costs 2: all together use at
 * most 10000 of them, and one visitor 1000. The last 2000 are for those who are signed in, however many strangers ask.
 */
const VISITOR_CALLS = { name: 'esi calls of a visitor', max: 500, windowMs: 900_000 };
const NETWORK_CALLS = { name: 'esi calls of an IPv6 network', max: 1500, windowMs: 900_000 };
const STRANGERS_CALLS = { name: 'esi calls of strangers', max: 4000, windowMs: 900_000 };
const PUBLIC_CALLS = { name: 'esi calls without a token', max: 5000, windowMs: 900_000 };
/** Whether a character still is a director. By character and only for this, so that nobody keeps a right by using up the calls. */
const ROLE_CALLS = { name: 'esi calls about roles', max: 30, windowMs: 60_000 };
/**
 * A structure has up to hundreds of pages, and so have the assets of a character. So they do not use up what the account
 * needs for a click, but one account cannot have the server load for hours.
 */
const BULK_CALLS = { name: 'esi pages of long lists', max: 2000, windowMs: 900_000 };
// With more pauses or failures than this, the oldest one is forgotten.
const MAX_PAUSES = 10_000;
/** Errors are counted for this whole server and not one group. */
const ALL = 'all';
/**
 * ESI allows 100 errors a minute and then answers nobody any more. With this many left everything pauses. No more calls
 * than that are under way at once, so even if all of them fail, the 100 are not reached.
 */
const ERRORS_LEFT = 20;
// shortcut: counted per process, move to the database when a second server runs: both would use up the same 100
const calls = places(ERRORS_LEFT);
/** Of these places, so that calls with a token always find some. */
const publicCalls = places(12);
/** For answers that do not say how many errors are left. The one after these pauses everything. */
const ERRORS = { name: 'esi errors', max: 100 - ERRORS_LEFT - 1, windowMs: DEFAULT_S * 1000 };
/** Of one group. When only its public calls fail, they stop alone and long before all of ESI has to. */
const PUBLIC_ERRORS = { name: 'esi errors without a token', max: 20 - 1, windowMs: DEFAULT_S * 1000 };

// shortcut: pauses are kept per process, move to the database when a second server runs
const pauses = new Map<string, number>();
/** The last failure of a request. It counts for its token only: a new one may be allowed what the old one was not. */
const failures = new Map<string, { code: EsiError['code']; token: string | undefined; until: number }>();

export class EsiError extends Error {
  override name = 'EsiError';
  /** Nothing was sent after TOO_MANY_CALLS, which is about this account or visitor, and BUSY, when too many others are under way. */
  code: 'PAUSED' | 'BUSY' | 'TOO_MANY_CALLS' | 'UNAVAILABLE' | 'FORBIDDEN' | 'REJECTED' | 'UNEXPECTED_ANSWER';
  retryAt?: Date;
  /** Not sent: this is the failure of an earlier call, less than a minute old. */
  remembered?: true;
  constructor(code: EsiError['code'], retryAt?: number) {
    // Fixed text: path, token and answer can all carry secrets.
    super(`ESI call failed: ${code}`);
    this.code = code;
    if (retryAt) this.retryAt = new Date(retryAt);
  }
}

type Route<T> = {
  method?: 'GET' | 'POST';
  path: string;
  schema: ZodType<T>;
  body?: unknown;
  /** The rate limit group of ESI this route counts against. */
  group: string;
  /** For an answer that is larger than all others. */
  maxBytes?: number;
};
export type EsiAnswer<T> =
  | { status: 'fresh'; data: T; etag: string | null; expiresAt: Date; /** Null when ESI does not say it. */ pages: number | null }
  | { status: 'unchanged'; expiresAt: Date };

type Auth = {
  token: string;
  characterId: number;
  accountId: string;
  /** Throws when the permission is gone. Asked right before sending, because a call may have waited until then. */
  granted(): Promise<unknown>;
  /** One of the many pages of a structure or of assets, the name of a place, or something else that nobody has clicked for. */
  bulk?: boolean;
  /** Asks whether this character is a director. */
  role?: true;
};
/** For routes anybody may ask. `visitor` is the account of who wants to know, or the address without one. EVE does not get it. */
export type Visitor = { visitor: string; signedIn: boolean; /** So many of the own calls stay for something else. */ keep?: number; token?: never };

const limitsOf = (caller: Auth | Visitor) => {
  if (!('visitor' in caller) && caller.role) return [[ROLE_CALLS, String(caller.characterId)]] as const;
  if (!('visitor' in caller)) return [[caller.bulk ? BULK_CALLS : CALLS, caller.accountId]] as const;
  const { visitor, signedIn, keep = 0 } = caller;
  const own = [[{ ...VISITOR_CALLS, max: VISITOR_CALLS.max - keep }, visitor], [PUBLIC_CALLS, ALL]] as const;
  return signedIn ? own : ([...own, [NETWORK_CALLS, networkOf(visitor)], [STRANGERS_CALLS, ALL]] as const);
};

/** Why no call of this visitor would be sent now, null when one would. For many calls, ask this before each of them is made. */
export function blocked(group: string, visitor: Visitor): 'eve' | 'limit' | null {
  if (pausedUntil(ALL) || pausedUntil(group)) return 'eve';
  return free(limitsOf(visitor)) ? null : 'limit';
}

/**
 * The only way to ESI. Throws an EsiError, or what `granted` throws. A request that failed is not sent again for a
 * minute, it fails with the same code meanwhile.
 */
export async function esi<T>(route: Route<T>, caller: Auth | Visitor, cached?: { etag: string }): Promise<EsiAnswer<T>> {
  const auth = 'visitor' in caller ? null : caller;
  // ESI counts calls without a token for this server.
  const bucket = auth ? `${route.group} ${auth.characterId}` : route.group;
  // A body can be long, and the path has the character.
  const key = createHash('sha256').update(JSON.stringify([route.method, route.path, route.body])).digest('hex');
  const failed = failures.get(key);
  const restsUntil = failed && failed.token === auth?.token ? failed.until : 0;
  const paused = () => Math.max(pausedUntil(ALL), pausedUntil(bucket));
  const until = paused();
  if (until > restsUntil) throw new EsiError('PAUSED', until);
  if (restsUntil > Date.now()) throw Object.assign(new EsiError(failed!.code), { remembered: true });
  const limits = limitsOf(caller);
  if (!free(limits)) throw new EsiError('TOO_MANY_CALLS');

  const run = async () => {
    if (!free(limits)) throw new EsiError('TOO_MANY_CALLS');
    await auth?.granted();
    const now = paused();
    if (now) throw new EsiError('PAUSED', now);
    // Only what is sent counts. Others may have used up the rest meanwhile.
    if (!takeAll(limits)) throw new EsiError('TOO_MANY_CALLS');
    try {
      return await send(route, auth, bucket, cached);
    } catch (error) {
      // A pause is known already, with an end of its own.
      if (error instanceof EsiError && error.code !== 'PAUSED') {
        failures.delete(key);
        failures.set(key, { code: error.code, token: auth?.token, until: Date.now() + DEFAULT_S * 1000 });
        if (failures.size > MAX_PAUSES) failures.delete(failures.keys().next().value!);
      }
      throw error;
    }
  };
  return auth ? inPlace(calls, run) : inPlace(publicCalls, () => inPlace(calls, run));
}

async function inPlace<T>(line: ReturnType<typeof places>, run: () => Promise<T>): Promise<T> {
  if (!(await line.take())) throw new EsiError('BUSY');
  try {
    return await run();
  } finally {
    line.leave();
  }
}

async function send<T>(route: Route<T>, auth: Auth | null, bucket: string, cached?: { etag: string }): Promise<EsiAnswer<T>> {
  const { base, userAgent } = getConfig().esi;
  const headers: Record<string, string> = {
    accept: 'application/json',
    'user-agent': userAgent,
    'x-compatibility-date': versionFor(route.path),
  };
  if (auth) headers.authorization = `Bearer ${auth.token}`;
  if (cached) headers['if-none-match'] = cached.etag;
  if (route.body !== undefined) headers['content-type'] = 'application/json';
  const response = await request(base, route.path, {
    method: route.method ?? 'GET',
    headers,
    body: route.body === undefined ? null : JSON.stringify(route.body),
    maxBytes: route.maxBytes ?? MAX_BYTES,
  }).catch(() => {
    countError();
    if (!auth) countPublicError(bucket);
    throw new EsiError('UNAVAILABLE');
  });

  const { status } = response;
  // "150/15m": below a tenth of it the group rests for a minute.
  const limit = parseInt(response.headers.get('x-ratelimit-limit') ?? '', 10);
  if (Number(response.headers.get('x-ratelimit-remaining') ?? NaN) < limit / 10) pause(bucket, DEFAULT_S);
  const reset = seconds(response.headers.get('x-esi-error-limit-reset'));
  const remain = parseInt(response.headers.get('x-esi-error-limit-remain') ?? '', 10);
  if (remain <= ERRORS_LEFT) pause(ALL, reset);
  if (status >= 400 && Number.isNaN(remain)) countError();
  if (status >= 400 && !auth) countPublicError(bucket);
  if (status === 429) throw new EsiError('PAUSED', pause(bucket, seconds(response.headers.get('retry-after'))));
  if (status === 420) throw new EsiError('PAUSED', pause(ALL, reset));
  if (status === 304 && cached) return { status: 'unchanged', expiresAt: expiry(response) };
  if (status === 401 || status === 403) throw new EsiError('FORBIDDEN');
  if (status >= 500) throw new EsiError('UNAVAILABLE');
  if (status >= 400) throw new EsiError('REJECTED');
  if (!response.ok) throw new EsiError('UNEXPECTED_ANSWER');

  const parsed = route.schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw new EsiError('UNEXPECTED_ANSWER');
  const pages = response.headers.get('x-pages');
  return { status: 'fresh', data: parsed.data, etag: response.headers.get('etag'), expiresAt: expiry(response), pages: pages === null ? null : Number(pages) };
}

function countError(): void {
  if (!take(ERRORS, ALL)) pause(ALL, DEFAULT_S);
}

function countPublicError(bucket: string): void {
  if (!take(PUBLIC_ERRORS, bucket)) pause(bucket, DEFAULT_S);
}

function pausedUntil(key: string): number {
  const until = pauses.get(key) ?? 0;
  if (until > Date.now()) return until;
  pauses.delete(key);
  return 0;
}

/** Gives the end of the pause. An answer that arrives later never shortens one EVE asked for. */
function pause(key: string, forSeconds: number): number {
  const until = Math.max(pauses.get(key) ?? 0, Date.now() + forSeconds * 1000);
  pauses.delete(key);
  pauses.set(key, until);
  if (pauses.size > MAX_PAUSES) pauses.delete(pauses.keys().next().value!);
  return until;
}

function seconds(header: string | null): number {
  const value = Number(header ?? NaN);
  return value > 0 ? Math.min(value, MAX_PAUSE_S) : DEFAULT_S;
}

function expiry(response: Response): Date {
  const now = Date.now();
  const value = Date.parse(response.headers.get('expires') ?? '');
  // A date in the past would have every page ask again.
  return new Date(value > now ? Math.min(value, now + MAX_CACHE_MS) : now + DEFAULT_S * 1000);
}
