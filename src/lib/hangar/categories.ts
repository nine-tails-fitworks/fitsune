// What a hull is there for. Fitsune does not know what is in a single ship, so this is about the hull alone.
import type { Sde, SdeType } from '@eveshipfit/sde-loader';
import { texts } from '../i18n.ts';

/** The roles of a fleet are called the same there. */
export const CATEGORIES = texts({
  de: { damage: 'Schaden', logistics: 'Logistik', boost: 'Boost', tackle: 'Tackle', ewar: 'EWAR', scout: 'Aufklärung', transport: 'Transport', mining: 'Bergbau', capital: 'Capital', other: 'Sonstiges' },
  en: { damage: 'Damage', logistics: 'Logistics', boost: 'Boost', tackle: 'Tackle', ewar: 'EWAR', scout: 'Scout', transport: 'Transport', mining: 'Mining', capital: 'Capital', other: 'Other' },
});
/** What stands for the class of a hull the game data do not know, also in an address. */
export const UNKNOWN_CLASS = { de: 'Unbekannte Klasse', en: 'Unknown class' };
export type Category = keyof typeof CATEGORIES;
export const CATEGORY_IDS = Object.keys(CATEGORIES) as Category[];

/** Classes in which every hull is there for the same. */
const CLASSES: Partial<Record<Category, string[]>> = {
  damage: [
    'Assault Frigate', 'Heavy Assault Cruiser', 'Combat Battlecruiser', 'Attack Battlecruiser', 'Strategic Cruiser', 'Tactical Destroyer', 'Stealth Bomber', 'Black Ops', 'Marauder',
  ],
  logistics: ['Logistics', 'Logistics Frigate'],
  boost: ['Command Ship', 'Command Destroyer'],
  tackle: ['Interceptor', 'Interdictor', 'Heavy Interdiction Cruiser'],
  ewar: ['Electronic Attack Ship', 'Force Recon Ship', 'Combat Recon Ship'],
  scout: ['Covert Ops', 'Prototype Exploration Ship', 'Expedition Command Ship'],
  transport: ['Hauler', 'Deep Space Transport', 'Blockade Runner', 'Freighter', 'Jump Freighter'],
  mining: ['Mining Barge', 'Exhumer', 'Expedition Frigate', 'Industrial Command Ship', 'Capital Industrial Ship'],
  capital: ['Dreadnought', 'Lancer Dreadnought', 'Carrier', 'Command Carrier', 'Supercarrier', 'Titan', 'Force Auxiliary'],
};
const OF_CLASS = new Map(CATEGORY_IDS.flatMap((category) => (CLASSES[category] ?? []).map((name) => [name, category] as const)));
/** Classes with hulls for everything. */
const MIXED = ['Frigate', 'Destroyer', 'Cruiser', 'Battleship'];
/** Hulls whose class is wrong about them, or whose bonuses say nothing. */
const NAMES = new Map<string, Category>([['Noctis', 'other'], ['Echelon', 'scout']]);

/** By the names of the effects that give the bonuses of a hull. The first that fits counts: whoever repairs does so whatever else it can do. */
const BONUSES: [RegExp, Category, group?: string][] = [
  [/miningYield|IceMining/i, 'mining'],
  [/ShieldTransferBoostAmount|RemoteArmorRepairAmount|MutadaptiveRepAmount|RemoteRepairAmount/, 'logistics'],
  // ECM, sensor dampeners, weapon disruptors, target painters, and energy taken from others.
  [/ShipEw|ECMScanStrength|ECMStrength|SensorDampener|EwWeaponDisruption|EnergyVampireTransferAmount|EnergyDrainAmount/, 'ewar'],
  // Larger hulls with such a bonus are there for the damage.
  [/PropulsionJamming|WarpScramblerMaxRange|JustScramblerRange|roleBonusStasisRange/, 'tackle', 'Frigate'],
  [/minigameVirusStrength/, 'scout'],
];

/** Every ship has exactly one, also one the game data does not know. */
export function categoryOf(ship: SdeType | undefined, sde: Sde | undefined): Category {
  if (!ship || !sde) return 'other';
  const group = sde.group(ship.groupId)?.name ?? '';
  const known = NAMES.get(ship.name) ?? OF_CLASS.get(group);
  if (known) return known;
  if (!MIXED.includes(group)) return 'other';
  const effects = [...ship.effectIds].map((id) => sde.effect(id)?.name ?? '');
  return BONUSES.find(([bonus, , only]) => (only === undefined || only === group) && effects.some((name) => bonus.test(name)))?.[1] ?? 'damage';
}
