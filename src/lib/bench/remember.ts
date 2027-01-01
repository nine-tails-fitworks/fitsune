// What somebody likes to see, remembered in this browser. Says nothing about who it is, so it outlives a login.

type Key = 'panel' | 'hints' | 'board' | 'place' | 'hubs' | 'values' | 'folded' | 'game';

/** Null also when the browser gives nothing away. */
export function remembered(key: Key): string | null {
  try {
    return localStorage.getItem(`fitsune.${key}`);
  } catch {
    return null;
  }
}

export function remember(key: Key, value: string): void {
  try {
    localStorage.setItem(`fitsune.${key}`, value);
  } catch {
    // Blocked by the browser: then it is only not remembered.
  }
}
