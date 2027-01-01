import { expect, test } from 'vitest';
import { calculateFit, importFit } from '../src/lib/sim/engine.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { computeStats, weaponDamage, type Damage } from '../src/lib/sim/stats.ts';
import { readReferenceFits } from '../tools/pyfa-ref/reference-fits.ts';
import { allNumbers, expectWithin, RIFTER } from './helpers.ts';
import { within } from './limit.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const sum = (d: Damage) => d.em + d.thermal + d.kinetic + d.explosive;
const VEXOR = '[Vexor, D]\n\n\n\nMicro EMP Smartbomb I\n\nHammerhead II x5\nWarrior II x2';

test('a Rifter shows readable numbers', () => {
  const s = computeStats(importFit(RIFTER, all5).fit);
  expectWithin(s.dps.total, 67.88, 1);
  expectWithin(s.ehp, 3623.46, 1);
  expect(s.armor.resist.em).toBeCloseTo(0.64, 2);
  expectWithin(sum(s.dps.byType), s.dps.total, 0.1);
  expectWithin(sum(s.volley.byType), s.volley.total, 0.1);
  expect(s.dps.untyped).toBeCloseTo(0, 3);
  expect(s.missingSkills).toEqual([]);
});

test('layers add up to the whole', () => {
  const s = computeStats(importFit(RIFTER, all5).fit);
  expectWithin(s.shield.ehp + s.armor.ehp + s.hull.ehp, s.ehp, 0.1);
});

test('launched drones count with their number, docked ones do not', () => {
  const { fit } = importFit(VEXOR, all5);
  const s = computeStats(fit);
  const [bomb, hammerheads, ...rest] = weaponDamage(fit, calculateFit(fit));
  expect(rest).toEqual([]);
  expectWithin(hammerheads!.dps, 5 * 47.52, 1);
  expectWithin(s.dps.drones, hammerheads!.dps, 0.1);
  expectWithin(s.dps.total, bomb!.dps + hammerheads!.dps, 0.1);
  expectWithin(s.volley.total, 25 + 5 * 190.08, 1);
  expect(s.resources.droneBandwidth).toEqual({ used: 50, total: 75 });
  expect(hammerheads!.byType).toEqual({ em: 0, thermal: 1, kinetic: 0, explosive: 0 });
});

test('an empty hull has zero damage and only finite numbers', () => {
  const s = computeStats(importFit('[Rifter, Empty]', all5).fit);
  expect(s.dps.total).toBe(0);
  expect(allNumbers(s).length).toBeGreaterThan(40);
  expect(allNumbers(s).every(Number.isFinite)).toBe(true);
});

test('an overloaded fit still has numbers and names the problem', () => {
  const { fit } = importFit('[Rifter, Too much]\n1600mm Steel Plates II\n1600mm Steel Plates II', all5);
  const s = computeStats({ ...fit, items: fit.items.map((i) => ({ ...i, state: 'online' as const })) });
  expect(s.resources.powergrid.used).toBeGreaterThan(s.resources.powergrid.total);
  expect(s.violations).toContainEqual(
    expect.objectContaining({ rule: expect.objectContaining({ type: 'resource', resource: 'powergrid' }) }),
  );
  expect(s.ehp).toBeGreaterThan(0);
});

test('missing skills are listed once each, at the highest level needed, and not as violations', () => {
  const s = computeStats(importFit('[Kestrel, R]\n\n\n\nRocket Launcher II, Scourge Rage Rocket', all5, {}).fit);
  const ids = s.missingSkills.map((m) => m.typeId);
  expect(new Set(ids).size).toBe(ids.length);
  expect(s.missingSkills).toContainEqual({ typeId: 3319, required: 5, level: 0 }); // launcher needs II, rage rocket V
  expect(s.violations.some((v) => v.rule.type === 'skill')).toBe(false);
});

test('a capacitor is either stable or has a duration', () => {
  const stable = computeStats(importFit(RIFTER, all5).fit).capacitor;
  expect(stable).toMatchObject({ stable: true, lastsSeconds: null });
  expect(stable.stablePercent).toBeGreaterThan(0);
  const draining = computeStats(
    importFit('[Rifter, Hungry]\nSmall Armor Repairer II\nSmall Armor Repairer II\nSmall Armor Repairer II\n\n5MN Microwarpdrive II', all5, {}).fit,
  ).capacitor;
  expect(draining).toMatchObject({ stable: false, stablePercent: null });
  expect(draining.lastsSeconds).toBeGreaterThan(0);
});

