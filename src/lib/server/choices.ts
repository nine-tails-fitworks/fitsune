// What a player chooses for this browser: the language and the theme. Kept in cookies, also without a login.
import { COOKIE_OPTIONS } from './auth/sessions.ts';
import { getConfig } from './config.ts';

export const THEME_COOKIE = 'design';
export const CHOICE_OPTIONS = { ...COOKIE_OPTIONS, maxAge: 365 * 24 * 3600 };

/** A path that starts with two slashes would be another site. */
export const pathOf = ({ pathname, search }: URL): string => pathname.replace(/^\/{2,}/, '/') + search;

/** The page a form was sent from, and never another site. The policy for referrers lets the browser name the page to Fitsune itself. */
export function pageBefore(request: Request): string {
  const back = request.headers.get('referer') ?? '';
  return URL.canParse(back) && new URL(back).origin === getConfig().origin.origin ? pathOf(new URL(back)) : '/';
}
