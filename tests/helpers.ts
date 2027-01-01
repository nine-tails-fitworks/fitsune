import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { expect } from 'vitest';

export const RIFTER = `[Rifter, Example]
Damage Control I
200mm Steel Plates I

1MN Afterburner I

200mm AutoCannon I, Republic Fleet EMP S
200mm AutoCannon I, Republic Fleet EMP S

Hobgoblin I x2`;

/** The same as the server stores it. */
export const RIFTER_ESF = '%esf/1\nRifter "Example"\n\n2x 200mm AutoCannon I :Republic Fleet EMP S\n\n1MN Afterburner I\n\nDamage Control I\n200mm Steel Plates I\n\n2x Hobgoblin I @bay\n';
/** Without the drones, for which it has no bay: who has the skills can fly it. */
export const FLYABLE = RIFTER.replace('\n\nHobgoblin I x2', '');

export function expectWithin(actual: number, expected: number, percent: number): void {
  const off = (Math.abs(actual - expected) / Math.abs(expected)) * 100;
  expect(off, `${actual} is ${off.toFixed(2)} % away from ${expected}`).toBeLessThanOrEqual(percent);
}

/** Every number inside an object, at any depth. */
export function allNumbers(value: unknown): number[] {
  if (typeof value === 'number') return [value];
  if (value === null || typeof value !== 'object') return [];
  return Object.values(value).flatMap(allNumbers);
}

/** A package like the one of the registry, with these files in dist. */
export function pack(files: Record<string, string>): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'fitsune-pack-'));
  mkdirSync(join(dir, 'package/dist'), { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, 'package/dist', name), content);
  const tar = spawnSync('tar', ['-cf', '-', 'package'], { cwd: dir });
  rmSync(dir, { recursive: true, force: true });
  return gzipSync(tar.stdout);
}

/**
 * An HTTP server whose answer never ends: a byte every 100 ms. Meanwhile garbage is collected, because that is how
 * Node can lose the link between the signal of a fetch and the body that is being read.
 */
export async function dripServer() {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;
  const state = { requested: false, closed: false };
  const server = createServer((_, response) => {
    state.requested = true;
    response.writeHead(200);
    response.write('x');
    const timers = [setInterval(() => response.write('x'), 100), setInterval(collect, 100)];
    response.on('close', () => {
      state.closed = true;
      timers.forEach(clearInterval);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`),
    state,
    stop() {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** The result, or 'still reading' when there is none after 5 seconds. */
export const within5s = <T>(promise: Promise<T>) => Promise.race([promise, sleep(5_000, 'still reading', { ref: false })]);

/** What the HTML of a page gives for a label, without tags and the comments of Svelte. */
export const shownValue = (html: string, label: string) =>
  new RegExp(`<dt[^>]*>${label}(?:<!--.*?-->)*</dt>\\s*<dd[^>]*>(.*?)</dd>`, 's').exec(html)![1]!.replaceAll(/<.*?>/gs, '').trim();
