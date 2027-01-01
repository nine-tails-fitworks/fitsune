import { error, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { DOCTRINE_TEXTS } from '../../lib/doctrine/types.ts';
import { MOST_KINDS, MOST_SHIPS } from '../../lib/fleet/fleet.ts';
import { FLEET_TEXTS } from '../../lib/fleet/texts.ts';
import { ROOM_TEXTS } from '../../lib/rooms/texts.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { listCharacters } from '../../lib/server/auth/characters.ts';
import { getDb } from '../../lib/server/db.ts';
import { doctrineFor, doctrineIdOf } from '../../lib/server/doctrines/pages.ts';
import { fitsWithTag } from '../../lib/server/fits/store.ts';
import { placesOf } from '../../lib/server/market/places.ts';
import { oneLine } from '../../lib/sim/engine.ts';

const tagSchema = z.string().max(200).transform(oneLine);

export const load = (async (event) => {
  const { locals: { session }, url } = event;
  const doctrine = url.searchParams.get('doktrin');
  // A guest has none, and learns nothing about this one.
  if (doctrine !== null) requireSession(event);
  const given = tagSchema.safeParse(url.searchParams.get('tag') ?? '');
  if (!given.success) error(400, ROOM_TEXTS.invalid);
  if (!session) return { places: null, characters: [], tagged: null };
  const { accountId } = session;
  const characters = (await listCharacters(getDb(), accountId)).map(({ id, name }) => ({ id, name }));
  const places = (await placesOf(getDb(), accountId)).map(({ id, name, iskPerM3, refused }) => ({ id, name, iskPerM3, refused }));
  if (doctrine !== null) return { places, characters, tagged: await fleetOf(accountId, doctrine, url.searchParams.get('fassung')) };
  if (given.data === '') return { places, characters, tagged: null };
  const fits = await fitsWithTag(getDb(), accountId, given.data, MOST_KINDS);
  return { places, characters, tagged: { tag: given.data, all: fits[0]?.all ?? 0, fits: fits.map(({ name, esf }) => ({ name, esf })) } };
}) satisfies ServerLoad;

/** The first fit of each position with its role and number, as far as they go into a fleet. */
async function fleetOf(accountId: string, id: string, version: string | null) {
  const { name, positions } = await doctrineFor(accountId, doctrineIdOf({ params: { id } }), version);
  let free = MOST_SHIPS;
  const fits = positions.flatMap(({ role, count, fits: [first] }) => {
    const some = Math.min(count, free);
    free -= some;
    return some > 0 ? [{ name: first!.name, esf: first!.esf, role, count: some }] : [];
  });
  const wanted = positions.reduce((sum, { count }) => sum + count, 0);
  const note = fits.length === 0 ? DOCTRINE_TEXTS.noFit : wanted > MOST_SHIPS ? FLEET_TEXTS.draft.tooMany(wanted) : null;
  return { tag: name, all: fits.length, fits, note };
}
