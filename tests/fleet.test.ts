import { expect, test } from 'vitest';
import { calculateFleet, FADES, fades, roles, type Fleet, type Ship } from '../src/lib/fleet/fleet.ts';
import { costPerShip, fleetParts, shipParts } from '../src/lib/fleet/costs.ts';
import { fleetHints, hintsOfBoth } from '../src/lib/fleet/hints.ts';
import { boostText } from '../src/lib/fleet/texts.ts';
import { costOf, wanted } from '../src/lib/market/parts.ts';
import type { Offer } from '../src/lib/market/price.ts';
import { computeStats } from '../src/lib/sim/stats.ts';
import { importFit, withImplants, type Fit } from '../src/lib/sim/engine.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { CARACAL, CLAYMORE, CLAYMORE_ACTIVE, GOLEM, GUARDIAN, HUGINN, SCIMITAR } from './fleet-fits.ts';
import { expectWithin } from './helpers.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const all4 = allSkills(sde, 4);
const read = (text: string) => importFit(text, all5).fit;
const ship = (text: string | Fit, count = 1, more: Partial<Ship> = {}): Ship => {
  const fit = typeof text === 'string' ? read(text) : text;
  return { fit, name: fit.name ?? '', role: 'damage', count, skills: null, ...more };
};
const fleetOf = (...ships: Ship[]) => calculateFleet(ships, all5, all5);
/** A ship of the game data that is not there. */
const REFUSED: Fit = { name: 'Gone', ship: { type_id: 1 }, items: [] };

test('the bursts of a Claymore give a Caracal what was measured', () => {
  expectWithin(fleetOf(ship(CARACAL)).ships[0]!.stats.ehp, 27_110, 0.01);
  const boosted = fleetOf(ship(CARACAL), ship(CLAYMORE)).ships[0]!;
  expectWithin(boosted.stats.ehp, 34_750, 0.01);
  expectWithin(boosted.plain.ehp, 27_110, 0.01);
});

test('the same burst twice, and a weaker one with it, change nothing', () => {
  const once = fleetOf(ship(CARACAL), ship(CLAYMORE)).ships[0]!.stats.ehp;
  expect(fleetOf(ship(CARACAL), ship(CLAYMORE, 2)).ships[0]!.stats.ehp).toBe(once);
  const weak = ship(CLAYMORE, 1, { name: 'weak', skills: all4 });
  for (const ships of [[ship(CARACAL), ship(CLAYMORE), weak], [ship(CARACAL), weak, ship(CLAYMORE)]]) {
    const { ships: results, boosts } = fleetOf(...ships);
    expect(results[0]!.stats.ehp).toBe(once);
    const strong = ships.findIndex(({ name }) => name === 'Claymore');
    expect(boosts).toHaveLength(4);
    for (const { from, lostTo, radius } of boosts) {
      expect(lostTo).toBe(from === strong ? null : strong);
      expect(radius).toBeGreaterThan(10_000);
    }
    // What the engine says has landed is what is shown as the one that counts.
    const landed = results[0]!.calc.buffs!.map(({ id, value }) => [id, value]);
    expect(boosts.filter(({ lostTo }) => lostTo === null).map(({ id, value }) => [id, value]).toSorted(([a], [b]) => a! - b!)).toEqual(landed);
  }
});

test('a Scimitar repairs a Caracal as measured, and more with Active Shielding', () => {
  const { repair } = fleetOf(ship(CARACAL), ship(SCIMITAR)).ships[0]!;
  expect(repair.layer).toBe('shield');
  expectWithin(repair.raw, 340, 0.01);
  expectWithin(repair.effective, 794, 0.01);
  expectWithin(fleetOf(ship(CARACAL), ship(SCIMITAR), ship(CLAYMORE_ACTIVE)).ships[0]!.repair.raw, 411, 0.1);
});

test('a Golem in bastion cannot be repaired', () => {
  const fleet = fleetOf(ship(GOLEM), ship(SCIMITAR));
  expect(fleet.ships[0]!.repair.raw).toBeLessThan(1);
  expect(fleet.ships[0]!.repair.effective).toBeLessThan(1);
});

