// Who can fly a doctrine, for those who lead with it. Only what somebody shares, and nothing that says why.
import type { Answers, Progress } from '../../doctrine/answers.ts';
import type { Position } from '../../doctrine/types.ts';
import type { Query, Sql } from '../db.ts';
import { currentBuild, linesOf, slowFits } from './readiness.ts';
import { getDoctrine } from './store.ts';

export type Overview = {
  /** Characters that have joined the room, and those of them that share something. The others are not named. */
  joined: number;
  sharing: number;
  /** How many can fly one of the fits of each position, and have one of them there. */
  positions: { fly: number; ready: number }[];
  /** By name. `answers` by the id of the fit. */
  members: { name: string; answers: Record<string, Answers> }[];
};

/** For a query with room_id. */
const asFc = (sql: Query, accountId: string, table: 'question' | 'membership') =>
  sql`exists (select from room_access mine where mine.room_id = ${sql(table)}.room_id and mine.account_id = ${accountId} and mine.is_fc)`;

/** The positions of the newest version. Null for everybody but FCs, and for a doctrine that is not there for all: then nobody is asked anything. */
async function askedBy(sql: Sql, accountId: string, doctrineId: string): Promise<{ roomId: string; positions: Position[] } | null> {
  // Also makes sure that who leads still does.
  const doctrine = await getDoctrine(sql, accountId, doctrineId);
  return doctrine && doctrine.right !== 'read' && doctrine.version !== null && doctrine.visibility === 'all' && !doctrine.archived ? doctrine : null;
}

export async function overview(sql: Sql, accountId: string, doctrineId: string): Promise<Overview | null> {
  const doctrine = await askedBy(sql, accountId, doctrineId);
  if (!doctrine) return null;
  const lines = await linesOf(sql, sql`doctrine_id = ${doctrineId} and ${asFc(sql, accountId, 'question')}`);
  const [row] = await sql<{ joined: number }[]>`select count(*)::int as joined from membership where room_id = ${doctrine.roomId} and ${asFc(sql, accountId, 'membership')}
    and not is_banned(room_id, character_id)`;
  const members = [...Map.groupBy(lines, ({ characterId }) => characterId).values()].map((own) => ({
    name: own[0]!.name,
    answers: Object.fromEntries(own.map(({ fitId, fly, ready, at }) => [fitId, { fly, ready, at }])),
  }));
  const count = ({ fits }: Position, what: 'fly' | 'ready') => members.filter(({ answers }) => fits.some(({ id }) => answers[id]?.[what] === 'yes')).length;
  return {
    joined: row!.joined,
    sharing: members.length,
    positions: doctrine.positions.map((position) => ({ fly: count(position, 'fly'), ready: count(position, 'ready') })),
    members,
  };
}

/**
 * How many answers are there. One that rests on older data counts too: else it would show when somebody was here, and
 * with which characters. `slow` says nothing about anybody: it is the same fit for all.
 */
export async function progress(sql: Sql, accountId: string, doctrineId: string): Promise<Progress | null> {
  if (!(await askedBy(sql, accountId, doctrineId))) return null;
  const [row] = await sql<Progress[]>`
    select count(readiness.build)::int as done, count(*)::int as of,
      (count(*) filter (where readiness.build is null and fit_id = any(${slowFits()}::uuid[])))::int as slow from question
      left join readiness on readiness.room_id = question.room_id and readiness.character_id = question.character_id and doctrine_fit_id = fit_id
        and build = ${await currentBuild()}
    where doctrine_id = ${doctrineId} and ${asFc(sql, accountId, 'question')}`;
  return row!;
}
