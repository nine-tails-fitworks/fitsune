import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createSso, SsoError, type Sso } from '../../src/lib/server/auth/sso.ts';
import { request } from '../../src/lib/server/http.ts';
import { startFakeEve, type FakeEve, type SignOptions } from '../../tools/fake-eve/server.ts';

const METADATA = 'GET /.well-known/oauth-authorization-server';
const JWKS = 'GET /oauth/jwks';
const TOKEN = 'POST /v2/oauth/token';
const REVOKE = 'POST /v2/oauth/revoke';
const SKILLS = 'esi-skills.read_skills.v1';
const OFFICIAL = 'https://login.eveonline.com';
const SECRET = 'very-secret';

let eve: FakeEve;
beforeEach(async () => {
  eve = await startFakeEve();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await eve.stop();
});

const ssoFor = (base: string) =>
  createSso({ origin: new URL('http://localhost:5173'), sso: { base: new URL(base), clientId: 'client', clientSecret: SECRET } });
const count = (route: string) => eve.requests.filter((r) => r.route === route).length;
const ignore = async () => {};
const failure = (promise: Promise<unknown>) => promise.then(() => expect.unreachable('should fail'), (error: unknown) => error);

/** Presses the button of a character on the login page and gives the code from the callback address. */
async function login(url: URL, characterId = 90000001): Promise<string> {
  const response = await fetch(url, { method: 'POST', body: new URLSearchParams({ character: String(characterId) }), redirect: 'manual' });
  return new URL(response.headers.get('location')!).searchParams.get('code')!;
}
async function identity(sso = ssoFor(eve.url), scopes: string[] = []) {
  const result = await sso.exchangeCode(await login(await sso.authorizeUrl('s', scopes)));
  // The fake sends a refresh token unless a test turns it off.
  return { ...result, refreshToken: result.refreshToken! };
}

/** Sends requests for the official address to the fake EVE, which then names the official endpoints. */
function playOfficialEve(): void {
  const { fetch } = globalThis;
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => fetch(String(input).replace(OFFICIAL, eve.url), init));
  for (const [name, value] of Object.entries(eve.metadata)) eve.metadata[name] = String(value).replace(eve.url, OFFICIAL);
}

