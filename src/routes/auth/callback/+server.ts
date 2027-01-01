import { error, redirect, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { ACCESS_TEXTS } from '../../../lib/access.ts';
import { texts } from '../../../lib/i18n.ts';
import { ATTEMPT_COOKIE, BACK, BACK_COOKIE, finishLogin, isBack, LOGIN_TEXTS, type LoginFailure, type LoginResult } from '../../../lib/server/auth/login.ts';
import { dropRemoval, offerRemoval } from '../../../lib/server/auth/removal.ts';
import { COOKIE_OPTIONS, SESSION_COOKIE, SESSION_MAX_AGE_S, tokenSchema } from '../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../lib/server/db.ts';
import { requireTake } from '../../../lib/server/limits.ts';

// Enough for a player who links 50 alts in a row.
const CALLBACKS = { name: 'login callback', max: 100, windowMs: 600_000 };

type Failure = Exclude<LoginFailure, 'NOT_WELCOME'>;
const STATUS: Record<Failure, number> = {
  UNKNOWN_ATTEMPT: 400, ATTEMPT: 400, CANCELLED: 400, UNAVAILABLE: 503, REFUSED: 400, NO_LOGIN_RIGHT: 403, TOO_OFTEN: 429, OTHER_ACCOUNT: 409,
  OTHER_CHARACTER: 409, OTHER_OWNER: 409, NOT_GRANTED: 400, LINK_NOT_WELCOME: 403, NO_ANSWER: 503, TOO_MANY: 409,
};
const FAILURES = texts<Readonly<Record<Failure, string>>>({
  de: {
    UNKNOWN_ATTEMPT: 'Diese Anmeldung ist abgelaufen oder wurde schon benutzt. Starte sie noch einmal.',
    get ATTEMPT(): string { return this.UNKNOWN_ATTEMPT; },
    CANCELLED: 'Die Anmeldung bei EVE wurde abgebrochen.',
    get UNAVAILABLE() { return LOGIN_TEXTS.unavailable; },
    REFUSED: 'EVE hat die Anmeldung nicht bestätigt. Versuche es noch einmal.',
    NO_LOGIN_RIGHT: 'Dieser Charakter darf sich nicht anmelden.',
    TOO_OFTEN: 'Dieses Konto wurde in der letzten Stunde sehr oft angemeldet. Warte 1 Stunde und versuche es dann noch einmal.',
    // Whether it is the main there stays open, because that is the business of the other account.
    OTHER_ACCOUNT: 'Dieser Charakter ist schon mit einem anderen Konto verknüpft. Löse ihn zuerst dort. Ist er dort der Main, wähle dort vorher einen anderen Main oder lösche jenes Konto.',
    OTHER_CHARACTER: 'Du hast bei EVE einen anderen Charakter gewählt. Klicke noch einmal auf „Neu freigeben“ und wähle dort denselben Charakter.',
    OTHER_OWNER: 'Dieser Charakter gehört inzwischen zu einem anderen EVE-Konto. Verknüpfe ihn neu.',
    NOT_GRANTED: 'EVE hat die Freigabe nicht erteilt. Versuche es noch einmal.',
    get LINK_NOT_WELCOME() { return `${ACCESS_TEXTS.notWelcome} Dein Konto bleibt, wie es ist.`; },
    NO_ANSWER: 'EVE antwortet gerade nicht, versuche es gleich noch einmal.',
    TOO_MANY: 'Ein Konto kann höchstens 50 Charaktere haben. Löse zuerst einen anderen.',
  },
  en: {
    UNKNOWN_ATTEMPT: 'This login has expired or was already used. Start it again.',
    get ATTEMPT(): string { return this.UNKNOWN_ATTEMPT; },
    CANCELLED: 'The login at EVE was cancelled.',
    get UNAVAILABLE() { return LOGIN_TEXTS.unavailable; },
    REFUSED: 'EVE did not confirm the login. Try again.',
    NO_LOGIN_RIGHT: 'This character may not log in.',
    TOO_OFTEN: 'This account has been logged in to very often in the last hour. Wait 1 hour and then try again.',
    OTHER_ACCOUNT: 'This character is already linked to another account. Unlink it there first. If it is the main there, choose another main there before that, or delete that account.',
    OTHER_CHARACTER: 'You chose another character at EVE. Click “Renew permissions” again and choose the same character there.',
    OTHER_OWNER: 'This character now belongs to another EVE account. Link it again.',
    NOT_GRANTED: 'EVE did not grant the permission. Try again.',
    get LINK_NOT_WELCOME() { return `${ACCESS_TEXTS.notWelcome} Your account stays as it is.`; },
    NO_ANSWER: 'EVE is not answering right now. Try again in a moment.',
    TOO_MANY: 'An account can have at most 50 characters. Unlink another one first.',
  },
});

const answerSchema = z
  .object({
    state: tokenSchema,
    browserToken: tokenSchema,
    code: z.string().min(1).max(2000).nullable(),
    error: z.string().max(200).nullable(),
  })
  .refine(({ code, error }) => code !== null || error !== null);

export const GET: RequestHandler = async (event) => {
  requireTake(CALLBACKS, event.getClientAddress(), event);
  const { url, cookies, request, locals } = event;
  const answer = answerSchema.safeParse({
    state: url.searchParams.get('state'),
    browserToken: cookies.get(ATTEMPT_COOKIE),
    code: url.searchParams.get('code'),
    error: url.searchParams.get('error'),
  });
  let result: LoginResult = { ok: false, reason: 'UNKNOWN_ATTEMPT' };
  if (answer.success) {
    const { state, browserToken, code, error: refusal } = answer.data;
    result = await finishLogin(getDb(), {
      state,
      browserToken,
      code: refusal === null ? code : null,
      userAgent: request.headers.get('user-agent'),
      session: locals.session,
    });
  }
  // The cookie goes with its attempt. Without a match it may belong to one that is still open in another tab.
  if (result.ok || result.reason !== 'UNKNOWN_ATTEMPT') cookies.delete(ATTEMPT_COOKIE, COOKIE_OPTIONS);
  if (!result.ok) {
    const { reason, removal } = result;
    if (reason !== 'NOT_WELCOME' && !removal) error(STATUS[reason], FAILURES[reason]);
    if (removal) offerRemoval(cookies, removal);
    else dropRemoval(cookies);
    redirect(303, '/auth/abgelehnt');
  }
  if (result.sessionToken === null) redirect(303, '/crew');
  dropRemoval(cookies);
  cookies.set(SESSION_COOKIE, result.sessionToken, { ...COOKIE_OPTIONS, maxAge: SESSION_MAX_AGE_S });
  const back = cookies.get(BACK_COOKIE);
  if (back) cookies.delete(BACK_COOKIE, COOKIE_OPTIONS);
  redirect(303, isBack(back) ? BACK[back] : '/');
};
