import { describe, expect, test } from 'vitest';
import {
  addTo,
  addReady,
  copyInto,
  fillSlots,
  freed,
  freeSlots,
  heldBack,
  launchable,
  launchFighters,
  loopState,
  moveDrones,
  mayRun,
  nextState,
  putModule,
  racks,
  recallFighters,
  removeItem,
  sameKind,
  sameWeapons,
  setCharge,
  setMode,
  setQuantity,
  setState,
  statesOf,
  switchTo,
  tubes,
  type Rack,
} from '../src/lib/bench/edit.ts';
import { History } from '../src/lib/bench/history.ts';
import { ATTR, FITTING_ATTR } from '../src/lib/sim/attributes.ts';
import { calculateFit, exportEsf, importFit, importKnown, MAX_FIT_ITEMS, withPilot, type Fit, type FitItem } from '../src/lib/sim/engine.ts';
import { exportEft } from '../src/lib/sim/export.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { computeStats } from '../src/lib/sim/stats.ts';
import { readReferenceFits } from '../tools/pyfa-ref/reference-fits.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const references = readReferenceFits();
const read = (text: string) => importFit(text, all5).fit;
const reference = (name: string) => read(references.find((r) => r.name === name)!.text);
const id = (name: string) => sde.typeByName(name)!.id;
const nameOf = (item: FitItem) => sde.type(item.type_id)!.name;
const indexOf = (fit: Fit, name: string) => fit.items.findIndex((item) => nameOf(item) === name);
const at = (fit: Fit, rack: Rack, slot: number) =>
  fit.items.filter((item) => item.slot.type === rack && item.slot.index === slot);
const slotsOf = (fit: Fit, rack: Rack) => racks(fit, calculateFit(fit), sde).find((r) => r.rack === rack)?.slots;

const RACK_OF_EFFECT: Record<string, Rack> = {
  hiPower: 'high',
  medPower: 'medium',
  loPower: 'low',
  rigSlot: 'rig',
  subSystem: 'subsystem',
  serviceSlot: 'service',
};

/** Every published module, with its rack. */
const modules = [...sde.types()].flatMap((type) => {
  const names = [...type.effectIds].map((effect) => sde.effect(effect)?.name ?? '');
  const rack = names.map((name) => RACK_OF_EFFECT[name]).find((r) => r !== undefined);
  return type.published && rack ? [{ typeId: type.id, rack }] : [];
});

test.each(references)('a change and its reverse leave $name as it was', ({ text }) => {
  const before = exportEsf(read(text));
  const history = new History(read(text));
  history.push(removeItem(history.fit, 0));
  expect(exportEsf(history.fit)).not.toBe(before);
  expect(exportEsf(history.undo())).toBe(before);
});

describe('what a change must not lose', () => {
  test('a mutated module keeps its values when another one is changed', () => {
    const fit = reference('mutated-abaddon');
    const mutated = fit.items.findIndex((item) => item.mutation);
    const { mutation } = structuredClone(fit.items[mutated]!);
    expect((mutation!.attributes as Map<number, number>).size).toBeGreaterThan(0);
    const changed = putModule(fit, sde, 'low', 0, id('Gyrostabilizer II'));
    expect(changed.items[mutated]!.mutation).toEqual(mutation);
    expect(read(exportEsf(changed)).items.find((item) => item.mutation)!.mutation).toEqual(mutation);
  });

  test('overload and the mode survive a change', () => {
    const enyo = reference('overload-enyo');
    const changed = putModule(enyo, sde, 'low', 0, id('Damage Control II'));
    expect(changed.items.map((item) => item.state)).toEqual(enyo.items.map((item) => item.state));
    expect(changed.items.filter((item) => item.state === 'overload')).toHaveLength(5);

    const svipul = reference('t3-destroyer-svipul');
    expect(svipul.ship.mode).toBeDefined();
    expect(removeItem(svipul, 0).ship).toEqual(svipul.ship);
  });

  test('launched drones stay launched', () => {
    const fit = reference('mixed-drones-gila');
    const launched = (f: Fit) => f.items.filter((item) => item.slot.type === 'drone_bay' && item.state === 'active');
    expect(launched(fit)).toHaveLength(2);
    const changed = addTo(removeItem(fit, 0), sde, 'drone_bay', id('Hammerhead II'), 3);
    expect(launched(changed)).toEqual(launched(fit));
  });

  test('fields these functions do not know stay', () => {
    const fit: Fit = {
      ...reference('implants-boosters-hawk'),
      environment: { security: 'null_sec' },
      incoming: { buffs: [{ id: 1, value: 2 }] },
    };
    const booster = indexOf(fit, 'Strong Blue Pill Booster');
    fit.items[booster] = { ...fit.items[booster]!, booster_side_effects: [1], spool: { multiplier_bonus: 0.5 }, fighter_abilities: [2] };
    const { items, ...rest } = setState(fit, [booster], 'offline');
    const { items: _, ...before } = fit;
    expect(rest).toEqual(before);
    expect(items[booster]).toEqual({ ...fit.items[booster], state: 'offline' });
  });

  test('no function changes the fit it is given', () => {
    const guns = reference('projectile-long-hurricane');
    const mutated = reference('mutated-abaddon').items.find((item) => item.mutation)!;
    const drones = addTo(guns, sde, 'drone_bay', id('Hobgoblin II'), 2);
    const boosted = addTo(drones, sde, 'booster', id('Strong Blue Pill Booster'), 1);
    const implanted = addTo(boosted, sde, 'implant', id('High-grade Crystal Alpha'), 1);
    const carrying = launchFighters(addTo(implanted, sde, 'fighter_bay', id('Firbolg II'), 20), sde, implanted.items.length, 0);
    const fit = deepFreeze({ ...carrying, items: [...carrying.items, { ...mutated, slot: { type: 'medium' as const, index: 4 } }] });
    // Freezing does not stop a Map from changing, the comparison does.
    const before = structuredClone(fit);
    const gun = indexOf(fit, '650mm Artillery Cannon II');
    const drone = indexOf(fit, 'Hobgoblin II');
    const changes: Record<string, () => unknown> = {
      racks: () => racks(fit, calculateFit(fit), sde),
      tubes: () => tubes(fit, calculateFit(fit)),
      launchFighters: () => launchFighters(fit, sde, implanted.items.length, 0),
      recallFighters: () => recallFighters(fit, implanted.items.length + 1),
      putModule: () => putModule(fit, sde, 'high', 0, id('720mm Howitzer Artillery II')),
      removeItem: () => removeItem(fit, 0),
      setState: () => setState(fit, [gun, fit.items.length - 1], 'overload'),
      setCharge: () => [setCharge(fit, [gun], id('Quake M')), setCharge(fit, [gun], null)],
      sameWeapons: () => sameWeapons(fit, sde, gun),
      setQuantity: () => [setQuantity(fit, drone, 5), setQuantity(fit, drone, 0)],
      addTo: () => [
        addTo(fit, sde, 'drone_bay', id('Hobgoblin II'), 1),
        addTo(fit, sde, 'cargo', id('Quake M'), 1),
        addTo(fit, sde, 'implant', id('High-grade Amulet Alpha'), 1),
        addTo(fit, sde, 'booster', id('Strong Blue Pill Booster'), 1),
      ],
      moveDrones: () => [moveDrones(fit, drone, 1, 'active'), moveDrones(moveDrones(fit, drone, 1, 'active'), drone, 1, 'active')],
      launchable: () => launchable(fit, calculateFit(fit), drone),
      setMode: () => setMode(fit, 34564),
      History: () => {
        const history = new History(fit);
        history.push(removeItem(fit, 0));
        history.undo();
        history.redo();
      },
    };
    for (const [name, change] of Object.entries(changes)) {
      change();
      expect(fit, name).toEqual(before);
    }
  });
});

