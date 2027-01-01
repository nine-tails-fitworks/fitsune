import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { readSdeState } from '../../../worker/sde-update.ts';
import { FitImportError, type EsiFitting, type FitImportErrorCode, type Missing, type Mutation } from '../../sim/engine.ts';
import type { Change } from '../../advisor/changes.ts';
import type { Sheet } from '../../bench/sheet.ts';
import type { LibraryFacts } from '../../library/facts.ts';
import type { Part } from '../../market/parts.ts';
import type { Loss } from '../../sim/losses.ts';
import { locale, type Locale } from '../../i18n.ts';
import type { SkillLevels } from '../../sim/skills.ts';
import type { FitStats } from '../../sim/stats.ts';
import { getConfig } from '../config.ts';
import { log } from '../log.ts';

export type ReadFit = {
  /** What gets stored. */
  esf: string;
  eft: string;
  /** With the values of mutated modules, for Pyfa. Null for a fit without any. */
  eftRolled: string | null;
  name: string;
  shipTypeId: number;
  build: number;
  stats: FitStats;
  /** How far the weapons shoot, in metres, as far as the ship can lock. 0 without any. */
  reach: number;
  sheet: Sheet;
  /** The names of the implants in the stored fit. `sheet` has those of the view. */
  implants: string[];
  losesInEft: Loss[];
  /** What the game gets, before anything is cut to its limits. */
  esi: EsiFitting;
  losesInGame: Loss[];
  /** What has to be bought for the stored fit. */
  parts: Part[];
  /** What the given text had and the fit has not. Empty for a stored fit, which is refused instead. */
  missing: Missing;
  /** Only when asked for with `ammo`: what the empty weapons got from the cargo. `stats`, `reach` and `sheet` count with it, the rest does not. */
  loaded?: { indexes: number[]; charges: string[] };
  /** Only when asked for. Then nobody looks what the other formats would lose, and both lists of that are empty. */
  library?: LibraryFacts;
};
/** Without it: all skills at V and the implants of the fit. It changes `stats` and `sheet` only. */
export type View = { skills: SkillLevels | 'all5'; implants: number[] | 'fit' | 'none' };

export type Request = { text: string; view?: View | undefined; pasted: boolean; library?: true; /** For a find: nobody has chosen the states in it. */ statesAnew?: true; /** Made before anything is calculated. */ changes?: Change[]; /** What parts have rolled that the text gives without their values. */ rolls?: Roll[]; /** Empty weapons are calculated with the best charge of these and of the cargo. */ ammo?: number[] };
/** `type` is what the part has become. */
export type Roll = { type: number; mutation: Mutation };
type ReadOptions = Pick<Request, 'library' | 'statesAnew' | 'changes' | 'rolls' | 'view' | 'ammo'>;
export type Answer =
  | { fit: ReadFit }
  | { refused: { code: FitImportErrorCode; message: string; typeName: string | undefined } };
type Job = Request & { language: Locale; resolve: (fit: ReadFit) => void; reject: (error: unknown) => void };

/** NO_DATA: there is no game data. BUSY: too many fits wait. FAILED: the thread did not start. CRASHED: it broke over this fit. */
export class ReaderError extends Error {
  override name = 'ReaderError';
  code: 'NO_DATA' | 'BUSY' | 'FAILED' | 'CRASHED';
  constructor(code: ReaderError['code']) {
    super(`The fit reader cannot work: ${code}`);
    this.code = code;
  }
}

/** Tests change these. */
export const READ_LIMITS = { fitMs: 2000, startMs: 30_000, waiting: 100 };
// From the project folder: Node runs the source directly, also for the built server.
const THREAD = 'src/lib/server/fits/reader-thread.ts';

const queue: Job[] = [];
let working = false;
let thread: { worker: Worker; dir: string } | undefined;

/**
 * Reads a stored fit in a thread of its own, one after the other. Throws a FitImportError when the text is the problem and a
 * ReaderError when it is not.
 */
export function readFit(text: string, view?: View, options: ReadOptions = {}): Promise<ReadFit> {
  return read({ text, view, pasted: false, ...options });
}

/** Reads a fit from strangers like `readFit`, but leaves out what nobody knows and names it. */
export function readPasted(text: string, options: ReadOptions = {}): Promise<ReadFit> {
  return read({ text, pasted: true, ...options });
}

function read(request: Request): Promise<ReadFit> {
  if (queue.length >= READ_LIMITS.waiting) return Promise.reject(new ReaderError('BUSY'));
  return new Promise((resolve, reject) => {
    queue.push({ ...request, language: locale(), resolve, reject });
    if (!working) void work();
  });
}

async function work(): Promise<void> {
  working = true;
  for (let job; (job = queue.shift()); ) {
    let worker: Worker;
    try {
      worker = await currentThread();
    } catch (error) {
      // Everybody who waits gets the answer. Trying again for each of them would only take longer.
      for (const waiting of [job, ...queue.splice(0)]) waiting.reject(error);
      continue;
    }
    await ask(worker, job).then(job.resolve, job.reject);
  }
  working = false;
}

/** The folder of the current game data. Throws a ReaderError when there is none. */
export async function gameDataDir(): Promise<string> {
  const { dataDir } = getConfig();
  const state = await readSdeState(dataDir).catch((error: unknown) => {
    log('error', 'game data state not readable', { error });
    throw new ReaderError('FAILED');
  });
  const dir = state && resolve(dataDir, 'sde', state.current);
  if (!dir || !existsSync(join(dir, 'sde.dat'))) throw new ReaderError('NO_DATA');
  return dir;
}

/** The running thread, or a new one when there is none or the game data has changed. */
async function currentThread(): Promise<Worker> {
  const dir = await gameDataDir();
  if (thread?.dir === dir) return thread.worker;
  if (thread) stop(thread.worker);

  // It needs no settings, and what handles text from strangers should not hold secrets.
  const worker = new Worker(resolve(THREAD), { workerData: dir, env: {}, execArgv: [] });
  // Without a listener an error of the thread would end the server.
  worker.on('error', () => {});
  worker.on('exit', () => {
    if (thread?.worker === worker) thread = undefined;
  });
  try {
    await once(worker, 'message', { signal: AbortSignal.timeout(READ_LIMITS.startMs) });
  } catch (error) {
    log('error', 'fit reader did not start', { error });
    stop(worker);
    throw new ReaderError('FAILED');
  }
  worker.unref();
  thread = { worker, dir };
  return worker;
}

async function ask(worker: Worker, { resolve: _, reject: __, ...request }: Job): Promise<ReadFit> {
  // Keeps the process alive only while there is something to read.
  worker.ref();
  const signal = AbortSignal.timeout(READ_LIMITS.fitMs);
  let answer: Answer;
  try {
    worker.postMessage(request satisfies Request & { language: Locale });
    [answer] = (await once(worker, 'message', { signal })) as [Answer];
  } catch (error) {
    stop(worker);
    if (signal.aborted) throw new FitImportError('TIMEOUT', 'Reading the fit took too long.');
    log('error', 'fit reader broke', { error });
    throw new ReaderError('CRASHED');
  }
  worker.unref();
  if ('fit' in answer) return answer.fit;
  const { code, message, typeName } = answer.refused;
  throw new FitImportError(code, message, typeName === undefined ? {} : { typeName });
}

function stop(worker: Worker): void {
  if (thread?.worker === worker) thread = undefined;
  void worker.terminate();
}
