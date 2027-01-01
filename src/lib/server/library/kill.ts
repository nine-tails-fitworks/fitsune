// Reads single killmails for links to zKillboard, whoever gives them: only the number of the killmail goes into an address.
import { z } from 'zod';
import { MAX_FIT_BYTES } from '../../sim/engine.ts';
import { getConfig, type Config } from '../config.ts';
import { esi, EsiError } from '../esi.ts';
import { ReaderError } from '../fits/reader.ts';
import { serverSde } from '../fits/ships.ts';
import { request, retryAfterMs } from '../http.ts';
import { log } from '../log.ts';
import { places } from '../places.ts';
import { cut, id, isModuleSlot, lostSchema, SHIP } from './archive.ts';

/**
 * Why a link gives nothing. OFF: the owner has not set it up. UNAVAILABLE: the other server does not answer or wants a
 * pause. BUSY: too many others are being read. All others are about this one link and stay so.
 */
export class LinkError extends Error {
  override name = 'LinkError';
  code: 'OFF' | 'UNAVAILABLE' | 'BUSY' | 'NOT_FOUND' | 'NO_FIT' | 'UNREADABLE';
  at: 'zkill' | 'youtube';
  constructor(at: LinkError['at'], code: LinkError['code']) {
    super(`The link gives nothing: ${at} ${code}`);
    this.at = at;
    this.code = code;
  }
}
/** The same link can work in a while. */
export const isPassing = (error: unknown) => !(error instanceof LinkError) || error.code === 'UNAVAILABLE' || error.code === 'BUSY';

/** Tests change these. */
export const KILL_LIMITS = { timeoutMs: 8000, maxBytes: 1024 * 1024, known: 500 };
const HOUR = 3_600_000;
const FAILED_PAUSE = 60_000;
/** So many in a row are about the service and not about one link. */
export const TIMEOUTS = 3;

// shortcut: kept per process, move to the database when a second server runs
const known = new Map<number, { until: number; text: Promise<string> }>();
const line = places(1);
let pausedUntil = 0;
let timeouts = 0;

/** For tests. */
export function forgetKills(): void {
  known.clear();
  pausedUntil = 0;
  timeouts = 0;
}

/**
 * Ship and items of a killmail, ready for `readPasted`. Nothing about a person is in it. zKillboard is asked at most once an
 * hour for the same one, and for one at a time. Throws a LinkError, or an EsiError when EVE has it and does not answer.
 */
export async function killFit(id: number): Promise<string> {
  const { zkill } = getConfig();
  if (!zkill) throw new LinkError('zkill', 'OFF');
  const before = known.get(id);
  if (before && before.until > Date.now()) return before.text;
  const entry = { until: Date.now() + HOUR, text: load(id, zkill) };
  known.delete(id);
  known.set(id, entry);
  if (known.size > KILL_LIMITS.known) known.delete(known.keys().next().value!);
  try {
    return await entry.text;
  } catch (error) {
    if (isPassing(error) && known.get(id) === entry) known.delete(id);
    throw error;
  }
}

/** Without the killmail itself only what EVE needs to give it out. */
const answerSchema = z
  .array(z.object({ killmail_id: id, victim: lostSchema.optional(), zkb: z.object({ hash: z.string().regex(/^[0-9a-f]{40}$/) }) }))
  .max(1);

async function load(killId: number, zkill: NonNullable<Config['zkill']>): Promise<string> {
  const sde = await serverSde();
  if (!sde) throw new ReaderError('NO_DATA');
  const [mail] = await inTurn(() => ask(killId, zkill));
  if (!mail) throw new LinkError('zkill', 'NOT_FOUND');
  if (mail.killmail_id !== killId) throw new LinkError('zkill', 'UNREADABLE');
  const victim = mail.victim ?? (await fromEve(killId, mail.zkb.hash));
  const ship = sde.type(victim.ship_type_id);
  // A capsule has no slots. A structure has some, but it is no ship.
  if ((ship && ship.categoryId !== SHIP) || !victim.items.some(({ flag }) => isModuleSlot(flag))) throw new LinkError('zkill', 'NO_FIT');
  const text = cut(victim, sde, killId);
  if (text.length > MAX_FIT_BYTES) throw new LinkError('zkill', 'UNREADABLE');
  return text;
}

async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (!(await line.take())) throw new LinkError('zkill', 'BUSY');
  try {
    // Those before may have been told to wait.
    if (pausedUntil > Date.now()) throw new LinkError('zkill', 'UNAVAILABLE');
    return await run();
  } finally {
    line.leave();
  }
}

async function ask(killId: number, { api, userAgent }: NonNullable<Config['zkill']>): Promise<z.infer<typeof answerSchema>> {
  const pause = (reason: string, ms: number) => {
    pausedUntil = Date.now() + ms;
    log('warn', 'zkillboard paused', { reason, seconds: ms / 1000 });
    return new LinkError('zkill', 'UNAVAILABLE');
  };
  const { timeoutMs, maxBytes } = KILL_LIMITS;
  let response: Response;
  try {
    response = await request(api, `/api/killID/${killId}/`, { headers: { accept: 'application/json', 'accept-encoding': 'gzip', 'user-agent': userAgent }, timeoutMs, maxBytes });
  } catch (error) {
    const { message, cause } = error as Error & { cause?: { code?: string } };
    if (cause?.code === 'ANSWER_TOO_LARGE') throw new LinkError('zkill', 'UNREADABLE');
    if (cause?.code === 'TimeoutError' && ++timeouts < TIMEOUTS) throw new LinkError('zkill', 'UNAVAILABLE');
    timeouts = 0;
    throw pause(message, FAILED_PAUSE);
  }
  timeouts = 0;
  const { status } = response;
  if (status === 404) return [];
  if (status === 429) throw pause('status 429', retryAfterMs(response));
  // Refused altogether: asking every minute would make it worse.
  if (status === 401 || status === 403) throw pause(`status ${status}`, HOUR);
  if (status >= 500) throw pause(`status ${status}`, FAILED_PAUSE);
  // Any other refusal is about this link, and its body is no killmail.
  const answer = answerSchema.safeParse(await response.json().catch(() => undefined));
  if (!response.ok || !answer.success) throw new LinkError('zkill', 'UNREADABLE');
  return answer.data;
}

async function fromEve(killId: number, hash: string): Promise<z.infer<typeof lostSchema>> {
  try {
    const route = { path: `/killmails/${killId}/${hash}`, schema: z.object({ killmail_id: z.literal(killId), victim: lostSchema }), group: 'killmail' };
    const answer = await esi(route, { visitor: 'killmails', signedIn: true });
    if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
    return answer.data.victim;
  } catch (error) {
    // EVE knows no such killmail, or it has another form.
    if (error instanceof EsiError && (error.code === 'REJECTED' || error.code === 'UNEXPECTED_ANSWER')) throw new LinkError('zkill', 'UNREADABLE');
    throw error;
  }
}
