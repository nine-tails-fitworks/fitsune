import { isIPv6 } from 'node:net';
import { error, type RequestEvent } from '@sveltejs/kit';
import { texts } from '../i18n.ts';

export type Rule = { name: string; max: number; windowMs: number };

const TEXTS = texts({
  de: {
    logins: 'Anmeldeversuche',
    tooMany: (what: string, minutes: number) => `Zu viele ${what}. Warte ${minutes === 1 ? '1 Minute' : minutes > 60 ? `${minutes / 60} Stunden` : `${minutes} Minuten`} und versuche es dann noch einmal.`,
  },
  en: {
    logins: 'login attempts',
    tooMany: (what, minutes) => `Too many ${what}. Wait ${minutes === 1 ? '1 minute' : minutes > 60 ? `${minutes / 60} hours` : `${minutes} minutes`} and then try again.`,
  },
});

// shortcut: counts per process, move to the database when a second server runs
const calls = new Map<string, Map<string, number[]>>();
// With more keys than this per rule, the one unused for longest is forgotten.
const MAX_KEYS = 10_000;

/** What pages read in the background of an own account, all together. */
export const OWN_READS: Rule = { name: 'own reads', max: 120, windowMs: 60_000 };

type Limits = readonly (readonly [rule: Rule, key: string])[];

/** Counts a call and says whether it is allowed: at most `max` within any `windowMs`. IPv6 addresses count per /64. */
export const take = (rule: Rule, key: string): boolean => takeAll([[rule, key]]);

/** Counts a call against several limits, or against none of them when one is used up. */
export function takeAll(limits: Limits): boolean {
  const allowed = free(limits);
  for (const [rule, key] of limits) {
    const known = calls.get(rule.name) ?? new Map<string, number[]>();
    calls.set(rule.name, known);
    const bucket = bucketOf(key);
    const recent = recentCalls(rule, bucket);
    if (allowed) recent.push(Date.now());
    // Set anew, so that the map stays ordered by last use.
    known.delete(bucket);
    known.set(bucket, recent);
    if (known.size > MAX_KEYS) known.delete(known.keys().next().value!);
  }
  return allowed;
}

/** Like takeAll, for limits that count only some calls: gives what takes this call out again, or null when one is used up. */
export function reserve(limits: Limits): (() => void) | null {
  const at = Date.now();
  if (!takeAll(limits)) return null;
  return () => {
    for (const [rule, key] of limits) {
      const times = calls.get(rule.name)?.get(bucketOf(key)) ?? [];
      const index = times.findLastIndex((time) => time >= at);
      if (index >= 0) times.splice(index, 1);
    }
  };
}

/** Whether takeAll would allow the call now. Counts nothing. */
export const free = (limits: Limits): boolean => limits.every(([rule, key]) => recentCalls(rule, bucketOf(key)).length < rule.max);

/** They are in the order of time, and mostly there is little to leave out: thousands of calls are looked at often. */
function recentCalls({ name, windowMs }: Rule, bucket: string): number[] {
  const times = calls.get(name)?.get(bucket) ?? [];
  const since = Date.now() - windowMs;
  const first = times.findIndex((time) => time > since);
  return first < 0 ? [] : times.slice(first);
}

/** Like take, but a call too many ends the request with 429. `what` names the calls in the message. */
export function requireTake(
  rule: Rule,
  key: string,
  { setHeaders }: Pick<RequestEvent, 'setHeaders'>,
  what = TEXTS.logins,
): void {
  if (!take(rule, key)) refuseCall(rule, { setHeaders }, what);
}

/** Ends the request with 429. */
export function refuseCall(rule: Rule, { setHeaders }: Pick<RequestEvent, 'setHeaders'>, what: string): never {
  setHeaders({ 'retry-after': String(rule.windowMs / 1000) });
  error(429, TEXTS.tooMany(what, rule.windowMs / 60_000));
}

/** What counts as one visitor: an IPv6 address stands for its /64. */
export const bucketOf = (key: string) => (isIPv6(key) ? ipv6Bucket(key) : key);

/** The /48 of an IPv6 address: a provider can give one household all of it, or a part with many /64. */
export const networkOf = (address: string) => bucketOf(address).split(':').slice(0, 3).join(':');

function ipv6Bucket(address: string): string {
  // The URL parser gives one spelling for every address, but knows no zone such as %eth0.
  const plain = new URL(`http://[${address.split('%')[0]}]`).hostname.slice(1, -1);
  // A server listening on both protocols sees IPv4 clients like this. They would all share one /64.
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(plain);
  if (mapped) return mapped.slice(1).flatMap((part) => [parseInt(part, 16) >> 8, parseInt(part, 16) & 255]).join('.');
  const [head, tail] = plain.split('::').map((side) => side.split(':').filter(Boolean));
  const zeros = Array<string>(8 - head!.length - (tail?.length ?? 0)).fill('0');
  return [...head!, ...zeros, ...(tail ?? [])].slice(0, 4).join(':');
}
