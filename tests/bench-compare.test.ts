import { expect, test } from 'vitest';
import { catalogOf } from '../src/lib/bench/catalog.ts';
import { compareFits, compareStats } from '../src/lib/bench/compare.ts';
import { bestRange, chargeGroups, loadBest, loadCharge, ownTarget, slotKey, usable, valueOf } from '../src/lib/bench/loaded.ts';
import { compareParts } from '../src/lib/bench/compareparts.ts';
import { setCharge, setState } from '../src/lib/bench/edit.ts';
import { number, numberIn, percent } from '../src/lib/bench/format.ts';
import { sheetOf } from '../src/lib/bench/sheet.ts';
import { calculateFit, importFit, withPilot, type Fit } from '../src/lib/sim/engine.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { computeStats, type FitStats } from '../src/lib/sim/stats.ts';
import { dpsAgainst, dpsCurve, reachOf, TARGETS } from '../src/lib/sim/target.ts';
import { readReferenceFits } from '../tools/pyfa-ref/reference-fits.ts';
import { compareCharges } from './compare-charges.ts';
import { within } from './limit.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const catalog = catalogOf(sde);
const read = (text: string) => importFit(text, all5).fit;
const reference = (name: string) => read(readReferenceFits().find((f) => f.name === name)!.text);
const id = (name: string) => sde.typeByName(name)!.id;
const indexesOf = (fit: Fit, name: string) => fit.items.flatMap(({ type_id }, i) => (type_id === id(name) ? [i] : []));
const groupsOf = (fit: Fit) => chargeGroups(fit, sde, sheetOf(fit, calculateFit(fit), sde));

const fit = reference('projectile-long-hurricane');
const guns = indexesOf(fit, '650mm Artillery Cannon II');
const charges = catalog.chargesFor(id('650mm Artillery Cannon II'));

test('every sort is compared against the target at the distance, the best one first', () => {
  const all = (km: number) => compareCharges(fit, guns, charges, TARGETS.cruiser, km * 1000);
  const at = (km: number, name: string) => all(km).find((c) => c.typeId === id(name))!.dps;
  expect(at(40, 'Tremor M')).toBeCloseTo(253.1, 0);
  expect(at(40, 'Quake M')).toBeCloseTo(182.8, 0);
  expect(at(10, 'Quake M')).toBeCloseTo(441.8, 0);
  expect(at(80, 'Tremor M')).toBeGreaterThan(at(80, 'Quake M'));
  expect(charges.length).toBeGreaterThan(30);
  expect(all(40)).toHaveLength(charges.length);
  const dps = all(40).map((c) => c.dps);
  expect(dps).toEqual(dps.toSorted((a, b) => b - a));
});

test('the volley arrives with the same share as the dps', () => {
  const [best] = compareCharges(fit, guns, [{ typeId: id('Tremor M') }], TARGETS.cruiser, 40_000);
  const loaded = loadCharge(fit, guns, id('Tremor M'));
  const paper = calculateFit(loaded.fit).items[guns[0]!]!.attributes;
  expect(best!.volley / best!.dps).toBeCloseTo(paper.get(-21)!.value / paper.get(-12)!.value, 3);
});

test('against much EM resistance EMP falls behind Fusion', () => {
  const [emp, fusion] = [id('EMP M'), id('Fusion M')];
  const order = (em: number) =>
    compareCharges(fit, guns, [{ typeId: emp }, { typeId: fusion }], { ...TARGETS.cruiser, resist: { ...TARGETS.cruiser.resist, em } }, 0);
  const dpsOf = (em: number, typeId: number) => order(em).find((c) => c.typeId === typeId)!.dps;
  expect(order(0.9)[0]!.typeId).toBe(fusion);
  expect(dpsOf(0.9, emp)).toBeLessThan(dpsOf(0, emp) / 1.5);
  expect(dpsOf(0.9, fusion)).toBeCloseTo(dpsOf(0, fusion), 5);
});

