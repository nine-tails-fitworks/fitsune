// Sharing a key, as the pages show it: whom a name means in EVE, what a giver has shared, and who has used it.
import { z } from 'zod';
import { MAX_LINES, MAX_PEOPLE, QUESTION_NANO } from '../../advisor/money.ts';
import type { ProviderId } from '../../advisor/explain.ts';
import type { ShareKind } from '../../advisor/texts.ts';
import type { Query, Sql } from '../db.ts';
import { esi, EsiError } from '../esi.ts';
import { strangeName } from '../market/structures.ts';
import { ofPlayers } from '../rooms/access.ts';
import { checkGroup, whereIs } from '../rooms/affiliation.ts';
import { thisMonth, usageOf } from './budget.ts';
import { limitOf, payersOf, type Giver } from './shares.ts';

const named = z.array(z.object({ id: z.int().positive(), name: strangeName })).default([]);
const idsSchema = z.object({ characters: named, corporations: named, alliances: named });

/** `problem`: sharing with it would do nothing. `npc`: a corporation of the game. `own`: a character of this account. */
export type Target = { kind: ShareKind; id: number; name: string; problem: 'npc' | 'own' | null };

/** Everything in EVE with exactly one of these names, whatever its case. Throws an EsiError. */
export async function findNamed(visitor: string, names: string[]): Promise<Omit<Target, 'problem'>[]> {
  const answer = await esi({ method: 'POST', path: '/universe/ids', body: names, schema: idsSchema, group: 'universe-ids' }, { visitor, signedIn: true });
  if (answer.status !== 'fresh') throw new EsiError('UNEXPECTED_ANSWER');
  const { characters, corporations, alliances } = answer.data;
  return ([['character', characters], ['corporation', corporations], ['alliance', alliances]] as const).flatMap(([kind, found]) =>
    found.filter(({ name }) => name !== '').map(({ id, name }) => ({ kind, id, name })));
}

/** The same, and whether sharing with it makes sense. Says nothing about whether Fitsune knows a character. */
export async function findTargets(sql: Sql, accountId: string, name: string): Promise<Target[]> {
  const targets: Target[] = [];
  for (const one of await findNamed(accountId, [name])) targets.push({ ...one, problem: await problemOf(sql, accountId, one.kind, one.id) });
  return targets;
}

async function problemOf(sql: Sql, accountId: string, kind: ShareKind, id: number): Promise<Target['problem']> {
  if (kind === 'character') return (await sql`select from character where id = ${id} and account_id = ${accountId}`).length > 0 ? 'own' : null;
  if (kind === 'alliance') return null;
  // Who leads it says whether it is one of players. Without an answer nothing is said about it.
  await checkGroup(sql, kind, id, accountId);
  return (await sql`select from eve_group where kind = ${kind} and eve_id = ${id} and not ${ofPlayers(sql, 'eve_group')}`).length > 0 ? 'npc' : null;
}

export type Offer = {
  /** See payerSchema. */
  id: string;
  /** Who gets the question. */
  provider: ProviderId;
  /** Only for a share: who gives it, and for whom it is. */
  share: { /** Empty: not known any more. */ giver: string; operator: boolean; kind: ShareKind; name: string } | null;
  perMonth: number | null;
  left: number | null;
  until: Date;
  /** The payer has too little money left in this month for one question. */
  broke: boolean;
  /** Too little until the questions that are running give back what they do not need. */
  tight: boolean;
  confirmed: boolean;
};

