import { z } from 'zod';
import type { ProviderId } from '../advisor/explain.ts';
import { MODELS } from './advisor/prices.ts';
import { providerOf, SERVERS } from './advisor/providers.ts';

export type Config = {
  origin: URL;
  databaseUrl: string;
  sso: { base: URL; clientId: string; clientSecret: string };
  esi: { base: URL; userAgent: string };
  /** Null without a contact made for it: then nothing is ever asked there. */
  zkill: { archive: URL; api: URL; userAgent: string } | null;
  /** Null without a key. `channels` are ids. */
  youtube: { base: URL; key: string; channels: string[] } | null;
  /** `base`: Anthropic, or a fake for all providers. `key` is the one of the operator, who pays at most `monthlyNano` nano-USD
   * a month with it. 0: nothing. `provider` is whose key it is, Anthropic without one, and `model` one of its models, see prices.ts.
   * `owner` is the character of the operator. Null: that key pays for nobody. */
  ai: { base: URL; key: string | null; provider: ProviderId; model: string; monthlyNano: number; owner: number | null };
  /** The first key is the active one. */
  tokenKeys: { id: string; key: Buffer }[];
  dataDir: string;
  /** A webhook of Discord, see alert.ts. Whoever has it can write there: a secret. */
  alertUrl: string | null;
  /** Who answers for this Fitsune, for the page /datenschutz. */
  operator: { name: string | null; contact: string | null };
};

export const SSO_URL = 'https://login.eveonline.com';
const ESI_URL = 'https://esi.evetech.net';
const ZKILL_ARCHIVE_URL = 'https://r2z2.zkillboard.com';
const ZKILL_API_URL = 'https://zkillboard.com';

const YOUTUBE_URL = 'https://www.googleapis.com';
export const AI_URL = 'https://api.anthropic.com';

export const isLocal = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

/** A URL that is an origin and nothing more: no path, query or credentials. */
function parseOrigin(value: string): URL | null {
  const url = URL.canParse(value) ? new URL(value) : null;
  const web = url?.protocol === 'https:' || url?.protocol === 'http:';
  return url && web && url.href === `${url.origin}/` ? url : null;
}

