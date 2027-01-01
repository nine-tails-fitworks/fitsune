import { describe, expect, test } from 'vitest';
import { bestOf, linesOf, mutationOf, readTyped, rollFor, sameRoll, shownDigits, unrolled, withBase, withValue, type Roll } from '../src/lib/bench/mutation.ts';
import { setMutation } from '../src/lib/bench/edit.ts';
import { readBack } from '../src/lib/bench/readback.ts';
import { abyssOf, valuesOf } from '../src/lib/sim/abyss.ts';
import { isWithin, rangeOf } from '../src/lib/sim/mutaplasmid.ts';
import { calculateFit, importKnown, type Fit } from '../src/lib/sim/engine.ts';
import { sheetOf } from '../src/lib/bench/sheet.ts';
import { exportEft, exportRolledEft } from '../src/lib/sim/export.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { losses } from '../src/lib/sim/losses.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { computeStats } from '../src/lib/sim/stats.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const idOf = (name: string) => sde.typeByName(name)!.id;
const read = (text: string) => importKnown(text, all5, sde).fit;
const nameOf = (id: number) => sde.type(id)!.name;
const web = (attributes?: [number, number][]) => ({ type_id: idOf('Abyssal Stasis Webifier'), ...(attributes && { mutation: { base: idOf('Stasis Webifier II'), attributes: new Map(attributes) } }) });
const line = (roll: Roll, id: number) => linesOf(roll, sde).find((one) => one.id === id)!;

