// Finds fits in the descriptions of videos, by the official interface of YouTube and only with the key of the owner. Only the
// id of a video goes into an address, and only its fits are kept.
import { z } from 'zod';
import type { Sde } from '@eveshipfit/sde-loader';
import { shipsIn } from '../../doctrine/text.ts';
import { fitsInText } from '../../library/links.ts';
import { FitImportError } from '../../sim/engine.ts';
import { getConfig } from '../config.ts';
import type { Sql } from '../db.ts';
import { readPasted } from '../fits/reader.ts';
import { serverSde } from '../fits/ships.ts';
import { request, retryAfterMs } from '../http.ts';
import { errorCode, log } from '../log.ts';
import { places } from '../places.ts';
import { MIN_MODULES } from './archive.ts';
import { isPassing, killFit, LinkError, TIMEOUTS } from './kill.ts';
import { videoFits, type Hit } from './search.ts';
import { readAll, storeVideo, type LibraryFit } from './store.ts';

/** Tests change these. `visitorMs` is for everything that one link leads to. */
export const VIDEO_LIMITS = { timeoutMs: 8000, maxBytes: 4 * 1024 * 1024, visitorMs: 25_000 };
const HOUR = 3_600_000;
const FAILED_PAUSE = 60_000;
/** The key or the number of requests is refused, and that does not change within a minute. */
const REFUSED_PAUSE = HOUR;
const LOOK_PAUSE = 10 * 60_000;
/** So many videos YouTube gives at once, and so many of each channel are read. */
const AT_ONCE = 50;

/** In a row. */
let timeouts = 0;
const line = places(1);
const stores = places(1);
/** Videos that are being read for somebody. */
const going = new Map<string, Promise<void>>();

/** The fits from the description of this video. It is asked for at most once an hour. Throws a LinkError or what `killFit` throws. */
export async function readVideo(sql: Sql, id: string): Promise<Hit[]> {
  if (!getConfig().youtube) throw new LinkError('youtube', 'OFF');
  const [fresh] = await sql`select from library_video where id = ${id} and checked_at > now() - interval '1 hour'`;
  if (!fresh) {
    const reading = going.get(id) ?? readNow(sql, id).finally(() => going.delete(id));
    going.set(id, reading);
    await reading;
  }
  return videoFits(sql, id);
}

async function readNow(sql: Sql, id: string): Promise<void> {
  const signal = AbortSignal.timeout(VIDEO_LIMITS.visitorMs);
  try {
    await readOne(sql, id, (await descriptions(sql, [id], signal)).get(id), signal);
  } catch (error) {
    // The time is up, or the library is being filled.
    if (signal.aborted || (error as { code?: string }).code === '55P03') throw new LinkError('youtube', 'BUSY');
    throw error;
  }
}

/** Without a description the video is gone, and its finds go, too. Null: it is there and not readable. */
async function readOne(sql: Sql, id: string, description: string | null | undefined, signal: AbortSignal): Promise<void> {
  if (description === null) throw new LinkError('youtube', 'UNREADABLE');
  const fits = description === undefined ? [] : await fitsOf(description, signal);
  // While the library is being filled each of them would hold a connection.
  if (!(await stores.take())) throw new LinkError('youtube', 'BUSY');
  try {
    await storeVideo(sql, id, fits);
  } finally {
    stores.leave();
  }
}

async function fitsOf(description: string, signal: AbortSignal): Promise<LibraryFit[]> {
  const sde = (await serverSde())!;
  const { eft, kills } = fitsInText(description, shipsIn(sde));
  const texts = eft.map((text) => withoutTalk(text, sde));
  for (const kill of kills) {
    signal.throwIfAborted();
    const text = await killFit(kill).catch((error: unknown) => {
      if (isPassing(error)) throw error;
      return null;
    });
    if (text !== null) texts.push(text);
  }
  const answers = await readAll(texts, readWhole, signal);
  return [...new Map(answers.flatMap(({ row }) => (row ? [[row.fingerprint, row] as const] : []))).values()];
}

/** A hull with next to nothing on it is no fit, as in the archive. */
async function readWhole(text: string) {
  const fit = await readPasted(text, { library: true });
  if (fit.esi.items.filter(({ flag }) => /^(Lo|Med|Hi)Slot/.test(flag)).length < MIN_MODULES) throw new FitImportError('NOT_A_FIT', 'too few modules');
  return fit;
}

