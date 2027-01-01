import { describe, expect, test } from 'vitest';
import { placeOf, sizeOf } from '../src/lib/bench/catalog.ts';
import { History } from '../src/lib/bench/history.ts';
import { candidates, fillGaps, fillSome, judge, optionsFor, sameJob, sorted, swap, usesOf, type Flight, type Judged } from '../src/lib/market/alternatives.ts';
import { newlyBroken } from '../src/lib/bench/implants.ts';
import { FITTING_ATTR } from '../src/lib/sim/attributes.ts';
import { calculateFit, importFit, withImplants, withPilot, type Fit } from '../src/lib/sim/engine.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { allSkills, type SkillLevels } from '../src/lib/sim/skills.ts';
import { chargesOf, statsFrom, strongestRepair, type FitStats } from '../src/lib/sim/stats.ts';
import { readReferenceFits } from '../tools/pyfa-ref/reference-fits.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const id = (name: string) => sde.typeByName(name)!.id;
const nameOf = (type: number) => sde.type(type)!.name;
const names = (name: string, modules: string[] = []) => candidates(sde, id(name), modules.map(id)).map(nameOf);
const read = (text: string) => importFit(text, all5).fit;
const reference = (name: string) => read(readReferenceFits().find((fit) => fit.name === name)!.text);
/** What the workbench gives, for a pilot. */
function flight(fit: Fit, skills: SkillLevels = all5): Flight {
  const fly = (any: Fit) => withPilot(any, all5, skills);
  const flown = fly(fit);
  const calc = calculateFit(flown, { validate: true });
  return { sde, fit, flown, calc, stats: statsFrom(flown, calc), fly };
}
const judged = (bench: Flight, old: string, next: string) => judge(bench, usesOf(bench.fit, id(old)), id(next));
const rest = async () => {};
const typesOf = (fit: Fit) => fit.items.map(({ type_id }) => nameOf(type_id));
/** Everything about the items but those of these types. */
const others = (fit: Fit, but: string[]) => fit.items.map((item) => (but.includes(nameOf(item.type_id)) ? null : item));

const HURRICANE = `[Hurricane, x]
Gyrostabilizer II
Damage Control II

10MN Afterburner II
Large Shield Extender II

425mm AutoCannon II, Hail M
425mm AutoCannon II, Hail M
425mm AutoCannon II, Hail M


Hobgoblin II x5`;