test('a fleet of one equals the workbench', () => {
  for (const text of [CARACAL, CLAYMORE, SCIMITAR]) {
    const { ships, dps, volley, ehp } = fleetOf(ship(text));
    const stats = computeStats(read(text));
    expect(ships[0]!.stats, text).toEqual(stats);
    expect([dps, volley, ehp.min, ehp.median, ehp.max]).toEqual([stats.dps.total, stats.volley.total, stats.ehp, stats.ehp, stats.ehp]);
  }
});

test('a logistics ship alone repairs nobody, two repair each other', () => {
  expect(fleetOf(ship(SCIMITAR)).ships[0]!.repair).toMatchObject({ raw: 0, effective: 0 });
  expectWithin(fleetOf(ship(SCIMITAR, 2)).ships[0]!.repair.raw, 340, 0.01);
  expectWithin(fleetOf(ship(SCIMITAR), ship(SCIMITAR)).ships[0]!.repair.raw, 340, 0.01);
});

const summary = ({ dps, volley, ehp, speed, align, warp, repairModules }: Fleet) =>
  [dps, volley, ...[ehp, speed, align, warp].flatMap(({ min, median, max }) => [min, median, max]), repairModules.subcapital, repairModules.capital];
const same = (a: number[], b: number[]) => a.forEach((value, i) => expect(value).toBeCloseTo(b[i]!, 6));

test('ten rows of one ship equal one row of ten', () => {
  const rows = fleetOf(...Array.from({ length: 10 }, () => ship(SCIMITAR)), ship(CARACAL));
  const row = fleetOf(ship(SCIMITAR, 10), ship(CARACAL));
  same(summary(rows), summary(row));
  same([rows.ships[0]!.repair.raw, rows.ships[10]!.repair.effective], [row.ships[0]!.repair.raw, row.ships[1]!.repair.effective]);
});

test('the order of the ships changes nothing', () => {
  const ships = [ship(CARACAL, 3), ship(CLAYMORE), ship(SCIMITAR, 2), ship(GUARDIAN), ship(CLAYMORE_ACTIVE)];
  const [there, back] = [fleetOf(...ships), fleetOf(...ships.toReversed())];
  same(summary(there), summary(back));
  const repaired = (fleet: Fleet) => fleet.ships.flatMap((one) => [one!.repair.raw, one!.repair.effective, one!.stats.ehp]);
  const reversed = back.ships.toReversed();
  same(repaired(there), repaired({ ...back, ships: reversed }));
  expect(ships[there.ehp.minShip]).toBe(ships.toReversed()[back.ehp.minShip]);
});

test('a booster keeps its own burst, and two with different bursts both count', () => {
  const alone = computeStats(read(CLAYMORE));
  expect(fleetOf(ship(CLAYMORE), ship(CARACAL)).ships[0]!.stats.ehp).toBe(alone.ehp);
  const { ships, boosts } = fleetOf(ship(CARACAL), ship(SCIMITAR), ship(CLAYMORE), ship(CLAYMORE_ACTIVE));
  expectWithin(ships[0]!.stats.ehp, 34_750, 0.01);
  expectWithin(ships[0]!.repair.raw, 411, 0.1);
  // Both have Shield Extension, one of them is there twice.
  expect(boosts.filter(({ lostTo }) => lostTo !== null)).toMatchObject([{ id: 12, from: 3, lostTo: 2 }]);
});

test('the median counts every ship, and the sums too', () => {
  const [caracal, claymore] = [CARACAL, SCIMITAR].map((text) => computeStats(read(text)));
  const odd = fleetOf(ship(CARACAL, 3), ship(SCIMITAR, 2));
  expect(odd.ehp.median).toBe(caracal!.ehp);
  expect(fleetOf(ship(CARACAL, 2), ship(SCIMITAR, 2)).ehp.median).toBeCloseTo((caracal!.ehp + claymore!.ehp) / 2, 6);
  expect(odd.dps).toBeCloseTo(caracal!.dps.total * 3, 6);
  expect(odd.repairModules).toEqual({ subcapital: 8, capital: 0 });
});

