import { error, fail, redirect, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import type { Card } from '../../../lib/advisor/answer.ts';
import { ADVISOR_TEXTS } from '../../../lib/advisor/texts.ts';
import { MOST_SHIPS } from '../../../lib/fleet/fleet.ts';
import { askFrom } from '../../../lib/server/advisor/asking.ts';
import { plainCards, shownCards } from '../../../lib/server/advisor/cards.ts';
import { advisorOf, agoOf, agree, forgetTalk, getQuestion, getTalk, hashOf, openTalk, savedOf, shownTurn } from '../../../lib/server/advisor/questions.ts';
import { refreshPayers } from '../../../lib/server/advisor/shares.ts';
import { requireSession } from '../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../lib/server/db.ts';
import { readFit } from '../../../lib/server/fits/reader.ts';
import { reading, refuse } from '../../../lib/server/fits/requests.ts';
import { createFit } from '../../../lib/server/fits/store.ts';
import { choiceOf, viewOf } from '../../../lib/server/fits/view.ts';
import { placesOf } from '../../../lib/server/market/places.ts';
import { HUBS } from '../../../lib/market/places.ts';
import { oneLine } from '../../../lib/sim/engine.ts';

const idSchema = z.uuid();
const countSchema = z.coerce.number().int().min(1).max(MOST_SHIPS).catch(10);
// A comma parts the tags where they are changed.
const tagSchema = z.string().max(1000).transform((tag) => oneLine(tag.replaceAll(/,\s*/g, ' '))).refine((tag) => tag !== '' && [...tag].length <= 50);

export const load = (async (event) => {
  const { accountId } = requireSession(event);
  const sql = getDb();
  const id = idOf(event);
  const { talk, progress } = await openTalk(sql, accountId, id);
  const question = talk.at(-1) ?? unknown();
  /** The address of an earlier question opens it, with its values. */
  const opened = talk.find((one) => one.id === id && one !== question);
  const { place: chosen, result } = question;
  const choice = choiceOf(question);
  const places = await placesOf(sql, accountId);
  // One that is gone leaves the standard, which is always there.
  const place = places.find((one) => one.id === chosen) ?? places[0]!;
  const { view, pilot } = await viewOf(sql, accountId, choice);
  const count = countSchema.parse(event.url.searchParams.get('anzahl') ?? undefined);
  const saved = await savedOf(sql, accountId, talk.map((one) => one.id));
  const [newest, old] = [result?.cards ?? [], opened?.result?.cards ?? []];
  // Together, so that they count as one fit. All questions of a talk have the same pilot and place.
  const { cards, ...values } = await shownCards(sql, accountId, [...newest, ...old], { view, place: place.id, count });
  // Not longer for a page: the next one has what comes later.
  await refreshPayers(sql, accountId, null, 500);
  return {
    id,
    question: { ...shownTurn(question), place: place.name, pilot: question.pilot, noSkills: question.noSkills, isDraft: question.esf !== null, fitId: question.fitId, fit: question.fit },
    /** The newest first. */
    earlier: talk.slice(0, -1).reverse().map((one) => ({
      ...shownTurn(one), isOpen: one === opened, cards: one === opened ? cards.slice(newest.length) : plainCards(one.result?.cards ?? []), saved: saved.get(one.id) ?? {},
    })),
    advisor: await advisorOf(sql, accountId),
    /** Where the prices of a follow-up are from. */
    next: usable(places, chosen)?.name ?? places[0]!.name,
    progress,
    ms: agoOf(question),
    skills: pilot !== null,
    count,
    /** As everybody calls a trade hub. */
    market: HUBS.find(({ id }) => `station:${id}` === place.id)?.system ?? place.name,
    /** The page of a saved fit begins with the same skills and implants. */
    open: pilot || choice.pilot === 'none' || choice.implants ? `?${new URLSearchParams({ pilot: choice.pilot, implants: choice.implants || (pilot ? 'pilot' : '') })}` : '',
    ...values,
    cards: cards.slice(0, newest.length),
    saved: saved.get(question.id) ?? {},
  };
}) satisfies ServerLoad;

export const actions = {
  consent: agree,

  /** Goes on with the talk, with the pilot, the place and the fit it is about. */
  async ask(event) {
    const { accountId } = requireSession(event);
    const sql = getDb();
    const id = idOf(event);
    const { place, pilotId, noSkills, implants, fitId, esf } = (await getTalk(sql, accountId, id)).at(-1) ?? unknown();
    const form = await event.request.formData();
    const asked = { text: String(form.get('text') ?? ''), payer: String(form.get('payer') ?? '') };
    return askFrom(event, asked, { pilotId, noSkills, implants, fitId, esf, place: usable(await placesOf(sql, accountId), place)?.id ?? null, talk: id });
  },

  async save(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const { id, question } = await ownQuestion(event, accountId, form);
    const ref = form.get('ref');
    const card = question.result?.cards.find((one) => one.ref === ref);
    if (!card) error(404, ADVISOR_TEXTS.noProposal);
    try {
      await keep(accountId, id, [card], []);
    } catch (problem) {
      return refuse(problem, {});
    }
    return { message: ADVISOR_TEXTS.saved };
  },

  async saveAll(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const { id, question } = await ownQuestion(event, accountId, form);
    const tag = tagSchema.safeParse(form.get('tag'));
    if (!tag.success) return fail(400, { message: ADVISOR_TEXTS.noTag });
    try {
      await keep(accountId, id, question.result?.cards ?? [], [tag.data]);
    } catch (problem) {
      return refuse(problem, {});
    }
    return { message: ADVISOR_TEXTS.savedAll(tag.data), tag: tag.data };
  },

  async forget(event) {
    const { accountId } = requireSession(event);
    if (!(await forgetTalk(getDb(), accountId, idOf(event)))) unknown();
    redirect(303, '/berater');
  },
} satisfies Actions;

/** Puts proposals into the own fits, each only once. */
async function keep(accountId: string, id: string, cards: Card[], tags: string[]): Promise<void> {
  const fits = await reading(accountId, async () => {
    const read = [];
    for (const card of cards) read.push({ card, fit: await readFit(card.esf, undefined, { library: true }) });
    return read;
  });
  for (const { card, fit } of fits) {
    await createFit(getDb(), accountId, fit, { origin: 'advisor', originHash: hashOf(id, card.ref), note: ADVISOR_TEXTS.note(card.role, card.reason), tags });
  }
}

/** The trade place that was chosen, if prices still come from there. */
const usable = (places: Awaited<ReturnType<typeof placesOf>>, chosen: string | null) => places.find(({ id, refused }) => id === chosen && !refused);

function idOf({ params }: Pick<RequestEvent, 'params'>): string {
  const id = idSchema.safeParse(params.id);
  return id.success ? id.data : unknown();
}

/** The one a form names, which can be any of the talk, or the one of the address. */
async function ownQuestion(event: Pick<RequestEvent, 'params'>, accountId: string, form: FormData) {
  const id = form.has('question') ? idOf({ params: { id: String(form.get('question')) } }) : idOf(event);
  const question = await getQuestion(getDb(), accountId, id);
  return question ? { id, question } : unknown();
}

function unknown(): never {
  error(404, ADVISOR_TEXTS.noQuestion);
}
