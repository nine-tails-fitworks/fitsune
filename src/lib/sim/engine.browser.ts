import { load_names } from '@eveshipfit/dogma-engine';
import wasmUrl from '@eveshipfit/dogma-engine/esf_dogma_engine_bg.wasm?url';
import { Sde } from '@eveshipfit/sde-loader';
import { FitImportError, importFit, importKnown, initEngine } from './engine.ts';
import { allSkills } from './skills.ts';

/** `version` is the one that is loaded. */
export type Engine = { build: number; sde: Sde; version: string };

let engine: Promise<Engine> | undefined;
let names: Promise<number> | undefined;

/**
 * Starts the engine with game data of the own server. The engine takes its data once per page, so after that every
 * version gives the loaded one. When it fails, the next call tries again.
 */
export function loadEngine(version: string): Promise<Engine> {
  return (engine ??= start(version).catch((error: unknown) => {
    engine = undefined;
    throw error;
  }));
}

/** `importKnown` with all skills at V. Loads the names of the other languages only when a name is unknown. */
export async function importAnyLanguage(text: string, version: string): Promise<ReturnType<typeof importKnown>> {
  const { sde, version: loaded } = await loadEngine(version);
  const all5 = allSkills(sde, 5);
  try {
    importFit(text, all5);
    return importKnown(text, all5, sde);
  } catch (error) {
    if (!(error instanceof FitImportError)) throw error;
    // No other names help, but parts can be left out.
    if (error.code !== 'UNKNOWN_TYPE') return importKnown(text, all5, sde);
  }
  // The engine refuses names of another build than its own.
  await (names ??= gameFile(loaded, 'names.dat').then(load_names).catch((error: unknown) => {
    names = undefined;
    throw error;
  }));
  return importKnown(text, all5, sde);
}

async function start(version: string): Promise<Engine> {
  const [wasm, data] = await Promise.all([WebAssembly.compileStreaming(fetch(wasmUrl)), gameFile(version, 'sde.dat')]);
  // Before the engine, which keeps its data: a failure here must not leave it with data that the next attempt replaces.
  const sde = new Sde(data);
  return { build: initEngine({ wasm, sde }), sde, version };
}

async function gameFile(version: string, file: 'sde.dat' | 'names.dat'): Promise<Uint8Array> {
  const response = await fetch(`/daten/${version}/${file}`);
  if (!response.ok) throw new Error(`${file} of ${version} did not load: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}
