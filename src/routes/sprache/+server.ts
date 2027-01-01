import { error, redirect, type RequestHandler } from '@sveltejs/kit';
import { isLocale } from '../../lib/i18n.ts';
import { COOKIE_OPTIONS } from '../../lib/server/auth/sessions.ts';
import { getConfig } from '../../lib/server/config.ts';
import { LANGUAGE_COOKIE } from '../../lib/server/language.ts';

const YEAR = 365 * 24 * 3600;

/** Keeps the language in this browser and goes back to the page. */
export const POST: RequestHandler = async ({ request, cookies }) => {
  // A body that is no form is the mistake of the sender, not an error of the server.
  const form = await request.formData().catch(() => null);
  const chosen = form?.get('sprache');
  if (!isLocale(chosen)) error(400, 'Fitsune: de, en');
  const { origin } = getConfig();
  cookies.set(LANGUAGE_COOKIE, chosen, { ...COOKIE_OPTIONS, maxAge: YEAR });
  // The policy for referrers lets the browser name the page to Fitsune itself.
  const back = request.headers.get('referer') ?? '';
  const to = URL.canParse(back) ? new URL(back) : origin;
  // Never to another site.
  redirect(303, to.origin === origin.origin ? to.pathname.replace(/^\/{2,}/, '/') + to.search : '/');
};
