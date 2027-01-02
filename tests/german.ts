// Which words of Fitsune are German, from its own texts.
import { globSync, readFileSync } from 'node:fs';
import { parse } from 'svelte/compiler';
import { isLocale, LOCALES } from '../src/lib/i18n.ts';

/** Only the operator reads these, in the window of the server or in the alarms, and they stay German. */
const OPERATOR = ['src/worker/', 'src/lib/server/alert.ts', 'src/lib/server/backup.ts', 'src/lib/server/migrate.ts', 'src/lib/server/config.ts', 'src/lib/server/rights.ts', 'src/lib/server/seal.ts'];

export const files = globSync('src/**/*.{ts,svelte}').map((file) => file.replaceAll('\\', '/')).filter((file) => !file.endsWith('.d.ts') && !OPERATOR.some((one) => file.startsWith(one)));

type Node = { type: string; [key: string]: unknown };
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';
/** Also a part of them that is written before, as { de, en }. */
const isTexts = (node: Node) =>
  node.type === 'ObjectExpression' && (node.properties as Node[]).length === LOCALES.length && (node.properties as Node[]).every(({ key }) => isLocale((key as { name?: string } | undefined)?.name));

/** The words in the code and in the markup of a file: outside of `texts`, and inside of it for each language. */
export function wordsOf(file: string): { outside: string[]; inside: Record<string, string[]> } {
  const source = readFileSync(file, 'utf8');
  const tree = parse(file.endsWith('.svelte') ? source : `<script lang="ts">\n${source}\n</script>`, { modern: true });
  const outside: string[] = [];
  const inside: Record<string, string[]> = {};
  const walk = (value: unknown, into: string[]): void => {
    if (Array.isArray(value)) return value.forEach((one) => walk(one, into));
    if (!isNode(value)) return;
    if (value.type === 'StyleSheet' || value.type === 'Comment' || value.type === 'ImportDeclaration' || value.type.startsWith('TS') && !/Expression/.test(value.type)) return;
    if (isTexts(value)) {
      for (const property of value.properties as Node[]) {
        const name = (property.key as { name: string }).name;
        walk(property.value, (inside[name] ??= []));
      }
      return;
    }
    if (value.type === 'Literal' && typeof value.value === 'string') into.push(value.value);
    if (value.type === 'TemplateElement') into.push((value.value as { cooked: string }).cooked);
    if (value.type === 'Text') into.push(value.data as string);
    for (const [key, child] of Object.entries(value)) if (key !== 'leadingComments' && key !== 'trailingComments') walk(child, into);
  };
  walk({ ...(tree as unknown as Node), type: 'Root', comments: [], css: null }, outside);
  return { outside, inside };
}

/** Pieces that are words: no addresses, class names or the like. */
export const wordsIn = (text: string) => (text.match(/(?<![\w/=?&#.-])\p{L}{3,}(?![\w/=]|-\p{L})/gu) ?? []).map((word) => word.toLowerCase());
/** Every word that stands in the German texts and in none of the English ones. */
export function germanWords(): Set<string> {
  // Stations are called "Caldari Navy Assembly Plant".
  const [german, english] = [new Set<string>(), new Set(['plant'])];
  for (const file of files) {
    const { outside, inside } = wordsOf(file);
    const all = { de: inside.de ?? [], en: inside.en ?? [] };
    if (/\.(de|en)\.ts$/.test(file)) all[file.endsWith('.de.ts') ? 'de' : 'en'].push(...outside);
    for (const text of all.de) for (const word of wordsIn(text)) german.add(word);
    for (const text of all.en) for (const word of wordsIn(text)) english.add(word);
  }
  return german.difference(english);
}
