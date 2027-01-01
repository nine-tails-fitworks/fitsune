// What the hangar tells about a single ship in a few words: its values and its parts.
import { number, percent, tidy } from '../bench/format.ts';
import { TEXTS as BENCH } from '../bench/texts.ts';
import { texts } from '../i18n.ts';
import type { Rack } from '../bench/edit.ts';
import type { Sheet } from '../bench/sheet.ts';
import type { FitStats } from '../sim/stats.ts';

const TEXTS = texts({
  de: {
    remote: { shield: 'Schild', armor: 'Panzer', hull: 'Hülle' },
    labels: { repair: 'Reparatur', remote: 'Fernreparatur', speed: 'Tempo', align: 'Ausrichten', reach: 'Reichweite' },
    fighters: 'Fighter',
  },
  en: {
    remote: { shield: 'Shield', armor: 'Armor', hull: 'Hull' },
    labels: { repair: 'Repair', remote: 'Remote repair', speed: 'Speed', align: 'Align', reach: 'Range' },
    fighters: 'Fighters',
  },
});

export type Values = {
  dps: number;
  alpha: string;
  ehp: number;
  repair: { kind: keyof FitStats['repair']; value: number };
  /** The strongest one for others, in HP per second. */
  remote: { kind: keyof FitStats['remote']; value: number };
  speed: number;
  /** In seconds. */
  align: number;
  /** In percent when it is stable, else the seconds until it is empty. */
  capacitor: { stable: boolean; value: number };
  /** How far its weapons shoot, in metres. */
  reach: number;
  /** Whose skills and implants count, null for all skills at V. */
  pilot: string | null;
  lacks: string[];
  notes: string;
};
/** The answer about a ship or a fit. */
export type ShipFacts = {
  hull: string;
  name: string | null;
  /** Empty also when a fit cannot be read. */
  parts: Parts;
  /** Null with a `problem`. */
  values: ({ lines: ReturnType<typeof valueLines> } & Pick<Values, 'pilot' | 'lacks' | 'notes'>) | null;
  problem: string | null;
};
export type Parts = { title: string; parts: string[] }[];

/** For the page, which so needs none of the texts of the workbench. Whatever would be shown as 0 is left out: a freighter has no DPS. */
export function valueLines({ dps, alpha, ehp, repair, remote, speed, align, capacitor, reach }: Omit<Values, 'pilot' | 'lacks' | 'notes'>): { label: string; value: string; more?: string }[] {
  const { core } = BENCH;
  const { labels } = TEXTS;
  return [
    dps >= 0.05 && { label: 'DPS', value: number(dps, 1), more: alpha.replace(/^· /, '') },
    { label: 'EHP', value: number(ehp) },
    repair.value >= 0.05 && { label: labels.repair, value: `${number(repair.value, 1)} EHP/s`, more: core.repair[repair.kind] },
    remote.value >= 0.05 && { label: labels.remote, value: `${number(remote.value, 1)} HP/s`, more: TEXTS.remote[remote.kind] },
    speed >= 0.5 && { label: labels.speed, value: `${number(speed)} m/s` },
    align > 0 && { label: labels.align, value: `${number(align, 1)} s` },
    { label: 'Capacitor', value: capacitor.stable ? percent(capacitor.value / 100, 1) : `${number(capacitor.value)} s`, more: capacitor.stable ? core.stable : core.empty },
    reach > 0 && { label: labels.reach, value: `${tidy(reach / 1000)} km` },
  ].filter((line) => typeof line === 'object');
}

const PLACES: [flag: RegExp, title: () => string][] = [
  ...Object.entries({ high: 'Hi', medium: 'Med', low: 'Lo', rig: 'Rig', subsystem: 'SubSystem' } satisfies Partial<Record<Rack, string>>)
    .map(([rack, flag]): [RegExp, () => string] => [new RegExp(`^${flag}Slot\\d$`), () => BENCH.board.racks[rack as Rack]]),
  [/^DroneBay$/, () => BENCH.board.holds.drone_bay],
  [/^Fighter/, () => TEXTS.fighters],
];

type Piece = { title: string; name: string; charge?: string | null; quantity: number };
/** The same ones together, with the ammunition that is loaded. */
const together = (pieces: Piece[]): Parts =>
  [...Map.groupBy(pieces, ({ title }) => title)].map(([title, here]) => {
    const counts = new Map<string, number>();
    for (const { name, charge, quantity } of here) {
      const text = charge ? `${name}, ${charge}` : name;
      counts.set(text, (counts.get(text) ?? 0) + quantity);
    }
    return { title, parts: [...counts].map(([name, count]) => (count > 1 ? `${number(count)} × ${name}` : name)) };
  });

/** Of a ship as EVE lists it, also when it cannot be calculated. */
export function ownParts(content: { flag: string; type: number; quantity: number }[], nameOf: (type: number) => string, isCharge: (type: number) => boolean): Parts {
  return together(PLACES.flatMap(([flag, titleOf]) => {
    const title = titleOf();
    const here = content.filter((one) => flag.test(one.flag));
    if (flag.test('DroneBay') || flag.test('Fighter')) return here.map(({ type, quantity }) => ({ title, name: nameOf(type), quantity }));
    const loads = new Map(here.flatMap((one) => (isCharge(one.type) ? [[one.flag, nameOf(one.type)] as const] : [])));
    return here.flatMap((one) => (isCharge(one.type) ? [] : [{ title, name: nameOf(one.type), charge: loads.get(one.flag), quantity: one.quantity }]));
  }));
}

/** Of a fit that was read. */
export const partsOfSheet = ({ racks, holds }: Pick<Sheet, 'racks' | 'holds'>): Parts =>
  together([
    ...racks.flatMap(({ rack, slots }) => slots.flatMap(({ part }) => (part ? [{ title: rack === 'fighter_tube' ? TEXTS.fighters : BENCH.board.racks[rack], ...part }] : []))),
    ...holds.flatMap(({ place, parts }) => (place === 'drone_bay' || place === 'fighter_bay' ? parts.map((part) => ({ title: place === 'drone_bay' ? BENCH.board.holds[place] : TEXTS.fighters, ...part })) : [])),
  ]);