const required = z.string().min(1);
const schema = z.object({
  ORIGIN: required.refine((value) => {
    const url = parseOrigin(value);
    return url !== null && (url.protocol === 'https:' || isLocal(url));
  }),
  DATABASE_URL: required.refine((value) => /^postgres(ql)?:\/\//.test(value) && URL.canParse(value)),
  EVE_CLIENT_ID: required,
  EVE_CLIENT_SECRET: z.string().trim().min(20),
  // Goes into a request header, so printable ASCII only.
  ESI_CONTACT: z.string().trim().min(3).regex(/^[\x20-\x7e]+$/),
  TOKEN_KEYS: required.transform((value, context) => {
    const keys = value.split(',').map((entry) => {
      const [, id = '', encoded = ''] = /^([\w-]+):([A-Za-z0-9+/]{43}=)$/.exec(entry.trim()) ?? [];
      return { id, key: Buffer.from(encoded, 'base64') };
    });
    if (keys.every((k) => k.id && k.key.length === 32) && new Set(keys.map((k) => k.id)).size === keys.length) {
      return keys;
    }
    context.addIssue({ code: 'custom' });
    return z.NEVER;
  }),
  ZKILL_CONTACT: z.string().trim().regex(/^([\x20-\x7e]{3,})?$/).optional(),
  ZKILL_URL: z.string().optional(),
  YOUTUBE_API_KEY: z.string().trim().regex(/^[\x21-\x7e]*$/).optional(),
  YOUTUBE_CHANNELS: z
    .string()
    .default('')
    .transform((value) => [...new Set(value.split(',').map((id) => id.trim()).filter(Boolean))])
    .refine((ids) => ids.length <= 20 && ids.every((id) => /^UC[\w-]{22}$/.test(id))),
  YOUTUBE_URL: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().trim().regex(/^[\x21-\x7e]*$/).optional(),
  AI_API_KEY: z.string().trim().optional(),
  AI_MODEL: z.string().trim().default(''),
  // In USD. Read digit by digit, because a float is no money.
  AI_MONTHLY_USD: z
    .string()
    .default('')
    .transform((value) => value.trim() || '0')
    .pipe(z.string().regex(/^\d{1,4}(\.\d{1,2})?$/))
    .transform((value) => {
      const [whole, cents = ''] = value.split('.');
      return (Number(whole) * 100 + Number(cents.padEnd(2, '0'))) * 10_000_000;
    })
    .refine((nano) => nano <= 1000 * 1_000_000_000),
  AI_URL: z.string().optional(),
  OWNER_CHARACTER_ID: z
    .string()
    .default('')
    .transform((value) => value.trim())
    .pipe(z.string().regex(/^([1-9]\d{0,14})?$/))
    .transform((value) => (value ? Number(value) : null)),
  EVE_SSO_URL: z.string().optional(),
  EVE_ESI_URL: z.string().optional(),
  DATA_DIR: z.string().optional(),
  ALERT_DISCORD_WEBHOOK: z.string().trim().regex(/^(https:\/\/discord\.com\/api\/webhooks\/\d+\/[\w-]+)?$/).optional(),
  OPERATOR_NAME: z.string().trim().max(200).optional(),
  OPERATOR_CONTACT: z.string().trim().max(500).optional(),
});

export function readConfig(env: Record<string, string | undefined>): Config {
  const parsed = schema.safeParse(env);
  // Only names go into errors: a value may be a secret.
  if (!parsed.success) fail(parsed.error.issues.map((issue) => String(issue.path[0])));
  const data = parsed.data;
  const origin = new URL(data.ORIGIN);

  // Anything but the official servers is allowed only as a fake on a developer's machine.
  const server = (name: string, value: string | undefined, official: string) => {
    const url = parseOrigin(value || official);
    if (url && (url.origin === official || (isLocal(url) && isLocal(origin)))) return url;
    return fail([name]);
  };

  const zkill = {
    archive: server('ZKILL_URL', data.ZKILL_URL, ZKILL_ARCHIVE_URL),
    api: server('ZKILL_URL', data.ZKILL_URL, ZKILL_API_URL),
    userAgent: `Fitsune/0.1 (${data.ZKILL_CONTACT})`,
  };

  const ai = operatorKey(data);
  const model = !data.AI_MODEL ? SERVERS[ai.provider].standard : ai.provider === 'anthropic' ? data.AI_MODEL : `${ai.provider}:${data.AI_MODEL}`;
  // The prefix belongs to Fitsune: whoever writes it has the wrong key.
  if (!Object.hasOwn(MODELS, model) || data.AI_MODEL.includes(':')) fail(['AI_MODEL']);

  const youtube = { base: server('YOUTUBE_URL', data.YOUTUBE_URL, YOUTUBE_URL), key: data.YOUTUBE_API_KEY ?? '', channels: data.YOUTUBE_CHANNELS };

  return {
    origin,
    databaseUrl: data.DATABASE_URL,
    sso: {
      base: server('EVE_SSO_URL', data.EVE_SSO_URL, SSO_URL),
      clientId: data.EVE_CLIENT_ID,
      clientSecret: data.EVE_CLIENT_SECRET,
    },
    esi: { base: server('EVE_ESI_URL', data.EVE_ESI_URL, ESI_URL), userAgent: `Fitsune/0.1 (${data.ESI_CONTACT})` },
    zkill: data.ZKILL_CONTACT ? zkill : null,
    youtube: youtube.key ? youtube : null,
    ai: { base: server('AI_URL', data.AI_URL, AI_URL), ...ai, model, monthlyNano: data.AI_MONTHLY_USD, owner: data.OWNER_CHARACTER_ID },
    tokenKeys: data.TOKEN_KEYS,
    dataDir: data.DATA_DIR || 'data',
    alertUrl: data.ALERT_DISCORD_WEBHOOK || null,
    operator: { name: data.OPERATOR_NAME || null, contact: data.OPERATOR_CONTACT || null },
  };
}

/** ANTHROPIC_API_KEY is from before there were others: what is in it goes to Anthropic or nowhere. */
function operatorKey({ ANTHROPIC_API_KEY: old, AI_API_KEY: key }: { ANTHROPIC_API_KEY?: string | undefined; AI_API_KEY?: string | undefined }): Pick<Config['ai'], 'key' | 'provider'> {
  if (old && key) fail(['ANTHROPIC_API_KEY', 'AI_API_KEY']);
  if (old && (providerOf(old) ?? 'anthropic') !== 'anthropic') fail(['ANTHROPIC_API_KEY']);
  if (!key) return { key: old || null, provider: 'anthropic' };
  return { key, provider: providerOf(key) ?? fail(['AI_API_KEY']) };
}

let config: Config | undefined;

/** The settings of this process. The first call checks them. */
export function getConfig(): Config {
  return (config ??= readConfig(process.env));
}

function fail(names: string[]): never {
  throw new Error(`Missing or invalid settings: ${[...new Set(names)].join(', ')}`);
}