/** Everybody who could pay for this account, for its pages: without the accounts of the others. */
export async function offersOf(sql: Query, accountId: string): Promise<Offer[]> {
  const payers = await payersOf(sql, accountId);
  const ids = payers.flatMap(({ shareId }) => shareId ?? []);
  const shares = ids.length === 0 ? [] : await sql<(NonNullable<Offer['share']> & { id: string })[]>`
    select id, kind, name, giver_id is null as operator, coalesce(giver_name, '') as giver from ai_share where id = any(${ids})`;
  const offers = [];
  for (const payer of payers) {
    const { id, payerId, provider, perMonth, confirmed } = payer;
    const [month] = await sql<{ spent: number; reserved: number }[]>`
      select spent, reserved from ai_month where payer_id is not distinct from ${payerId} and month = ${thisMonth(sql)}`;
    const { spent, reserved } = month ?? { spent: 0, reserved: 0 };
    const left = payerId === accountId ? Infinity : (await limitOf(sql, payerId)) - spent - QUESTION_NANO;
    const found = shares.find((share) => share.id === id);
    offers.push({ id, provider, perMonth, confirmed, broke: left < 0, tight: left >= 0 && left < reserved, share: found ? { giver: found.giver, operator: found.operator, kind: found.kind, name: found.name } : null, ...(await usageOf(sql, accountId, payer)) });
  }
  return offers;
}

export type Giving = {
  /** In nano-USD, 0: nothing can be shared. */
  limit: number;
  /** Spent and held back for running questions, in this month. */
  used: number;
  shares: { id: string; kind: ShareKind; eveId: number; name: string; perMonth: number }[];
  /** Per character that a share has reached, over all its owners: which of them belong to one player is nobody's business. Null: not in Fitsune any more. */
  people: { id: number; name: string | null; used: number; spent: number }[];
  log: { id: number; at: Date; what: 'granted' | 'changed' | 'ended'; why: 'revoked' | 'key' | 'account' | 'sold' | null; perMonth: number | null; kind: ShareKind; name: string; /** Null: not a character of this account any more, or nobody has done it. */ actor: string | null }[];
};

/** What this account has shared, with its own key or, only for the owner, with that of the operator. */
export async function givingOf(sql: Query, accountId: string, operator: boolean): Promise<Giving> {
  const giver = operator ? null : accountId;
  const [month] = await sql<{ used: number }[]>`
    select spent + reserved as used from ai_month where payer_id is not distinct from ${giver} and month = ${thisMonth(sql)}`;
  const shares = await sql<Giving['shares']>`
    select id, kind, eve_id as "eveId", name, per_month as "perMonth" from ai_share where giver_id is not distinct from ${giver} and ended_at is null order by created_at, id`;
  const people = await sql<Giving['people']>`
    select character_id as id, name, sum(used)::int as used, sum(ai_used.spent)::bigint as spent from ai_used left join character on character.id = character_id
    where payer_id is not distinct from ${giver} and month = ${thisMonth(sql)} and (used > 0 or spent > 0)
    group by character_id, name order by 4 desc, 3 desc, character_id limit ${MAX_PEOPLE}`;
  const log = await sql<Giving['log']>`
    select line.id, at, line.kind as what, why, line.per_month as "perMonth", share.kind, share.name, character.name as actor
    from ai_share_log line join ai_share share on share.id = share_id left join character on character.id = actor_id and account_id = ${accountId}
    where giver_id is not distinct from ${giver} order by line.id desc limit ${MAX_LINES}`;
  return { limit: await limitOf(sql, giver), used: month?.used ?? 0, shares: [...shares], people: [...people], log: [...log] };
}

/**
 * The names of the other shares of this giver that go on for this character. Asks EVE, which tells everybody where a
 * character is, and nothing that Fitsune knows: the answer is the same for one that has never been here. Null without an answer.
 */
export async function othersFor(sql: Sql, { accountId, operator }: Giver, characterId: number): Promise<string[] | null> {
  const { shares } = await givingOf(sql, accountId, operator);
  const groups = shares.filter(({ kind }) => kind !== 'character');
  if (groups.length === 0) return [];
  const found = await whereIs(characterId, accountId);
  return found && groups.filter(({ kind, eveId }) => eveId === (kind === 'corporation' ? found.corporationId : found.allianceId)).map(({ name }) => name);
}
