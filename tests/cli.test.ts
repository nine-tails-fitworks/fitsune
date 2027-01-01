import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

function run(args: string[], input = '', env = process.env): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['tools/fit.ts', ...args], { env });
    let [stdout, stderr] = ['', ''];
    child.stdout.setEncoding('utf8').on('data', (text: string) => void (stdout += text));
    child.stderr.setEncoding('utf8').on('data', (text: string) => void (stderr += text));
    child.on('error', reject).on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}
const VEXOR = 'tests/fits/medium-drones-vexor.eft';

test.concurrent('prints the core numbers', async () => {
  const { stdout, stderr, code } = await run([VEXOR]);
  expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
  for (const label of ['Vexor', 'DPS', 'EHP', 'Rep', 'Cap', 'CPU', 'Powergrid', 'Datenstand']) expect(stdout).toContain(label);
  expect(stdout).not.toMatch(/NaN|undefined|Infinity/);
});

test.concurrent('reads a fit from standard input', async () => {
  const { stdout, code } = await run(['-'], '[Rifter, Pipe]');
  expect(code).toBe(0);
  expect(stdout).toContain('Pipe');
});

test.concurrent('--json gives the statistics as JSON', async () => {
  const { stdout } = await run([VEXOR, '--json']);
  expect(JSON.parse(stdout).dps.total).toBeGreaterThan(300);
});

test.concurrent('--skills changes the pilot and names missing skills', async () => {
  const { stdout } = await run([VEXOR, '--skills', '0']);
  expect(stdout).toContain('Fehlende Skills');
  expect(stdout).toContain('Drones');
});

test.concurrent('--target prints the best range and says it is a snapshot', async () => {
  const { stdout } = await run(['tests/fits/laser-short-omen.eft', '--target', 'cruiserAb']);
  expect(stdout).toContain('Kreuzer mit Afterburner');
  expect(stdout).toMatch(/beste Entfernung/i);
  expect(stdout).toContain('Momentaufnahme');
});

test.concurrent.each<[string, string[], string, string]>([
  ['an unknown item', ['-'], '[Rifter, X]\nFlux Capacitor 9000', 'Flux Capacitor 9000'],
  ['text that is no fit', ['-'], 'hello', 'kein Fit'],
  ['empty input', ['-'], '', 'leer'],
  ['a missing file', ['nope.eft'], '', 'nope.eft'],
  ['an unknown target', [VEXOR, '--target', 'moon'], '', 'frigateAb'],
  ['an inherited property as target', [VEXOR, '--target', 'toString'], '', 'frigateAb'],
  ['a wrong skill level', [VEXOR, '--skills', '7'], '', '0 bis 5'],
])('%s gives one line and exit code 1', async (_, args, input, message) => {
  const { code, stdout, stderr } = await run(args, input);
  expect(code).toBe(1);
  expect(stdout).toBe('');
  expect(stderr).toContain(message);
  expect(stderr.trim().split('\n')).toHaveLength(1);
});

test.concurrent('control characters in a fit never reach the terminal', async () => {
  const name = await run(['-'], '[Rifter, a\u001b]0;owned\u0007b]');
  expect(name.code).toBe(0);
  const item = await run(['-'], '[Rifter, X]\nFlux\u001b[2JCapacitor');
  expect(item.code).toBe(1);
  for (const text of [name.stdout, item.stderr]) expect(text).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
});

test('reads the game data from DATA_DIR, like the update writes it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fitsune-cli-'));
  try {
    mkdirSync(join(dir, 'sde'));
    writeFileSync(join(dir, 'sde/state.json'), JSON.stringify({ current: '14.9.9', previous: [], skip: null }));
    const { code, stderr } = await run([VEXOR], '', { ...process.env, DATA_DIR: dir });
    expect(code).toBe(1);
    expect(stderr).toContain('14.9.9');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
