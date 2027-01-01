import { error, fail, redirect, type Actions, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { shownTime } from '../../lib/bench/format.ts';
import { texts } from '../../lib/i18n.ts';
import { quantityIn, readList } from '../../lib/market/list-text.ts';
import { wanted } from '../../lib/market/parts.ts';
import { HUBS } from '../../lib/market/places.ts';
import { magazineOf, UNNAMED } from '../../lib/market/type-names.ts';
import { stockLeft, stockQuery } from '../../lib/server/assets.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { getDb } from '../../lib/server/db.ts';
import { readFit } from '../../lib/server/fits/reader.ts';
import { reading, refuse } from '../../lib/server/fits/requests.ts';
import { serverSde, serverTypes, shipNames } from '../../lib/server/fits/ships.ts';
import { getFit, listFits } from '../../lib/server/fits/store.ts';
import { fitIdSchema, notFound as noFit } from '../../lib/server/fits/view.ts';
import { take } from '../../lib/server/limits.ts';
import { addItems, deleteList, getList, LIST_TEXTS, listIdSchema, listLists, listName, removeItem, renameList, setQuantity, tickItem } from '../../lib/server/lists.ts';
import { placesOf } from '../../lib/server/market/places.ts';
import { plansFor, PLANS } from '../../lib/server/market/shopping.ts';

const TEXTS = texts({
  de: {
    invalid: 'Diese Eingabe ist ungültig.',
    tooManyPrices: 'Zu viele Abfragen von Preisen. Warte 1 Minute und versuche es dann noch einmal.',
    tooMany: 'Das waren sehr viele Eingaben. Warte 1 Minute und versuche es dann noch einmal.',
    tooLong: 'Der Text ist zu lang. Teile ihn auf.',
    nothing: 'Wähle einen Fit aus oder füge einen Text ein.',
    count: 'Gib für den Fit eine Anzahl von 1 bis 9999 ein.',
    noData: 'Spieldaten fehlen. Texte lassen sich erst lesen, wenn der Betreiber sie geladen hat.',
    unknown: 'Davon kennt Fitsune nichts. Jede Zeile braucht den Namen eines Teils, zum Beispiel „Warrior II 5“.',
    /** The name of a list. */
    listFrom: (time: string) => `Liste vom ${time}`,
    linesLeft: (count: number) => `Alles andere steht auf der Liste. ${count === 1 ? 'Eine Zeile kennt' : `${count} Zeilen kennt`} Fitsune nicht, sie ${count === 1 ? 'steht' : 'stehen'} noch im Textfeld.`,
    quantity: 'Gib eine Menge von 1 bis 1 Milliarde ein, ohne Komma.',
    changed: (again: boolean) => `Die Menge ist geändert.${again ? ' Das Teil ist wieder offen, weil es jetzt mehr sein sollen.' : ''}`,
    removed: 'Das Teil steht nicht mehr auf der Liste.',
    noName: 'Gib der Liste einen Namen.',
    renamed: 'Der Name ist geändert.',
  },
  en: {
    invalid: 'This input is not valid.',
    tooManyPrices: 'Too many price requests. Wait 1 minute and then try again.',
    tooMany: 'That was a lot of input. Wait 1 minute and then try again.',
    tooLong: 'The text is too long. Split it up.',
    nothing: 'Choose a fit or paste a text.',
    count: 'Enter a quantity from 1 to 9999 for the fit.',
    noData: 'The game data is missing. Texts can only be read after the operator has loaded it.',
    unknown: 'Fitsune knows none of this. Each line needs the name of a part, for example “Warrior II 5”.',
    listFrom: (time) => `List from ${time}`,
    linesLeft: (count) => `Everything else is on the list. Fitsune does not know ${count === 1 ? 'one line, it is' : `${count} lines, they are`} still in the text field.`,
    quantity: 'Enter a quantity from 1 to 1 billion, without decimals.',
    changed: (again) => `The quantity is changed.${again ? ' The part is open again because you now need more of it.' : ''}`,
    removed: 'The part is no longer on the list.',
    noName: 'Give the list a name.',
    renamed: 'The name is changed.',
  },
});

const ADDS = { name: 'shopping lists', max: 60, windowMs: 60_000 };
const MAX_TEXT = 65_536;
const SHIPS = 6;
const addSchema = z.object({
  name: z.string().max(1000).transform(listName),
  /** The time in the browser. Without scripts there is none. */
  now: z.string().max(100).transform(listName),
  worn: z.literal('on').nullable(),
  text: z.string(),
});
const countSchema = z.string().trim().regex(/^[1-9]\d{0,3}$/).transform(Number);
const typeSchema = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);
const fieldSchema = z.string().max(1000);
const tickSchema = z.string().regex(/^[1-9]\d{0,14}:(true|false)$/);

