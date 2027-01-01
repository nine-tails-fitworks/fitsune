// Fits shared by link. Whoever has one reads a copy without a login, so it is a secret: it is shown once and only its hash is stored.
import { MAX_FIT_BYTES } from '../../sim/engine.ts';
import { texts } from '../../i18n.ts';
import { hashToken, newToken } from '../auth/sessions.ts';
import type { Query, Sql } from '../db.ts';
import { FitRefused, getFit, lockFit, renamedEsf } from './store.ts';

export const MAX_LINKS = 50;
export const SHARE_TEXTS = texts({
  de: {
    unknown: 'Diesen Link gibt es nicht oder nicht mehr.',
    ended: 'Der Link ist beendet und führt ab jetzt ins Leere.',
    tooMany: `Du hast schon ${MAX_LINKS} Links. Beende einen, bevor du einen neuen erstellst.`,
    tooLarge: 'Dieser Fit ist zu groß für einen Link.',
  },
  en: {
    unknown: 'This link does not exist, or not any more.',
    ended: 'The link has ended and leads nowhere from now on.',
    tooMany: `You already have ${MAX_LINKS} links. End one before you create a new one.`,
    tooLarge: 'This fit is too large for a link.',
  },
});

export type FitLink = { id: string; fitId: string; name: string; createdAt: Date; expiresAt: Date };
/** All that a stranger gets. */
export type SharedFit = { name: string; shipTypeId: number; esf: string };

/** Copies the newest version with the name of now. Null for a fit that is not in this account. Throws FitRefused when the account has too many links. */
export async function createLink(sql: Sql, accountId: string, fitId: string): Promise<{ token: string; expiresAt: Date } | null> {
  return sql.begin(async (tx) => {
    // So that several at once are counted one after the other.
    await tx`select from account where id = ${accountId} for update`;
    const fit = (await lockFit(tx, accountId, fitId)) && (await getFit(tx, accountId, fitId));
    if (!fit) return null;
    const [open] = await tx<{ n: number }[]>`select count(*)::int as n from fit_link where account_id = ${accountId} and expires_at > now()`;
    if (open!.n >= MAX_LINKS) throw new FitRefused(409, SHARE_TEXTS.tooMany);
    // The esf has a name of its own, which can be an older one.
    const esf = renamedEsf(fit);
    if (Buffer.byteLength(esf) > MAX_FIT_BYTES) throw new FitRefused(409, SHARE_TEXTS.tooLarge);
    const token = newToken();
    const [row] = await tx<{ expiresAt: Date }[]>`
      insert into fit_link (account_id, fit_id, token_hash, name, ship_type_id, esf)
      values (${accountId}, ${fitId}, ${hashToken(token)}, ${fit.name}, ${fit.shipTypeId}, ${esf}) returning expires_at as "expiresAt"`;
    return { token, expiresAt: row!.expiresAt };
  });
}

/** Those that still work, newest first. */
export const listLinks = (sql: Query, accountId: string): Promise<FitLink[]> => sql<FitLink[]>`
  select id, fit_id as "fitId", name, created_at as "createdAt", expires_at as "expiresAt" from fit_link
  where account_id = ${accountId} and expires_at > now() order by created_at desc, id`;

/** False for a link that is not in this account. */
export const endLink = async (sql: Query, accountId: string, id: string): Promise<boolean> =>
  (await sql`delete from fit_link where id = ${id} and account_id = ${accountId}`).count > 0;

/** Null for everything that is no link any more, or never was. */
export async function openLink(sql: Query, token: string): Promise<SharedFit | null> {
  const [fit] = await sql<SharedFit[]>`
    select name, ship_type_id as "shipTypeId", esf from fit_link where token_hash = ${hashToken(token)} and expires_at > now()`;
  return fit ?? null;
}
