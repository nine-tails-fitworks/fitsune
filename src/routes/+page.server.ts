import type { ServerLoad } from '@sveltejs/kit';
import { onlyListed } from '../lib/server/access.ts';
import { getDb } from '../lib/server/db.ts';
import { ownWork, popularShips } from '../lib/server/home.ts';
import { errorCode, log } from '../lib/server/log.ts';

export const load = (async ({ locals: { session } }) => {
  try {
    if (!session && (await onlyListed(getDb()))) return { popular: null, own: null };
    const [popular, own] = await Promise.all([popularShips(getDb()), session && ownWork(getDb(), session.accountId)]);
    return { popular, own };
  } catch (problem) {
    // This page is also there without a database.
    log('error', 'start page', { reason: errorCode(problem) });
    return { popular: null, own: null };
  }
}) satisfies ServerLoad;
