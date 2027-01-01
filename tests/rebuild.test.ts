import { expect, test } from 'vitest';
import type { Sheet } from '../src/lib/bench/sheet.ts';
import { holdsNeeded, loadOf, notAboard, planOf, sideOf, type Rack, type Side } from '../src/lib/ships/rebuild.ts';

const [GUN, LAUNCHER, PLATE, RIG, OTHER_RIG, DRONE, AMMO, PASTE] = [1, 2, 3, 4, 5, 6, 7, 8];
const side = (fitted: [number, Rack, number][], aboard: [number, number][] = []): Side => ({ fitted: new Map(fitted.map(([type, rack, quantity]) => [type, { rack, quantity }])), aboard: new Map(aboard) });

test('only what differs comes out and goes in, whatever slot it is in', () => {
  const plan = planOf(side([[GUN, 'high', 3], [PLATE, 'low', 1], [DRONE, 'drone_bay', 5]]), side([[GUN, 'high', 1], [LAUNCHER, 'high', 2], [PLATE, 'low', 1], [DRONE, 'drone_bay', 2]]));
  expect(plan.out).toEqual([{ type: GUN, rack: 'high', quantity: 2 }, { type: DRONE, rack: 'drone_bay', quantity: 3 }]);
  expect(plan.in).toEqual([{ type: LAUNCHER, rack: 'high', quantity: 2, aboard: 0 }]);
  expect(notAboard(plan)).toEqual([{ type: LAUNCHER, quantity: 2 }]);
});

test('what is aboard is used once, modules first', () => {
  const plan = planOf(side([], [[LAUNCHER, 3], [AMMO, 50]]), side([[LAUNCHER, 'high', 2]], [[LAUNCHER, 2], [AMMO, 80], [PASTE, 10]]));
  expect(plan.in).toEqual([{ type: LAUNCHER, rack: 'high', quantity: 2, aboard: 2 }]);
  expect(plan.load).toEqual([{ type: LAUNCHER, quantity: 2, aboard: 1 }, { type: AMMO, quantity: 80, aboard: 50 }, { type: PASTE, quantity: 10, aboard: 0 }]);
  expect(notAboard(plan)).toEqual([{ type: LAUNCHER, quantity: 1 }, { type: AMMO, quantity: 30 }, { type: PASTE, quantity: 10 }]);
});

test('a module that comes out can stay in the cargo hold, a rig cannot', () => {
  const plan = planOf(side([[GUN, 'high', 1], [RIG, 'rig', 1]]), side([[OTHER_RIG, 'rig', 1]], [[GUN, 1], [RIG, 1]]));
  expect(plan.load).toEqual([{ type: GUN, quantity: 1, aboard: 1 }, { type: RIG, quantity: 1, aboard: 0 }]);
});

test('the same fit needs nothing', () => {
  const same = side([[GUN, 'high', 2]], [[AMMO, 10]]);
  const plan = planOf(same, same);
  expect([plan.out, plan.in, notAboard(plan)]).toEqual([[], [], []]);
});

test('what is not in a slot or bay counts as aboard', () => {
  const slot = (typeId: number) => ({ number: 1, noPlace: false, part: { typeId, quantity: 1 } });
  const sheet = { racks: [{ rack: 'high', slots: [slot(GUN), slot(GUN), { number: 3, noPlace: false, part: null }] }], holds: [{ place: 'drone_bay', parts: [{ typeId: DRONE, quantity: 5 }] }, { place: 'implant', parts: [{ typeId: 99, quantity: 1 }] }] } as unknown as Sheet;
  expect(sideOf(sheet, [{ type: GUN, quantity: 3 }, { type: DRONE, quantity: 5 }, { type: AMMO, quantity: 20 }, { type: AMMO, quantity: 5 }])).toEqual(side([[GUN, 'high', 2], [DRONE, 'drone_bay', 5]], [[GUN, 1], [AMMO, 25]]));
});

test('the hold needs room for what the other fit has in its slots, but not for what is loaded', () => {
  const holds = (parts: [number, number][]) => ({ holds: [{ place: 'cargo', parts: parts.map(([typeId, quantity]) => ({ typeId, quantity })) }] }) as unknown as Sheet;
  const main = loadOf(side([[GUN, 'high', 3], [RIG, 'rig', 1]], [[AMMO, 130]]), holds([[AMMO, 100]]));
  const refit = loadOf(side([[LAUNCHER, 'high', 3], [OTHER_RIG, 'rig', 1]], [[AMMO, 50]]), holds([[AMMO, 50]]));
  // The three launchers of 10 m³ and 100 of the ammunition, then the three guns of 5 m³ and all 130.
  expect(holdsNeeded([main, refit], (type) => ({ [GUN]: 5, [LAUNCHER]: 10, [AMMO]: 1 })[type] ?? 1000)).toEqual([130, 145]);
});
