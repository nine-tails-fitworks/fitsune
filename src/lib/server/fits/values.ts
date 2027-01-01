// What the lists of ships and fits show of one of them before it is opened.
import { alphaText, TEXTS as BENCH } from '../../bench/texts.ts';
import { partsOfSheet, valueLines, type ShipFacts, type Values } from '../../hangar/values.ts';
import { texts } from '../../i18n.ts';
import { LEVELS } from '../../library/fly.ts';
import { UNNAMED } from '../../market/type-names.ts';
import { strongestRepair } from '../../sim/stats.ts';
import { getDb } from '../db.ts';
import type { ReadFit } from './reader.ts';
import { explain, reading } from './requests.ts';
import { serverSde } from './ships.ts';
import { viewOf, type View } from './view.ts';

const TEXTS = texts({
  de: {
    loaded: (charges: string) => `Mit Munition aus dem Frachtraum: ${charges}.`,
    empty: (weapons: string) => `Ohne Munition gerechnet: ${weapons}.`,
  },
  en: {
    loaded: (charges) => `With ammo from the cargo hold: ${charges}.`,
    empty: (weapons) => `Calculated without ammo: ${weapons}.`,
  },
});

/** Apart from the fits that are opened, so that looking around does not keep anybody from working. */
const VALUES = { name: 'values of ships', max: 60, windowMs: 60_000 };

/** Never throws for what a page can explain: the parts are worth showing without the values. `parts` as far as they are known before. */
export async function factsOf(accountId: string, facts: Pick<ShipFacts, 'hull' | 'name'> & { parts?: ShipFacts['parts'] }, work: () => Promise<Values & { sheet: ReadFit['sheet'] }>): Promise<ShipFacts> {
  try {
    const { pilot, lacks, notes, sheet, ...values } = await reading(accountId, work, VALUES);
    return { parts: partsOfSheet(sheet), ...facts, values: { lines: valueLines(values), pilot, lacks, notes }, problem: null };
  } catch (problem) {
    return { parts: [], ...facts, values: null, problem: explain(problem).message };
  }
}

/** With the skills and implants of an own character. `read` asks for `ammo`: a fit saved in the game has its ammunition in the cargo hold. */
export async function valuesWith(accountId: string, characterId: number, read: (view: View) => Promise<{ fit: ReadFit; notes: string }>): Promise<Values & { sheet: ReadFit['sheet'] }> {
  const { view, pilot } = await viewOf(getDb(), accountId, { pilot: String(characterId), implants: '' });
  const { fit: { stats, sheet, reach, loaded }, notes } = await read(view);
  const sde = await serverSde();
  const repair = strongestRepair(stats);
  const remote = (['shield', 'armor', 'hull'] as const).reduce((best, kind) => (stats.remote[kind] > stats.remote[best] ? kind : best));
  const empty = sheet.racks.flatMap(({ rack, slots }) => slots.flatMap(({ part }) => (rack === 'high' && part?.loadable && !part.charge ? [part.name] : [])));
  const { stable, stablePercent, lastsSeconds } = stats.capacitor;
  return {
    dps: stats.dps.total,
    alpha: alphaText(stats, sheet.withoutVolley.length > 0),
    ehp: stats.ehp,
    repair: { kind: repair, value: stats.repair[repair].effective },
    remote: { kind: remote, value: stats.remote[remote] },
    speed: stats.speed,
    align: stats.alignTime,
    capacitor: { stable, value: (stable ? stablePercent : lastsSeconds) ?? 0 },
    reach,
    pilot: pilot?.name ?? null,
    lacks: pilot ? stats.missingSkills.map(({ typeId, required }) => `${sde?.type(typeId)?.name ?? UNNAMED.type(typeId)} ${LEVELS[required]}`) : [],
    // What breaks the rules may have no slot on this hull.
    notes: [notes, loaded && TEXTS.loaded(loaded.charges.join(', ')), empty.length > 0 && TEXTS.empty([...new Set(empty)].join(', ')), sheet.violations.length > 0 && `${BENCH.edit.notFitting(sheet.violations).replace(/\.$/, '')}.`].filter(Boolean).join(' '),
    // The parts are shown as they are in the fit.
    sheet: { ...sheet, racks: sheet.racks.map((rack) => ({ ...rack, slots: rack.slots.map((slot) => (slot.part && loaded?.indexes.includes(slot.part.index) ? { ...slot, part: { ...slot.part, charge: null, chargeTypeId: null } } : slot)) })) },
  };
}
