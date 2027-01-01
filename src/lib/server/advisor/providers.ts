// Where each key goes and what each provider needs, as data. Only the beginning of a key chooses the host.
import type { ProviderId } from '../../advisor/explain.ts';

type Server = {
  host: string;
  /** Not one that manages an organization. */
  key: RegExp;
  /** The model when none is set: a strong one. See prices.ts. */
  standard: string;
  /** Whose key may pay for others: the terms and the consent of the others decide it. */
  shares: 'everybody' | 'operator' | 'nobody';
};

/** In this order: the first whose `key` fits has it. */
export const SERVERS: Record<ProviderId, Server> = {
  anthropic: { host: 'https://api.anthropic.com', key: /^sk-ant-(?!admin)[\w-]{16,200}$/, standard: 'claude-opus-5-6', shares: 'everybody' },
  openrouter: { host: 'https://openrouter.ai', key: /^sk-or-v1-[\w-]{16,200}$/, standard: 'openrouter:openai/gpt-6.2-sol', shares: 'operator' },
  // Its strong GPT takes no limit for an answer by its own list of 29.12.2026, so nobody could say what one costs at most.
  eurouter: { host: 'https://api.eurouter.ai', key: /^eur_(?!mgmt_)[\w.-]{16,250}$/, standard: 'eurouter:claude-sonnet-5-5', shares: 'nobody' },
  openai: { host: 'https://api.openai.com', key: /^sk-(?!ant-|or-|admin-)[\w-]{16,250}$/, standard: 'openai:gpt-6.2-sol', shares: 'operator' },
};

/** Null: no key that Fitsune knows, so it is sent nowhere. */
export function providerOf(key: string): ProviderId | null {
  for (const [id, server] of Object.entries(SERVERS)) if (server.key.test(key)) return id as ProviderId;
  return null;
}