test('a ship that breaks a rule counts and is named, one that cannot be calculated is not in the sum', () => {
  const broken = ship(`${CARACAL}\n${'Rapid Light Missile Launcher II, Scourge Fury Light Missile\n'.repeat(4)}`, 2, { name: 'Broken' });
  const fleet = fleetOf(broken, ship(REFUSED, 3), ship(CARACAL));
  expect(fleet.ships[0]!.stats.violations).not.toEqual([]);
  expect(fleet.dps).toBeCloseTo(2 * fleet.ships[0]!.stats.dps.total + fleet.ships[2]!.stats.dps.total, 6);
  expect(fleet.ships[1]).toBeNull();
  expect(fleet.notCalculated).toMatchObject([{ ship: 1 }]);
  expect(fleetHints(fleet, [broken, ship(REFUSED, 3), ship(CARACAL)])).toContainEqual({ kind: 'violations', ships: [0] });
  // Something the engine throws at is no reason to lose the others.
  const odd = ship({ ...read(CARACAL), items: [{ type_id: 'x' }] } as unknown as Fit);
  expect(fleetOf(odd, ship(CARACAL)).notCalculated).toMatchObject([{ ship: 0 }]);
  expect(fleetOf(ship(REFUSED)).ships).toEqual([null]);
});

test('its own repair module does not count as logistics', () => {
  const own = `${CARACAL.replace('50MN Microwarpdrive II', 'Large Shield Booster II')}`;
  expect(computeStats(read(own)).repair.shieldBoost.raw).toBeGreaterThan(10);
  expect(fleetOf(ship(own)).ships[0]!.repair).toMatchObject({ raw: 0, effective: 0 });
  expectWithin(fleetOf(ship(own), ship(SCIMITAR)).ships[0]!.repair.raw, 340, 0.01);
});

test('repair counts for the layer a ship is tanked with, and energy transfer gives nothing', () => {
  const ships = [ship(CARACAL), ship(GUARDIAN, 2)];
  const fleet = fleetOf(...ships);
  expect(fleet.ships[0]!.repair).toMatchObject({ layer: 'shield', raw: 0 });
  expect(fleet.ships[1]!.repair.layer).toBe('armor');
  expect(fleet.ships[1]!.repair.raw).toBeGreaterThan(100);
  expect(fleet.ships[1]!.stats.capacitor).toEqual(computeStats(read(GUARDIAN)).capacitor);
  expect(fleetHints(fleet, ships).map(({ kind }) => kind)).toEqual(expect.arrayContaining(['mixedTank', 'noRepair', 'energy']));
  expect(fleetHints(fleet, ships)).toContainEqual({ kind: 'noRepair', ships: [0] });
});

test('from 100 repair modules on, 30 of capitals, the number is no longer exact', () => {
  const at = (subcapital: number, capital: number, raw = 100) => fades({ raw, modules: { subcapital, capital } });
  expect([at(99, 0), at(100, 0), at(0, 29), at(0, 30)]).toEqual([false, true, false, true]);
  // Where nothing arrives there is nothing to be less.
  expect(at(100, 0, 0)).toBe(false);
  expect(FADES).toEqual({ subcapital: 100, capital: 30 });
  // A ship does not repair itself.
  const ships = [ship(SCIMITAR, 25), ship(CARACAL)];
  const fleet = fleetOf(...ships);
  expect(fleet.ships.map((one) => fades(one!.repair))).toEqual([false, true]);
  expect(fleetHints(fleet, ships)).toContainEqual({ kind: 'manyRepairs', ships: [1] });
});

