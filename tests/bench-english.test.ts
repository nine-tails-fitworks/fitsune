// What the code of the workbench says and writes in English. The German of it is in the tests of each part.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { compareFits, worseText } from '../src/lib/bench/compare.ts';
import { compareParts } from '../src/lib/bench/compareparts.ts';
import { draftTime } from '../src/lib/bench/draft.ts';
import { setState } from '../src/lib/bench/edit.ts';
import { factsOf } from '../src/lib/bench/facts.ts';
import { hints } from '../src/lib/bench/hints.ts';
import de from '../src/lib/bench/latertexts.de.ts';
import en from '../src/lib/bench/latertexts.en.ts';
import { limitsOf } from '../src/lib/bench/limits.ts';
import { readTyped } from '../src/lib/bench/mutation.ts';
import { sourceText } from '../src/lib/bench/pilot.ts';
import { sheetOf } from '../src/lib/bench/sheet.ts';
import { sourcesOf } from '../src/lib/bench/sources.ts';
import { atLeast, capacitorText, freeText, importProblem, overText, reasonText, ruleText, shareOver, stateText } from '../src/lib/bench/texts.ts';
import { readLocaleFrom } from '../src/lib/i18n.ts';
import { ATTR } from '../src/lib/sim/attributes.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { calculateFit, FitImportError, importFit } from '../src/lib/sim/engine.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { statsFrom } from '../src/lib/sim/stats.ts';
import { TARGETS } from '../src/lib/sim/target.ts';
import { readReferenceFits } from '../tools/pyfa-ref/reference-fits.ts';

const { sde } = initEngineFromFiles();
const read = (text: string, level: 0 | 5 = 5) => importFit(text, allSkills(sde, level)).fit;
const seen = (text: string, level: 0 | 5 = 5) => {
  const fit = read(text, level);
  const calc = calculateFit(fit, { validate: true });
  const stats = statsFrom(fit, calc);
  return { fit, calc, stats, sheet: sheetOf(fit, calc, sde, stats) };
};

beforeAll(() => readLocaleFrom(() => 'en'));
afterAll(() => readLocaleFrom(() => 'de'));

test('numbers, limits and percent are written the English way', () => {
  expect(freeText({ used: 1234.5, total: 2500 }, 'tf')).toBe('1,265.5 free of 2,500.0\u00a0tf');
  expect(overText({ used: 1500.55, total: 1000 }, 'MW')).toBe('500.6\u00a0MW too much (50.1%)');
  expect(shareOver({ used: 1000.1, total: 1000 })?.over).toBe('< 0.1%');
  expect(atLeast(1234.56)).toBe('1,234.6');
  expect(capacitorText({ stable: true, stablePercent: 51.24, lastsSeconds: null } as Parameters<typeof capacitorText>[0])).toBe('stable at 51.2%');
  expect(stateText('overload', 'overload')).toBe('overheated');
});

test('rules, problems of a text and hints are whole English sentences', () => {
  const name = () => 'Gunnery';
  expect(ruleText({ type: 'resource', resource: 'calibration', used: 1450, available: 400 }, name, name)).toBe('Calibration is not enough: 1,450\u00a0pts needed, 400\u00a0pts available');
  expect(reasonText({ type: 'resource', resource: 'cpu', used: 110.5, available: 100 }, name, name)).toBe('CPU: 10.5\u00a0tf short');
  expect(ruleText({ type: 'slots', slot: 'high', used: 3, available: 2 }, name, name)).toBe('Too few high slots: 3 needed, 2 available');
  expect(importProblem(new FitImportError('UNKNOWN_TYPE', '', { typeName: 'Foo' }))).toBe('Unknown part: Foo');
  const { stats, sheet } = seen('[Rifter, x]\n\n\n425mm AutoCannon II', 0);
  expect(hints({ stats }).map(({ text }) => text).join(' ')).toMatch(/^You are [\d.]+ MW powergrid short\. .*This fit needs \d+ skills you lack\. You find them under “Missing skills”\./);
  expect(sheet.missingSkills[0]).toMatch(/\(you have 0\)$/);
  expect(limitsOf(stats).droneBay.label).toBe('Drone bay');
});

