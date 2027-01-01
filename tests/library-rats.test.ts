import { beforeAll, expect, test } from 'vitest';
import type { Sde } from '@eveshipfit/sde-loader';
import { ehpAgainst, ratsFrom } from '../src/lib/library/rats.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { computeStats, type Damage } from '../src/lib/sim/stats.ts';
import { importFit } from '../src/lib/sim/engine.ts';
import { allSkills } from '../src/lib/sim/skills.ts';

let sde: Sde;
beforeAll(() => {
  sde = initEngineFromFiles().sde;
});

const id = (name: string) => sde.typeByName(name)!.id;
const from = (...seen: [name: string, kills: number][]) => ratsFrom(seen.map(([name, kills]) => ({ typeId: id(name), kills })), sde);
const close = (damage: Damage, [em, thermal, kinetic, explosive]: number[]) => {
  for (const [type, value] of Object.entries({ em, thermal, kinetic, explosive })) expect(damage[type as keyof Damage], type).toBeCloseTo(value!, 4);
};

test('an NPC deals what its turrets and its missiles do per second', () => {
  // 16 kinetic and 28 thermal.
  close(from(['Core Grand Admiral', 1])!.deals, [0, 28 / 44, 16 / 44, 0]);
  // 24 EM, 20 thermal. It has a missile in its data but nothing that launches it.
  close(from(['Corpus Pope', 1])!.deals, [24 / 44, 20 / 44, 0, 0]);
  // Only missiles, and their kind says the type of damage.
  close(from(['Guristas Inferno', 1])!.deals, shares(id('Scourge Heavy Missile')));
  // Both: (6 kinetic, 5 thermal) x 2.75 every 3.5 s and one light missile every 20 s.
  const missile = sde.type(210)!.attributes;
  const [turret, every] = [2.75 / 3.5, 1 / 20];
  const both = [0, 5 * turret, 6 * turret, 0].map((dps, i) => dps + (missile.get([114, 118, 117, 116][i]!) ?? 0) * every);
  close(from(['Guristas Destructor', 1])!.deals, both.map((dps) => dps / both.reduce((sum, one) => sum + one)));
});

test('the launchers of an NPC can be better than their missiles, and its beam can go from ship to ship', () => {
  // (20 kinetic, 16 thermal) x 3.33 every 2.5 s and one torpedo x 1.25 every 12 s.
  const missile = sde.type(203)!.attributes;
  const [turret, every] = [sde.typeByName('Pith Eradicator')!.attributes.get(64)! / 2.5, 1.25 / 12];
  const both = [0, 16 * turret, 20 * turret, 0].map((dps, i) => dps + (missile.get([114, 118, 117, 116][i]!) ?? 0) * every);
  close(from(['Pith Eradicator', 1])!.deals, both.map((dps) => dps / both.reduce((sum, one) => sum + one)));
  close(from(['Detector Skybreaker', 1])!.deals, [0.8, 0, 0.2, 0]);
});

function shares(missile: number): number[] {
  const damage = [114, 118, 117, 116].map((attribute) => sde.type(missile)!.attributes.get(attribute) ?? 0);
  return damage.map((one) => one / damage.reduce((sum, other) => sum + other));
}

test('leftover damage without a weapon does not count', () => {
  // 85 of each kind, but it only launches missiles.
  close(from(['Infesting Destructor Zeta', 1])!.deals, shares(24533));
});

test('what an NPC resists is the share its shield, armor and hull take together', () => {
  const [hull, shield, armor] = [6750, 4750, 5250];
  const all = hull + shield + armor;
  close(from(['Core Grand Admiral', 1])!.resist, [0.32, 0.42, 0.52, 0.22].map((passes) => 1 - all / (hull + (shield + armor) / passes)));
});

test('NPCs count as often as killmails have them', () => {
  const [serpentis, blood, both] = [from(['Core Grand Admiral', 1])!, from(['Corpus Pope', 1])!, from(['Core Grand Admiral', 3], ['Corpus Pope', 1])!];
  for (const what of ['deals', 'resist'] as const) {
    for (const type of ['em', 'thermal', 'kinetic', 'explosive'] as const) expect(both[what][type]).toBeCloseTo((3 * serpentis[what][type] + blood[what][type]) / 4, 6);
  }
});

test('a missile among the attackers says what hits, but not what the NPC resists', () => {
  const both = from(['Core Grand Admiral', 1], ['Scourge Torpedo', 1])!;
  close(both.deals, [0, 14 / 44, 0.5 + 8 / 44, 0]);
  expect(both.resist).toEqual(from(['Core Grand Admiral', 1])!.resist);
});

test('nothing is said without a type of known damage and resistance', () => {
  expect(ratsFrom([], sde)).toBeNull();
  expect(ratsFrom([{ typeId: 999_999_999, kills: 50 }], sde)).toBeNull();
  expect(from(['Scourge Torpedo', 5])).toBeNull();
  const known = from(['Core Grand Admiral', 1]);
  expect(ratsFrom([{ typeId: 999_999_999, kills: 50 }, { typeId: id('Core Grand Admiral'), kills: 1 }], sde)).toEqual(known);
});

test('EHP against equal damage are those of the ship, and against one type those of its resistances', () => {
  const stats = computeStats(importFit('[Rifter, a]\nDamage Control II\n400mm Steel Plates II\n\nMedium Shield Extender II', allSkills(sde, 5)).fit);
  expect(ehpAgainst(stats, { em: 0.25, thermal: 0.25, kinetic: 0.25, explosive: 0.25 })).toBeCloseTo(stats.ehp, 3);
  // Only the shares count.
  expect(ehpAgainst(stats, { em: 7, thermal: 7, kinetic: 7, explosive: 7 })).toBeCloseTo(stats.ehp, 3);
  const em = [stats.shield, stats.armor, stats.hull].reduce((sum, { hp, resist }) => sum + hp / (1 - resist.em), 0);
  expect(ehpAgainst(stats, { em: 1, thermal: 0, kinetic: 0, explosive: 0 })).toBeCloseTo(em, 3);
  expect(Math.abs(em - stats.ehp)).toBeGreaterThan(1000);
});
