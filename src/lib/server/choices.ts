// What a player chooses for this browser: the language and the theme. Kept in cookies, also without a login.
import { COOKIE_OPTIONS } from './auth/sessions.ts';
import { THEMES, type Theme } from '../theme.ts';
import { getConfig } from './config.ts';

export const THEME_COOKIE = 'design';
export const CHOICE_OPTIONS = { ...COOKIE_OPTIONS, maxAge: 365 * 24 * 3600 };

/** For a link from another site: any page of Fitsune with ?theme=central looks like that from then on. */
export const THEME_PARAM = 'theme';
const IN_LINKS = new Map<string, Theme>([['central', 'central'], ['workshop', 'werkstatt'], ['werkstatt', 'werkstatt']]);

export const isTheme = (text: unknown): text is Theme => THEMES.some((one) => one === text);
/** What the player has chosen, else the workshop. */
export const themeOf = (chosen: string | undefined): Theme => (isTheme(chosen) ? chosen : 'werkstatt');
export const themeInLink = (url: URL): Theme | undefined => IN_LINKS.get(url.searchParams.get(THEME_PARAM)?.toLowerCase() ?? '');

/** A path that starts with two slashes would be another site. */
export const pathOf = ({ pathname, search }: URL): string => pathname.replace(/^\/{2,}/, '/') + search;

/** The page a form was sent from, and never another site. The policy for referrers lets the browser name the page to Fitsune itself. */
export function pageBefore(request: Request): string {
  const back = request.headers.get('referer') ?? '';
  return URL.canParse(back) && new URL(back).origin === getConfig().origin.origin ? pathOf(new URL(back)) : '/';
}
