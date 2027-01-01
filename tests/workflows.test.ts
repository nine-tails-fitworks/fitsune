import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { releaseNotes } from '../tools/release-notes.ts';

const files = readdirSync('.github/workflows').map((name) => ({ name, text: readFileSync(`.github/workflows/${name}`, 'utf8') }));
/** The text of each job. */
const jobsOf = (text: string) => text.slice(text.indexOf('\njobs:\n') + 7).split(/^  (?=[\w-]+:\n)/m).slice(1);

test('no workflow has rights by itself, and only a release may write', () => {
  expect(files.map(({ name }) => name).toSorted()).toEqual(['pruefen.yml', 'release.yml']);
  for (const { name, text } of files) {
    expect(text, name).toMatch(/^permissions: \{\}$/m);
    expect(text, name).not.toMatch(/write-all|read-all|pull_request_target|workflow_run/);
    for (const job of jobsOf(text)) expect(job, name).toMatch(/^    permissions:/m);
  }
  expect(files.find(({ name }) => name === 'pruefen.yml')!.text).not.toMatch(/: write/);
});

test('every action of others is fixed to a commit, and no checkout leaves its token behind', () => {
  for (const { name, text } of files) {
    for (const [, action] of text.matchAll(/uses: (.*)$/gm)) {
      if (action !== './.github/workflows/pruefen.yml') expect(action, name).toMatch(/^actions\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    }
    expect(text.match(/persist-credentials: false/g)?.length, name).toBe(text.match(/actions\/checkout@/g)?.length);
  }
});

test('no secret but the token of the run, and nothing from outside is written into a shell line', () => {
  for (const { name, text } of files) {
    expect([...text.matchAll(/secrets[.[]\S*/g)], name).toEqual([]);
    let deep = -1;
    for (const line of text.split('\n')) {
      const indent = line.search(/\S/);
      if (indent < 0) continue;
      if (indent <= deep) deep = -1;
      const start = /^(\s*(?:- )?)run:/.exec(line);
      if (start) deep = start[1]!.length;
      if (deep >= 0) expect(line, name).not.toContain('${{');
    }
  }
});

test('a tag that has a release already ends before anything is published', () => {
  const [first, ...others] = jobsOf(files.find(({ name }) => name === 'release.yml')!.text);
  expect(first).toContain('gh release list');
  expect(first).not.toMatch(/needs:|: write/);
  for (const job of others) expect(job).toMatch(/^    needs: /m);
});

test('a release started by hand is a rehearsal: what may write asks for a tag first', () => {
  for (const job of jobsOf(files.find(({ name }) => name === 'release.yml')!.text)) {
    if (/: write/.test(job)) expect(job).toMatch(/github\.ref_type == 'tag'|"\$GITHUB_REF_TYPE" = tag/);
  }
});

test('every job ends by itself', () => {
  for (const { name, text } of files) for (const job of jobsOf(text)) if (job.includes('runs-on:')) expect(job, name).toContain('timeout-minutes:');
});

test('the notes of a release are its chapter, and a tag that does not fit makes none', () => {
  const changelog = '# Changelog\n\n## 0.2.0 (unreleased)\n\n- new\n\n## 0.1.0 (2027-01-31)\n\nFirst.\n\n- one\n\n## 0.1.0-rc.1 (2027-01-01)\n\n- test\n';
  expect(releaseNotes('v0.1.0', '0.1.0', changelog)).toBe('First.\n\n- one');
  expect(() => releaseNotes('v0.2.0', '0.2.0', changelog)).toThrow('no date');
  expect(() => releaseNotes('v0.1.0', '0.1.1', changelog)).toThrow('package.json says 0.1.1');
  expect(() => releaseNotes('v0.3.0', '0.3.0', changelog)).toThrow('no chapter');
});
