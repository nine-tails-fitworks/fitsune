import { createRemoteJWKSet, customFetch, errors, jwtVerify, type JWTVerifyGetKey, type RemoteJWKSet } from 'jose';
import { z } from 'zod';
import { getConfig, type Config } from '../config.ts';
import { request } from '../http.ts';
import { log } from '../log.ts';

export type Identity = { characterId: number; name: string; owner: string; scopes: string[] };
/** A login without scopes may come without a refresh token. */
export type Tokens = { accessToken: string; expiresAt: Date; refreshToken: string | null };
export type Sso = ReturnType<typeof createSso>;

/** Messages are fixed texts and there is no cause, because answers of the SSO contain tokens. */
export class SsoError extends Error {
  override name = 'SsoError';
  code: 'UNAVAILABLE' | 'INVALID_GRANT' | 'INVALID_TOKEN';
  constructor(code: SsoError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

const METADATA_PATH = '/.well-known/oauth-authorization-server';
const METADATA_MS = 24 * 3_600_000;
const KEY_COOLDOWN_MS = 30_000;

/** The word in the log for a claim that did not pass. */
const CHECKS: Record<string, string> = { iss: 'issuer', aud: 'audience', exp: 'expiry', sub: 'subject', scp: 'scopes' };

const tokenAnswer = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).nullish() });
const refusal = z.object({ error: z.literal('invalid_grant') });