test('only the modules for its own layer count, and those of capitals by themselves', () => {
  const ships = [ship(CARACAL), ship(SCIMITAR, 20), ship(GUARDIAN, 20), ship(GOLEM)];
  const fleet = fleetOf(...ships);
  expect(fleet.repairModules).toEqual({ subcapital: 120, capital: 0 });
  expect(fleet.ships[0]!.repair.modules).toEqual({ subcapital: 80, capital: 0 });
  expect(fleet.ships[2]!.repair.modules).toEqual({ subcapital: 38, capital: 0 });
  expect(fleetHints(fleet, ships).map(({ kind }) => kind)).not.toContain('manyRepairs');
  // In bastion: no repair, and so nothing that would be weaker.
  const many = [ship(GOLEM), ship(SCIMITAR, 30)];
  const hints = fleetHints(fleetOf(...many), many);
  expect(hints).toContainEqual({ kind: 'noRepair', ships: [0] });
  expect(hints).toContainEqual({ kind: 'manyRepairs', ships: [1] });
  for (const [hull, module] of [['Minokawa', 'Capital Remote Shield Booster II'], ['Apostle', 'Capital Remote Armor Repairer II'], ['Ninazu', 'Capital Remote Hull Repairer II']]) {
    expect(fleetOf(ship(`[${hull}, x]\n\n\n${module}\n${module}`, 16)).repairModules, hull).toEqual({ subcapital: 0, capital: 32 });
  }
  const drones = fleetOf(ship('[Vexor, x]\n1600mm Steel Plates II\n\n\n\n\nMedium Armor Maintenance Bot II x5', 2));
  expect(drones.repairModules).toEqual({ subcapital: 10, capital: 0 });
  expect(drones.ships[0]!.repair.modules.subcapital).toBe(5);
});

test('what repairs is as strong as the resistances with the boosts make it', () => {
  const { repair } = fleetOf(ship(CARACAL), ship(SCIMITAR), ship(CLAYMORE)).ships[0]!;
  expectWithin(repair.raw, 340, 0.01);
  expectWithin(repair.effective, 934, 0.01);
});

test('what does not run gives nothing', () => {
  const off = (text: string, module: RegExp) => text.replace(module, '$& /offline');
  const claymore = fleetOf(ship(CARACAL), ship(off(CLAYMORE, /^Shield Command Burst II.*Harmonizing.*$/m)));
  expect(claymore.boosts.map(({ id }) => id)).toEqual([12]);
  const scimitar = fleetOf(ship(CARACAL), ship(off(SCIMITAR, /^Large Remote Shield Booster II$/m)));
  expect(scimitar.repairModules).toEqual({ subcapital: 3, capital: 0 });
  expectWithin(scimitar.ships[0]!.repair.raw, 255, 0.01);
});

test('a boost is told by the charge, and a module can give four', () => {
  const [first] = fleetOf(ship(CLAYMORE)).boosts;
  expect(first!.typeId).toBe(sde.typeByName('Shield Harmonizing Charge')!.id);
  const { boosts } = fleetOf(ship('[Avatar, x]\n\n\nAmarr Phenomena Generator'));
  expect(boosts.map(({ id, value }) => [id, value])).toEqual([[39, -30], [40, -10], [41, 15], [51, -10]]);
  expect(boosts.map(({ typeId }) => typeId)).toEqual(Array(4).fill(sde.typeByName('Amarr Phenomena Generator')!.id));
});

test('every buff a ship can give has a name, and what makes it weaker is told as that', () => {
  const PAIRS = [2468, 2470, 2472, 2536];
  const given = new Set([...sde.types()].flatMap((type) => (type.published ? PAIRS.flatMap((id) => type.attributes.get(id) || []) : [])));
  expect(given.size).toBeGreaterThan(30);
  for (const id of given) expect(boostText({ id, value: 1 }), String(id)).not.toContain('unbekannte');
  expect(boostText({ id: 9999, value: 5 })).toBe('unbekannte Wirkung +5,0\u00a0%');
  expect(boostText({ id: 40, value: -10 })).toBe('Kin-Schaden an allen Schichten −10,0\u00a0%');
  expect(boostText({ id: 41, value: 15 })).toMatch(/^Nachteil: EM-Schaden/);
  // These two are no percent.
  expect(boostText({ id: 2474, value: 1 })).not.toContain('%');
  expect(boostText({ id: 2468, value: 10 })).not.toContain('%');
});

