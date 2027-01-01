import { error, redirect, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { valueLines, type Values } from '../../../../lib/hangar/values.ts';
import { texts } from '../../../../lib/i18n.ts';
import { holdsNeeded, loadOf, type Load } from '../../../../lib/ships/rebuild.ts';
import { listCharacters } from '../../../../lib/server/auth/characters.ts';
import { requireSession } from '../../../../lib/server/auth/sessions.ts';
import { getDb } from '../../../../lib/server/db.ts';
import { readFit, type ReadFit } from '../../../../lib/server/fits/reader.ts';
import { sideOfFit } from '../../../../lib/server/fits/rebuild.ts';
import { explain, reading, refuse } from '../../../../lib/server/fits/requests.ts';
import { serverSde, shipNames } from '../../../../lib/server/fits/ships.ts';
import { createFit, deleteFit, getFit, MAX_REFITS, refitsOf, setRefit } from '../../../../lib/server/fits/store.ts';
import { valuesWith } from '../../../../lib/server/fits/values.ts';
import { fitIdSchema, notFound, parsed } from '../../../../lib/server/fits/view.ts';

const TEXTS = texts({
  de: { added: 'Der Fit ist jetzt ein Refit.', detached: 'Der Fit steht wieder für sich allein.' },
  en: { added: 'The fit is a refit now.', detached: 'The fit stands on its own again.' },
});
/** Each visit calculates up to eleven fits. */
const PAGES = { name: 'refits', max: 20, windowMs: 60_000 };

export const load = (async (event) => {
  const { accountId } = requireSession(event);
  const main = (await getFit(getDb(), accountId, parsed(fitIdSchema, event.params.id))) ?? notFound();
  const { main: above, refits, others } = await refitsOf(getDb(), accountId, main.id);
  // All of them are on the page of the fit they belong to.
  if (above) redirect(303, `/fits/${above.id}/refits`);
  const pilotId = (await listCharacters(getDb(), accountId))[0]!.id;
  const read: { id: string; name: string; values: Values | null; fit: ReadFit | null; problem: string | null }[] = [];
  try {
    await reading(accountId, async () => {
      for (const { id, name } of [main, ...refits]) {
        const stored = id === main.id ? main : await getFit(getDb(), accountId, id);
        if (!stored) continue;
        try {
          let fit: ReadFit | null = null;
          const values = await valuesWith(accountId, pilotId, async (view) => ({ fit: (fit = await readFit(stored.esf, view, { ammo: [] })), notes: '' }));
          read.push({ id, name, values, fit, problem: null });
        } catch (cause) {
          read.push({ id, name, values: null, fit: null, problem: explain(cause).message });
        }
      }
    }, PAGES);
  } catch (cause) {
    const { status, message } = explain(cause);
    error(status, message);
  }
  const sde = await serverSde();
  const loads = new Map<string, Load>(read.flatMap(({ id, fit }) => (fit ? [[id, loadOf(sideOfFit(fit), fit.sheet)]] : [])));
  const needed = holdsNeeded([...loads.values()], (type) => sde?.type(type)?.volume ?? 0);
  const rigs = (fit: ReadFit) => JSON.stringify([...sideOfFit(fit).fitted].filter(([, { rack }]) => rack === 'rig').map(([type, { quantity }]) => [type, quantity]).sort());
  const first = read[0]?.fit;
  return {
    hull: (await shipNames())(main.shipTypeId),
    shipTypeId: main.shipTypeId,
    others,
    isFull: refits.length >= MAX_REFITS,
    pilot: read.find(({ values }) => values)?.values?.pilot ?? null,
    /** Somebody who cannot read one of them is not told that everything fits. */
    isComplete: loads.size === read.length,
    /** The main one first. */
    fits: read.map(({ id, name, values, fit, problem }) => ({
      id, name, problem,
      lines: values && valueLines(values),
      hold: fit && { needed: needed[[...loads.keys()].indexOf(id)]!, room: fit.sheet.cargo.total },
      otherRigs: !!(fit && first) && rigs(fit) !== rigs(first),
    })),
  };
}) satisfies ServerLoad;

async function given(event: RequestEvent) {
  const { accountId } = requireSession(event);
  const main = (await getFit(getDb(), accountId, parsed(fitIdSchema, event.params.id))) ?? notFound();
  return { accountId, main, form: await event.request.formData() };
}

export const actions = {
  /** A copy of this fit as its refit, to go on with on the workbench. */
  async create(event) {
    const { accountId, main, form } = await given(event);
    const name = String(form.get('name') ?? '');
    let fitId: string;
    try {
      ({ fitId } = await createFit(getDb(), accountId, { esf: main.esf, name, shipTypeId: main.shipTypeId }, { origin: 'editor' }));
      let isRefit = false;
      try {
        isRefit = await setRefit(getDb(), accountId, fitId, main.id);
      } finally {
        // Nobody wanted a copy alone.
        if (!isRefit) await deleteFit(getDb(), accountId, fitId);
      }
      if (!isRefit) notFound();
    } catch (problem) {
      return refuse(problem, { name: name.slice(0, 1000) });
    }
    redirect(303, `/fits/${fitId}`);
  },

  async add(event) {
    const { accountId, main, form } = await given(event);
    try {
      if (!(await setRefit(getDb(), accountId, parsed(fitIdSchema, form.get('fit')), main.id))) notFound();
    } catch (problem) {
      return refuse(problem, {});
    }
    return { message: TEXTS.added };
  },

  /** The fit itself stays. */
  async detach(event) {
    const { accountId, main, form } = await given(event);
    const id = parsed(fitIdSchema, form.get('fit'));
    if (!(await refitsOf(getDb(), accountId, main.id)).refits.some((refit) => refit.id === id) || !(await setRefit(getDb(), accountId, id, null))) notFound();
    return { message: TEXTS.detached };
  },
} satisfies Actions;