/** Keeps the metadata and keys of EVE in memory, so a process needs only one. */
export function createSso(config: Pick<Config, 'origin' | 'sso'>) {
  const { base, clientId, clientSecret } = config.sso;
  const authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
  // EVE has used its host name with and without https:// as issuer.
  const issuer = [base.host, base.origin, base.href];

  const endpoint = z.string().refine((value) => URL.canParse(value) && new URL(value).origin === base.origin);
  const metadataAnswer = z.object({
    authorization_endpoint: endpoint,
    token_endpoint: endpoint,
    revocation_endpoint: endpoint,
    jwks_uri: endpoint,
  });
  const claims = z.object({
    // jose accepts one matching audience, a token for this app has both.
    aud: z.array(z.string()).refine((aud) => aud.includes(clientId) && aud.includes('EVE Online')),
    sub: z.string().regex(/^CHARACTER:EVE:[1-9]\d{0,14}$/),
    name: z.string().min(1),
    // Without it a sold character could not be told from its former owner.
    owner: z.string().min(1),
    scp: z.union([z.string().transform((scope) => [scope]), z.array(z.string())]).default([]),
    exp: z.number(),
  });

  type Discovery = z.infer<typeof metadataAnswer> & { keys: RemoteJWKSet };
  let discovery: { until: number; loading: Promise<Discovery> } | undefined;

  function discover(): Promise<Discovery> {
    if (discovery && Date.now() < discovery.until) return discovery.loading;
    const current = { until: Date.now() + METADATA_MS, loading: loadMetadata() };
    discovery = current;
    current.loading.catch(() => {
      if (discovery === current) discovery = undefined;
    });
    return current.loading;
  }

  async function loadMetadata(): Promise<Discovery> {
    const response = await send(METADATA_PATH);
    const metadata = metadataAnswer.safeParse(response.ok ? await readJson(response) : null);
    if (!metadata.success) throw new SsoError('UNAVAILABLE', 'The metadata of the EVE SSO is not usable');
    return { ...metadata.data, keys: remoteKeys(metadata.data.jwks_uri) };
  }

  function remoteKeys(uri: string): RemoteJWKSet {
    let nextExtraReload = 0;
    const keys: RemoteJWKSet = createRemoteJWKSet(new URL(uri), {
      cooldownDuration: KEY_COOLDOWN_MS,
      [customFetch]: async (url, { headers }) => {
        // Fresh keys are only reloaded for an unknown key id. The cooldown of jose does not cover failed reloads.
        if (keys.fresh) {
          if (Date.now() < nextExtraReload) throw new Error('The keys were reloaded a moment ago');
          nextExtraReload = Date.now() + KEY_COOLDOWN_MS;
        }
        return request(base, url, { headers });
      },
    });
    return keys;
  }

  async function send(path: string, form?: Record<string, string>): Promise<Response> {
    try {
      return await request(base, path, form && { method: 'POST', headers: { authorization }, body: new URLSearchParams(form) });
    } catch {
      throw new SsoError('UNAVAILABLE', 'The EVE SSO cannot be reached');
    }
  }

  /** Metadata with keys that are loaded. */
  async function ready(): Promise<Discovery> {
    const discovered = await discover();
    if (!discovered.keys.fresh) await discovered.keys.reload().catch(refuseKeys);
    return discovered;
  }

  /** The access token is not checked yet. */
  async function requestTokens(
    form: Record<string, string>,
  ): Promise<{ accessToken: string; refreshToken: string | null; keys: RemoteJWKSet }> {
    // Before the request, which uses up the code or refresh token: without keys it would be for nothing.
    const { token_endpoint, keys } = await ready();
    const response = await send(token_endpoint, form);
    const body = await readJson(response);
    if (response.status === 400 && refusal.safeParse(body).success) {
      throw new SsoError('INVALID_GRANT', 'The EVE SSO does not accept this code or refresh token any more');
    }
    const answer = tokenAnswer.safeParse(response.ok ? body : null);
    if (!answer.success) throw new SsoError('UNAVAILABLE', 'The EVE SSO gave no usable answer to a token request');
    return { accessToken: answer.data.access_token, refreshToken: answer.data.refresh_token ?? null, keys };
  }

  async function verify(accessToken: string, keys: RemoteJWKSet): Promise<Identity & { expiresAt: Date }> {
    const findKey: JWTVerifyGetKey = (header, token) =>
      keys(header, token).catch((error: unknown) => {
        // Only a missing key speaks against the token, anything else is an outage.
        if (error instanceof errors.JWKSNoMatchingKey) throw error;
        return refuseKeys();
      });
    let payload: unknown;
    try {
      ({ payload } = await jwtVerify(accessToken, findKey, {
        algorithms: ['RS256', 'ES256'],
        issuer,
        clockTolerance: 30,
        requiredClaims: ['exp'],
      }));
    } catch (error) {
      if (error instanceof SsoError) throw error;
      const claim = error instanceof errors.JWTClaimValidationFailed || error instanceof errors.JWTExpired ? error.claim : null;
      // Anything else is about the signature: a wrong one, an unknown key or a token that cannot be read.
      const check = claim ? (CHECKS[claim] ?? claim) : error instanceof errors.JOSEAlgNotAllowed ? 'algorithm' : 'signature';
      log('warn', 'token refused', { check });
      throw new SsoError('INVALID_TOKEN', 'The access token is not valid');
    }
    const parsed = claims.safeParse(payload);
    if (!parsed.success) {
      // Fixed words only, never a value: without them a missing owner looks like any other refusal.
      const failed = parsed.error.issues.map(({ path }) => CHECKS[String(path[0])] ?? String(path[0]));
      log('warn', 'token refused', { check: [...new Set(failed)].join(', ') });
      throw new SsoError('INVALID_TOKEN', 'The access token lacks a needed claim or is for another app');
    }
    const { sub, name, owner, scp, exp } = parsed.data;
    return { characterId: Number(sub.split(':')[2]), name, owner, scopes: scp, expiresAt: new Date(exp * 1000) };
  }

  return {
    /** Loads what a token request needs. For callers that want to have this wait behind them; it happens anyway. */
    async prepare(): Promise<void> {
      await ready();
    },

    async authorizeUrl(state: string, scopes: string[]): Promise<URL> {
      const url = new URL((await discover()).authorization_endpoint);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', clientId);
      url.searchParams.set('redirect_uri', new URL('/auth/callback', config.origin).href);
      if (scopes.length > 0) url.searchParams.set('scope', scopes.join(' '));
      url.searchParams.set('state', state);
      return url;
    },

    async exchangeCode(code: string): Promise<Identity & Tokens> {
      const { accessToken, refreshToken, keys } = await requestTokens({ grant_type: 'authorization_code', code });
      return { ...(await verify(accessToken, keys)), accessToken, refreshToken };
    },

    /**
     * `onRotated` has to store a new refresh token, because the old one is dead from then on. It runs before the
     * access token is checked, so it is also called when the refresh fails afterwards. Without a new refresh token
     * the result has the old one.
     */
    async refresh(
      refreshToken: string,
      onRotated: (refreshToken: string) => Promise<void>,
    ): Promise<Identity & Tokens & { refreshToken: string }> {
      const answer = await requestTokens({ grant_type: 'refresh_token', refresh_token: refreshToken });
      const current = answer.refreshToken ?? refreshToken;
      if (current !== refreshToken) await onRotated(current);
      return { ...(await verify(answer.accessToken, answer.keys)), accessToken: answer.accessToken, refreshToken: current };
    },

    async revoke(refreshToken: string): Promise<void> {
      const { revocation_endpoint } = await discover();
      const response = await send(revocation_endpoint, { token: refreshToken, token_type_hint: 'refresh_token' });
      if (!response.ok) throw new SsoError('UNAVAILABLE', 'The EVE SSO did not revoke a token');
    },
  };
}

let sso: Sso | undefined;

/** The one client of this process. */
export function getSso(): Sso {
  return (sso ??= createSso(getConfig()));
}

function refuseKeys(): never {
  throw new SsoError('UNAVAILABLE', 'The keys of the EVE SSO cannot be loaded');
}

const readJson = (response: Response): Promise<unknown> => response.json().catch(() => null);
