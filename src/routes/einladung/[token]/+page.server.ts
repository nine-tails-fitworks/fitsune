import { error, fail, redirect, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { texts } from '../../../lib/i18n.ts';
import { ROOM_TEXTS } from '../../../lib/rooms/texts.ts';
import { listCharacters } from '../../../lib/server/auth/characters.ts';
import { LOGIN_TEXTS } from '../../../lib/server/auth/login.ts';
import { requireSession } from '../../../lib/server/auth/sessions.ts';
import { getConfig, isLocal } from '../../../lib/server/config.ts';
import { getDb } from '../../../lib/server/db.ts';
import { requireTake } from '../../../lib/server/limits.ts';
import { acceptInvitation, openInvitation } from '../../../lib/server/rooms/invitations.ts';
import { oneLine } from '../../../lib/sim/engine.ts';

const OPENINGS = { name: 'invitations opened', max: 30, windowMs: 600_000 };
const TEXTS = texts({
  de: {
    openings: 'Einladungen',
    /** The same for one that is used, withdrawn, expired or never was. */
    over: 'Diese Einladung gilt nicht mehr.',
    member: 'Dieser Charakter ist schon dabei.',
    stays: 'Die Einladung gilt weiter.',
  },
  en: { openings: 'invitations', over: 'This invitation is no longer valid.', member: 'This character is already in it.', stays: 'The invitation is still valid.' },
});

const tokenSchema = z.string().regex(/^[\w-]{43}$/);
const characterSchema = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);

export const load = (async (event) => {
  event.setHeaders({ 'x-robots-tag': 'noindex' });
  // An attempt to accept counts by itself.
  if (event.request.method !== 'POST') requireTake(OPENINGS, event.getClientAddress(), event, TEXTS.openings);
  // Nor is a guest told whether it is good.
  if (!event.locals.session) return { invitation: null };
  const { accountId } = event.locals.session;
  const invitation = await openInvitation(getDb(), accountId, tokenOf(event));
  if (!invitation) error(404, TEXTS.over);
  const characters = await listCharacters(getDb(), accountId);
  return {
    invitation: { ...invitation, local: isLocal(getConfig().origin), characters: characters.map(({ id, name }) => ({ id, name: oneLine(name), banned: invitation.banned.includes(id) })) },
  };
}) satisfies ServerLoad;

export const actions = {
  async accept(event) {
    const { accountId } = requireSession(event);
    requireTake(OPENINGS, event.getClientAddress(), event, TEXTS.openings);
    const token = tokenOf(event);
    const character = characterSchema.safeParse((await event.request.formData()).get('character'));
    if (!character.success) error(404, LOGIN_TEXTS.unknownCharacter);
    const result = await acceptInvitation(getDb(), accountId, token, character.data);
    if (result === null) error(404, TEXTS.over);
    if (result === 'NO_CHARACTER') error(404, LOGIN_TEXTS.unknownCharacter);
    if (result === 'BANNED') {
      const own = (await listCharacters(getDb(), accountId)).find(({ id }) => id === character.data);
      return fail(403, { message: ROOM_TEXTS.banned(oneLine(own?.name ?? '')) });
    }
    if (typeof result === 'string') {
      return fail(409, { message: `${{ FULL: ROOM_TEXTS.circleFull, MEMBER: TEXTS.member, STALE: ROOM_TEXTS.stale }[result]} ${TEXTS.stays}` });
    }
    redirect(303, `/gruppen/${result.roomId}`);
  },
} satisfies Actions;

function tokenOf({ params }: Pick<RequestEvent, 'params'>): string {
  const token = tokenSchema.safeParse(params.token);
  if (!token.success) error(404, TEXTS.over);
  return token.data;
}
