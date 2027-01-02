import { basename } from 'node:path';
import type { ServerLoad } from '@sveltejs/kit';
import { onlyListed } from '../lib/server/access.ts';
import { unreadOf } from '../lib/server/advisor/notices.ts';
import { hashToken } from '../lib/server/auth/sessions.ts';
import { THEME_COOKIE } from '../lib/server/choices.ts';
import { getConfig, SSO_URL } from '../lib/server/config.ts';
import { getDb } from '../lib/server/db.ts';
import { locale } from '../lib/i18n.ts';
import { gameDataDir } from '../lib/server/fits/reader.ts';
import { pilotState } from '../lib/server/sync.ts';
import { PILOTS } from '../lib/sync.ts';
import { themeOf } from '../lib/theme.ts';

export const load = (async ({ locals: { session }, url, depends, cookies }) => {
  depends(PILOTS);
  // Reading the path makes this run on every navigation, so that the header never outlives the session.
  void url.pathname;
  const theme = themeOf(cookies.get(THEME_COOKIE));
  // Anything but CCP is a fake, and config.ts allows one with a local ORIGIN only.
  const fakeEve = getConfig().sso.base.origin !== SSO_URL;
  // The version the browser calculates with. Pages also work without; anything unusual is in the log already.
  const gameData = await gameDataDir().then((dir) => basename(dir), () => null);
  // Without a database nothing but this page is there anyway.
  const closed = !session && (await onlyListed(getDb()).catch(() => true));
  if (!session) return { locale: locale(), theme, closed, pilot: null, crew: 0, fakeEve, gameData, login: null, stamp: '', unread: 0 };
  const [character] = await getDb()<{ name: string; crew: number }[]>`
    select name, (select count(*)::int from character where account_id = ${session.accountId}) as crew
    from character where id = ${session.characterId} and account_id = ${session.accountId}`;
  const { stamp } = await pilotState(getDb(), session.accountId);
  // Tells the drafts of this session from those of any other, and says nothing about whose it is.
  const login = hashToken(session.id).toString('base64url');
  return { locale: locale(), theme, closed, pilot: character?.name ?? null, crew: character?.crew ?? 0, fakeEve, gameData, login, stamp, unread: await unreadOf(getDb(), session.accountId) };
}) satisfies ServerLoad;