describe('racks', () => {
  test('racks shows empty slots and modules beyond the last slot', () => {
    const fit = reference('projectile-long-hurricane');
    const shown = racks(fit, calculateFit(fit), sde);
    expect(shown.map((r) => [r.rack, r.slots.length])).toEqual([['high', 7], ['medium', 4], ['low', 6], ['rig', 3]]);
    const guns = fit.items.flatMap((item, index) => (item.slot.type === 'high' ? [index] : []));
    expect(shown[0]!.slots).toEqual([...guns, null]);

    const beyond = putModule(fit, sde, 'high', 9, id('Small Energy Neutralizer II'));
    expect(slotsOf(beyond, 'high')).toEqual([...guns, null, null, null, fit.items.length]);
  });

  test('a removed module leaves a gap and the others stay in their slots', () => {
    const fit = reference('projectile-long-hurricane');
    const first = indexOf(fit, '650mm Artillery Cannon II');
    expect(slotsOf(removeItem(fit, first), 'high')).toEqual([null, first, first + 1, first + 2, first + 3, first + 4, null]);
  });

  test('the slots follow the subsystems, and no module disappears', () => {
    const fit = reference('t3-cruiser-loki');
    expect(slotsOf(fit, 'high')).toHaveLength(8);
    const without = removeItem(fit, indexOf(fit, 'Loki Offensive - Launcher Efficiency Configuration'));
    const slots = slotsOf(without, 'high')!;
    expect(slots.length).toBeLessThan(8);
    expect(slots.filter((index) => index !== null)).toHaveLength(2);
  });

  test('two modules in one slot are both shown', () => {
    const fit = reference('projectile-long-hurricane');
    const gun = indexOf(fit, '650mm Artillery Cannon II');
    const twice = { ...fit, items: [...fit.items, fit.items[gun]!] };
    expect(slotsOf(twice, 'high')).toEqual([...slotsOf(fit, 'high')!, fit.items.length]);
    expect(at(putModule(twice, sde, 'high', 0, id('720mm Howitzer Artillery II')), 'high', 0)).toHaveLength(1);
  });

  test('of two modules in one slot only the chosen one is replaced', () => {
    const fit = read('[Hurricane, x]\n\n\n650mm Artillery Cannon II, EMP M');
    const other: FitItem = { type_id: id('Heavy Missile Launcher II'), slot: { type: 'high', index: 0 }, quantity: 1, state: 'active' };
    const twice = { ...fit, items: [...fit.items, other] };
    const bigger = id('720mm Howitzer Artillery II');
    const first = putModule(twice, sde, 'high', 0, bigger, 0);
    expect(first.items).toEqual([{ ...fit.items[0], type_id: bigger }, other]);
    expect(first.items[1]).toBe(other);
    // The charge is that of the chosen one, so the launcher had none to give.
    const second = putModule(twice, sde, 'high', 0, bigger, 1);
    expect(second.items).toEqual([fit.items[0], { ...other, type_id: bigger }]);
    expect(second.items[0]).toBe(fit.items[0]);
  });
});

describe('putModule', () => {
  test('puts a module into an empty slot and replaces what is there', () => {
    const fit = reference('projectile-long-hurricane');
    const added = putModule(fit, sde, 'high', 6, id('Small Energy Neutralizer II'));
    expect(added.items).toHaveLength(fit.items.length + 1);
    expect(at(added, 'high', 6)).toEqual([
      { type_id: id('Small Energy Neutralizer II'), slot: { type: 'high', index: 6 }, quantity: 1, state: 'active' },
    ]);
    const replaced = putModule(added, sde, 'high', 6, id('Drone Link Augmentor II'));
    expect(replaced.items).toHaveLength(added.items.length);
    expect(at(replaced, 'high', 6).map(nameOf)).toEqual(['Drone Link Augmentor II']);
  });

  test('replacing a weapon keeps the charge only if it fits', () => {
    const fit = reference('projectile-long-hurricane');
    expect(at(fit, 'high', 0)[0]!.charge).toEqual({ type_id: id('Tremor M') });
    const bigger = putModule(fit, sde, 'high', 0, id('720mm Howitzer Artillery II'));
    expect(at(bigger, 'high', 0)[0]!.charge).toEqual({ type_id: id('Tremor M') });
    const launcher = putModule(fit, sde, 'high', 0, id('Heavy Missile Launcher II'));
    expect(at(launcher, 'high', 0)[0]!.charge).toBeUndefined();
  });

  test('a kept charge is one the engine accepts, a dropped one is not', () => {
    // One module for each combination of charge groups, size and capacity.
    const groups = [FITTING_ATTR.chargeGroup1, FITTING_ATTR.chargeGroup2, FITTING_ATTR.chargeGroup3, FITTING_ATTR.chargeGroup4, FITTING_ATTR.chargeGroup5];
    const kinds = new Map<string, { typeId: number; rack: Rack; groups: number[] }>();
    for (const { typeId, rack } of modules) {
      const type = sde.type(typeId)!;
      const allowed = groups.flatMap((group) => type.attributes.get(group) ?? []);
      if (allowed.length > 0) kinds.set([allowed, type.attributes.get(FITTING_ATTR.chargeSize), type.capacity].join(), { typeId, rack, groups: allowed });
    }
    const outcomes = { kept: 0, dropped: 0 };
    for (const { typeId, rack, groups } of kinds.values()) {
      // One charge for each group, size and volume.
      const charges = new Map([id('Tremor M'), ...groups.flatMap((group) => sde.typesInGroup(group).filter((t) => t.published).map((t) => t.id))].map(
        (charge) => {
          const { groupId, attributes, volume } = sde.type(charge)!;
          return [[groupId, attributes.get(FITTING_ATTR.chargeSize), volume].join(), charge];
        },
      ));
      for (const charge of charges.values()) {
        const item: FitItem = { type_id: typeId, slot: { type: rack, index: 0 }, quantity: 1, state: 'active', charge: { type_id: charge } };
        const loaded: Fit = { ship: { type_id: id('Hurricane') }, items: [item] };
        const { violations } = calculateFit(loaded, { validate: true });
        const accepted = !violations!.some(
          ({ rule }) => rule.type === 'charge_group' || rule.type === 'charge_size' || (rule.type === 'resource' && rule.resource === 'charge_capacity'),
        );
        const kept = putModule(loaded, sde, rack, 0, typeId).items[0]!.charge !== undefined;
        expect(kept, `${sde.type(typeId)!.name} with ${sde.type(charge)!.name}`).toBe(accepted);
        outcomes[kept ? 'kept' : 'dropped']++;
      }
    }
    expect(outcomes.kept).toBeGreaterThan(300);
    expect(outcomes.dropped).toBeGreaterThan(100);
  });

  test('every kind of module gives the same fit as importing it as text', () => {
    const empty = read('[Hurricane, x]');
    const seen = new Set<string>();
    // One module for each combination of group and effects.
    const kinds = new Map(modules.map((module) => {
      const { groupId, effectIds } = sde.type(module.typeId)!;
      return [[groupId, ...[...effectIds].sort()].join(), module];
    }));
    for (const { typeId, rack } of kinds.values()) {
      const name = sde.type(typeId)!.name;
      const fit = putModule(empty, sde, rack, 0, typeId);
      expect(fit, name).toEqual(importKnown(`[Hurricane, x]\n${name}`, all5, sde).fit);
      seen.add(fit.items[0]!.state);
    }
    expect([...seen].sort()).toEqual(['active', 'online']);
  });

  test('cloaks and gas harvesters start online, also for a pilot without skills', () => {
    const fit = { ...read('[Hurricane, x]'), character: { skills: allSkills(sde, 0) } };
    const stateOf = (name: string) => putModule(fit, sde, 'high', 0, id(name)).items[0]!.state;
    expect(['Prototype Cloaking Device I', 'Gas Cloud Harvester II', 'Gas Cloud Scoop II', '720mm Howitzer Artillery II'].map(stateOf)).toEqual([
      'online', 'online', read('[Hurricane, x]\nGas Cloud Scoop II').items[0]!.state, 'active',
    ]);
  });

  test.each([
    ['Rifter', 'medium', '5MN Microwarpdrive II', '1MN Afterburner II', 'online'],
    ['Hurricane', 'high', 'Armor Command Burst II', 'Shield Command Burst II', 'offline'],
  ] as const)('a second module of a limited group on a %s starts as low as the import puts it', (ship, rack, first, second, state) => {
    const one = putModule(read(`[${ship}, x]`), sde, rack, 0, id(first));
    const two = putModule(one, sde, rack, 1, id(second));
    expect(two).toEqual(read(`[${ship}, x]\n${first}\n${second}`));
    expect(two.items.map((item) => item.state)).toEqual(['active', state]);
    // Also in an earlier slot the new one gives way, because the others keep their states.
    const later = setState(putModule(read(`[${ship}, x]`), sde, rack, 1, id(first)), [0], 'overload');
    expect(putModule(later, sde, rack, 0, id(second)).items.map((item) => item.state)).toEqual(['overload', state]);
  });

  test('fighters on board do not get in the way', () => {
    const fit = addTo(read('[Thanatos, x]'), sde, 'fighter_bay', id('Firbolg II'), 4);
    const changed = putModule(fit, sde, 'medium', 0, id('Cap Recharger II'));
    expect(changed.items).toEqual([fit.items[0], expect.objectContaining({ slot: { type: 'medium', index: 0 }, state: 'online' })]);
  });

  test('a type the game data does not know is refused', () => {
    const fit = reference('projectile-long-hurricane');
    const unknown = expect.objectContaining({ code: 'UNKNOWN_TYPE' });
    expect(() => putModule(fit, sde, 'high', 0, 999_999_999)).toThrow(unknown);
    expect(() => addTo(fit, sde, 'implant', id('Gyrostabilizer II'), 1)).toThrow(unknown);
  });
});

