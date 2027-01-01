import { beforeAll, expect, test } from 'vitest';
import type { Sde } from '@eveshipfit/sde-loader';
import { activityOf, TIERS } from '../src/lib/library/activity.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';

const [GURISTAS, ANGELS, CONCORD] = [500010, 500011, 500006];
const pirates = new Set([GURISTAS, ANGELS]);
const [EFIC0, FIRST_ABYSS, LAST_ABYSS] = [30009999, 32_000_000, 32_999_999];
let sde: Sde;
beforeAll(() => {
  sde = initEngineFromFiles().sde;
});

const id = (name: string) => sde.typeByName(name)!.id;
const player = (factionId: number | null = null) => ({ player: true, typeId: 587, factionId });
const npc = (factionId: number | null) => ({ player: false, typeId: 2383, factionId });
const of = (attackers: ReturnType<typeof npc>[], systemId = EFIC0, cargo: string[] = []) => activityOf({ systemId, cargo: cargo.map(id), attackers }, { sde, pirates });

test.each([
  ['an NPC of a pirate faction', () => [npc(GURISTAS)], 'npc', GURISTAS],
  ['a player and a pirate', () => [player(), player(), npc(GURISTAS)], 'npc', GURISTAS],
  ['players only', () => [player(), player()], 'pvp', null],
  ['a player who fights for a pirate faction', () => [player(GURISTAS)], 'pvp', null],
  ['police and players', () => [npc(CONCORD), player()], 'pvp', null],
  ['police only', () => [npc(CONCORD)], 'other', null],
  ['an NPC of no faction', () => [npc(null)], 'other', null],
  ['no attacker', () => [], 'other', null],
  ['two pirate factions, the one with more ships counts', () => [npc(ANGELS), npc(GURISTAS), npc(GURISTAS)], 'npc', GURISTAS],
] as const)('%s', (_, attackers, activity, factionId) => {
  expect(of(attackers())).toEqual({ activity, tier: null, factionId });
});

test('the Abyss is a range of systems, whoever was there', () => {
  for (const system of [FIRST_ABYSS, LAST_ABYSS]) expect(of([npc(GURISTAS), player()], system)).toEqual({ activity: 'abyss', tier: null, factionId: null });
  for (const system of [FIRST_ABYSS - 1, LAST_ABYSS + 1]) expect(of([npc(GURISTAS)], system).activity).toBe('npc');
});

test('every tier is read from the name of its filament', () => {
  expect(TIERS).toEqual({ Tranquil: 0, Calm: 1, Agitated: 2, Fierce: 3, Raging: 4, Chaotic: 5, Cataclysmic: 6 });
  for (const [name, tier] of Object.entries(TIERS)) expect(of([], FIRST_ABYSS, [`${name} Dark Filament`]).tier).toBe(tier);
});

test('a tier needs filaments of exactly one', () => {
  const tier = (...cargo: string[]) => of([], FIRST_ABYSS, cargo).tier;
  expect(tier('Chaotic Dark Filament', 'Chaotic Gamma Filament', 'Hail S')).toBe(5);
  expect(tier('Chaotic Dark Filament', 'Raging Dark Filament')).toBeNull();
  // Other things have such names too.
  expect(tier('Calm Abyssal Filaments Crate')).toBeNull();
  expect(tier("Noise-15 'Needlejack' Filament")).toBeNull();
  expect(activityOf({ systemId: FIRST_ABYSS, cargo: [999_999_999], attackers: [] }, { sde, pirates }).tier).toBeNull();
  // In the hold of someone who was elsewhere they say nothing.
  expect(of([player()], EFIC0, ['Chaotic Dark Filament']).tier).toBeNull();
});
