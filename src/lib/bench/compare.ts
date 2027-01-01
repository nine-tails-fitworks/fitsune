// How two fits differ. Apart from loaded.ts, because the first visit of the workbench does not need it.
import { strongestRepair, type Damage, type FitStats } from '../sim/stats.ts';
import { number, percentSign } from './format.ts';
import type { Sheet } from './sheet.ts';
import { capacitorText, DAMAGE, freeText, TEXTS, UNITS, volleyText } from './texts.ts';

const groups = () => ({ core: TEXTS.core.label, fitting: TEXTS.compare.fitting, ...TEXTS.values.groups });
type Group = keyof ReturnType<typeof groups>;
/** In the unit and with the digits that are shown. `good` is null where more is neither better nor worse. */
type Stat = { key: string; group: Group; label: () => string; of: (stats: FitStats) => number; digits: number; unit: string; good: 'more' | 'less' | null };

/** Stands for the unit of calibration, which has another word in each language. */
const POINTS = 'points';
const TYPES = Object.keys(DAMAGE) as (keyof Damage)[];
const stat = (group: Group, key: string, label: Stat['label'], of: Stat['of'], digits: number, unit: string, good: Stat['good'] = 'more'): Stat => ({
  key, group, label, of, digits, unit, good,
});
const byType = (key: 'dps' | 'volley', label: Stat['label'], digits: number, unit: string) =>
  TYPES.map((type) => stat('damage', `${key}.${type}`, () => `${label()}, ${DAMAGE[type]}`, (s) => s[key].byType[type], digits, unit, null));
const labelOf = (row: Exclude<keyof typeof TEXTS.values.rows, 'remote'>) => () => TEXTS.values.rows[row];

/** With the names of AllValues.svelte. */
const STATS: Stat[] = [
  stat('core', 'dps', () => 'DPS', (s) => s.dps.total, 1, 'DPS'),
  stat('core', 'ehp', () => 'EHP', (s) => s.ehp, 0, 'EHP'),
  stat('core', 'repair', () => TEXTS.values.noteOf.repair, (s) => s.repair[strongestRepair(s)].effective, 1, 'EHP/s'),
  // Compared by its own rules.
  stat('core', 'capacitor', () => 'Capacitor', (s) => (s.capacitor.stable ? s.capacitor.stablePercent : s.capacitor.lastsSeconds) ?? 0, 0, 's'),
  ...(['cpu', 'powergrid', 'calibration'] as const).map((resource) =>
    stat('fitting', `free.${resource}`, () => TEXTS.board.resources[resource], ({ resources: { [resource]: load } }) => load.total - load.used, 1, resource === 'calibration' ? POINTS : UNITS[resource]),
  ),
  ...(['shield', 'armor', 'hull'] as const).flatMap((layer) => {
    const name = () => TEXTS.target.layers[layer];
    return [
      stat('resist', `${layer}.ehp`, () => `${name()}, EHP`, (s) => s[layer].ehp, 0, 'EHP'),
      stat('resist', `${layer}.hp`, () => `${name()}, HP`, (s) => s[layer].hp, 0, 'HP'),
      ...TYPES.map((type) => stat('resist', `${layer}.${type}`, () => `${name()}, ${DAMAGE[type]}`, (s) => s[layer].resist[type] * 100, 1, '%')),
    ];
  }),
  stat('damage', 'dps.withReload', labelOf('withReload'), (s) => s.dps.withReload, 1, 'DPS'),
  stat('damage', 'dps.drones', labelOf('drones'), (s) => s.dps.drones, 1, 'DPS'),
  stat('damage', 'volley', labelOf('volley'), (s) => s.volley.total, 0, 'HP'),
  ...byType('dps', () => 'DPS', 1, 'DPS'),
  stat('damage', 'dps.untyped', () => TEXTS.compare.untypedDps, (s) => s.dps.untyped, 1, 'DPS', null),
  ...byType('volley', labelOf('volley'), 0, 'HP'),
  ...(['shieldPassive', 'shieldBoost', 'armor', 'hull'] as const).map((kind) =>
    stat('repair', `repair.${kind}`, labelOf(kind), (s) => s.repair[kind].effective, 1, 'EHP/s'),
  ),
  stat('capacitor', 'capacitor.capacity', labelOf('capacity'), (s) => s.capacitor.capacity, 0, 'GJ'),
  stat('capacitor', 'capacitor.peakDelta', labelOf('peakDelta'), (s) => s.capacitor.peakDelta, 1, 'GJ/s'),
  stat('movement', 'speed', labelOf('speed'), (s) => s.speed, 0, 'm/s'),
  stat('movement', 'alignTime', labelOf('alignTime'), (s) => s.alignTime, 1, 's', 'less'),
  stat('movement', 'signature', labelOf('signature'), (s) => s.signature, 0, 'm', 'less'),
  stat('targeting', 'targeting.range', labelOf('range'), (s) => s.targeting.range / 1000, 1, 'km'),
  stat('targeting', 'targeting.scanResolution', labelOf('scanResolution'), (s) => s.targeting.scanResolution, 0, 'mm'),
  stat('targeting', 'targeting.maxTargets', labelOf('maxTargets'), (s) => s.targeting.maxTargets, 0, ''),
];
const isVolley = ({ key }: Stat) => key.startsWith('volley');
/** Only in the list when one of the fits has some of it. */
const isPart = ({ key }: Stat) => /\.(em|thermal|kinetic|explosive|untyped)$/.test(key) && /^(dps|volley)/.test(key);