describe('the state of a module', () => {
  const BURST = 'Shield Command Burst II';
  const states = (fit: Fit) => fit.items.map((item) => item.state);
  const limit = (fit: Fit, index: number) => heldBack(fit, calculateFit(fit), sde, index);
  const put = (fit: Fit, rack: Rack, slot: number, name: string) => putModule(fit, sde, rack, slot, id(name));

  test('a burst beyond the limit is offline, says how many the ship allows, and may run once there is room', () => {
    const three = [0, 1, 2].reduce((fit, slot) => put(fit, 'high', slot, BURST), read('[Claymore, x]'));
    expect(states(three)).toEqual(['active', 'active', 'offline']);
    expect(limit(three, 2)).toEqual({ limit: 'online', allowed: 2, groupId: sde.type(id(BURST))!.groupId });
    expect(limit(three, 0)).toBeNull();
    expect(mayRun(three, calculateFit(three), sde)).toBeNull();
    // The engine says the same of the state above.
    const { violations } = calculateFit(setState(three, [2], 'online'), { validate: true });
    expect(violations![0]!.rule).toMatchObject({ type: 'max_group', limit: 'online', allowed: 2, used: 3 });
    // Nothing is switched on by itself.
    const rig = put(three, 'rig', 0, 'Medium Command Processor I');
    expect(states(rig).slice(0, 3)).toEqual(['active', 'active', 'offline']);
    expect(limit(rig, 2)).toBeNull();
    expect(mayRun(rig, calculateFit(rig), sde)).toBe(2);
    const all = switchTo(rig, sde, 2, 'active');
    expect(calculateFit(all, { validate: true }).violations).toEqual([]);
    expect(mayRun(all, calculateFit(all), sde)).toBeNull();
    // Also when one of them goes, and what takes its place is no longer held back.
    const gone = removeItem(three, 0);
    expect(mayRun(gone, calculateFit(gone), sde)).toBe(1);
    expect(at(put(three, 'high', 2, 'Heavy Missile Launcher II'), 'high', 2)[0]!.state).toBe('active');
  });

  test('of the propulsion modules one is active, and its speed is that of the module alone', () => {
    const speed = (fit: Fit) => computeStats(fit).speed;
    const [mwd, ab] = ['50MN Microwarpdrive II', '10MN Afterburner II'];
    const pasted = read(`[Caracal, x]\n\n${mwd}\n${ab}`);
    expect(states(pasted)).toEqual(['active', 'online']);
    expect(limit(pasted, 1)).toMatchObject({ limit: 'active', allowed: 1 });
    expect(speed(pasted)).toBeCloseTo(speed(read(`[Caracal, x]\n\n${mwd}`)), 0);
    for (const state of ['active', 'overload'] as const) {
      const other = switchTo(pasted, sde, 1, state);
      expect(states(other)).toEqual(['online', state]);
      expect(calculateFit(other, { validate: true }).violations).toEqual([]);
      const alone = switchTo(read(`[Caracal, x]\n\n[Empty Med slot]\n${ab}`), sde, 0, state);
      // The other one still adds its mass or not: that is what the engine says for it online.
      expect(speed(other)).toBeCloseTo(speed({ ...alone, items: [{ ...pasted.items[0]!, state: 'online' }, ...alone.items] }), 5);
      expect(speed(other)).toBeLessThan(1500);
    }
    // Of any other group nothing else is changed: the sheet shows the rule.
    const bursts = read(`[Claymore, x]\n\n\n${BURST}\n${BURST}\n${BURST}`);
    expect(states(switchTo(bursts, sde, 2, 'active'))).toEqual(['active', 'active', 'active']);
  });

  test('what is for moments only, or stops the ship, starts online', () => {
    const start = (ship: string, rack: Rack, name: string) => put(read(`[${ship}, x]`), rack, 0, name).items[0]!.state;
    const online = [
      ['Muninn', 'low', 'Assault Damage Control II'],
      ['Paladin', 'high', 'Bastion Module I'],
      ['Naglfar', 'high', 'Siege Module II'],
      ['Archon', 'high', 'Triage Module II'],
      ['Rorqual', 'high', 'Capital Industrial Core II'],
      ['Venture', 'high', 'Industrial Cynosural Field Generator'],
      ['Stratios', 'high', 'Covert Ops Cloaking Device II'],
      ['Kikimora', 'medium', 'Medium Micro Jump Drive'],
    ] as const;
    for (const [ship, rack, name] of online) {
      expect(start(ship, rack, name), name).toBe('online');
      const pasted = importKnown(`[${ship}, x]\n${name}`, all5, sde).fit;
      expect(pasted.items[0]!.state, name).toBe('online');
      // What was saved as active stays active.
      expect(importKnown(exportEsf(switchTo(pasted, sde, 0, 'active')), all5, sde).fit.items[0]!.state, name).toBe('active');
    }
    // Weapons do too, although some of them wait long between two shots.
    for (const [ship, name] of [['Manticore', 'Bomb Launcher II'], ['Hurricane', 'Large EMP Smartbomb II']] as const) expect(start(ship, 'high', name), name).toBe('active');
  });

  test('a Muninn has the EHP of the engine with its Assault Damage Control online and active', () => {
    const fit = put(read('[Muninn, x]'), 'low', 0, 'Assault Damage Control II');
    expect(computeStats(fit).ehp).toBeCloseTo(16_718, -1);
    expect(computeStats(switchTo(fit, sde, 0, 'active')).ehp).toBeCloseTo(57_772, -1);
  });

  test('replacing keeps the state as far as the new module can reach it', () => {
    const gun = read('[Hurricane, x]\n\n\n425mm AutoCannon II');
    const next = (state: FitItem['state'], fit: Fit, rack: Rack, name: string) => put(setState(fit, [0], state), rack, 0, name).items[0]!.state;
    for (const state of ['offline', 'online', 'active', 'overload'] as const) expect(next(state, gun, 'high', 'Dual 180mm AutoCannon II')).toBe(state);
    // It has no heat.
    expect(next('overload', gun, 'high', 'Auto Targeting System II')).toBe('active');
    const passive = read('[Hurricane, x]\nGyrostabilizer II');
    // Online was all it could, and that is no choice.
    expect(next('online', passive, 'low', 'Multispectrum Energized Membrane II')).toBe('online');
    expect(next('online', passive, 'low', 'Medium Armor Repairer II')).toBe('active');
    expect(next('offline', passive, 'low', 'Medium Armor Repairer II')).toBe('offline');
    const repairer = read('[Muninn, x]\nMedium Armor Repairer II');
    expect(next('active', repairer, 'low', 'Assault Damage Control II')).toBe('online');
    const control = put(read('[Muninn, x]'), 'low', 0, 'Assault Damage Control I');
    expect(next('active', control, 'low', 'Assault Damage Control II')).toBe('active');
    expect(next('online', control, 'low', 'Medium Armor Repairer II')).toBe('active');
  });

  test('the states go round, forwards and back, as far as the module can', () => {
    const fit = read('[Hurricane, x]\nGyrostabilizer II\nMedium Armor Repairer II\n\n\n\nMedium Projectile Burst Aerator II');
    const calc = calculateFit(fit);
    expect(fit.items.map((_, i) => statesOf(fit, calc, i))).toEqual([['offline', 'online'], ['offline', 'online', 'active', 'overload'], []]);
    const all = statesOf(fit, calc, 1);
    expect(all.map((state) => nextState(all, state))).toEqual(['online', 'active', 'overload', 'offline']);
    expect(all.map((state) => nextState(all, state, true))).toEqual(['overload', 'offline', 'online', 'active']);
  });
});

