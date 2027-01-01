import { describe, expect, test } from 'vitest';
import { importFit } from '../src/lib/sim/engine.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { computeStats, type FitStats } from '../src/lib/sim/stats.ts';
import { readReferenceFits } from '../tools/pyfa-ref/reference-fits.ts';
import pyfa from './reference/pyfa-3798390.json' with { type: 'json' };

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const PILOTS = { all5, all3: allSkills(sde, 3) };
const fits = readReferenceFits();

/** Deviations above 1 % with a proven cause, explained in docs/accuracy.md. Key: fit/pilot/metric. */
const KNOWN: Record<string, string> = {};

const ours = (s: FitStats) => ({
  dps: s.dps.total,
  volley: s.volley.total,
  ehp: s.ehp,
  shieldRep: s.repair.shieldBoost.raw,
  armorRep: s.repair.armor.raw,
  hullRep: s.repair.hull.raw,
  shieldPassive: s.repair.shieldPassive.raw,
  speed: s.speed,
  cpuUsed: s.resources.cpu.used,
  pgUsed: s.resources.powergrid.used,
  alignTime: s.alignTime,
});
type Metric = keyof ReturnType<typeof ours>;
const reference = pyfa as unknown as Record<string, Record<keyof typeof PILOTS, Record<Metric, number> & { capStable: boolean }>>;

test('there are at least 30 reference fits, all with Pyfa values', () => {
  expect(fits.length).toBeGreaterThanOrEqual(30);
  expect(Object.keys(reference).sort()).toEqual(fits.map((f) => f.name).sort());
});

describe.each(fits)('$name', ({ name, text }) => {
  test('is a legal fit', () => {
    expect(computeStats(importFit(text, all5).fit).violations).toEqual([]);
  });

  for (const pilot of ['all5', 'all3'] as const) {
    test(`matches Pyfa with ${pilot}`, () => {
      const stats = computeStats(importFit(text, all5, PILOTS[pilot]).fit);
      const mine = ours(stats);
      const theirs = reference[name]![pilot];
      const wrong: string[] = [];
      for (const metric of Object.keys(mine) as Metric[]) {
        const off = Math.abs(mine[metric] - theirs[metric]) / Math.max(Math.abs(theirs[metric]), 1);
        const known = `${name}/${pilot}/${metric}` in KNOWN;
        if (off > 0.01 !== known) wrong.push(`${metric}: ${mine[metric]} instead of ${theirs[metric]}${known ? ' (listed as known, but matches)' : ''}`);
      }
      expect(wrong).toEqual([]);
      expect(stats.capacitor.stable).toBe(theirs.capStable);
    });
  }
});
