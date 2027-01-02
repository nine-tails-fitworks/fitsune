import { error, fail, redirect, type Actions, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { listCharacters } from '../../lib/server/auth/characters.ts';
import { LOGIN_TEXTS } from '../../lib/server/auth/login.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { getDb } from '../../lib/server/db.ts';
import { refreshRooms } from '../../lib/server/doctrines/pages.ts';
import { sharedFits } from '../../lib/server/doctrines/store.ts';
import { importGameFit } from '../../lib/server/fits/game.ts';
import { importFile, MAX_FILE } from '../../lib/server/fits/game-file.ts';
import { readPasted } from '../../lib/server/fits/reader.ts';
import { LATER_TEXTS } from '../../lib/bench/latertexts.ts';
import { number } from '../../lib/bench/format.ts';
import { missingItems, pasteProblem } from '../../lib/bench/texts.ts';
import { fitTextSchema, followLink, reading, refuse, REQUEST_TEXTS, shownGameFits, tooLarge, type ShownGameFits } from '../../lib/server/fits/requests.ts';
import { VIEW_TEXTS } from '../../lib/server/fits/view.ts';
import { hulls, shipNames } from '../../lib/server/fits/ships.ts';
import { createFit, listFits } from '../../lib/server/fits/store.ts';
import { linkIn, VIDEO_HOSTS } from '../../lib/library/links.ts';
import { LINK_TEXTS } from '../../lib/library/linktexts.ts';
import { getConfig } from '../../lib/server/config.ts';
import { killFit } from '../../lib/server/library/kill.ts';
import { readVideo } from '../../lib/server/library/youtube.ts';
import { GAME, groupFits, readFitView, togetherIn, type ListedFit } from '../../lib/ships/fits.ts';
import { tag, texts } from '../../lib/i18n.ts';
import { FITS } from '../../lib/sync.ts';
import { FitImportError, oneLine } from '../../lib/sim/engine.ts';

const TEXTS = texts({
  de: {
    saved: (missing: string) => `Der Fit ist gespeichert.${missing}`,
    notInGame: 'Diesen Fit gibt es im Spiel nicht.',
    noFile: 'Wähle zuerst eine Datei aus.',
    largeFile: 'Die Datei ist zu groß (höchstens 500 KB). Exportiere weniger Fits auf einmal.',
    fromFile: (created: number, known: number) => `${created === 1 ? '1 Fit ist geholt.' : `${number(created)} Fits sind geholt.`}${known > 0 ? ` ${number(known)} hattest du schon.` : ''}`,
    left: (count: number, why: string | null) => `${why ? `${why} ` : ''}${count === 1 ? '1 Fit fehlt' : `${number(count)} Fits fehlen`} noch: Lade dieselbe Datei noch einmal hoch, dann geht es dort weiter.`,
    fetched: (isNew: boolean, missing: string) => `${isNew ? 'Der Fit ist geholt.' : 'Diesen Fit hast du schon geholt.'}${missing}`,
  },
  en: {
    saved: (missing) => `The fit is saved.${missing}`,
    notInGame: 'This fit is not in the game.',
    noFile: 'Choose a file first.',
    largeFile: 'The file is too large (at most 500 KB). Export fewer fits at once.',
    fromFile: (created, known) => `${created === 1 ? '1 fit is fetched.' : `${number(created)} fits are fetched.`}${known > 0 ? ` You already had ${number(known)}.` : ''}`,
    left: (count, why) => `${why ? `${why} ` : ''}${count === 1 ? '1 fit is' : `${number(count)} fits are`} still missing: upload the same file again, and it goes on from there.`,
    fetched: (isNew, missing) => `${isNew ? 'The fit is fetched.' : 'You have already fetched this fit.'}${missing}`,
  },
});

const SOURCE_OF = { corporation: 'corp', alliance: 'allianz', friends: 'kreis' } as const;
const idSchema = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);
const createSchema = z.object({ text: fitTextSchema, origin: z.enum(['text', 'editor', 'library', 'doctrine']) });
const fileSchema = z.object({ file: z.instanceof(File), tag: z.string().max(200).transform(oneLine) });
const searchSchema = z.string().max(200).transform(oneLine);