describe('what makes room for another module', () => {
  const both = (fit: Fit) => ({ fit, calc: calculateFit(fit) });
  const nameFreed = (before: Fit, after: Fit) => {
    const index = freed(both(before), both(after), sde);
    return index === null ? null : `${nameOf(after.items[index]!)} ${after.items[index]!.state}`;
  };

  test('a module that was held back is named once it may run', () => {
    const drake = read('[Drake, x]\n\n\nShield Command Burst II\nShield Command Burst II');
    expect(drake.items.map(({ state }) => state)).toEqual(['active', 'offline']);
    expect(nameFreed(drake, removeItem(drake, 0))).toBe('Shield Command Burst II offline');
    expect(nameFreed(drake, putModule(drake, sde, 'high', 0, id('Heavy Missile Launcher II')))).toBe('Shield Command Burst II offline');
    const drives = read('[Caracal, x]\n\n50MN Microwarpdrive II\n10MN Afterburner II');
    expect(nameFreed(drives, removeItem(drives, 0))).toBe('10MN Afterburner II online');
  });

  test('a module for moments is not offered when another one has gone', () => {
    const sieges = importKnown('[Naglfar, x]\n\n\nSiege Module II /active\nSiege Module II', all5, sde).fit;
    const running = setState(sieges, [0], 'active');
    expect(heldBack(running, calculateFit(running), sde, 1)).not.toBeNull();
    expect(nameFreed(running, removeItem(running, 0))).toBeNull();
  });

  test('nothing is said about what is still held back, runs, or was switched off by somebody', () => {
    const three = read(`[Claymore, x]\n\n\n${'Shield Command Burst II\n'.repeat(4)}`);
    // One of the two that wait may run now, and it is one that is named.
    expect(nameFreed(three, removeItem(three, 0))).toBe('Shield Command Burst II offline');
    expect(nameFreed(three, removeItem(three, 3))).toBeNull();
    const off = read('[Caracal, x]\nDamage Control II\n\n10MN Afterburner II /offline\nWarp Scrambler II');
    expect(nameFreed(off, removeItem(off, 2))).toBeNull();
    const drives = read('[Caracal, x]\n\n50MN Microwarpdrive II\n10MN Afterburner II');
    expect(nameFreed(drives, switchTo(drives, sde, 1, 'active'))).toBeNull();
    // Switched off itself, the other one could run, too: that is offered.
    expect(nameFreed(drives, setState(drives, [0], 'offline'))).toBe('10MN Afterburner II online');
  });
});

describe('the guards of the states', () => {
  const states = (fit: Fit) => fit.items.map(({ state }) => state);

  test('switching on a drive touches no other module, no drive that is off and none in the cargo hold', () => {
    const fit = addTo(setState(read('[Caracal, x]\n\n50MN Microwarpdrive II\n10MN Afterburner II\n10MN Afterburner I\nWarp Scrambler II'), [2], 'offline'), sde, 'cargo', id('10MN Afterburner II'), 1);
    const loose = { ...fit, items: fit.items.map((item, i) => (i === 4 ? { ...item, state: 'active' as const } : item)) };
    expect(states(switchTo(loose, sde, 1, 'active'))).toEqual(['online', 'active', 'offline', 'active', 'active']);
    // Another module than a drive leaves the drives alone, and so does a drive that is only online.
    expect(states(switchTo(loose, sde, 3, 'overload'))).toEqual(['active', 'online', 'offline', 'overload', 'active']);
    expect(states(switchTo(loose, sde, 1, 'offline'))).toEqual(['active', 'offline', 'offline', 'active', 'active']);
    expect(states(switchTo(loose, sde, 2, 'online'))).toEqual(['active', 'online', 'online', 'active', 'active']);
  });

  test('a module for moments and one that may never run are not offered', () => {
    const offered = (fit: Fit) => mayRun(fit, calculateFit(fit), sde);
    const sieges = importKnown('[Naglfar, x]\n\n\nSiege Module II\nSiege Module II', all5, sde).fit;
    expect(states(sieges)).toEqual(['online', 'online']);
    expect(offered(sieges)).toBeNull();
    // Without the skill none of these may be active.
    const scoops = withPilot(setState(read('[Rifter, x]\n\n\nGas Cloud Scoop I\nGas Cloud Scoop I'), [0, 1], 'online'), all5, {});
    expect(offered(scoops)).toBeNull();
  });

  test('held back is only a fitted module that could go on', () => {
    const limit = (fit: Fit, index: number) => heldBack(fit, calculateFit(fit), sde, index);
    const claymore = read(`[Claymore, x]\n\n\n${'Shield Command Burst II\n'.repeat(2)}`);
    const spare = addTo(claymore, sde, 'cargo', id('Shield Command Burst II'), 1);
    expect(limit(spare, 2)).toBeNull();
    // It can only be online, so it is no limit that keeps it.
    const never = read('[Rifter, x]\nDamage Control II');
    expect(calculateFit(never).items[0]!.max_state).toBe('online');
    expect(limit(never, 0)).toBeNull();
  });
});