describe('the window for the values of a mutated module', () => {
  test('shows the tightest mutaplasmid that all values fit into', () => {
    const plasmid = (values: [number, number][]) => nameOf(rollFor(web(values), sde)!.mutaplasmid.id);
    expect(plasmid([[6, 9], [20, -61], [50, 30], [54, 10_500]])).toBe('Decayed Stasis Webifier Mutaplasmid');
    expect(plasmid([[6, 7], [20, -61], [50, 30], [54, 11_400]])).toBe('Gravid Stasis Webifier Mutaplasmid');
    expect(plasmid([[6, 7], [20, -65.5], [50, 30], [54, 11_400]])).toBe('Unstable Stasis Webifier Mutaplasmid');
    // Nothing gives that, and it is shown as it is.
    const wild = rollFor(web([[20, -90]]), sde)!;
    expect(line(wild, 20)).toMatchObject({ value: -90, outside: true, better: true });
    expect(line(wild, 54)).toMatchObject({ value: 10_000, base: 10_000, change: 0, better: null });
  });

  test('says what is better, also where less is or the value is below zero', () => {
    const roll = rollFor(web([[6, 9], [20, -66], [50, 27], [54, 9_000]]), sde)!;
    const about = (id: number) => { const { change, better } = line(roll, id); return [Math.round(change), better]; };
    expect(about(20)).toEqual([10, true]);
    expect(about(50)).toEqual([-10, true]);
    expect(about(6)).toEqual([50, false]);
    expect(about(54)).toEqual([-10, false]);
    expect(line(roll, 20)).toMatchObject({ min: expect.closeTo(-66, 3), max: expect.closeTo(-54, 3), unit: '%' });
  });

  test('an unknown roll starts with the values of the module that stands in, an ordinary one with its own', () => {
    const unknown = rollFor(web(), sde)!;
    expect([unknown.base.id, linesOf(unknown, sde).every(({ change }) => change === 0)]).toEqual([abyssOf(sde, idOf('Abyssal Stasis Webifier'))!.assumed.id, true]);
    const levels = unknown.bases.map(({ attributes }) => attributes.get(633) ?? 0);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    const ordinary = rollFor({ type_id: idOf('Stasis Webifier II') }, sde)!;
    expect([nameOf(ordinary.typeId), ordinary.base.name]).toEqual(['Abyssal Stasis Webifier', 'Stasis Webifier II']);
    expect(rollFor({ type_id: idOf('Warp Core Stabilizer I') }, sde)).toBeUndefined();
  });

  test('another base takes along what was not rolled', () => {
    const roll = rollFor(web([[6, 6], [20, -63], [50, 30], [54, 10_000]]), sde)!;
    const [fed] = roll.bases.filter(({ name }) => name === 'Federation Navy Stasis Webifier') as [typeof roll.base];
    const other = withBase(roll, fed, sde);
    expect([other.values.get(20), other.values.get(54)]).toEqual([-63, fed.attributes.get(54)]);
  });

  const asked = (roll: Roll) => ({ ...web(), slot: { type: 'medium', index: 0 }, quantity: 1, state: 'active', mutation: mutationOf(roll)! }) as const;
  const fitWith = (roll: Roll): Fit => ({ name: 'x', ship: { type_id: idOf('Hurricane') }, character: { skills: all5 }, items: [asked(roll)] });
  const ABYSSAL_WEB = idOf('Abyssal Stasis Webifier');

  test('what nobody says stays unknown, also in the stored text', () => {
    const unknown = rollFor(web(), sde)!;
    expect([unknown.known, mutationOf(unknown), mutationOf(unrolled(bestOf(unknown, sde)))]).toEqual([false, null, null]);
    const one = withValue(unknown, 20, -62);
    expect(mutationOf(one)).toEqual({ base: ABYSSAL_WEB, attributes: new Map([[20, -62]]) });
    const { fit, lost } = readBack(fitWith(one), sde);
    expect([lost, valuesOf(fit.items[0]!)]).toEqual([[], new Map([[20, -62]])]);
    // It counts like the one that stands in, with this value, and the page says so.
    const base = abyssOf(sde, ABYSSAL_WEB)!.assumed;
    const calc = calculateFit(fit, { validate: true });
    expect([20, 54].map((id) => calc.items[0]!.attributes.get(id)!.base)).toEqual([-62, base.attributes.get(54)]);
    const { withoutValues, racks } = sheetOf(fit, calc, sde);
    expect(withoutValues).toEqual([`Abyssal Stasis Webifier (wie ${base.name})`]);
    expect(racks.flatMap(({ slots }) => slots.flatMap(({ part }) => part?.mutated ?? []))).toEqual([`Abyss-Modul, unbekannte Werte wie ${base.name}`]);
    // The window finds it again as it was left.
    const again = rollFor(fit.items[0]!, sde)!;
    expect([again.known, again.base, [...again.given]]).toEqual([false, base, [20]]);
    expect(exportRolledEft(fit)).toBeNull();
    expect(exportEft(fit)).toContain('Abyssal Stasis Webifier');
  });

  test('a module somebody has chosen is known, and its own values with it', () => {
    const unknown = withValue(rollFor(web(), sde)!, 20, -62);
    const chosen = withBase(unknown, unknown.base, sde);
    expect(mutationOf(chosen)).toEqual({ base: unknown.base.id, attributes: new Map([...unrolled(chosen).values, [20, -62]]) });
    expect(readBack(fitWith(chosen), sde).lost).toEqual([]);
    expect(mutationOf(withBase(chosen, null, sde))).toEqual(mutationOf(unknown));
  });

  test('a value its base does not have gets no line', () => {
    expect(linesOf(rollFor(web([[20, -66], [64, 1.1]]), sde)!, sde).map(({ id }) => id)).not.toContain(64);
  });

  test('numbers are read as Germans and as others write them, and what can be both is not guessed', () => {
    const gyro = rollFor({ type_id: idOf('Gyrostabilizer II') }, sde)!;
    const damage = line(gyro, 64);
    for (const text of ['1.123', '1,123', '1.12', ' 1,12 ', '1,1230']) expect(readTyped(text, damage), text).toBeCloseTo(Number(text.replace(',', '.')), 6);
    const range = line(rollFor(web(), sde)!, 54);
    for (const text of ['10.500', '10,500', '10500', '10.500,0', '10,500.0']) expect(readTyped(text, range), text).toBe(10_500);
    expect(['-60', '−60,5', '- 60.5'].map((text) => readTyped(text, line(rollFor(web(), sde)!, 20)))).toEqual([-60, -60.5, -60.5]);
    // Outside the range, but only one of them is near it. Then none is.
    expect([readTyped('4.500', damage), readTyped('8.500', range)]).toEqual([4.5, 8500]);
    expect(readTyped('45.250', damage)).toBe('Nicht eindeutig: 45,25 oder 45250? Schreibe die Zahl so.');
    expect(readTyped('45.123', damage)).toBe('Nicht eindeutig: 45,1230 oder 45123? Schreibe die Zahl so.');
    expect(readTyped('0.500', damage)).toBe(0.5);
    for (const text of ['', 'viel', '1.2.3', '1,12,3', '1.234,5,6', '1e5', '9'.repeat(400), '--1']) expect(readTyped(text, damage), text).toBe('Bitte eine Zahl eingeben.');
  });

  test('for every mutated type the best values are better, allowed, and stay after a way through the texts', () => {
    const types = [...sde.types()].filter(({ id }) => abyssOf(sde, id));
    expect(types).toHaveLength(97);
    for (const { id, name, categoryId } of types) {
      const unknown = rollFor({ type_id: id }, sde)!;
      const start = withBase(unknown, unknown.base, sde);
      const best = bestOf(start, sde);
      const lines = linesOf(best, sde);
      expect(lines.length, name).toBeGreaterThan(0);
      for (const one of lines) {
        expect(one.better, `${name}, ${one.label}`).not.toBe(false);
        expect(one.outside, `${name}, ${one.label}`).toBe(false);
        // The shown numbers lead back to the same values, also when they are typed in as they are written.
        expect(one.rawOf(one.value)).toBeCloseTo(best.values.get(one.id)!, 5);
        expect(isWithin(rangeOf(best.base, best.mutaplasmid, one.id), one.rawOf(Number(one.max.toFixed(shownDigits(one)))))).toBe(true);
      }
      expect(linesOf(unrolled(best), sde).every(({ change }) => change === 0), name).toBe(true);
      const slot = categoryId === 18 ? ({ type: 'drone_bay' } as const) : ({ type: slotOf(id), index: 0 } as const);
      const fit: Fit = { name: 'x', ship: { type_id: idOf('Naglfar') }, character: { skills: all5 }, items: [{ type_id: id, slot, quantity: 1, state: 'online', mutation: mutationOf(best)! }] };
      expect(readBack(fit, sde).lost, name).toEqual([]);
      const again = read(exportRolledEft(fit)!);
      expect(again.items.map((item) => [item.type_id, item.mutation?.base, valuesOf(item)]), name).toEqual([[id, best.base.id, best.values]]);
    }
  });
});