export type StatRow = { key: string; a: number; b: number; better: 'a' | 'b' | 'same' | 'neither' };

/**
 * The four core values first. What nobody can see at the digits shown is the same. `capacitor` is in percent when it is
 * stable and in seconds when it is not.
 */
export function compareStats(a: FitStats, b: FitStats): StatRow[] {
  return STATS.map((stat) => {
    const row = { key: stat.key, a: stat.of(a), b: stat.of(b) };
    if (stat.key === 'capacitor' && a.capacitor.stable !== b.capacitor.stable) return { ...row, better: a.capacitor.stable ? 'a' : 'b' };
    // What a module repairs only while it runs is not to be weighed against what the shield always does.
    if (stat.key === 'repair' && strongestRepair(a) !== strongestRepair(b)) return { ...row, better: 'neither' };
    const digits = digitsOf(stat, a);
    // 20,45 can show as 20,4 or 20,5: the last digit of a sum hangs on its order.
    if (Math.abs(row.a - row.b) < 1e-6 || number(row.a, digits) === number(row.b, digits)) return { ...row, better: 'same' };
    if (stat.good === null) return { ...row, better: 'neither' };
    return { ...row, better: row.a > row.b === (stat.good === 'more') ? 'a' : 'b' };
  });
}

const digitsOf = ({ key, digits }: Stat, { capacitor }: FitStats) => (key === 'capacitor' && capacitor.stable ? 1 : digits);

/** What is known about a fit that could be read. `implants` are the names of those stored in it, `sheet` has those that count. */
export type Shown = { stats: FitStats; sheet: Sheet; implants: string[] };
export type ShownRow = { key: string; label: string; a: string; b: string; difference: string; better: StatRow['better'] | null };

/** The values of both in words. Null is a fit that could not be read, and then there is nothing to compare. */
export function compareFits(a: Shown | null, b: Shown | null): { group: Group; title: string; rows: ShownRow[] }[] {
  if (!a && !b) return [];
  const compared = a && b && new Map(compareStats(a.stats, b.stats).map((row) => [row.key, row]));
  const rows = STATS.filter((stat) => !isPart(stat) || [a, b].some((fit) => fit && number(stat.of(fit.stats), stat.digits) !== number(0, stat.digits)));
  return (Object.entries(groups()) as [Group, string][]).map(([group, title]) => ({
    group,
    title,
    rows: rows.filter((stat) => stat.group === group).map((stat) => {
      const { key } = stat;
      const shown = { key, label: stat.label(), a: valueText(stat, a), b: valueText(stat, b) };
      if (!compared) return { ...shown, difference: '–', better: null };
      if (isVolley(stat) && [a, b].some((fit) => fit!.sheet.withoutVolley.length > 0)) {
        return { ...shown, difference: TEXTS.compare.notComparable, better: 'neither' };
      }
      const row = compared.get(key)!;
      return { ...shown, difference: differenceText(stat, row, a!.stats, b!.stats), better: row.better };
    }),
  }));
}

