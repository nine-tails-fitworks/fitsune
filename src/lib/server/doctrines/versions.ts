import { compareVersions, type Difference } from '../../doctrine/compare.ts';
import { MAX_PUBLICATIONS, MAX_VERSIONS } from '../../doctrine/types.ts';
import type { Sql } from '../db.ts';
import { noteSchema } from '../fits/store.ts';
import { writeLog } from '../rooms/log.ts';
import { forgetAnswers } from './readiness.ts';
import { checked, getDoctrine, inDoctrine, type Refusal, type SeenDoctrine } from './store.ts';

/**
 * Makes the draft the newest version, which never changes again. CHANGED: this is not the state somebody has seen.
 * NOTHING: there is no draft. EMPTY: it has no fit. TOO_MANY: MAX_PUBLICATIONS in this room within a day.
 */
export async function publish(
  sql: Sql, accountId: string, id: string, revision: number, change: string,
): Promise<{ version: number } | 'CHANGED' | 'NOTHING' | 'EMPTY' | 'TOO_MANY' | Refusal> {
  const said = checked(noteSchema(500), change);
  // Exclusive, because it counts what the room has.
  return inDoctrine(sql, accountId, id, 'manager', async (tx, doctrine, actor) => {
    if (doctrine.revision !== revision) return 'CHANGED';
    const [draft] = await tx<{ id: string; empty: boolean }[]>`
      select id, not exists (select from doctrine_position where version_id = doctrine_version.id) as empty from doctrine_version where doctrine_id = ${id} and number is null`;
    if (!draft) return 'NOTHING';
    if (draft.empty) return 'EMPTY';
    const [day] = await tx<{ n: number }[]>`select count(*)::int as n from room_log where room_id = ${doctrine.roomId} and kind = 'published' and at > now() - interval '1 day'`;
    if (day!.n >= MAX_PUBLICATIONS) return 'TOO_MANY';
    const [published] = await tx<{ version: number }[]>`
      update doctrine_version set published_at = now(), change = ${said},
        number = (select coalesce(max(number), 0) + 1 from doctrine_version where doctrine_id = ${id})
      where id = ${draft.id} returning number as version`;
    const { version } = published!;
    // They are about the fits of the version before.
    await forgetAnswers(tx, id);
    await tx`delete from doctrine_version where doctrine_id = ${id} and number <= ${version - MAX_VERSIONS}`;
    await tx`update doctrine set revision = revision + 1 where id = ${id}`;
    await writeLog(tx, doctrine.roomId, { kind: 'published', actor: actor.characterId, doctrineId: id });
    return { version };
  }, { exclusive: true });
}

/** What has changed since the version before this one. Null when there is none any more, and for a draft that was never published. */
export async function differenceOf(sql: Sql, accountId: string, { id, version, positions }: SeenDoctrine): Promise<Difference | null> {
  const before = await getDoctrine(sql, accountId, id, version === null ? undefined : version - 1);
  return before && before.version !== version ? compareVersions(before.positions, positions) : null;
}
