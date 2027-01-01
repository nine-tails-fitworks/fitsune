import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { getSso } from '../../src/lib/server/auth/sso.ts';
import { GROUPS } from '../../src/lib/server/scopes.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { answerEve } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const SKILLS = 'GET /characters/{id}/skills';
const IMPLANTS = 'GET /characters/{id}/implants';

let eve: FakeEve;
const tokens = new Map<number, string>();
let client: typeof import('../../src/lib/server/esi.ts');

beforeAll(async () => {
  eve = await startFakeEve();
  for (const [name, value] of Object.entries({
    ORIGIN: 'http://127.0.0.1:1',
    DATABASE_URL: 'postgres://127.0.0.1:1/test',
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 1).toString('base64')}`,
    EVE_SSO_URL: eve.url,
    EVE_ESI_URL: eve.url,
  })) vi.stubEnv(name, value);
  for (const id of [MARA, ALPHA]) {
    const callback = await answerEve((await getSso().authorizeUrl('state', [...GROUPS.skills.scopes])).href, id);
    tokens.set(id, (await getSso().exchangeCode(new URL(callback).searchParams.get('code')!)).accessToken);
  }
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await eve?.stop();
});
beforeEach(async () => {
  // A fresh copy has no pauses.
  vi.resetModules();
  client = await import('../../src/lib/server/esi.ts');
  eve.requests.length = 0;
  for (const name of Object.keys(eve.esiHeaders)) delete eve.esiHeaders[name];
});
afterEach(() => vi.useRealTimers());

const schema = z.array(z.number());
const auth = (characterId = MARA) => ({ token: tokens.get(characterId)!, characterId, accountId: `account of ${characterId}`, granted: async () => {} });
const implants = (characterId = MARA, cached?: { etag: string }, group = 'char-detail') =>
  client.esi({ path: `/characters/${characterId}/implants`, schema, group }, auth(characterId), cached);
const skills = (characterId = MARA, group = 'char-detail') =>
  client.esi({ path: `/characters/${characterId}/skills`, schema: z.object({ total_sp: z.number() }), group }, auth(characterId));
const inSeconds = (date: Date | undefined) => (date!.getTime() - Date.now()) / 1000;
const failure = (work: Promise<unknown>) =>
  work.then(
    () => expect.fail('should fail'),
    (error: import('../../src/lib/server/esi.ts').EsiError) => error,
  );
/** Moves only the clock. */
const later = (seconds: number) => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + seconds * 1000 });

test('sends the compatibility date and a user agent with contact', async () => {
  await implants();
  const [{ headers }] = eve.requests as [(typeof eve.requests)[number]];
  expect(headers['x-compatibility-date']).toBe('2026-11-19');
  expect(headers['user-agent']).toBe('Fitsune/0.1 (test@fitsune.invalid)');
  expect(headers.authorization).toBe(`Bearer ${tokens.get(MARA)}`);
});

test('static data of the universe come from the last version of ESI that has them', async () => {
  const station = client.esi({ path: '/universe/stations/60003760', schema: z.object({ name: z.string() }), group: 'universe' }, { visitor: 'a', signedIn: true });
  expect(await station).toMatchObject({ status: 'fresh', data: { name: expect.stringContaining('Jita') } });
  expect(eve.requests.at(-1)!.headers['x-compatibility-date']).toBe('2026-08-18');
});

test('uses the ETag and keeps the data on 304', async () => {
  const first = await skills();
  expect(first).toMatchObject({ status: 'fresh', data: { total_sp: 20000 }, etag: expect.stringMatching(/^"/) });
  const one = await implants();
  const again = await implants(MARA, { etag: (one as { etag: string }).etag });
  expect(eve.requests.at(-1)!.headers['if-none-match']).toBe((one as { etag: string }).etag);
  expect(again.status).toBe('unchanged');
  expect(again).not.toHaveProperty('data');
  expect(inSeconds(again.expiresAt)).toBeGreaterThan(100);
});

test('a missing or absurd Expires gives a short or capped life', async () => {
  for (const [value, min, max] of [
    ['nonsense', 50, 60],
    ['Thu, 01 Jan 1970 00:00:00 GMT', 50, 60],
    ['Fri, 01 Jan 2100 00:00:00 GMT', 86_000, 86_400],
  ] as const) {
    eve.esiHeaders.expires = value;
    const seconds = inSeconds((await implants()).expiresAt);
    expect(seconds).toBeGreaterThan(min);
    expect(seconds).toBeLessThanOrEqual(max);
  }
});

test('a 429 pauses this group and character until Retry-After', async () => {
  const repair = eve.fail(IMPLANTS, 429, { 'retry-after': '30' });
  const first = await failure(implants());
  expect(first.code).toBe('PAUSED');
  expect(inSeconds(first.retryAt)).toBeGreaterThan(25);
  expect(inSeconds(first.retryAt)).toBeLessThanOrEqual(30);
  repair();
  expect((await failure(implants())).code).toBe('PAUSED');
  expect(eve.requests).toHaveLength(1);
  // Others are not held up.
  await implants(ALPHA);
  await implants(MARA, undefined, 'fitting');
  later(31);
  await implants();
});

test.each([undefined, 'soon', '-5', '999999999'])('a 429 with Retry-After %s pauses for a sensible time', async (value) => {
  const repair = eve.fail(IMPLANTS, 429, value === undefined ? {} : { 'retry-after': value });
  const seconds = inSeconds((await failure(implants())).retryAt);
  repair();
  expect(seconds).toBeGreaterThan(50);
  expect(seconds).toBeLessThanOrEqual(900);
});

test('a 420 pauses every ESI call until X-ESI-Error-Limit-Reset', async () => {
  const repair = eve.fail(IMPLANTS, 420, { 'x-esi-error-limit-reset': '20' });
  expect((await failure(implants())).code).toBe('PAUSED');
  repair();
  const other = await failure(skills(ALPHA, 'fitting'));
  expect(other.code).toBe('PAUSED');
  expect(inSeconds(other.retryAt)).toBeLessThanOrEqual(20);
  expect(eve.requests).toHaveLength(1);
  later(21);
  await skills(ALPHA, 'fitting');
});

/** Both calls are on their way at once, and the answer to the implants arrives after `first` has been handled. */
async function overtaking(first: () => Promise<unknown>, second: () => Promise<unknown>): Promise<void> {
  const real = globalThis.fetch;
  let arrive!: () => void;
  const gate = new Promise<void>((resolve) => (arrive = resolve));
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = await real(input, init);
    if (String(input).endsWith('/implants')) await gate;
    return response;
  });
  try {
    const late = second().catch(() => {});
    await first().catch(() => {});
    arrive();
    await late;
  } finally {
    spy.mockRestore();
  }
}

test.each(['a low remaining limit', 'a second 429'])('%s never shortens the pause of a 429', async (short) => {
  const repairs = [eve.fail(SKILLS, 429, { 'retry-after': '600' })];
  if (short === 'a second 429') repairs.push(eve.fail(IMPLANTS, 429, { 'retry-after': '30' }));
  else eve.esiHeaders['x-ratelimit-remaining'] = '1';
  await overtaking(skills, implants);
  repairs.forEach((repair) => repair());
  expect(eve.requests).toHaveLength(2);
  expect(inSeconds((await failure(implants())).retryAt)).toBeGreaterThan(590);
});

test('a second 420 never shortens the pause of the first', async () => {
  const repairs = [
    eve.fail(SKILLS, 420, { 'x-esi-error-limit-reset': '600' }),
    eve.fail(IMPLANTS, 420, { 'x-esi-error-limit-reset': '20' }),
  ];
  await overtaking(skills, implants);
  repairs.forEach((repair) => repair());
  expect(eve.requests).toHaveLength(2);
  expect(inSeconds((await failure(implants(ALPHA, undefined, 'fitting'))).retryAt)).toBeGreaterThan(590);
});

test('less than a tenth of the rate limit left pauses the group for a minute', async () => {
  eve.esiHeaders['x-ratelimit-remaining'] = '60';
  await implants();
  await implants();
  eve.esiHeaders['x-ratelimit-remaining'] = '59';
  await implants();
  const error = await failure(implants());
  expect(error.code).toBe('PAUSED');
  expect(inSeconds(error.retryAt)).toBeLessThanOrEqual(60);
  expect(eve.requests).toHaveLength(3);
  later(61);
  await implants();
});

test('an answer over 5 MB is cut off', async () => {
  const mara = eve.characters.find((c) => c.id === MARA)!;
  mara.implants = Array<number>(700_000).fill(1_000_000);
  try {
    expect((await failure(implants())).code).toBe('UNAVAILABLE');
    later(61);
    // Larger than the default of request().
    mara.implants = Array<number>(200_000).fill(1_000_000);
    await implants();
  } finally {
    mara.implants = [];
  }
});

test.each([
  [401, 'FORBIDDEN'],
  [403, 'FORBIDDEN'],
  [400, 'REJECTED'],
  [404, 'REJECTED'],
  [500, 'UNAVAILABLE'],
  [503, 'UNAVAILABLE'],
  [200, 'UNEXPECTED_ANSWER'],
  [304, 'UNEXPECTED_ANSWER'],
])('status %i is %s, without token, path or body in the error', async (status, code) => {
  const repair = eve.fail(IMPLANTS, status);
  const error = await failure(implants());
  repair();
  expect(error).toMatchObject({ name: 'EsiError', code });
  const text = `${error.message} ${error.stack} ${JSON.stringify(error)} ${String(error.cause)}`;
  for (const secret of [tokens.get(MARA)!, String(MARA), 'Broken']) expect(text).not.toContain(secret);
});

test('no answer in time is UNAVAILABLE', async () => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(200));
  const repair = eve.fail(IMPLANTS, 0);
  try {
    expect((await failure(implants())).code).toBe('UNAVAILABLE');
  } finally {
    repair();
    spy.mockRestore();
  }
});

test('a POST sends the body as JSON', async () => {
  const callback = await answerEve((await getSso().authorizeUrl('state', [...GROUPS.fitsWrite.scopes])).href, ALPHA);
  const { accessToken } = await getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
  const body = { name: 'x', description: '', ship_type_id: 587, items: [] };
  const answer = await client.esi(
    { method: 'POST', path: `/characters/${ALPHA}/fittings`, schema: z.object({ fitting_id: z.number() }), body, group: 'fitting' },
    { ...auth(ALPHA), token: accessToken },
  );
  expect(answer).toMatchObject({ status: 'fresh', data: { fitting_id: 1 } });
  expect(eve.requests.at(-1)).toMatchObject({ body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
});

test.each([
  [401, 'FORBIDDEN'],
  [403, 'FORBIDDEN'],
  [404, 'REJECTED'],
  [503, 'UNAVAILABLE'],
  [200, 'UNEXPECTED_ANSWER'],
])('after status %i the same request rests for a minute and keeps its reason', async (status, code) => {
  const repair = eve.fail(IMPLANTS, status);
  for (let i = 0; i < 50; i++) expect((await failure(implants())).code).toBe(code);
  repair();
  expect((await failure(implants())).code).toBe(code);
  expect(eve.requests).toHaveLength(1);
  // Another request and another character are not held up.
  await skills();
  await implants(ALPHA);
  later(61);
  await implants();
});

test('a new token is tried at once after a failure', async () => {
  const repair = eve.fail(IMPLANTS, 403);
  await failure(implants());
  repair();
  const old = tokens.get(MARA)!;
  const callback = await answerEve((await getSso().authorizeUrl('state', [...GROUPS.skills.scopes])).href, MARA);
  tokens.set(MARA, (await getSso().exchangeCode(new URL(callback).searchParams.get('code')!)).accessToken);
  expect(tokens.get(MARA)).not.toBe(old);
  await implants();
});

test('a pause EVE asked for wins over the rest after a failure only when it is longer', async () => {
  for (const [reset, code] of [['20', 'FORBIDDEN'], ['600', 'PAUSED']] as const) {
    vi.resetModules();
    client = await import('../../src/lib/server/esi.ts');
    const repairs = [eve.fail(IMPLANTS, 403), eve.fail(SKILLS, 420, { 'x-esi-error-limit-reset': reset })];
    await failure(implants());
    await failure(skills());
    repairs.forEach((repair) => repair());
    expect((await failure(implants())).code, reset).toBe(code);
  }
});

test('few errors left pause every ESI call until the count starts again, whatever the answer was', async () => {
  const limit = (remain: string) => Object.assign(eve.esiHeaders, { 'x-esi-error-limit-remain': remain, 'x-esi-error-limit-reset': '40' });
  limit('21');
  await skills();
  limit('20');
  await skills();
  const other = await failure(implants(ALPHA, undefined, 'fitting'));
  expect(other.code).toBe('PAUSED');
  expect(inSeconds(other.retryAt)).toBeGreaterThan(38);
  expect(inSeconds(other.retryAt)).toBeLessThanOrEqual(40);
  expect(eve.requests).toHaveLength(2);
  later(41);
  limit('99');
  await implants(ALPHA, undefined, 'fitting');
});

test.each([true, false])('while ESI is down, all accounts together stay below its limit of errors, also with calls at the same time (it names the rest: %s)', async (named) => {
  // Like ESI: counts down for the whole server, and the answers overtake each other.
  let [errors, running, most] = [0, 0, 0];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    most = Math.max(most, ++running);
    const remain = 100 - ++errors;
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 20));
    running--;
    return new Response('{}', { status: 503, headers: named ? { 'x-esi-error-limit-remain': String(remain), 'x-esi-error-limit-reset': '40' } : {} });
  });
  try {
    const work = Array.from({ length: 12 }, (_, account) =>
      Array.from({ length: 20 }, (_, i) =>
        failure(client.esi({ path: `/characters/${account * 100 + i}/skills`, schema, group: 'g' }, { token: 't', characterId: account * 100 + i, accountId: `a${account}`, granted: async () => {} })),
      ),
    );
    const codes = (await Promise.all(work.flat())).map(({ code }) => code);
    expect(new Set(codes)).toEqual(new Set(['UNAVAILABLE', 'PAUSED']));
  } finally {
    vi.restoreAllMocks();
  }
  expect(errors).toBeGreaterThanOrEqual(80);
  expect(errors).toBeLessThan(100);
  expect(most).toBeLessThanOrEqual(20);
});

test('calls without any answer count as errors, too', async () => {
  const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('refused'));
  try {
    for (let i = 0; i < 80; i++) await failure(client.esi({ path: `/${i}`, schema, group: 'g' }, { ...auth(), characterId: i, accountId: `a${i}` }));
  } finally {
    spy.mockRestore();
  }
  const error = await failure(implants(ALPHA));
  expect(error.code).toBe('PAUSED');
  expect(inSeconds(error.retryAt)).toBeGreaterThan(50);
  later(61);
  await implants(ALPHA);
});

test('a call that finds no place in time was not sent, and leaves nothing behind', async () => {
  const real = globalThis.fetch;
  let sent = 0;
  const { promise, resolve: free } = Promise.withResolvers<void>();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    sent++;
    await promise;
    return real(input, init);
  });
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout(ms === 10_000 && sent >= 20 ? 50 : ms));
  try {
    const held = Array.from({ length: 20 }, (_, i) =>
      client.esi({ path: `/characters/${MARA}/implants`, schema, group: 'g' }, { ...auth(), accountId: `a${i}` }).catch(() => null));
    await vi.waitFor(() => expect(sent).toBe(20));
    const late = await failure(implants(ALPHA));
    expect(late.code).toBe('BUSY');
    expect(sent).toBe(20);
    free();
    await Promise.all(held);
  } finally {
    spy.mockRestore();
    vi.restoreAllMocks();
  }
  // It did not leave a failure behind.
  await implants(ALPHA);
});

test('an account gets 30 calls a minute, and only its own are counted', async () => {
  for (let i = 0; i < 30; i++) await implants();
  expect((await failure(implants())).code).toBe('TOO_MANY_CALLS');
  expect((await failure(skills())).code).toBe('TOO_MANY_CALLS');
  expect(eve.requests).toHaveLength(30);
  await implants(ALPHA);
  later(61);
  await implants();
});

const ORDERS = 'GET /markets/{id}/orders';
/** A call without a token, for one type of the market. */
const orders = (type = 1, visitor = '192.0.2.1', signedIn = false) =>
  client.esi({ path: `/markets/10000002/orders?order_type=sell&type_id=${type}&page=1`, schema: z.array(z.object({ price: z.number() })), group: 'market-order' }, { visitor, signedIn });

test('a public call has no token, and says how many pages there are', async () => {
  eve.orders.set('10000002 1', Array.from({ length: 1001 }, () => ({ price: 1, volume_remain: 1, location_id: 1 })));
  expect(await orders()).toMatchObject({ status: 'fresh', pages: 2 });
  expect(await orders(2)).toMatchObject({ status: 'fresh', pages: 1 });
  const [{ headers }] = eve.requests as [(typeof eve.requests)[number]];
  expect(headers).not.toHaveProperty('authorization');
  expect(headers['x-compatibility-date']).toBe('2026-11-19');
  // ESI does not say it for every route.
  expect(await implants()).toMatchObject({ pages: null });
});

test('a call with a token cannot forget to check the permission', () => {
  const { granted: _, ...without } = auth();
  // @ts-expect-error `granted` is missing
  void (() => client.esi({ path: '/', schema, group: 'g' }, without));
  // @ts-expect-error a token does not go with a visitor
  void (() => client.esi({ path: '/', schema, group: 'g' }, { ...without, visitor: '192.0.2.1', signedIn: false }));
});

test('a 429 and a low rest of the market pause only the market, for every visitor', async () => {
  const repair = eve.fail(ORDERS, 429, { 'retry-after': '30' });
  expect((await failure(orders())).code).toBe('PAUSED');
  repair();
  expect((await failure(orders(2, '192.0.2.2'))).code).toBe('PAUSED');
  expect(eve.requests).toHaveLength(1);
  await implants();
  later(31);
  eve.esiHeaders['x-ratelimit-remaining'] = '1199';
  await orders();
  expect((await failure(orders(2))).code).toBe('PAUSED');
  delete eve.esiHeaders['x-ratelimit-remaining'];
  await skills();
});

test('a pause for everybody holds for public calls, and they can cause it', async () => {
  const repair = eve.fail(ORDERS, 420, { 'x-esi-error-limit-reset': '20' });
  await failure(orders());
  repair();
  expect((await failure(implants())).code).toBe('PAUSED');
  later(21);
  const other = eve.fail(IMPLANTS, 420, { 'x-esi-error-limit-reset': '20' });
  await failure(implants());
  other();
  expect((await failure(orders(2))).code).toBe('PAUSED');
});

test.each(['an error', 'nothing'])('a market that answers %s rests before its errors stop everybody else', async (what) => {
  const broken = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    if (what === 'nothing') throw new Error('refused');
    return new Response('', { status: 503 });
  });
  const codes = await Promise.all(Array.from({ length: 100 }, async (_, i) => (await failure(orders(i))).code));
  expect(new Set(codes)).toEqual(new Set(['UNAVAILABLE', 'PAUSED']));
  // 20 and those that were under way.
  expect(broken.mock.calls.length).toBeLessThanOrEqual(32);
  broken.mockRestore();
  expect((await failure(orders(200))).code).toBe('PAUSED');
  await implants();
  later(61);
  await orders(200);
});

test('errors in one public group pause only this group, until they are too many for all of ESI', async () => {
  const broken = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 404 }));
  const station = (id: number, group = 'universe') => client.esi({ path: `/universe/stations/${id}`, schema: z.unknown(), group }, { visitor: '192.0.2.1', signedIn: false });
  const failing = async (count: number, group?: string) => {
    const codes = [];
    for (let i = 0; i < count; i++) codes.push((await failure(station(i, group))).code);
    return codes;
  };
  expect(new Set(await failing(20))).toEqual(new Set(['REJECTED']));
  expect((await failure(station(99))).code).toBe('PAUSED');
  broken.mockRestore();
  await orders();
  // All groups together have the limit of this server.
  const again = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 503 }));
  for (const group of ['a', 'b', 'c']) for (let i = 0; i < 20; i++) await failure(client.esi({ path: `/${group}/${i}`, schema: z.unknown(), group }, { visitor: '192.0.2.1', signedIn: false }));
  again.mockRestore();
  expect((await failure(orders(2))).code).toBe('PAUSED');
  expect((await failure(implants())).code).toBe('PAUSED');
});

test('public calls leave places for those with a token', async () => {
  const real = globalThis.fetch;
  let sent = 0;
  const { promise, resolve: free } = Promise.withResolvers<void>();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input).includes('/markets/')) {
      sent++;
      await promise;
    }
    return real(input, init);
  });
  try {
    const held = Array.from({ length: 40 }, (_, i) => orders(i, `192.0.2.${i}`));
    await vi.waitFor(() => expect(sent).toBe(12));
    await implants();
    expect(sent).toBe(12);
    free();
    await Promise.all(held);
  } finally {
    vi.restoreAllMocks();
  }
});

/** Without the time ESI takes. `many` asks for so many different types and says how many of them were sent. */
async function counted(run: (many: (count: number, visitor: string, signedIn?: boolean) => Promise<number>) => Promise<void>) {
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('[]'));
  try {
    await run(async (count, visitor, signedIn) => {
      const before = spy.mock.calls.length;
      await Promise.all(Array.from({ length: count }, (_, i) => orders(i, visitor, signedIn).catch((error) => expect(error.code).toBe('TOO_MANY_CALLS'))));
      return spy.mock.calls.length - before;
    });
  } finally {
    spy.mockRestore();
  }
}

test('one visitor gets 500 public calls in 15 minutes, strangers together 4000, and 1000 are left for those who are signed in', () =>
  counted(async (many) => {
    expect(await many(510, '2001:db8::1')).toBe(500);
    expect(await many(1, '2001:db8::2')).toBe(0);
    for (let i = 1; i < 8; i++) expect(await many(500, `192.0.2.${i}`)).toBe(500);
    expect(await many(1, '192.0.2.99')).toBe(0);
    expect(await many(510, 'account 1', true)).toBe(500);
    expect(await many(510, 'account 2', true)).toBe(500);
    expect(await many(1, 'account 3', true)).toBe(0);
    await implants();
    later(901);
    expect(await many(1, '192.0.2.99')).toBe(1);
  }));

test('a household with many IPv6 networks does not stop the prices of the others', () =>
  counted(async (many) => {
    let sent = 0;
    for (let i = 0; i < 10; i++) sent += await many(500, `2001:db8:7:${i}::1`);
    expect(sent).toBe(1500);
    expect(await many(500, '2001:db8:8::1')).toBe(500);
  }));

test('a call that was never sent is not charged', async () => {
  const { promise, resolve: free } = Promise.withResolvers<void>();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  let sent = 0;
  const quick = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout(sent >= 12 ? 50 : ms));
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    sent++;
    await promise;
    return new Response('[]');
  });
  try {
    const held = Array.from({ length: 12 }, (_, i) => orders(i, '192.0.2.1'));
    await vi.waitFor(() => expect(sent).toBe(12));
    const late = await Promise.all(Array.from({ length: 100 }, (_, i) => failure(orders(100 + i, '192.0.2.2'))));
    expect(new Set(late.map(({ code }) => code))).toEqual(new Set(['BUSY']));
    free();
    await Promise.all(held);
  } finally {
    quick.mockRestore();
    spy.mockRestore();
  }
  await counted(async (many) => expect(await many(510, '192.0.2.2')).toBe(500));
});

test('a public call takes one of the 20 places, too', async () => {
  const { promise, resolve: free } = Promise.withResolvers<void>();
  const sent: string[] = [];
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    sent.push(String(input));
    await promise;
    return new Response('[]');
  });
  try {
    const held = Array.from({ length: 20 }, (_, i) =>
      client.esi({ path: `/characters/${MARA}/implants`, schema, group: 'g' }, { ...auth(), accountId: `a${i}` }));
    await vi.waitFor(() => expect(sent).toHaveLength(20));
    const waiting = orders();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent.filter((url) => url.includes('/markets/'))).toEqual([]);
    free();
    await Promise.all([...held, waiting]);
    expect(sent).toHaveLength(21);
  } finally {
    spy.mockRestore();
  }
});

test('with a used up limit nobody is asked for the permission', async () => {
  const gates: (() => void)[] = [];
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    await new Promise<void>((resolve) => gates.push(resolve));
    return new Response('[]');
  });
  let granted = 0;
  try {
    // 20 are sent and 12 wait, which is 2 more than the account has left.
    const all = Array.from({ length: 32 }, (_, i) =>
      client
        .esi({ path: `/characters/${MARA}/implants?${i}`, schema, group: 'g' }, { ...auth(), granted: async () => granted++ })
        .then(() => 'sent', (error) => (error as { code: string }).code));
    for (let i = 0; i < 30; i++) {
      await vi.waitFor(() => expect(gates.length).toBe(Math.min(20 + i, 30)));
      gates[i]!();
    }
    expect((await Promise.all(all)).filter((code) => code === 'TOO_MANY_CALLS')).toHaveLength(2);
    expect(granted).toBe(30);
  } finally {
    spy.mockRestore();
  }
});
