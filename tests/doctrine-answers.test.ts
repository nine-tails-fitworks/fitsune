import { expect, test } from 'vitest';
import { isWaiting, progressText } from '../src/lib/doctrine/answers.ts';

test('what is calculated is counted, and what took too long ends the wait with a word', () => {
  expect(progressText({ done: 3, of: 5, slow: 0 })).toBe('Wird berechnet: 3 von 5 Antworten.');
  expect(progressText({ done: 3, of: 5, slow: 1 })).toBe('Wird berechnet: 3 von 5 Antworten.');
  expect(isWaiting({ done: 3, of: 5, slow: 1 })).toBe(true);
  expect(isWaiting({ done: 3, of: 5, slow: 2 })).toBe(false);
  expect(progressText({ done: 3, of: 5, slow: 2 })).toBe('2 Antworten haben zu lange gedauert. Lade die Seite in 10 Minuten neu, dann versucht Fitsune es noch einmal.');
  expect(progressText({ done: 4, of: 5, slow: 1 })).toMatch(/^1 Antwort hat zu lange gedauert\./);
  expect(progressText({ done: 5, of: 5, slow: 0 })).toBe('');
});