test('of two groups only the chosen one is loaded and counted', () => {
  const two = read('[Hurricane, Two]\n\n\n650mm Artillery Cannon II, EMP M\n650mm Artillery Cannon II, EMP M\n425mm AutoCannon II, EMP M');
  const [artillery, autocannon] = [indexesOf(two, '650mm Artillery Cannon II'), indexesOf(two, '425mm AutoCannon II')];
  expect(groupsOf(two)).toEqual([artillery, autocannon]);
  const loaded = loadCharge(two, artillery, id('Quake M'));
  expect(loaded.fit.items[autocannon[0]!]).toBe(two.items[autocannon[0]!]);
  const [quake] = compareCharges(two, artillery, [{ typeId: id('Quake M') }], TARGETS.cruiser, 1000);
  const others = loadCharge(two, autocannon, null);
  const alone = loadCharge(others.fit, artillery, id('Quake M'));
  expect(quake!.dps).toBeCloseTo(dpsAgainst(alone.fit, alone.calc, TARGETS.cruiser, 1000), 5);
  // The same guns with different charges are two groups.
  expect(groupsOf(setCharge(two, [artillery[0]!], id('Quake M')))).toHaveLength(3);
});

test('command bursts are loaded each for itself', () => {
  const burst = 'Shield Command Burst II';
  expect(groupsOf(read(`[Claymore, x]\n\n\n${burst}\n${burst}\n${burst}`))).toEqual([[0], [1], [2]]);
});

test('kept slots stay a group of their own as long as type and charge are the same', () => {
  const gun = '650mm Artillery Cannon II';
  const three = read(`[Hurricane, Three]\n\n\n${gun}, EMP M\n${gun}, EMP M\n${gun}, EMP M`);
  const sheet = sheetOf(three, calculateFit(three), sde);
  expect(chargeGroups(three, sde, sheet)).toEqual([[0, 1, 2]]);
  expect(chargeGroups(three, sde, sheet, [slotKey(three, 2)])).toEqual([[0, 1], [2]]);
  const mixed = setCharge(three, [1], id('Quake M'));
  expect(chargeGroups(mixed, sde, sheet, [1, 2].map((i) => slotKey(mixed, i)))).toEqual([[0], [1, 2]]);
});

test.each([
  ['650mm Artillery Cannon II', 'Tremor M', 'ranked'],
  ['Sensor Booster II', 'Targeting Range Script', 'plain'],
  ['Medium Capacitor Booster II', 'Cap Booster 800', 'plain'],
  ['Core Probe Launcher II', 'Core Scanner Probe I', 'plain'],
  ['Bomb Launcher I', 'Scorch Bomb', 'unknown'],
])('%s with %s is %s', (module, charge, value) => {
  const rack = module.includes('Booster') ? '\n' : '\n\n';
  const ship = read(`[${module.includes('Bomb') ? 'Manticore' : 'Hurricane'}, Test]\n${rack}${module}`);
  const group = indexesOf(ship, module);
  expect(group).toHaveLength(1);
  expect(valueOf(loadCharge(ship, group, id(charge)), group)).toBe(value);
});

test('guns that are switched off are told apart from charges without damage', () => {
  const off = setState(fit, guns, 'offline');
  expect(valueOf(loadCharge(off, guns, id('Tremor M')), guns)).toBe('idle');
});

test('the best range is the part around the highest value with at least 98 % of it', () => {
  const points = [90, 98, 100, 99, 97, 99].map((dps, i) => ({ distance: i * 1000, dps }));
  expect(bestRange(points)).toEqual({ from: 1000, to: 3000, dps: 100 });
  expect(bestRange([{ distance: 0, dps: 0 }, { distance: 5, dps: 0 }])).toEqual({ from: 0, to: 5, dps: 0 });
});