test('the state button goes round, skips what the ship refuses and says why', () => {
  const round = (fit: Fit, index: number, back = false) => {
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      const { state, refused } = loopState(fit, calculateFit(fit), sde, index, back);
      seen.push(state + (refused ? ` (${refused.limit} ${refused.allowed})` : ''));
      fit = switchTo(fit, sde, index, state);
    }
    return seen;
  };
  const claymore = read(`[Claymore, x]\nDamage Control II\n\n10MN Afterburner II\n50MN Microwarpdrive II\n\n425mm AutoCannon II\n${'Shield Command Burst II\n'.repeat(3)}\nMedium Core Defense Field Extender I`);
  const gun = indexOf(claymore, '425mm AutoCannon II');
  expect(round(claymore, gun)).toEqual(['overload', 'offline', 'online', 'active']);
  expect(round(claymore, gun, true)).toEqual(['online', 'offline', 'overload', 'active']);
  expect(round(claymore, indexOf(claymore, 'Damage Control II'))).toEqual(['offline', 'online', 'offline', 'online']);
  // Of the drives the other one makes way.
  expect(round(claymore, indexOf(claymore, '50MN Microwarpdrive II'))).toEqual(['active', 'overload', 'offline', 'online']);
  const burst = claymore.items.findLastIndex((item) => nameOf(item) === 'Shield Command Burst II');
  expect(claymore.items[burst]!.state).toBe('offline');
  expect(round(claymore, burst)[0]).toBe('offline (online 2)');
  // A rig has nothing to choose from.
  expect(round(claymore, indexOf(claymore, 'Medium Core Defense Field Extender I'))[0]).toBe('online');
  // It may be online, but not active.
  const hardeners = read('[Abaddon, x]\nReactive Armor Hardener\nReactive Armor Hardener');
  const second = hardeners.items.findIndex(({ state }) => state === 'online');
  expect(round(hardeners, second)).toEqual(['offline (active 1)', 'online', 'offline (active 1)', 'online']);
});

test('setState changes only the items named', () => {
  const fit = reference('projectile-long-hurricane');
  const changed = setState(fit, [10, 12], 'overload');
  expect(changed.items.flatMap((item, index) => (item.state === 'overload' ? [index] : []))).toEqual([10, 12]);
  expect(setState(changed, [10, 12], 'active')).toEqual(fit);
});

test('setCharge loads and unloads the weapons named', () => {
  const fit = reference('projectile-long-hurricane');
  const loaded = setCharge(fit, [10, 11], id('Quake M'));
  expect(loaded.items.slice(10, 13).map((item) => item.charge?.type_id)).toEqual([id('Quake M'), id('Quake M'), id('Tremor M')]);
  expect(setCharge(fit, [10], null).items[10]).not.toHaveProperty('charge');
});

test('sameWeapons finds the same type with the same charge, and not the spare one in the cargo hold', () => {
  const fit = reference('projectile-long-hurricane');
  const mixed = setCharge(setCharge(fit, [11], id('Quake M')), [12, 13], null);
  const spare = addTo(mixed, sde, 'cargo', id('650mm Artillery Cannon II'), 1);
  expect(sameWeapons(spare, sde, 10)).toEqual([10, 14, 15]);
  expect(sameWeapons(spare, sde, 11)).toEqual([11]);
  expect(sameWeapons(spare, sde, 12)).toEqual([12, 13]);
  // Whatever they hold, so that one loaded by itself finds back to the others.
  expect(sameKind(spare, sde, 11)).toEqual([10, 11, 12, 13, 14, 15]);
});

test('only turrets and launchers are loaded together, everything else each for itself', () => {
  const fit = read(`[Claymore, x]
Tracking Enhancer II

Sensor Booster II
Sensor Booster II
Medium Capacitor Booster II
Medium Capacitor Booster II

Shield Command Burst II
Shield Command Burst II
Shield Command Burst II
Heavy Missile Launcher II
Heavy Missile Launcher II`);
  const alone = fit.items.flatMap((item, i) => (/Burst|Booster/.test(nameOf(item)) ? [i] : []));
  expect(alone).toHaveLength(7);
  for (const index of alone) expect([sameWeapons(fit, sde, index), sameKind(fit, sde, index)]).toEqual([[index], [index]]);
  expect(sameWeapons(fit, sde, indexOf(fit, 'Heavy Missile Launcher II'))).toHaveLength(2);
});

test('three command bursts hold three charges, each counts, and EFT and esf/1 keep them apart', () => {
  const burst = 'Shield Command Burst II';
  const charges = ['Shield Harmonizing Charge', 'Active Shielding Charge', 'Shield Extension Charge'];
  // The rig allows the third one.
  const empty = read(`[Claymore, x]\n\n\n${burst}\n${burst}\n${burst}\n\nMedium Command Processor I`);
  const loaded = charges.reduce((fit, name, i) => setCharge(fit, sameWeapons(fit, sde, i), id(name)), empty);
  expect(loaded.items.slice(0, 3).map(({ charge }) => charge!.type_id)).toEqual(charges.map(id));
  const values = (fit: Fit) => {
    const { shield, repair } = computeStats(fit);
    return [shield.resist.em, repair.shieldPassive.raw, shield.hp];
  };
  const resist = (fit: Fit) => computeStats(fit).shield.resist.em;
  const hp = (fit: Fit) => computeStats(fit).shield.hp;
  expect(resist(loaded)).toBeGreaterThan(resist(setCharge(loaded, [0], null)));
  expect(hp(loaded)).toBeGreaterThan(hp(setCharge(loaded, [2], null)));
  for (const again of [read(exportEsf(loaded)), read(exportEft(loaded))]) {
    expect(again.items.slice(0, 3).map(({ charge }) => charge!.type_id)).toEqual(charges.map(id));
    expect(values(again)).toEqual(values(loaded));
  }
});

