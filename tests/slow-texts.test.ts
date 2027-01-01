import { expect, test } from 'vitest';
import { foreignDigits } from '../src/lib/advisor/digits.ts';
import { questionSchema } from '../src/lib/advisor/question.ts';
import { numberIn } from '../src/lib/bench/format.ts';
import { hasLink, pasteProblem } from '../src/lib/bench/texts.ts';
import { NAMES, readFilter, refusedNumbers } from '../src/lib/library/filter.ts';
import { fitsInText, linkIn } from '../src/lib/library/links.ts';
import { quantityIn, readList } from '../src/lib/market/list-text.ts';
import { keySchema } from '../src/lib/server/advisor/key.ts';
import { partIn } from '../src/lib/server/library/youtube.ts';
import { listName } from '../src/lib/server/lists.ts';
import { strangeName } from '../src/lib/server/market/structures.ts';
import { FitImportError, oneLine } from '../src/lib/sim/engine.ts';
import { within } from './limit.ts';

/** What looks at a text from outside on the main thread, where everybody waits for it. `most`: the longest that gets there. */
const READERS: [name: string, read: (text: string) => unknown, most?: number][] = [
  ['linkIn', linkIn],
  ['hasLink', hasLink],
  ['pasteProblem', (text) => pasteProblem(new FitImportError('NOT_A_FIT', ''), text)],
  ['fitsInText', (text) => fitsInText(text, () => false)],
  ['fitsInText with ships only', (text) => fitsInText(text, () => true)],
  ['partIn', partIn],
  ['foreignDigits', (text) => foreignDigits(text, { names: ['Rapid Light Missile Launcher II'], question: '' })],
  ['foreignDigits of the question', (question) => foreignDigits('T2', { names: [], question })],
  ['questionSchema', (text) => questionSchema.safeParse(text)],
  ['keySchema', (text) => keySchema.safeParse(text)],
  ['oneLine', oneLine],
  ['listName', listName],
  ['strangeName', (text) => strangeName.parse(text)],
  ['numberIn', numberIn],
  ['quantityIn', quantityIn],
  // An address has at most 16 KB, and Node refuses a longer one.
  ['readFilter', (text) => { const params = new URLSearchParams(Object.values(NAMES).map((name) => [name, text])); return [readFilter(params), refusedNumbers(params)]; }, 16_384],
  ['readList', (text) => readList(text, () => undefined), 65_536],
  // It leaves out longer lines.
  ['readList with short lines', (text) => readList(text.replaceAll(/.{290}/g, '$&\n'), () => undefined), 65_536],
];
const PARTS = ['\n', '\r\n', ' ', '\t', '[', '{', '(', ',', ', ', '1', '1 ', '0.', 'a', 'x1', ' x1', '[a, ', '[1] ', '%esf/', 'https://', '\u2028', '\u00a0'];

test.each(READERS)('%s reads 500 KB of whatever in less than 100 ms', (name, read, most = 512_000) => {
  let [worst, at] = [0, ''];
  for (const part of PARTS) {
    for (const end of ['', 'x', '\nx']) {
      const text = part.repeat(Math.ceil(most / part.length)).slice(0, most) + end;
      read(text.slice(0, 1000));
      // The better of two: this computer does other things too.
      const ms = Math.min(...[1, 2].map(() => { const start = performance.now(); read(text); return performance.now() - start; }));
      if (ms > worst) [worst, at] = [ms, JSON.stringify(part + end)];
      expect(ms, `${name}: ${at}`).toBeLessThan(within(100));
    }
  }
  if (process.env['TIMES']) console.log(name, worst.toFixed(1), 'ms', at);
});
