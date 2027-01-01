import { expect, test } from 'vitest';
import { CHARGE_GROUPS, setState } from '../src/lib/bench/edit.ts';
import { factsOf, heatOf, workOn } from '../src/lib/bench/facts.ts';
import { ATTR } from '../src/lib/sim/attributes.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { calculateFit, importFit, withPilot, type Fit } from '../src/lib/sim/engine.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { statsFrom, weaponDamage } from '../src/lib/sim/stats.ts';
import { number } from '../src/lib/bench/format.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const read = (text: string) => importFit(text, all5).fit;
const facts = (fit: Fit, name: string, of = factsOf) =>
  Object.fromEntries(of(fit, calculateFit(fit), sde, fit.items.findIndex(({ type_id }) => sde.type(type_id)!.name === name)).map(({ label, value }) => [label, value]));
const heat = (fit: Fit, name: string) => facts(fit, name, (of, calc, _, index) => {
  const heat = heatOf(of, calc, index);
  const labels = heat.lines.map(({ label }) => label);
  workOn(heat, Infinity);
  // What stands there while it is worked out is what stands there then.
  expect(heat.lines.map(({ label }) => label)).toEqual(labels);
  expect(heatOf(of, calc, index)).toBe(heat);
  return heat.lines;
});

test('a turret says what it does with this ship, these skills and this charge', () => {
  const fit = read('[Claymore, x]\n\n\n425mm AutoCannon II, Hail M\n425mm AutoCannon II, Hail M');
  const calc = calculateFit(fit);
  const [gun] = weaponDamage(fit, calc);
  expect(facts(fit, '425mm AutoCannon II')).toEqual({
    Munition: '120 ×', DPS: `${number(gun!.dps, 1)} DPS`, Alpha: '194 HP: Kin\u00a042 · Exp\u00a0152', Optimal: '1,5 km', Falloff: '10,2 km', Tracking: '31,68', Zyklus: '3,9 s', Braucht: '18,8 tf CPU · 138,6 MW',
  });
  expect(factsOf(fit, calc, sde, 0)[0]!.charge).toMatchObject({ name: 'Hail M', kind: 't2', marks: ['explosive', 'kinetic'] });
  // Both together are what the ship shows.
  expect(gun!.dps * 2).toBeCloseTo(statsFrom(fit, calc).dps.total, 3);
  const untrained = withPilot(fit, all5, {});
  expect(facts(untrained, '425mm AutoCannon II')['DPS']).not.toBe(`${number(gun!.dps, 1)} DPS`);
  // One that does not shoot has no DPS, and that is not 0.
  const off = { ...fit, items: fit.items.map((item) => ({ ...item, state: 'online' as const })) };
  expect(facts(off, '425mm AutoCannon II')).not.toHaveProperty('DPS');
  expect(facts(off, '425mm AutoCannon II')).toHaveProperty('Falloff');
});

test('a launcher says range and explosion of its missile, and nothing of them without one', () => {
  const fit = read('[Claymore, x]\n\n\nHeavy Assault Missile Launcher II, Inferno Rage Heavy Assault Missile\nHeavy Missile Launcher II');
  expect(facts(fit, 'Heavy Assault Missile Launcher II')).toMatchObject({
    DPS: '88,8 DPS', Alpha: '294 HP: Therm\u00a0294', Reichweite: '25,3 km', Explosionsradius: '161 m', 'Explosionstempo': '131 m/s', Zyklus: '3,3 s',
  });
  expect(Object.keys(facts(fit, 'Heavy Missile Launcher II'))).toEqual(['Munition', 'Zyklus', 'Braucht']);
});

