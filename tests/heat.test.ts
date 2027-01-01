import { expect, test } from 'vitest';
import { setState } from '../src/lib/bench/edit.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { calculateFit, importFit, withPilot, type Fit } from '../src/lib/sim/engine.ts';
import { burnOut, burnSpan as burnSteps, heatAt, hitChance, LONGEST, rackOf, type Burn, type Rack } from '../src/lib/sim/heat.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { within } from './limit.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const read = (text: string) => importFit(text, all5).fit;
const indexesOf = (fit: Fit, name: string) => fit.items.flatMap(({ type_id }, i) => (sde.type(type_id)!.name === name ? [i] : []));
const heated = (fit: Fit, indexes: number[]) => setState(fit, indexes, 'overload');
const rackAt = (fit: Fit, index: number) => rackOf(fit, calculateFit(fit), index)!;
/** All steps at once. */
function done<T>(steps: Generator<undefined, T>): T {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}
/** The time for most of those that burn has a test of its own. */
const spanOf = (burn: Burn | null) => burn && { share: burn.share, from: burn.from, to: burn.to };
const burnSpan = (rack: Rack) => spanOf(done(burnSteps(rack)));
const burnAt = (fit: Fit, index: number) => spanOf(done(burnOut(fit, calculateFit(fit), index)));

/** At once as hot as it gets, and with `online` 1 of 1 every cycle hits what is there. */
const HOT = { multiplier: 1e6, online: 1, slots: 1, attenuation: 0.5 };
const hot = (cycle: number, damage: number, slot = 0, hp = 40) => ({ slot, hp, hot: { cycle, damage, heats: 1 } });
/** Lasts as long as anybody asks. */
const TOUGH = 1e9;

test('a rack heats up as in the examples of the EVE University wiki', () => {
  expect(heatAt(0.01, 69.3)).toBeCloseTo(0.5, 3);
  expect(heatAt(0.01, 230.3)).toBeCloseTo(0.9, 3);
  // A Catalyst with eight Light Neutron Blaster II.
  expect(heatAt(0.85 * 0.16, 5.1)).toBeCloseTo(0.5, 2);
  expect(heatAt(0.85 * 0.16, 16.9)).toBeCloseTo(0.9, 2);
});

test('the chance of a hit is the one of the wiki: an Enyo with one empty slot at 60 % heat', () => {
  const fit = read(`[Enyo, x]\n${'Damage Control II\n'.repeat(4)}\n${'Warp Scrambler I\n'.repeat(3)}\n${'Light Neutron Blaster II\n'.repeat(4)}`);
  const rack = rackAt(heated(fit, [indexesOf(fit, 'Warp Scrambler I')[0]!]), indexesOf(fit, 'Warp Scrambler I')[0]!);
  expect([rack.online, rack.slots]).toEqual([11, 14]);
  expect([0, 1, 2].map((distance) => hitChance(0.6, rack, distance))).toEqual([0.471, 0.236, 0.118].map((chance) => expect.closeTo(chance, 3)));
});

test('when every cycle hits, the hits are counted', () => {
  // 40 HP by 10 each: the fourth.
  expect(burnSpan({ ...HOT, modules: [hot(5, 10)] })).toEqual({ share: 1, from: 20, to: 20 });
  // The engine gives 9.9999998 for 10, and that is no fifth hit.
  expect(burnSpan({ ...HOT, modules: [hot(5, 9.9999998)] })).toEqual({ share: 1, from: 20, to: 20 });
  expect(burnSpan({ ...HOT, modules: [hot(5, 9.9)] })).toEqual({ share: 1, from: 25, to: 25 });
  // Two at once, the second one with a cycle of its own: 15 at 4 s, 10 at 5 s is too little, 15 at 8 s.
  expect(burnSpan({ ...HOT, online: 2, slots: 2, attenuation: 1, modules: [hot(4, 15), hot(5, 10, 1, TOUGH)] })).toEqual({ share: 1, from: 8, to: 8 });
});