describe('several places at once', () => {
  const free = (fit: Fit, rack: Rack, name: string) => freeSlots(fit, calculateFit(fit), sde, rack, id(name));

  test('all free slots of a rack, for weapons as many as there are hardpoints, and no more of a group than allowed', () => {
    const hurricane = read('[Hurricane, x]\n[Empty Low slot]\nGyrostabilizer II\n\n\n425mm AutoCannon II');
    expect(free(hurricane, 'low', 'Gyrostabilizer II')).toEqual([0, 2, 3, 4, 5]);
    // Seven high slots, six turrets, three launchers.
    expect(free(hurricane, 'high', '425mm AutoCannon II')).toEqual([1, 2, 3, 4, 5]);
    expect(free(hurricane, 'high', 'Heavy Missile Launcher II')).toHaveLength(calculateFit(hurricane).ship.attributes.get(FITTING_ATTR.launcherSlotsLeft)!.value);
    expect(free(hurricane, 'high', 'Small Energy Neutralizer II')).toEqual([1, 2, 3, 4, 5, 6]);
    expect(free(hurricane, 'low', 'Damage Control II')).toEqual([0]);
    expect(free(putModule(hurricane, sde, 'low', 0, id('Damage Control II')), 'low', 'Damage Control II')).toEqual([]);
    expect(free(read('[Loki, x]'), 'subsystem', 'Loki Core - Augmented Nuclear Reactor')).toEqual([0]);
  });

  test('filling is the same as putting them in one by one, and breaks no rule', () => {
    const fit = read('[Hurricane, x]\n\n\n425mm AutoCannon II, Hail M');
    const filled = fillSlots(fit, sde, 'high', free(fit, 'high', '425mm AutoCannon II'), id('425mm AutoCannon II'));
    expect(exportEft(filled)).toBe(exportEft(read(`[Hurricane, x]\n\n\n${'425mm AutoCannon II, Hail M\n'.repeat(6)}`)));
    expect(calculateFit(filled, { validate: true }).violations).toEqual([]);
    expect(sameWeapons(filled, sde, 0)).toHaveLength(6);
  });

  test('a new weapon beside equal ones takes their charge, a command burst does not', () => {
    const put = (text: string, slot: number, name: string) => at(putModule(read(text), sde, 'high', slot, id(name)), 'high', slot)[0]!.charge?.type_id;
    const guns = '[Hurricane, x]\n\n\n425mm AutoCannon II, Hail M';
    expect(put(guns, 1, '425mm AutoCannon II')).toBe(id('Hail M'));
    expect(put(guns, 1, '220mm Vulcan AutoCannon II')).toBeUndefined();
    expect(put('[Claymore, x]\n\n\nShield Command Burst II, Shield Harmonizing Charge', 1, 'Shield Command Burst II')).toBeUndefined();
  });

  test('a copy keeps charge, values and state, as far as the ship allows', () => {
    const fit = read('[Hurricane, x]\n\n\n425mm AutoCannon II, Hail M\n425mm AutoCannon II, Barrage M');
    const hot = setState(fit, [1], 'overload');
    const copied = copyInto(hot, sde, 1, [4, 5]);
    expect([4, 5].map((slot) => at(copied, 'high', slot)[0])).toEqual([4, 5].map((index) => ({ ...hot.items[1], slot: { type: 'high', index } })));
    expect(at(copyInto(setState(fit, [0], 'offline'), sde, 0, [2]), 'high', 2)[0]!.state).toBe('offline');
    const bursts = read('[Claymore, x]\n\n\nShield Command Burst II, Shield Harmonizing Charge\nShield Command Burst II, Shield Extension Charge');
    expect(at(copyInto(bursts, sde, 0, [2]), 'high', 2)[0]).toMatchObject({ state: 'offline', charge: { type_id: id('Shield Harmonizing Charge') } });
  });
});

test('setQuantity changes a stack, and 0 removes it', () => {
  const fit = reference('sentry-dominix');
  const drones = indexOf(fit, 'Garde II');
  expect(setQuantity(fit, drones, 3).items[drones]).toEqual({ ...fit.items[drones], quantity: 3 });
  expect(setQuantity(fit, drones, 0)).toEqual(removeItem(fit, drones));
});

test.each([Number.NaN, 1.5, -1, Infinity, 2 ** 32, undefined as unknown as number])('a quantity of %s is refused', (quantity) => {
  const fit = reference('sentry-dominix');
  const drones = indexOf(fit, 'Garde II');
  expect(() => setQuantity(fit, drones, quantity)).toThrow(RangeError);
  for (const [place, name] of [['drone_bay', 'Garde II'], ['cargo', 'Quake M'], ['implant', 'High-grade Amulet Alpha']] as const) {
    expect(() => addTo(fit, sde, place, id(name), quantity), place).toThrow(RangeError);
  }
});

test('adding nothing is refused, and so is a stack that grows too large for the engine', () => {
  const fit = reference('sentry-dominix');
  expect(() => addTo(fit, sde, 'cargo', id('Quake M'), 0)).toThrow(RangeError);
  const full = addTo(fit, sde, 'cargo', id('Quake M'), 2 ** 32 - 1);
  expect(() => calculateFit(full)).not.toThrow();
  expect(() => addTo(full, sde, 'cargo', id('Quake M'), 1)).toThrow(RangeError);
});

describe('addTo', () => {
  test.each([
    ['drone_bay', 'Vexor', 'Hammerhead II'],
    ['fighter_bay', 'Thanatos', 'Firbolg II'],
    ['cargo', 'Vexor', 'Nanite Repair Paste'],
  ] as const)('puts items into the %s, one stack per type, and saving keeps them', (place, ship, name) => {
    const empty: Fit = { name: '', ship: { type_id: id(ship) }, items: [], character: { skills: all5 } };
    const fit = addTo(addTo(empty, sde, place, id(name), 2), sde, place, id(name), 3);
    expect(fit.items).toEqual([{ type_id: id(name), slot: { type: place }, quantity: 5, state: 'offline' }]);
    expect(read(exportEsf(fit)).items).toEqual(fit.items);
  });

  test('drones start docked and deal damage once they are launched', () => {
    const vexor: Fit = { ship: { type_id: id('Vexor') }, items: [], character: { skills: all5 } };
    const docked = addTo(vexor, sde, 'drone_bay', id('Hammerhead II'), 5);
    const dps = (fit: Fit) => calculateFit(fit).ship.attributes.get(ATTR.droneDps)?.value ?? 0;
    expect(dps(docked)).toBe(0);
    expect(dps(setState(docked, [0], 'active'))).toBeGreaterThan(100);
  });

  test('new drones are launched as far as bandwidth and pilot allow, the rest stays docked', () => {
    const states = (fit: Fit) => fit.items.map((item) => [nameOf(item), item.quantity, item.state]);
    const add = (fit: Fit, name: string, quantity: number) => addReady(fit, sde, 'drone_bay', id(name), quantity);
    const vexor = read('[Vexor, x]');
    expect(states(add(vexor, 'Hammerhead II', 5))).toEqual([['Hammerhead II', 5, 'active']]);
    expect(states(add(vexor, 'Hammerhead II', 7))).toEqual([['Hammerhead II', 2, 'offline'], ['Hammerhead II', 5, 'active']]);
    // 75 Mbit/s are three heavy ones.
    expect(states(add(vexor, 'Ogre II', 5))).toEqual([['Ogre II', 2, 'offline'], ['Ogre II', 3, 'active']]);
    // More of them join those that are out, and one that somebody has docked stays docked.
    const three = add(vexor, 'Hammerhead II', 3);
    expect(states(add(three, 'Hammerhead II', 2))).toEqual([['Hammerhead II', 5, 'active']]);
    expect(states(add(setState(three, [0], 'offline'), 'Hammerhead II', 1))).toEqual([['Hammerhead II', 3, 'offline'], ['Hammerhead II', 1, 'active']]);
    expect(states(addReady(vexor, sde, 'drone_bay', id('Hammerhead I'), 3, { skills: allSkills(sde, 1) })).at(-1)).toEqual(['Hammerhead I', 1, 'active']);
    expect(states(add(read('[Rifter, x]'), 'Ogre II', 1))).toEqual([['Ogre II', 1, 'offline']]);
  });

  test('new fighters go into the free tubes, as far as there are tubes for their kind', () => {
    const add = (fit: Fit, name: string, quantity: number) => addReady(fit, sde, 'fighter_bay', id(name), quantity);
    const places = (fit: Fit) => fit.items.map((item) => [nameOf(item), item.quantity, 'index' in item.slot ? item.slot.index : 'bay']);
    const thanatos = read('[Thanatos, x]');
    expect(places(add(thanatos, 'Firbolg II', 9))).toEqual([['Firbolg II', 6, 0], ['Firbolg II', 3, 1]].toReversed());
    // Three tubes for light fighters, the fourth is free all the same.
    const full = add(thanatos, 'Firbolg II', 27);
    expect(places(full)).toEqual([['Firbolg II', 9, 'bay'], ['Firbolg II', 6, 0], ['Firbolg II', 6, 1], ['Firbolg II', 6, 2]]);
    expect(places(add(full, 'Siren II', 3)).at(-1)).toEqual(['Siren II', 3, 3]);
    expect(calculateFit(full, { validate: true }).violations).toEqual([]);
  });

  test('a mutated drone in the bay does not swallow plain ones', () => {
    const vexor: Fit = { ship: { type_id: id('Vexor') }, items: [] };
    const drone = addTo(vexor, sde, 'drone_bay', id('Hammerhead II'), 1).items[0]!;
    const mutated = { ...vexor, items: [{ ...drone, mutation: { base: id('Hammerhead II') } }] };
    expect(addTo(mutated, sde, 'drone_bay', id('Hammerhead II'), 2).items.map((item) => item.quantity)).toEqual([1, 2]);
  });

  test('an implant or booster replaces the one in the same slot only', () => {
    const fit = reference('implants-boosters-hawk');
    const implant = addTo(fit, sde, 'implant', id('High-grade Amulet Alpha'), 1);
    expect(implant.items).toHaveLength(fit.items.length);
    expect(implant.items.map(nameOf)).toEqual(fit.items.map(nameOf).with(indexOf(fit, 'High-grade Crystal Alpha'), 'High-grade Amulet Alpha'));

    const booster = addTo(implant, sde, 'booster', id('Strong Exile Booster'), 1);
    expect(booster.items.filter((item) => item.slot.type === 'booster').map(nameOf)).toEqual(['Strong Exile Booster']);
    const { violations } = calculateFit(booster, { validate: true });
    expect(violations!.filter(({ rule }) => rule.type === 'slot_taken' || rule.type === 'wrong_slot_index')).toEqual([]);
  });

  test('more than 512 items are refused', () => {
    const fit = reference('projectile-long-hurricane');
    const paste: FitItem = { type_id: id('Nanite Repair Paste'), slot: { type: 'cargo' }, quantity: 1, state: 'offline' };
    const full = { ...fit, items: [...fit.items, ...Array.from({ length: MAX_FIT_ITEMS - fit.items.length }, () => paste)] };
    const tooLarge = expect.objectContaining({ name: 'FitImportError', code: 'TOO_LARGE' });
    expect(() => addTo(full, sde, 'cargo', id('Quake M'), 1)).toThrow(tooLarge);
    expect(() => putModule(full, sde, 'high', 6, id('Small Energy Neutralizer II'))).toThrow(tooLarge);
    expect(addTo(full, sde, 'cargo', id('Nanite Repair Paste'), 1).items).toHaveLength(MAX_FIT_ITEMS);
  });
});

