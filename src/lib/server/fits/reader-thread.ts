// The thread behind reader.ts. Node runs this file directly, so no $app, $env or #lib in here.
import { parentPort, workerData } from 'node:worker_threads';
import { initEngineFromFiles } from '../../sim/engine.node.ts';
import {
  calculateFit,
  exportEsf,
  exportEsiFitting,
  FitImportError,
  importFit,
  importKnown,
  outdatedPart,
  withImplants,
  withStatesAnew,
  type Fit,
} from '../../sim/engine.ts';
import { exportEft, exportRolledEft } from '../../sim/export.ts';
import { losses } from '../../sim/losses.ts';
import { allSkills } from '../../sim/skills.ts';
import { statsFrom } from '../../sim/stats.ts';
import { reachOf } from '../../sim/target.ts';
import { partsOf } from '../../market/parts.ts';
import { loadBest } from '../../bench/loaded.ts';
import { sheetOf } from '../../bench/sheet.ts';
import { factsOf } from '../../library/facts.ts';
import { readLocaleFrom, type Locale } from '../../i18n.ts';
import { UNNAMED } from '../../market/type-names.ts';
import { withChanges } from '../../advisor/changes.ts';
import type { Answer, ReadFit, Request, Roll } from './reader.ts';

const { build, sde } = initEngineFromFiles(workerData as string);
const all5 = allSkills(sde, 5);
/** Of whoever asked for the fit that is read now: some words about its parts are made here. */
let language: Locale = 'de';
readLocaleFrom(() => language);

parentPort!.on('message', (request: Request & { language: Locale }) => {
  let answer: Answer;
  language = request.language;
  try {
    answer = { fit: read(request) };
  } catch (error) {
    // Anything else may have broken the engine: it ends this thread, and the next fit gets a new one.
    if (!(error instanceof FitImportError)) throw error;
    // An error loses its class and its own fields on the way.
    answer = { refused: { code: error.code, message: error.message, typeName: error.typeName } };
  }
  parentPort!.postMessage(answer);
});
parentPort!.postMessage('ready');

/** Each roll goes to one part of its type that has none yet, and out of a stack of drones to one of them. */
function withRolls(fit: Fit, rolls: Roll[]): Fit {
  let { items } = fit;
  for (const { type, mutation } of rolls) {
    const index = items.findIndex((item) => item.type_id === type && item.slot.type !== 'cargo' && !item.mutation);
    if (index < 0) continue;
    const item = items[index]!;
    const left = (item.quantity ?? 1) - 1;
    items = items.toSpliced(index, 1, { ...item, quantity: 1, mutation }, ...(left > 0 ? [{ ...item, quantity: left }] : []));
  }
  return { ...fit, items };
}

function read({ text, view, pasted, library, statesAnew, changes, rolls, ammo }: Request): ReadFit {
  const { fit: read, missing } = pasted ? importKnown(text, all5, sde) : { ...importFit(text, all5), missing: [] };
  const plain = statesAnew ? withStatesAnew(read, sde) : read;
  const imported = rolls ? withRolls(plain, rolls) : plain;
  const given = changes ? withChanges(imported, changes, sde) : imported;
  // JSON brings ids, and the engine accepts any number.
  const ids = given.items.flatMap(({ type_id, charge }) => [type_id, ...(charge ? [charge.type_id] : [])]);
  const unknown = [given.ship.type_id, ...ids].find((id) => !sde.type(id));
  if (unknown !== undefined) {
    throw new FitImportError('UNKNOWN_TYPE', `Unknown item: ${unknown}`, { typeName: String(unknown) });
  }
  const outdated = outdatedPart(given, sde);
  if (outdated) throw outdated;
  // The library has no names of its own.
  const name = (!library && given.name) || sde.type(given.ship.type_id)?.name || 'Fit';
  const esf = exportEsf({ ...given, name });
  // Everything below comes from the text that gets stored, so nobody sees values of a fit that is not there later.
  const { fit } = importFit(esf, all5, !view || view.skills === 'all5' ? all5 : view.skills);
  if (losses(given, fit).length > 0) {
    throw new FitImportError('NOT_A_FIT', 'some parts do not fit into their slots and would get lost');
  }
  const implants = view?.implants ?? 'fit';
  const flown = implants === 'fit' ? fit : withImplants(fit, implants === 'none' ? [] : implants, sde);
  const best = ammo && loadBest(flown, sde, [...ammo, ...fit.items.flatMap(({ slot, type_id }) => (slot.type === 'cargo' ? [type_id] : []))]);
  const shown = best?.fit ?? flown;
  const calc = calculateFit(shown, { validate: true });
  const stats = statsFrom(shown, calc);
  const eft = exportEft(fit);
  const esi = exportEsiFitting(fit);
  return {
    esf,
    eft,
    eftRolled: exportRolledEft(fit),
    name,
    shipTypeId: fit.ship.type_id,
    build,
    stats,
    reach: Math.min(reachOf(shown, calc), stats.targeting.range),
    sheet: sheetOf(shown, calc, sde, stats),
    implants: fit.items.flatMap(({ slot, type_id }) => (slot.type === 'implant' ? [sde.type(type_id)?.name ?? UNNAMED.type(type_id)] : [])),
    // As a paste reads it. Both of these take half of the time, and the library reads thousands of fits a day.
    losesInEft: library ? [] : losses(fit, importKnown(eft, all5, sde).fit),
    esi,
    parts: partsOf(fit, calc, sde),
    losesInGame: library ? [] : losses(fit, importKnown(JSON.stringify(esi), all5, sde).fit),
    missing,
    ...(best && { loaded: { indexes: best.indexes, charges: best.charges } }),
    ...(library && { library: factsOf(shown, calc, stats, sde) }),
  };
}