describe('login', () => {
  test('the login address carries state, scopes and our callback', async () => {
    const url = await ssoFor(eve.url).authorizeUrl('some state', [SKILLS, 'c.d.v1']);
    expect(url.origin + url.pathname).toBe(`${eve.url}/v2/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'client',
      redirect_uri: 'http://localhost:5173/auth/callback',
      scope: `${SKILLS} c.d.v1`,
      state: 'some state',
    });
  });

  test.each(['RS256', 'ES256'] as const)('reads the identity from a valid token (%s)', async (alg) => {
    eve.signWith({ alg });
    const result = await identity(ssoFor(eve.url), [SKILLS]);
    expect(result).toEqual({
      characterId: 90000001,
      name: 'Mara Testpilot',
      owner: 'owner-mara',
      scopes: [SKILLS],
      accessToken: expect.stringMatching(/^eyJ/),
      refreshToken: expect.any(String),
      expiresAt: expect.any(Date),
    });
    expect(Math.abs(result.expiresAt.getTime() - Date.now() - 1_200_000)).toBeLessThan(10_000);
    const sent = eve.requests.find((r) => r.route === TOKEN)!;
    expect(sent.headers.authorization).toBe(`Basic ${btoa(`client:${SECRET}`)}`);
    expect(sent.body).toMatch(/^grant_type=authorization_code&code=[\w-]+$/);
  });

  test.each<[string, SignOptions]>([
    ['another key', { key: 'foreign' }],
    ['an unknown key id', { key: 'foreign', kid: 'unknown' }],
    ['alg none', { alg: 'none' }],
    ['HS256 with the public key as secret', { alg: 'HS256' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['a token for another app', { aud: ['other', 'EVE Online'] }],
    ['no EVE Online audience', { aud: ['client'] }],
    ['a single audience', { aud: 'client' }],
    ['an expired token', { expiresIn: -120 }],
    ['a subject that is no character', { sub: 'CORPORATION:EVE:1' }],
    ['a subject with something behind the id', { sub: 'CHARACTER:EVE:1 or 2' }],
    ['no owner', { owner: undefined }],
    ['an empty owner', { owner: '' }],
    ['no name', { name: undefined }],
  ])('refuses %s', async (_, bad) => {
    eve.signWith(bad);
    await expect(identity()).rejects.toMatchObject({ name: 'SsoError', code: 'INVALID_TOKEN' });
  });

  test('allows clocks to differ by 30 seconds', async () => {
    eve.signWith({ expiresIn: -15 });
    expect((await identity()).characterId).toBe(90000001);
  });

  test.each(['login.eveonline.com', 'https://login.eveonline.com', 'https://login.eveonline.com/'])('accepts issuer %s', async (iss) => {
    playOfficialEve();
    eve.signWith({ iss });
    const sso = ssoFor(OFFICIAL);
    expect((await identity(sso)).name).toBe('Mara Testpilot');
    eve.signWith({ iss: eve.url });
    await expect(identity(sso)).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
  });

  test.each<[string | string[] | undefined, string[]]>([
    [undefined, []],
    ['a.b.v1', ['a.b.v1']],
    [['a.b.v1', 'c.d.v1'], ['a.b.v1', 'c.d.v1']],
  ])('reads scopes %j', async (scp, scopes) => {
    eve.signWith({ scp });
    expect((await identity()).scopes).toEqual(scopes);
  });

  test.each(['authorization_endpoint', 'token_endpoint', 'revocation_endpoint', 'jwks_uri'])(
    'metadata pointing to another host is refused (%s)',
    async (name) => {
      eve.metadata[name] = 'https://evil.example/v2';
      await expect(ssoFor(eve.url).authorizeUrl('s', [])).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    },
  );
});

describe('metadata and keys', () => {
  test('are loaded once for many logins', async () => {
    const sso = ssoFor(eve.url);
    await Promise.all([identity(sso), identity(sso), identity(sso)]);
    await identity(sso);
    expect([count(METADATA), count(JWKS)]).toEqual([1, 1]);
  });

  test('metadata is loaded again after 24 hours, and right after a failure', async () => {
    const sso = ssoFor(eve.url);
    const recover = eve.fail(METADATA, 503);
    await expect(sso.authorizeUrl('s', [])).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    recover();
    await sso.authorizeUrl('s', []);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 23 * 3_600_000 });
    await sso.authorizeUrl('s', []);
    expect(count(METADATA)).toBe(2);
    vi.setSystemTime(Date.now() + 2 * 3_600_000);
    await sso.authorizeUrl('s', []);
    expect(count(METADATA)).toBe(3);
  });

  test.each([200, 503])('unknown key ids reload the keys once per cooldown, also when the reload fails with %i', async (status) => {
    const sso = ssoFor(eve.url);
    await identity(sso);
    eve.signWith({ kid: 'unknown' });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 31_000 });
    if (status !== 200) eve.fail(JWKS, status);
    for (let i = 0; i < 3; i++) {
      await expect(identity(sso)).rejects.toMatchObject({ code: status === 200 ? 'INVALID_TOKEN' : 'UNAVAILABLE' });
    }
    expect(count(JWKS)).toBe(2);
    vi.setSystemTime(Date.now() + 31_000);
    await failure(identity(sso));
    expect(count(JWKS)).toBe(3);
  });
});

describe('a rotated refresh token', () => {
  const skipTime = (seconds: number) => void vi.setSystemTime(Date.now() + seconds * 1000);
  const newKey = () => eve.signWith({ key: 'foreign', kid: 'new' });

  test.each<[string, SsoError['code'], (sso: Sso) => unknown]>([
    ['a new signing key while the key route is down', 'UNAVAILABLE', () => {
      skipTime(31);
      newKey();
      eve.fail(JWKS, 503);
    }],
    ['the cooldown after a failed reload for another user', 'UNAVAILABLE', async (sso) => {
      const { refreshToken } = await identity(sso);
      skipTime(31);
      newKey();
      const recover = eve.fail(JWKS, 503);
      await failure(sso.refresh(refreshToken, ignore));
      recover();
    }],
    ['a new signing key right after the keys were loaded', 'INVALID_TOKEN', newKey],
    ['an answer without owner', 'INVALID_TOKEN', () => eve.signWith({ owner: undefined })],
    ['an empty key set', 'INVALID_TOKEN', () => {
      skipTime(11 * 60);
      eve.jwks.keys = [];
    }],
  ])('survives %s', async (_, code, breakEve) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const goodKeys = eve.jwks.keys;
    const sso = ssoFor(eve.url);
    const { refreshToken } = await identity(sso);
    await breakEve(sso);
    const stored: string[] = [];
    const error = await failure(
      sso.refresh(refreshToken, async (next) => {
        await sleep(50);
        stored.push(next);
      }),
    );
    // Already stored when the check fails, although storing takes a while.
    expect(stored).toEqual([expect.any(String)]);
    expect(error).toMatchObject({ name: 'SsoError', code });
    expect(inspect(error, { depth: null, showHidden: true })).not.toContain(stored[0]);

    eve.signWith({});
    eve.fail(JWKS, 503)();
    eve.jwks.keys = goodKeys;
    skipTime(31);
    expect((await sso.refresh(stored[0]!, ignore)).characterId).toBe(90000001);
  });

  test('is stored before a good answer is returned', async () => {
    const sso = ssoFor(eve.url);
    const { refreshToken } = await identity(sso);
    const stored: string[] = [];
    const result = await sso.refresh(refreshToken, async (next) => {
      await sleep(50);
      stored.push(next);
    });
    expect(stored).toEqual([result.refreshToken]);
  });

  test('that cannot be stored fails the refresh with the error of the store', async () => {
    const sso = ssoFor(eve.url);
    const { refreshToken } = await identity(sso);
    const broken = new Error('database is down');
    expect(await failure(sso.refresh(refreshToken, () => Promise.reject(broken)))).toBe(broken);
  });

  test('is not handed over when EVE sends the old one again', async () => {
    const sso = ssoFor(eve.url);
    const { accessToken, refreshToken } = await identity(sso);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ access_token: accessToken, refresh_token: refreshToken }));
    const onRotated = vi.fn(ignore);
    expect((await sso.refresh(refreshToken, onRotated)).refreshToken).toBe(refreshToken);
    expect(onRotated).not.toHaveBeenCalled();
  });
});

describe('refresh and revoke', () => {
  test('a refresh gives new tokens, the old one is used up', async () => {
    const sso = ssoFor(eve.url);
    const old = await identity(sso, [SKILLS]);
    const next = await sso.refresh(old.refreshToken, ignore);
    expect(next).toMatchObject({ characterId: old.characterId, owner: old.owner, scopes: [SKILLS] });
    expect(next.refreshToken).not.toBe(old.refreshToken);
    expect(next.accessToken).not.toBe(old.accessToken);
    await expect(sso.refresh(old.refreshToken, ignore)).rejects.toMatchObject({ code: 'INVALID_GRANT' });
  });

  test('without a new refresh token the old one stays', async () => {
    const keeping = await startFakeEve({ rotateRefreshTokens: false });
    try {
      const sso = ssoFor(keeping.url);
      const { refreshToken } = await identity(sso);
      const onRotated = vi.fn(ignore);
      expect((await sso.refresh(refreshToken, onRotated)).refreshToken).toBe(refreshToken);
      expect((await sso.refresh(refreshToken, onRotated)).refreshToken).toBe(refreshToken);
      expect(onRotated).not.toHaveBeenCalled();
    } finally {
      await keeping.stop();
    }
  });

  test('a login works without a refresh token', async () => {
    const sparing = await startFakeEve({ refreshTokenWithoutScopes: false });
    try {
      const sso = ssoFor(sparing.url);
      expect(await identity(sso)).toMatchObject({ characterId: 90000001, refreshToken: null });
      expect((await identity(sso, [SKILLS])).refreshToken).toEqual(expect.any(String));
    } finally {
      await sparing.stop();
    }
  });

  test.each([42, ''])('refuses the refresh token %j', async (refresh_token) => {
    const sso = ssoFor(eve.url);
    const { accessToken } = await identity(sso);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ access_token: accessToken, refresh_token }));
    await expect(sso.exchangeCode('code')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(sso.refresh('old', ignore)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  test('missing keys do not use up the refresh token', async () => {
    const { refreshToken } = await identity();
    const restarted = ssoFor(eve.url);
    const recover = eve.fail(JWKS, 503);
    const before = count(TOKEN);
    await expect(restarted.refresh(refreshToken, ignore)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(count(TOKEN)).toBe(before);
    recover();
    expect((await restarted.refresh(refreshToken, ignore)).characterId).toBe(90000001);
  });

  test('a revoked token stops working', async () => {
    const sso = ssoFor(eve.url);
    const { accessToken, refreshToken } = await identity(sso, [SKILLS]);
    const skills = () => fetch(`${eve.url}/characters/90000001/skills`, { headers: { authorization: `Bearer ${accessToken}` } });
    expect((await skills()).status).toBe(200);
    await sso.revoke(refreshToken);
    const sent = eve.requests.find((r) => r.route === REVOKE)!;
    expect(sent.body).toBe(`token=${refreshToken}&token_type_hint=refresh_token`);
    expect(sent.headers.authorization).toBe(`Basic ${btoa(`client:${SECRET}`)}`);
    // The access token lives on for its few minutes.
    expect((await skills()).status).toBe(200);
    await expect(sso.refresh(refreshToken, ignore)).rejects.toMatchObject({ code: 'INVALID_GRANT' });
    eve.fail(REVOKE, 503);
    await expect(sso.revoke(refreshToken)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });
});

describe('errors', () => {
  /** Lets every request run into its time limit at once. */
  const shortenTimeLimit = () => {
    const { timeout } = AbortSignal;
    return vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout.call(AbortSignal, 100));
  };

  test('invalid_grant and an outage are different errors', async () => {
    const sso = ssoFor(eve.url);
    const { refreshToken } = await identity(sso);
    await expect(sso.exchangeCode('unknown')).rejects.toMatchObject({ code: 'INVALID_GRANT' });
    // 400 and 401 without invalid_grant say nothing about the token, 200 is an unreadable answer.
    for (const status of [503, 500, 400, 401, 200]) {
      const recover = eve.fail(TOKEN, status);
      await expect(sso.refresh(refreshToken, ignore)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
      recover();
    }
    const recover = eve.fail(TOKEN, 0);
    const limit = shortenTimeLimit();
    await expect(sso.refresh(refreshToken, ignore)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(limit).toHaveBeenCalledWith(10_000);
    limit.mockRestore();
    recover();
    expect((await sso.refresh(refreshToken, ignore)).characterId).toBe(90000001);
  });

  test('no error text contains the code, a token or the secret', async () => {
    const sso = ssoFor(eve.url);
    const { refreshToken } = await identity(sso);
    const code = await login(await sso.authorizeUrl('s', []));
    const errors: unknown[] = [];
    for (const status of [200, 400, 503]) {
      const recover = [eve.fail(TOKEN, status), eve.fail(REVOKE, status === 200 ? 500 : status)];
      errors.push(await failure(sso.exchangeCode(code)), await failure(sso.refresh(refreshToken, ignore)), await failure(sso.revoke(refreshToken)));
      recover.forEach((end) => end());
    }
    errors.push(await failure(sso.refresh('unknown-refresh-token', ignore)));
    eve.signWith({ iss: 'https://evil.example' });
    errors.push(await failure(sso.exchangeCode(code)));
    for (const error of errors) {
      expect(error).toBeInstanceOf(SsoError);
      const text = inspect(error, { depth: null, showHidden: true });
      for (const secret of [code, refreshToken, 'unknown-refresh-token', 'eyJ', SECRET, btoa(`client:${SECRET}`)]) {
        expect(text).not.toContain(secret);
      }
    }
  });
});

describe('request', () => {
  const base = () => new URL(eve.url);

  test.each(['https://evil.example/', '//evil.example/', '/\\evil.example/', 'http://127.0.0.1:1/', 'http://['])(
    'refuses another host: %s',
    async (path) => {
      const fetch = vi.spyOn(globalThis, 'fetch');
      await expect(request(base(), path)).rejects.toThrow(/another host/);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  test('refuses redirects, even when asked to follow', async () => {
    eve.fail(JWKS, 302, { location: METADATA.slice(4) });
    await expect(request(base(), '/oauth/jwks', { redirect: 'follow' })).rejects.toThrow(/failed/);
    expect(count(METADATA)).toBe(0);
  });

  test('refuses an answer over the limit', async () => {
    await expect(request(base(), '/oauth/jwks', { maxBytes: 10 })).rejects.toThrow(/TOO_LARGE/);
    expect((await request(base(), '/oauth/jwks')).status).toBe(200);
  });

  test('stops at the time limit, also in the middle of an answer', async () => {
    const slow = createServer((socket) => {
      socket.on('error', () => {});
      socket.write('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nstart');
    }).listen(0, '127.0.0.1');
    await once(slow, 'listening');
    try {
      const url = new URL(`http://127.0.0.1:${(slow.address() as AddressInfo).port}`);
      await expect(request(url, '/', { timeoutMs: 200 })).rejects.toThrow(/TimeoutError/);
    } finally {
      slow.close();
    }
  });

  test('passes on status and headers, also without a body', async () => {
    eve.fail(JWKS, 304, { etag: '"a"' });
    const response = await request(base(), '/oauth/jwks');
    expect([response.status, response.headers.get('etag')]).toEqual([304, '"a"']);
  });

  test('an error names the host but not the path or a header', async () => {
    const error = await failure(request(new URL('http://127.0.0.1:1'), '/?code=abc', { headers: { authorization: 'Bearer\nabc' } }));
    expect(inspect(error, { depth: null, showHidden: true })).not.toContain('abc');
    expect(String(error)).toContain('127.0.0.1:1');
  });
});

