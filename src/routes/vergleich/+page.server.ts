import { error, type ServerLoad } from '@sveltejs/kit';
import { compareFits } from '../../lib/bench/compare.ts';
import { compareParts } from '../../lib/bench/compareparts.ts';
import { TEXTS } from '../../lib/bench/texts.ts';
import { listCharacters } from '../../lib/server/auth/characters.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { getDb } from '../../lib/server/db.ts';
import { readFit, type ReadFit, type View } from '../../lib/server/fits/reader.ts';
import { explain, reading } from '../../lib/server/fits/requests.ts';
import { shipNames } from '../../lib/server/fits/ships.ts';
import { getFit, listFits, type StoredFit } from '../../lib/server/fits/store.ts';
import { chosenView, fitIdSchema, notFound, parsed } from '../../lib/server/fits/view.ts';
import { PILOTS } from '../../lib/sync.ts';

export const load = (async (event) => {
  const { accountId } = requireSession(event);
  event.depends(PILOTS);
  const query = event.url.searchParams;
  // The form sends an empty one when nothing is chosen.
  const own = async (id: string | null) => (id ? ((await getFit(getDb(), accountId, parsed(fitIdSchema, id))) ?? notFound()) : null);
  const [a, b] = [await own(query.get('a')), await own(query.get('b'))];
  const characters = (await listCharacters(getDb(), accountId)).map(({ id, name }) => ({ id, name }));
  const { view, choice, clones, source, hint } = await chosenView(accountId, characters, query);
  const nameOf = await shipNames();
  const shared = { a: a?.id ?? '', b: b?.id ?? '', choice };
  if (!a || !b) {
    const fits = (await listFits(getDb(), accountId)).map(({ id, name, shipTypeId }) => ({ id, name, ship: nameOf(shipTypeId) }));
    return { ...shared, fits, compared: null };
  }

  const readA = await readOne(accountId, a, view);
  const readB = a.id === b.id ? readA : await readOne(accountId, b, view);
  const about = ({ id, name, shipTypeId }: StoredFit, { read, problem }: Awaited<ReturnType<typeof readOne>>) => ({
    id,
    name,
    ship: nameOf(shipTypeId),
    mode: read?.sheet.mode ?? null,
    problem,
    violations: read?.sheet.violations ?? [],
    missingSkills: read?.sheet.missingSkills ?? [],
    notes: [
      read && read.sheet.withoutValues.length > 0 && TEXTS.values.withoutValues(read.sheet.withoutValues),
      read && read.sheet.withoutVolley.length > 0 && TEXTS.values.withoutVolley(read.sheet.withoutVolley),
    ].filter((note) => !!note),
  });
  return {
    ...shared,
    fits: [],
    compared: {
      sides: { a: about(a, readA), b: about(b, readB) },
      characters,
      clones,
      source,
      hint,
      groups: compareFits(readA.read, readB.read),
      parts: readA.read && readB.read && compareParts(readA.read, readB.read),
    },
  };
}) satisfies ServerLoad;

async function readOne(accountId: string, fit: StoredFit, view: View): Promise<{ read: ReadFit | null; problem: string | null }> {
  try {
    return { read: await reading(accountId, () => readFit(fit.esf, view)), problem: null };
  } catch (cause) {
    const { status, message } = explain(cause);
    // As on the page of a fit.
    if (status === 429) error(429, message);
    return { read: null, problem: message };
  }
}
