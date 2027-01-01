import { expect, test } from 'vitest';
import { hints } from '../src/lib/bench/hints.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { importFit, withPilot } from '../src/lib/sim/engine.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { computeStats } from '../src/lib/sim/stats.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const read = (text: string) => importFit(text, all5).fit;
const stats = (text: string) => computeStats(read(text));
const EMPTY = stats('[Rifter, leer]');
test('an empty ship gives no hint', () => {
  expect(hints({ stats: EMPTY })).toEqual([]);
});

test('what breaks the fit comes first, CPU before all others, and three hints are the most', () => {
  const broken = stats(
    `[Rifter, x]\n${'Damage Control II\n'.repeat(3)}\n50MN Microwarpdrive II\nLarge Shield Extender II\nLarge Shield Extender II\n\n${'Heavy Neutron Blaster II\n'.repeat(4)}`,
  );
  const given = hints({ stats: broken });
  expect(given.map(({ key }) => key)).toEqual(['cpu', 'powergrid', 'slots']);
  // Only for these there are implants that help.
  expect(given.map(({ over }) => over)).toEqual(['cpu', 'powergrid', undefined]);
  const { used, total } = broken.resources.cpu;
  const missing = Number(/^Dir fehlen ([\d.,]+) tf CPU\.$/.exec(given[0]!.text)![1]!.replace('.', '').replace(',', '.'));
  expect(missing).toBeGreaterThanOrEqual(used - total);
  expect(missing - 0.1).toBeLessThan(used - total);
  expect(given[1]!.text).toMatch(/^Dir fehlen [\d.,]+ MW Powergrid\.$/);
  expect(given[2]!.text).toBe('High-Slots: 1 Modul zu viel.');
});

test('calibration, bandwidth and drone bay are named too', () => {
  const rigs = stats('[Rifter, x]\n\n\n\nSmall Projectile Burst Aerator II\nSmall Projectile Burst Aerator II\nSmall Projectile Burst Aerator II');
  expect(hints({ stats: rigs })[0]).toMatchObject({ key: 'calibration', text: expect.stringMatching(/^Dir fehlen [\d.,]+ Punkte Kalibrierung\.$/) });
  const resource = { target: { type: 'ship' as const }, rule: { type: 'resource' as const, resource: 'drone_bandwidth' as const, used: 50, available: 25 } };
  expect(hints({ stats: { ...EMPTY, violations: [resource] } })).toEqual([
    { key: 'bandwidth', text: 'Für die gestarteten Drohnen fehlen 25 Mbit/s Bandbreite.' },
  ]);
  expect(hints({ stats: stats('[Rifter, x]\n\n\n\n\n\nHobgoblin II x9') })).toEqual([{ key: 'droneBay', text: 'Für die Drohnen fehlen 45 m³ Drohnenhangar.' }]);
});

test('missing skills are counted', () => {
  const fit = withPilot(read('[Rifter, x]\n\n\n200mm AutoCannon I, EMP S'), all5, {});
  const given = hints({ stats: computeStats(fit) });
  expect(given.map(({ key }) => key)).toEqual(['skills']);
  expect(given[0]!.text).toMatch(/^Für diesen Fit fehlen \d+ Skills\. Welche, steht unter „Fehlende Skills“\.$/);
  const one = { ...EMPTY, missingSkills: [{ typeId: 3300, required: 1, level: 0 }] };
  expect(hints({ stats: one })[0]!.text).toBe('Für diesen Fit fehlt 1 Skill. Welcher, steht unter „Fehlende Skills“.');
});

test('a module that may run now is offered with its place', () => {
  const mayRun = { index: 7, name: 'Shield Command Burst II', rack: 'high', number: 3 } as const;
  expect(hints({ stats: EMPTY, mayRun })).toEqual([
    { key: 'mayRun', text: 'Shield Command Burst II in High-Slot 3 läuft nicht, dürfte jetzt aber.', switchOn: 7 },
  ]);
});

test('without a gap nothing is said about gaps', () => {
  expect(hints({ stats: EMPTY, gaps: { count: 0, place: 'Jita' } })).toEqual([]);
  expect(hints({ stats: EMPTY, gaps: { count: 2, place: 'Jita' } })).toMatchObject([{ key: 'missing', fill: true }]);
});
