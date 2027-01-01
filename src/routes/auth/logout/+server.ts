import { redirect, type RequestHandler } from '@sveltejs/kit';
import { COOKIE_OPTIONS, endSession, SESSION_COOKIE } from '../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../lib/server/db.ts';

export const POST: RequestHandler = async ({ cookies, locals: { session } }) => {
  if (session) await endSession(getDb(), session.accountId, session.id);
  cookies.delete(SESSION_COOKIE, COOKIE_OPTIONS);
  redirect(303, '/');
};