const slotOf = (id: number) => {
  const { effectIds } = abyssOf(sde, id)!.assumed;
  return effectIds.has(12) ? 'high' : effectIds.has(13) ? 'medium' : 'low';
};

describe('changing the fit', () => {
  const fit = read('[Hurricane, x]\nGyrostabilizer II\nGyrostabilizer II\n\nStasis Webifier II\nStasis Webifier II\n\n425mm AutoCannon II, Hail M');
  const mutate = (index: number, indexes = [index], fitted = fit) => {
    const now = rollFor(fitted.items[index]!, sde)!;
    const roll = bestOf(withBase(now, now.base, sde), sde);
    return setMutation(fitted, indexes, roll.typeId, mutationOf(roll));
  };
  const at = (name: string) => fit.items.findIndex(({ type_id }) => nameOf(type_id) === name);

  test('one or all equal ones, and back', () => {
    const gyro = at('Gyrostabilizer II');
    expect(sameRoll(fit, gyro)).toHaveLength(2);
    const one = mutate(gyro);
    expect(sameRoll(one, gyro)).toEqual([gyro]);
    const both = mutate(gyro, sameRoll(fit, gyro));
    expect(sameRoll(both, gyro)).toHaveLength(2);
    const dps = (some: Fit) => computeStats(some).dps.total;
    expect(dps(one)).toBeGreaterThan(dps(fit));
    expect(dps(both)).toBeGreaterThan(dps(one));
    expect(setMutation(both, sameRoll(both, gyro), idOf('Gyrostabilizer II'), null)).toEqual(fit);
  });

  test('the EFT keeps values, empty slots, ammunition and what is beside them', () => {
    const webs = at('Stasis Webifier II');
    const mixed = mutate(at('Gyrostabilizer II'), undefined, mutate(webs + 1));
    expect(losses(mixed, read(exportEft(mixed)))).toEqual(['mutation']);
    expect(exportEft(mixed)).toContain('Stasis Webifier II\nStasis Webifier II\n');
    expect(exportRolledEft(fit)).toBeNull();
    const text = exportRolledEft(mixed)!;
    expect(text).toContain('Stasis Webifier II\nStasis Webifier II [2]\n');
    const again = read(text);
    expect(losses(mixed, again)).toEqual([]);
    expect(calculateFit(again).items.length).toBe(mixed.items.length);
    expect(computeStats(again).dps.total).toBeCloseTo(computeStats(mixed).dps.total, 6);
    // Beside one whose values nobody knows.
    const unknown = read('[Hurricane, x]\n\nAbyssal Stasis Webifier\nAbyssal Stasis Webifier');
    const known = mutate(1, [1], unknown);
    expect(read(exportRolledEft(known)!).items.map(({ mutation }) => mutation?.base !== undefined)).toEqual([false, true]);
  });

  test('drones each get a line', () => {
    const drones = read('[Vexor, x]\n\n\n\n\nHammerhead II x5\nHobgoblin II x3');
    const mutated = mutate(0, sameRoll(drones, 0), drones);
    const again = read(exportRolledEft(mutated)!);
    const count = (some: Fit, name: string) => some.items.reduce((sum, { type_id, quantity = 1 }) => (nameOf(type_id) === name ? sum + quantity : sum), 0);
    expect([count(again, 'Medium Mutated Drone'), count(again, 'Hobgoblin II')]).toEqual([5, 3]);
    expect(losses(mutated, again)).not.toContain('mutation');
    expect(computeStats(again).dps.drones).toBeCloseTo(computeStats(mutated).dps.drones, 6);
  });
});
