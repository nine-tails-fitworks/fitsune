// Writes all reference fits as JSON, with the skill profiles to calculate them with. Input for reference.py.
import { importFit, type Fit } from '../../src/lib/sim/engine.ts';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { readReferenceFits } from './reference-fits.ts';

const { build, sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);

// The engine keeps the rolled values of a mutated module but not the mutaplasmid, and Pyfa wants to know one.
const mutaplasmids = (fit: Fit) =>
  fit.items.map((item) => (item.mutation ? sde.mutaplasmidsFor(item.mutation.base)[0]?.id : undefined));

const fits = readReferenceFits().map(({ name, text }) => {
  const { fit } = importFit(text, all5);
  return { name, ship: fit.ship, items: fit.items, mutaplasmids: mutaplasmids(fit) };
});
const plain = (_: string, value: unknown) => (value instanceof Map ? Object.fromEntries(value) : value);
process.stdout.write(JSON.stringify({ build, fits }, plain));
