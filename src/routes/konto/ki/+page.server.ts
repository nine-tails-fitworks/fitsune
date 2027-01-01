import { error, fail, isHttpError, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { MOST_SHARED_NANO, QUESTION_NANO } from '../../../lib/advisor/money.ts';
import { PROVIDER_IDS } from '../../../lib/advisor/explain.ts';
import { ADVISOR_TEXTS } from '../../../lib/advisor/texts.ts';
import { numberIn } from '../../../lib/bench/format.ts';
import { AiError } from '../../../lib/server/advisor/client.ts';
import { findTargets, givingOf, offersOf, othersFor, type Target } from '../../../lib/server/advisor/giving.ts';
import { dropKey, keySchema, keyState, saveKey } from '../../../lib/server/advisor/key.ts';
import { noticesOf, readNotices } from '../../../lib/server/advisor/notices.ts';
import { providerOf } from '../../../lib/server/advisor/providers.ts';
import { allowGiver, canShare, changeShare, grantShare, ownerAccount, refusedBy, refuseGiver, revokeShare, setShareLimit, shareSchema, type Giver } from '../../../lib/server/advisor/shares.ts';
import { isFresh, requireSession } from '../../../lib/server/auth/sessions.ts';
import { AI_URL, getConfig } from '../../../lib/server/config.ts';
import { getDb } from '../../../lib/server/db.ts';
import { EsiError } from '../../../lib/server/esi.ts';
import { explain } from '../../../lib/server/fits/requests.ts';
import { requireTake, type Rule } from '../../../lib/server/limits.ts';
import { isSure } from '../../../lib/server/sure.ts';
import { oneLine } from '../../../lib/sim/engine.ts';

/** So that nobody finds out here which of many stolen keys are good. */
const PER_KEY: Rule = { name: 'ai-key', max: 10, windowMs: 3_600_000 };
/** Each asks EVE, a search and a grant alike. */
const NAMES: Rule = { name: 'ai share names', max: 60, windowMs: 600_000 };
/** Each waits for the lock of all payments. */
const CHANGES: Rule = { name: 'ai share changes', max: 30, windowMs: 60_000 };

const nameSchema = z.string().max(200).transform((name) => oneLine(name).replace(/\s+/g, ' ')).pipe(z.string().min(1).max(100));
const usdSchema = z.string().max(20).transform(numberIn).pipe(z.number()).transform((usd) => Math.round(usd * 100) * 10_000_000).pipe(z.number().min(QUESTION_NANO).max(MOST_SHARED_NANO));
const perMonthSchema = z.string().max(20).transform(numberIn).pipe(shareSchema.shape.perMonth.unwrap());
const idSchema = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);

export const load = (async (event) => {
  const session = requireSession(event);
  const { accountId } = session;
  const sql = getDb();
  const isOwner = (await ownerAccount(sql)) === accountId;
  const key = await keyState(sql, accountId);
  const { ai } = getConfig();
  return {
    ...(await noticesOf(sql, accountId)),
    key: key && { ...key, canShare: canShare(key.provider, false) },
    own: await givingOf(sql, accountId, false),
    operator: isOwner ? { hasKey: ai.key !== null, provider: ai.provider, canShare: canShare(ai.provider, true), ...(await givingOf(sql, accountId, true)) } : null,
    offers: (await offersOf(sql, accountId)).filter(({ share }) => share !== null),
    refused: await refusedBy(sql, accountId),
    isFresh: await isFresh(sql, session),
    fake: ai.base.origin !== AI_URL,
  };
}) satisfies ServerLoad;

/** `at`: the form it is about, 'key', 'limit', 'search', 'shares' or the id of a share. The page says it there. */
type Said = { status?: number; message: string; at?: string; search?: { operator: boolean; found: Target[] }; /** What is asked about once more, and when that was. */ sure?: number };

/** The page stays, whatever goes wrong, and says so at the form that was sent. */
const action = (at: string | null, run: (event: RequestEvent, form: FormData) => Promise<Said>) => async (event: RequestEvent) => {
  const form = await event.request.formData();
  const { status = 200, ...said } = await run(event, form).catch((problem: unknown): Said => {
    if (problem instanceof EsiError) return explain(problem);
    if (isHttpError(problem)) return { status: problem.status, message: problem.body.message };
    throw problem;
  });
  const answer = { at: at ?? String(form.get('share')), by: form.get('by') === 'operator' ? 'operator' : 'own', ...said };
  return status < 400 ? answer : fail(status, answer);
};

