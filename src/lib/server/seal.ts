// Backups for a place somebody else can read. The server only has the public key: what it has sealed it cannot open again.
// The file: a line with MAGIC, the length of a public key made for this file, that key, then pieces of AES-256-GCM.
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, type KeyObject } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';

const MAGIC = Buffer.from('fitsune-versiegelt-1\n');
/** An X25519 key as DER always has this length. */
const KEY_BYTES = 44;
const PIECE = 64 * 1024;
const TAG = 16;

/** Whether a file looks like a sealed one. Only the private key can say whether it is whole. */
export const isSealed = (bytes: Buffer): boolean => bytes.length >= MAGIC.length + KEY_BYTES + TAG && bytes.subarray(0, MAGIC.length).equals(MAGIC);

export function newKeys(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return { publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() };
}

export function readPublicKey(text: string): KeyObject {
  const bytes = Buffer.from(text.trim(), 'base64');
  try {
    const key = createPublicKey({ key: bytes, format: 'der', type: 'spki' });
    if (key.asymmetricKeyType === 'x25519' && bytes.length === KEY_BYTES) return key;
  } catch {
    // Said below.
  }
  throw new Error('BACKUP_PUBLIC_KEY ist kein Schlüssel für Sicherungen.');
}

const derive = (own: KeyObject, other: KeyObject, inFile: Buffer, recipient: Buffer) =>
  Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey: own, publicKey: other }), Buffer.concat([inFile, recipient]), MAGIC, 32));

/** Which piece it is, and whether it is the last one: so none can be left out, moved or cut off. The key is used for one file only. */
function nonce(index: number, isLast: boolean): Buffer {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt32BE(index, 7);
  bytes[11] = isLast ? 1 : 0;
  return bytes;
}

/** The file in pieces of this size, each with whether it is the last. An empty rest is one piece, too. */
async function* pieces(path: string, start: number, size: number): AsyncGenerator<[Buffer, boolean]> {
  let rest = Buffer.alloc(0);
  for await (const chunk of createReadStream(path, { start }) as AsyncIterable<Buffer>) {
    rest = Buffer.concat([rest, chunk]);
    while (rest.length > size) {
      yield [rest.subarray(0, size), false];
      rest = rest.subarray(size);
    }
  }
  yield [rest, true];
}

/** Writes under another name first, so that a file with its own name is always whole. */
async function write(path: string, parts: AsyncIterable<Buffer>): Promise<void> {
  const temporary = `${path}.tmp`;
  await rm(temporary, { force: true });
  try {
    const file = await open(temporary, 'wx', 0o600);
    try {
      for await (const part of parts) await file.writeFile(part);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export async function seal(from: string, to: string, publicKey: string): Promise<void> {
  const recipient = readPublicKey(publicKey);
  const once = generateKeyPairSync('x25519');
  const inFile = once.publicKey.export({ format: 'der', type: 'spki' });
  const key = derive(once.privateKey, recipient, inFile, recipient.export({ format: 'der', type: 'spki' }));
  await write(to, (async function* () {
    yield Buffer.concat([MAGIC, inFile]);
    let index = 0;
    for await (const [piece, isLast] of pieces(from, 0, PIECE)) {
      const cipher = createCipheriv('aes-256-gcm', key, nonce(index++, isLast), { authTagLength: TAG });
      yield Buffer.concat([cipher.update(piece), cipher.final(), cipher.getAuthTag()]);
    }
  })());
}

/** Throws when the key is another one or anything in the file has changed, and leaves nothing behind then. */
export async function unseal(from: string, to: string, privateKey: string): Promise<void> {
  const own = createPrivateKey(privateKey);
  const recipient = createPublicKey(own).export({ format: 'der', type: 'spki' });
  const file = await open(from);
  const head = Buffer.alloc(MAGIC.length + KEY_BYTES);
  try {
    await file.read(head, 0, head.length, 0);
  } finally {
    await file.close();
  }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error(`${from} ist keine versiegelte Sicherung von Fitsune.`);
  const inFile = head.subarray(MAGIC.length);
  await write(to, (async function* () {
    try {
      const key = derive(own, createPublicKey({ key: inFile, format: 'der', type: 'spki' }), inFile, recipient);
      let index = 0;
      for await (const [piece, isLast] of pieces(from, head.length, PIECE + TAG)) {
        const decipher = createDecipheriv('aes-256-gcm', key, nonce(index++, isLast), { authTagLength: TAG });
        decipher.setAuthTag(piece.subarray(-TAG));
        yield Buffer.concat([decipher.update(piece.subarray(0, -TAG)), decipher.final()]);
      }
    } catch (cause) {
      throw new Error(`${from} lässt sich nicht öffnen: Der Schlüssel passt nicht, oder die Datei ist beschädigt.`, { cause });
    }
  })());
}
