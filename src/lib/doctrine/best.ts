import type { Fly } from '../library/fly.ts';

/** The first one in the order of the doctrine that can be flown. Null: none of them. */
export const bestFit = <Fit extends { id: string }>({ fits }: { fits: Fit[] }, fly: ReadonlyMap<string, Fly>): Fit | null => fits.find(({ id }) => fly.get(id)?.yes) ?? null;