export const actions = {
  read: readNotices,

  saveKey: action('key', async (event, form) => {
    const { accountId, characterId } = requireSession(event);
    const chosen = z.enum(PROVIDER_IDS).safeParse(form.get('provider'));
    if (!chosen.success) return { status: 400, message: ADVISOR_TEXTS.key.noProvider };
    const key = keySchema.safeParse(form.get('key'));
    const provider = key.success ? providerOf(key.data) : null;
    if (!key.success || !provider) return { status: 400, message: ADVISOR_TEXTS.key.unknown };
    // The player has to know who gets the key before it is sent.
    if (provider !== chosen.data) return { status: 400, message: ADVISOR_TEXTS.key.other(chosen.data, provider) };
    await requireFresh(event);
    requireTake(PER_KEY, accountId, event, ADVISOR_TEXTS.calls.keys);
    try {
      await saveKey(getDb(), accountId, key.data, characterId);
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      const { refused, dearer, silent } = ADVISOR_TEXTS.key;
      return { status: 400, message: (error.code === 'KEY' ? refused : error.code === 'PRICE' ? dearer : silent)(provider) };
    }
    return { message: ADVISOR_TEXTS.key.saved };
  }),

  dropKey: action('key', async (event, form) => {
    const { accountId, characterId } = requireSession(event);
    if (!(await keyState(getDb(), accountId))) return { message: ADVISOR_TEXTS.key.none };
    if (form.get('sure') === 'no') return { message: ADVISOR_TEXTS.key.kept };
    if (!isSure(form)) return { message: ADVISOR_TEXTS.key.sure((await givingOf(getDb(), accountId, false)).shares.length), sure: Date.now() };
    await dropKey(getDb(), accountId, characterId);
    return { message: ADVISOR_TEXTS.key.dropped };
  }),

  /** Only for the own key: the amount of the operator stands in the settings of the server. */
  limit: action('limit', async (event, form) => {
    const { accountId } = requireSession(event);
    const nano = usdSchema.safeParse(form.get('usd'));
    if (!nano.success) return { status: 400, message: ADVISOR_TEXTS.lowLimit };
    if (nano.data > (await givingOf(getDb(), accountId, false)).limit) await requireFresh(event);
    requireTake(CHANGES, accountId, event, ADVISOR_TEXTS.calls.changes);
    const result = await setShareLimit(getDb(), accountId, nano.data);
    if (result === 'NO_KEY') return { status: 409, message: ADVISOR_TEXTS.key.first };
    if (result === 'PROVIDER') return { status: 409, message: ADVISOR_TEXTS.sharing.refused.PROVIDER };
    return result === 'LOW' ? { status: 400, message: ADVISOR_TEXTS.lowLimit } : { message: ADVISOR_TEXTS.key.limitSaved };
  }),

  /** Shows what the name means in EVE. Shares nothing. */
  search: action('search', async (event, form) => {
    const { accountId, operator } = await giverOf(event, form);
    const name = nameSchema.safeParse(form.get('name'));
    if (!name.success) return { status: 400, message: ADVISOR_TEXTS.sharing.badName };
    requireTake(NAMES, accountId, event, ADVISOR_TEXTS.calls.searches);
    const found = await findTargets(getDb(), accountId, name.data);
    return { message: found.length === 0 ? ADVISOR_TEXTS.sharing.nothing(name.data) : ADVISOR_TEXTS.sharing.found(found), search: { operator, found } };
  }),

  grant: action('search', async (event, form) => {
    const giver = await giverOf(event, form);
    const wanted = z.object({ kind: shareSchema.shape.kind, id: idSchema, name: nameSchema }).safeParse(Object.fromEntries(form));
    if (!wanted.success) error(404, ADVISOR_TEXTS.sharing.unknown);
    const { kind, id, name } = wanted.data;
    const perMonth = perMonthSchema.safeParse(form.get('perMonth'));
    if (!perMonth.success) return { status: 400, message: ADVISOR_TEXTS.sharing.badNumber };
    await requireFresh(event);
    requireTake(CHANGES, giver.accountId, event, ADVISOR_TEXTS.calls.changes);
    requireTake(NAMES, giver.accountId, event, ADVISOR_TEXTS.calls.searches);
    // Once more, because the name is shown to others and must be the one of EVE.
    const found = await findTargets(getDb(), giver.accountId, name);
    const target = found.find((one) => one.kind === kind && one.id === id) ?? error(404, ADVISOR_TEXTS.sharing.nothing(name));
    if (target.problem) return { status: 409, message: `${target.name} ${ADVISOR_TEXTS.sharing.problems[target.problem]}` };
    const result = await grantShare(getDb(), giver, { kind, eveId: id, name: target.name, perMonth: perMonth.data });
    if (typeof result === 'object') return { message: ADVISOR_TEXTS.sharing.granted(target.name, perMonth.data) };
    if (result === 'GONE') error(404, ADVISOR_TEXTS.sharing.unknown);
    return { status: 409, message: ADVISOR_TEXTS.sharing.refused[result] };
  }),

  change: action(null, async (event, form) => {
    const giver = await giverOf(event, form);
    const { id, name, perMonth: before } = await shareIn(giver, form);
    const perMonth = perMonthSchema.safeParse(form.get('perMonth'));
    if (!perMonth.success) return { status: 400, message: ADVISOR_TEXTS.sharing.badNumber };
    if (perMonth.data > before) await requireFresh(event);
    requireTake(CHANGES, giver.accountId, event, ADVISOR_TEXTS.calls.changes);
    if ((await changeShare(getDb(), giver, id, perMonth.data)) === 'GONE') error(404, ADVISOR_TEXTS.sharing.unknown);
    return { message: ADVISOR_TEXTS.sharing.changed(name, perMonth.data) };
  }),

  revoke: action(null, async (event, form) => {
    const giver = await giverOf(event, form);
    const { id, kind, eveId, name, others } = await shareIn(giver, form);
    if (form.get('sure') === 'no') return { message: ADVISOR_TEXTS.sharing.kept(name) };
    if (!isSure(form)) return { message: ADVISOR_TEXTS.sharing.sure(name), sure: Date.now() };
    requireTake(CHANGES, giver.accountId, event, ADVISOR_TEXTS.calls.changes);
    if ((await revokeShare(getDb(), giver, id)) === 'GONE') error(404, ADVISOR_TEXTS.sharing.unknown);
    return { at: 'shares', message: ADVISOR_TEXTS.sharing.revoked(name, others === 0 ? [] : kind === 'character' ? await othersFor(getDb(), giver, eveId) : null) };
  }),

  /** Takes nothing more from whoever gives this share. */
  refuse: action('taking', async (event, form) => {
    const { accountId } = requireSession(event);
    requireTake(CHANGES, accountId, event, ADVISOR_TEXTS.calls.changes);
    const offer = (await offersOf(getDb(), accountId)).find(({ id, share }) => share !== null && id === form.get('share'));
    if (!offer || (await refuseGiver(getDb(), accountId, offer.id)) === 'GONE') error(404, ADVISOR_TEXTS.sharing.unknown);
    return { message: ADVISOR_TEXTS.taking.refused(ADVISOR_TEXTS.taking.giver(offer.share!)) };
  }),

  allow: action('taking', async (event, form) => {
    const { accountId } = requireSession(event);
    requireTake(CHANGES, accountId, event, ADVISOR_TEXTS.calls.changes);
    const id = z.uuid().safeParse(form.get('refusal'));
    if (!id.success || (await allowGiver(getDb(), accountId, id.data)) === 'GONE') error(404, ADVISOR_TEXTS.taking.unknown);
    return { message: ADVISOR_TEXTS.taking.allowed };
  }),
} satisfies Actions;

/** Before what lets somebody spend more money with a key. */
async function requireFresh(event: RequestEvent): Promise<void> {
  if (!(await isFresh(getDb(), requireSession(event)))) error(403, ADVISOR_TEXTS.stale);
}

/** Whose key it is about. That of the operator does not exist for anybody but the owner. */
async function giverOf(event: RequestEvent, form: FormData): Promise<Giver> {
  const { accountId, characterId } = requireSession(event);
  const operator = form.get('by') === 'operator';
  if (operator && (await ownerAccount(getDb())) !== accountId) error(404, ADVISOR_TEXTS.sharing.unknown);
  return { accountId, characterId, operator };
}

/** An open share of this giver, and how many others there are. Malformed, unknown and foreign ids are all the same. */
async function shareIn({ accountId, operator }: Giver, form: FormData) {
  const id = z.uuid().safeParse(form.get('share'));
  const { shares } = id.success ? await givingOf(getDb(), accountId, operator) : { shares: [] };
  const share = shares.find((one) => one.id === id.data) ?? error(404, ADVISOR_TEXTS.sharing.unknown);
  return { ...share, others: shares.length - 1 };
}
