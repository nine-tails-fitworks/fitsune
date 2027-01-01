import { error, fail, type Actions, type ServerLoad } from '@sveltejs/kit';
import { ADVISOR_TEXTS } from '../../lib/advisor/texts.ts';
import { askFrom } from '../../lib/server/advisor/asking.ts';
import { noticesOf, readNotices } from '../../lib/server/advisor/notices.ts';
import { refreshPayers } from '../../lib/server/advisor/shares.ts';
import { advisorOf, agoOf, agree, getQuestion, listTalks, openTalk, shownTurn } from '../../lib/server/advisor/questions.ts';
import { listCharacters } from '../../lib/server/auth/characters.ts';
import { LOGIN_TEXTS } from '../../lib/server/auth/login.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { texts } from '../../lib/i18n.ts';
import { getDb } from '../../lib/server/db.ts';
import { FitImportError } from '../../lib/sim/engine.ts';
import { readFit } from '../../lib/server/fits/reader.ts';
import { explain, fitTextSchema, reading, refuse } from '../../lib/server/fits/requests.ts';
import { serverSde } from '../../lib/server/fits/ships.ts';
import { getFit, listFits } from '../../lib/server/fits/store.ts';
import { characterSchema, choiceOf, chosenView, fitIdSchema, notFound, parsed } from '../../lib/server/fits/view.ts';
import { libraryState } from '../../lib/server/library/store.ts';
import { placesOf, PLACE_TEXTS } from '../../lib/server/market/places.ts';

const TEXTS = texts({ de: { invalid: 'Diese Eingabe ist ungültig.' }, en: { invalid: 'This input is not valid.' } });

/** So many fits to choose from. Any other comes with its address. */
const FITS = 50;

export const load = (async (event) => {
  const { accountId, characterId } = requireSession(event);
  const sql = getDb();
  const query = event.url.searchParams;
  const old = query.has('nochmal') ? await getQuestion(sql, accountId, parsed(fitIdSchema, query.get('nochmal'))) : null;
  if (query.has('nochmal') && !old) error(404, ADVISOR_TEXTS.noQuestion);
  const fitId = query.has('fit') ? parsed(fitIdSchema, query.get('fit')) : (old?.fitId ?? null);
  const all = await listFits(sql, accountId);
  const fit = all.find(({ id }) => id === fitId);
  if (fitId && !fit) notFound();
  const fits = all.slice(0, FITS);
  const { newest, videos } = await libraryState(sql);
  const sde = await serverSde();
  // Not longer for a page: the next one has what comes later.
  await refreshPayers(sql, accountId, null, 500);
  return {
    advisor: await advisorOf(sql, accountId),
    ...(await noticesOf(sql, accountId)),
    questions: (await listTalks(sql, accountId)).map(({ fits, ...question }) => ({ ...question, ships: shipsOf(fits, sde) })),
    characters: (await listCharacters(sql, accountId)).map(({ id, name }) => ({ id, name })),
    places: (await placesOf(sql, accountId)).filter(({ refused }) => !refused).map(({ id, name }) => ({ id, name })),
    fits: (fit && !fits.includes(fit) ? [fit, ...fits] : fits).map(({ id, name, origin }) => ({ id, name, doctrine: origin === 'doctrine' })),
    asked: { text: old?.text ?? ADVISOR_TEXTS.examples[Number(query.get('beispiel') ?? -1)]?.text ?? '', pilot: String(characterId), place: '', fit: fitId ?? '', payer: '' },
    library: newest !== null || videos,
  };
}) satisfies ServerLoad;

/** The ships of the proposals, each once. The text of a fit begins with its ship. */
function shipsOf(fits: unknown[], sde: Awaited<ReturnType<typeof serverSde>>): { id: number; name: string }[] {
  const names = fits.map((esf) => /^%esf\/1\n([^"\n]+)/.exec(String(esf))?.[1]?.trim() ?? '');
  return [...new Set(names)].flatMap((name) => sde?.typeByName(name) ?? []).map(({ id, name }) => ({ id, name }));
}

export const actions = {
  consent: agree,
  read: readNotices,

  async ask(event) {
    const { accountId } = requireSession(event);
    const sql = getDb();
    const form = await event.request.formData();
    const field = (name: string) => String(form.get(name) ?? '');
    const asked = { text: field('text'), pilot: field('pilot'), place: field('place'), fit: field('fit'), payer: field('payer') };
    const pilotId = asked.pilot === 'all5' ? null : parsed(characterSchema, asked.pilot);
    if (pilotId !== null && !(await listCharacters(sql, accountId)).some(({ id }) => id === pilotId)) error(404, LOGIN_TEXTS.unknownCharacter);
    const fitId = asked.fit === '' ? null : parsed(fitIdSchema, asked.fit);
    if (fitId && !(await getFit(sql, accountId, fitId))) notFound();
    const place = asked.place || null;
    if (place && !(await placesOf(sql, accountId)).some(({ id, refused }) => id === place && !refused)) error(404, PLACE_TEXTS.unknown);
    return askFrom(event, asked, { pilotId, fitId, place });
  },

  /** The same from the workbench: about the fit that lies there, saved or not, with the skills and implants chosen there. */
  async bench(event) {
    const { accountId } = requireSession(event);
    const sql = getDb();
    const form = await event.request.formData();
    const field = (name: string) => String(form.get(name) ?? '');
    const text = fitTextSchema.safeParse(form.get('esf'));
    if (text.error?.issues.some(({ code }) => code === 'too_big')) return fail(400, { message: explain(new FitImportError('TOO_LARGE', 'too long for a form')).message });
    if (!text.success) error(400, TEXTS.invalid);
    const talk = field('talk') === '' ? null : parsed(fitIdSchema, field('talk'));
    const fitId = field('fit') === '' ? null : parsed(fitIdSchema, field('fit'));
    if (fitId && !(await getFit(sql, accountId, fitId))) notFound();
    const { view, choice } = await chosenView(accountId, await listCharacters(sql, accountId), new URLSearchParams({ pilot: field('pilot'), implants: field('implants') }));
    let esf: string;
    try {
      ({ esf } = await reading(accountId, () => readFit(text.data, view, { library: true })));
    } catch (problem) {
      return refuse(problem, {});
    }
    return askFrom(event, { text: field('text'), payer: field('payer') }, {
      pilotId: characterSchema.safeParse(choice.pilot).data ?? null, noSkills: choice.pilot === 'none', implants: choice.implants || null, fitId, esf, talk,
      // The workbench may show one that is gone. Then it is the standard.
      place: (await placesOf(sql, accountId)).find(({ id, refused }) => id === field('place') && !refused)?.id ?? null,
    });
  },

  /** Who pays, and the talk with the adviser that the workbench has open. Changes nothing. */
  async talk(event) {
    const { accountId } = requireSession(event);
    const sql = getDb();
    const id = fitIdSchema.safeParse((await event.request.formData()).get('talk'));
    const { talk, progress } = id.success ? await openTalk(sql, accountId, id.data) : { talk: [], progress: null };
    await refreshPayers(sql, accountId, null, 500);
    const last = talk.at(-1);
    return {
      advisor: await advisorOf(sql, accountId),
      count: talk.length,
      last: last ? { ...shownTurn(last), esf: last.esf, choice: choiceOf(last), cards: last.result?.cards ?? [] } : null,
      progress,
      ms: last ? agoOf(last) : 0,
    };
  },
} satisfies Actions;