test('one that has burned out hits and heats no more', () => {
  // The one beside it hits both every 5 s and is gone after the second time. The first has 20 HP left and is not hit again.
  expect(burnSpan({ ...HOT, online: 2, slots: 2, attenuation: 1, modules: [{ slot: 0, hp: 40 }, hot(5, 10, 1, 20)] })).toEqual({ share: 0, from: null, to: null });
  expect(burnSpan({ ...HOT, online: 2, slots: 2, attenuation: 1, modules: [{ slot: 0, hp: 20 }, hot(5, 10, 1, 20)] })).toEqual({ share: 1, from: 10, to: 10 });
  // Two that heat alike, the other one gone after a second: from then on the heat grows half as fast.
  const alone = burnSpan({ ...HOT, multiplier: 0.002, online: 1e6, slots: 1e6, modules: [hot(10, 40)] })!;
  const beside = burnSpan({ ...HOT, multiplier: 0.002, online: 1e6, slots: 1e6, attenuation: 1e-12, modules: [hot(10, 40), hot(1, 0.001, 5, 0.0005)] })!;
  expect(Math.abs(beside.from! - alone.from!)).toBeLessThanOrEqual(10);
});

test('with a chance of one half it is what can be counted by hand', () => {
  // One hit is enough. After n cycles 1 - 1/2^n: 50 % after the first, 93.75 % after the fourth.
  expect(burnSpan({ ...HOT, slots: 2, modules: [hot(3, 40)] })).toEqual({ share: 1, from: 3, to: 12 });
  // The same from the slot beside it.
  expect(burnSpan({ ...HOT, modules: [{ slot: 0, hp: 40 }, hot(3, 40, 1, TOUGH)] })).toEqual({ share: 1, from: 3, to: 12 });
  // One that is gone after two cycles: in one case of four its neighbour is not hit. The share is thrown, 2000 times.
  const twice = done(burnSteps({ ...HOT, online: 2, slots: 2, modules: [{ slot: 0, hp: 40 }, hot(3, 40, 1, 80)] }));
  expect(twice).toMatchObject({ mostly: 3, share: expect.closeTo(0.75, 1), from: 3, to: null });
});

test('a cold rack hits less at first', () => {
  // The heat after each cycle is 50, 75 and 87.5 %. Burnt: 50, 87.5 and 98.4 %.
  expect(burnSpan({ multiplier: Math.LN2 / 10, online: 1, slots: 1, attenuation: 1, modules: [hot(10, 40)] })).toEqual({ share: 1, from: 10, to: 30 });
});

test('what lasts longer than an hour has no end here', () => {
  expect(burnSpan({ ...HOT, online: 1e-9, modules: [hot(5, 1)] })).toEqual({ share: 0, from: null, to: null });
  expect(burnSpan({ ...HOT, slots: 5, modules: [hot(900, 40)] })).toMatchObject({ from: 900, to: null });
  expect(LONGEST).toBe(3600);
});

test('invented values cannot hold up the page, and get no answer instead of a wrong one', () => {
  const eight = (one: (i: number) => ReturnType<typeof hot>) => ({ ...HOT, multiplier: 0.01, online: 1, slots: 20, attenuation: 0.8, modules: Array.from({ length: 8 }, (_, i) => one(i)) });
  const start = performance.now();
  expect(burnSpan(eight((i) => hot(0.001, 1e-6 * (i + 1), i)))).toBeNull();
  expect(burnSpan(eight((i) => hot(1 + i / 7, 0.0123 * (i + 1), i)))).toBeNull();
  expect(performance.now() - start).toBeLessThan(1000);
  for (const wrong of [NaN, 0, Infinity]) {
    expect(burnSpan(eight((i) => hot(5, 1, i, wrong)))).toBeNull();
    expect(burnSpan(eight((i) => hot(wrong, 1, i)))).toBeNull();
    expect(burnSpan(eight((i) => hot(5, wrong, i)))).toBeNull();
    expect(burnSpan({ ...HOT, multiplier: wrong, modules: [hot(5, 10)] })).toBeNull();
  }
});

