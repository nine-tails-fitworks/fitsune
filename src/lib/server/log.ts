const SECRET = /token|secret|cookie|authorization|verifier|password|session|databaseurl|api-?_?key|(ai|own)-?_?key$|^(code|state|key|question|answer)$/i;

/** A key of an AI, whoever provides it, also in the middle of a message. */
const AI_KEY = /sk-ant-[\w-]+|\b(?:sk-|eur_)[\w.-]{8,}/g;

/** For logs that must not repeat content: messages of the database can quote values. */
export const errorCode = (error: unknown): string =>
  (error as { code?: string }).code ?? (error as Error).name;

let heard: ((event: string) => void) | undefined;
/** Hears of every error. `event` is always a fixed word of the code. */
export const onError = (listener: (event: string) => void): void => void (heard = listener);

/** One JSON line per event. Values under secret-looking keys are hidden at any depth. */
export function log(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown> = {}): void {
  const entry = { time: new Date().toISOString(), level, event };
  let line: string;
  try {
    line = JSON.stringify({ ...fields, ...entry }, (key, value: unknown) => {
      if (SECRET.test(key)) return '[hidden]';
      if (typeof value === 'string') return value.replace(AI_KEY, '[hidden]');
      // An Error has no enumerable fields and would be logged as {}.
      if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack, cause: value.cause };
      return value;
    });
  } catch {
    // The user may have been shown this id.
    const id = typeof fields.id === 'string' ? fields.id : undefined;
    line = JSON.stringify({ ...entry, id, unreadable: true });
  }
  console[level](line);
  if (level === 'error') heard?.(event);
}
