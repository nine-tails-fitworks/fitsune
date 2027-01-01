import { error, fail, isHttpError, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { addEntries, askAboutAll, entrySchema, MAX_ENTRIES, outside, readAccess, removeEntry, setOnlyListed, type Entry } from '../../../lib/server/access.ts';
import { findNamed } from '../../../lib/server/advisor/giving.ts';
import { ownerAccount } from '../../../lib/server/advisor/shares.ts';
import { ADVISOR_TEXTS } from '../../../lib/advisor/texts.ts';
import { LOGIN_TEXTS } from '../../../lib/server/auth/login.ts';
import { isFresh, requireSession } from '../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../lib/server/db.ts';
import { EsiError } from '../../../lib/server/esi.ts';
import { explain } from '../../../lib/server/fits/requests.ts';
import { requireTake, type Rule } from '../../../lib/server/limits.ts';
import { isSure } from '../../../lib/server/sure.ts';
import { oneLine } from '../../../lib/sim/engine.ts';
import { texts } from '../../../lib/i18n.ts';
import { LAYOUT_TEXTS } from '../../../lib/layout-texts.ts';

const TEXTS = texts({
  de: {
    changes: 'Änderungen', searches: 'Suchen',
    loggedOut: (accounts: number) => (accounts === 0 ? '' : accounts === 1 ? ' 1 Konto ist damit abgemeldet.' : ` ${accounts} Konten sind damit abgemeldet.`),
    unknown: 'Diesen Eintrag gibt es nicht mehr.',
    open: 'Jetzt darf jeder hinein, der nicht gesperrt ist.',
    stays: 'Es bleibt, wie es ist.',
    sure: 'Sieh dir die Zahl oben noch einmal an. Drücke dann „Ja, umschalten“.',
    closed: 'Jetzt darf nur noch hinein, wer auf der Liste steht.',
    badNames: (max: number) => `Gib 1 bis ${max} Namen ein, einen pro Zeile und jeden mit höchstens 100 Zeichen.`,
    nothing: (names: string) => `EVE kennt nichts, das genau so heißt: ${names}. Prüfe die Schreibweise.`,
    badChoice: 'Das ging nicht. Suche noch einmal und wähle mindestens einen Namen aus. Eine Notiz hat höchstens 200 Zeichen.',
    exists: (name: string | null) => (name ? `${name} steht schon auf dieser Liste.` : 'Alle stehen schon auf dieser Liste.'),
    full: (max: number) => `Auf eine Liste passen höchstens ${max} Einträge. Es wurde nichts eingetragen.`,
    /** `name`: when it is only one. */
    added: (list: Entry['list'], name: string | null, count: number) => {
      const who = name ?? (count === 1 ? '1 Eintrag' : `${count} Einträge`);
      const one = name !== null || count === 1;
      return list === 'blocked' ? `${who} ${one ? 'ist' : 'sind'} gesperrt.` : `${who} ${one ? 'steht' : 'stehen'} auf der Liste, wer hinein darf.`;
    },
    removed: 'Der Eintrag ist entfernt.',
  },
  en: {
    changes: 'changes', searches: 'searches',
    loggedOut: (accounts) => (accounts === 0 ? '' : accounts === 1 ? ' This logged out 1 account.' : ` This logged out ${accounts} accounts.`),
    unknown: 'This entry does not exist any more.',
    open: 'Now everybody who is not blocked may enter.',
    stays: 'It stays as it is.',
    sure: 'Look at the number above once more. Then press “Yes, switch”.',
    closed: 'Now only those on the list may enter.',
    badNames: (max) => `Enter 1 to ${max} names, one per line and each with at most 100 characters.`,
    nothing: (names) => `EVE knows nothing with exactly these names: ${names}. Check the spelling.`,
    badChoice: 'That did not work. Search again and choose at least one name. A note has at most 200 characters.',
    exists: (name) => (name ? `${name} is already on this list.` : 'All of them are already on this list.'),
    full: (max) => `A list holds at most ${max} entries. Nothing was added.`,
    added: (list, name, count) => {
      const who = name ?? (count === 1 ? '1 entry' : `${count} entries`);
      const one = name !== null || count === 1;
      return list === 'blocked' ? `${who} ${one ? 'is' : 'are'} blocked.` : `${who} ${one ? 'is' : 'are'} on the list of who may enter.`;
    },
    removed: 'The entry is removed.',
  },
});

/** Each asks EVE, a search and an entry alike. */
const NAMES: Rule = { name: 'access names', max: 200, windowMs: 600_000 };
/** Each looks at every account. */
const CHANGES: Rule = { name: 'access changes', max: 60, windowMs: 60_000 };

const line = (max: number) => z.string().max(400).transform((text) => oneLine(text).replace(/\s+/g, ' ').trim()).pipe(z.string().max(max));
const nameSchema = line(100).pipe(z.string().min(1));
const MAX_NAMES = 50;
/** One name in each line, each once. */
const namesSchema = z.string().max(10_000)
  .transform((text) => [...new Map(text.split('\n').filter((name) => name.trim()).map((name) => [name.replace(/\s+/g, ' ').trim().toLowerCase(), name])).values()])
  .pipe(z.array(nameSchema).min(1).max(MAX_NAMES));
/** As the page has written it for each that was found. */
const targetSchema = z.string().max(400).regex(/^\w+ [1-9]\d{0,14} ./)
  .transform((text) => { const [kind, id, ...name] = text.split(' '); return { kind, id: Number(id), name: name.join(' ') }; })
  .pipe(z.object({ kind: entrySchema.shape.kind, id: z.int(), name: nameSchema }));
const wantedSchema = z.object({ list: entrySchema.shape.list, targets: z.array(targetSchema).min(1).max(3 * MAX_NAMES), note: line(200) });

/** Only the operator. For everybody else this page is not there, whether logged in or not. */
async function requireOwner({ locals: { session } }: Pick<RequestEvent, 'locals'>): Promise<string> {
  if (!session || (await ownerAccount(getDb())) !== session.accountId) error(404, LAYOUT_TEXTS.notFound);
  return session.accountId;
}

export const load = (async (event) => {
  await requireOwner(event);
  return { isFresh: await isFresh(getDb(), requireSession(event)), ...(await readAccess(getDb())), ...(await outside(getDb())), max: MAX_ENTRIES };
}) satisfies ServerLoad;

type Found = Awaited<ReturnType<typeof findNamed>>;
/** `at`: where the page says it. `sure`: when it was asked whether to close. */
type Said = { status?: number; at: 'mode' | 'search' | Entry['list']; message: string; found?: Found; sure?: number };

const action = (at: Said['at'], run: (event: RequestEvent, form: FormData, accountId: string) => Promise<Omit<Said, 'at'> & { at?: Said['at'] }>) => async (event: RequestEvent) => {
  const accountId = await requireOwner(event);
  if (!(await isFresh(getDb(), requireSession(event)))) return fail(403, { at, message: LOGIN_TEXTS.stale } satisfies Said);
  const form = await event.request.formData();
  const { status = 200, ...said } = await run(event, form, accountId).catch((problem: unknown) => {
    if (problem instanceof EsiError) return explain(problem);
    if (isHttpError(problem) && problem.status !== 404) return { status: problem.status, message: problem.body.message };
    throw problem;
  });
  const answer = { at, ...said };
  return status < 400 ? answer : fail(status, answer);
};

export const actions = {
  open: action('mode', async (event, _, accountId) => {
    requireTake(CHANGES, accountId, event, TEXTS.changes);
    await setOnlyListed(getDb(), false);
    return { message: TEXTS.open };
  }),

  close: action('mode', async (event, form, accountId) => {
    if (form.get('sure') === 'no') return { message: TEXTS.stays };
    requireTake(CHANGES, accountId, event, TEXTS.changes);
    if (!isSure(form)) {
      // The page shows the numbers of afterwards.
      await askAboutAll(getDb());
      return { message: TEXTS.sure, sure: Date.now() };
    }
    const ended = await setOnlyListed(getDb(), true);
    return { message: `${TEXTS.closed}${TEXTS.loggedOut(Number(ended))}` };
  }),

  search: action('search', async (event, form, accountId) => {
    const names = namesSchema.safeParse(form.get('name'));
    if (!names.success) return { status: 400, message: TEXTS.badNames(MAX_NAMES) };
    requireTake(NAMES, accountId, event, TEXTS.searches);
    const found = await findNamed(accountId, names.data);
    const known = new Set(found.map(({ name }) => name.toLowerCase()));
    const missing = names.data.filter((name) => !known.has(name.toLowerCase()));
    const message = [
      ...(found.length > 0 ? [ADVISOR_TEXTS.sharing.found(found.map((one) => ({ ...one, problem: null })))] : []),
      ...(missing.length === 1 ? [ADVISOR_TEXTS.sharing.nothing(missing[0]!)] : missing.length > 1 ? [TEXTS.nothing(missing.join(', '))] : []),
    ].join(' ');
    return { message, ...(found.length > 0 && { found }) };
  }),

  add: action('search', async (event, form, accountId) => {
    const wanted = wantedSchema.safeParse({ list: form.get('list'), note: form.get('note') ?? '', targets: form.getAll('target') });
    if (!wanted.success) return { status: 400, message: TEXTS.badChoice };
    const { list, targets, note } = wanted.data;
    requireTake(CHANGES, accountId, event, TEXTS.changes);
    requireTake(NAMES, accountId, event, TEXTS.searches);
    // Once more, because what is stored must be the name EVE knows each by.
    const found = await findNamed(accountId, [...new Set(targets.map(({ name }) => name))]);
    const entries = [];
    for (const { kind, id, name } of targets) {
      const one = found.find((other) => other.kind === kind && other.id === id);
      if (!one) return { status: 404, message: ADVISOR_TEXTS.sharing.nothing(name) };
      entries.push({ list, kind, eveId: id, name: one.name, note });
    }
    const only = entries.length === 1 ? entries[0]!.name : null;
    const result = await addEntries(getDb(), entries);
    if (result === 'EXISTS') return { status: 409, message: TEXTS.exists(only) };
    if (result === 'FULL') return { status: 409, message: TEXTS.full(MAX_ENTRIES) };
    const { added, ended } = result;
    return { message: `${TEXTS.added(list, only, added)}${list === 'blocked' ? TEXTS.loggedOut(ended) : ''}` };
  }),

  remove: action('allowed', async (event, form, accountId) => {
    const at = form.get('list') === 'blocked' ? 'blocked' : 'allowed';
    const id = z.uuid().safeParse(form.get('entry'));
    if (!id.success) return { status: 404, at, message: TEXTS.unknown };
    requireTake(CHANGES, accountId, event, TEXTS.changes);
    const result = await removeEntry(getDb(), id.data);
    return typeof result === 'number' ? { at, message: `${TEXTS.removed}${TEXTS.loggedOut(result)}` } : { status: 404, at, message: TEXTS.unknown };
  }),
} satisfies Actions;
