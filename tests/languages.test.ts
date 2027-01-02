// Every text a player reads stands in `texts({ de, en })` or in a file for one language. This finds what stands elsewhere, and
// what was left in German for the English pages.
import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { localeFor, readLocaleFrom, tag, texts, type Locale } from '../src/lib/i18n.ts';
import { isk, iskShort, number, numberIn, percent } from '../src/lib/bench/format.ts';
import { left } from './languages-left.ts';
import { files, germanWords, wordsIn, wordsOf } from './german.ts';

const GERMAN = /[äöüßÄÖÜ„]|\b(der|die|das|den|dem|des|ein|eine|einen|einer|und|oder|nicht|ist|sind|wird|werden|wurde|mit|ohne|von|vom|zum|zur|für|auf|aus|bei|noch|nur|auch|kein|keine|alle|dein|deine|du|dich|dir|hier|gibt|gerade|wieder|schon|mehr|nach|beim|wenn|dass|diese|dieser|dieses)\b/i;
/** Words of both languages. */
const BOTH = /\b(die|den|an|am|in|des)\b/gi;

/** Addresses and the names of elements stay as they are. */
const IN_ADDRESS = /^(mit|keine|deine-fits)$|\bverbaut=mit\b/;
const isGerman = (text: string) => GERMAN.test(text.replace(IN_ADDRESS, '').replace(BOTH, ''));

test('no German stands outside of the texts, none in the English ones, and nothing always counts in German', () => {
  const wrong: Record<string, string[]> = {};
  const words = germanWords();
  expect(words.size).toBeGreaterThan(1000);
  /** The short words of a table are the same in both. What begins small is an address or a kind. */
  const isWord = (text: string) => /^\p{Lu}/u.test(text) && !/^(Therm|Kin|Exp)$|Assembly Plant$/.test(text) && wordsIn(text).some((word) => words.has(word));
  for (const file of files) {
    const { outside, inside } = wordsOf(file);
    const found = [
      ...(/\.de\.ts$/.test(file) ? [] : outside.filter((text) => isGerman(text) || isWord(text))),
      ...Object.entries(inside).flatMap(([name, all]) => (name === 'de' ? [] : all.filter(isGerman).map((text) => `${name}: ${text}`))),
    ];
    if (found.length > 0) wrong[file] = found;
  }
  if (process.env.SHOW) for (const [file, found] of Object.entries(wrong)) if (file.includes(process.env.SHOW)) console.log(file, found);
  for (const file of files) {
    if (!['src/lib/i18n.ts', 'src/lib/server/language.ts'].includes(file) && /'de(-DE)?'\s*[,)]/.test(readFileSync(file, 'utf8'))) (wrong[file] ??= []).push('has a fixed language for numbers, dates or sorting');
  }
  expect(Object.keys(wrong).filter((file) => !left.includes(file)), JSON.stringify(wrong, null, 1).slice(0, 4000)).toEqual([]);
  // The list only gets shorter.
  expect(left.filter((file) => !(file in wrong)), 'done, take it off tests/languages-left.ts').toEqual([]);
}, 60_000);

test('no style looks for a text that a player reads', () => {
  const styles = [...files.filter((file) => file.endsWith('.svelte')).map((file) => [file, /<style>[^]*/.exec(readFileSync(file, 'utf8'))?.[0] ?? '']), ...globSync('src/**/*.css').map((file) => [file, readFileSync(file, 'utf8')])];
  expect(styles.filter(([, style]) => /\[(title|alt|placeholder|aria-label|aria-valuetext|aria-description)[*^$~|]?=/.test(style!)).map(([file]) => file)).toEqual([]);
});

test.each<[string | undefined, string | null, Locale]>([
  [undefined, null, 'en'],
  [undefined, '*', 'en'],
  [undefined, 'de-AT,de;q=0.9,en;q=0.8', 'de'],
  [undefined, 'fr-FR,fr;q=0.9,de;q=0.4,en;q=0.7', 'en'],
  [undefined, 'en;q=0,de;q=0.1', 'de'],
  [undefined, 'zh-CN,zh', 'en'],
  [undefined, ';;q=,,q=9;de', 'en'],
  ['en', 'de', 'en'],
  ['de', 'en', 'de'],
  ['<script>', 'de', 'de'],
])('chosen %s, browser %s: %s', (chosen, accepted, locale) => expect(localeFor(chosen, accepted)).toBe(locale));

test('texts, numbers and dates follow the language that is asked for', () => {
  const words = texts({ de: { some: { hello: 'Hallo' }, count: (n: number) => `${n} Teile` }, en: { some: { hello: 'Hello' }, count: (n) => `${n} parts` } });
  const all = () => [words.some.hello, words.count(2), tag(), number(1234.5, 1), percent(0.5), iskShort(1_320_000_000), isk(1234567), numberIn('1,500'), numberIn('1.500'), numberIn('1.234,5'), numberIn('1,234.5')];
  let now: Locale = 'de';
  readLocaleFrom(() => now);
  try {
    expect(all()).toEqual(['Hallo', '2 Teile', 'de-DE', '1.234,5', '50 %', '1,32\u00a0Mrd.', '1.234.567', 1.5, 1500, 1234.5, NaN]);
    now = 'en';
    expect(all()).toEqual(['Hello', '2 parts', 'en-GB', '1,234.5', '50%', '1.32B', '1,234,567', 1500, 1.5, NaN, 1234.5]);
    expect(Object.entries(texts({ de: { a: 'eins' }, en: { a: 'one' } }))).toEqual([['a', 'one']]);
  } finally {
    readLocaleFrom(() => 'de');
  }
});
