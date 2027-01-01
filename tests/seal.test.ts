import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { newKeys, readPublicKey, seal, unseal } from '../src/lib/server/seal.ts';

const PIECE = 64 * 1024;
const HEAD = 21 + 44;
let dir: string;
const at = (name: string) => join(dir, name);
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), 'fitsune-seal-'))));
afterEach(() => rm(dir, { recursive: true, force: true }));

test.each([0, 1, PIECE - 1, PIECE, PIECE + 1, 3 * PIECE])('%i bytes come back as they were', async (size) => {
  const { publicKey, privateKey } = newKeys();
  const content = randomBytes(size);
  await writeFile(at('plain'), content);
  await seal(at('plain'), at('sealed'), publicKey);
  const sealed = await readFile(at('sealed'));
  if (size > 1) expect(sealed.includes(content.subarray(0, 32))).toBe(false);
  await unseal(at('sealed'), at('back'), privateKey);
  expect((await readFile(at('back'))).equals(content)).toBe(true);
});

test('the same file is never sealed the same way twice', async () => {
  const { publicKey } = newKeys();
  await writeFile(at('plain'), 'x');
  await seal(at('plain'), at('a'), publicKey);
  await seal(at('plain'), at('b'), publicKey);
  expect((await readFile(at('a'))).equals(await readFile(at('b')))).toBe(false);
});

test('a wrong key and every change are refused, and nothing is left behind', async () => {
  const { publicKey, privateKey } = newKeys();
  await writeFile(at('plain'), randomBytes(2 * PIECE + 5));
  await seal(at('plain'), at('sealed'), publicKey);
  const whole = await readFile(at('sealed'));
  const step = PIECE + 16;
  const [head, one, two, last] = [whole.subarray(0, HEAD), whole.subarray(HEAD, HEAD + step), whole.subarray(HEAD + step, HEAD + 2 * step), whole.subarray(HEAD + 2 * step)];
  const flipped = (index: number) => Buffer.from(whole.map((byte, i) => (i === index ? byte ^ 1 : byte)));
  const broken = {
    'cut after a piece': Buffer.concat([head, one, two]),
    'cut in a piece': whole.subarray(0, -1),
    'only the head': head,
    'less than the head': whole.subarray(0, 30),
    'a piece missing': Buffer.concat([head, one, last]),
    'pieces swapped': Buffer.concat([head, two, one, last]),
    'something behind it': Buffer.concat([whole, Buffer.from('x')]),
    'another key in the head': flipped(HEAD - 1),
    'a bit of the content': flipped(HEAD + 7),
    'a bit of the last tag': flipped(whole.length - 1),
    'zeros': Buffer.alloc(whole.length),
  };
  for (const [name, bytes] of Object.entries(broken)) {
    await writeFile(at('broken'), bytes);
    await expect(unseal(at('broken'), at('back'), privateKey), name).rejects.toThrow(/broken/);
  }
  await expect(unseal(at('sealed'), at('back'), newKeys().privateKey)).rejects.toThrow('Der Schlüssel passt nicht');
  expect((await readdir(dir)).sort()).toEqual(['broken', 'plain', 'sealed']);
});

test('only a public key for this is taken', () => {
  const { publicKey, privateKey } = newKeys();
  expect(() => readPublicKey(` ${publicKey}\n`)).not.toThrow();
  for (const wrong of ['', 'abc', privateKey, publicKey.slice(4)]) expect(() => readPublicKey(wrong)).toThrow('BACKUP_PUBLIC_KEY');
});
