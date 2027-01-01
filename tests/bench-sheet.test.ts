import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { racks } from '../src/lib/bench/edit.ts';
import { sheetOf } from '../src/lib/bench/sheet.ts';
import { ruleText } from '../src/lib/bench/texts.ts';
import { sourcesOf } from '../src/lib/bench/sources.ts';
import { ATTR } from '../src/lib/sim/attributes.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { calculateFit, importFit, importKnown, withPilot, type Fit, type State } from '../src/lib/sim/engine.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { computeStats } from '../src/lib/sim/stats.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const read = (text: string) => importFit(text, all5).fit;
const file = (name: string) => read(readFileSync(`tests/fits/${name}`, 'utf8'));
/** What a module needs of the powergrid. */
const POWER = 30;
const sheet = (fit: Fit) => sheetOf(fit, calculateFit(fit, { validate: true }), sde);
const rack = (fit: Fit, name: string) => sheet(fit).racks.find((r) => r.rack === name)!;
const hold = (fit: Fit, name: string) => sheet(fit).holds.find((h) => h.place === name)!;

test('shows every place of the ship and what is in it', () => {
  const fit = file('projectile-long-hurricane.eft');
  expect(sheet(fit)).toMatchObject({ ship: { typeId: 24702, name: 'Hurricane' }, mode: null, violations: [], missingSkills: [], withoutVolley: [] });
  const high = rack(fit, 'high').slots;
  expect(high).toHaveLength(7);
  expect(high[0]).toMatchObject({ number: 1, noPlace: false, part: { index: 10, name: '650mm Artillery Cannon II', charge: 'Tremor M', chargeTypeId: sde.typeByName('Tremor M')!.id, loadable: true, state: 'active' } });
  expect(rack(fit, 'rig').slots.map(({ number, part }) => [number, part?.name ?? null])).toEqual([
    [1, 'Medium Core Defense Field Extender I'],
    [2, 'Medium Core Defense Field Extender I'],
    [3, null],
  ]);
  // Passive modules cannot do more than being online.
  expect(rack(fit, 'low').slots[0]!.part).toMatchObject({ state: 'online', maxState: 'online', loadable: false });
});

test('shows the mode, and no place for a subsystem that does not exist', () => {
  expect(sheet(file('t3-destroyer-svipul.esf')).mode).toBe('Svipul Defense Mode');
  const loki = file('t3-cruiser-loki.eft');
  expect(racks(loki, calculateFit(loki), sde).find((r) => r.rack === 'subsystem')!.slots).toHaveLength(5);
  expect(rack(loki, 'subsystem').slots.map(({ part }) => part?.name.split(' ')[1])).toEqual(['Core', 'Defensive', 'Offensive', 'Propulsion']);
  expect(rack(read('[Loki, empty]'), 'subsystem').slots.map(({ part }) => part)).toEqual([null, null, null, null]);
});

test('modules and squadrons beyond the places of the ship are marked, with the number of their slot', () => {
  const rifter = read('[Rifter, x]\n\n\n200mm AutoCannon I');
  const gun = rifter.items[0]!;
  const fit = { ...rifter, items: [gun, { ...gun, slot: { type: 'high' as const, index: 6 } }, gun] };
  const slots = rack(fit, 'high').slots;
  // No empty place 4 to 6: this ship has 3.
  expect(slots.map(({ number, noPlace, part }) => [number, noPlace, part?.index ?? null])).toEqual([
    [1, false, 0], [2, false, null], [3, false, null], [7, true, 1], [1, true, 2],
  ]);
  const squadron = { type_id: 40558, slot: { type: 'fighter_tube' as const, index: 0 }, quantity: 6, state: 'active' as const };
  expect(rack({ ...rifter, items: [squadron] }, 'fighter_tube').slots).toMatchObject([{ number: 1, noPlace: true, part: { quantity: 6 } }]);
});

