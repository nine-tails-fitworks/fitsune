import { expect, test } from 'vitest';
import { missileDamageFactor, turretDamageFactor, turretHitChance } from '../src/lib/sim/application.ts';

const T = { angular: 0, tracking: 0.1, turretSignature: 40, targetSignature: 40, distance: 1000, optimal: 1000, falloff: 5000 };

test('a sitting target in optimal is always hit', () => expect(turretHitChance(T)).toBe(1));
test('one falloff beyond optimal halves the chance', () =>
  expect(turretHitChance({ ...T, distance: 6000 })).toBeCloseTo(0.5, 6));
test('angular speed equal to tracking halves the chance', () =>
  expect(turretHitChance({ ...T, angular: 0.1 })).toBeCloseTo(0.5, 6));
test('a target twice as big counts as half as fast', () =>
  expect(turretHitChance({ ...T, angular: 0.2, targetSignature: 80 })).toBeCloseTo(0.5, 6));
test('without falloff nothing hits past optimal', () => {
  expect(turretHitChance({ ...T, falloff: 0 })).toBe(1);
  expect(turretHitChance({ ...T, falloff: 0, distance: 1001 })).toBe(0);
});
test('a turret that cannot track hits only what does not move', () => {
  expect(turretHitChance({ ...T, tracking: 0 })).toBe(1);
  expect(turretHitChance({ ...T, tracking: 0, angular: 0.01 })).toBe(0);
});

test('turret damage factor includes wrecking hits', () => {
  expect(turretDamageFactor(0)).toBe(0);
  expect(turretDamageFactor(0.01)).toBeCloseTo(0.03, 6); // only wrecking hits are left
  expect(turretDamageFactor(0.5)).toBeCloseTo(0.39505, 5); // 0.03 + 0.49 * 0.745
  expect(turretDamageFactor(1)).toBeCloseTo(1.01505, 5); // 0.03 + 0.99 * 0.995
});

const M = { targetSignature: 100, targetSpeed: 200, explosionRadius: 100, explosionVelocity: 100, reductionFactor: 1 };

test('missile damage factor', () => {
  expect(missileDamageFactor(M)).toBeCloseTo(0.5, 6);
  expect(missileDamageFactor({ ...M, reductionFactor: 0.5 })).toBeCloseTo(Math.SQRT1_2, 6);
  expect(missileDamageFactor({ ...M, targetSpeed: 0 })).toBe(1);
  expect(missileDamageFactor({ ...M, targetSpeed: 0, targetSignature: 50 })).toBe(0.5);
  expect(missileDamageFactor({ ...M, targetSignature: 1000 })).toBe(1);
  expect(missileDamageFactor({ ...M, explosionRadius: 0 })).toBe(1);
});
