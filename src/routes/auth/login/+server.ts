import type { RequestHandler } from '@sveltejs/kit';
import { ATTEMPT_MAX_AGE_S, BACK_COOKIE, isBack, redirectToEve } from '../../../lib/server/auth/login.ts';
import { COOKIE_OPTIONS } from '../../../lib/server/auth/sessions.ts';
import { networkOf, requireTake } from '../../../lib/server/limits.ts';

const LOGIN_STARTS = { name: 'login start', max: 20, windowMs: 600_000 };
/** Each leaves a row for 10 minutes. */
const NETWORK_STARTS = { ...LOGIN_STARTS, name: 'login start of a network', max: 200 };

export const POST: RequestHandler = async (event) => {
  requireTake(LOGIN_STARTS, event.getClientAddress(), event);
  requireTake(NETWORK_STARTS, networkOf(event.getClientAddress()), event);
  const back = (await event.request.formData().catch(() => null))?.get('back');
  if (isBack(back)) event.cookies.set(BACK_COOKIE, back, { ...COOKIE_OPTIONS, maxAge: ATTEMPT_MAX_AGE_S });
  else if (event.cookies.get(BACK_COOKIE)) event.cookies.delete(BACK_COOKIE, COOKIE_OPTIONS);
  return redirectToEve(event.cookies, { purpose: 'login' });
};
