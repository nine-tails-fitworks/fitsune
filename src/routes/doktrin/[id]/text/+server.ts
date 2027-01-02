import { error, text as plain, type RequestHandler } from '@sveltejs/kit';
import { doctrineParts, writeDoctrine, writeFit } from '../../../../lib/doctrine/text.ts';
import { texts } from '../../../../lib/i18n.ts';
import { writeMultibuy } from '../../../../lib/market/list-text.ts';
import { wanted } from '../../../../lib/market/parts.ts';
import { requireSession } from '../../../../lib/server/auth/sessions.ts';
import { doctrineFor, doctrineIdOf, readAll, unknownDoctrine } from '../../../../lib/server/doctrines/pages.ts';
import { explain } from '../../../../lib/server/fits/requests.ts';
import { shipNames } from '../../../../lib/server/fits/ships.ts';
import { requireTake } from '../../../../lib/server/limits.ts';

const TEXTS = texts({ de: { written: 'Texte' }, en: { written: 'texts' } });
const WRITTEN = { name: 'doctrine texts', max: 60, windowMs: 60_000 };

const text = (body: string) => plain(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } });

/** All fits as EFT, with `fit` only this one or this refit, with `abyss` also the values of mutated modules, with `einkauf` what has to be bought for all of them. */
export const GET: RequestHandler = async (event) => {
  const { accountId } = requireSession(event);
  const id = doctrineIdOf(event);
  requireTake(WRITTEN, accountId, event, TEXTS.written);
  const { searchParams } = event.url;
  const doctrine = await doctrineFor(accountId, id, searchParams.get('fassung'));
  const fits = doctrine.positions.flatMap((position) => position.fits);
  const fitId = searchParams.get('fit');
  const one = fitId === null ? null : fits.flatMap((fit) => [fit, ...fit.refits]).find((fit) => fit.id === fitId) ?? unknownDoctrine();
  try {
    const isRolled = searchParams.has('abyss');
    if (one) return text(writeFit(one, (await readAll(accountId, [one])).get(one.id)!, isRolled));
    if (!searchParams.has('einkauf')) return text(writeDoctrine(doctrine, await readAll(accountId, fits), isRolled));
    const read = await readAll(accountId, doctrine.positions.map((position) => position.fits[0]!));
    // The names of the game data for all types, not only for hulls.
    const nameOf = await shipNames();
    return text(writeMultibuy(wanted(doctrineParts(doctrine, read), searchParams.has('implantate')).map(({ type, quantity }) => ({ name: nameOf(type), quantity }))));
  } catch (problem) {
    const { status, message } = explain(problem);
    return error(status, message);
  }
};
