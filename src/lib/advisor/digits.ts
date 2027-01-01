/** Where the digits in an answer may come from: `names` from the game data that the AI has been given, and the question. */
export type Known = { names: string[]; question: string };

/** Chinese numbers are letters, so all of these characters count. */
const NUMBER = /[\p{N}\p{Script=Han}]/u;
const LEVELS = ['T1', 'T2', 'T3'];
/** What stands behind a tier in both languages: T5s, T5's and T5er are T5. */
const ENDING = /(?:['’]?s|er)?/;
const TIER = new RegExp(`^(T\\p{Nd})${ENDING.source}$`, 'iu');

/**
 * The numbers in a text of the AI that neither the game data nor the player have given. Every kind of digit counts, words
 * such as "zwanzig" do not.
 */
export function foreignDigits(text: string, { names, question }: Known): string[] {
  // Invisible characters would split a number.
  const [plain, asked] = [text, question].map((one) => one.replace(/\p{Cf}/gu, ''));
  const written = asked!.match(/[\p{L}\p{N}]+(?:[-.,'’/][\p{L}\p{N}]+)*/gu) ?? [];
  // Only what is in the text gets a pattern: a question can bring thousands of names.
  const lower = plain!.toLowerCase();
  const allowed = [...new Set([...names, ...LEVELS, ...written, ...written.flatMap((word) => word.split('-'))].map((name) => TIER.exec(name)?.[1] ?? name))].filter((name) => NUMBER.test(name) && lower.includes(name.toLowerCase()));
  // The longest first, because it can contain another one.
  const rest = allowed.sort((a, b) => b.length - a.length).reduce((left, name) => left.replace(whole(name), ' '), plain!);
  // From the start of a word only, or a long one without a digit would be tried from each of its letters.
  return rest.match(/(?<![\p{L}\p{N}])[\p{L}\p{N}]*[\p{N}\p{Script=Han}][\p{L}\p{N}]*(?:[.,'’][\p{N}]+)*/gu) ?? [];
}

/** A text with its numbers as the other language writes them, with comma and point changed: 1.200,5 is 1,200.5 there. */
export const otherWay = (text: string): string => text.replace(/\p{N}+(?:[.,]\p{N}+)+/gu, (number) => number.replace(/[.,]/g, (sign) => (sign === ',' ? '.' : ',')));

/** The name, but not as a part of a longer number. */
function whole(name: string): RegExp {
  const left = /(?<![\p{L}\p{N}]|\p{N}[.,'’])/u;
  // Players write "AutoCannon IIs".
  const right = NUMBER.test([...name].at(-1)!) ? /(?![\p{L}\p{N}]|[.,'’]\p{N})/u : /(?!\p{N})/u;
  return new RegExp(`${left.source}${name.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}${TIER.test(name) ? ENDING.source : ''}${right.source}`, 'giu');
}