const GUN = '650mm Artillery Cannon II';
const HURRICANE = `[Hurricane, x]\nGyrostabilizer II\n\n10MN Afterburner II\nLarge Shield Extender II\n\n${`${GUN}, EMP M\n`.repeat(3)}`;

test('hull, skills, neighbours and empty or offline slots come from the fit', () => {
  const fit = read(HURRICANE);
  const guns = indexesOf(fit, GUN);
  const [drive] = indexesOf(fit, '10MN Afterburner II');
  const [extender] = indexesOf(fit, 'Large Shield Extender II');
  const all = heated(fit, guns);
  const rack = rackAt(all, guns[1]!);
  // 6 online of 7 + 4 + 6 slots and 3 rigs. T2 heats with 2 % each, a battlecruiser with 0.65 of it.
  expect([rack.online, rack.slots]).toEqual([6, 20]);
  expect(rack.multiplier).toBeCloseTo(0.65, 6);
  expect(rack.attenuation).toBeCloseTo(0.79, 6);
  // The one that is asked for comes first. 1.9 less 25 % by Thermodynamics V. The cycle is the shorter one of an overheated gun.
  expect(rack.modules).toEqual([1, 0, 2].map((slot) => ({ slot, hp: 40, hot: { heats: expect.closeTo(0.02, 6), damage: expect.closeTo(1.9 * 0.75, 5), cycle: expect.closeTo(4.714, 3) } })));
  const untrained = withPilot(all, all5, {});
  expect(rackAt(untrained, guns[1]!).modules[0]!.hot!.damage).toBeCloseTo(1.9, 5);

  // Each rack is its own.
  expect(burnAt(all, drive!)).toBeNull();
  const both = heated(all, [drive!]);
  expect(burnAt(both, guns[1]!)).toEqual(burnAt(all, guns[1]!));
  // The drive burns out before most of what stands beside it, and that is not hit any more then.
  expect(burnAt(both, drive!)!.share).toBe(1);
  expect(burnAt(both, extender!)!.share).toBeLessThan(0.9);
  // Alone it lasts longest, and an offline module counts like an empty slot.
  const middle = burnAt(all, guns[1]!)!;
  expect(burnAt(heated(fit, [guns[1]!]), guns[1]!)!.from).toBeGreaterThan(middle.from!);
  const off = setState(all, [extender!], 'offline');
  const without = { ...all, items: all.items.filter((_, i) => i !== extender) };
  expect(burnAt(off, guns[1]!)).toEqual(burnAt(without, guns[1]! - (guns[1]! > extender! ? 1 : 0)));
  expect(burnAt(off, guns[1]!)!.from).toBeGreaterThan(middle.from!);
  expect(burnAt(fit, guns[1]!)).toBeNull();
});

test('the only slot of a rack has no neighbours, and what is in it burns out all the same', () => {
  const fit = heated(read('[Venture, x]\nSmall Armor Repairer II'), [0]);
  expect(rackAt(fit, 0).attenuation).toBe(0);
  expect(burnAt(fit, 0)).toMatchObject({ share: 1, from: expect.any(Number) });
});

test('when only some burn out, it is said after which time most of those do', () => {
  // Two hits are needed, with a chance of 1/8 each, and the other one is gone after its fourth: 1 - (7/8)^4 - 4/8 (7/8)^3 = 7.9 % burn.
  const rack = { ...HOT, attenuation: 1 / 8, modules: [{ slot: 0, hp: 20 }, hot(5, 10, 1, 40)] };
  expect(done(burnSteps(rack))).toMatchObject({ share: expect.closeTo(0.079, 1), from: null, mostly: 10 });
});

test('it lets others have a turn', () => {
  const steps = burnSteps({ multiplier: 0.01, online: 8, slots: 20, attenuation: 0.8, modules: Array.from({ length: 8 }, (_, i) => hot(3 + i / 7, 1.4, i)) });
  let [turns, longest] = [0, 0];
  for (let end = false; !end; turns++) {
    const start = performance.now();
    end = steps.next().done!;
    longest = Math.max(longest, performance.now() - start);
  }
  expect(turns).toBeGreaterThan(100);
  expect(longest).toBeLessThan(within(20));
});
