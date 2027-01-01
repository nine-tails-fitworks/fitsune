import { describe, expect, test } from 'vitest';
import { breather, remediesFor, type LimitKey, type Remedies } from '../src/lib/bench/implants.ts';
import { FITTING_ATTR } from '../src/lib/sim/attributes.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { calculateFit, importFit, withImplants, withPilot, type Fit } from '../src/lib/sim/engine.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { attr, computeStats } from '../src/lib/sim/stats.ts';
import { freeText, overText, shareOver } from '../src/lib/bench/texts.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const id = (name: string) => sde.typeByName(name)!.id;
const [LSE, MSE, AB, MWD, SCRAM, HARDENER] = ['Large Shield Extender II', 'Medium Shield Extender II', '10MN Afterburner II', '50MN Microwarpdrive II', 'Warp Scrambler II', 'Multispectrum Shield Hardener II'];
const caracal = (systems: number, ...mids: (string | undefined)[]) =>
  importFit(`[Caracal, x]\n${'Ballistic Control System II\n'.repeat(systems)}\n${mids.join('\n')}\n\n${'Heavy Missile Launcher II\n'.repeat(5)}`, all5).fit;
const EG = (n: number) => `Inherent Implants 'Squire' Power Grid Management EG-60${n}`;
const EE = (n: number) => `Zainou 'Gypsy' CPU Management EE-60${n}`;
const LE = (n: number) => `Zainou 'Gnome' Launcher CPU Efficiency LE-60${n}`;
const SU = (n: number) => `Zainou 'Gnome' Shield Upgrades SU-60${n}`;
const [CA1, CA2, CA3, CA4] = [1, 2, 3, 4].map((n) => `Genolution Core Augmentation CA-${n}`) as [string, string, string, string];

const find = (fit: Fit, key: LimitKey) => remediesFor({ sde, flown: fit, stats: computeStats(fit) }, key, async () => {});
const names = ({ options }: Remedies) => options.map(({ parts }) => parts.map(({ name }) => name).join(' + '));
const sixes = (name: (n: number) => string) => [1, 2, 3, 4, 5, 6].map(name);

/**
 * The same without the engine calculating an implant: percent on the output of the ship, or off what the modules need. The
 * numbers are those of the game: 1 to 6 % for the series, 1.5 % for Genolution, which the set makes 1.5 times (CA-1) or 1.4 times (CA-2) as much.
 */
function byHand(fit: Fit, key: 'cpu' | 'powergrid') {
  const { used, total } = computeStats(fit).resources[key];
  const calc = calculateFit(fit);
  const need = (effect: (typeId: number) => boolean) =>
    fit.items.reduce((sum, { type_id }, i) => (effect(type_id) ? sum + attr(calc.items[i], key === 'cpu' ? FITTING_ATTR.cpu : FITTING_ATTR.power) : sum), 0);
  const more = key === 'cpu' ? EE : EG;
  const less = key === 'cpu' ? LE : SU;
  const lighter = need((typeId) => sde.type(typeId)!.name.includes(key === 'cpu' ? 'Launcher' : 'Shield Extender'));
  const free = new Map([
    ...[1, 2, 3, 4, 5, 6].flatMap((n): [string, number][] => [[more(n), total * (1 + n / 100) - used], [less(n), total - used + (lighter * n) / 100]]),
    (key === 'cpu' ? [CA2!, total * 1.021 - used] : [CA1!, total * 1.0225 - used]) as [string, number],
  ]);
  return new Map([...free].filter(([, left]) => left >= -1e-6).sort((a, b) => a[1] - b[1]));
}
function expectByHand(found: Remedies, expected: Map<string, number>) {
  expect(new Set(names(found))).toEqual(new Set(expected.keys()));
  for (const { parts, free } of found.options) expect(free, parts[0]!.name).toBeCloseTo(expected.get(parts[0]!.name)!, 2);
  expect(found.options.map(({ free }) => free)).toEqual(found.options.map(({ free }) => free).sort((a, b) => a - b));
}

