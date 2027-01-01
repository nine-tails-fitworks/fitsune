/**
 * The only way to the servers of others. Stays on the host of `base`, follows no redirect and reads the whole answer within
 * the limits. Errors name the host and the kind of failure, never the path or a header: both can carry secrets.
 */
export async function request(
  base: URL,
  path: string,
  init: RequestInit & { timeoutMs?: number; maxBytes?: number } = {},
): Promise<Response> {
  const { timeoutMs = 10_000, maxBytes = 1024 * 1024, signal, ...rest } = init;
  const url = URL.canParse(path, base) ? new URL(path, base) : null;
  if (url?.origin !== base.origin) throw new Error(`Refused a request to another host than ${base.host}`);
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const limit = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const response = await fetch(url, { ...rest, redirect: 'error', signal: limit });
    const { status, statusText, headers } = response;
    // Some statuses, such as 304, must not have a body.
    if (!response.body) return new Response(null, { status, statusText, headers });
    return new Response(new Uint8Array(await readBody(response.body, maxBytes, limit)), { status, statusText, headers });
  } catch (error) {
    const { name, cause } = error as Error & { cause?: { code?: string } };
    const code = cause?.code ?? name;
    throw new Error(`The request to ${base.host} failed: ${code}`, { cause: { code } });
  }
}

/** How long a 429 asks to wait, between a minute and a day. */
export function retryAfterMs(response: Response): number {
  // Seconds or a date. Without a time zone Date.parse would take the one of this computer.
  const after = response.headers.get('retry-after') ?? '';
  const date = Date.parse(/(GMT|UTC|Z|[+-]\d{2}:?\d{2})$/i.test(after) ? after : `${after}Z`);
  return Math.min(Math.max(Number(after) * 1000 || date - Date.now() || 0, 60_000), 24 * 3_600_000);
}

/**
 * Reads a whole body within the size limit, until `signal` aborts. The signal is tied to the reading itself, because
 * Node can lose the link between the signal of a fetch and a body that is being read, and then neither a time limit
 * nor a stop would end it.
 */
export async function readBody(body: ReadableStream<Uint8Array>, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>(), { signal })) {
    size += chunk.length;
    if (size > maxBytes) throw new Error(`The answer is larger than ${maxBytes} bytes`, { cause: { code: 'ANSWER_TOO_LARGE' } });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
