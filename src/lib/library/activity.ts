import type { Sde } from '@eveshipfit/sde-loader';

/** What a ship was doing when it was lost, as far as its killmail says so. */
export type Activity = 'abyss' | 'npc' | 'pvp' | 'other';
/** `factionId` is null when the killmail names none. */
export type Attacker = { player: boolean; typeId: number | null; factionId: number | null };

/** The first word of a filament. EVE gives the numbers nowhere, players do. */
export const TIERS: Readonly<Record<string, Tier>> = { Tranquil: 0, Calm: 1, Agitated: 2, Fierce: 3, Raging: 4, Chaotic: 5, Cataclysmic: 6 };
export type Tier = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** The factions whose NPCs one hunts. Their names in EVE and the names of their NPC groups contain these. */
export const PIRATES = ['Guristas', 'Angel Cartel', 'Blood Raider', 'Sansha', 'Serpentis', 'Rogue Drone'] as const;

export const isAbyss = (systemId: number) => systemId >= 32_000_000 && systemId <= 32_999_999;

export function activityOf(
  { systemId, cargo, attackers }: { systemId: number; cargo: number[]; attackers: Attacker[] },
  { sde, pirates }: { sde: Sde; pirates: ReadonlySet<number> },
): { activity: Activity; tier: Tier | null; factionId: number | null } {
  if (isAbyss(systemId)) return { activity: 'abyss', tier: tierOf(cargo, sde), factionId: null };
  const rats = new Map<number, number>();
  for (const { player, factionId } of attackers) {
    if (!player && factionId !== null && pirates.has(factionId)) rats.set(factionId, (rats.get(factionId) ?? 0) + 1);
  }
  const [most] = [...rats].sort(([, a], [, b]) => b - a);
  if (most) return { activity: 'npc', tier: null, factionId: most[0] };
  return { activity: attackers.some(({ player }) => player) ? 'pvp' : 'other', tier: null, factionId: null };
}

/** Null without a filament and with those of several tiers: then nobody knows which one was used. */
function tierOf(cargo: number[], sde: Sde): Tier | null {
  const tiers = new Set(
    cargo.flatMap((typeId) => {
      const type = sde.type(typeId);
      return type && sde.group(type.groupId)?.name === 'Abyssal Filaments' ? (TIERS[type.name.split(' ')[0]!] ?? []) : [];
    }),
  );
  return tiers.size === 1 ? [...tiers][0]! : null;
}
