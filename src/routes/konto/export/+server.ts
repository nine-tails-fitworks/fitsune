import type { RequestHandler } from '@sveltejs/kit';
import { exportAccount } from '../../../lib/server/account.ts';
import { requireSession } from '../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../lib/server/db.ts';
import { texts } from '../../../lib/i18n.ts';
import { requireTake } from '../../../lib/server/limits.ts';

const TEXTS = texts({ de: { exports: 'Exporte' }, en: { exports: 'exports' } });
const EXPORTS = { name: 'account export', max: 10, windowMs: 3_600_000 };

// The hook makes every answer to a session private, no-store.
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  requireTake(EXPORTS, accountId, event, TEXTS.exports);
  return new Response(await exportAccount(getDb(), accountId), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': 'attachment; filename="fitsune-export.json"',
    },
  });
};
