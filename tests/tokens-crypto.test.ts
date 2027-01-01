import { randomBytes } from 'node:crypto';
import { expect, test } from 'vitest';
import { decryptToken, encryptToken, seal, unseal } from '../src/lib/server/tokens.ts';

const MARA = 90000001;
const TOKEN = 'refresh-token-of-mara';
const keys = [
  { id: 'k2', key: randomBytes(32) },
  { id: 'k1', key: randomBytes(32) },
];

/** The error, which must not repeat the token or its ciphertext. */
function refusal(row: { ciphertext: Buffer; keyId: string }, characterId = MARA, known = keys): string {
  try {
    decryptToken(row, characterId, known);
  } catch (error) {
    const text = String((error as Error).stack);
    expect(text).not.toContain(TOKEN);
    // A few bytes could be in any text by chance.
    if (row.ciphertext.length > 10) expect(text).not.toMatch(new RegExp(row.ciphertext.toString('hex'), 'i'));
    return text;
  }
  throw new Error('It was decrypted');
}

test('a token comes back, encrypted with the active key', () => {
  const row = encryptToken(TOKEN, MARA, keys);
  expect(row.keyId).toBe('k2');
  expect(row.ciphertext.includes(TOKEN)).toBe(false);
  // iv, tag, and as many bytes as the token has
  expect(row.ciphertext).toHaveLength(12 + 16 + TOKEN.length);
  expect(decryptToken(row, MARA, keys.toReversed())).toBe(TOKEN);
});

test('the same token encrypts differently each time', () => {
  const [a, b] = [encryptToken(TOKEN, MARA, keys), encryptToken(TOKEN, MARA, keys)];
  expect(a.ciphertext.subarray(0, 12)).not.toEqual(b.ciphertext.subarray(0, 12));
  expect(a.ciphertext.subarray(28)).not.toEqual(b.ciphertext.subarray(28));
});

test('a ciphertext moved to another character does not decrypt', () => {
  refusal(encryptToken(TOKEN, MARA, keys), MARA + 1);
});

test('a ciphertext under another key id does not decrypt, even with the same key', () => {
  const row = encryptToken(TOKEN, MARA, keys);
  refusal({ ...row, keyId: 'copy' }, MARA, [{ id: 'copy', key: keys[0]!.key }]);
});

test('a changed byte does not decrypt', () => {
  const row = encryptToken(TOKEN, MARA, keys);
  for (let i = 0; i < row.ciphertext.length; i++) {
    const ciphertext = Buffer.from(row.ciphertext);
    ciphertext[i]! ^= 1;
    refusal({ ...row, ciphertext });
  }
});

test('a shortened ciphertext does not decrypt', () => {
  const row = encryptToken(TOKEN, MARA, keys);
  for (const length of [1, 11, 12, 20, 28, 30]) refusal({ ...row, ciphertext: row.ciphertext.subarray(0, length) });
});

test('an unknown key id is named', () => {
  expect(refusal(encryptToken(TOKEN, MARA, keys), MARA, [keys[1]!])).toContain('k2');
});

/** Written by the code before `seal` was made of it. */
test('a token that was stored before is still readable', () => {
  const key = Buffer.alloc(32, 7);
  const ciphertext = Buffer.from('a863c6749c17954f9c2df99e2b92467ffe3385dadc8d07ae8562a7864b647659c4d2bf1d3105c2459c', 'hex');
  expect(decryptToken({ ciphertext, keyId: 'k1' }, MARA, [{ id: 'k1', key }])).toBe('stored-before');
});

test('what is sealed for one row, key id or purpose opens for no other', () => {
  const context = (account: string) => (keyId: string) => `fitsune:ai:${keyId}:${account}`;
  const row = seal('sk-ant-own', context('a'), keys);
  expect(row.keyId).toBe('k2');
  expect(row.ciphertext.includes('sk-ant-own')).toBe(false);
  expect(unseal(row, context('a'), keys.toReversed())).toBe('sk-ant-own');
  const refused = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      return String((error as Error).stack);
    }
    throw new Error('It was opened');
  };
  expect(refused(() => unseal(row, context('b'), keys))).not.toContain('sk-ant-own');
  refused(() => unseal({ ...row, keyId: 'copy' }, context('a'), [{ id: 'copy', key: keys[0]!.key }]));
  refused(() => decryptToken(row, MARA, keys));
  refused(() => unseal(encryptToken(TOKEN, MARA, keys), context('a'), keys));
});