test('names broken rules at the part and in the list, and missing skills', () => {
  const fit = read('[Rifter, x]\n\n50MN Microwarpdrive I');
  expect(sheet(fit).violations.join('\n')).toMatch(/Powergrid reicht nicht: [\d.,]+\sMW gebraucht, 51,3\sMW da/);
  const wrong = read('[Rifter, x]\n\n\n\nMedium Core Defense Field Extender I');
  const [text] = rack(wrong, 'rig').slots[0]!.part!.problems;
  expect(text).toMatch(/Größe/);
  expect(sheet(wrong).violations).toContain(`Medium Core Defense Field Extender I: ${text}`);
  const untrained = withPilot(file('projectile-long-hurricane.eft'), all5, {});
  expect(sheet(untrained).missingSkills).toContain('Medium Artillery Specialization 1 (du hast 0)');
});

test('what is not calculated or only assumed is named', () => {
  const pods = read('[Tholos, x]\n\n\nMedium Breacher Pod Launcher, SCARAB Breacher Pod M');
  expect(computeStats(pods)).toMatchObject({ dps: { total: 750 }, volley: { total: 0 } });
  expect(sheet(pods).withoutVolley).toEqual(['Medium Breacher Pod Launcher']);
  // Without ammunition 0 is right.
  expect(sheet(read('[Rifter, x]\n\n\n200mm AutoCannon I')).withoutVolley).toEqual([]);

  const fighters = read('[Thanatos, x]\n\n\n\nFirbolg II x27');
  expect(sheet(fighters).withoutVolley).toEqual(['Firbolg II']);

  const booster = JSON.stringify({ name: 'x', description: '', ship_type_id: 587, items: [{ type_id: 47793, flag: 'MedSlot0', quantity: 1 }] });
  expect(sheet(read(booster)).withoutValues).toEqual(['X-Large Abyssal Shield Booster (wie X-Large C5-L Compact Shield Booster)']);
  expect(rack(read(booster), 'medium').slots[0]!.part).toMatchObject({ mutation: 'unknown', mutated: 'Abyss-Modul, gerechnet wie X-Large C5-L Compact Shield Booster' });
  // What lies in the hold changes no value.
  expect(sheet(read(booster.replace('MedSlot0', 'Cargo'))).withoutValues).toEqual([]);
  const mutated = file('mutated-abaddon.esf');
  expect(sheet(mutated).withoutValues).toEqual([]);
  expect(rack(mutated, 'medium').slots[0]!.part).toMatchObject({ mutation: 'known', mutated: 'mutiert' });
});

test('drones, implants and boosters are in their holds', () => {
  const hawk = file('implants-boosters-hawk.eft');
  expect(hold(hawk, 'implant').parts.length + hold(hawk, 'booster').parts.length).toBeGreaterThan(1);
  expect(hold(file('light-drones-tristan.eft'), 'drone_bay').parts).toMatchObject([{ name: 'Warrior II', quantity: 5, state: 'active' }]);
});

test('empty holds are there too, but the one for fighters only on a ship that has it', () => {
  const holds = (ship: string) => sheet(read(`[${ship}, x]`)).holds.map(({ place }) => place);
  expect(holds('Rifter')).toEqual(['drone_bay', 'implant', 'booster', 'cargo']);
  expect(holds('Thanatos')).toContain('fighter_bay');
});

const words = (fit: Fit, ids: number[]) =>
  sourcesOf(fit, sde, ids).map(({ title, rows }) => `${title}\n${rows.map(({ name, amount }) => `${name}: ${amount}`).join('\n')}`).join('\n\n');

