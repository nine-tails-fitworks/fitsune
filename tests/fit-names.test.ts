// The name of a fit in its own text: whoever gets a copy with a new name must not find the old one in it, whatever the ship and the name.
import { expect, test } from 'vitest';
import { catalogOf } from '../src/lib/bench/catalog.ts';
import { esfOf } from '../src/lib/doctrine/text.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { exportEsf, importFit } from '../src/lib/sim/engine.ts';
import { allSkills } from '../src/lib/sim/skills.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const NAMES = [
  'Erwin', 'a "Erwin" b', 'Erwin"', '"Erwin', '"Erwin"', '[Erwin], [x]', 'x // Erwin', 'x # Erwin', 'Erwin /Defense', 'Erwin" /Defense', '$& Erwin $1', '\\ Erwin',
  'Erwin\u2028zwei', 'Erwin\u2029zwei', 'Erwin\u0085zwei', 'Erwin\u000bzwei',
];

test('no hull keeps the old name, and the new one can be read again', () => {
  const hulls = new Set([...'abcdefghijklmnopqrstuvwxyz0123456789'].flatMap((letter) => catalogOf(sde).ships(letter).map(({ name }) => name)));
  expect(hulls.size).toBeGreaterThan(300);
  expect([...hulls]).toContain('Svipul');
  for (const hull of hulls) {
    const { fit } = importFit(`[${hull}, x]\n\n\n`, all5);
    for (const old of NAMES) {
      const copy = esfOf({ name: 'Neu', esf: exportEsf({ ...fit, name: old }) });
      expect(copy, `${hull} ${JSON.stringify(old)}`).toBe(exportEsf({ ...fit, name: 'Neu' }));
    }
  }
}, 60_000);

test('every new name is the one that is read, and the mode stays', () => {
  const { fit } = importFit('[Svipul, x]\n\n\n', all5);
  const esf = exportEsf({ ...fit, name: 'Erwin' });
  expect(esf.split('\n')[1]).toBe('Svipul "Erwin" /Defense');
  // The engine cleans what it reads.
  for (const name of NAMES.slice(0, 12)) expect(importFit(esfOf({ name, esf })!, all5).fit.name).toBe(name);
  expect(esfOf({ name: 'Neu', esf: '%esf/1\nSvipul /Defense\n' })).toBe('%esf/1\nSvipul "Neu" /Defense\n');
});

test('null when it is not certain what the name is, and never the old text', () => {
  for (const head of ['Rifter "Erwin" x', 'Rifter "Erwin', 'Rifter Erwin"', 'Rifter "a" "Erwin"', '', '"Erwin"', 'Rifter "Erwin" /Defense "x"']) expect(esfOf({ name: 'Neu', esf: `%esf/1\n${head}\n` }), head).toBeNull();
  for (const esf of ['', 'x', '[Rifter, Erwin]', ' %esf/1\nRifter "Erwin"', '%esf/2\nRifter "Erwin"', '%esf/1\r\nRifter "Erwin"\r\n']) expect(esfOf({ name: 'Neu', esf }), esf).toBeNull();
  expect(esfOf({ name: 'Neu\nDamage Control I', esf: '%esf/1\nRifter "Erwin"\n' })).toBeNull();
});