describe('implants for a limit', () => {
  test('powergrid over by a little: everything that is enough, the weakest first', async () => {
    const fit = caracal(2, LSE, LSE, MSE, AB);
    const found = await find(fit, 'powergrid');
    expectByHand(found, byHand(fit, 'powergrid'));
    expect(names(found)[0]).toBe(SU(2));
    expect(names(found)).toEqual(expect.arrayContaining([...sixes(EG), CA1]));
    expect(found.options[0]).toMatchObject({ parts: [{ slot: 6, replaces: null }], both: false, worse: [], skills: [] });
  });

  test('CPU over: more output and less need', async () => {
    const fit = caracal(4, SCRAM, AB, HARDENER, HARDENER, HARDENER);
    const { cpu, powergrid } = computeStats(fit).resources;
    expect([cpu.used > cpu.total, powergrid.used > powergrid.total]).toEqual([true, false]);
    const found = await find(fit, 'cpu');
    expectByHand(found, byHand(fit, 'cpu'));
    expect(names(found)).toContain(EE(6));
  });

  test('over by more than one can give: two in different slots', async () => {
    const fit = caracal(2, LSE, LSE, LSE, SCRAM);
    const { used, total } = computeStats(fit).resources.powergrid;
    expect(used / total).toBeGreaterThan(1.06);
    const found = await find(fit, 'powergrid');
    expect(names(found)).toEqual([4, 5, 6].map((n) => `${EG(n)} + ${CA1}`));
    expect(found.options.map(({ free }) => free)).toEqual([4, 5, 6].map((n) => expect.closeTo(total * (1 + n / 100) * 1.0225 - used, 2)));
  });

  test('over by much: says what is still missing with the best', async () => {
    const fit = importFit(`[Hurricane, x]\n${'800mm Steel Plates II\n'.repeat(4)}\n\n${'720mm Howitzer Artillery II\n'.repeat(4)}`, all5).fit;
    const { used, total } = computeStats(fit).resources.powergrid;
    expect(await find(fit, 'powergrid')).toEqual({ options: [], best: { missing: expect.closeTo(used - total * 1.06 * 1.0225, 2), count: 2 }, pushes: null });
  });

  test('both over: what solves both stands first and is marked, then the list of each', async () => {
    const fit = caracal(4, MWD, MWD, SCRAM, HARDENER);
    const { cpu, powergrid } = computeStats(fit).resources;
    expect(Math.min(cpu.used - cpu.total, powergrid.used - powergrid.total)).toBeGreaterThan(0);
    for (const key of ['cpu', 'powergrid'] as const) {
      const found = await find(fit, key);
      const both = found.options.filter(({ both }) => both);
      // CA-1 gives 2.25 % of the 2.67 % that are missing, but with CA-2 the set gives 3.15 %.
      expect(new Set(both.map(({ parts }) => parts.map(({ name }) => name).toSorted().join(' + ')))).toEqual(new Set([`${CA1} + ${CA2}`, ...[3, 4, 5, 6].map((n) => [EG(n), CA2!].toSorted().join(' + '))]));
      expect(found.options.slice(0, both.length)).toEqual(both);
      expectByHand({ ...found, options: found.options.slice(both.length) }, byHand(fit, key));
    }
  });

  test('a slot that is taken: names what goes and what gets worse, and leaves out what breaks another rule', async () => {
    const fit = caracal(4, MWD, MWD, SCRAM, HARDENER);
    const worn = withImplants(fit, [id(EE(6))], sde);
    const { cpu, powergrid } = computeStats(worn).resources;
    expect([cpu.used > cpu.total, powergrid.used > powergrid.total]).toEqual([false, true]);
    // The powergrid implants go into the slot of the one that keeps the CPU below its limit, so none is enough alone. With CA-2
    // for the CPU they are, and CA-1 and CA-2 together give 3.15 % and leave the slot alone.
    const pairs = await find(worn, 'powergrid');
    expect(new Set(pairs.options.map(({ parts }) => parts.map(({ name }) => name).toSorted().join(' + ')))).toEqual(new Set([CA2, CA3, CA4].map((other) => `${CA1} + ${other}`).concat([3, 4].map((n) => [EG(n), CA2].toSorted().join(' + ')))));
    // CA-3 and CA-4 change nothing alone, but they make CA-1 stronger.
    expect(names(pairs).slice(0, 2).map((one) => one.split(' + ').toSorted().join(' + '))).toEqual([`${CA1} + ${CA4}`, `${CA1} + ${CA3}`]);
    for (const { parts, both, free } of pairs.options) {
      const eg = [3, 4].find((n) => parts.some(({ name }) => name === EG(n)));
      const set = 1.5 * 1.5 * (sde.type(parts.find(({ name }) => name !== CA1)!.typeId)!.attributes.get(1799) ?? 1);
      expect(both).toBe(false);
      expect(parts.flatMap(({ replaces }) => replaces ?? [])).toEqual(eg ? [EE(6)] : []);
      expect(free).toBeCloseTo(powergrid.total * (1 + (eg ?? set) / 100) - powergrid.used, 2);
    }

    const roomy = withImplants(caracal(2, LSE, LSE, MSE, AB), [id(EE(3))], sde);
    const [first] = (await find(roomy, 'powergrid')).options;
    expect(first).toMatchObject({ parts: [{ name: SU(2), slot: 6, replaces: EE(3) }], worse: ['CPU −16,1 tf'] });
  });

  test('says so when what helps pushes the other one over its limit', async () => {
    const tight = caracal(4, LSE, LSE, LSE, HARDENER, HARDENER);
    // Only slot 6 is left to help, and there is what keeps the CPU below its limit.
    const full = withImplants(tight, [EE(6), CA1, CA2, CA3, CA4].map(id), sde);
    const { cpu, powergrid } = computeStats(full).resources;
    expect([cpu.used > cpu.total, powergrid.used > powergrid.total]).toEqual([false, true]);
    expect(await find(full, 'powergrid')).toEqual({ options: [], best: null, pushes: 'cpu' });
    // Here two are left that help and are not enough. Without the rule about the CPU others would do more.
    const found = await find(withImplants(tight, [id(EE(6))], sde), 'powergrid');
    expect(found).toMatchObject({ options: [], best: { count: 2 }, pushes: 'cpu' });
  });

  test('is calculated with the pilot, and says what the pilot lacks', async () => {
    const raw = importFit(`[Caracal, x]\n\n${LSE}\n${LSE}\n${MSE}\n\n${'Heavy Missile Launcher I\n'.repeat(3)}`, all5).fit;
    const fit = withPilot(raw, all5, {});
    const { powergrid } = computeStats(fit).resources;
    expect(powergrid.used).toBeGreaterThan(powergrid.total);
    expect(computeStats(raw).resources.powergrid.used).toBeLessThan(powergrid.total);
    const found = await find(fit, 'powergrid');
    expectByHand(found, byHand(fit, 'powergrid'));
    for (const { parts: [part], skills } of found.options) {
      const type = sde.type(part!.typeId)!;
      // Cybernetics itself needs Science 3.
      expect(new Set(skills), part!.name).toEqual(new Set(['Science 3', `Cybernetics ${type.attributes.get(277)}`]));
    }
  });

  test('nothing helps where no implant matters', async () => {
    const fit = importFit('[Rifter, x]\n\n\n\nSmall Projectile Burst Aerator II\nSmall Projectile Burst Aerator II\nSmall Projectile Burst Aerator II', all5).fit;
    expect(await find(fit, 'calibration')).toEqual({ options: [], best: null, pushes: null });
  });

  test('changes nothing, only offers what the market has, and stops when nobody waits any more', async () => {
    const fit = caracal(2, LSE, LSE, MSE, AB);
    const before = structuredClone(fit);
    const found = await find(fit, 'powergrid');
    expect(fit).toEqual(before);
    for (const { typeId } of found.options.flatMap(({ parts }) => parts)) expect(sde.type(typeId)).toMatchObject({ published: true, marketGroupId: expect.any(Number) });
    // The same game data, but this one is not on the market.
    const without = new Proxy(sde, {
      get: (_, name) => {
        if (name === 'typesInCategory') return (category: number) => [...sde.typesInCategory(category)].map((type) => (type.id === id(SU(2)) ? { ...type, marketGroupId: undefined } : type));
        const value: unknown = Reflect.get(sde, name, sde);
        return typeof value === 'function' ? value.bind(sde) : value;
      },
    });
    const fewer = await remediesFor({ sde: without, flown: fit, stats: computeStats(fit) }, 'powergrid', async () => {});
    expect(names(fewer)).toEqual(names(found).filter((name) => name !== SU(2)));
    const gone = new AbortController();
    const rest = breather(gone.signal);
    let rests = 0;
    const asked = remediesFor({ sde, flown: fit, stats: computeStats(fit) }, 'powergrid', async () => {
      if (++rests === 5) gone.abort();
      await rest();
    });
    await expect(asked).rejects.toThrow(/abort/i);
    expect(rests).toBe(5);
  });
});

