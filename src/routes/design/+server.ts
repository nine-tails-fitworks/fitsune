import { error, redirect, type RequestHandler } from '@sveltejs/kit';
import { CHOICE_OPTIONS, pageBefore, THEME_COOKIE } from '../../lib/server/choices.ts';
import { isTheme, THEMES } from '../../lib/theme.ts';

/** Keeps the theme in this browser and goes back to the page. */
export const POST: RequestHandler = async ({ request, cookies }) => {
  const form = await request.formData().catch(() => null);
  const chosen = form?.get('design');
  if (!isTheme(chosen)) error(400, `Fitsune: ${THEMES.join(', ')}`);
  cookies.set(THEME_COOKIE, chosen, CHOICE_OPTIONS);
  redirect(303, pageBefore(request));
};
