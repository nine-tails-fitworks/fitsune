import { fail, type Actions, type ServerLoad } from '@sveltejs/kit';
import { deleteAccount } from '../../../lib/server/account.ts';
import { dropRemoval, readRemoval } from '../../../lib/server/auth/removal.ts';
import { getDb } from '../../../lib/server/db.ts';
import { tag, texts } from '../../../lib/i18n.ts';

const TEXTS = texts({
  de: {
    late: 'Es wurde nichts gelöscht. Melde dich noch einmal mit EVE an und versuche es dann gleich.',
    wrong: 'Der Name stimmt nicht. Es wurde nichts gelöscht.',
    deleted: 'Deine Daten sind gelöscht.',
    left: (names: string) => ` EVE hat den Widerruf der Berechtigung nicht bestätigt für: ${names}. Entferne Fitsune in deinem EVE-Konto auf der Seite „Third-Party Applications“.`,
  },
  en: {
    late: 'Nothing was deleted. Log in with EVE again and then try right away.',
    wrong: 'The name is not right. Nothing was deleted.',
    deleted: 'Your data is deleted.',
    left: (names) => ` EVE has not confirmed that the permission is revoked for: ${names}. Remove Fitsune in your EVE account on the page “Third-Party Applications”.`,
  },
});

/** `name`: of the character EVE has just named, when its account still has data here. */
export const load = (async ({ cookies }) => {
  const removal = await readRemoval(getDb(), cookies);
  return { name: removal?.name ?? null, lost: removal?.lost ?? false };
}) satisfies ServerLoad;

export const actions = {
  async delete({ request, cookies }) {
    const removal = await readRemoval(getDb(), cookies);
    if (!removal) return fail(409, { message: TEXTS.late });
    if (String((await request.formData()).get('name')).trim() !== removal.name) return fail(400, { message: TEXTS.wrong });
    const { notRevoked } = await deleteAccount(getDb(), removal.accountId);
    dropRemoval(cookies);
    const left = notRevoked.length > 0 ? TEXTS.left(new Intl.ListFormat(tag()).format(notRevoked)) : '';
    return { message: `${TEXTS.deleted}${left}` };
  },
} satisfies Actions;
