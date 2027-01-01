import { error, fail, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { deleteAccount } from '../../lib/server/account.ts';
import { withdrawConsent } from '../../lib/server/advisor/consent.ts';
import { advisorOf, agree } from '../../lib/server/advisor/questions.ts';
import { ownerAccount } from '../../lib/server/advisor/shares.ts';
import {
  COOKIE_OPTIONS,
  endAllSessions,
  endSession,
  isFresh,
  listSessions,
  requireSession,
  SESSION_COOKIE,
} from '../../lib/server/auth/sessions.ts';
import { LOGIN_TEXTS } from '../../lib/server/auth/login.ts';
import { getDb } from '../../lib/server/db.ts';
import { endLink, listLinks, SHARE_TEXTS } from '../../lib/server/fits/links.ts';
import { circlesOf } from '../../lib/server/rooms/circles.ts';
import { tag, texts } from '../../lib/i18n.ts';

const TEXTS = texts({
  de: {
    device: 'Unbekanntes Gerät',
    unknown: 'Diese Sitzung gibt es nicht.',
    ended: 'Die Sitzung ist beendet.',
    allEnded: 'Alle Sitzungen sind beendet.',
    loggedOut: 'Du bist jetzt abgemeldet.',
    withdrawn: 'Deine Zustimmung ist zurückgenommen. Neue Fragen gehen nicht mehr an die KI.',
    wrong: 'Der Name stimmt nicht. Es wurde nichts gelöscht.',
    deleted: 'Dein Konto ist gelöscht.',
  },
  en: {
    device: 'Unknown device',
    unknown: 'This session does not exist.',
    ended: 'The session has ended.',
    allEnded: 'All sessions have ended.',
    loggedOut: 'You are logged out now.',
    withdrawn: 'Your consent is withdrawn. New questions no longer go to the AI.',
    wrong: 'The name is not right. Nothing was deleted.',
    deleted: 'Your account is deleted.',
  },
});

const idSchema = z.uuid();
const nameSchema = z.string().trim();

export const load = (async (event) => {
  // An action may have ended this session or the account. Its message is still shown, but nothing else.
  if (event.request.method === 'POST' && !event.locals.session) return { sessions: [], name: null, circles: [], links: [], advisor: null, isOwner: false };
  const { accountId, characterId, id: current } = requireSession(event);
  const sessions = (await listSessions(getDb(), accountId)).map(({ id, device, createdAt, lastSeenAt }) => ({
    id,
    device: device ?? TEXTS.device,
    since: createdAt,
    seen: lastSeenAt,
    current: id === current,
  }));
  const circles = (await circlesOf(getDb(), accountId)).filter(({ own }) => own).map(({ id, name }) => ({ id, name }));
  const links = (await listLinks(getDb(), accountId)).map(({ id, fitId, name, createdAt, expiresAt }) => ({ id, fitId, name, made: createdAt, until: expiresAt }));
  const isOwner = (await ownerAccount(getDb())) === accountId;
  return { isOwner, sessions, circles, links, advisor: await advisorOf(getDb(), accountId), name: (await characterName(accountId, characterId)) ?? null };
}) satisfies ServerLoad;

export const actions = {
  async end(event) {
    const { accountId, id: current } = requireSession(event);
    const id = idSchema.safeParse((await event.request.formData()).get('session'));
    if (!id.success || !(await endSession(getDb(), accountId, id.data))) error(404, TEXTS.unknown);
    if (id.data !== current) return { message: TEXTS.ended };
    logOut(event);
    return { message: `${TEXTS.ended} ${TEXTS.loggedOut}` };
  },

  async endAll(event) {
    const { accountId } = requireSession(event);
    await endAllSessions(getDb(), accountId);
    logOut(event);
    return { message: `${TEXTS.allEnded} ${TEXTS.loggedOut}` };
  },

  consent: agree,

  async withdraw(event) {
    const { accountId } = requireSession(event);
    await withdrawConsent(getDb(), accountId);
    return { message: TEXTS.withdrawn };
  },

  async endLink(event) {
    const { accountId } = requireSession(event);
    const id = idSchema.safeParse((await event.request.formData()).get('link'));
    if (!id.success || !(await endLink(getDb(), accountId, id.data))) return fail(404, { message: SHARE_TEXTS.unknown });
    return { message: SHARE_TEXTS.ended };
  },

  async delete(event) {
    const session = requireSession(event);
    const { accountId, characterId } = session;
    if (!(await isFresh(getDb(), session))) return fail(403, { message: LOGIN_TEXTS.stale, stale: true });
    const name = nameSchema.safeParse((await event.request.formData()).get('name'));
    if (!name.success || name.data !== (await characterName(accountId, characterId))) {
      return fail(400, { message: TEXTS.wrong });
    }
    const { notRevoked } = await deleteAccount(getDb(), accountId);
    logOut(event);
    return {
      message: TEXTS.deleted,
      notRevoked: notRevoked.length > 0 ? new Intl.ListFormat(tag()).format(notRevoked) : undefined,
    };
  },
} satisfies Actions;

/** Of the character that is logged in. Gone only when the session just ended, for example by a first click on delete. */
async function characterName(accountId: string, characterId: number): Promise<string | undefined> {
  const [row] = await getDb()<{ name: string }[]>`
    select name from character where id = ${characterId} and account_id = ${accountId}`;
  return row?.name;
}

function logOut({ cookies, locals }: RequestEvent): void {
  locals.session = null;
  cookies.delete(SESSION_COOKIE, COOKIE_OPTIONS);
}
