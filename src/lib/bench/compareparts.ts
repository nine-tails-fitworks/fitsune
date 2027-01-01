// Which parts two fits do not share. Beside compare.ts, because the first visit of the workbench loads that one.
import type { Shown } from './compare.ts';
import type { Hold, Part } from './sheet.ts';
import { LATER_TEXTS } from './latertexts.ts';
import { stateText, TEXTS } from './texts.ts';

type Kind = keyof typeof TEXTS.compare.kinds;
type Named = { name: string; quantity: number };
const KIND_OF: Record<Exclude<Hold, 'implant'>, Kind> = { drone_bay: 'drones', fighter_bay: 'drones', booster: 'implants', cargo: 'cargo' };

/** What only one of the fits has, or more of. The slot does not count, the state and the values of a mutation do. */
export function compareParts(a: Omit<Shown, 'stats'>, b: Omit<Shown, 'stats'>): { kind: Kind; onlyA: Named[]; onlyB: Named[] }[] {
  const [inA, inB] = [partsOf(a), partsOf(b)];
  const more = (kind: Kind, these: Parts, than: Parts): Named[] => {
    const inOther = new Set([...than[kind].values()].map(({ name }) => name));
    const names = new Map<string, number>();
    for (const [key, { name, otherRoll, quantity }] of these[kind]) {
      const left = quantity - (than[kind].get(key)?.quantity ?? 0);
      if (left <= 0) continue;
      const shown = otherRoll !== null && inOther.has(name) ? otherRoll : name;
      names.set(shown, (names.get(shown) ?? 0) + left);
    }
    return [...names].map(([name, quantity]) => ({ name, quantity }));
  };
  return (Object.keys(TEXTS.compare.kinds) as Kind[])
    .map((kind) => ({ kind, onlyA: more(kind, inA, inB), onlyB: more(kind, inB, inA) }))
    .filter(({ onlyA, onlyB }) => onlyA.length + onlyB.length > 0);
}

/** The key also tells the same module with other mutated values apart. `otherRoll`: what it is called beside such a one, null while its values are not known. */
type Parts = Record<Kind, Map<string, { name: string; otherRoll: string | null; quantity: number }>>;

function partsOf({ sheet, implants }: Omit<Shown, 'stats'>): Parts {
  const parts: Parts = { modules: new Map(), charges: new Map(), drones: new Map(), implants: new Map(), cargo: new Map() };
  const add = (kind: Kind, name: string, quantity = 1, roll: string | null = null, otherRoll: string | null = null) => {
    const key = `${name}\n${roll ?? ''}`;
    parts[kind].set(key, { name, otherRoll, quantity: (parts[kind].get(key)?.quantity ?? 0) + quantity });
  };
  const addPart = (kind: Kind, { name, mutated, roll }: Part, quantity: number, state: string | null) => {
    const called = (...more: (string | null)[]) => (more.some(Boolean) ? `${name} (${more.filter(Boolean).join(', ')})` : name);
    add(kind, called(mutated, state), quantity, roll, roll === null ? null : called(LATER_TEXTS.otherRoll, state));
  };
  if (sheet.mode) add('modules', `${TEXTS.board.mode} ${sheet.mode}`);
  const { launched, docked } = TEXTS.board;
  for (const { rack, slots } of sheet.racks) {
    for (const { part } of slots) {
      if (!part) continue;
      if (rack === 'fighter_tube') addPart('drones', part, part.quantity, launched);
      else addPart('modules', part, 1, stateText(part.state, part.maxState));
      if (part.charge) add('charges', TEXTS.compare.chargeIn(part.charge, part.name));
    }
  }
  for (const { place, parts: held } of sheet.holds) {
    if (place === 'implant') continue;
    const isBay = KIND_OF[place] === 'drones';
    for (const part of held) addPart(KIND_OF[place], part, part.quantity, isBay ? (part.state === 'active' ? launched : docked) : null);
  }
  for (const name of implants) add('implants', name);
  return parts;
}