test('the fake ESI checks token, character and scope', async () => {
  const sso = ssoFor(eve.url);
  const scopes = [SKILLS, 'esi-clones.read_implants.v1', 'esi-fittings.read_fittings.v1', 'esi-fittings.write_fittings.v1'];
  const full = await identity(sso, scopes);
  const plain = await identity(sso);
  const esi = async (path: string, token: string, body?: object) => {
    const init = body && { method: 'POST', body: JSON.stringify(body) };
    const response = await fetch(`${eve.url}/characters/${path}`, { ...init, headers: { authorization: `Bearer ${token}` } });
    return [response.status, await response.json()];
  };
  eve.characters[0]!.implants.push(9899);
  expect(await esi('90000001/skills', full.accessToken)).toEqual([200, { skills: eve.characters[0]!.skills, total_sp: 20_000 }]);
  expect(await esi('90000001/implants', full.accessToken)).toEqual([200, [9899]]);
  const fit = { name: 'Test', description: '', ship_type_id: 587, items: [] };
  expect(await esi('90000001/fittings', full.accessToken, fit)).toEqual([201, { fitting_id: 1 }]);
  expect(await esi('90000001/fittings', full.accessToken)).toEqual([200, [{ ...fit, fitting_id: 1 }]]);
  for (const route of ['skills', 'implants', 'fittings']) {
    expect(await esi(`90000001/${route}`, 'unknown')).toEqual([401, expect.anything()]);
    expect(await esi(`90000002/${route}`, full.accessToken)).toEqual([403, expect.anything()]);
    expect(await esi(`90000001/${route}`, plain.accessToken)).toEqual([403, expect.anything()]);
  }
  expect(await esi('90000001/fittings', plain.accessToken, fit)).toEqual([403, expect.anything()]);
});

test.each<[string, SignOptions]>([
  ['signature', { key: 'foreign' }],
  ['algorithm', { alg: 'HS256' }],
  ['algorithm', { alg: 'none' }],
  ['issuer', { iss: 'https://evil.invalid' }],
  ['audience', { aud: 'EVE Online' }],
  ['expiry', { expiresIn: -120 }],
  ['subject', { sub: 'CHARACTER:EVE:nobody' }],
  ['owner', { owner: undefined }],
  ['name', { name: undefined }],
])('a refused token is logged with the check that failed: %s', async (check, options) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  eve.signWith(options);
  await failure(identity());
  expect(warn.mock.calls.map(([line]) => JSON.parse(line as string))).toEqual([
    { time: expect.any(String), level: 'warn', event: 'token refused', check },
  ]);
});
