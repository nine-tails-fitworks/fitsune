import type { Query } from './db.ts';

export type EventKind = 'login' | 'owner_changed' | 'linked' | 'unlinked' | 'login_right_changed' | 'main_changed' | 'permission_changed' | 'account_deleted' | 'room_opened' | 'appointment_changed' | 'sharing_changed';

/** Security events outlive their account, so nothing but the kind and the time is stored. */
export async function recordEvent(sql: Query, accountId: string | null, kind: EventKind): Promise<void> {
  await sql`insert into security_event (account_id, kind) values (${accountId}, ${kind})`;
}
