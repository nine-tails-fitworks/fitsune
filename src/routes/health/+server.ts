import { json } from '@sveltejs/kit';
import { getDb } from '../../lib/server/db.ts';
import { isWorkerAlive } from '../../lib/server/library/work.ts';
import { log } from '../../lib/server/log.ts';

export const GET = async () => {
  try {
    await getDb()`select 1`;
    // Without the worker the pages still work, so this stays 200: a guard from outside looks for the word.
    const worker = await isWorkerAlive(getDb()).catch(() => false);
    return json({ status: 'ok', worker: worker ? 'ok' : 'missing' });
  } catch (error) {
    // The code only: the error itself can carry the connection string.
    log('error', 'database unreachable', { reason: (error as { code?: string }).code });
    return json({ status: 'unavailable' }, { status: 503 });
  }
};