test('the curve can go as far as the longest sort reaches, but never beyond the lock range', () => {
  const quake = loadCharge(fit, guns, id('Quake M'));
  const tremor = loadCharge(fit, guns, id('Tremor M'));
  const end = (span?: number) => dpsCurve(quake.fit, quake.calc, TARGETS.cruiser, 100, span);
  const [short, long] = [reachOf(quake.fit, quake.calc), reachOf(tremor.fit, tremor.calc)];
  expect(long).toBeGreaterThan(short);
  expect(end().points.at(-1)!.distance).toBeCloseTo(short, 3);
  expect(end().lockLimited).toBe(false);
  const lock = quake.calc.ship.attributes.get(76)!.value;
  expect(end(long).points.at(-1)!.distance).toBeCloseTo(Math.min(long, lock), 3);
  expect(end(1e9)).toMatchObject({ lockLimited: true });
  expect(end(1e9).points.at(-1)!.distance).toBeCloseTo(lock, 3);
});

test('own values take the radius of the nearest ready target', () => {
  const resist = { em: 0.5, thermal: 0, kinetic: 0, explosive: 1 };
  expect(ownTarget({ signature: 35, speed: 3000, resist })).toEqual({ name: 'Eigene Werte', signature: 35, speed: 3000, radius: 40, resist });
  expect(ownTarget({ signature: 200, speed: 0, resist }).radius).toBe(150);
  expect(ownTarget({ signature: 9000, speed: 0, resist }).radius).toBe(300);
});

test('numbers are read as they are written in German, and nothing else is', () => {
  for (const [text, value] of [['130', 130], [' 0 ', 0], ['37,5', 37.5], ['37.5', 37.5], ['1.000', 1000], ['12.345,5', 12345.5], ['0.125', 0.125]] as const) {
    expect(numberIn(text), text).toBe(value);
  }
  for (const text of ['', ' ', '-1', 'abc', '1e5', '1,2,3', 'Infinity', '0x10', '1.0000.0']) expect(numberIn(text), text).toBeNaN();
});

test('a sort is usable when the pilot has the skills for it', () => {
  // Artillery itself may be missing: that is said about the guns and not about each sort.
  const { [id('Medium Artillery Specialization')]: _, ...others } = all5;
  const pilot = withPilot(fit, all5, others);
  expect(usable(loadCharge(pilot, guns, id('Quake M')), guns)).toBe(false);
  expect(usable(loadCharge(pilot, guns, id('EMP M')), guns)).toBe(true);
  expect(usable(loadCharge(fit, guns, id('Quake M')), guns)).toBe(true);
});

const shown = (fit: Fit) => {
  const calc = calculateFit(fit, { validate: true });
  const implants = fit.items.flatMap(({ slot, type_id }) => (slot.type === 'implant' ? [sde.type(type_id)!.name] : []));
  return { stats: computeStats(fit), sheet: sheetOf(fit, calc, sde), implants };
};
const both = (text: string) => shown(read(text));
const base = both('[Rifter, x]').stats;
const betterOf = (key: string, a: Partial<FitStats>, b: Partial<FitStats>) =>
  compareStats({ ...base, ...a }, { ...base, ...b }).find((row) => row.key === key)!.better;

test('less is better for signature and align time, more for DPS and most others', () => {
  expect(betterOf('signature', { signature: 100 }, { signature: 120 })).toBe('a');
  expect(betterOf('alignTime', { alignTime: 5 }, { alignTime: 4 })).toBe('b');
  expect(betterOf('speed', { speed: 300 }, { speed: 400 })).toBe('b');
  const dps = (total: number) => ({ dps: { ...base.dps, total } });
  expect(betterOf('dps', dps(100), dps(200))).toBe('b');
  expect(compareStats(base, base).every(({ better }) => better === 'same')).toBe(true);
  expect(compareStats(base, base).slice(0, 4).map(({ key }) => key)).toEqual(['dps', 'ehp', 'repair', 'capacitor']);
});