export const load = (async (event) => {
  event.depends(FITS);
  const { accountId } = requireSession(event);
  const characters = await listCharacters(getDb(), accountId);
  const search = searchSchema.safeParse(event.url.searchParams.get('q') ?? '');
  // From a ship in the hangar: only this hull, and none that has its name somewhere else.
  const hull = idSchema.optional().safeParse(event.url.searchParams.get('schiff') ?? undefined);
  if (!search.success || !hull.success) error(400, VIEW_TEXTS.invalid);
  const hullOf = await hulls();
  // The database does not know the names of ships, so all of this is searched here. An account has at most 2000 fits.
  const all = await listFits(getDb(), accountId);
  const own: (ListedFit & { id: string; tags: string[]; at: Date; refitOf?: string | null })[] = all.map(({ updatedAt, origin: _, ...fit }) => ({ ...fit, ...hullOf(fit.shipTypeId), at: updatedAt }));
  // Who is in which corporation may have changed since the last visit.
  await refreshRooms(accountId);
  const shared: typeof own = (await sharedFits(getDb(), accountId)).map(({ roomId, room, kind, doctrine, refits: _, ...fit }) => (
    { ...fit, ...hullOf(fit.shipTypeId), tags: [], from: { source: SOURCE_OF[kind], id: roomId, name: room, doctrine } }));
  const { typ: asked, ...view } = readFitView(event.url.searchParams);
  const { groups, total, left, typ, classes, sources } = hull.data
    ? groupFits(own.filter(({ shipTypeId }) => shipTypeId === hull.data), { ...view, q: '', typ: asked })
    : groupFits([...own, ...shared], { ...view, q: search.data, typ: asked });
  const wanted = event.url.searchParams.get('character');
  return {
    /** `q` is the name of the hull when only that one is shown. */
    view: { ...view, q: hull.data ? hullOf(hull.data).ship : search.data, typ },
    hull: hull.data ?? null,
    groups,
    total,
    left,
    classes,
    /** Nothing to choose from without the fits of a group. */
    sources: shared.length > 0 && !hull.data ? sources : [],
    hasFits: all.length > 0,
    links: { kills: getConfig().zkill !== null, videos: getConfig().youtube !== null },
    tags: [...new Set(all.flatMap(({ tags }) => tags))].sort((a, b) => a.localeCompare(b, tag())),
    characters: characters.map(({ id, name }) => ({ id, name })),
    // Only without JavaScript or after an action: otherwise the page asks for them itself, and opens without waiting for EVE.
    game: wanted === null ? null : await (wanted === '0' ? allGameFits(accountId, characters) : shownGameFits(accountId, ownCharacter(characters, wanted))),
    /** What the address says about them. The page goes on from there by itself. */
    gameView: { ...readFitView(event.url.searchParams, GAME), neu: event.url.searchParams.has(`${GAME}neu`) },
  };
}) satisfies ServerLoad;

