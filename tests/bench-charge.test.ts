import { expect, test } from 'vitest';
import { betterAmmo, chargeOf } from '../src/lib/bench/charge.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';

const { sde } = initEngineFromFiles();
const sort = (typeId: number, dps: number, usable = true) => ({ typeId, dps, usable });
const tip = (now: number, best: number, loaded: number | null = 1) => betterAmmo([sort(1, now), sort(2, best)], loaded);

test('better ammunition is named from 5 % on, with what it brings', () => {
  expect(tip(100, 112)).toEqual({ best: sort(2, 112), gain: expect.closeTo(0.12, 10) });
  expect(tip(100, 105)?.best.typeId).toBe(2);
  expect(tip(100, 104.9)).toBeNull();
  expect(tip(112, 100)).toBeNull();
});

test('when nothing arrives there is no share, and without a loaded sort nothing to compare with', () => {
  expect(tip(0, 110.4)).toEqual({ best: sort(2, 110.4), gain: null });
  expect(tip(0, 0)).toBeNull();
  expect(tip(0, 0.01)).toBeNull();
  expect(tip(100, 200, null)).toBeNull();
  expect(tip(100, 200, 99)).toBeNull();
});

test('a sort the pilot cannot use is not recommended, the next best one is', () => {
  expect(betterAmmo([sort(1, 100), sort(2, 200, false), sort(3, 120)], 1)?.best.typeId).toBe(3);
});

test('a charge has its name, its kind and the damage it does, the most first', () => {
  const look = (name: string) => chargeOf(sde, sde.typeByName(name)!.id);
  expect(look('Inferno Heavy Missile')).toMatchObject({ name: 'Inferno Heavy Missile', kind: 't1', marks: ['thermal'] });
  expect(look('Republic Fleet EMP M')).toMatchObject({ kind: 'faction', marks: ['em', 'explosive', 'kinetic'] });
  expect(look('Quake M')).toMatchObject({ kind: 't2', marks: ['explosive', 'kinetic'] });
  expect(look('Cap Booster 400')).toMatchObject({ marks: [] });
});
