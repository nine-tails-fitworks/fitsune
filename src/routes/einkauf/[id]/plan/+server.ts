import { error, json, type RequestHandler } from '@sveltejs/kit';
import { texts } from '../../../../lib/i18n.ts';
import { stockLeft, stockQuery } from '../../../../lib/server/assets.ts';
import { requireSession } from '../../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../../lib/server/db.ts';
import { requireTake } from '../../../../lib/server/limits.ts';
import { getList, LIST_TEXTS, listIdSchema } from '../../../../lib/server/lists.ts';
import { plansFor, PLANS } from '../../../../lib/server/market/shopping.ts';

const TEXTS = texts({ de: { requests: 'Abfragen von Preisen' }, en: { requests: 'price requests' } });

/** Where to buy what is still open on a list, on request without what the account has already. The hook makes every answer to a session private, no-store. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  const id = listIdSchema.safeParse(event.params.id);
  const list = id.success ? await getList(getDb(), accountId, id.data) : null;
  if (!list) error(404, LIST_TEXTS.unknown);
  requireTake(PLANS, accountId, event, TEXTS.requests);
  const open = list.items.filter(({ done }) => !done);
  const { left } = await stockLeft(getDb(), accountId, open, stockQuery(event.url.searchParams));
  return json(await plansFor(getDb(), accountId, left));
};