export const actions = {
  async create(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const given = createSchema.safeParse({ text: form.get('text'), origin: form.get('origin') ?? 'text' });
    if (given.error?.issues.some(({ code }) => code === 'too_big')) return tooLarge(form.get('text'));
    if (!given.success) error(400, VIEW_TEXTS.invalid);
    const { text, origin } = given.data;
    const link = linkIn(text);
    if (link && 'video' in link && getConfig().youtube) {
      try {
        const found = await followLink(accountId, () => readVideo(getDb(), link.video));
        const nameOf = await shipNames();
        const fits = found.map(({ id, ship, stats }) => ({ id, ship: nameOf(ship), dps: stats.dps, ehp: stats.ehp }));
        return { message: fits.length > 0 ? LINK_TEXTS.inVideo(fits.length) : LINK_TEXTS.noneInVideo, video: { id: link.video, fits }, ...(fits.length === 0 && { text }) };
      } catch (problem) {
        return refuse(problem, { text });
      }
    }
    if (link && !('kill' in link)) return fail(400, { message: otherLink(link), text });
    let fitId: string;
    let missing: string;
    try {
      const given = link ? await followLink(accountId, () => killFit(link.kill)) : text;
      const fit = await reading(accountId, () => readPasted(given));
      ({ fitId } = await createFit(getDb(), accountId, fit, link ? { origin: 'text', note: LINK_TEXTS.note(link.kill) } : { origin }));
      missing = missingItems(fit.missing);
    } catch (problem) {
      if (problem instanceof FitImportError) return fail(400, { message: pasteProblem(problem, link ? '' : text), text });
      return refuse(problem, { text });
    }
    if (missing) return { message: TEXTS.saved(missing), fitId };
    redirect(303, `/fits/${fitId}`);
  },

  /** Many fits at once, out of the file that the game exports. */
  async importFile(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const given = fileSchema.safeParse({ file: form.get('file'), tag: form.get('tag') ?? '' });
    if (!given.success) error(400, VIEW_TEXTS.invalid);
    const { file, tag } = given.data;
    if (file.size === 0) return fail(400, { message: TEXTS.noFile });
    if (file.size > MAX_FILE) return fail(400, { message: TEXTS.largeFile });
    try {
      const { created, known, left, why, refused, incomplete } = await importFile(getDb(), accountId, await file.text(), tag);
      const message = [TEXTS.fromFile(created, known), ...(left > 0 ? [TEXTS.left(left, why)] : [])].join(' ');
      return { message, notes: [...refused.map(({ name, reason }) => `${name}: ${reason}`), ...incomplete.map(({ name, missing }) => `${name}: ${missing}`)] };
    } catch (problem) {
      return refuse(problem, {});
    }
  },

  async importGame(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const { id } = ownCharacter(await listCharacters(getDb(), accountId), form.get('character'));
    const fitting = idSchema.safeParse(form.get('fitting'));
    if (!fitting.success) error(404, TEXTS.notInGame);
    let result: Awaited<ReturnType<typeof importGameFit>>;
    try {
      result = await reading(accountId, () => importGameFit(getDb(), accountId, id, fitting.data));
    } catch (problem) {
      return refuse(problem, {});
    }
    if (!result) error(404, REQUEST_TEXTS.notInGame);
    const { fitId, created } = result;
    const missing = missingItems(result.missing);
    if (created && !missing) redirect(303, `/fits/${fitId}`);
    return { message: TEXTS.fetched(created, missing), fitId };
  },
} satisfies Actions;

/** Why an address is not opened. Without its key YouTube is one like all others. */
function otherLink(link: { video: string } | { other: string }): string {
  if ('video' in link) return LATER_TEXTS.links.other;
  if (/^(www\.)?zkillboard\.com$/.test(link.other)) return LINK_TEXTS.notOneKill;
  return getConfig().youtube && VIDEO_HOSTS.includes(link.other) ? LINK_TEXTS.notOneVideo : LATER_TEXTS.links.other;
}

/** One after the other, so that an account with many characters does not ask EVE for everything at once. */
async function allGameFits(accountId: string, characters: Character[]): Promise<ShownGameFits> {
  const lists: ShownGameFits[] = [];
  for (const character of characters) lists.push(await shownGameFits(accountId, character));
  return togetherIn(lists, '');
}

type Character = Awaited<ReturnType<typeof listCharacters>>[number];

/** Malformed, unknown and foreign ids are all the same. */
function ownCharacter(characters: Character[], value: unknown): Character {
  const id = idSchema.safeParse(value);
  const own = characters.find((character) => character.id === id.data);
  if (!own) error(404, LOGIN_TEXTS.unknownCharacter);
  return own;
}
