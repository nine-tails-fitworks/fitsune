import { expect, test } from 'vitest';
import { ATTR } from '../src/lib/sim/attributes.ts';
import { calculateFit, importFit, type Calculation, type Fit } from '../src/lib/sim/engine.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { attr, statsFrom } from '../src/lib/sim/stats.ts';
import { angularSpeed, dpsAgainst, dpsCurve, targetFromFit, TARGETS, transversalCurve, type TargetProfile } from '../src/lib/sim/target.ts';
import { readReferenceFits } from '../tools/pyfa-ref/reference-fits.ts';
import { expectWithin, RIFTER } from './helpers.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const calculated = (text: string): [Fit, Calculation] => {
  const { fit } = importFit(text, all5);
  return [fit, calculateFit(fit)];
};
const reference = (name: string) => calculated(readReferenceFits().find((f) => f.name === name)!.text);

const NONE = { em: 0, thermal: 0, kinetic: 0, explosive: 0 };
const barn: TargetProfile = { name: 'barn', signature: 10_000, speed: 0, radius: 0, resist: NONE };
const guns = RIFTER.replace('\nHobgoblin I x2', '');

test('turrets deal paper damage plus the wrecking bonus to a huge sitting target', () => {
  const [fit, calc] = calculated(guns);
  expectWithin(dpsAgainst(fit, calc, barn, 0), statsFrom(fit, calc).dps.total * 1.01505, 0.1);
});

test('90 % resistance leaves a tenth', () => {
  const [fit, calc] = calculated(guns);
  const tough = { ...barn, resist: { em: 0.9, thermal: 0.9, kinetic: 0.9, explosive: 0.9 } };
  expectWithin(dpsAgainst(fit, calc, tough, 0), dpsAgainst(fit, calc, barn, 0) / 10, 0.1);
});

test('resistance only stops its own damage type', () => {
  const [fit, calc] = calculated(guns); // EMP: 10.35 em, 2.3 explosive, 1.15 kinetic
  const noEm = { ...barn, resist: { ...NONE, em: 1 } };
  expectWithin(dpsAgainst(fit, calc, noEm, 0) / dpsAgainst(fit, calc, barn, 0), 3.45 / 13.8, 0.1);
});

test('missiles stop at their range', () => {
  const [fit, calc] = reference('rockets-kestrel');
  const charge = calc.items.find((i) => i.charge)!.charge;
  const range = (attr(charge, ATTR.maxVelocity) * attr(charge, ATTR.explosionDelay)) / 1000;
  expectWithin(dpsAgainst(fit, calc, barn, range - 1), statsFrom(fit, calc).dps.total, 0.1);
  expect(dpsAgainst(fit, calc, barn, range + 1)).toBe(0);
});

test('nothing is hit beyond targeting range', () => {
  const [fit, calc] = reference('laser-long-apocalypse');
  const lock = statsFrom(fit, calc).targeting.range;
  expect(dpsAgainst(fit, calc, barn, lock - 1)).toBeGreaterThan(0);
  expect(dpsAgainst(fit, calc, barn, lock + 1)).toBe(0);
});

test('battleship guns hit a moving frigate worse than a sitting one', () => {
  const [fit, calc] = reference('laser-long-apocalypse');
  const sitting = dpsAgainst(fit, calc, TARGETS.frigate, 20_000);
  expect(dpsAgainst(fit, calc, TARGETS.frigateAb, 20_000)).toBeLessThan(sitting / 2);
});

test('a target that flies straight at the guns is hit like a sitting one, and without a word it flies across at full speed', () => {
  const [fit, calc] = reference('laser-long-apocalypse');
  const across = (transversal: number) => dpsAgainst(fit, calc, { ...TARGETS.frigateAb, transversal }, 20_000);
  expectWithin(across(0), dpsAgainst(fit, calc, TARGETS.frigate, 20_000), 0.1);
  expect(across(TARGETS.frigateAb.speed)).toBe(dpsAgainst(fit, calc, TARGETS.frigateAb, 20_000));
  // Both ships move, so it can be more than the speed of the target.
  const large = (transversal: number) => dpsAgainst(fit, calc, { ...TARGETS.battleshipAb, transversal }, 20_000);
  expect(large(2 * TARGETS.battleshipAb.speed)).toBeLessThan(large(TARGETS.battleshipAb.speed));
});

test('the angular speed is measured from centre to centre, like in the overview', () => {
  const [, calc] = reference('laser-long-apocalypse');
  const radius = attr(calc.ship, ATTR.radius);
  expect(angularSpeed(calc, { ...TARGETS.frigate, transversal: 500 }, 10_000)).toBeCloseTo(500 / (10_000 + radius + TARGETS.frigate.radius), 10);
});

// Pyfa 2.71.0, all skills V, no resistance, without mobile drones.
test.each([
  ['hybrid-short-thorax', 130, 150, 500, 120, 7000, 140.53236037050922],
  ['projectile-long-hurricane', 130, 150, 500, 120, 7000, 22.802091137382643],
  ['projectile-long-hurricane', 130, 150, 500, 400, 18000, 9.047159984939084],
  ['projectile-long-hurricane', 420, 300, 250, 120, 18000, 241.47896102145734],
  ['laser-long-apocalypse', 420, 300, 250, 120, 18000, 60.27656254673215],
  ['cruise-typhoon', 40, 40, 1000, 400, 1500, 38.86735525370837],
  ['cruise-typhoon', 420, 300, 250, 120, 18000, 354.99029810170356],
  ['vorton-stormbringer', 130, 150, 500, 120, 7000, 79.24054160467006],
])('%s against signature %d, radius %d, %d m/s, transversal %d at %d m deals what Pyfa says', (name, signature, radius, speed, transversal, distance, dps) => {
  const whole = reference(name)[0];
  const fit = { ...whole, items: whole.items.filter(({ slot }) => slot.type !== 'drone_bay') };
  expectWithin(dpsAgainst(fit, calculateFit(fit), { name, signature, radius, speed, transversal, resist: NONE }, distance), dps, 0.1);
});

