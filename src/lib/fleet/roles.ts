// What a ship is there for, in a fleet and in a doctrine. Without the engine, so that every page can have it.
import { texts } from '../i18n.ts';

export const ROLES = texts({
  de: { damage: 'Schaden', logistics: 'Logistik', boost: 'Boost', tackle: 'Tackle', ewar: 'EWAR', scout: 'Aufklärung', other: 'Sonstiges' },
  en: { damage: 'Damage', logistics: 'Logistics', boost: 'Boost', tackle: 'Tackle', ewar: 'EWAR', scout: 'Scout', other: 'Other' },
});
export type RoleName = keyof typeof ROLES;
export const isRole = (role: unknown): role is RoleName => typeof role === 'string' && Object.hasOwn(ROLES, role);
