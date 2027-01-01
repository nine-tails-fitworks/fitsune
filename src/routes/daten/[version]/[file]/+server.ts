import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { text, type RequestHandler } from '@sveltejs/kit';
import { texts } from '../../../../lib/i18n.ts';
import { getConfig } from '../../../../lib/server/config.ts';
import { requireTake } from '../../../../lib/server/limits.ts';
import { readSdeState } from '../../../../worker/sde-update.ts';

const TEXTS = texts({ de: { gone: 'Diese Spieldaten gibt es nicht.' }, en: { gone: 'This game data does not exist.' } });
const FILES = ['sde.dat', 'names.dat'];
const VERSIONS_IN_MEMORY = 2;
const PART_BYTES = 65_536;
// A page needs one or two files, and several people can share an address.
const DOWNLOADS = { name: 'game data', max: 120, windowMs: 600_000 };
const [brotli, zip] = [promisify(brotliCompress), promisify(gzip)];
/** The first one a client takes is used. The best quality of Brotli would keep a core busy for 20 s, this one needs 1 s. */
const ENCODINGS = {
  br: (content: Buffer) => brotli(content, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }),
  gzip: (content: Buffer) => zip(content),
};
type Encoding = keyof typeof ENCODINGS;
/** Compressed files by version, encoding and name. */
const packed = new Map<string, Promise<Buffer>>();

/** Public: the hook reads no session for this route. */
export const GET: RequestHandler = async (event) => {
  // Only a refusal sets headers here.
  const setHeaders = (headers: Record<string, string>) => event.setHeaders({ ...headers, 'cache-control': 'no-store' });
  requireTake(DOWNLOADS, event.getClientAddress(), { setHeaders }, 'Downloads');
  const { version = '', file = '' } = event.params;
  const { dataDir } = getConfig();
  const state = await readSdeState(dataDir);
  const versions = state ? [state.current, ...state.previous] : [];
  const inMemory = versions.slice(0, VERSIONS_IN_MEMORY);
  for (const key of packed.keys()) if (!inMemory.includes(key.split('/')[0]!)) packed.delete(key);

  // Compared before it becomes part of a path. The version can still come with the next update.
  if (!FILES.includes(file) || !versions.includes(version)) {
    return text(TEXTS.gone, { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  const path = join(dataDir, 'sde', version, file);
  const headers = {
    'content-type': 'application/octet-stream',
    'cache-control': 'public, max-age=31536000, immutable',
    vary: 'accept-encoding',
  };
  const accepted = event.request.headers.get('accept-encoding');
  const encoding = (Object.keys(ENCODINGS) as Encoding[]).find((encoding) => takes(encoding, accepted));
  if (inMemory.includes(version) && encoding) {
    const bytes = await pack(`${version}/${encoding}/${file}`, path, encoding);
    return new Response(inParts(bytes), {
      headers: { ...headers, 'content-encoding': encoding, 'content-length': String(bytes.length) },
    });
  }
  // Opened first, so that a missing file is an error and not half an answer.
  const plain = (await open(path)).createReadStream();
  return new Response(Readable.toWeb(plain) as ReadableStream, { headers });
};

function pack(key: string, path: string, encoding: Encoding): Promise<Buffer> {
  let bytes = packed.get(key);
  if (!bytes) {
    bytes = readFile(path).then(ENCODINGS[encoding]);
    packed.set(key, bytes);
    bytes.catch(() => packed.delete(key));
  }
  return bytes;
}

/** Views of the same memory, each made when it is asked for. A copy per answer would let slow clients fill the memory. */
function inParts(bytes: Buffer): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      controller.enqueue(bytes.subarray(sent, sent + PART_BYTES));
      sent += PART_BYTES;
      if (sent >= bytes.length) controller.close();
    },
  });
}

/** Whether the encoding is in the list and not refused with a weight of 0. */
function takes(encoding: Encoding, accepted: string | null): boolean {
  const wanted = new RegExp(`^\\s*${encoding}\\s*(;\\s*q=(1|0\\.\\d*[1-9]).*)?$`, 'i');
  return !!accepted?.split(',').some((part) => wanted.test(part));
}
