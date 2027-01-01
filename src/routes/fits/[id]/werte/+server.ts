import { json, type RequestHandler } from '@sveltejs/kit';
import { listCharacters } from '../../../../lib/server/auth/characters.ts';
import { requireSession } from '../../../../lib/server/auth/sessions.ts';
import { refreshRooms } from '../../../../lib/server/doctrines/pages.ts';
import { getDoctrineFit } from '../../../../lib/server/doctrines/store.ts';
import { getDb } from '../../../../lib/server/db.ts';
import { readFit } from '../../../../lib/server/fits/reader.ts';
import { shipNames } from '../../../../lib/server/fits/ships.ts';
import { getFit, type StoredFit } from '../../../../lib/server/fits/store.ts';
import { REQUEST_TEXTS } from '../../../../lib/server/fits/requests.ts';
import { factsOf, valuesWith } from '../../../../lib/server/fits/values.ts';
import { fitIdSchema, notFound } from '../../../../lib/server/fits/view.ts';
import { OWN_READS, requireTake } from '../../../../lib/server/limits.ts';
import { notesOf } from '../../../../lib/server/ownships.ts';

/** The values and parts of an own fit, or of one in a doctrine of a group, with the skills and implants of the main character. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  requireTake(OWN_READS, accountId, event, REQUEST_TEXTS.requests);
  const id = fitIdSchema.safeParse(event.params.id);
  let fit: Pick<StoredFit, 'name' | 'shipTypeId' | 'esf'> | null = id.success ? await getFit(getDb(), accountId, id.data) : null;
  if (id.success && !fit) {
    await refreshRooms(accountId);
    fit = await getDoctrineFit(getDb(), accountId, id.data);
  }
  if (!fit) notFound();
  const [main] = await listCharacters(getDb(), accountId);
  return json(
    await factsOf(accountId, { hull: (await shipNames())(fit.shipTypeId), name: fit.name }, () =>
      valuesWith(accountId, main!.id, async (view) => {
        const read = await readFit(fit.esf, view, { ammo: [] });
        return { fit: read, notes: notesOf([], 0, read.sheet.withoutValues) };
      })),
  );
};
