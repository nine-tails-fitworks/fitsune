// What one packaged piece takes up. The game data have the volume of the unpacked one.
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { Sql } from '../db.ts';
import { esi, EsiError, type Visitor } from '../esi.ts';
import { serverSde } from '../fits/ships.ts';
import { errorCode, log } from '../log.ts';

/** Celestials (containers), ships, deployables and structures get smaller when they are packed. */
const PACKABLE = [2, 6, 22, 65];
/** An answer waits this long for EVE. What comes later is stored for the next one. */
const WAIT_MS = 3000;
/** The rest is asked for the next time, because each one counts among the questions of the visitor. */
const AT_ONCE = 20;
const schema = z.object({ packaged_volume: z.number().min(0).nullish() });
/** What EVE is being asked for right now. */
const running = new Map<number, Promise<void>>();
/** When asking for a type failed last. Only types that can be packed, so it stays small. */
const failed = new Map<number, number>();

/**
 * By type, null when nothing is known. `unpacked`: these have the volume of the game data for now, which is never less
 * than the packaged one. `pending`: asking again in a few seconds gives more.
 */
export async function volumesOf(sql: Sql, visitor: Visitor, types: number[]): Promise<{ volumes: Map<number, number | null>; unpacked: number[]; pending: boolean }> {
  const sde = await serverSde();
  const packable = types.filter((type) => PACKABLE.includes(sde?.type(type)?.categoryId ?? 0));
  const read = () => sql<{ type: number; m3: number | null; old: boolean }[]>`
    select type_id as type, m3, fetched_at < now() - interval '30 days' as old from packaged_volume where type_id = any(${packable})`;
  const stored = new Set((await read()).filter(({ old }) => !old).map(({ type }) => type));
  // What failed goes to the end, so that it does not keep the rest waiting.
  const due = packable.filter((type) => !stored.has(type)).sort((a, b) => (failed.get(a) ?? 0) - (failed.get(b) ?? 0));
  let open = Math.min(due.length, AT_ONCE);
  if (due.length > 0) {
    const all = Promise.all(due.slice(0, AT_ONCE).map((type) => ask(sql, visitor, type).finally(() => open--)));
    await Promise.race([all, sleep(WAIT_MS, undefined, { ref: false })]);
  }
  const packed = new Map((await read()).map(({ type, m3 }) => [type, m3]));
  return {
    volumes: new Map(types.map((type) => [type, packed.get(type) ?? sde?.type(type)?.volume ?? null])),
    unpacked: packable.filter((type) => packed.get(type) == null),
    pending: open > 0 || due.length > AT_ONCE,
  };
}

/** Never throws: without an answer the volume stays unknown. */
function ask(sql: Sql, visitor: Visitor, type: number): Promise<void> {
  let work = running.get(type);
  if (!work) {
    work = load(sql, visitor, type)
      .then(() => void failed.delete(type))
      .catch((error: unknown) => {
        failed.set(type, Date.now());
        log('warn', 'volume not loaded', { reason: error instanceof EsiError ? error.code : errorCode(error) });
      })
      .finally(() => running.delete(type));
    running.set(type, work);
  }
  return work;
}

async function load(sql: Sql, visitor: Visitor, type: number): Promise<void> {
  const answer = await esi({ path: `/universe/types/${type}`, schema, group: 'universe' }, visitor);
  if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
  const m3 = answer.data.packaged_volume ?? null;
  await sql`insert into packaged_volume (type_id, m3) values (${type}, ${m3})
    on conflict (type_id) do update set m3 = excluded.m3, fetched_at = now()`;
}