test('says where a value comes from, with names and percent', () => {
  const fit = file('projectile-long-hurricane.eft');
  const dps = words(fit, [ATTR.dps]);
  expect(dps).toContain('6× 650mm Artillery Cannon II: je 41,6');
  expect(dps).toMatch(/Gyrostabilizer II: \+10 %/);
  // The second one counts less.
  expect(dps).toMatch(/Gyrostabilizer II: \+8,7 % \(abgeschwächt, allein \+10 %\)/);
  expect(dps).toContain('Surgical Strike 5 (Skill): +15 %');
  expect(dps).toContain('Hurricane (Schiff): +25 %');

  const ehp = words(fit, [ATTR.ehp]);
  expect(ehp).toContain('Large Shield Extender II: +2.600');
  expect(ehp).toContain('2× Medium Core Defense Field Extender I: je +15 %');
  expect(ehp).toMatch(/Schild.*: 27\.410/);
  // The four damage types share one list when it is the same.
  expect(ehp.match(/Multispectrum Shield Hardener II/g)).toHaveLength(1);

  expect(words(fit, [ATTR.maxVelocity])).toContain('10MN Afterburner II');
  expect(words(file('heavy-missiles-drake.eft'), [ATTR.dps])).toContain('Ballistic Control System II: +10 %');
});

test('every value of every ship can be explained without the name of something internal', () => {
  for (const name of ['shield-active-maelstrom.eft', 'mixed-drones-gila.eft', 't3-destroyer-svipul.esf', 'capital-naglfar.eft', 'implants-boosters-hawk.eft']) {
    const text = Object.values(ATTR).map((id) => words(file(name), [id])).join('\n');
    expect(text).not.toMatch(/undefined|NaN|Infinity|Thousand|damagePerSecond/);
  }
});

test('a value says when it holds only for a moment or under a condition', () => {
  const running = (text: string) => {
    const fit = read(text);
    return sheet({ ...fit, items: fit.items.map((item) => ({ ...item, state: 'active' as const })) }).notes;
  };
  expect(running('[Muninn, x]\nAssault Damage Control II')).toEqual([{ of: 'ehp', short: '10 s', text: 'mit Assault Damage Control II, 10 s lang' }]);
  expect(running('[Paladin, x]\n\n\nBastion Module I')).toEqual([{ of: 'speed', short: null, text: 'steht wegen Bastion Module I' }]);
  expect(running('[Stratios, x]\n\n\nCovert Ops Cloaking Device II\nHeavy Neutron Blaster II, Void M')).toEqual([{ of: 'dps', short: 'getarnt', text: 'getarnt: keine DPS' }]);
  expect(running('[Kikimora, x]\n\n\nLight Entropic Disintegrator II, Occult S')).toEqual([{ of: 'dps', short: null, text: 'voll hochgefahren, Alpha auch' }]);
  expect(running('[Cyclone, x]\n\nLarge Ancillary Shield Booster, Navy Cap Booster 150')).toEqual([
    { of: 'repair', short: null, text: 'Schild, aktiv: 36 s lang, mit Nachladen 69,3 EHP/s' },
  ]);
  for (const text of ['[Muninn, x]\nDamage Control II', '[Stratios, x]\n\n\nHeavy Neutron Blaster II, Void M']) expect(running(text)).toEqual([]);
  expect(sheet(read('[Muninn, x]\nAssault Damage Control II')).notes).toHaveLength(1);
  // Not while they do not run, but overheated too, and the same thing only once.
  const inState = (text: string, state: State) => {
    const fit = read(text);
    return sheet({ ...fit, items: fit.items.map((item) => ({ ...item, state })) }).notes;
  };
  for (const text of ['[Muninn, x]\nAssault Damage Control II', '[Paladin, x]\n\n\nBastion Module I', '[Stratios, x]\n\n\nCovert Ops Cloaking Device II']) expect(inState(text, 'online'), text).toEqual([]);
  expect(inState('[Kikimora, x]\n\n\nLight Entropic Disintegrator II, Occult S', 'overload')).toHaveLength(1);
  expect(running('[Kikimora, x]\n\n\nLight Entropic Disintegrator II, Occult S\nLight Entropic Disintegrator II, Occult S')).toHaveLength(1);
  // Remote repair spools up without any DPS.
  expect(running('[Zarmazd, x]\n\n\nHeavy Mutadaptive Remote Armor Repairer II')).toEqual([]);
});

