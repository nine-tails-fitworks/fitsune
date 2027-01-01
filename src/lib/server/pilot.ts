import { z } from 'zod';
import type { SkillLevels } from '../sim/skills.ts';
import { cloneOf, type Clone } from '../bench/pilot.ts';
import { clonesSchema, shownClones, type StoredClone } from './clones.ts';
import { forChanges, type Query, type Sql } from './db.ts';
import { esi, EsiError } from './esi.ts';
import { log } from './log.ts';
import { allows, GROUPS, type Grant } from './scopes.ts';
import { accessToken, lockGrant, requireGrant, TokenError } from './tokens.ts';
import { namePlaces } from './where.ts';

export type Pilot = {
  characterId: number;
  name: string;
  skills: SkillLevels;
  /** Those it wears now. */
  implants: number[];
  /** The jump clones, empty also when they are not known. */
  clones: Clone[];
  /** When the older of the two was last confirmed by EVE. */
  fetchedAt: Date;
  /** EVE could not be asked for newer data: the last refresh failed, or the permission ended. */
  stale: boolean;
};

const typeId = z.int().positive();
const skillsSchema = z
  .object({ skills: z.array(z.object({ skill_id: typeId, active_skill_level: z.int().min(0).max(5) })).max(2000) })
  // Active and not trained levels: an Alpha clone cannot use everything it has trained.
  .transform(({ skills }): SkillLevels => Object.fromEntries(skills.map((s) => [s.skill_id, s.active_skill_level])));
const implantsSchema = z.array(typeId).max(100);

const KINDS = [
  { kind: 'skills', scope: GROUPS.skills.scopes[0], schema: skillsSchema },
  { kind: 'implants', scope: GROUPS.skills.scopes[1], schema: implantsSchema },
] as const;
/** A pilot is complete without them. */
const CLONES = { kind: 'clones', scope: GROUPS.skills.scopes[3], schema: clonesSchema } as const;
type Kind = (typeof KINDS)[number] | typeof CLONES;

type Row = Grant & {
  name: string;
  kind: Kind['kind'] | null;
  data: unknown;
  etag: string | null;
  fetchedAt: Date;
  expiresAt: Date;
};

/** One row per stored kind, or one with kind null. Empty when the character is not in this account. */
const read = (sql: Query, accountId: string, characterId: number) => sql<Row[]>`
  select name, coalesce(scopes, '{}') as scopes, groups_off as off, kind, data, etag, fetched_at as "fetchedAt", expires_at as "expiresAt"
  from character
    left join character_token on character_token.character_id = character.id
    left join character_data on character_data.character_id = character.id
  where character.id = ${characterId} and account_id = ${accountId}`;

/**
 * Skills and implants of a character. With `refresh`, data past its Expires is asked for again; without it EVE is never
 * contacted. Null: not in this account, or nothing stored and no permission to get it. Throws the TokenError or
 * EsiError of a first load that failed.
 */
export async function loadPilot(sql: Sql, accountId: string, characterId: number, refresh = true): Promise<Pilot | null> {
  const failed = await Promise.all(
    [...KINDS, CLONES].map((kind) =>
      (refresh ? update(sql, accountId, characterId, kind) : Promise.resolve()).then(
        () => null,
        (error: unknown) => {
          if (!(error instanceof TokenError || error instanceof EsiError)) throw error;
          log('warn', 'pilot data not refreshed', { characterId, kind: kind.kind, reason: error.code });
          return error;
        },
      ),
    ),
  );
  // The clones are the last.
  failed.length = KINDS.length;

  // Read after writing: whatever was switched off or unlinked in the meantime is gone here.
  const rows = await read(sql, accountId, characterId);
  if (rows.length === 0) return null;
  const stored = (rows.find(({ kind }) => kind === 'clones')?.data ?? []) as StoredClone[];
  if (refresh) await namePlaces(sql, accountId, characterId, 'clones', stored.filter(({ name }) => !name).map(({ place }) => place));
  const granted = KINDS.map(({ scope }) => allows(rows[0]!, scope));
  const [skills, implants] = KINDS.map(({ kind }) => rows.find((row) => row.kind === kind));
  if (!skills || !implants) {
    const reason = failed.find((error, i) => error && granted[i] && ![skills, implants][i]);
    if (reason) throw reason;
    return null;
  }
  return {
    characterId,
    name: skills.name,
    skills: skills.data as SkillLevels,
    implants: implants.data as number[],
    clones: await shownClones(sql, accountId, characterId, stored),
    fetchedAt: skills.fetchedAt < implants.fetchedAt ? skills.fetchedAt : implants.fetchedAt,
    stale: granted.includes(false) || failed.some(Boolean),
  };
}

