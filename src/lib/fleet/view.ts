import type { Fit } from '../sim/engine.ts';
import type { Pilot } from '../bench/pilot.ts';
import type { Fleet, Ship } from './fleet.ts';
import type { RoleName } from './roles.ts';
import { FLEET_TEXTS } from './texts.ts';

/** A row of the page. `fit` is null for a text the browser cannot read, `problem` says why. */
export type Row = {
  key: number;
  esf: string;
  /** Empty when the fit has none. */
  name: string;
  hull: { typeId: number; name: string } | null;
  role: RoleName;
  count: number;
  pilot: number | null;
  fit: Fit | null;
  problem: string | null;
  missing: string;
  /** Which mutated modules are calculated like another one, as a sentence. */
  assumed?: string;
};
/** `undefined`: still loading. Null: nothing is stored. Never leaves the memory of the page. */
export type Pilots = Partial<Record<number, Pilot | 'failed' | null>>;

/** What was calculated last. `rows` and `ships` have the same order as the ships of both fleets, `unread` are the rows without a fit. */
export type Result = { rows: Row[]; ships: Ship[]; unread: Row[]; four: Fleet; five: Fleet };

export const nameOf = ({ name, hull }: Pick<Row, 'name' | 'hull'>): string => (!hull ? name : name === '' || name === hull.name ? hull.name : `${name} (${hull.name})`);

/** The names of all that the sums lack. */
export const leftOut = ({ rows, unread, five }: Result): string[] => [...unread, ...five.notCalculated.map(({ ship }) => rows[ship]!)].map((row) => `${row.count} × ${nameOf(row)}`);

/** What the two columns are calculated with. */
export const profilesOf = ({ ships }: Pick<Result, 'ships'>) => (ships.some(({ skills }) => skills !== null) ? FLEET_TEXTS.ownProfiles : FLEET_TEXTS.profiles);