describe('how much is too much', () => {
  test('in percent of what the ship has', () => {
    expect(shareOver({ used: 1458.3, total: 1400 })).toEqual({ all: '104,2 %', over: '4,2 %' });
    expect(shareOver({ used: 4123.4, total: 100 })).toEqual({ all: '4.123,4 %', over: '4.023,4 %' });
  });
  test('never zero when it is over, and no percent of nothing', () => {
    expect(shareOver({ used: 1000.4, total: 1000 })).toEqual({ all: '100,0 %', over: '< 0,1\u00a0%' });
    expect(shareOver({ used: 1000.6, total: 1000 })!.over).toBe('0,1 %');
    expect(shareOver({ used: 45, total: 0 })).toBeNull();
    expect(overText({ used: 45, total: 0 }, 'm³')).toBe('45\u00a0m³ zu viel');
  });
  test('with the same amount as in the free rest', () => {
    const load = { used: 1458.24, total: 1400 };
    expect(overText(load, 'MW')).toBe('58,3\u00a0MW zu viel (4,2 %)');
    expect(freeText(load, 'MW')).toBe('−58,3 frei von 1.400,0\u00a0MW');
    expect(freeText({ used: 900, total: 400 }, 'Pkt.')).toBe('−500 frei von 400\u00a0Pkt.');
  });
});