test('missiles count the speed of the target and not the transversal', () => {
  const [fit, calc] = reference('rockets-kestrel');
  const at = (more: Partial<TargetProfile>) => dpsAgainst(fit, calc, { ...TARGETS.frigateAb, ...more }, 1000);
  expect(at({ transversal: 0 })).toBe(at({ transversal: 5000 }));
  expect(at({ speed: 0 })).toBeGreaterThan(at({}));
  const mixed = [reference('rockets-kestrel'), reference('laser-long-apocalypse')].map(([fit, calc]) => dpsCurve(fit, calc, barn));
  expect(mixed.map(({ missiles, turrets }) => [missiles, turrets])).toEqual([[true, false], [false, true]]);
});

test('over the transversal the damage of guns only falls, and it meets the curve over the distance', () => {
  const [fit, calc] = reference('laser-long-apocalypse');
  const points = transversalCurve(fit, calc, TARGETS.battleship, 20_000, 1000, 11);
  expect(points.map(({ transversal }) => transversal)).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
  for (const [i, { dps }] of points.entries()) if (i) expect(dps).toBeLessThanOrEqual(points[i - 1]!.dps);
  expect(points[5]!.dps).toBe(dpsAgainst(fit, calc, { ...TARGETS.battleship, transversal: 500 }, 20_000));
});

test('mobile drones reach a slow target, but not one that outruns them', () => {
  const [fit, calc] = reference('medium-drones-vexor');
  expect(dpsAgainst(fit, calc, TARGETS.cruiserAb, 20_000)).toBeGreaterThan(100);
  expect(dpsAgainst(fit, calc, { ...TARGETS.cruiser, speed: 20_000 }, 20_000)).toBe(0);
});

test('drones stop at drone control range', () => {
  const [fit, calc] = reference('medium-drones-vexor');
  const range = attr(calc.character, ATTR.droneControlDistance);
  expect(range).toBeGreaterThan(20_000);
  expect(dpsAgainst(fit, calc, barn, range - 1)).toBeGreaterThan(0);
  expect(dpsAgainst(fit, calc, barn, range + 1)).toBe(0);
});

test('sentries shoot from the ship and lose damage over distance', () => {
  const [fit, calc] = reference('sentry-dominix');
  expect(dpsAgainst(fit, calc, barn, 70_000)).toBeLessThan(dpsAgainst(fit, calc, barn, 30_000));
});

test('vorton projectors reach exactly to their range', () => {
  const [fit, calc] = reference('vorton-stormbringer');
  const curve = dpsCurve(fit, calc, barn);
  expect(curve.notCalculated).toEqual([]);
  expectWithin(curve.best.dps, statsFrom(fit, calc).dps.total, 0.1);
});

test.each([
  ['smartbomb', '[Vexor, B]\n\n\n\nMicro EMP Smartbomb I'],
  ['bomb', '[Manticore, B]\n\n\nBomb Launcher I, Scorch Bomb'],
  ['fighters', '[Thanatos, F]\n\n\n\n\n\n\nTemplar II x6'],
])('%s damage is reported as not calculated', (_, text) => {
  const { fit } = importFit(text, all5);
  const calc = calculateFit(fit);
  expect(statsFrom(fit, calc).dps.total).toBeGreaterThan(0);
  expect(dpsCurve(fit, calc, barn).notCalculated).toEqual([0]);
});

test('a fit without weapons gives a flat, finite curve', () => {
  const [fit, calc] = calculated('[Rifter, Empty]');
  const curve = dpsCurve(fit, calc, TARGETS.frigateAb);
  expect(curve.points).toHaveLength(100);
  expect(curve.points.every((p) => p.dps === 0 && Number.isFinite(p.distance))).toBe(true);
  expect(curve.dronesEstimated).toBe(false);
});

test('a moving target at distance zero stays finite', () => {
  const [fit, calc] = calculated(guns);
  const dps = dpsAgainst(fit, calc, { ...barn, speed: 100 }, 0);
  expect(Number.isFinite(dps)).toBe(true);
  expect(dps).toBeGreaterThanOrEqual(0);
});

test('the best point is the highest of the curve, and drones are marked as estimated', () => {
  const [fit, calc] = reference('hybrid-short-thorax');
  const curve = dpsCurve(fit, calc, TARGETS.cruiserAb);
  expect(curve.best.dps).toBe(Math.max(...curve.points.map((p) => p.dps)));
  expect(curve.points[0]!.distance).toBe(0);
  expect(curve.dronesEstimated).toBe(true);
});

test('another fit can be the target', () => {
  const [fit, calc] = reference('armor-buffer-abaddon');
  const stats = statsFrom(fit, calc);
  const target = targetFromFit(stats, calc, 'armor');
  expect(target).toMatchObject({ signature: stats.signature, speed: stats.speed, resist: stats.armor.resist });
  expect(target.radius).toBeGreaterThan(100);
});