export const load = (async (event) => {
  // An action may have ended with the session. Then nothing of the account is shown.
  if (event.request.method === 'POST' && !event.locals.session) return { lists: [], list: null, places: [], fits: [], plans: null, own: null, use: { stock: false, fitted: false } };
  const { accountId } = requireSession(event);
  const query = event.url.searchParams;
  const lists = await listLists(getDb(), accountId);
  const chosen = query.has('liste') ? listIdOf(query.get('liste')) : lists[0]?.id;
  const list = chosen === undefined ? null : ((await getList(getDb(), accountId, chosen)) ?? noList());
  const sde = await serverSde();
  const shipOf = await shipNames();
  const open = list?.items.filter(({ done }) => !done) ?? [];
  const use = stockQuery(query);
  // Only what is stored: the page asks for more itself.
  const { own, left } = await stockLeft(getDb(), accountId, open, use, list?.items);
  // Only without JavaScript: otherwise the page asks for them itself, and opens without waiting for EVE.
  const withPlans = query.has('preise') && left.length > 0;
  if (withPlans && !take(PLANS, accountId)) error(429, TEXTS.tooManyPrices);
  return {
    lists,
    list: list && { ...list, items: list.items.map((item) => {
      const type = sde?.type(item.type);
      return { ...item, name: type?.name ?? UNNAMED.type(item.type), isShip: type?.categoryId === SHIPS, contracts: type !== undefined && type.marketGroupId === undefined };
    }) },
    places: (await placesOf(getDb(), accountId)).map(({ id, name, iskPerM3 }) => ({ id, iskPerM3, name, short: HUBS.find((hub) => `station:${hub.id}` === id)?.system ?? name })),
    fits: (await listFits(getDb(), accountId)).map(({ id, name, shipTypeId }) => ({ id, name: `${name} (${shipOf(shipTypeId)})` })),
    plans: withPlans ? await plansFor(getDb(), accountId, left) : null,
    own,
    use,
  };
}) satisfies ServerLoad;

