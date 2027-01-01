import type { Plan } from './plan.ts';
import type { Reason } from './price.ts';

/** The answer of GET /einkauf/[id]/plan. */
export type ShownPlans = {
  /** In the order of the account. */
  places: {
    id: string;
    /** When the oldest price was fetched. */
    at: string | null;
    pending: boolean;
    why: Reason | null;
    /** So many types have no price that is known. */
    unknown: number;
    /** So many have one that is out of date and could not be renewed. */
    old: number;
  }[];
  /** Types whose haul is calculated with the unpacked volume, because the packaged one is not known yet. */
  unpacked: number[];
  /** Types without any volume. Their haul is in no plan. */
  noVolume: number[];
  /** Asking again in a few seconds gives more. */
  pending: boolean;
  plans: Record<'one' | 'cheapest' | 'local', Plan>;
};
