// What the pages that show stored fits share: how they check an address, and whose skills and implants count.
import { error, type RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { isClone, usedImplants, type PilotChoice, type Source } from '../../bench/pilot.ts';
import { TEXTS } from '../../bench/texts.ts';
import { texts } from '../../i18n.ts';
import { LOGIN_TEXTS } from '../auth/login.ts';
import { tokenSchema } from '../auth/sessions.ts';
import { getDb, type Sql } from '../db.ts';
import { requireTake } from '../limits.ts';
import { pilotInClone } from '../pilot.ts';
import { openLink, SHARE_TEXTS, type SharedFit } from './links.ts';
import type { View } from './reader.ts';

export type { View };

export const VIEW_TEXTS = texts({
  de: { opened: 'Aufrufe geteilter Fits', invalid: 'Diese Eingabe ist ungültig.', gone: 'Diesen Fit gibt es nicht.' },
  en: { opened: 'views of shared fits', invalid: 'This input is not valid.', gone: 'This fit does not exist.' },
});

export type Character = { id: number; name: string };

export const fitIdSchema = z.uuid();
export const characterSchema = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);
const pilotSchema = z.union([z.enum(['all5', 'none']), characterSchema]);
const implantsSchema = z.union([z.enum(['pilot', 'fit', 'none']), z.string().regex(/^clone:[1-9]\d{0,14}$/)]);

/** Skills and implants the values are calculated with. Only stored data: showing a page asks EVE for nothing. */
export async function chosenView(accountId: string, characters: Character[], query: URLSearchParams) {
  const pilotChoice = parsed(pilotSchema, query.get('pilot') || 'all5');
  const own = typeof pilotChoice === 'number' ? characters.find(({ id }) => id === pilotChoice) : undefined;
  if (typeof pilotChoice === 'number' && !own) error(404, LOGIN_TEXTS.unknownCharacter);
  // The choice and not what came of it, so that the form sends the same again.
  const choice = { pilot: String(pilotChoice), implants: query.get('implants') ?? '' };
  if (choice.implants) parsed(implantsSchema, choice.implants);
  const { view, pilot } = await viewOf(getDb(), accountId, choice);
  const source: Source = pilot && { name: pilot.name, clones: pilot.clones, fetchedAt: pilot.fetchedAt, stale: pilot.stale };
  return { view, choice, clones: pilot?.clones ?? [], source, hint: own && !pilot ? TEXTS.pilot.noData(own.name) : null };
}

/** What a choice means now. Null as `pilot`: no character is chosen, or not one of this account, or nothing is known about them. */
export async function viewOf(sql: Sql, accountId: string, choice: PilotChoice): Promise<{ view: View; pilot: Awaited<ReturnType<typeof pilotInClone>> }> {
  const character = characterSchema.safeParse(choice.pilot);
  const clone = isClone(choice.implants) ? Number(choice.implants.slice('clone:'.length)) : null;
  const pilot = character.success ? await pilotInClone(sql, accountId, character.data, clone) : null;
  const implants = usedImplants(choice.implants, pilot !== null);
  return { view: { skills: pilot ? pilot.skills : choice.pilot === 'none' ? {} : 'all5', implants: implants === 'pilot' ? pilot!.implants : implants }, pilot };
}

/** As it is stored with a question. */
export const choiceOf = ({ pilotId, noSkills, implants }: { pilotId: number | null; noSkills: boolean; implants: string | null }): PilotChoice => ({
  pilot: String(pilotId ?? (noSkills ? 'none' : 'all5')), implants: implants ?? '',
});

const OPENINGS = { name: 'shared fits opened', max: 60, windowMs: 60_000 };

/** The fit behind a link, for everybody. One that is ended, expired or deleted is the same as one that never was. */
export async function sharedFit(event: Pick<RequestEvent, 'setHeaders' | 'getClientAddress'>, token: unknown): Promise<SharedFit> {
  event.setHeaders({ 'x-robots-tag': 'noindex' });
  requireTake(OPENINGS, event.getClientAddress(), event, VIEW_TEXTS.opened);
  const given = tokenSchema.safeParse(token);
  return (given.success && (await openLink(getDb(), given.data))) || error(404, SHARE_TEXTS.unknown);
}

export function parsed<T>(schema: z.ZodType<T>, value: unknown, status: 400 | 404 = 404): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  if (status === 404) notFound();
  error(400, VIEW_TEXTS.invalid);
}

export function notFound(): never {
  error(404, VIEW_TEXTS.gone);
}