test('repair, propulsion and electronic warfare say how much, how far and what it costs', () => {
  const fit = read(`[Claymore, x]
Medium Armor Repairer II

50MN Microwarpdrive II
Warp Scrambler II
Stasis Webifier II
Large Shield Booster II

Shield Command Burst II, Shield Harmonizing Charge
Medium Remote Shield Booster II
Medium Energy Neutralizer II`);
  expect(facts(fit, 'Medium Armor Repairer II')).toEqual({ Repariert: '40,9 HP/s, 368 HP je Zyklus', Zyklus: '9,0 s', Capacitor: '160 GJ je Zyklus, 17,8 GJ/s', Braucht: '28,0 tf CPU · 138,0 MW' });
  expect(facts(fit, 'Medium Remote Shield Booster II')).toMatchObject({ Repariert: '42,5 HP/s, 340 HP je Zyklus', Reichweite: '6,0 km', Falloff: '9,0 km' });
  const drive = facts(fit, '50MN Microwarpdrive II');
  expect(drive).toMatchObject({ 'Tempo des Schiffs': `${number(calculateFit(fit).ship.attributes.get(ATTR.maxVelocity)!.value)} m/s`, Capacitor: '120 GJ je Zyklus, 12,0 GJ/s' });
  expect(drive['Signatur']).toBe('+475 %');
  expect(facts(fit, 'Warp Scrambler II')).toMatchObject({ Reichweite: '9,0 km', 'Stärke gegen Warp': '2' });
  expect(facts(fit, 'Stasis Webifier II')).toMatchObject({ Reichweite: '10,0 km', Tempo: '−60 %' });
  expect(facts(fit, 'Medium Energy Neutralizer II')).toMatchObject({ Reichweite: '10,0 km', Falloff: '5,0 km', Neutralisiert: '180 GJ' });
  const legion = read('[Legion, x]\nAssault Damage Control II\n\n\nMedium Energy Nosferatu II\nMedium Remote Capacitor Transmitter II\nDrone Link Augmentor II\nHeavy Entropic Disintegrator II, Baryon Exotic Plasma M');
  expect(facts(legion, 'Medium Energy Nosferatu II')['Überträgt']).toBe('36 GJ');
  expect(facts(legion, 'Medium Remote Capacitor Transmitter II')['Überträgt']).toBe('117 GJ');
  expect(facts(legion, 'Drone Link Augmentor II')['Drohnenreichweite']).toBe('+24,0 km');
  expect(facts(legion, 'Assault Damage Control II')).toMatchObject({ Dauer: '10,1 s, dann 150,0 s Pause' });
  expect(facts(legion, 'Assault Damage Control II')).not.toHaveProperty('Zyklus');
  expect(facts(legion, 'Heavy Entropic Disintegrator II')['DPS']).toMatch(/^[\d,]+ DPS, voll hochgefahren$/);
  expect(facts(fit, 'Shield Command Burst II')).toMatchObject({ 'Stärke': '−17,3 %', Reichweite: '65,8 km', 'Wirkt': '103,5 s' });
  // Four effects of the same size are one number, two different ones are two.
  const burst = (charge: string) => facts(read(`[Claymore, x]\n\n\nSkirmish Command Burst II, ${charge}`), 'Skirmish Command Burst II')['Stärke'];
  expect(burst('Rapid Deployment Charge')).toMatch(/^[+−][\d,]+ %$/);
});

test('a script and an ancillary module change the numbers, a passive one says what it gives in at most four lines', () => {
  const booster = (script: string) => facts(read(`[Claymore, x]\n\nSensor Booster II${script}`), 'Sensor Booster II');
  expect(booster(', Scan Resolution Script')['Scan-Auflösung']).not.toBe(booster('')['Scan-Auflösung']);
  const control = read('[Hurricane, x]\nDamage Control II\nGyrostabilizer II\nCapacitor Power Relay II\n\nLarge Shield Extender II\nMultispectrum Shield Hardener II\n\n\nMedium Core Defense Field Extender I');
  expect(facts(control, 'Damage Control II')).toEqual({ 'Resistenz, Schild': '12,5 %', 'Resistenz, Panzer': '15 %', 'Resistenz, Hülle': '40 %', Braucht: '30,0 tf CPU · 1,0 MW' });
  expect(facts(control, 'Gyrostabilizer II')).toMatchObject({ Schaden: '× 1,1', Feuerrate: '+10,5 %' });
  expect(facts(control, 'Large Shield Extender II')).toMatchObject({ Schildpunkte: '+2.600 HP', Signatur: '+25 m' });
  expect(facts(control, 'Multispectrum Shield Hardener II')).toMatchObject({ Resistenz: '32,5 %' });
  expect(facts(control, 'Medium Core Defense Field Extender I')).toMatchObject({ Schildpunkte: '+15 %', Braucht: '50 Pkt. Kalibrierung' });
  expect(facts(read('[Rifter, x]\n\nSmall Capacitor Booster II, Navy Cap Booster 400'), 'Small Capacitor Booster II')).toMatchObject({ 'Gibt Capacitor': '400 GJ' });
  const ancillary = (charge: string) => facts(read(`[Claymore, x]\nMedium Ancillary Armor Repairer${charge && ', Nanite Repair Paste'}\n\nMedium Ancillary Shield Booster${charge && ', Navy Cap Booster 50'}`), 'Medium Ancillary Shield Booster');
  // It runs without the capacitor, and gives it nothing.
  expect(ancillary('full')).toMatchObject({ Munition: '9 ×' });
  expect(ancillary('full')).not.toHaveProperty('Gibt Capacitor');
  expect(ancillary('')).toMatchObject({ Munition: 'keine Munition geladen' });
});