describe('candidates', () => {
  test('a Tech II gun offers its variants first, then others of its size, never another size', () => {
    const found = names('425mm AutoCannon II');
    expect(found.slice(0, 10)).toContain('Republic Fleet 425mm Autocannon');
    expect(found[0]).toBe('425mm AutoCannon I');
    expect(found).toContain('220mm Vulcan AutoCannon II');
    expect(found).not.toContain('425mm AutoCannon II');
    expect(found.length).toBeLessThanOrEqual(40);
    for (const name of found) expect(sde.typeByName(name)!.attributes.get(FITTING_ATTR.chargeSize), name).toBe(2);
  });

  test('plates, extenders and drives keep their size, which is in the name or in the market only', () => {
    expect(names('Warp Scrambler II').filter((name) => sde.typeByName(name)!.volume! > 50)).toEqual([]);
    expect(names('1600mm Steel Plates II').every((name) => name.includes('1600mm'))).toBe(true);
    expect(names('Large Shield Extender II').every((name) => name.includes('Large'))).toBe(true);
    expect(names('10MN Afterburner II').every((name) => /\b(10|50)MN\b/.test(name))).toBe(true);
    expect(names('10MN Afterburner II')[0]).toBe('10MN Afterburner I');
    expect(names('Medium Core Defense Field Extender I').every((name) => name.startsWith('Medium'))).toBe(true);
  });

  test('ammunition has all that goes into the module, drones those of their kind', () => {
    const ammo = names('Hail M', ['425mm AutoCannon II']);
    expect(ammo).toEqual(expect.arrayContaining(['Barrage M', 'EMP M', 'Republic Fleet Fusion M']));
    expect(ammo.every((name) => / M$/.test(name))).toBe(true);
    // What is too large for the module, or for something else that has the same sort.
    expect(names('Core Scanner Probe I')).toContain('Combat Scanner Probe I');
    expect(names('Core Scanner Probe I', ['Core Probe Launcher II']).toSorted()).toEqual(['RSS Core Scanner Probe', 'Sisters Core Scanner Probe']);
    // Without a module, for example in the cargo hold, what is of its kind.
    expect(names('Hail M')).toContain('Barrage M');
    expect(names('Hobgoblin II')).toEqual(expect.arrayContaining(['Hobgoblin I', 'Federation Navy Hobgoblin', 'Warrior II']));
    expect(names('Hobgoblin II')).not.toContain('Hammerhead II');
  });

  test('an implant stays in its slot, a subsystem on its ship', () => {
    const slot = (name: string) => sde.typeByName(name)!.attributes.get(FITTING_ATTR.implantness);
    for (const name of names('High-grade Crystal Alpha')) expect(slot(name), name).toBe(slot('High-grade Crystal Alpha'));
    expect(names('Tengu Core - Augmented Graviton Reactor').sort()).toEqual(['Tengu Core - Electronic Efficiency Gate', 'Tengu Core - Obfuscation Manifold']);
  });

  test('of ammunition nothing is cut off, Tech II and faction before the rest', () => {
    const crystals = names('Multifrequency L', ['Mega Pulse Laser II']);
    expect(crystals).toEqual(expect.arrayContaining(['Conflagration L', 'Scorch L', 'Imperial Navy Radio L', 'Radio L']));
    expect(names('Antimatter Charge M', ['Heavy Neutron Blaster II'])).toEqual(expect.arrayContaining(['Null M', 'Void M', 'Iron Charge M']));
    const variants = new Set(sde.variations(id('Multifrequency L')).map(({ name }) => name));
    const better = crystals.filter((name) => !variants.has(name)).map((name) => [2, 4].includes(sde.typeByName(name)!.metaGroupId ?? 0));
    expect(better.indexOf(false)).toBeGreaterThan(5);
    expect(better.slice(better.indexOf(false)).every((one) => !one)).toBe(true);
  });

  test('civilian and officer parts of other lines come last', () => {
    const found = names('1MN Afterburner II');
    expect(found.at(-1)).toMatch(/Civilian/);
    expect(names('Dual 425mm AutoCannon II').filter((name) => /800mm|650mm/.test(name) && !name.includes('Artillery')).slice(-1)[0]).toMatch(/Modified/);
  });

  test('a hardener against one kind of damage can give way to one against all', () => {
    expect(names('EM Shield Hardener II')).toContain('Multispectrum Shield Hardener II');
    expect(names('EM Shield Hardener II')).not.toContain('Thermal Shield Hardener II');
  });

  test('of everything on the market: at most 40, or 80 sorts of ammunition, on the market, not mutated, in the same place and of no other size', () => {
    const wrong: string[] = [];
    for (const type of sde.types()) {
      if (!type.published || type.marketGroupId === undefined || ![7, 8, 18, 20, 32, 87].includes(type.categoryId)) continue;
      const found = candidates(sde, type.id);
      if (found.length > (type.categoryId === 8 ? 80 : 40) || new Set(found).size !== found.length || found.includes(type.id)) wrong.push(`${type.name}: ${found.length}`);
      for (const other of found.map((one) => sde.type(one)!)) {
        const [a, b] = [type, other].map((one) => sizeOf(one, one.name.toLowerCase()));
        if (!other.published || other.marketGroupId === undefined || other.metaGroupId === 15) wrong.push(`${type.name} > ${other.name}: not sold`);
        for (const slot of [FITTING_ATTR.implantness, FITTING_ATTR.boosterness, FITTING_ATTR.subSystemSlot, FITTING_ATTR.fitsToShipType]) {
          if (other.attributes.get(slot) !== type.attributes.get(slot)) wrong.push(`${type.name} > ${other.name}: slot`);
        }
        if (placeOf(other) !== placeOf(type)) wrong.push(`${type.name} > ${other.name}: place`);
        if (a !== undefined && b !== undefined && a !== b) wrong.push(`${type.name} > ${other.name}: size`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe('the same job', () => {
  const same = (a: string, b: string) => sameJob(sde, sde.typeByName(a)!, sde.typeByName(b)!);
  test.each([
    ['Shield Command Burst II', 'Skirmish Command Burst II'],
    ['Information Command Burst II', 'Expedition Command Burst II'],
    ['Mining Laser Upgrade II', 'Ice Harvester Upgrade II'],
    ['Medium Salvage Tackle I', 'Medium Deep Core Mining Optimization I'],
    ['Medium EM Shield Reinforcer I', 'Medium Core Defense Field Extender I'],
    ['EM Shield Hardener II', 'Thermal Shield Hardener II'],
    ['Multispectrum Shield Hardener II', 'EM Shield Hardener II'],
    ['10MN Afterburner II', '50MN Microwarpdrive II'],
    ['Optimal Range Script', 'Tracking Speed Script'],
    ['Shield Extension Charge', 'Shield Harmonizing Charge'],
    ['Heavy Shield Maintenance Bot I', 'Heavy Armor Maintenance Bot I'],
    ['Medium Asteroid Ore Compressor I', 'Medium Gas Compressor I'],
  ])('%s is not %s', (a, b) => expect(same(a, b)).toBe(false));
  test.each([
    ['EM Shield Hardener II', 'Multispectrum Shield Hardener II'],
    ['425mm AutoCannon II', '720mm Howitzer Artillery II'],
    ['Hail M', 'EMP M'],
    ['Hobgoblin II', 'Warrior II'],
    ['Cap Booster 200', 'Cap Booster 400'],
    ["Zainou 'Gnome' Shield Upgrades SU-602", "Zainou 'Gnome' Shield Upgrades SU-604"],
  ])('%s can be %s', (a, b) => expect(same(a, b)).toBe(true));
});

describe('judge', () => {
  const bench = flight(read(HURRICANE));

  test('the change is that of the whole fit, and what fits keeps its state and its charge', () => {
    const one = judged(bench, '425mm AutoCannon II', 'Republic Fleet 425mm Autocannon');
    expect(one).toMatchObject({ fits: true, reasons: [], skills: [], notes: [], quantity: 3 });
    expect(one.fit.items.filter(({ slot }) => slot.type === 'high').map(({ type_id, charge, state }) => [nameOf(type_id), nameOf(charge!.type_id), state])).toEqual(
      Array.from({ length: 3 }, () => ['Republic Fleet 425mm Autocannon', 'Hail M', 'active']),
    );
    const now = calculateFit(bench.fly(one.fit), { validate: true });
    const stats = statsFrom(bench.fly(one.fit), now);
    expect(one.delta.dps).toBeCloseTo(stats.dps.total - bench.stats.dps.total, 6);
    expect(one.delta).toMatchObject({ ehp: 0, repair: 0, speed: 0 });
    expect(one.core.map(({ key }) => key)).toEqual(['dps', 'ehp', 'repair', 'capacitor', 'speed']);
    expect(one.core[0]!.value).toMatch(/^[+−]\d+,\d DPS$/);
    expect(one.core[1]).toMatchObject({ value: '', word: 'gleich', better: 'same' });
    expect(others(one.fit, ['Republic Fleet 425mm Autocannon'])).toEqual(others(bench.fit, ['425mm AutoCannon II']));
  });

  test('a gun that does not take the charge says so', () => {
    const one = judged(bench, '425mm AutoCannon II', '425mm AutoCannon I');
    expect(one.notes).toEqual(['nimmt Hail M nicht, die Munition kommt raus']);
    expect(one.delta.dps).toBeLessThan(0);
    expect(one.core[0]).toMatchObject({ word: 'schlechter', better: 'a' });
  });

  test('the state stays, and is said when it cannot', () => {
    const off = read(HURRICANE.replace('10MN Afterburner II', '10MN Afterburner II /offline'));
    const one = judged(flight(off), '10MN Afterburner II', '10MN Afterburner I');
    expect(one.fit.items.find(({ type_id }) => type_id === id('10MN Afterburner I'))!.state).toBe('offline');
    const hot = read(HURRICANE);
    hot.items = hot.items.map((item) => (nameOf(item.type_id) === '10MN Afterburner II' ? { ...item, state: 'overload' } : item));
    const cold = judged(flight(hot), '10MN Afterburner II', '10MN Afterburner I');
    const { state, max_state } = calculateFit(cold.fit).items[cold.uses[0]!.index]!;
    expect(cold.notes).toEqual(max_state === 'overload' ? [] : [`dann ${state === 'active' ? 'aktiv' : state} statt überhitzt`]);
  });

  test('too much of something is no fit, with the exact amount', () => {
    const full = flight(reference('projectile-short-rifter'));
    expect(full.stats.violations).toEqual([]);
    const all = candidates(sde, id('200mm AutoCannon II')).map((type) => judge(full, usesOf(full.fit, id('200mm AutoCannon II')), type));
    const not = all.filter(({ fits }) => !fits);
    expect(not.length).toBeGreaterThan(0);
    for (const one of not) {
      const { cpu, powergrid } = one.stats.resources;
      const lacks = Math.max(cpu.used - cpu.total, powergrid.used - powergrid.total);
      expect(lacks).toBeGreaterThan(0);
      expect(one.reasons.join(), nameOf(one.typeId)).toContain((Math.ceil(lacks * 10 - 1e-6) / 10).toLocaleString('de-DE'));
      expect(one.reasons.join()).toMatch(/^(CPU: [\d,.]+\stf|Powergrid: [\d,.]+\sMW) zu wenig/);
    }
  });

  test('what was broken before is no fault of the new part, unless it gets worse', () => {
    const cpu = (used: number) => [{ target: { type: 'ship' as const }, rule: { type: 'resource' as const, resource: 'cpu' as const, used, available: 100 } }];
    expect(newlyBroken(cpu(120), cpu(110))).toEqual([]);
    expect(newlyBroken(cpu(120), cpu(120))).toEqual([]);
    expect(newlyBroken(cpu(120), cpu(121))).toHaveLength(1);
    expect(newlyBroken([], cpu(101))).toHaveLength(1);
  });

  test('missing skills are named, for the part itself and not for the others', () => {
    const pilot = { ...all5, [id('Medium Autocannon Specialization')]: 0 };
    const alt = flight(read(HURRICANE), pilot);
    expect(judged(alt, '425mm AutoCannon II', '220mm Vulcan AutoCannon II')).toMatchObject({ fits: true, skills: ['Medium Autocannon Specialization 1'] });
    expect(judged(alt, '425mm AutoCannon II', 'Republic Fleet 425mm Autocannon').skills).toEqual([]);
    // What the gun lacks is not a matter of its charge.
    expect(judged(alt, 'Hail M', 'EMP M').skills).toEqual([]);
    const order = sorted(['220mm Vulcan AutoCannon II', 'Republic Fleet 425mm Autocannon'].map((name) => judged(alt, '425mm AutoCannon II', name)), 'similar', () => ({ price: 1, owned: false }));
    expect(order.map(({ typeId }) => nameOf(typeId))).toEqual(['Republic Fleet 425mm Autocannon', '220mm Vulcan AutoCannon II']);
  });

  test('with the implants of the pilot, what one of these lacks is not said of the new one', () => {
    const fit = { ...read('[Rifter, x]'), items: [{ type_id: id("Zainou 'Gnome' Shield Upgrades SU-602"), slot: { type: 'implant', index: 6 }, state: 'online' }] } as Fit;
    const own = id('High-grade Crystal Beta');
    const bench = flight(fit, { ...all5, [id('Cybernetics')]: 0 });
    const fly = (any: Fit) => withImplants(bench.fly(any), [own], sde);
    const calc = calculateFit(fly(fit), { validate: true });
    expect(calc.violations!.some(({ rule }) => rule.type === 'skill')).toBe(true);
    const worn = { ...bench, fly, flown: fly(fit), calc, stats: statsFrom(fly(fit), calc) };
    expect(judged(worn, "Zainou 'Gnome' Shield Upgrades SU-602", "Zainou 'Gnome' Shield Upgrades SU-604").skills).toEqual([]);
  });

  test('versions are marked, and another job is', () => {
    expect(judged(bench, '425mm AutoCannon II', '425mm AutoCannon I')).toMatchObject({ variant: true, same: true });
    expect(judged(bench, '425mm AutoCannon II', '220mm Vulcan AutoCannon II')).toMatchObject({ variant: false, same: true });
    expect(judged(flight(read('[Rorqual, x]\n\n\nShield Command Burst II')), 'Shield Command Burst II', 'Skirmish Command Burst II')).toMatchObject({ variant: false, same: false });
  });

  test('more ammunition is said, and of the part only what is added to what the fit has', () => {
    const fit = read(HURRICANE.replace('425mm AutoCannon II, Hail M', '220mm Vulcan AutoCannon II, Hail M'));
    const mixed = flight(fit);
    const one = judged(mixed, '425mm AutoCannon II', '220mm Vulcan AutoCannon II');
    const rounds = (of: Fit) => calculateFit(mixed.fly(of)).items.reduce((sum, { charge, ...item }) => (charge ? sum + chargesOf({ ...item, charge }) : sum), 0);
    expect(one).toMatchObject({ quantity: 3, added: [{ type: id('220mm Vulcan AutoCannon II'), quantity: 3, had: 1 }, { type: id('Hail M'), quantity: rounds(one.fit), had: rounds(fit) }] });
    expect(rounds(one.fit)).toBeGreaterThan(rounds(fit));
  });

  test('stable against not stable counts as much as nothing against all', () => {
    const drained = flight(read('[Rifter, x]\nSmall Armor Repairer II\n\n5MN Microwarpdrive II'));
    const calm = judged(drained, 'Small Armor Repairer II', 'Damage Control II');
    expect([drained.stats.capacitor.stable, calm.stats.capacitor.stable]).toEqual([false, true]);
    const values = ({ dps, ehp, speed, repair }: FitStats) => [dps.total, ehp, speed, repair[strongestRepair({ repair })].effective];
    const [before, after] = [values(drained.stats), values(calm.stats)];
    const shares = before.map((value, i) => (after[i]! - value) / Math.max(value, after[i]!, 1e-9)).map((one) => (Math.abs(one) < 1e-6 ? 0 : one));
    expect(calm.off).toBeCloseTo(shares.reduce((sum, one) => sum + Math.abs(one), 0) + 1, 3);
    expect(calm.gain).toBeCloseTo(shares.reduce((sum, one) => sum + one, 0) + 1, 3);
  });

  test('a squadron has as many as the other sort allows', () => {
    const fit = read('[Nidhoggur, x]\n');
    fit.items = [{ type_id: id('Templar II'), slot: { type: 'fighter_tube', index: 0 }, state: 'active', quantity: 9 }];
    const most = sde.typeByName('Dromi II')!.attributes.get(FITTING_ATTR.fighterSquadronMaxSize)!;
    expect(most).toBeLessThan(9);
    expect(swap(fit, sde, usesOf(fit, id('Templar II')), id('Dromi II')).items[0]).toMatchObject({ quantity: most });
  });

  test('of parts with a limit each gets a state of its own', () => {
    const fit = read('[Vulture, x]\nShield Command Burst II\nShield Command Burst II\nShield Command Burst II');
    fit.items = fit.items.map((item) => ({ ...item, state: 'active' }));
    const uses = usesOf(fit, id('Shield Command Burst II'));
    const next = swap(fit, sde, uses, id('Skirmish Command Burst II'));
    expect(next).toEqual(uses.reduce((one, use) => swap(one, sde, [use], id('Skirmish Command Burst II')), fit));
    expect(new Set(next.items.map(({ state }) => state)).size).toBe(2);
  });

  test('too many of one group are one break, whichever of them the engine names', () => {
    const group = (index: number, used: number) => [{ target: { type: 'item' as const, index }, rule: { type: 'max_group' as const, group_id: 60, limit: 'fitted' as const, used, allowed: 1 } }] as unknown as Parameters<typeof newlyBroken>[0];
    expect(newlyBroken(group(0, 2), group(4, 2))).toEqual([]);
    expect(newlyBroken(group(0, 2), group(4, 3))).toHaveLength(1);
  });

  test('mutated values are gone with the part', () => {
    const fit = read('[Rifter, x]\n\nStasis Webifier II');
    const web = usesOf(fit, id('Stasis Webifier II'))[0]!.index;
    fit.items[web] = { ...fit.items[web]!, mutation: { base_type_id: id('Stasis Webifier II'), mutaplasmid_id: 47702, attributes: {} } } as unknown as Fit['items'][number];
    const bench = { ...flight(read('[Rifter, x]\n\nStasis Webifier II')), fit };
    expect(judged(bench, 'Stasis Webifier II', 'Stasis Webifier I').notes).toContain('die mutierten Werte sind weg');
  });

  test('what a drone does otherwise, and a word where less is better', () => {
    const one = judged(bench, 'Hobgoblin II', 'Warrior II');
    const said = (label: string) => one.facts.find((fact) => fact.label === label);
    expect(said('Tempo der Drohne')).toMatchObject({ before: expect.stringMatching(/^[\d.]+ m\/s$/), after: expect.stringMatching(/^[\d.]+ m\/s$/) });
    expect(said('Tracking')).toBeDefined();
    expect(said('Alpha')!.before).toMatch(/Therm/);
    expect(said('Alpha')!.after).toMatch(/Exp/);
    expect(said('Tempo der Drohne')).not.toHaveProperty('word');
    const drive = judged(flight(read('[Rifter, x]\n\n5MN Microwarpdrive II')), '5MN Microwarpdrive II', '5MN Microwarpdrive I');
    const needs = (name: string) => sde.typeByName(name)!.attributes.get(6)!;
    const word = needs('5MN Microwarpdrive I') < needs('5MN Microwarpdrive II') ? 'besser' : 'schlechter';
    expect(needs('5MN Microwarpdrive I')).not.toBe(needs('5MN Microwarpdrive II'));
    expect(drive.facts.find(({ label }) => label === 'Capacitor')).toMatchObject({ word });
  });

  test('charges and drones', () => {
    const charge = judged(bench, 'Hail M', 'Barrage M');
    expect(charge).toMatchObject({ fits: true, notes: [], quantity: 360 });
    expect(charge.fit.items.filter(({ charge }) => charge).map(({ charge }) => nameOf(charge!.type_id))).toEqual(['Barrage M', 'Barrage M', 'Barrage M']);
    const drones = judged(bench, 'Hobgoblin II', 'Warrior II');
    expect(drones).toMatchObject({ fits: true, quantity: 5 });
    expect(drones.fit.items.find(({ slot }) => slot.type === 'drone_bay')).toMatchObject({ type_id: id('Warrior II'), quantity: 5, state: 'active' });
    expect(drones.delta.dps).not.toBe(0);
  });

  test('what leaves the five values alone still says what it changes', () => {
    const one = judged(flight(read('[Rifter, x]\n\nWarp Disruptor II')), 'Warp Disruptor II', 'Warp Disruptor I');
    expect(one.off).toBeLessThan(0.2);
    expect(one.facts).toContainEqual({ label: 'Reichweite', before: '24,0 km', after: '20,0 km' });
    expect(one.more.find(({ key }) => key === 'free.cpu')).toMatchObject({ better: 'b', word: 'besser' });
    expect(one.apart).toBeGreaterThan(0);
  });

  test('only the chosen slot is changed', () => {
    const [first] = usesOf(bench.fit, id('425mm AutoCannon II'));
    const fit = swap(bench.fit, sde, [first!], id('425mm AutoCannon I'));
    expect(typesOf(fit).filter((name) => name.startsWith('425mm')).sort()).toEqual(['425mm AutoCannon I', '425mm AutoCannon II', '425mm AutoCannon II']);
  });

  test('eight guns at once end as they do one after another', () => {
    for (const name of ['projectile-long-hurricane', 'cruise-typhoon', 'capital-naglfar']) {
      const fit = reference(name);
      for (const type of new Set(fit.items.filter(({ slot }) => ['high', 'medium', 'low'].includes(slot.type)).map(({ type_id }) => type_id))) {
        const uses = usesOf(fit, type);
        for (const other of candidates(sde, type).slice(0, 6)) {
          expect(swap(fit, sde, uses, other)).toEqual(uses.reduce((next, use) => swap(next, sde, [use], other), fit));
        }
      }
    }
  });
});

describe('order', () => {
  const one = (typeId: number, off: number, gain: number, skills: string[] = []) => ({ typeId, off, gain, skills, apart: 0 }) as unknown as Judged;
  const all = [one(1, 0.3, 0.2), one(2, 0.1, -0.1), one(3, 0.2, 0.3), one(4, 0, 0, ['x'])];
  const offers: Record<number, { price: number | null; owned: boolean }> = { 1: { price: 5, owned: false }, 2: { price: null, owned: false }, 3: { price: 9, owned: true }, 4: { price: 1, owned: true } };
  test.each([
    ['similar', [2, 3, 1, 4]],
    ['cheap', [1, 3, 2, 4]],
    ['there', [3, 1, 2, 4]],
    ['strong', [3, 1, 2, 4]],
  ] as const)('%s', (order, expected) => {
    expect(sorted(all, order, ({ typeId }) => offers[typeId]!).map(({ typeId }) => typeId)).toEqual(expected);
  });
});

test('versions of the part come first, whatever else is more alike', () => {
  const one = (typeId: number, off: number, variant: boolean) => ({ typeId, off, variant, gain: 0, skills: [], apart: 0 }) as unknown as Judged;
  expect(sorted([one(1, 0.1, false), one(2, 0.9, true), one(3, 0.5, true)], 'similar', () => ({ price: null, owned: false })).map(({ typeId }) => typeId)).toEqual([3, 2, 1]);
});

describe('filling gaps', () => {
  const run = async (bench: Flight, gaps: string[], has: (name: string, quantity: number) => boolean) => {
    const options = new Map<number, Judged[]>();
    for (const gap of gaps) options.set(id(gap), await optionsFor(bench, id(gap), rest, gaps.map(id)));
    return fillGaps(bench, options, (type, quantity) => has(nameOf(type), quantity), rest);
  };

  test('takes the most similar that is there, changes nothing else, and is one step', async () => {
    const bench = flight(read(HURRICANE));
    const there = ['Republic Fleet 425mm Autocannon', 'Domination Gyrostabilizer', 'Gyrostabilizer I'];
    const filled = await run(bench, ['425mm AutoCannon II', 'Gyrostabilizer II'], (name) => there.includes(name));
    if ('reason' in filled) throw new Error(filled.reason);
    expect(filled.open).toEqual([]);
    expect(filled.swaps.map(({ from, to, quantity }) => [nameOf(from), nameOf(to), quantity])).toEqual([
      ['425mm AutoCannon II', 'Republic Fleet 425mm Autocannon', 3],
      ['Gyrostabilizer II', expect.stringMatching(/Gyrostabilizer/), 1],
    ]);
    expect(filled.stats.violations).toEqual([]);
    const changed = [...there, '425mm AutoCannon II', 'Gyrostabilizer II'];
    expect(others(filled.fit, changed)).toEqual(others(bench.fit, changed));
    expect(filled.fit.items.filter(({ charge }) => charge)).toHaveLength(3);
    const history = new History(bench.fit);
    history.push(filled.fit);
    expect(history.undo()).toBe(bench.fit);
  });

  test('a gun and its ammunition together', async () => {
    const bench = flight(read(HURRICANE));
    const filled = await run(bench, ['Hail M', '425mm AutoCannon II'], (name) => ['Barrage M', 'Republic Fleet 425mm Autocannon'].includes(name));
    if ('reason' in filled) throw new Error(filled.reason);
    expect(filled.fit.items.filter(({ slot }) => slot.type === 'high').map(({ type_id, charge }) => [nameOf(type_id), nameOf(charge!.type_id)])[0]).toEqual(['Republic Fleet 425mm Autocannon', 'Barrage M']);
  });

  test('what would lose its ammunition, or a skill is missing for, is not taken', async () => {
    const bench = flight(read(HURRICANE));
    expect(await run(bench, ['425mm AutoCannon II'], (name) => name === '425mm AutoCannon I')).toMatchObject({ reason: expect.any(String), open: [id('425mm AutoCannon II')] });
    const pilot = flight(read(HURRICANE), { ...all5, [id('Medium Autocannon Specialization')]: 0 });
    expect(await run(pilot, ['425mm AutoCannon II'], (name) => name === '220mm Vulcan AutoCannon II')).toHaveProperty('reason');
  });

  test('what only lacks a skill is named with the skill, when it can be had', async () => {
    const pilot = flight(read(HURRICANE), { ...all5, [id('Medium Autocannon Specialization')]: 0 });
    const said = 'Für 425mm AutoCannon II gäbe es hier 220mm Vulcan AutoCannon II, aber dir fehlt: Medium Autocannon Specialization 1.';
    const gun = id('425mm AutoCannon II');
    expect(await run(pilot, ['425mm AutoCannon II'], (name) => name === '220mm Vulcan AutoCannon II')).toMatchObject({ reason: said, open: [], untrained: [said] });
    expect(await run(pilot, ['425mm AutoCannon II'], () => false)).toMatchObject({ reason: expect.stringMatching(/keinen Ersatz/), open: [gun], untrained: [] });
    // One that can be used is taken, however alike the other one is.
    const taken = await run(pilot, ['425mm AutoCannon II'], (name) => ['220mm Vulcan AutoCannon II', 'Republic Fleet 425mm Autocannon'].includes(name));
    expect(taken).toMatchObject({ swaps: [{ to: id('Republic Fleet 425mm Autocannon') }], untrained: [] });
    // Beside a gap that is filled.
    const some = await run(pilot, ['425mm AutoCannon II', 'Gyrostabilizer II'], (name) => ['220mm Vulcan AutoCannon II', 'Gyrostabilizer I'].includes(name));
    expect(some).toMatchObject({ swaps: [{ to: id('Gyrostabilizer I') }], open: [], untrained: [said] });
  });

  test('a Tech II gun and its ammunition are both missing: other guns with ammunition they take', async () => {
    const bench = flight(read(HURRICANE));
    const there = ['425mm AutoCannon I', 'Barrage M', 'EMP M'];
    for (const gaps of [['425mm AutoCannon II', 'Hail M'], ['Hail M', '425mm AutoCannon II']]) {
      const filled = await run(bench, gaps, (name) => there.includes(name));
      if ('reason' in filled) throw new Error(filled.reason);
      expect(filled.open).toEqual([]);
      expect(filled.fit.items.filter(({ slot }) => slot.type === 'high').map(({ type_id, charge }) => [nameOf(type_id), charge && nameOf(charge.type_id)])).toEqual(
        Array.from({ length: 3 }, () => ['425mm AutoCannon I', 'EMP M']),
      );
      expect(filled.stats.violations).toEqual([]);
      expect(filled.stats.dps.total).toBeGreaterThan(0);
      expect(filled.swaps.find(({ from }) => from === id('Hail M'))!.quantity).toBeGreaterThan(300);
    }
    // What the gun does not take is not even tried.
    let flown = 0;
    const counting = { ...bench, fly: (fit: Fit) => (flown++, bench.fly(fit)) };
    const options = new Map<number, Judged[]>();
    const gaps = [id('425mm AutoCannon II'), id('Hail M')];
    for (const gap of gaps) options.set(gap, await optionsFor(bench, gap, rest, gaps));
    // The least similar one it takes, so that Barrage comes before.
    const last = options.get(id('Hail M'))!.findLast(({ typeId }) => sde.type(typeId)!.metaGroupId !== 2)!.typeId;
    expect(options.get(id('Hail M'))!.map(({ typeId }) => typeId).filter((type) => [last, id('Barrage M')].includes(type))).toEqual([id('Barrage M'), last]);
    expect(await fillGaps(counting, options, (type) => [last, id('Barrage M'), id('425mm AutoCannon I')].includes(type), rest)).toHaveProperty('fit');
    expect(flown).toBe(1);
    // Ammunition that is there stays, so a gun that does not take it is no option and nobody asks for its price.
    const guns = async (gaps?: number[]) => (await optionsFor(bench, id('425mm AutoCannon II'), rest, gaps)).map(({ typeId }) => nameOf(typeId));
    expect(await guns()).not.toContain('425mm AutoCannon I');
    expect(await guns(gaps)).toContain('425mm AutoCannon I');
    // Without ammunition the gun cannot be replaced, and nothing is claimed for the ammunition.
    expect(await run(bench, ['425mm AutoCannon II', 'Hail M'], (name) => name === '425mm AutoCannon I')).toMatchObject({ reason: expect.any(String), open: [id('425mm AutoCannon II'), id('Hail M')] });
    // The other gaps are filled all the same.
    const others = await run(bench, ['425mm AutoCannon II', 'Hail M', 'Gyrostabilizer II'], (name) => ['425mm AutoCannon I', 'Gyrostabilizer I'].includes(name));
    expect(others).toMatchObject({ open: [id('425mm AutoCannon II'), id('Hail M')], swaps: [{ to: id('Gyrostabilizer I') }] });
    const unusable = await run(bench, ['425mm AutoCannon II', 'Hail M'], (name) => ['425mm AutoCannon I', 'Barrage M'].includes(name));
    expect(unusable).toMatchObject({ open: [id('425mm AutoCannon II')], swaps: [{ from: id('Hail M'), to: id('Barrage M') }] });
  });

  test('takes nothing that does something else, but other guns and drones', async () => {
    const options = async (text: string, gap: string) => (await optionsFor(flight(read(text)), id(gap), rest)).map(({ typeId }) => nameOf(typeId));
    expect(await options('[Mackinaw, x]\nMining Laser Upgrade II', 'Mining Laser Upgrade II')).not.toContain('Ice Harvester Upgrade II');
    const rigs = await options('[Hurricane, x]\n\n\n\nMedium EM Shield Reinforcer I', 'Medium EM Shield Reinforcer I');
    expect(rigs).toContain('Medium EM Shield Reinforcer II');
    expect(rigs.every((name) => name.startsWith('Medium EM Shield Reinforcer'))).toBe(true);
    // The same job, but not on this ship.
    expect(judged(flight(read(HURRICANE)), 'Damage Control II', 'Assault Damage Control II')).toMatchObject({ same: true, fits: false });
    expect(await options(HURRICANE, 'Damage Control II')).not.toContain('Assault Damage Control II');
    expect(await options(HURRICANE, '425mm AutoCannon II')).toContain('220mm Vulcan AutoCannon II');
    expect(await options(HURRICANE, 'Hobgoblin II')).toContain('Warrior II');
  });

  test('says how much more ammunition there has to be, and takes nothing without it', async () => {
    const bench = flight(read(HURRICANE));
    const gaps = ['425mm AutoCannon II'];
    const only = (enough: number) => (name: string, quantity: number) => (name === 'Hail M' ? quantity <= enough : name === '220mm Vulcan AutoCannon II');
    const filled = await run(bench, gaps, only(1e9));
    if ('reason' in filled) throw new Error(filled.reason);
    const { quantity, had } = filled.added.find(({ type }) => type === id('Hail M'))!;
    expect(quantity).toBeGreaterThan(had);
    expect(filled.added[0]).toEqual({ type: id('220mm Vulcan AutoCannon II'), quantity: 3, had: 0 });
    // Nobody has to guess what it is that is missing.
    expect(await run(bench, gaps, only(had))).toEqual({ untrained: [], reason: `Der Ersatz braucht mehr, als es hier gibt: ${quantity.toLocaleString('de-DE')} × Hail M.`, open: [id('425mm AutoCannon II')] });
    // There was not enough of it before, so this is no new gap.
    expect(await run(bench, gaps, only(0))).toHaveProperty('fit');
  });

  test('the places that are swapped are counted, not all of that type', async () => {
    const bench = flight(read('[Hurricane, x]\nGyrostabilizer I\nGyrostabilizer II'));
    const filled = await run(bench, ['Gyrostabilizer II'], (name) => name === 'Gyrostabilizer I');
    expect(filled).toMatchObject({ swaps: [{ quantity: 1 }], added: [{ type: id('Gyrostabilizer I'), quantity: 2, had: 1 }] });
  });

  test('what is missing itself fills no other gap, not even when there seems to be enough of it', async () => {
    const bench = flight(read('[Hurricane, x]\nGyrostabilizer I\nGyrostabilizer II'));
    expect(await run(bench, ['Gyrostabilizer I', 'Gyrostabilizer II'], (name) => ['Gyrostabilizer I', 'Gyrostabilizer II'].includes(name))).toMatchObject({ reason: expect.any(String), open: [id('Gyrostabilizer I'), id('Gyrostabilizer II')] });
  });

  test('never with a part the pilot cannot use, even when it is handed in', async () => {
    const plain = read(HURRICANE.replaceAll('425mm AutoCannon II, Hail M', '425mm AutoCannon I, EMP M'));
    const bench = flight(plain, { ...all5, [id('Medium Autocannon Specialization')]: 0 });
    // Judged for somebody who can use it.
    const gun = judged(flight(plain), '425mm AutoCannon I', '220mm Vulcan AutoCannon II');
    expect(await fillGaps(bench, new Map([[id('425mm AutoCannon I'), [gun]]]), () => true, rest)).toHaveProperty('reason');
    expect(await fillGaps(flight(plain), new Map([[id('425mm AutoCannon I'), [gun]]]), () => true, rest)).toHaveProperty('fit');
  });

  describe('only some of them', () => {
    /** All gaps first, then only the chosen ones. */
    const both = async (bench: Flight, gaps: string[], chosen: string[], has: (name: string) => boolean) => {
      const options = new Map<number, Judged[]>();
      for (const gap of gaps) options.set(id(gap), await optionsFor(bench, id(gap), rest, gaps.map(id)));
      const there = (type: number) => has(nameOf(type));
      const all = await fillGaps(bench, options, there, rest);
      if ('reason' in all) throw new Error(all.reason);
      return { all, some: await fillSome(bench, options, all.swaps, chosen.map(id), there, rest) };
    };
    const swapsOf = (found: Awaited<ReturnType<typeof fillGaps>>) => ('fit' in found ? found.swaps.map(({ from, to }) => [nameOf(from), nameOf(to)]) : found.reason);

    test('what is chosen keeps its substitute, and the rest of the fit stays', async () => {
      const bench = flight(read(HURRICANE));
      const { all, some } = await both(bench, ['425mm AutoCannon II', 'Gyrostabilizer II', 'Large Shield Extender II'], ['Gyrostabilizer II', 'Large Shield Extender II'], () => true);
      expect(swapsOf(some)).toEqual(swapsOf(all).slice(1));
      expect('fit' in some && some.fit.items.filter(({ slot }) => slot.type === 'high')).toEqual(bench.fit.items.filter(({ slot }) => slot.type === 'high'));
    });

    test('a gap that is not chosen fills no other one', async () => {
      const bench = flight(read('[Hurricane, x]\nGyrostabilizer I\nGyrostabilizer II'));
      const { some } = await both(bench, ['Gyrostabilizer I', 'Gyrostabilizer II'], ['Gyrostabilizer I'], (name) => ['Gyrostabilizer I', 'Gyrostabilizer II', 'Counterbalanced Compact Gyrostabilizer'].includes(name));
      expect(swapsOf(some)).toEqual([['Gyrostabilizer I', 'Counterbalanced Compact Gyrostabilizer']]);
    });

    test('a gun that throws out its ammunition does not go without the new one: another gun does, or none', async () => {
      const bench = flight(read(HURRICANE));
      const gaps = ['425mm AutoCannon II', 'Hail M', 'Large Shield Extender II'];
      const there = ['425mm AutoCannon I', 'EMP M', 'Republic Fleet Large Shield Extender'];
      const none = await both(bench, gaps, ['425mm AutoCannon II', 'Large Shield Extender II'], (name) => there.includes(name));
      expect(swapsOf(none.all)).toContainEqual(['425mm AutoCannon II', '425mm AutoCannon I']);
      expect(none.some).toMatchObject({ open: [id('425mm AutoCannon II')], swaps: [{ from: id('Large Shield Extender II') }] });
      // The other way round it goes.
      expect(swapsOf((await both(bench, gaps, ['Hail M'], (name) => there.includes(name))).some)).toEqual([['Hail M', 'EMP M']]);
    });

    test('when it does not go without the rest, as much as possible stays, and the next that goes is taken', async () => {
      const bench = flight(reference('overload-enyo'));
      const gaps = [...new Set(bench.fit.items.filter(({ slot }) => ['high', 'medium', 'low'].includes(slot.type)).map(({ type_id }) => type_id))];
      const options = new Map<number, Judged[]>();
      for (const gap of gaps) {
        const all = await optionsFor(bench, gap, rest, gaps);
        if (all.length > 0) options.set(gap, all);
      }
      const free = (one: Judged) => one.stats.resources.powergrid.total - one.stats.resources.powergrid.used;
      // As if what is not chosen had made room for the hungriest of each.
      const chosen = [...options.keys()].slice(0, 3);
      const shown = chosen.map((from) => ({ from, to: options.get(from)!.toSorted((a, b) => free(a) - free(b)).find(({ typeId, skills }) => !options.has(typeId) && skills.length === 0)!.typeId, quantity: 1 }));
      const only = (type: number) => shown.some(({ to }) => to === type);
      expect(await fillSome(bench, options, shown, chosen, only, rest)).toHaveProperty('reason');
      const some = await fillSome(bench, options, shown, chosen, () => true, rest);
      if ('reason' in some) throw new Error(some.reason);
      expect(some.swaps).toHaveLength(3);
      expect(some.swaps.filter(({ to }) => only(to)).length).toBeGreaterThan(0);
      expect(newlyBroken(bench.stats.violations, some.stats.violations)).toEqual([]);
    });
  });

  test('two gaps with one answer need enough of it for both', async () => {
    const bench = flight(read('[Hurricane, x]\nGyrostabilizer I\nCounterbalanced Compact Gyrostabilizer'));
    const gaps = ['Gyrostabilizer I', 'Counterbalanced Compact Gyrostabilizer'];
    expect(await run(bench, gaps, (name, quantity) => name === 'Gyrostabilizer II' && quantity <= 1)).toHaveProperty('reason');
    const filled = await run(bench, gaps, (name, quantity) => name === 'Gyrostabilizer II' && quantity <= 2);
    expect(filled).toMatchObject({ swaps: [{ quantity: 1 }, { quantity: 1 }], added: [{ quantity: 2, had: 0 }] });
  });

  // What fits alone, but not together, with every reference fit and a market that has only some things.
  test('never a new broken rule, whatever is there', async () => {
    let [found, refused] = [0, 0];
    for (const { name, text } of readReferenceFits()) {
      const { fit } = importFit(text, all5);
      const bench = flight(fit);
      const inSlots = [...new Set(fit.items.filter(({ slot }) => ['high', 'medium', 'low', 'rig'].includes(slot.type)).map(({ type_id }) => type_id))].slice(0, 4);
      const options = new Map<number, Judged[]>();
      for (const gap of inSlots) options.set(gap, await optionsFor(bench, gap, rest));
      for (const seed of [1, 2, 3, 4]) {
        const filled = await fillGaps(bench, options, (type) => (type * 7 + seed) % 3 === 0, rest);
        if ('reason' in filled) {
          refused++;
          continue;
        }
        found++;
        const flown = bench.fly(filled.fit);
        const { violations, missingSkills } = statsFrom(flown, calculateFit(flown, { validate: true }));
        expect(newlyBroken(bench.stats.violations, violations), name).toEqual([]);
        expect(missingSkills, name).toEqual(bench.stats.missingSkills);
        const gaps = new Set(filled.swaps.map(({ from }) => from));
        fit.items.forEach((item, i) => gaps.has(item.type_id) || expect(filled.fit.items[i], name).toEqual(item));
      }
    }
    expect(found).toBeGreaterThan(20);
    expect(refused).toBeLessThan(found);
  }, 120_000);

  // The game counts some of these as versions of one part, and tells the others apart by nothing but the name or the market.
  test.each([
    ['Covert Ops Cloaking Device II', 'Improved Cloaking Device II', "'Smokescreen' Covert Ops Cloaking Device II", '[Helios, x]\n\n\n\nCovert Ops Cloaking Device II'],
    ['Loki Core - Augmented Nuclear Reactor', 'Loki Core - Immobility Drivers', null, '[Loki, x]\n\n\n\n\nLoki Core - Augmented Nuclear Reactor'],
    ['Relic Analyzer I', 'Data Analyzer I', 'Relic Analyzer II', '[Helios, x]\n\nRelic Analyzer I'],
    ['Purloined Sansha Data Analyzer', 'Relic Analyzer I', 'Data Analyzer I', '[Helios, x]\n\nPurloined Sansha Data Analyzer'],
    ['Strip Miner I', 'Ice Harvester I', 'ORE Strip Miner', '[Hulk, x]\n\n\nStrip Miner I'],
    ['Ice Harvester I', 'Strip Miner I', 'ORE Ice Harvester', '[Hulk, x]\n\n\nIce Harvester I'],
    ['Cynosural Field Generator I', 'Covert Cynosural Field Generator I', null, '[Falcon, x]\n\n\nCynosural Field Generator I'],
    ['Cynosural Field Generator I', 'Industrial Cynosural Field Generator', null, '[Falcon, x]\n\n\nCynosural Field Generator I'],
    ['Radar ECM I', 'Ladar ECM I', 'Radar ECM II', '[Falcon, x]\n\nRadar ECM I'],
    ['Radar ECM I', 'Multispectral ECM I', 'Radar ECM II', '[Falcon, x]\n\nRadar ECM I'],
  ])('%s gives way to no %s, but to %s', async (gap, wrong, right, text) => {
    const bench = flight(read(text));
    // The window shows it, as something else.
    expect(names(gap)).toContain(wrong);
    expect(judged(bench, gap, wrong).same).toBe(false);
    expect(await run(bench, [gap], (name) => name === wrong)).toMatchObject({ reason: expect.stringMatching(/keinen Ersatz/), open: [id(gap)] });
    if (right) expect(await run(bench, [gap], (name) => [wrong, right].includes(name))).toMatchObject({ swaps: [{ to: id(right) }] });
  });

  test('of ammunition what changes the damage least comes first, then the same kind of damage, and versions do not count', async () => {
    const bench = flight(read(HURRICANE.replaceAll('Hail M', 'Republic Fleet EMP M')));
    const options = await optionsFor(bench, id('Republic Fleet EMP M'), rest);
    const away = options.map(({ delta }) => Math.round(Math.abs(delta.dps) * 10));
    expect(away).toEqual(away.toSorted((a, b) => a - b));
    expect(options.findIndex(({ variant }) => !variant)).toBeLessThan(options.findLastIndex(({ variant }) => variant));
    // These three lose equally much, and the other values of EMP M are farther away.
    const equal = options.filter(({ typeId }) => ['EMP M', 'Fusion M', 'Phased Plasma M'].some((name) => nameOf(typeId) === `Domination ${name}`));
    expect(new Set(equal.map(({ delta }) => Math.round(delta.dps * 10))).size).toBe(1);
    expect(equal.map(({ typeId }) => nameOf(typeId))[0]).toBe('Domination EMP M');
  });

  test('parts that fit alone but not together: the next best that do, or the reason with the amount', async () => {
    const bench = flight(reference('overload-enyo'));
    const gaps = [...new Set(bench.fit.items.filter(({ slot }) => ['high', 'medium', 'low'].includes(slot.type)).map(({ type_id }) => type_id))];
    const options = new Map<number, Judged[]>();
    for (const gap of gaps) {
      const all = await optionsFor(bench, gap, rest, gaps);
      if (all.length > 0) options.set(gap, all);
    }
    const free = (one: Judged) => one.stats.resources.powergrid.total - one.stats.resources.powergrid.used;
    // The hungriest of each that still goes in alone.
    const greedy = [...options.values()].map((all) => all.filter(({ fits }) => fits).toSorted((a, b) => free(a) - free(b))[0]!.typeId);
    const refused = await fillGaps(bench, options, (type) => greedy.includes(type), rest);
    expect(refused).toMatchObject({ reason: expect.stringMatching(/passt nicht zusammen.*(CPU|Powergrid): [\d,.]+\s(tf|MW) zu wenig/) });
    // With a lean one beside each there is a way.
    const lean = [...options.values()].map((all) => all.toSorted((a, b) => free(b) - free(a))[0]!.typeId);
    const filled = await fillGaps(bench, options, (type) => greedy.includes(type) || lean.includes(type), rest);
    expect(filled).toHaveProperty('fit');
  });
});

test('40 candidates are judged within a second, and none holds the page up for long', () => {
  for (const [name, type] of [['capital-naglfar', 'Capital Armor Repairer II'], ['capital-naglfar', 'Hexa 2500mm Repeating Cannon II'], ['cruise-typhoon', 'Cruise Missile Launcher II'], ['laser-long-apocalypse', 'Damage Control II']] as const) {
    const fit = reference(name);
    const bench = flight(fit);
    if (usesOf(fit, id(type)).length === 0) continue;
    const start = performance.now();
    for (const one of candidates(sde, id(type))) judge(bench, usesOf(fit, id(type)), one);
    expect(performance.now() - start, `${name} ${type}`).toBeLessThan(1000);
  }
});