test('a rule that is broken only with IV is said, and only for IV', () => {
  // With all IV a pilot controls four drones.
  const ships = [ship('[Vexor, x]\n\n\n\n\nHammerhead I x5', 20), ship(CARACAL)];
  const [four, five] = [all4, all5].map((skills) => calculateFleet(ships, skills, all5)) as [Fleet, Fleet];
  const hints = hintsOfBoth(four, five, ships);
  expect(hints).toContainEqual({ kind: 'violations', ships: [0], onlyFour: true });
  expect(hints).toContainEqual({ kind: 'skills', ships: [1], onlyFour: true });
  // What is so with both is said once.
  expect(hints).toContainEqual({ kind: 'capacitor', ships: [1], onlyFour: false });
  expect(hints.filter(({ kind }) => kind === 'capacitor')).toHaveLength(1);
});

test('hints: capacitor, cloak, one tank for all, no logistics at all, and what is not counted', () => {
  const kinds = (...ships: Ship[]) => fleetHints(fleetOf(...ships), ships, (id) => sde.type(id)?.groupId).map(({ kind }) => kind);
  expect(kinds(ship(CARACAL))).toEqual(['capacitor']);
  expect(kinds(ship('[Caracal, x]\n\n\nLight Missile Launcher I, Scourge Light Missile'))).toEqual([]);
  const cloak = read('[Caracal, x]\n\n\nLight Missile Launcher I, Scourge Light Missile\nPrototype Cloaking Device I');
  expect(kinds(ship(cloak))).toEqual([]);
  expect(kinds(ship({ ...cloak, items: cloak.items.map((item) => ({ ...item, state: 'active' })) }))).toContain('cloaked');
  const armor = kinds(ship(GUARDIAN), ship(GUARDIAN));
  expect(armor).not.toContain('mixedTank');
  expect(armor).not.toContain('noRepair');
  expect(kinds(ship('[Oneiros, x]\n\n\nMedium Remote Hull Repairer II'))).toContain('hull');
  expect(kinds(ship('[Rodiva, x]\n\n\nHeavy Mutadaptive Remote Armor Repairer II'))).toContain('spooled');
  expect(kinds(ship('[Oneiros, x]\n\n\nMedium Ancillary Remote Armor Repairer, Nanite Repair Paste'))).toContain('reload');
  expect(kinds(ship('[Scimitar, x]\n\nRemote Sensor Booster II\n\n'))).toContain('support');
  expect(kinds(ship('[Scimitar, x]\n\nRemote Tracking Computer II\n\n'))).toContain('support');
  expect(kinds(ship(SCIMITAR), ship(HUGINN))).not.toEqual(expect.arrayContaining(['support']));
});

test('own skills win over the profile, and the damage profile counts for the EHP', () => {
  const [four, five] = [all4, all5].map((skills) => calculateFleet([ship(CARACAL), ship(CARACAL, 1, { skills: all4 })], skills, all5));
  expect(four!.ships[1]!.stats).toEqual(five!.ships[1]!.stats);
  expect(four!.ships[0]!.stats.ehp).toBeLessThan(five!.ships[0]!.stats.ehp);
  expect(fleetHints(four!, [ship(CARACAL), ship(CARACAL)])).toContainEqual({ kind: 'skills', ships: [0, 1] });
  const em = calculateFleet([ship(CARACAL)], all5, all5, { incoming: { em: 1 } });
  expect(em.ships[0]!.stats.ehp).toBeLessThan(five!.ships[0]!.stats.ehp);
});