/** The name of the part in a line of an EFT. */
export const partIn = (line: string) => line.replace(/^\[\d+\] /, '').split(',', 1)[0]!.replace(/ x\d+$/, '').replace(/ \[\d+\]$/, '').replace(/ \/offline$/i, '').trim();

/**
 * An EFT without what follows its last part after an empty line or from an address on. A word or an address in between stays,
 * and then the fit is refused.
 */
function withoutTalk(eft: string, sde: Sde): string {
  const isPart = (line: string) => sde.typeByName(partIn(line)) !== undefined;
  const [header, ...lines] = eft.split('\n');
  const last = lines.findLastIndex(isPart);
  const end = lines.findIndex((line, i) => i > last && /^$|https?:\/\//i.test(line));
  return [header, ...(end < 0 ? lines : lines.slice(0, end))].join('\n');
}

const listOf = <T extends z.ZodType>(kind: string, item: T) => z.object({ kind: z.literal(`youtube#${kind}ListResponse`), items: z.array(item).default([]) });
const videoId = z.string().regex(/^[\w-]{11}$/);
const videosSchema = listOf('video', z.object({ id: videoId, snippet: z.object({ description: z.string().max(20_000).default('').catch(null as never) }) }));
const channelsSchema = listOf('channel', z.object({ contentDetails: z.object({ relatedPlaylists: z.object({ uploads: z.string().regex(/^[\w-]{1,64}$/) }) }) }));
const uploadsSchema = listOf('playlistItem', z.object({ contentDetails: z.object({ videoId }) }));

/** The text of each of these videos that is there. */
async function descriptions(sql: Sql, ids: string[], signal: AbortSignal): Promise<Map<string, string | null>> {
  const { items } = await ask(sql, 'videos', { part: 'snippet', id: ids.join(','), fields: 'kind,items(id,snippet(description))' }, videosSchema, signal);
  return new Map(items.map(({ id, snippet }) => [id, snippet.description]));
}

/** `fields` leaves out what nobody needs, such as titles. */
async function ask<T>(sql: Sql, what: string, query: Record<string, string>, schema: z.ZodType<T>, signal: AbortSignal): Promise<T> {
  const { youtube } = getConfig();
  if (!youtube) throw new LinkError('youtube', 'OFF');
  if (!(await line.take())) throw new LinkError('youtube', 'BUSY');
  try {
    signal.throwIfAborted();
    const [paused] = await sql`select from library_youtube where paused_until > now()`;
    if (paused) throw new LinkError('youtube', 'UNAVAILABLE');
    const pause = async (ms: number, fields: { status?: number; reason: string }) => {
      const seconds = ms / 1000;
      await sql`insert into library_youtube (paused_until) values (now() + make_interval(secs => ${seconds}))
        on conflict (one_row) do update set paused_until = excluded.paused_until`;
      log('warn', 'youtube paused', { ...fields, seconds });
      return new LinkError('youtube', 'UNAVAILABLE');
    };
    const { timeoutMs, maxBytes } = VIDEO_LIMITS;
    let response: Response;
    try {
      // In an address the key would get into logs on the way.
      response = await request(youtube.base, `/youtube/v3/${what}?${new URLSearchParams(query)}`, { headers: { accept: 'application/json', 'x-goog-api-key': youtube.key }, timeoutMs, maxBytes, signal });
    } catch (error) {
      signal.throwIfAborted();
      const { message, cause } = error as Error & { cause?: { code?: string } };
      if (cause?.code === 'ANSWER_TOO_LARGE') throw new LinkError('youtube', 'UNREADABLE');
      if (cause?.code === 'TimeoutError' && ++timeouts < TIMEOUTS) throw new LinkError('youtube', 'UNAVAILABLE');
      timeouts = 0;
      throw await pause(FAILED_PAUSE, { reason: message });
    }
    timeouts = 0;
    const answer: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const { status } = response;
      const reason = reasonOf(answer);
      // About this one playlist, not about the key.
      if (status === 404 || reason === 'playlistItemsNotAccessible') throw new LinkError('youtube', 'NOT_FOUND');
      if (status === 401 || status === 403) throw await pause(REFUSED_PAUSE, { status, reason });
      if (status === 429) throw await pause(retryAfterMs(response), { status, reason });
      if (status >= 500) throw await pause(FAILED_PAUSE, { status, reason });
      // About this one link. Also a key that YouTube does not know comes like this, so the log has to say it.
      log('warn', 'youtube refused a request', { status, reason });
      throw new LinkError('youtube', 'UNREADABLE');
    }
    const parsed = schema.safeParse(answer);
    if (!parsed.success) throw new LinkError('youtube', 'UNREADABLE');
    return parsed.data;
  } finally {
    line.leave();
  }
}

