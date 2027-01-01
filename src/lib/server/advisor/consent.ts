import { CONSENT_VERSION } from '../../advisor/consent.ts';
import type { ProviderId } from '../../advisor/explain.ts';
import type { Query } from '../db.ts';

export { CONSENT_VERSION };

/** The providers for which the player has agreed to the text as it is now. */
export async function consentsOf(sql: Query, accountId: string): Promise<ProviderId[]> {
  const rows = await sql<{ provider: ProviderId }[]>`select provider from ai_consent where account_id = ${accountId} and version = ${CONSENT_VERSION} order by provider`;
  return rows.map(({ provider }) => provider);
}

export async function giveConsent(sql: Query, accountId: string, provider: ProviderId): Promise<void> {
  await sql`insert into ai_consent (account_id, provider, version) values (${accountId}, ${provider}, ${CONSENT_VERSION})
    on conflict (account_id, provider) do update set version = excluded.version, agreed_at = now()`;
}

/** For all providers. */
export async function withdrawConsent(sql: Query, accountId: string): Promise<void> {
  await sql`delete from ai_consent where account_id = ${accountId}`;
}