test('a difference nobody can see is none, and a type of damage is neither better nor worse', () => {
  const dps = (total: number) => ({ dps: { ...base.dps, total } });
  expect(betterOf('dps', dps(100.01), dps(100.04))).toBe('same');
  expect(betterOf('dps', dps(100.04), dps(100.06))).toBe('b');
  // The last digit of a sum hangs on its order: 20,45 shown as 20,4 and 20,5.
  const free = (used: number) => ({ resources: { ...base.resources, powergrid: { used, total: 50 } } });
  expect(betterOf('free.powergrid', free(29.550000000000004), free(29.549999999999997))).toBe('same');
  const thermal = (amount: number) => ({ dps: { ...base.dps, byType: { ...base.dps.byType, thermal: amount } } });
  expect(betterOf('dps.thermal', thermal(10), thermal(20))).toBe('neither');
});

test('a stable capacitor beats one that runs empty, and like is compared with like', () => {
  const stable = (stablePercent: number) => ({ capacitor: { ...base.capacitor, stable: true, stablePercent, lastsSeconds: null } });
  const lasts = (lastsSeconds: number) => ({ capacitor: { ...base.capacitor, stable: false, stablePercent: null, lastsSeconds } });
  expect(betterOf('capacitor', stable(30), lasts(900))).toBe('a');
  // The same number, but not the same thing.
  expect(betterOf('capacitor', lasts(50), stable(50))).toBe('b');
  expect(betterOf('capacitor', stable(30), stable(40))).toBe('b');
  expect(betterOf('capacitor', lasts(120), lasts(90))).toBe('a');
  expect(betterOf('capacitor', lasts(120.1), lasts(120.2))).toBe('same');
});

const rowsOf = (a: ReturnType<typeof both> | null, b: ReturnType<typeof both> | null) => compareFits(a, b).flatMap(({ rows }) => rows);
const row = (a: ReturnType<typeof both> | null, b: ReturnType<typeof both> | null, key: string) => rowsOf(a, b).find((row) => row.key === key)!;

test('every difference has a sign, a unit and a word', () => {
  const slow = both('[Rifter, x]\n1600mm Steel Plates II');
  const plain = both('[Rifter, x]');
  expect(row(slow, plain, 'alignTime').difference).toMatch(/^−[\d,]+ s, besser$/);
  expect(row(plain, slow, 'alignTime').difference).toMatch(/^\+[\d,]+ s, schlechter$/);
  expect(row(plain, slow, 'armor.hp')).toMatchObject({ label: 'Panzer, HP', a: '563 HP', difference: expect.stringMatching(/^\+[\d.]+ HP, besser$/) });
  const [cold, warm] = [both('[Rifter, x]\n\n\n200mm AutoCannon I, EMP S'), both('[Rifter, x]\n\n\n200mm AutoCannon I, Phased Plasma S')];
  expect(row(cold, warm, 'dps.em').difference).toMatch(/^−[\d,]+ DPS, weniger$/);
  expect(row(cold, warm, 'dps.thermal').difference).toMatch(/^\+[\d,]+ DPS, mehr$/);
  expect(row(both('[Rifter, x]'), both('[Rifter, x]\nDamage Control II'), 'hull.em').difference).toMatch(/^\+[\d,]+ Punkte, besser$/);
  for (const { difference, better } of rowsOf(plain, plain)) expect([difference, better]).toEqual(['gleich', 'same']);
  // Types of damage that neither of them deals are left out.
  expect(rowsOf(plain, plain).some(({ key }) => key === 'dps.em')).toBe(false);
});

test('the capacitor says what it is compared by', () => {
  const [plain, thirsty] = [both('[Rifter, x]'), both('[Rifter, x]\n\n5MN Microwarpdrive II\n\n' + 'Small Energy Neutralizer II\n'.repeat(3))];
  expect(row(plain, thirsty, 'capacitor')).toMatchObject({
    a: 'stabil bei 100,0 %',
    b: expect.stringMatching(/^leer nach \d+ s$/),
    difference: 'nicht stabil, schlechter',
  });
  expect(row(thirsty, plain, 'capacitor').difference).toBe('stabil, besser');
});

