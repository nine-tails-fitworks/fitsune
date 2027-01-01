import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Sde } from '@eveshipfit/sde-loader';
import { initEngine } from './engine.ts';

const packageDir = (name: string) => dirname(fileURLToPath(import.meta.resolve(`${name}/package.json`)));

/** Starts the engine from files on disk. Without `dir` it uses the data of the installed npm package. */
export function initEngineFromFiles(dir = join(packageDir('@eveshipfit/sde'), 'dist')): { build: number; sde: Sde } {
  const wasm = readFileSync(join(packageDir('@eveshipfit/dogma-engine'), 'esf_dogma_engine_bg.wasm'));
  const sde = new Sde(readFileSync(join(dir, 'sde.dat')));
  const build = initEngine({ wasm, sde, names: readFileSync(join(dir, 'names.dat')) });
  return { build, sde };
}