function valueText(stat: Stat, fit: Shown | null): string {
  if (!fit) return '–';
  const { stats, sheet } = fit;
  const value = stat.of(stats);
  if (stat.key === 'capacitor') return capacitorText(stats.capacitor);
  if (stat.key === 'repair') return `${number(value, 1)} EHP/s, ${TEXTS.core.repair[strongestRepair(stats)]}`;
  if (stat.group === 'fitting') {
    const resource = stat.key.slice('free.'.length) as 'cpu' | 'powergrid' | 'calibration';
    return freeText(stats.resources[resource], UNITS[resource]);
  }
  if (isVolley(stat)) return volleyText({ volley: { ...stats.volley, total: value } }, sheet.withoutVolley.length > 0);
  return number(value, stat.digits) + (stat.unit === '%' ? percentSign() : stat.unit && ` ${stat.unit}`);
}

function differenceText(stat: Stat, row: StatRow, a: FitStats, b: FitStats): string {
  const { value, word } = differenceOf(stat, row, a, b);
  return value ? `${value}, ${word}` : word;
}

/** The number with its unit, empty when there is none to say, and what to think of it. */
function differenceOf(stat: Stat, { a, b, better }: StatRow, statsA: FitStats, statsB: FitStats): { value: string; word: string } {
  const texts = TEXTS.compare;
  if (better === 'same') return { value: '', word: texts.same };
  if (stat.key === 'repair' && better === 'neither') return { value: '', word: texts.otherKind };
  const word = better === 'neither' ? (b > a ? texts.more : texts.less) : better === 'b' ? texts.better : texts.worse;
  const isCapacitor = stat.key === 'capacitor';
  if (isCapacitor && statsA.capacitor.stable !== statsB.capacitor.stable) {
    return { value: statsB.capacitor.stable ? texts.stable : texts.notStable, word };
  }
  return { value: gapText(stat, a, b, statsA), word };
}

function gapText(stat: Stat, a: number, b: number, statsA: FitStats): string {
  const digits = digitsOf(stat, statsA);
  // Of the numbers that are shown, so that it adds up.
  const round = (value: number) => Number(value.toFixed(digits));
  const unit = stat.unit === '%' || (stat.key === 'capacitor' && statsA.capacitor.stable) ? TEXTS.compare.points : stat.unit === POINTS ? UNITS.calibration : stat.unit;
  return `${b > a ? '+' : '−'}${`${number(Math.abs(round(b) - round(a)), digits)} ${unit}`.trim()}`;
}

/** What is worse in `b` than in `a`, the most important first. */
export function worseText(a: FitStats, b: FitStats): string[] {
  return compareStats(a, b).flatMap((row, i) => {
    if (row.better !== 'a') return [];
    const stat = STATS[i]!;
    if (stat.key === 'capacitor' && a.capacitor.stable !== b.capacitor.stable) return [`${stat.label()} ${TEXTS.compare.notStable}`];
    return [`${stat.label()} ${gapText(stat, row.a, row.b, a)}`];
  });
}

export type Change = { key: string; label: string; value: string; word: string; better: StatRow['better'] };
export const CORE_KEYS = ['dps', 'ehp', 'repair', 'capacitor', 'speed'];
/** What else a part changes that somebody weighs. */
export const MORE_KEYS = ['free.cpu', 'free.powergrid', 'free.calibration', 'volley', 'alignTime', 'signature', 'targeting.range', 'targeting.scanResolution', 'capacitor.capacity'];

/** The five of them as they are now, in words. */
export const coreNow = (shown: Shown) => CORE_KEYS.map((key) => valueText(STATS.find((stat) => stat.key === key)!, shown));

/** How these values are in `b` against `a`. */
export function changesOf(a: FitStats, b: FitStats, keys: string[]): Change[] {
  const rows = new Map(compareStats(a, b).map((row) => [row.key, row]));
  return keys.map((key) => {
    const stat = STATS.find((one) => one.key === key)!;
    const row = rows.get(key)!;
    return { key, label: stat.label(), ...differenceOf(stat, row, a, b), better: row.better };
  });
}
