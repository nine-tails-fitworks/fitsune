import { error, redirect, type RequestHandler } from '@sveltejs/kit';
import { isLocale } from '../../lib/i18n.ts';
import { CHOICE_OPTIONS, pageBefore } from '../../lib/server/choices.ts';
import { LANGUAGE_COOKIE } from '../../lib/server/language.ts';

/** Keeps the language in this browser and goes back to the page. */
export const POST: RequestHandler = async ({ request, cookies }) => {
  // A body that is no form is the mistake of the sender, not an error of the server.
  const form = await request.formData().catch(() => null);
  const chosen = form?.get('sprache');
  if (!isLocale(chosen)) error(400, 'Fitsune: de, en');
  cookies.set(LANGUAGE_COOKIE, chosen, CHOICE_OPTIONS);
  redirect(303, pageBefore(request));
};
