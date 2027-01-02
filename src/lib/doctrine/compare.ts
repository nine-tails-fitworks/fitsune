import type { DoctrineFit, Position } from './types.ts';

export type Difference = { added: DoctrineFit[]; changed: DoctrineFit[]; removed: DoctrineFit[] };

/** By `key`. Changed is a fit that is another one now or has other refits, or that is needed for something else or in another number. */
export function compareVersions(before: Position[], after: Position[]): Difference {
  const [old, now] = [byKey(before), byKey(after)];
  const fits = [...now.values()];
  return {
    added: fits.filter(({ fit }) => !old.has(fit.key)).map(({ fit }) => fit),
    changed: fits.filter(({ fit, about }) => old.has(fit.key) && old.get(fit.key)!.about !== about).map(({ fit }) => fit),
    removed: [...old.values()].filter(({ fit }) => !now.has(fit.key)).map(({ fit }) => fit),
  };
}

const byKey = (positions: Position[]) =>
  new Map(
    positions.flatMap(({ role, count, required, fits }) =>
      fits.map((fit) => [fit.key, { fit, about: JSON.stringify([role, count, required, fit.name, fit.note, fit.shipTypeId, fit.esf, fit.refits.map(({ name, esf }) => [name, esf])]) }] as const),
    ),
  );