test('facts, sources and the comparison have English labels and numbers', () => {
  const claymore = seen('[Claymore, x]\n\n\n425mm AutoCannon II, Hail M');
  const facts = Object.fromEntries(factsOf(claymore.fit, claymore.calc, sde, 0).map(({ label, value }) => [label, value]));
  expect(facts).toMatchObject({ Ammo: '120 ×', Optimal: '1.5 km', Cycle: '3.9 s', Needs: '18.8 tf CPU · 138.6 MW' });
  const sources = sourcesOf(claymore.fit, sde, [ATTR.dps]);
  expect(sources[0]!.title).toMatch(/^DPS: [\d.]+ DPS$/);
  expect(JSON.stringify(sources)).toMatch(/Damage multiplier of 425mm AutoCannon II.*\d%/);
  expect(JSON.stringify(sources)).not.toMatch(/ von |\d,\d|\d %|Pkt/);
  const heavier = seen('[Claymore, x]\n1600mm Steel Plates II');
  const groups = compareFits({ ...claymore, implants: [] }, { ...heavier, implants: [] });
  expect(groups.map(({ title }) => title)).toEqual(['Core values', 'Fitting', 'Resists per layer', 'Damage', 'Repair', 'Capacitor', 'Targeting', 'Navigation', 'Drones', 'Mining']);
  expect(groups[2]!.rows.find(({ key }) => key === 'hull.em')!.a).toMatch(/^\d+\.\d%$/);
  expect(worseText(claymore.stats, heavier.stats).join()).toMatch(/Powergrid −[\d.]+ MW,DPS with reload .*Align time \+[\d.]+ s$/);
  expect(TARGETS.cruiserAb.name).toBe('Cruiser with afterburner');
});

test('another roll of a module is found in whatever language the sheet was written', () => {
  const abaddon = read(readReferenceFits().find(({ name }) => name === 'mutated-abaddon')!.text);
  const rolled = (factor: number) => {
    const items = abaddon.items.map((item) => {
      if (!item.mutation) return item;
      const { attributes = {} } = item.mutation;
      const values = [...(attributes instanceof Map ? attributes : Object.entries(attributes))].map(([id, value]) => [id, value * factor]);
      return { ...item, mutation: { ...item.mutation, attributes: Object.fromEntries(values) } };
    });
    const fit = { ...abaddon, items };
    return { sheet: sheetOf(fit, calculateFit(fit, { validate: true }), sde), implants: [] };
  };
  readLocaleFrom(() => 'de');
  const [a, b] = [rolled(1), rolled(1.2)];
  readLocaleFrom(() => 'en');
  const one = [{ name: '500MN Abyssal Microwarpdrive (mutated, other values)', quantity: 1 }];
  expect(compareParts(a, b)).toEqual([{ kind: 'modules', onlyA: one, onlyB: one }]);
});

test('the time of a draft', () => {
  const now = new Date(2026, 11, 31, 18, 0);
  expect(draftTime(new Date(2026, 11, 31, 9, 5).getTime(), now)).toBe('today, 09:05');
  expect(draftTime(new Date(2026, 11, 3, 9, 5).getTime(), now)).toBe('3 Dec 2026, 09:05');
});

test('a module names its limit in the middle of a sentence', () => {
  const { fit } = seen('[Hurricane, x]\nDamage Control II\nDamage Control II');
  const both = setState(fit, [0, 1], 'online');
  const calc = calculateFit(both, { validate: true });
  expect(sheetOf(both, calc, sde).violations.join()).not.toMatch(/[äöüß„]/);
});

test('both languages name the same attributes in the same order', () => {
  for (const part of ['facts', 'abyss'] as const) expect(en[part].attributes.map(([id]) => id)).toEqual(de[part].attributes.map(([id]) => id));
});

test('a mutated value is read with a comma and with a point, and the question about it is English', () => {
  const line = { min: 1, max: 2000, base: 100, rawOf: (shown: number) => shown } as Parameters<typeof readTyped>[1];
  expect(readTyped('1,234.5', line)).toBe(1234.5);
  expect(readTyped('1,500', line)).toBe('Not clear: 1.5 or 1500? Write the number like that.');
  expect(readTyped('1,234', line)).toBe('Not clear: 1.2340 or 1234? Write the number like that.');
  expect(readTyped('1.2340', line)).toBe(1.234);
});

test('whose skills and implants count', () => {
  expect(sourceText({ pilot: 'all5', implants: '' }, null, String)).toBe('Skills: all at V. Implants: from the fit.');
  expect(sourceText({ pilot: '1', implants: 'clone:2' }, { name: 'Mara', clones: [], fetchedAt: 'noon', stale: true }, String)).toBe('Skills: Mara, as of noon (outdated). Implants: from the pilot, the chosen clone is not here.');
});
