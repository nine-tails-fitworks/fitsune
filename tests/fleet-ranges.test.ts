import { expect, test } from 'vitest';
import { calculateFleet, type Ship } from '../src/lib/fleet/fleet.ts';
import { fleetCurve, fleetPoint, repairRange } from '../src/lib/fleet/ranges.ts';
import { calculateFit, importFit } from '../src/lib/sim/engine.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { statsFrom } from '../src/lib/sim/stats.ts';
import { damageAgainst, targetFromFit, TARGETS } from '../src/lib/sim/target.ts';
import { CARACAL, HUGINN, SCIMITAR } from './fleet-fits.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const read = (text: string) => importFit(text, all5).fit;
const ship = (text: string, count = 1): Ship => ({ fit: read(text), name: '', role: '', count, skills: null });
const rangesOf = (text: string) => repairRange(calculateFit(read(text)));
const curveOf = (ships: Ship[], ...rest: [Parameters<typeof fleetCurve>[2], number?]) => fleetCurve(calculateFleet(ships, all5, all5), ships, ...rest);

test('a Scimitar repairs fully to 32.2 km and half at 80.2 km', () => {
  const ranges = rangesOf(SCIMITAR);
  // Four of the same module are one range.
  expect(ranges).toHaveLength(1);
  expect(ranges[0]!.full).toBeCloseTo(32_160, 3);
  expect(ranges[0]!.half).toBeCloseTo(80_160, 3);
});

test('without falloff half is where full ends, and drones and idle modules have no range', () => {
  const [range, ...others] = rangesOf('[Rodiva, x]\n\n\nHeavy Mutadaptive Remote Armor Repairer II');
  expect(others).toEqual([]);
  expect(range!.full).toBeGreaterThan(1000);
  expect(range!.half).toBe(range!.full);
  expect(rangesOf('[Vexor, x]\n\n\n\n\nMedium Armor Maintenance Bot II x5')).toEqual([]);
  expect(rangesOf('[Scimitar, x]\n\n\nLarge Remote Shield Booster II /offline')).toEqual([]);
  expect(rangesOf(CARACAL)).toEqual([]);
});

test('the curve is the sum of what each ship does to the target', () => {
  const curve = curveOf([ship(CARACAL, 3)], TARGETS.cruiser);
  expect(curve).toHaveLength(60);
  const [fit, calc] = [read(CARACAL), calculateFit(read(CARACAL))];
  for (const { distance, dps, volley } of [curve[0]!, curve[30]!]) {
    const one = damageAgainst(fit, calc, TARGETS.cruiser, distance);
    expect(one.dps).toBeGreaterThan(0);
    expect(dps).toBeCloseTo(3 * one.dps, 6);
    expect(volley).toBeCloseTo(3 * one.volley, 6);
  }
  expect(curveOf([ship(SCIMITAR)], TARGETS.cruiser)).toEqual([]);
});

test('beyond the lock range nothing arrives', () => {
  const long = '[Tempest, x]\n\n\n1400mm Howitzer Artillery II, Tremor L';
  const ships = [ship(CARACAL), ship(long)];
  const fleet = calculateFleet(ships, all5, all5);
  const lock = fleet.ships[0]!.stats.targeting.range;
  const curve = fleetCurve(fleet, ships, TARGETS.battleship, 200);
  expect(curve.at(-1)!.distance).toBeGreaterThan(lock);
  expect(curve.at(-1)!.distance).toBeLessThanOrEqual(fleet.ships[1]!.stats.targeting.range);
  const tempest = damageAgainst(fleet.ships[1]!.fit, fleet.ships[1]!.calc, TARGETS.battleship, curve.at(-1)!.distance);
  expect(curve.at(-1)!.dps).toBeCloseTo(tempest.dps, 6);
});

test('webs and painters help only against a fit, and only within their range', () => {
  const target = read('[Vagabond, x]\n\n50MN Microwarpdrive II');
  const calc = calculateFit(target);
  const plain = targetFromFit(statsFrom(target, calc), calc, 'shield');
  // Cruise missiles fly farther than the painter reaches.
  const ships = [ship('[Raven, x]\n\n\nCruise Missile Launcher II, Scourge Fury Cruise Missile', 5), ship(HUGINN)];
  const fleet = calculateFleet(ships, all5, all5);
  const [web, paint] = fleet.ships[1]!.calc.outgoing!.effects!.map(({ attributes }) => (attributes as Map<number, number>).get(54)!) as [number, number];
  expect(web).toBeLessThan(paint);
  const [with_, without, profile] = [{ fit: target, webs: true }, { fit: target, webs: false }, plain].map((to) => fleetCurve(fleet, ships, to, 200));
  expect(without).toEqual(profile);
  const at = (from: number, to: number) => with_!.map((point, i) => [point, without![i]!] as const).filter(([{ distance, dps }]) => distance > from && distance <= to && dps > 0);
  expect([at(0, web), at(web, paint)].map(({ length }) => length > 0)).toEqual([true, true]);
  for (const [webbed, not] of at(0, web)) expect(webbed.dps).toBeGreaterThan(not.dps);
  const gain = ([a, b]: readonly [{ dps: number }, { dps: number }]) => a.dps / b.dps;
  // Only the painter is left, and beyond it nothing.
  expect(gain(at(web, paint)[0]!)).toBeLessThan(gain(at(0, web).at(-1)!));
  expect(gain(at(web, paint)[0]!)).toBeGreaterThan(1);
  for (const [painted, not] of at(paint, Infinity)) expect(painted.dps).toBe(not.dps);
});

test('each web and painter ship counts, and the layer of the target too', () => {
  const target = read('[Vagabond, x]\n\n50MN Microwarpdrive II');
  const dps = (huginns: number, more: { webs: boolean; layer?: 'shield' | 'armor' }) => {
    const ships = [ship('[Raven, x]\n\n\nCruise Missile Launcher II, Scourge Fury Cruise Missile'), ship(HUGINN, huginns)];
    return fleetPoint(calculateFleet(ships, all5, all5), ships, { fit: target, ...more }, 10_000).dps;
  };
  expect(dps(2, { webs: true })).toBeGreaterThan(dps(1, { webs: true }));
  expect(dps(2, { webs: false })).toBe(dps(1, { webs: false }));
  expect(dps(1, { webs: true, layer: 'armor' })).not.toBeCloseTo(dps(1, { webs: true, layer: 'shield' }), 1);
});