test('a pause is said wherever the active time comes from', () => {
  const lines = (ship: string, name: string) => {
    const fit: Fit = { ship: { type_id: sde.typeByName(ship)!.id }, character: { skills: all5 }, items: [{ type_id: sde.typeByName(name)!.id, slot: { type: 'medium', index: 0 }, state: 'active' }] };
    return facts(fit, name);
  };
  expect(lines('Caracal', 'Signature Radius Suppressor I')).toMatchObject({ Dauer: '15,0 s, dann 150,0 s Pause' });
  expect(lines('Sunesis', 'Interdiction Nullifier II')).toMatchObject({ Dauer: '15,0 s, dann 150,0 s Pause' });
  expect(lines('Kikimora', 'Defender Launcher I')).toMatchObject({ Dauer: '5,0 s, dann 120,0 s Pause' });
  expect(lines('Hound', 'Bomb Launcher II')).toMatchObject({ Dauer: '10,0 s, dann 67,5 s Pause' });
  expect(lines('Hound', 'Bomb Launcher II')).not.toHaveProperty('Zyklus');
  expect(lines('Rorqual', 'Pulse Activated Nexus Invulnerability Core')).toMatchObject({ Wirkt: '360,0 s, dann 600,0 s Pause' });
  expect(lines('Rorqual', 'Pulse Activated Nexus Invulnerability Core')).not.toHaveProperty('Dauer');
  expect(lines('Hound', 'Medium Micro Jump Drive')).toMatchObject({ Dauer: '9,0 s, dann 180,0 s Pause' });
  expect(lines('Claymore', 'Shield Command Burst II')['Wirkt']).toMatch(/^[\d,]+ s$/);
});

test('a repairer that gets stronger says for when its number is, and an abyssal ancillary booster gives no capacitor', () => {
  const remote = read('[Guardian, x]\n\n\nHeavy Mutadaptive Remote Armor Repairer II\nMedium Remote Armor Repairer II');
  expect(facts(remote, 'Heavy Mutadaptive Remote Armor Repairer II')['Repariert']).toMatch(/ je Zyklus, voll hochgefahren$/);
  expect(facts(remote, 'Medium Remote Armor Repairer II')['Repariert']).toMatch(/ je Zyklus$/);
  for (const size of ['Medium', 'Large', 'X-Large', 'Capital']) {
    const name = `${size} Abyssal Ancillary Shield Booster`;
    const fit: Fit = {
      ship: { type_id: sde.typeByName('Claymore')!.id },
      character: { skills: all5 },
      items: [{ type_id: sde.typeByName(name)!.id, slot: { type: 'medium', index: 0 }, state: 'active', charge: { type_id: sde.typeByName('Navy Cap Booster 150')!.id } }],
    };
    expect(facts(fit, name)).not.toHaveProperty('Gibt Capacitor');
  }
});

test('no module of the game has an endless list, an empty value or a number that is none', () => {
  const ship = sde.typeByName('Claymore')!.id;
  const modules = [...sde.typesInCategory(7), ...sde.typesInCategory(32)].filter(({ published }) => published);
  expect(modules.length).toBeGreaterThan(3000);
  // The words of the game that are the same in German.
  const same = ['CPU', 'Powergrid', 'Falloff'];
  const english = new Set(modules.flatMap(({ attributes }) => [...attributes.keys()].flatMap((id) => sde.attribute(id)?.displayName ?? [])).filter((name) => !same.includes(name)));
  for (const { id, name } of modules) {
    const fit: Fit = { ship: { type_id: ship }, character: { skills: all5 }, items: [{ type_id: id, slot: { type: 'high', index: 0 }, state: 'active' }] };
    const lines = factsOf(fit, calculateFit(fit), sde, 0);
    expect(lines.length, name).toBeLessThanOrEqual(12);
    for (const { label, value } of lines) expect(`${label}: ${value}`, name).not.toMatch(/NaN|Infinity|undefined|: $|: −?0(,0+)? /);
    expect(new Set(lines.map(({ label }) => label)).size, name).toBe(lines.length);
    expect(lines.filter(({ label }) => english.has(label)), name).toEqual([]);
  }
});

