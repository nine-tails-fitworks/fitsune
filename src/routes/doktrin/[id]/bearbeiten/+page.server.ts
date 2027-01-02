import { fail, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { MAX_FITS, type Role } from '../../../../lib/doctrine/types.ts';
import { tag as language, texts } from '../../../../lib/i18n.ts';
import { ROOM_TEXTS } from '../../../../lib/rooms/texts.ts';
import { requireSession } from '../../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../../lib/server/db.ts';
import { addFits, type Added } from '../../../../lib/server/doctrines/import.ts';
import { CHANGES, doctrineIdOf, refreshRooms, refuse, unknownDoctrine } from '../../../../lib/server/doctrines/pages.ts';
import { getDoctrine, inDoctrine, saveDraft, type DraftInput, type Refusal } from '../../../../lib/server/doctrines/store.ts';
import { publish } from '../../../../lib/server/doctrines/versions.ts';
import { MAX_FILE } from '../../../../lib/server/fits/game-file.ts';
import { refuse as refuseFit } from '../../../../lib/server/fits/requests.ts';
import { shipNames } from '../../../../lib/server/fits/ships.ts';
import { listFits } from '../../../../lib/server/fits/store.ts';
import { requireTake } from '../../../../lib/server/limits.ts';

const TEXTS = texts({
  de: {
    changed: 'Die Doktrin wurde inzwischen geändert. Gespeichert ist nichts, unten steht noch, was du eingegeben hast. Wenn du jetzt speicherst, ersetzt es den neuen Stand.',
    saved: 'Der Entwurf ist gespeichert.',
    manyAtOnce: `Mehr als ${MAX_FITS} Fits auf einmal gehen nicht. Der Entwurf ist gespeichert.`,
    many: `Mehr als ${MAX_FITS} Fits gehen nicht.`,
    nothingChosen: 'Wähle Fits aus, füge einen Text ein oder nimm eine Datei. Der Entwurf ist gespeichert.',
    largeFile: 'Die Datei ist zu groß (höchstens 500 KB). Exportiere weniger Fits auf einmal. Der Entwurf ist gespeichert.',
    noPlace: 'Jemand anderes hat gleichzeitig Fits dazugenommen, und jetzt ist kein Platz mehr. Sieh nach, was da ist.',
    taken: 'Jemand anderes hat diesen Fit gerade herausgenommen.',
    renewed: 'Der Fit hat jetzt den Stand aus deinen Fittings.',
    published: (version: number) => `Version ${version} ist veröffentlicht.`,
    empty: 'Der Entwurf ist gespeichert, aber noch leer. Nimm zuerst einen Fit dazu.',
    nothing: 'Es gibt nichts Neues zu veröffentlichen.',
    tooMany: 'Der Entwurf ist gespeichert. In dieser Gruppe wurde heute schon 20-mal veröffentlicht, morgen geht es weiter.',
    added: (count: number) => (count === 0 ? 'Es ist kein Fit dazugekommen.' : count === 1 ? '1 Fit ist dazugekommen.' : `${count} Fits sind dazugekommen.`),
  },
  en: {
    changed: 'The doctrine has been changed in the meantime. Nothing is saved, what you entered is still there below. If you save now, it replaces the new state.',
    saved: 'The draft is saved.',
    manyAtOnce: `You cannot add more than ${MAX_FITS} fits at once. The draft is saved.`,
    many: `You cannot have more than ${MAX_FITS} fits.`,
    nothingChosen: 'Choose fits, paste a text or take a file. The draft is saved.',
    largeFile: 'The file is too large (at most 500 KB). Export fewer fits at once. The draft is saved.',
    noPlace: 'Somebody else added fits at the same time, and now there is no room left. Check what is there.',
    taken: 'Somebody else has just taken this fit out.',
    renewed: 'The fit now has the state from your fittings.',
    published: (version) => `Version ${version} is published.`,
    empty: 'The draft is saved, but still empty. Add a fit first.',
    nothing: 'There is nothing new to publish.',
    tooMany: 'The draft is saved. This group has already published 20 times today, you can go on tomorrow.',
    added: (count) => (count === 0 ? 'No fit was added.' : count === 1 ? '1 fit was added.' : `${count} fits were added.`),
  },
});
const revisionSchema = z.string().regex(/^\d{1,9}$/).transform(Number);

export const load = (async (event) => {
  // An action may have ended with the session. Then nothing of the account is shown.
  if (event.request.method === 'POST' && !event.locals.session) return { doctrine: null, fittings: [], tags: [] };
  const { accountId } = requireSession(event);
  const id = doctrineIdOf(event);
  await refreshRooms(accountId);
  const { positions, ...doctrine } = (await getDoctrine(getDb(), accountId, id, 'draft')) ?? unknownDoctrine();
  const nameOf = await shipNames();
  const own = await listFits(getDb(), accountId);
  return {
    doctrine: {
      ...doctrine,
      positions: positions.map(({ fits, ...position }) => ({
        ...position,
        fits: fits.map(({ key, name, note, shipTypeId, refits }) => ({
          key, name, note, shipTypeId, refits: refits.map(({ name }) => name), ship: nameOf(shipTypeId),
          /** The own fit with this hull and name, whose state of now can be fetched. */
          own: own.find((fit) => fit.shipTypeId === shipTypeId && fit.name === name)?.id ?? null,
        })),
      })),
    },
    fittings: own.map(({ id, name, shipTypeId, tags }) => ({ id, name: `${name} (${nameOf(shipTypeId)})`, tags })),
    tags: [...new Set(own.flatMap(({ tags }) => tags))].sort((a, b) => a.localeCompare(b, language())),
  };
}) satisfies ServerLoad;

export const actions = {
  async save(event) {
    const saved = await store(event);
    return 'revision' in saved ? { message: TEXTS.saved } : saved.answer;
  },

  /** What is typed is saved first, so that nothing of it is lost. */
  async add(event) {
    const saved = await store(event);
    if ('answer' in saved) return saved.answer;
    const { accountId, id, form } = saved;
    const chosen = form.getAll('fit');
    if (chosen.length > MAX_FITS) return fail(400, { message: TEXTS.manyAtOnce, text: String(form.get('text') ?? '') });
    const fitIds = chosen.map(String).filter((fitId) => z.uuid().safeParse(fitId).success);
    const [tag, text] = [String(form.get('tag') ?? ''), String(form.get('text') ?? '')];
    // An empty one is what a browser sends when none was chosen.
    const file = form.get('file');
    const given = file instanceof File && file.size > 0 ? file : null;
    if (given && given.size > MAX_FILE) return fail(400, { message: TEXTS.largeFile, text });
    const sources = [...(fitIds.length > 0 ? [{ fitIds }] : []), ...(tag ? [{ tag }] : []), ...(text.trim() ? [{ text }] : []), ...(given ? [{ file: await given.text() }] : [])];
    if (sources.length === 0) return fail(400, { message: TEXTS.nothingChosen });
    const results: Added[] = [];
    try {
      for (const source of sources) {
        const result = await addFits(getDb(), accountId, id, source);
        if (result === 'CHANGED') return fail(409, { message: TEXTS.noPlace, text });
        if (typeof result === 'string') return refuse(result, { text });
        results.push(result);
      }
    } catch (problem) {
      return refuseFit(problem, { text });
    }
    return about(results);
  },

  /** `renew` is the key of the fit in the doctrine and the id of the own one. */
  async renew(event) {
    const saved = await store(event);
    if ('answer' in saved) return saved.answer;
    const { accountId, id, form } = saved;
    const [key, fitId] = z.tuple([z.uuid(), z.uuid()]).safeParse(String(form.get('renew')).split(' ')).data ?? unknownDoctrine();
    try {
      const result = await addFits(getDb(), accountId, id, { fitIds: [fitId!] }, key);
      if (result === 'CHANGED') return fail(409, { message: TEXTS.taken });
      if (typeof result === 'string') return refuse(result);
      return result.added > 0 ? { message: TEXTS.renewed } : about([result]);
    } catch (problem) {
      return refuseFit(problem, {});
    }
  },

  async publish(event) {
    const saved = await store(event, true);
    if ('answer' in saved) return saved.answer;
    const { accountId, id, form, revision, values } = saved;
    try {
      const result = await publish(getDb(), accountId, id, revision, String(form.get('change') ?? ''));
      if (typeof result === 'object') return { message: TEXTS.published(result.version), published: true };
      if (result === 'CHANGED') return fail(409, { message: TEXTS.changed, values });
      if (result === 'EMPTY') return fail(400, { message: TEXTS.empty, values });
      if (result === 'NOTHING') return fail(409, { message: TEXTS.nothing, values });
      if (result === 'TOO_MANY') return fail(429, { message: TEXTS.tooMany, values });
      return refuse(result, { values });
    } catch (problem) {
      return refuseFit(problem, { values });
    }
  },
} satisfies Actions;

type Stored = { accountId: string; id: string; form: FormData; values: Record<string, string>; revision: number };

/** Saves what stands in the form, or gives the answer with everything the user has entered. `publishes`: only for who may do that. */
async function store(event: RequestEvent, publishes = false): Promise<Stored | { answer: ReturnType<typeof fail> }> {
  const { accountId } = requireSession(event);
  const id = doctrineIdOf(event);
  requireTake(CHANGES, accountId, event, ROOM_TEXTS.changes);
  // Before the form is read, whose size is up to the sender.
  const may = await inDoctrine<true>(getDb(), accountId, id, publishes ? 'manager' : 'fc', async () => true);
  if (may === 'NOT_FOUND') return unknownDoctrine();
  const form = await event.request.formData();
  const keys = form.getAll('key').map(String);
  if (keys.length > MAX_FITS) return { answer: fail(400, { message: TEXTS.many }) };
  const values = Object.fromEntries([...form].flatMap(([name, value]) => (typeof value === 'string' && name !== 'fit' ? [[name, value]] : [])));
  if (may !== true) return { answer: refuse(may, { values }) };
  let result: { revision: number } | 'CHANGED' | Refusal;
  try {
    const revision = revisionSchema.safeParse(form.get('revision'));
    result = await saveDraft(getDb(), accountId, id, readDraft(keys, values), revision.data ?? -1);
  } catch (problem) {
    return { answer: refuseFit(problem, { values }) };
  }
  if (result === 'CHANGED') return { answer: fail(409, { message: TEXTS.changed, values }) };
  if (typeof result === 'string') return { answer: refuse(result, { values }) };
  return { accountId, id, form, values, revision: result.revision };
}

/**
 * Every field ends with the key of its fit. A position has no name of its own: it goes by the fit that was its first one
 * when the page was made. `at` says in which one a fit is now, its own key makes a new one. Not from the FormData, which
 * goes through all fields for each one that is asked for.
 */
function readDraft(keys: string[], values: Record<string, string>): DraftInput {
  const has = (name: string) => Object.hasOwn(values, name);
  const field = (name: string) => (has(name) ? values[name]! : '');
  const fits = keys.filter((key) => !has(`gone.${key}`));
  const groups = Map.groupBy(fits, (key) => field(`at.${key}`) || key);
  return {
    name: field('name'),
    note: field('note'),
    positions: [...groups].map(([at, keys]) => {
      const from = has(`role.${at}`) ? at : field(`was.${at}`);
      return {
        role: field(`role.${from}`) as Role,
        count: /^\d{1,4}$/.test(field(`count.${from}`).trim()) ? Number(field(`count.${from}`)) : NaN,
        required: has(`required.${from}`),
        fits: keys
          .sort((a, b) => Number(field(`place.${a}`)) - Number(field(`place.${b}`)))
          .map((key) => ({ key, name: field(`name.${key}`), note: field(`note.${key}`), withoutRefits: has(`norefits.${key}`) })),
      };
    }),
  };
}

function about(results: Added[]) {
  const added = results.reduce((sum, one) => sum + one.added, 0);
  return {
    message: TEXTS.added(added),
    refused: results.flatMap(({ refused }) => refused),
    incomplete: results.flatMap(({ incomplete }) => incomplete),
  };
}
