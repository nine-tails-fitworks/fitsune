import { expect, test } from 'vitest';
import { bestFit } from '../src/lib/doctrine/best.ts';
import { ownRow } from '../src/lib/doctrine/own.svelte.ts';
import type { Position } from '../src/lib/doctrine/types.ts';
import { forPilot, type Fly } from '../src/lib/library/fly.ts';
import { partsOf } from '../src/lib/market/parts.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { calculateFit, exportEsf, importFit } from '../src/lib/sim/engine.ts';
import { allSkills } from '../src/lib/sim/skills.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const id = (name: string) => sde.typeByName(name)!.id;

test('the best fit is the first in the order of the doctrine that can be flown', () => {
  const fits = ['a', 'b', 'c'].map((id) => ({ id, key: id, name: id, shipTypeId: 587, esf: '', note: '', refits: [] }));
  const position: Position = { role: 'damage', count: 1, required: true, fits };
  const no: Fly = { yes: false, skills: [], violations: [] };
  const best = (fly: [string, Fly][]) => bestFit(position, new Map(fly))?.id ?? null;
  expect(best([['a', { yes: true }], ['b', { yes: true }]])).toBe('a');
  expect(best([['a', no], ['b', { yes: true }], ['c', { yes: true }]])).toBe('b');
  expect(best([['c', { yes: true }]]), 'one that is not calculated yet is not flown').toBe('c');
  expect(best([['a', no], ['b', no], ['c', no]])).toBeNull();
  expect(best([])).toBeNull();
});

/** Zainou implants give shield, and the last launcher needs more CPU than there is without skills. */
const TEXT = `[Caracal, x]
Ballistic Control System II
Ballistic Control System II
Ballistic Control System II
Damage Control II

Large Shield Extender II
Large Shield Extender II
Multispectrum Shield Hardener II
Multispectrum Shield Hardener II
50MN Microwarpdrive II

Heavy Missile Launcher II, Scourge Fury Heavy Missile
Heavy Missile Launcher II, Scourge Fury Heavy Missile
Heavy Missile Launcher II, Scourge Fury Heavy Missile
Heavy Missile Launcher II, Scourge Fury Heavy Missile
Heavy Missile Launcher II, Scourge Fury Heavy Missile`;
const ESF = exportEsf(importFit(TEXT, all5).fit);

test('the own values are those of the library and the workbench, with the implants of the fit', () => {
  const skills = { ...all5, [id('Missile Launcher Operation')]: 4 };
  const { fit } = importFit(`${TEXT}\n\nZainou 'Gnome' Shield Management SM-703`, all5);
  const row = ownRow(exportEsf(fit), { skills }, sde);
  expect(row.stats).toEqual(forPilot(exportEsf(fit), { skills }, [id("Zainou 'Gnome' Shield Management SM-703")], sde).stats);
  expect(row.stats.ehp).toBeGreaterThan(forPilot(exportEsf(fit), { skills }, [], sde).stats.ehp);
  const byType = (parts: typeof row.parts) => parts.toSorted((a, b) => a.type - b.type);
  expect(byType(row.parts)).toEqual(byType(partsOf(fit, calculateFit(fit), sde)));
});

test('it says what is missing: skills with their level, and how much of what', () => {
  const HEAVY = id('Heavy Missiles');
  const { fly, lacks } = ownRow(ESF, { skills: { ...all5, [HEAVY]: 3, [id('CPU Management')]: 0 } }, sde);
  expect(fly.yes).toBe(false);
  expect(lacks[0]).toMatch(/^Heavy Missiles V \(du hast III\)$/);
  expect(lacks).toContainEqual(expect.stringMatching(/^CPU: [\d.,]+\stf zu wenig$/));
  expect(() => ownRow('kein Fit', { skills: all5 }, sde)).toThrow();
});
