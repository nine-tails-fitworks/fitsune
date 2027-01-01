import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../../tests/fits/', import.meta.url);

/** EFT for most fits; esf where EFT cannot say it: tactical modes, overload and mutated modules. */
export function readReferenceFits(): { name: string; text: string }[] {
  return readdirSync(DIR)
    .filter((file) => /\.(eft|esf)$/.test(file))
    .sort()
    .map((file) => ({ name: file.replace(/\.\w+$/, ''), text: readFileSync(new URL(file, DIR), 'utf8') }));
}