describe('moveDrones', () => {
  const vexor = read('[Vexor, x]');
  const hammerheads = (quantity: number) => addTo(vexor, sde, 'drone_bay', id('Hammerhead II'), quantity);
  const summary = (fit: Fit) => fit.items.map((item) => [nameOf(item), item.quantity, item.state]);

  test('a part of a stack is launched, more joins it, and docking gives the same fit', () => {
    const docked = addTo(hammerheads(8), sde, 'cargo', id('Nanite Repair Paste'), 1);
    const paste = ['Nanite Repair Paste', 1, 'offline'];
    const two = moveDrones(docked, 0, 2, 'active');
    expect(summary(two)).toEqual([['Hammerhead II', 6, 'offline'], ['Hammerhead II', 2, 'active'], paste]);
    const five = moveDrones(two, 0, 3, 'active');
    expect(summary(five)).toEqual([['Hammerhead II', 3, 'offline'], ['Hammerhead II', 5, 'active'], paste]);
    expect(summary(moveDrones(five, 1, 1, 'offline'))).toEqual([['Hammerhead II', 4, 'offline'], ['Hammerhead II', 4, 'active'], paste]);
    expect(moveDrones(five, 1, 5, 'offline')).toEqual(docked);
    expect(summary(moveDrones(five, 0, 3, 'active'))).toEqual([['Hammerhead II', 8, 'active'], paste]);
  });

  test('a whole stack stays where it is, and what is already so stays the same', () => {
    const fit = addTo(hammerheads(5), sde, 'drone_bay', id('Hobgoblin II'), 5);
    expect(moveDrones(fit, 0, 5, 'active')).toEqual(setState(fit, [0], 'active'));
    expect(moveDrones(fit, 0, 2, 'offline')).toBe(fit);
  });

  test('mutated drones keep their values and never mix with plain ones', () => {
    const plain = hammerheads(4).items[0]!;
    const mutation = { base: id('Hammerhead II'), attributes: new Map([[64, 2]]) };
    const other = { ...mutation, attributes: new Map([[64, 3]]) };
    const fit: Fit = { ...vexor, items: [{ ...plain, mutation }, { ...plain, state: 'active' }, { ...plain, mutation: other, state: 'active' }] };
    const launched = moveDrones(fit, 0, 3, 'active');
    expect(launched.items).toEqual([{ ...plain, mutation, quantity: 1 }, { ...plain, mutation, quantity: 3, state: 'active' }, ...fit.items.slice(1)]);
    // Those that were together come together again.
    expect(moveDrones(launched, 1, 3, 'offline')).toEqual(fit);
    expect(moveDrones(fit, 1, 4, 'offline').items[1]).toEqual(plain);
    const both = moveDrones(moveDrones(launched, 3, 4, 'offline'), 2, 4, 'offline');
    expect(both.items.map((item) => [item.quantity, item.mutation])).toEqual([[1, mutation], [3, mutation], [4, undefined], [4, other]]);
  });

  test.each([0, -1, 1.5, Number.NaN, 6])('%s of five drones is refused', (quantity) => {
    expect(() => moveDrones(hammerheads(5), 0, quantity, 'active')).toThrow(RangeError);
  });
});

test('launchable is what is left of the bandwidth and of the drones the pilot can control', () => {
  const left = (ship: string, drones: [string, number, number][], skills = all5) => {
    const items = drones.flatMap(([name, docked, launched]): FitItem[] => {
      const item = { type_id: id(name), slot: { type: 'drone_bay' as const } };
      return [{ ...item, quantity: docked, state: 'offline' as const }, { ...item, quantity: launched, state: 'active' as const }].filter(({ quantity }) => quantity > 0);
    });
    const fit: Fit = { ship: { type_id: id(ship) }, items, character: { skills } };
    return launchable(fit, calculateFit(fit), 0);
  };
  // 75 of bandwidth, 10 for each medium one.
  expect(left('Vexor', [['Hammerhead II', 3, 0]])).toBe(3);
  expect(left('Vexor', [['Hammerhead II', 9, 0]])).toBe(5);
  expect(left('Vexor', [['Hammerhead II', 9, 4]])).toBe(1);
  expect(left('Vexor', [['Ogre II', 5, 0]])).toBe(3);
  expect(left('Vexor', [['Ogre II', 5, 0], ['Hammerhead II', 0, 3]])).toBe(1);
  expect(left('Vexor', [['Hammerhead II', 5, 0], ['Ogre II', 0, 3]])).toBe(0);
  // Too many are out already.
  expect(left('Vexor', [['Hammerhead II', 5, 7]])).toBe(0);
  expect(left('Vexor', [['Hammerhead II', 5, 0]], { ...all5, 3436: 2 })).toBe(2);
  expect(left('Rifter', [['Hammerhead II', 5, 0]])).toBe(0);
  // From the game it comes without its values, and needs as much as the drone that stands in for it.
  expect(left('Rifter', [['Medium Mutated Drone', 1, 0]])).toBe(0);
  expect(left('Vexor', [['Heavy Mutated Drone', 5, 0]])).toBe(3);
});