test('a volley the engine does not know is not compared', () => {
  const [plain, carrier] = [both('[Thanatos, x]'), both('[Thanatos, x]\n\n\n\nFirbolg II x27')];
  expect(row(plain, carrier, 'volley')).toMatchObject({ b: 'nicht berechnet', difference: 'nicht vergleichbar', better: 'neither' });
  expect(row(plain, carrier, 'dps').better).toBe('b');
});

test('without one of the fits the values of the other stay', () => {
  expect(row(null, both('[Rifter, x]'), 'signature')).toMatchObject({ a: '–', b: '35 m', difference: '–' });
  expect(compareFits(null, null)).toEqual([]);
});

test('parts are compared by what is there, with their number and state', () => {
  const a = both('[Vexor, x]\nDamage Control II\n\n\nHeavy Neutron Blaster II, Null M\nHeavy Neutron Blaster II, Null M\n\nHammerhead II x5\nWarrior II x2');
  const b = both('[Vexor, x]\n\n\n\nHeavy Neutron Blaster II, Null M /offline\nHeavy Neutron Blaster II, Void M\n\nHammerhead II x3');
  const parts = compareParts(a, b);
  const of = (kind: string) => parts.find((part) => part.kind === kind);
  expect(of('modules')).toEqual({
    kind: 'modules',
    onlyA: [{ name: 'Heavy Neutron Blaster II', quantity: 1 }, { name: 'Damage Control II', quantity: 1 }],
    onlyB: [{ name: 'Heavy Neutron Blaster II (offline)', quantity: 1 }],
  });
  expect(of('charges')).toEqual({ kind: 'charges', onlyA: [{ name: 'Null M in Heavy Neutron Blaster II', quantity: 1 }], onlyB: [{ name: 'Void M in Heavy Neutron Blaster II', quantity: 1 }] });
  expect(of('drones')!.onlyA.map(({ quantity }) => quantity)).toEqual([2, 2]);
  expect(of('drones')!.onlyB).toEqual([]);
  expect(of('implants')).toBeUndefined();
  expect(compareParts(a, a)).toEqual([]);
});

test('two kinds of repair have no winner, the rows by kind do', () => {
  const [plain, repairing] = [both('[Hurricane, x]'), both('[Hurricane, x]\nMedium Hull Repairer II')];
  expect(row(plain, repairing, 'repair')).toMatchObject({ a: '18,5 EHP/s, Schild passiv', b: '5,0 EHP/s, Hülle', difference: 'andere Art', better: 'neither' });
  expect(row(plain, repairing, 'repair.hull')).toMatchObject({ difference: '+5,0 EHP/s, besser' });
  expect(row(plain, repairing, 'repair.shieldPassive').better).toBe('same');
  expect(row(repairing, both('[Hurricane, x]\nMedium Hull Repairer I'), 'repair').difference).toMatch(/^−[\d,]+ EHP\/s, schlechter$/);
});

test('mutated modules with other values are not the same', () => {
  const abaddon = reference('mutated-abaddon');
  const rolled = (factor: number): Fit => ({
    ...abaddon,
    items: abaddon.items.map((item) => {
      if (!item.mutation) return item;
      const { attributes = {} } = item.mutation;
      const values = [...(attributes instanceof Map ? attributes : Object.entries(attributes))].map(([id, value]) => [id, value * factor]);
      return { ...item, mutation: { ...item.mutation, attributes: Object.fromEntries(values) } };
    }),
  });
  const [a, same, other] = [shown(abaddon), shown(rolled(1)), shown(rolled(1.2))];
  expect(compareParts(a, same)).toEqual([]);
  const one = [{ name: '500MN Abyssal Microwarpdrive (mutiert, andere Werte)', quantity: 1 }];
  expect(compareParts(a, other)).toEqual([{ kind: 'modules', onlyA: one, onlyB: one }]);
  // Without a counterpart there are no other values.
  expect(compareParts(a, both('[Abaddon, x]\nDamage Control II'))[0]!.onlyA).toEqual([{ name: '500MN Abyssal Microwarpdrive (mutiert)', quantity: 1 }]);
});

