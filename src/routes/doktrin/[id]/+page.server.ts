import { error, fail, redirect, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { doctrineParts, hasRolled } from '../../../lib/doctrine/text.ts';
import { DOCTRINE_TEXTS, type DoctrineFit } from '../../../lib/doctrine/types.ts';
import { texts } from '../../../lib/i18n.ts';
import { wanted } from '../../../lib/market/parts.ts';
import { ROOM_TEXTS } from '../../../lib/rooms/texts.ts';
import { listCharacters } from '../../../lib/server/auth/characters.ts';
import { requireSession } from '../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../lib/server/db.ts';
import { overview, progress } from '../../../lib/server/doctrines/overview.ts';
import { CHANGES, doctrineFor, doctrineIdOf, readAll, refuse } from '../../../lib/server/doctrines/pages.ts';
import { startReadiness } from '../../../lib/server/doctrines/readiness.ts';
import { archive, copyTo, remove, setVisibility, writableRooms } from '../../../lib/server/doctrines/store.ts';
import { differenceOf } from '../../../lib/server/doctrines/versions.ts';
import { refuse as refuseFit } from '../../../lib/server/fits/requests.ts';
import { shipNames } from '../../../lib/server/fits/ships.ts';
import { requireTake } from '../../../lib/server/limits.ts';
import { placesOf } from '../../../lib/server/market/places.ts';
import { addItems, listIdSchema, listLists, listName, LIST_TEXTS } from '../../../lib/server/lists.ts';

const TEXTS = texts({
  de: {
    seen: 'Das gilt ab sofort.',
    archived: 'Die Doktrin liegt im Archiv. Lesen kann sie weiter, wer sie bisher gesehen hat.',
    restored: 'Die Doktrin ist wieder da.',
    full: 'Diese Gruppe hat schon 100 Doktrinen. Mehr gehen nicht.',
  },
  en: {
    seen: 'This applies from now on.',
    archived: 'The doctrine is in the archive. Whoever could see it before can still read it.',
    restored: 'The doctrine is back.',
    full: 'This group already has 100 doctrines. It cannot have more.',
  },
});

export const load = (async (event) => {
  // An action may have ended with the session. Then nothing of the account is shown.
  if (event.request.method === 'POST' && !event.locals.session) return { doctrine: null, difference: null, rooms: [], lists: [], characters: [], places: null, overview: null };
  const { accountId } = requireSession(event);
  const found = await doctrineFor(accountId, doctrineIdOf(event), event.url.searchParams.get('fassung'));
  const nameOf = await shipNames();
  const shown = ({ id, name, note, shipTypeId }: DoctrineFit) => ({ id, name, note, shipTypeId, ship: nameOf(shipTypeId) });
  const difference = await differenceOf(getDb(), accountId, found);
  const { revision: _, positions, ...doctrine } = found;
  // Only for the newest version. The answers never hold up the page.
  const who = found.version === found.versions[0] ? await overview(getDb(), accountId, found.id) : null;
  if (who) startReadiness(getDb(), found.id);
  return {
    // With the content of the fits: the browser calculates them for the own pilots.
    doctrine: { ...doctrine, positions: positions.map(({ fits, ...position }) => ({ ...position, fits: fits.map((fit) => ({ ...shown(fit), esf: fit.esf, refits: fit.refits.map(({ id, name, esf }) => ({ id, name, isRolled: hasRolled(esf) })) })) })) },
    difference: difference && { added: difference.added.map(shown), changed: difference.changed.map(shown), removed: difference.removed.map(shown) },
    rooms: doctrine.right === 'read' ? [] : await writableRooms(getDb(), accountId),
    lists: (await listLists(getDb(), accountId)).map(({ id, name }) => ({ id, name })),
    characters: (await listCharacters(getDb(), accountId)).map(({ id, name }) => ({ id, name })),
    places: (await placesOf(getDb(), accountId)).map(({ id, name, iskPerM3, refused }) => ({ id, name, iskPerM3, refused })),
    overview: who && { ...who, ...((await progress(getDb(), accountId, found.id)) ?? { done: 0, of: 0, slow: 0 }) },
  };
}) satisfies ServerLoad;

export const actions = {
  async visibility(event) {
    const { accountId, id, form } = await given(event);
    const result = await setVisibility(getDb(), accountId, id, valid(z.enum(['all', 'fcs']), form.get('visibility')));
    return result === true ? { message: TEXTS.seen } : refuse(result);
  },

  async archive(event) {
    const { accountId, id, form } = await given(event);
    const archived = valid(z.enum(['yes', 'no']), form.get('archived')) === 'yes';
    const result = await archive(getDb(), accountId, id, archived);
    return result === true ? { message: archived ? TEXTS.archived : TEXTS.restored } : refuse(result);
  },

  async delete(event) {
    const { accountId, id } = await given(event);
    const { roomId } = await doctrineFor(accountId, id);
    const result = await remove(getDb(), accountId, id);
    if (result !== true) return refuse(result);
    redirect(303, `/gruppen/${roomId}`);
  },

  async copy(event) {
    const { accountId, id, form } = await given(event);
    const room = z.uuid().safeParse(form.get('room'));
    let result: Awaited<ReturnType<typeof copyTo>>;
    try {
      result = room.success ? await copyTo(getDb(), accountId, id, room.data) : 'NOT_FOUND';
    } catch (problem) {
      return refuseFit(problem, {});
    }
    if (result === 'FULL') return fail(409, { message: TEXTS.full });
    if (typeof result === 'string') return refuse(result);
    redirect(303, `/doktrin/${result.id}/bearbeiten`);
  },

  /** What the doctrine needs, on a list of the account itself. */
  async list(event) {
    const { accountId, id, form } = await given(event);
    const target = form.get('list') || null;
    const listId = target === null ? null : listIdSchema.safeParse(target).data ?? error(404, LIST_TEXTS.unknown);
    const doctrine = await doctrineFor(accountId, id, event.url.searchParams.get('fassung'));
    let saved: string | null;
    try {
      const read = await readAll(accountId, doctrine.positions.map(({ fits }) => fits[0]!));
      const parts = wanted(doctrineParts(doctrine, read), form.get('worn') === 'on');
      if (parts.length === 0) return fail(400, { message: DOCTRINE_TEXTS.noFit });
      saved = await addItems(getDb(), accountId, listId === null ? { name: listName(doctrine.name) } : { listId }, parts.map(({ type, quantity }) => ({ type, quantity })));
    } catch (problem) {
      return refuseFit(problem, {});
    }
    if (saved === null) error(404, LIST_TEXTS.unknown);
    redirect(303, `/einkauf?liste=${saved}`);
  },
} satisfies Actions;

async function given(event: RequestEvent) {
  const { accountId } = requireSession(event);
  const id = doctrineIdOf(event);
  const form = await event.request.formData();
  requireTake(CHANGES, accountId, event, ROOM_TEXTS.changes);
  return { accountId, id, form };
}

function valid<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  return result.success ? result.data : error(400, ROOM_TEXTS.invalid);
}