test('a full magazine is a whole number of charges for every charge of every module', () => {
  const ship = sde.typeByName('Claymore')!.id;
  const charges = [...sde.typesInCategory(8)].filter(({ published }) => published);
  let pairs = 0;
  for (const module of [...sde.typesInCategory(7)].filter(({ published }) => published)) {
    const { capacity = 0 } = module;
    const groups = CHARGE_GROUPS.map((group) => module.attributes.get(group));
    // The largest charge of each size of hold is enough: the rest is the same division.
    const fitting = charges.filter((charge) => groups.includes(charge.groupId) && (charge.volume ?? 0) > 0 && charge.volume! <= capacity && [undefined, charge.attributes.get(128)].includes(module.attributes.get(128)));
    const items = [...new Map(fitting.map((charge) => [charge.volume, charge])).values()].map((charge, index) => ({ type_id: module.id, slot: { type: 'high' as const, index }, state: 'online' as const, charge: { type_id: charge.id } }));
    if (items.length === 0) continue;
    const fit: Fit = { ship: { type_id: ship }, character: { skills: all5 }, items };
    const calc = calculateFit(fit);
    for (const [i, { charge }] of items.entries()) {
      const holds = capacity / sde.type(charge.type_id)!.volume!;
      // Only a real fraction is cut off.
      const whole = Math.abs(holds - Math.round(holds)) < 1e-4 ? Math.round(holds) : Math.floor(holds);
      const [line] = factsOf(fit, calc, sde, i);
      expect(line!.value, `${module.name} with ${sde.type(charge.type_id)!.name}`).toBe(`${number(whole)} ×`);
      pairs++;
    }
  }
  expect(pairs).toBeGreaterThan(400);
});

test('beside a hot module that mostly burns out first, it is said how often the neighbour goes with it', () => {
  const rifter = read('[Rifter, x]\n\n5MN Microwarpdrive II\nWarp Scrambler II\nStasis Webifier II');
  expect(heat(setState(rifter, [0], 'overload'), 'Warp Scrambler II')['Hitze der Nachbarn']).toMatch(/^brennt in etwa [12] von 10 Fällen durch, meist erst nach \d+ s$/);
  expect(heat(setState(rifter, [0], 'overload'), 'Stasis Webifier II')['Hitze der Nachbarn']).toBe('hält in mehr als 9 von 10 Fällen');
});

test('an overheated module says how long it lasts, one that could be how long it would, and a neighbour when it goes', () => {
  const text = '[Hurricane, x]\n\n10MN Afterburner II\nWarp Scrambler II\nLarge Shield Extender II\n\n650mm Artillery Cannon II, EMP M\n650mm Artillery Cannon II, EMP M';
  const fit = read(text);
  const [LASTS, WOULD, BESIDE] = ['Überhitzt hält es', 'Überhitzt hielte es', 'Hitze der Nachbarn'];
  const span = /^etwa \d+ bis \d+ Zyklen \(\d+ bis \d+ (s|min)\)$/;
  // Nothing is hot yet.
  const cold = heat(fit, '10MN Afterburner II');
  expect(cold[WOULD]).toMatch(span);
  expect(cold).not.toHaveProperty([LASTS]);
  for (const label of [LASTS, WOULD, BESIDE]) expect(heat(fit, 'Large Shield Extender II')).not.toHaveProperty([label]);

  const hot = setState(fit, [fit.items.findIndex(({ type_id }) => sde.type(type_id)!.name === '10MN Afterburner II')], 'overload');
  // It is what was promised before.
  expect(heat(hot, '10MN Afterburner II')[LASTS]).toBe(cold[WOULD]);
  expect(heat(hot, '10MN Afterburner II')).not.toHaveProperty([WOULD]);
  expect(heat(hot, 'Large Shield Extender II')[BESIDE]).toMatch(/von 10 Fällen/);
  // Hit by the drive already, and worse with its own heat on top.
  const scrambler = heat(hot, 'Warp Scrambler II');
  expect(scrambler[BESIDE]).toMatch(/von 10 Fällen/);
  expect(scrambler[WOULD]).toMatch(span);
  expect(scrambler[WOULD]).not.toBe(heat(fit, 'Warp Scrambler II')[WOULD]);
  // A gun without ammunition does not shoot, so it heats nothing.
  const empty = setState(read(text.replaceAll(', EMP M', '')), [3, 4], 'overload');
  expect(empty.items[4]!.slot.type).toBe('high');
  for (const label of [LASTS, WOULD, BESIDE]) expect(heat(empty, '650mm Artillery Cannon II')).not.toHaveProperty([label]);
  // Another rack stays cold.
  expect(heat(hot, '650mm Artillery Cannon II')[WOULD]).toBe(heat(fit, '650mm Artillery Cannon II')[WOULD]);
});
