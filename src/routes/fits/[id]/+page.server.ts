import { error, fail, redirect, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { payersOf } from '../../../lib/server/advisor/shares.ts';
import { listCharacters } from '../../../lib/server/auth/characters.ts';
import { LOGIN_TEXTS } from '../../../lib/server/auth/login.ts';
import { texts } from '../../../lib/i18n.ts';
import { LATER_TEXTS } from '../../../lib/bench/latertexts.ts';
import { missingItems, TEXTS } from '../../../lib/bench/texts.ts';
import { FitImportError } from '../../../lib/sim/engine.ts';
import { requireSession } from '../../../lib/server/auth/sessions.ts';
import { getConfig, isLocal } from '../../../lib/server/config.ts';
import { getDb } from '../../../lib/server/db.ts';
import { EsiError } from '../../../lib/server/esi.ts';
import { justWritten, prepareGameFit, writeGameFit, type PreparedFit } from '../../../lib/server/fits/game.ts';
import { createLink, endLink, listLinks, SHARE_TEXTS } from '../../../lib/server/fits/links.ts';
import { readFit, readPasted, type ReadFit } from '../../../lib/server/fits/reader.ts';
import { explain, fitTextSchema, groupProblem, reading, refuse, tooLarge } from '../../../lib/server/fits/requests.ts';
import { deleteFit, getFit, listVersions, restoreVersion, saveVersion, updateDetails, type StoredFit } from '../../../lib/server/fits/store.ts';
import { characterSchema, chosenView, fitIdSchema, notFound, parsed, VIEW_TEXTS, type Character } from '../../../lib/server/fits/view.ts';
import { requireTake } from '../../../lib/server/limits.ts';
import { log } from '../../../lib/server/log.ts';
import { placesOf } from '../../../lib/server/market/places.ts';

const PAGE_TEXTS = texts({
  de: {
    saved: (version: number, isBesideOthers: boolean, missing: string) =>
      (isBesideOthers
        ? `Inzwischen gibt es Version ${version - 1}. Deine Änderung ist als Version ${version} gespeichert.`
        : `Gespeichert als Version ${version}.`) + missing,
    details: 'Name, Notiz und Tags sind gespeichert.',
    unreadable: (problem: string) => ` Achtung, sie lässt sich gerade nicht lesen: ${problem}`,
    restored: (old: number, version: number, warning: string) => `Version ${old} ist wiederhergestellt, als Version ${version}.${warning}`,
    links: 'Links',
    linked: 'Der Link ist erstellt. Du siehst ihn nur jetzt.',
    // About this request only: an earlier one with the same form may have worked.
    notWritten: 'Mit dieser Anfrage wurde nichts ins Spiel geschrieben.',
    confirmFirst: 'Bestätige zuerst, was dabei verloren geht.',
    unclear: (name: string) => `EVE hat nicht klar geantwortet. Der Fit kann trotzdem angekommen sein: Sieh im Spiel bei ${name} nach, bevor du es noch einmal versuchst.`,
    changed: 'Der Fit hat sich inzwischen geändert. Prüfe die Angaben noch einmal.',
    used: (name: string) => `Diese Bestätigung gilt nicht mehr, sie ist benutzt oder zu alt. Der Fit kann schon im Spiel sein: Sieh bei ${name} nach, bevor du neu bestätigst.`,
  },
  en: {
    saved: (version, isBesideOthers, missing) =>
      (isBesideOthers
        ? `There is a version ${version - 1} by now. Your change is saved as version ${version}.`
        : `Saved as version ${version}.`) + missing,
    details: 'Name, note and tags are saved.',
    unreadable: (problem) => ` Careful, it cannot be read right now: ${problem}`,
    restored: (old, version, warning) => `Version ${old} is restored as version ${version}.${warning}`,
    links: 'links',
    linked: 'The link is created. You only see it now.',
    notWritten: 'This request did not write anything into the game.',
    confirmFirst: 'First confirm what gets lost.',
    unclear: (name) => `EVE did not answer clearly. The fit may have arrived anyway: Look in the game at ${name} before you try again.`,
    changed: 'The fit has changed in the meantime. Check the details again.',
    used: (name) => `This confirmation is no longer valid, it is used or too old. The fit may already be in the game: look at the fittings of ${name} there before you confirm again.`,
  },
});

/** Each can write 64 KB, and ending one makes room for the next. */
const LINKS = { name: 'fit links', max: 60, windowMs: 3_600_000 };
// Fits into the int of the database.
const versionSchema = z.string().regex(/^[1-9]\d{0,8}$/).transform(Number);
// Anything else is no confirmation, and '' is none that was ever given out.
const confirmationSchema = z.uuid().catch('');
// What is too long gets its sentence in the store. This only keeps out what takes long to look at.
const detailsSchema = z.object({ name: z.string().max(10_000), note: z.string().max(100_000), tags: z.string().max(10_000) });

export const load = (async (event) => {
  const { accountId } = requireSession(event);
  const fitId = parsedId(event);
  const query = event.url.searchParams;
  const version = query.has('version') ? parsed(versionSchema, query.get('version')) : undefined;
  const fit = await getFit(getDb(), accountId, fitId, version);
  if (!fit) notFound();
  const characters = await listCharacters(getDb(), accountId);
  const { view, choice, source, hint } = await chosenView(accountId, characters, query);

  let read: ReadFit | null = null;
  let problem: string | null = null;
  try {
    read = await reading(accountId, () => readFit(fit.esf, view));
  } catch (cause) {
    const { status, message } = explain(cause);
    // After an action the page still has to show its result.
    if (status === 429 && event.request.method === 'GET') error(429, message);
    problem = message;
  }
  const { updatedAt, ...shown } = fit;
  return {
    fit: { ...shown, at: updatedAt },
    versions: (await listVersions(getDb(), accountId, fitId)).map(({ number, createdAt }) => ({ number, at: createdAt })),
    links: await linksOf(accountId, fitId),
    local: isLocal(getConfig().origin),
    places: (await placesOf(getDb(), accountId)).map(({ id, name, iskPerM3, refused }) => ({ id, name, iskPerM3, refused })),
    characters: characters.map(({ id, name }) => ({ id, name })),
    choice,
    source,
    hint,
    problem,
    read: read && { stats: read.stats, sheet: read.sheet },
    eft: read && named(read.eft, fit.name),
    eftRolled: read?.eftRolled ? named(read.eftRolled, fit.name) : null,
    losesInEft: read?.losesInEft.map((loss) => LATER_TEXTS.losses[loss]) ?? [],
    /** Somebody pays for the adviser. */
    asks: (await payersOf(getDb(), accountId)).length > 0,
    written: justWritten(accountId, fitId, confirmationSchema.parse(query.get('written'))),
  };
}) satisfies ServerLoad;

/** The name can have changed since this version was saved. */
const named = (eft: string, name: string) => eft.replace(/^(\[[^,\n]*, ).*/, (_, ship: string) => `${ship}${name}]`);

export const actions = {
  async save(event) {
    const { accountId } = requireSession(event);
    const { id: fitId, newest } = await ownFit(event, accountId);
    const form = await event.request.formData();
    const given = fitTextSchema.safeParse(form.get('text'));
    if (given.error?.issues.some(({ code }) => code === 'too_big')) return tooLarge(form.get('text'));
    if (!given.success) error(400, VIEW_TEXTS.invalid);
    const text = given.data;
    // The version the change was made to. A form without it asks for no comparison.
    const base = form.has('base') ? parsed(versionSchema.refine((base) => base <= newest), form.get('base'), 400) : null;
    let version: number | null;
    let missing: string;
    try {
      const fit = await reading(accountId, () => readPasted(text));
      version = await saveVersion(getDb(), accountId, fitId, fit);
      missing = missingItems(fit.missing);
    } catch (problem) {
      return refuse(problem, { text, base });
    }
    if (version === null) notFound();
    const others = base !== null && version - 1 > base;
    return { message: PAGE_TEXTS.saved(version, others, missing), saved: { version, at: new Date().toISOString(), plain: !others && missing === '' } };
  },

  async details(event) {
    const { accountId } = requireSession(event);
    const { id: fitId } = await ownFit(event, accountId);
    const form = await event.request.formData();
    const details = parsed(detailsSchema, { name: form.get('name'), note: form.get('note'), tags: form.get('tags') }, 400);
    try {
      if (!(await updateDetails(getDb(), accountId, fitId, { ...details, tags: details.tags.split(',') }))) notFound();
    } catch (problem) {
      return refuse(problem, { details });
    }
    return { message: PAGE_TEXTS.details };
  },

  async restore(event) {
    const { accountId } = requireSession(event);
    const fitId = parsedId(event);
    const number = parsed(versionSchema, (await event.request.formData()).get('version'));
    const old = await getFit(getDb(), accountId, fitId, number);
    if (!old) notFound();
    let warning = '';
    try {
      await reading(accountId, () => readFit(old.esf));
    } catch (problem) {
      // Anything else says nothing about this version and passes.
      if (!(problem instanceof FitImportError)) return refuse(problem, {});
      warning = PAGE_TEXTS.unreadable(explain(problem).message);
    }
    const version = await restoreVersion(getDb(), accountId, fitId, number);
    if (version === null) notFound();
    return { message: PAGE_TEXTS.restored(number, version, warning) };
  },

  async delete(event) {
    const { accountId } = requireSession(event);
    if (!(await deleteFit(getDb(), accountId, parsedId(event)))) notFound();
    redirect(303, '/fits');
  },

  async share(event) {
    const { accountId } = requireSession(event);
    const fitId = parsedId(event);
    requireTake(LINKS, accountId, event, PAGE_TEXTS.links);
    let link: Awaited<ReturnType<typeof createLink>>;
    try {
      link = await createLink(getDb(), accountId, fitId);
    } catch (problem) {
      return refuse(problem, { links: await linksOf(accountId, fitId) });
    }
    if (!link) notFound();
    return {
      message: PAGE_TEXTS.linked,
      link: `${getConfig().origin.origin}/teilen/${link.token}`,
      until: link.expiresAt,
      links: await linksOf(accountId, fitId),
    };
  },

  async unshare(event) {
    const { accountId } = requireSession(event);
    const { id: fitId } = await ownFit(event, accountId);
    const id = fitIdSchema.safeParse((await event.request.formData()).get('link'));
    const ended = id.success && (await endLink(getDb(), accountId, id.data));
    const links = await linksOf(accountId, fitId);
    return ended ? { message: SHARE_TEXTS.ended, links } : fail(404, { message: SHARE_TEXTS.unknown, links });
  },

  /** Shows what would be written into the game. */
  async preview(event) {
    const { accountId } = requireSession(event);
    const { id: fitId } = await ownFit(event, accountId);
    const character = await writer(accountId, await event.request.formData());
    if ('missing' in character) return fail(409, { message: character.missing });
    try {
      return { confirm: await confirmation(accountId, fitId, character) };
    } catch (problem) {
      return refuse(problem, {});
    }
  },

  async write(event) {
    const { accountId } = requireSession(event);
    const { id: fitId } = await ownFit(event, accountId);
    const form = await event.request.formData();
    const character = await writer(accountId, form);
    if ('missing' in character) return fail(409, { message: character.missing });
    const id = confirmationSchema.parse(form.get('confirmation'));
    let result: Awaited<ReturnType<typeof writeGameFit>>;
    try {
      if (form.get('confirmed') !== 'yes') {
        const confirm = await confirmation(accountId, fitId, character);
        return fail(400, { message: `${PAGE_TEXTS.notWritten} ${PAGE_TEXTS.confirmFirst}`, confirm });
      }
      result = await reading(accountId, () => writeGameFit(getDb(), accountId, character.id, fitId, true, id));
    } catch (problem) {
      if (problem instanceof EsiError && (problem.code === 'UNAVAILABLE' || problem.code === 'UNEXPECTED_ANSWER')) {
        log('warn', 'fit perhaps written', { characterId: character.id, reason: problem.code });
        return fail(503, { message: PAGE_TEXTS.unclear(character.name) });
      }
      const { status, message } = explain(problem);
      return fail(status, { message: `${PAGE_TEXTS.notWritten} ${message}` });
    }
    if (!result) notFound();
    if ('refused' in result) {
      const reason = result.refused === 'CHANGED' ? PAGE_TEXTS.changed : PAGE_TEXTS.used(character.name);
      return fail(409, { message: `${reason} ${PAGE_TEXTS.notWritten}`, confirm: shownConfirmation(result.now, character) });
    }
    redirect(303, `/fits/${fitId}?written=${id}`);
  },
} satisfies Actions;

async function confirmation(accountId: string, fitId: string, character: Character) {
  const prepared = await reading(accountId, () => prepareGameFit(getDb(), accountId, character.id, fitId));
  if (!prepared) notFound();
  return shownConfirmation(prepared, character);
}

const shownConfirmation = ({ body, warnings, version, confirmation }: PreparedFit, character: Character) => ({
  version,
  confirmation,
  characterId: character.id,
  characterName: character.name,
  name: body.name,
  warnings: warnings.map(({ message }) => message),
});

/** The character of the form, if fits may be written for it. */
async function writer(accountId: string, form: FormData): Promise<Character | { missing: string }> {
  const id = characterSchema.safeParse(form.get('character'));
  const own = (await listCharacters(getDb(), accountId)).find((character) => character.id === id.data);
  if (!own) error(404, LOGIN_TEXTS.unknownCharacter);
  const missing = groupProblem(own, 'fitsWrite');
  return missing === null ? { id: own.id, name: own.name } : { missing };
}

const linksOf = async (accountId: string, fitId: string) =>
  (await listLinks(getDb(), accountId)).filter((link) => link.fitId === fitId).map(({ id, createdAt, expiresAt }) => ({ id, made: createdAt, until: expiresAt }));

/** Malformed, unknown and foreign ids are all the same. */
function parsedId({ params }: RequestEvent | Parameters<ServerLoad>[0]): string {
  return parsed(fitIdSchema, params.id);
}

/** Before any work for an action: whether the fit is there and in this account. */
async function ownFit(event: RequestEvent, accountId: string): Promise<StoredFit> {
  return (await getFit(getDb(), accountId, parsedId(event))) ?? notFound();
}