export const actions = {
  /** A fit, a text or both, on a new list or on one that is there. */
  async add(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const given = addSchema.safeParse({ name: form.get('name') ?? '', now: form.get('now') ?? '', worn: form.get('worn'), text: form.get('text') ?? '' });
    if (!given.success) error(400, TEXTS.invalid);
    const { name, now, worn, text } = given.data;
    // Before any work, so that nobody can fill another list or learn of it.
    const target = form.get('target') || null;
    const listId = target === null ? null : listIdOf(target);
    if (listId !== null && !(await getList(getDb(), accountId, listId))) noList();
    const fitId = form.get('fit') || null;
    const parsedFit = fitId === null ? null : fitIdSchema.safeParse(fitId);
    const fit = parsedFit && ((parsedFit.data && (await getFit(getDb(), accountId, parsedFit.data))) || noFit());

    if (text.length > MAX_TEXT) return fail(400, { message: TEXTS.tooLong, text });
    if (!fit && text.trim() === '') return fail(400, { message: TEXTS.nothing, text });
    const count = countSchema.safeParse(form.get('count') ?? '1');
    if (fit && !count.success) return fail(400, { message: TEXTS.count, text });
    if (!take(ADDS, accountId)) return fail(429, { message: TEXTS.tooMany, text });

    const items = new Map<number, number>();
    const add = (type: number, quantity: number) => items.set(type, (items.get(type) ?? 0) + quantity);
    let unknownLines: string[] = [];
    let saved: string | null;
    try {
      if (fit) {
        const { parts } = await reading(accountId, () => readFit(fit.esf));
        for (const { type, quantity } of wanted(parts, worn === 'on')) add(type, quantity * count.data!);
      }
      if (text.trim() !== '') {
        const types = await serverTypes();
        if (!types) return fail(503, { message: TEXTS.noData, text });
        const read = readList(text, types.find, magazineOf(types.sde));
        ({ unknownLines } = read);
        for (const { type, quantity } of read.items) add(type, quantity);
      }
      if (items.size === 0) return fail(400, { message: TEXTS.unknown, text });
      const inText = listName(/^\s*\[[^,\]]+,([^\]]*)\]/.exec(text)?.[1] ?? '');
      const newName = name || (fit && listName(fit.name)) || inText || TEXTS.listFrom(now || shownTime(new Date()));
      saved = await addItems(getDb(), accountId, listId === null ? { name: newName } : { listId }, [...items].map(([type, quantity]) => ({ type, quantity })));
    } catch (problem) {
      return refuse(problem, { text });
    }
    if (saved === null) noList();
    if (unknownLines.length === 0) redirect(303, `/einkauf?liste=${saved}`);
    return {
      message: TEXTS.linesLeft(unknownLines.length),
      text: unknownLines.join('\n'),
      saved,
    };
  },

  async tick(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const listId = listIdOf(form.get('list'));
    const item = tickSchema.safeParse(form.get('item'));
    if (!item.success) error(400, TEXTS.invalid);
    const [type, done] = item.data.split(':');
    if (!(await tickItem(getDb(), accountId, listId, Number(type), done === 'true'))) noList();
    return { message: '' };
  },

  async quantity(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const listId = listIdOf(form.get('list'));
    const type = valid(typeSchema, form.get('type'));
    const quantity = quantityIn(valid(fieldSchema, form.get('quantity')).trim());
    if (!take(ADDS, accountId)) return fail(429, { message: TEXTS.tooMany });
    if (Number.isNaN(quantity)) return fail(400, { message: TEXTS.quantity });
    const { again } = (await setQuantity(getDb(), accountId, listId, { type, quantity })) || noList();
    return { message: TEXTS.changed(again) };
  },

  async remove(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const listId = listIdOf(form.get('list'));
    const type = valid(typeSchema, form.get('type'));
    if (!take(ADDS, accountId)) return fail(429, { message: TEXTS.tooMany });
    if (!(await removeItem(getDb(), accountId, listId, type))) noList();
    return { message: TEXTS.removed };
  },

  async rename(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const listId = listIdOf(form.get('list'));
    const name = listName(valid(fieldSchema, form.get('name')));
    if (!take(ADDS, accountId)) return fail(429, { message: TEXTS.tooMany });
    if (name === '') return fail(400, { message: TEXTS.noName });
    if (!(await renameList(getDb(), accountId, listId, name))) noList();
    return { message: TEXTS.renamed };
  },

  /** Asks first: only with `sure` the list goes. */
  async delete(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const listId = listIdOf(form.get('list'));
    const list = (await getList(getDb(), accountId, listId)) ?? noList();
    if (form.get('sure') !== 'yes') return { message: '', sure: { id: listId, name: list.name } };
    if (!(await deleteList(getDb(), accountId, listId))) noList();
    redirect(303, '/einkauf');
  },
} satisfies Actions;

function valid<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  return result.success ? result.data : error(400, TEXTS.invalid);
}

/** Malformed, unknown and foreign ids are all the same. */
function listIdOf(value: unknown): string {
  return listIdSchema.safeParse(value).data ?? noList();
}

function noList(): never {
  error(404, LIST_TEXTS.unknown);
}
