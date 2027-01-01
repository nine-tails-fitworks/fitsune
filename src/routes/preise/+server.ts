import { error, json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { texts } from '../../lib/i18n.ts';
import { getDb } from '../../lib/server/db.ts';
import { readBody } from '../../lib/server/http.ts';
import { requireTake } from '../../lib/server/limits.ts';
import { pricesFor } from '../../lib/server/market/prices.ts';

const TEXTS = texts({
  de: { requests: 'Preisabfragen', invalid: 'Diese Eingabe ist ungültig.', tooMany: 'Das sind zu viele Teile auf einmal.' },
  en: { requests: 'price requests', invalid: 'This input is not valid.', tooMany: 'Those are too many parts at once.' },
});

// What reaches EVE is limited in esi.ts.
const REQUESTS = { name: 'prices', max: 60, windowMs: 60_000 };
// 300 items need 14 KB.
const MAX_BYTES = 32 * 1024;
const BODY_MS = 10_000;

const different = (values: unknown[]) => new Set(values).size === values.length;
const schema = (maxPlaces: number) =>
  z.object({
    places: z.array(z.string().regex(/^(station|structure):[1-9]\d{0,14}$/)).min(1).max(maxPlaces).refine(different),
    items: z
      .array(z.object({ type: z.int().positive(), quantity: z.int().min(1).max(1_000_000_000) }))
      .min(1)
      .max(300)
      .refine((items) => different(items.map(({ type }) => type))),
  });

/** What these parts cost at these places. The trade hubs are for everybody, others only for the account that has chosen them. */
export const POST: RequestHandler = async (event) => {
  const address = event.getClientAddress();
  requireTake(REQUESTS, address, event, TEXTS.requests);
  const { session } = event.locals;
  event.setHeaders({ 'cache-control': 'private, no-store' });
  const parsed = schema(session ? 10 : 5).safeParse(await body(event.request));
  if (!parsed.success) error(400, TEXTS.invalid);
  const { places, items } = parsed.data;
  const visitor = session ? { visitor: session.accountId, signedIn: true } : { visitor: address, signedIn: false };
  return json(await pricesFor(getDb(), visitor, session?.accountId ?? null, places, items));
};

async function body(request: Request): Promise<unknown> {
  const tooLarge = () => error(413, TEXTS.tooMany);
  // Refused before reading: stopping in the middle closes the connection, and the browser never sees the answer.
  if (Number(request.headers.get('content-length')) > MAX_BYTES) tooLarge();
  let bytes: Buffer;
  try {
    bytes = request.body ? await readBody(request.body, MAX_BYTES, AbortSignal.timeout(BODY_MS)) : Buffer.alloc(0);
  } catch (problem) {
    if ((problem as { cause?: { code?: string } }).cause?.code === 'ANSWER_TOO_LARGE') tooLarge();
    error(400, TEXTS.invalid);
  }
  try {
    return JSON.parse(bytes.toString());
  } catch {
    return undefined;
  }
}