test('unknown values of a mutated module are not other values', () => {
  const known = shown(reference('mutated-abaddon'));
  // Like a fit from the game: the type of the module without its values.
  const fromGame = shown({ ...reference('mutated-abaddon'), items: reference('mutated-abaddon').items.map(({ mutation: _, ...item }) => item) });
  const [a, b] = ['mutiert', 'Abyss-Modul, gerechnet wie 500MN Cold-Gas Enduring Microwarpdrive'].map((word) => [{ name: `500MN Abyssal Microwarpdrive (${word})`, quantity: 1 }]);
  expect(compareParts(known, fromGame)).toEqual([{ kind: 'modules', onlyA: a, onlyB: b }]);
  expect(compareParts(fromGame, known)).toEqual([{ kind: 'modules', onlyA: b, onlyB: a }]);
  expect(compareParts(fromGame, fromGame)).toEqual([]);
});

test('another tactical mode is a difference', () => {
  const svipul = reference('t3-destroyer-svipul');
  const [mine, other] = sheetOf(svipul, calculateFit(svipul, { validate: true }), sde).modes.filter(({ typeId }) => typeId !== svipul.ship.mode);
  const flown = (mode: number) => shown({ ...svipul, ship: { ...svipul.ship, mode } });
  expect(compareParts(flown(mine!.typeId), flown(other!.typeId))).toEqual([
    { kind: 'modules', onlyA: [{ name: `Modus ${mine!.name}`, quantity: 1 }], onlyB: [{ name: `Modus ${other!.name}`, quantity: 1 }] },
  ]);
});

test('implants are those of the fit, whatever the values are calculated with', () => {
  const plain = both('[Rifter, x]');
  expect(compareParts(plain, { ...plain, implants: ['Mid-grade Snake Alpha'] })).toEqual([
    { kind: 'implants', onlyA: [], onlyB: [{ name: 'Mid-grade Snake Alpha', quantity: 1 }] },
  ]);
  const worn = both('[Rifter, x]\n\n\n\n\n\nMid-grade Snake Alpha');
  expect(compareParts({ ...worn, implants: [] }, plain)).toEqual([]);
});

test('what is left for fitting is compared, below zero when it is too much', () => {
  const [plain, heavy] = [both('[Rifter, x]'), both('[Rifter, x]\n\n50MN Microwarpdrive I')];
  expect(compareFits(plain, heavy)[1]!.group).toBe('fitting');
  expect(row(plain, heavy, 'free.powergrid')).toMatchObject({
    label: 'Powergrid', a: '51,3 frei von 51,3\u00a0MW', b: expect.stringMatching(/^−[\d,]+ frei von 51,3\sMW$/), difference: expect.stringMatching(/^−[\d,]+ MW, schlechter$/),
  });
  expect(row(heavy, plain, 'free.cpu').difference).toMatch(/^\+[\d,]+ tf, besser$/);
  expect(row(plain, both('[Rifter, x]\n\n\n\nSmall Projectile Burst Aerator I'), 'free.calibration').difference).toBe('−200,0 Pkt., schlechter');
});

test('the same charges in the other guns are a difference', () => {
  const guns = (first: string, second: string) => both(`[Hurricane, x]\n\n\n650mm Artillery Cannon II, ${first}\n425mm AutoCannon II, ${second}`);
  const [charges] = compareParts(guns('EMP M', 'Fusion M'), guns('Fusion M', 'EMP M'));
  expect(charges).toMatchObject({ kind: 'charges', onlyA: [{ name: 'EMP M in 650mm Artillery Cannon II' }, { name: 'Fusion M in 425mm AutoCannon II' }] });
});

test('there is one minus sign', () => {
  expect([number(-7.25, 1), number(-1234), number(-0.01, 1), percent(-0.5)]).toEqual(['−7,3', '−1.234', '0,0', '−50 %']);
});