test('every module for moments that would change the values and does not run is named', () => {
  const off = (ship: string, rack: string, name: string) => sheet(importKnown(`[${ship}, x]${rack}${name}`, all5, sde).fit).momentary.flatMap(({ name, on }) => (on ? [] : [name]));
  for (const [ship, rack, name] of [
    ['Naglfar', '\n\n\n', 'Siege Module II'], ['Archon', '\n\n\n', 'Triage Module II'], ['Paladin', '\n\n\n', 'Bastion Module I'], ['Rorqual', '\n\n\n', 'Capital Industrial Core II'],
    ['Orca', '\n\n\n', 'Large Industrial Core II'], ['Porpoise', '\n\n\n', 'Medium Industrial Core II'], ['Muninn', '\n', 'Assault Damage Control II'], ['Archon', '\n', 'Capital Emergency Hull Energizer II'],
  ] as const) expect(off(ship, rack, name), name).toEqual([name]);
  // A jump drive and a cloak change none of the values.
  expect(off('Kikimora', '\n\n', 'Medium Micro Jump Drive')).toEqual([]);
  expect(off('Stratios', '\n\n\n', 'Covert Ops Cloaking Device II')).toEqual([]);
});

test('missing subsystems are a point that does not fit yet', () => {
  expect(sheet(read('[Loki, x]')).violations).toEqual(['Subsysteme fehlen (4)']);
  expect(sheet(file('t3-cruiser-loki.eft')).violations).toEqual([]);
  expect(sheet(read('[Rifter, x]')).violations).toEqual([]);
});

test('what is offline needs nothing, so it is said when the ship has too little for all of it', () => {
  const guns = (state: string) => read(`[Rifter, x]\n\n\n${`650mm Artillery Cannon II${state}\n`.repeat(2)}`);
  const all = calculateFit(guns('')).ship.attributes;
  const missing = all.get(ATTR.powerLoad)!.value - all.get(ATTR.powerOutput)!.value;
  expect(missing).toBeGreaterThan(100);
  expect(sheet(guns(' /offline')).allOnline).toEqual({ cpu: 0, powergrid: expect.closeTo(missing, 5) });
  expect(sheet(guns(' /offline')).violations).toEqual([]);
  // Then the values say it themselves.
  expect(sheet(guns('')).allOnline).toBeNull();
  expect(sheet(read('[Rifter, x]\nDamage Control II /offline')).allOnline).toBeNull();
});

test('a lack of less than what is shown is only a rounding error', () => {
  const output = calculateFit(read('[Rifter, x]')).ship.attributes.get(ATTR.powerOutput)!.value;
  const lack = (missing: number) => {
    const base = sde.typeByName('5MN Microwarpdrive II')!.id;
    const drive = { type_id: sde.typeByName('5MN Abyssal Microwarpdrive')!.id, slot: { type: 'medium', index: 0 }, state: 'offline', mutation: { base, attributes: new Map([[POWER, output + missing]]) } };
    return sheet({ ...read('[Rifter, x]'), items: [drive] } as Fit).allOnline;
  };
  expect(lack(0.04)).toBeNull();
  expect(lack(0.06)).toEqual({ cpu: 0, powergrid: expect.closeTo(0.06, 3) });
});

