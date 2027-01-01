import type { Sde } from '@eveshipfit/sde-loader';
import { ATTR } from '../sim/attributes.ts';
import type { Damage } from '../sim/stats.ts';
import { kindOf } from './catalog.ts';

/** How a sort of ammunition looks wherever it is shown. `marks`: the damage it does, the most first. */
export type Charge = { typeId: number; name: string; kind: 't1' | 'faction' | 't2'; marks: (keyof Damage)[] };

const DEALS: [keyof Damage, number][] = [['em', ATTR.emDamage], ['thermal', ATTR.thermalDamage], ['kinetic', ATTR.kineticDamage], ['explosive', ATTR.explosiveDamage]];
const WORTH_IT = 1.05;
/** Less than this is shown as 0. */
const NOTHING = 0.05;

export function chargeOf(sde: Sde, typeId: number): Charge {
  const type = sde.type(typeId);
  const dealt = (id: number) => type?.attributes.get(id) ?? 0;
  const marks = DEALS.filter(([, id]) => dealt(id) > 0).sort(([, a], [, b]) => dealt(b) - dealt(a));
  return { typeId, name: type?.name ?? '', kind: type ? kindOf(type) : 't1', marks: marks.map(([mark]) => mark) };
}

/** What the pilot could load instead, when it is worth it. `gain` is 0..: 0.12 means 12 % more. Null when nothing arrives now. */
export function betterAmmo<T extends { typeId: number; dps: number; usable: boolean }>(sorts: T[], loaded: number | null): { best: T; gain: number | null } | null {
  const now = sorts.find(({ typeId }) => typeId === loaded);
  const [best] = sorts.filter(({ usable }) => usable).sort((a, b) => b.dps - a.dps);
  if (!now || !best || best.dps < NOTHING || best.dps < now.dps * WORTH_IT) return null;
  return { best, gain: now.dps < NOTHING ? null : best.dps / now.dps - 1 };
}