test('empty weapons get the charge from the cargo with the most DPS, each kind its own, and nothing else changes', () => {
  const ids = (...names: string[]) => names.map((name) => sde.typeByName(name)!.id);
  const dpsOf = (text: string) => computeStats(read(text)).dps.total;
  const crystals = ['Radio L', 'Multifrequency L', 'Scorch L'];
  const abaddon = (charge = '') => `[Abaddon, x]\n${`Mega Pulse Laser II${charge}\n`.repeat(3)}`;
  const best = loadBest(read(abaddon()), sde, ids(...crystals, 'EMP S', 'Multifrequency M', 'Tritanium'))!;
  expect(computeStats(best.fit).dps.total).toBeCloseTo(Math.max(...crystals.map((name) => dpsOf(abaddon(`, ${name}`)))));
  expect(best.indexes).toHaveLength(3);

  // The hull makes only kinetic missiles stronger, so it is not enough to look at the charge.
  const condor = (gun = '', rocket = '') => `[Condor, x]\n125mm Railgun I${gun}\nLight Missile Launcher I${rocket}\nLight Missile Launcher I, Nova Light Missile`;
  const both = loadBest(read(condor()), sde, ids('Mjolnir Light Missile', 'Scourge Light Missile', 'Iron Charge S', 'Antimatter Charge S'))!;
  expect(computeStats(both.fit)).toEqual(computeStats(read(condor(', Antimatter Charge S', ', Scourge Light Missile'))));
  expect(both.charges.toSorted()).toEqual(['Antimatter Charge S', 'Scourge Light Missile']);

  expect(loadBest(read(abaddon()), sde, ids('EMP S', 'Tritanium'))).toBeNull();
  expect(loadBest(read(abaddon(', Radio L')), sde, ids('Multifrequency L'))).toBeNull();
  expect(loadBest(read('[Heron, x]\nCore Probe Launcher I\n\nMega Pulse Laser II x2'), sde, ids('Core Scanner Probe I', 'Radio L'))).toBeNull();
});

test('a hold full of ammunition costs only a few calculations', () => {
  const gun = sde.typeByName('125mm Gatling AutoCannon I')!.id;
  const all = catalog.chargesFor(gun).map(({ typeId }) => typeId);
  expect(all.length).toBeGreaterThan(12);
  const fit = read('[Rifter, x]\n125mm Gatling AutoCannon I');
  const strongest = Math.max(...all.map((id) => computeStats(setCharge(fit, [0], id)).dps.total));
  const started = performance.now();
  expect(computeStats(loadBest(fit, sde, all)!.fit).dps.total).toBeCloseTo(strongest);
  expect(performance.now() - started).toBeLessThan(within(500));
});

test('a charge the pilot cannot use counts only when there is no other', () => {
  const [scorch, radio] = ['Scorch L', 'Radio L'].map((name) => sde.typeByName(name)!.id);
  const fit = read('[Abaddon, x]\nMega Pulse Laser II');
  const beginner = withPilot(fit, all5, {});
  expect(loadBest(fit, sde, [radio!, scorch!])!.charges).toEqual(['Scorch L']);
  expect(loadBest(beginner, sde, [scorch!, radio!])!.charges).toEqual(['Radio L']);
  expect(loadBest(beginner, sde, [scorch!])!.charges).toEqual(['Scorch L']);
});

test('a bomb launcher gets its bomb like any other weapon', () => {
  const ids = ['Scorch Bomb', 'Scourge Torpedo', 'Core Scanner Probe I'].map((name) => sde.typeByName(name)!.id);
  const manticore = (bomb = '', torpedo = '') => read(`[Manticore, x]\nBomb Launcher I${bomb}\nTorpedo Launcher I${torpedo}\nCore Probe Launcher I`);
  const best = loadBest(manticore(), sde, ids)!;
  expect(best.charges).toEqual(['Scorch Bomb', 'Scourge Torpedo']);
  expect(best.indexes).toHaveLength(2);
  expect(computeStats(best.fit).dps).toEqual(computeStats(manticore(', Scorch Bomb', ', Scourge Torpedo')).dps);
});