/** Such as `quotaExceeded`. Only a plain word: an answer can repeat what was sent. */
function reasonOf(answer: unknown): string {
  const parsed = z.object({ error: z.object({ errors: z.tuple([z.object({ reason: z.string().regex(/^[a-zA-Z]{1,40}$/) })]).rest(z.unknown()) }) }).safeParse(answer);
  const reason = parsed.success ? parsed.data.error.errors[0].reason : 'unknown';
  return reason === getConfig().youtube?.key ? 'unknown' : reason;
}

/** The work of the worker: asks again for the videos with finds that are 25 days old, and once a day for the new ones of the channels. */
export async function runVideos(sql: Sql, signal: AbortSignal): Promise<number> {
  const { youtube } = getConfig();
  if (!youtube || !(await serverSde())) return LOOK_PAUSE;
  const [state] = await sql<{ paused: boolean | null; looked: boolean | null }[]>`
    select paused_until > now() as paused, channels_at > now() - interval '1 day' as looked from library_youtube`;
  if (state?.paused) return LOOK_PAUSE;
  // In any order: one that cannot be read now must not keep the others waiting.
  const old = await sql<{ id: string }[]>`
    select id from library_video where checked_at < now() - interval '25 days' and exists (select from library_sighting where source = 'video' and ref = id)
    order by random() limit ${AT_ONCE}`;
  const again = old.length > 0 && (await readMany(sql, old.map(({ id }) => id), signal).catch((error: unknown) => {
    if (signal.aborted || isPassing(error)) throw error;
    return false;
  }));
  const now = () => sql`now()`;
  if (youtube.channels.length > 0 && !state?.looked) {
    const looked = (at: ReturnType<typeof now>) => sql`insert into library_youtube (channels_at) values (${at}) on conflict (one_row) do update set channels_at = excluded.channels_at`;
    await looked(now());
    try {
      await readChannels(sql, youtube.channels, signal);
    } catch (error) {
      if (signal.aborted || isPassing(error)) await looked(sql`null`);
      throw error;
    }
  }
  return again && old.length === AT_ONCE ? 0 : LOOK_PAUSE;
}

async function readChannels(sql: Sql, channels: string[], signal: AbortSignal): Promise<void> {
  const { items } = await ask(sql, 'channels', { part: 'contentDetails', id: channels.join(','), maxResults: String(AT_ONCE), fields: 'kind,items(contentDetails(relatedPlaylists(uploads)))' }, channelsSchema, signal);
  if (items.length < channels.length) log('warn', 'youtube channels missing', { channels: channels.length, found: items.length });
  for (const { contentDetails: { relatedPlaylists: { uploads } } } of items.slice(0, channels.length)) {
    const query = { part: 'contentDetails', playlistId: uploads, maxResults: String(AT_ONCE), fields: 'kind,items(contentDetails(videoId))' };
    const list = await ask(sql, 'playlistItems', query, uploadsSchema, signal).catch((error: unknown) => {
      if (isPassing(error)) throw error;
      log('warn', 'youtube channel failed', { reason: errorCode(error) });
      return { items: [] };
    });
    const ids = [...new Set(list.items.map(({ contentDetails }) => contentDetails.videoId))].slice(0, AT_ONCE);
    const known = new Set((await sql<{ id: string }[]>`select id from library_video where id = any(${ids})`).map(({ id }) => id));
    const unread = ids.filter((id) => !known.has(id));
    if (unread.length > 0) await readMany(sql, unread, signal);
  }
}

/** Whether all of them could be read. The others keep their finds until the next time. */
async function readMany(sql: Sql, ids: string[], signal: AbortSignal): Promise<boolean> {
  const texts = await descriptions(sql, ids, signal);
  let failed = 0;
  for (const id of ids) {
    try {
      await readOne(sql, id, texts.get(id), signal);
    } catch (error) {
      signal.throwIfAborted();
      failed++;
      if (failed === 1) log('warn', 'video not read', { reason: errorCode(error) });
    }
  }
  log('info', 'videos read', { videos: ids.length, gone: ids.length - texts.size, failed });
  return failed === 0;
}