test('the largest reference fit is calculated in under 100 ms', () => {
  const largest = readReferenceFits()
    .map((f) => importFit(f.text, all5).fit)
    .reduce((a, b) => (b.items.length > a.items.length ? b : a));
  const times = Array.from({ length: 50 }, () => {
    const start = performance.now();
    computeStats(largest);
    return performance.now() - start;
  }).sort((a, b) => a - b);
  expect(times[25]).toBeLessThan(within(100));
});

test('a hull without resistance attributes has no resistance', () => {
  const { shield, armor, hull } = computeStats(importFit('[Tritanium, x]', all5).fit);
  for (const layer of [shield, armor, hull]) expect(layer.resist).toEqual({ em: 0, thermal: 0, kinetic: 0, explosive: 0 });
});

test('an entropic weapon has the volley it reaches with the DPS shown', () => {
  const fit = importFit('[Kikimora, x]\n\n\nLight Entropic Disintegrator II, Occult S', all5).fit;
  const { dps, volley } = computeStats(fit);
  // One shot every 2.52 s. The first ones hit for a third of it.
  expect(volley.total).toBeCloseTo(dps.total * 2.52, 2);
});

test('an ancillary module repairs less with the time it reloads, and other modules do not', () => {
  const stats = (text: string) => computeStats(importFit(text, all5).fit);
  const shield = stats('[Cyclone, x]\n\nLarge Ancillary Shield Booster, Navy Cap Booster 150');
  // 9 cycles of 4 s, then 60 s.
  expect(shield.repairWithReload.shieldBoost!.raw).toBeCloseTo((shield.repair.shieldBoost.raw * 36) / 96, 5);
  expect(shield.repairWithReload.shieldBoost!.effective).toBeCloseTo((shield.repair.shieldBoost.effective * 36) / 96, 5);
  expect(shield.repairWithReload.shieldBoost!.seconds).toBeCloseTo(36, 5);
  expect(shield.repairWithReload.armor).toBeNull();
  const armor = stats('[Incursus, x]\nSmall Ancillary Armor Repairer, Nanite Repair Paste\nSmall Armor Repairer II');
  const alone = stats('[Incursus, x]\nSmall Armor Repairer II').repair.armor.raw;
  expect(armor.repairWithReload.armor!.raw).toBeCloseTo(alone + ((armor.repair.armor.raw - alone) * 36) / 96, 3);
  // 32 paste, 4 for each cycle of 9 s, then 60 s.
  const medium = stats('[Legion, x]\nMedium Ancillary Armor Repairer, Nanite Repair Paste');
  expect(medium.repairWithReload.armor!.seconds).toBeCloseTo(72, 3);
  expect(medium.repairWithReload.armor!.raw).toBeCloseTo((medium.repair.armor.raw * 72) / 132, 3);
  // One for others takes nothing away from the repair of this ship.
  const both = stats('[Legion, x]\nMedium Armor Repairer II\n\n\nMedium Ancillary Remote Armor Repairer, Nanite Repair Paste');
  expect(both.remote.armor).toBeGreaterThan(0);
  expect(both.repairWithReload.armor).toBeNull();
  // Empty it goes on with the capacitor alone.
  expect(stats('[Cyclone, x]\n\nLarge Ancillary Shield Booster').repairWithReload.shieldBoost).toBeNull();
});

test('the values the game shows beside the fit: sensors, mass, warp speed, drones, mining and remote repair', () => {
  const claymore = computeStats(importFit('[Claymore, x]\n\n\nMedium Remote Shield Booster II\n\n\n\nHammerhead II x5', all5).fit);
  expect(claymore.targeting.sensorStrength).toBeCloseTo(26.4, 1);
  expect(claymore).toMatchObject({ mass: 12_500_000, warpSpeed: 3.5, mining: 0 });
  expect(claymore.inertia).toBeCloseTo(0.4725, 3);
  expect(claymore.drones).toEqual({ active: 5, most: 5, range: 60_000 });
  expect(claymore.remote).toEqual({ shield: expect.closeTo(42.5, 5), armor: 0, hull: 0 });
  // What a ship does for others is no repair of its own.
  expect(claymore.repair.shieldBoost.raw).toBe(0);

  const hulk = computeStats(importFit('[Hulk, x]\n\n\nModulated Strip Miner II, Veldspar Mining Crystal II\n\n\n\nMining Drone II x5', all5).fit);
  // The strip miner in 32.5 s, five drones in 60 s.
  expect(hulk.mining).toBeCloseTo(490.546875 / 32.5125 + (5 * 68.0625) / 60, 4);
  expect(computeStats(importFit('[Hulk, x]\n\n\nModulated Strip Miner II, Veldspar Mining Crystal II /offline', all5).fit).mining).toBe(0);
  expect(computeStats(importFit('[Oneiros, x]\n\n\n\n\n\n\nMedium Armor Maintenance Bot II x5', all5).fit).remote.armor).toBeCloseTo(70, 4);
});