test('damage per role adds up to all of it', () => {
  const ships = [ship(CARACAL, 3), ship(CARACAL, 1, { role: 'tackle' }), ship(SCIMITAR, 2, { role: 'logistics' })];
  const fleet = fleetOf(...ships);
  const each = roles(fleet, ships);
  expect(each.map(({ role, count }) => [role, count])).toEqual([['damage', 3], ['tackle', 1], ['logistics', 2]]);
  expect(each.reduce((sum, { dps }) => sum + dps, 0)).toBeCloseTo(fleet.dps, 6);
  expect(each[0]!.volley).toBeCloseTo(fleet.volley * 0.75, 6);
});

test('the price of a ship is its part of the price of the fleet', () => {
  const ships = [ship(CARACAL, 3), ship(SCIMITAR), ship(REFUSED)];
  const parts = shipParts(fleetOf(...ships), sde, ships);
  expect(parts[2]).toBeNull();
  const all = fleetParts(parts, ships);
  const amount = (name: string) => all.find(({ type }) => type === sde.typeByName(name)!.id)?.quantity;
  expect([amount('Caracal'), amount('Damage Control II'), amount('Large Shield Extender II')]).toEqual([3, 4, 7]);
  const answer = (state: Offer['state'], found: number, total: number) => ({ offer: { state, found, total }, at: 0, why: null, again: false });
  const cost = costOf(wanted(all, false), ({ quantity }) => answer('available', quantity, quantity * 10));
  const each = parts.slice(0, 2).map((own) => costPerShip(own!, cost, false)!);
  expect(each[0]!.total * 3 + each[1]!.total).toBeCloseTo(cost.total, 6);
  expect(each[0]).toMatchObject({ about: false, left: 0 });
  // One part is nowhere: then it is at least this much. Without any price there is no number.
  const lacking = costOf(wanted(all, false), ({ type, quantity }) => (type === read(CARACAL).ship.type_id ? answer('none', 0, 0) : answer('available', quantity, quantity * 10)));
  expect(costPerShip(parts[0]!, lacking, false)).toMatchObject({ about: false, left: 1 });
  expect(costPerShip(parts[1]!, lacking, false)).toMatchObject({ about: false, left: 0 });
  // Too few of them: the price of the others is a guess.
  const few = costOf(wanted(all, false), ({ type, quantity }) => (type === read(CARACAL).ship.type_id ? answer('partial', 1, 10) : answer('available', quantity, quantity * 10)));
  expect(costPerShip(parts[0]!, few, false)).toMatchObject({ about: true, left: 0 });
  expect(costPerShip(parts[0]!, costOf(wanted(all, false), () => undefined), false)).toBeNull();
});

test('a ship of an own pilot costs the implants of the fit, not those the pilot wears already', () => {
  const [snake, crystal] = ['High-grade Snake Alpha', 'High-grade Crystal Alpha'].map((name) => sde.typeByName(name)!.id) as [number, number];
  const fit = read(`${CARACAL}\n\nHigh-grade Snake Alpha`);
  // Wherever they stand in the fit, each charge still belongs to its module.
  const mixed = { ...fit, items: fit.items.toReversed() };
  const plain = shipParts(fleetOf(ship(mixed)), sde, [ship(mixed)])[0]!;
  const flown = ship(withImplants(mixed, [crystal], sde), 1, { skills: all4 });
  const parts = shipParts(fleetOf(flown), sde, [{ fit: mixed }])[0]!;
  expect(parts.filter(({ worn }) => worn).map(({ type }) => type)).toEqual([snake]);
  expect(wanted(parts, true).toSorted((a, b) => a.type - b.type)).toEqual(wanted(plain, true).toSorted((a, b) => a.type - b.type));
});

test('a spare in the cargo hold does not hide that a module is one of a capital', () => {
  const fit = read('[Minokawa, Spare]\n\n\n\nCapital Remote Shield Booster II\n\n\n\nCapital Remote Shield Booster II x1');
  expect(fit.items.map(({ slot }) => slot.type)).toContain('cargo');
  fit.items.reverse();
  expect(fleetOf(ship(fit)).repairModules).toEqual({ subcapital: 0, capital: 1 });
});
