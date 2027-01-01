// Tells the operator on Discord that something is wrong. The only way out that players do not know of, so nothing in these
// texts comes from them: no names, no ids, only counts and fixed words of the log.
import { getConfig } from './config.ts';
import { errorCode, log, onError } from './log.ts';

const TEXTS = {
  backup: () => 'Seit über 26 Stunden gibt es keine neue Sicherung der Datenbank. Sieh im Log des Dienstes nach, der sichert.',
  errors: (event: string) => `Mindestens ${ERRORS} Fehler in ${WITHIN_MS / 60_000} Minuten, zuletzt „${event}“. Die Einzelheiten stehen im Log.`,
  'game data': () => 'Neue Spieldaten wurden abgelehnt. Fitsune rechnet mit den bisherigen weiter. Der Grund steht im Log unter „sde update“.',
};
const ERRORS = 10;
const WITHIN_MS = 10 * 60_000;
/** The same is not said again before that. */
const REST_MS = 6 * 3_600_000;

const told = new Map<keyof typeof TEXTS, number>();

/** Never fails: whoever calls it has a problem already. */
export async function alert(kind: keyof typeof TEXTS, event = '', fetch: typeof globalThis.fetch = globalThis.fetch): Promise<void> {
  const { alertUrl, origin } = getConfig();
  if (alertUrl === null || Date.now() < (told.get(kind) ?? -Infinity) + REST_MS) return;
  told.set(kind, Date.now());
  try {
    const response = await fetch(alertUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: `Fitsune (${origin.host}): ${TEXTS[kind](event)}`, allowed_mentions: { parse: [] } }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`status ${response.status}`);
  } catch (error) {
    // Tried again with the next reason. The address is a secret, so only the code. A warning, or it would count as one more error.
    told.delete(kind);
    log('warn', 'alert not sent', { kind, reason: errorCode(error) });
  }
}

/** From now on many errors in the log of this process raise an alert. */
export function watchErrors(): void {
  let times: number[] = [];
  onError((event) => {
    const now = Date.now();
    times = [...times, now].filter((time) => time > now - WITHIN_MS).slice(-ERRORS);
    if (times.length === ERRORS) void alert('errors', event);
  });
}
