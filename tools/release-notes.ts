// Prints the notes of a release from CHANGELOG.md, or says why there is none to make: node tools/release-notes.ts v0.1.0
import { readFileSync } from 'node:fs';

/** `tag` is a v and the version of package.json, and the changelog has a dated chapter for it. */
export function releaseNotes(tag: string, version: string, changelog: string): string {
  if (tag !== `v${version}`) throw new Error(`The tag is ${tag}, but package.json says ${version}.`);
  const chapter = changelog.split(/^## /m).find((part) => part.split(/[ \n]/, 1)[0] === version);
  if (!chapter) throw new Error(`CHANGELOG.md has no chapter for ${version}.`);
  const [title = '', ...lines] = chapter.split('\n');
  if (!/\(\d{4}-\d\d-\d\d\)$/.test(title)) throw new Error(`CHANGELOG.md has no date for ${version}. The heading has to be: ## ${version} (2027-01-31)`);
  return lines.join('\n').trim();
}

if (import.meta.main) {
  try {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    console.log(releaseNotes(process.argv[2] ?? '', version, readFileSync('CHANGELOG.md', 'utf8')));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