test('with every module online means those that can be online together', () => {
  const lack = (text: string) => sheet(read(text)).allOnline;
  const need = (text: string) => {
    const { attributes } = calculateFit(read(text)).ship;
    return attributes.get(ATTR.powerLoad)!.value - attributes.get(ATTR.powerOutput)!.value;
  };
  const guns = '650mm Artillery Cannon II\n'.repeat(2);
  // The ship allows one of the bursts online, whichever it is.
  const one = need(`[Drake, x]\n\n\nShield Command Burst II\n${guns.repeat(3)}`);
  expect(one).toBeGreaterThan(0);
  for (const state of ['', ' /offline']) {
    expect(lack(`[Drake, x]\n\n\nShield Command Burst II${state}\nShield Command Burst II /offline\n${guns.repeat(3)}`.replace('Cannon II', 'Cannon II /offline'))!.powergrid).toBeCloseTo(one, 3);
  }
  // One that cannot be online at all counts for nothing.
  const off = read(`[Rifter, x]\n\n\n${'650mm Artillery Cannon II /offline\n'.repeat(2)}`);
  const calc = calculateFit(off);
  expect(sheetOf(off, calc, sde).allOnline).not.toBeNull();
  expect(sheetOf(off, { ...calc, items: calc.items.map((item) => ({ ...item, max_state: 'offline' as const })) }, sde).allOnline).toBeNull();
  // What gives CPU helps as soon as it is online itself, so less is missing than without it.
  const launchers = 'Rapid Light Missile Launcher II /offline\n'.repeat(7);
  const without = lack(`[Rifter, x]\n\n\n${launchers}`)!.cpu;
  const [withIt, output] = [lack(`[Rifter, x]\nCo-Processor II /offline\n\n\n${launchers}`)!.cpu, calculateFit(read('[Rifter, x]')).ship.attributes.get(ATTR.cpuOutput)!.value];
  expect(without - withIt).toBeCloseTo(output * 0.1, 0);
});

test('hardpoints and cargo hold are counted, and what is off but matters is named', () => {
  const fit = read('[Hurricane, x]\n\n\n425mm AutoCannon II\n425mm AutoCannon II\nHeavy Missile Launcher II\n\n\n\n\nEMP M x1000\nCap Booster 800 x2');
  expect(sheet(fit)).toMatchObject({
    hardpoints: [{ kind: 'turret', used: 2, total: 6 }, { kind: 'launcher', used: 1, total: 3 }],
    cargo: { used: expect.closeTo(1000 * 0.0125 + 2 * 32, 3) },
    momentary: [],
  });
  expect(sheet(fit).cargo.total).toBeGreaterThan(400);
  // The same as in the rule of the engine.
  const full = { ...fit, items: fit.items.map((item) => (item.slot.type === 'cargo' ? { ...item, quantity: 9_000_000 } : item)) };
  const { violations } = calculateFit(full, { validate: true });
  const used = violations!.flatMap(({ rule }) => (rule.type === 'resource' && rule.resource === 'cargo_bay' ? [rule.used] : []));
  expect(used).toHaveLength(1);
  expect(sheet(full).cargo.used).toBeCloseTo(used[0]!, 0);

  const off = (text: string, format = importKnown) => sheet(format(text, all5, sde).fit).momentary;
  expect(off('[Naglfar, x]\n\n\nSiege Module II')).toEqual([{ index: 0, name: 'Siege Module II', rack: 'high', number: 1, on: false }]);
  expect(off('[Muninn, x]\nAssault Damage Control II')).toMatchObject([{ name: 'Assault Damage Control II' }]);
  expect(off('[Paladin, x]\n\n\nBastion Module I')).toHaveLength(1);
  expect(off('[Orca, x]\n\n\nLarge Industrial Core II')).toHaveLength(1);
  // Passive, or of no value for the ship.
  expect(off('[Rorqual, x]\nDamage Control II\n\n\nCynosural Field Generator I')).toEqual([]);
  const siege = importKnown('[Naglfar, x]\n\n\nSiege Module II', all5, sde).fit;
  expect(sheet({ ...siege, items: [{ ...siege.items[0]!, state: 'active' }] }).momentary).toMatchObject([{ index: 0, on: true }]);
  expect(sheet({ ...siege, items: [{ ...siege.items[0]!, state: 'offline' }] }).momentary).toMatchObject([{ on: false }]);
});

test('two different numbers never look the same in a message', () => {
  const said = (used: number, available: number) => ruleText({ type: 'resource', resource: 'powergrid', used, available }, String, String);
  expect(said(51.32, 51.28)).toBe('Powergrid reicht nicht: 51,32\u00a0MW gebraucht, 51,28\u00a0MW da');
  expect(said(640, 500)).toBe('Powergrid reicht nicht: 640\u00a0MW gebraucht, 500\u00a0MW da');
});