describe('fighters', () => {
  const thanatos = read('[Thanatos, x]');
  const firbolgs = (quantity: number) => addTo(thanatos, sde, 'fighter_bay', id('Firbolg II'), quantity);
  const dps = (fit: Fit) => calculateFit(fit).ship.attributes.get(ATTR.fighterDps)?.value ?? 0;
  const summary = (fit: Fit) =>
    fit.items.map((item) => [nameOf(item), item.slot.type === 'fighter_tube' ? item.slot.index : 'bay', item.quantity, item.state]);

  test('they deal damage once they are launched, as much as in the imported fit', () => {
    const imported = read('[Thanatos, x]\n\n\n\nFirbolg II x30');
    const bay = firbolgs(30);
    expect(dps(bay)).toBe(0);
    const launched = [0, 1, 2].reduce((fit, tube) => launchFighters(fit, sde, 0, tube), bay);
    expect(launched).toEqual(imported);
    expect(dps(launched)).toBeGreaterThan(0);
    expect(dps(launched)).toBe(dps(imported));
    expect(read(exportEsf(launched)).items.toSorted(byPlace)).toEqual(launched.items.toSorted(byPlace));
  });

  test.each([4, 6, 20])('launching from a stack of %i and recalling gives the same fit', (quantity) => {
    const bay = firbolgs(quantity);
    const launched = launchFighters(bay, sde, 0, 1);
    const squadron = launched.items.findIndex((item) => item.slot.type === 'fighter_tube');
    expect(launched.items[squadron]!.quantity).toBe(Math.min(quantity, 6));
    expect(recallFighters(launched, squadron)).toEqual(bay);
  });

  test('what is in the tube goes back into the bay first', () => {
    const same = launchFighters(launchFighters(firbolgs(8), sde, 0, 0), sde, 0, 0);
    expect(summary(same)).toEqual([['Firbolg II', 'bay', 2, 'offline'], ['Firbolg II', 0, 6, 'active']]);

    const small = launchFighters(firbolgs(4), sde, 0, 0);
    const other = launchFighters(addTo(small, sde, 'fighter_bay', id('Dromi II'), 5), sde, 1, 0);
    expect(summary(other)).toEqual([['Firbolg II', 'bay', 4, 'offline'], ['Dromi II', 'bay', 2, 'offline'], ['Dromi II', 0, 3, 'active']]);

    // The squadron joins a stack before the one that is launched, so the indexes move.
    const mixed: Fit = {
      ...thanatos,
      items: [
        { type_id: id('Firbolg II'), slot: { type: 'fighter_tube', index: 0 }, quantity: 6, state: 'active' },
        ...firbolgs(1).items,
        ...addTo(thanatos, sde, 'fighter_bay', id('Dromi II'), 3).items,
      ],
    };
    expect(summary(launchFighters(mixed, sde, 2, 0))).toEqual([['Firbolg II', 'bay', 7, 'offline'], ['Dromi II', 0, 3, 'active']]);
  });

  test('chosen abilities and mutations survive, and do not spread to plain fighters', () => {
    const plain = firbolgs(12);
    const special: FitItem = { ...plain.items[0]!, fighter_abilities: [6465], mutation: { base: id('Firbolg II') } };
    for (const own of [{ ...special, fighter_abilities: undefined }, { ...special, mutation: undefined }]) {
      const fit: Fit = { ...plain, items: [own, plain.items[0]!] };
      const launched = launchFighters(fit, sde, 0, 0);
      expect(launched.items[2]).toEqual({ ...own, slot: { type: 'fighter_tube', index: 0 }, quantity: 6, state: 'active' });
      const recalled = recallFighters(launched, 2);
      expect(recalled.items[1]).toEqual(plain.items[0]);
      expect(recalled.items.reduce((sum, item) => sum + item.quantity!, 0)).toBe(24);
      expect(addTo(fit, sde, 'fighter_bay', id('Firbolg II'), 1).items.map((item) => item.quantity)).toEqual([12, 13]);
    }
  });

  test('only fighters in the bay are launched, and only launched ones recalled', () => {
    const fit = launchFighters(firbolgs(20), sde, 0, 0);
    expect(launchFighters(fit, sde, 1, 2)).toEqual(fit);
    expect(recallFighters(fit, 0)).toEqual(fit);
  });

  test('tubes shows empty tubes and squadrons beyond the last tube', () => {
    const fit = launchFighters(firbolgs(20), sde, 0, 1);
    expect(tubes(fit, calculateFit(fit))).toEqual([null, 1, null, null]);
    const beyond = launchFighters(fit, sde, 0, 5);
    expect(tubes(beyond, calculateFit(beyond))).toEqual([null, 1, null, null, null, 2]);
    const rifter = read('[Rifter, x]');
    expect(tubes(rifter, calculateFit(rifter))).toEqual([]);
  });
});

test('setMode changes the mode only', () => {
  const fit = reference('t3-destroyer-svipul');
  const mode = sde.type(fit.ship.type_id)!.modeTypeIds.find((m) => m !== fit.ship.mode)!;
  expect(setMode(fit, mode)).toEqual({ ...fit, ship: { type_id: fit.ship.type_id, mode } });
});

describe('History', () => {
  const step = (name: string): Fit => ({ name, ship: { type_id: 587 }, items: [] });

  test('goes back and forward, and stays where it is at both ends', () => {
    const history = new History(step('0'));
    expect([history.past.length, history.future.length]).toEqual([0, 0]);
    expect(history.undo().name).toBe('0');
    history.push(step('1'));
    history.push(step('2'));
    expect(history.undo().name).toBe('1');
    expect([history.fit.name, history.past.length, history.future.length]).toEqual(['1', 1, 1]);
    expect(history.redo().name).toBe('2');
    expect(history.redo().name).toBe('2');
    expect(history.future).toEqual([]);
  });

  test('a new change drops what was undone', () => {
    const history = new History(step('0'));
    history.push(step('1'));
    history.undo();
    history.push(step('2'));
    expect(history.future).toEqual([]);
    expect(history.undo().name).toBe('0');
  });

  test('the same fit again is no step and keeps what was undone', () => {
    const history = new History(step('0'));
    history.push(step('1'));
    history.undo();
    history.push(history.fit);
    expect([history.past.length, history.future.length]).toEqual([0, 1]);
    expect(history.redo().name).toBe('1');
  });

  test('keeps 100 steps', () => {
    const history = new History(step('0'));
    for (let i = 1; i <= 150; i++) history.push(step(String(i)));
    let steps = 0;
    for (; history.past.length > 0; steps++) history.undo();
    expect([steps, history.fit.name]).toEqual([100, '50']);
  });

  test('names its steps, the nearest first, and goes several of them at once', () => {
    const history = new History(step('0'));
    history.name('the start is no step');
    for (const name of ['1', '2', '3']) {
      history.push(step(name));
      history.name(`did ${name}`);
      history.name('once is enough');
    }
    history.push(step('4'));
    expect(history.past).toEqual(['', 'did 3', 'did 2', 'did 1']);
    expect(history.undo(3).name).toBe('1');
    expect([history.past, history.future]).toEqual([['did 1'], ['did 2', 'did 3', '']]);
    expect(history.redo(2).name).toBe('3');
    expect(history.redo(9).name).toBe('4');
    expect(history.undo(9).name).toBe('0');
    history.push(step('5'));
    expect([history.past, history.future]).toEqual([[''], []]);
  });
});

const byPlace = (a: FitItem, b: FitItem) => JSON.stringify(a.slot).localeCompare(JSON.stringify(b.slot));

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
