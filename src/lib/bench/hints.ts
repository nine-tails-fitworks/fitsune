import { texts } from '../i18n.ts';
import type { FitStats } from '../sim/stats.ts';
import type { LimitKey } from './implants.ts';
import type { Sheet } from './sheet.ts';
import type { SlotKind } from '../sim/engine.ts';
import { lowered } from './format.ts';
import { atLeast, kindText, TEXTS } from './texts.ts';

/** `switchOn`: the module a button can switch on. `fill`: a button can look for what takes the place of missing parts. `over`: the limit a button shows implants for. */
export type Hint = { key: string; text: string; switchOn?: number; fill?: true; over?: LimitKey };

const MOST = 3;
/** So long is the name of nearly every module. The room for a hint is made for this. */
const MAX_NAME = 30;
/** Not in TEXTS: the first visit of the workbench has no hints yet. */
export const HINT_TEXTS = texts({
  de: {
    label: 'Hinweise der Füchsin',
    off: 'Hinweise ausschalten',
    on: 'Hinweise einschalten',
    implants: 'Implantate zeigen',
    mayRun: (name: string, place: string) => `${name} in ${place} läuft nicht, dürfte jetzt aber.`,
    /** Parts that are not on the market. */
    missing: (count: number, place: string) => `${count === 1 ? '1 Teil fehlt' : `${count} Teile fehlen`} in ${place}.`,
    next: (at: number, count: number) => `Weiter (${at} von ${count})`,
    cpu: (missing: number) => `Dir fehlen ${atLeast(missing)} tf CPU.`,
    powergrid: (missing: number) => `Dir fehlen ${atLeast(missing)} MW Powergrid.`,
    calibration: (missing: number) => `Dir fehlen ${atLeast(missing)} Punkte Kalibrierung.`,
    slots: (slot: SlotKind, tooMany: number) => `${kindText(slot)}: ${tooMany} ${tooMany === 1 ? 'Modul' : 'Module'} zu viel.`,
    bandwidth: (missing: number) => `Für die gestarteten Drohnen fehlen ${atLeast(missing)} Mbit/s Bandbreite.`,
    droneBay: (missing: number) => `Für die Drohnen fehlen ${atLeast(missing)} m³ Drohnenhangar.`,
    skills: (count: number) =>
      count === 1
        ? 'Für diesen Fit fehlt 1 Skill. Welcher, steht unter „Fehlende Skills“.'
        : `Für diesen Fit fehlen ${count} Skills. Welche, steht unter „Fehlende Skills“.`,
  },
  en: {
    label: 'Hints from the fox',
    off: 'Turn hints off',
    on: 'Turn hints on',
    implants: 'Show implants',
    mayRun: (name, place) => `${name} in ${lowered(place)} is not running, but now it could.`,
    missing: (count, place) => `${count === 1 ? '1 part is' : `${count} parts are`} missing in ${place}.`,
    next: (at, count) => `Next (${at} of ${count})`,
    cpu: (missing) => `You are ${atLeast(missing)} tf CPU short.`,
    powergrid: (missing) => `You are ${atLeast(missing)} MW powergrid short.`,
    calibration: (missing) => `You are ${atLeast(missing)} points of calibration short.`,
    slots: (slot, tooMany) => `${kindText(slot)}: ${tooMany} ${tooMany === 1 ? 'module' : 'modules'} too many.`,
    bandwidth: (missing) => `The launched drones need ${atLeast(missing)} Mbit/s more bandwidth.`,
    droneBay: (missing) => `The drones need ${atLeast(missing)} m³ more drone bay.`,
    skills: (count) =>
      count === 1
        ? 'This fit needs 1 skill you lack. You find it under “Missing skills”.'
        : `This fit needs ${count} skills you lack. You find them under “Missing skills”.`,
  },
});

/** What the fox says about the fit, the most important first. */
export function hints({ stats, mayRun, gaps }: { stats: FitStats; mayRun?: Sheet['mayRun']; /** Parts that cannot be had at the chosen place. */ gaps?: { count: number; place: string } }): Hint[] {
  const missing = (resource: string): number | null => {
    const rule = stats.violations.map(({ rule }) => rule).find((rule) => rule.type === 'resource' && rule.resource === resource);
    return rule?.type === 'resource' ? rule.used - rule.available : null;
  };
  const [cpu, powergrid, calibration, bandwidth, droneBay] = ['cpu', 'powergrid', 'calibration', 'drone_bandwidth', 'drone_bay'].map(missing);
  // The hardpoints come after the slots, and one hint about the same modules is enough.
  const slots = stats.violations.map(({ rule }) => rule).find((rule) => rule.type === 'slots');
  const skills = stats.missingSkills.length;
  return [
    cpu != null && { key: 'cpu', text: HINT_TEXTS.cpu(cpu), over: 'cpu' as const },
    powergrid != null && { key: 'powergrid', text: HINT_TEXTS.powergrid(powergrid), over: 'powergrid' as const },
    calibration != null && { key: 'calibration', text: HINT_TEXTS.calibration(calibration) },
    slots?.type === 'slots' && { key: 'slots', text: HINT_TEXTS.slots(slots.slot, slots.used - slots.available) },
    bandwidth != null && { key: 'bandwidth', text: HINT_TEXTS.bandwidth(bandwidth) },
    droneBay != null && { key: 'droneBay', text: HINT_TEXTS.droneBay(droneBay) },
    mayRun && { key: 'mayRun', text: HINT_TEXTS.mayRun(cut(mayRun.name, MAX_NAME), `${TEXTS.board.slots[mayRun.rack]} ${mayRun.number}`), switchOn: mayRun.index },
    gaps && gaps.count > 0 && { key: 'missing', text: HINT_TEXTS.missing(gaps.count, cut(gaps.place, MAX_NAME)), fill: true as const },
    skills > 0 && { key: 'skills', text: HINT_TEXTS.skills(skills) },
  ]
    .filter((hint) => !!hint)
    .slice(0, MOST);
}

function cut(name: string, most: number): string {
  const letters = [...name];
  return letters.length > most ? `${letters.slice(0, most - 1).join('')}…` : name;
}