/**
 * The stored pilot as it is in one of its clones: `implants` are those of the jump clone with this number, or those it
 * wears now when `clone` is null. Then `clone` is null too, and also when there is no such clone any more.
 */
export async function pilotInClone(sql: Sql, accountId: string, characterId: number, clone: number | null): Promise<(Pilot & { clone: Clone | null }) | null> {
  const pilot = await loadPilot(sql, accountId, characterId, false);
  const chosen = pilot && cloneOf(`clone:${clone}`, pilot.clones);
  return pilot && { ...pilot, implants: chosen?.implants ?? pilot.implants, clone: chosen ?? null };
}

/** Asks EVE for one kind if it is granted and the stored data has expired. */
async function update(sql: Sql, accountId: string, characterId: number, { kind, scope, schema }: Kind): Promise<void> {
  const rows = await read(sql, accountId, characterId);
  const stored = rows.find((row) => row.kind === kind);
  if (!rows[0] || !allows(rows[0], scope) || (stored && stored.expiresAt.getTime() > Date.now())) return;

  const token = await accessToken(sql, accountId, characterId, scope);
  const answer = await esi<unknown>(
    { path: `/characters/${characterId}/${kind}`, schema, group: kind === 'clones' ? 'char-location' : 'char-detail' },
    { token, characterId, accountId, granted: () => requireGrant(sql, accountId, characterId, scope), ...(kind === 'clones' && { bulk: true as const }) },
    stored?.etag ? { etag: stored.etag } : undefined,
  );

  await forChanges(sql).begin(async (tx) => {
    if (!(await lockGrant(tx, accountId, characterId, scope))) return;
    if (answer.status === 'unchanged') {
      await tx`update character_data set fetched_at = now(), expires_at = ${answer.expiresAt}
        where character_id = ${characterId} and kind = ${kind}`;
      return;
    }
    await tx`
      insert into character_data (character_id, kind, data, etag, expires_at)
      values (${characterId}, ${kind}, ${tx.json(answer.data as never)}, ${answer.etag}, ${answer.expiresAt})
      on conflict (character_id, kind) do update set data = excluded.data, etag = excluded.etag,
        fetched_at = now(), expires_at = excluded.expires_at`;
  });
}

export type DuePilot = { id: number; name: string; isMain: boolean; fetchedAt: Date | null; /** Null when something is missing here. */ since: Date | null };

/** The characters whose skills and implants may be fetched and are missing here or past their Expires. */
export async function duePilots(sql: Query, accountId: string): Promise<DuePilot[]> {
  const kinds = KINDS.map(({ kind }) => kind);
  const rows = await sql<(DuePilot & Grant)[]>`
    select character.id, name, main_character_id is not distinct from character.id as "isMain", scopes, groups_off as off,
      min(fetched_at) as "fetchedAt", case when count(kind) = ${kinds.length} then min(expires_at) end as since
    from character join account on account.id = account_id
      join character_token on character_token.character_id = character.id
      left join character_data on character_data.character_id = character.id and kind = any(${kinds})
    where account_id = ${accountId}
    group by character.id, main_character_id, scopes
    having count(kind) < ${kinds.length} or min(expires_at) <= now()`;
  return rows.filter((row) => KINDS.every(({ scope }) => allows(row, scope)));
}
