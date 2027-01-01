/** Why nothing has changed. `amount`: because of the number. */
export type Problem = { text: string; amount: boolean };

/** What is written in a field for a quantity, NaN when it is none. */
export function amountIn(text: string): number {
  return /^\s*0*[1-9]\d*\s*$/.test(text) ? Number(text) : NaN;
}
