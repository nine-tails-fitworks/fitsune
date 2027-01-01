// Sorts and filters the rows of a small table in the browser. The library is too large for that and asks the server.
import { tag } from '../i18n.ts';
import { thousands } from '../library/filter.ts';

export type Column<Row> = {
  key: string;
  title: string;
  /** Null when it is not known. */
  of: (row: Row) => string | number | null;
  /** What the filter looks through for a number that is no amount, such as a time. */
  shown?: (row: Row) => string;
  /** A number as it is shown. Without it: no decimals. */
  round?: (value: number) => number;
  /** The lowest number is the best one and comes first. */
  low?: true;
};
/** What stands in the fields. */
export type Wanted = { text?: string; from?: string; to?: string };
export type Asked = { /** The key of a column. Null: as the rows came. */ by: string | null; turned: boolean; filters: Record<string, Wanted> };

/** What a click on the head of a column does. */
export const sortedBy = (asked: Asked, key: string): Asked => ({ ...asked, by: key, turned: asked.by === key && !asked.turned });
export const isFilled = ({ text = '', from = '', to = '' }: Wanted = {}) => (text + from + to).trim() !== '';
/** Somebody has written something that is no number. */
export const unread = (text = '') => text.trim() !== '' && thousands(text) === undefined;
/** It asks for more than it allows. */
export const isTurned = ({ from = '', to = '' }: Wanted = {}) => thousands(from)! > thousands(to)!;
/** Whether the values go up from the first row to the last. */
export const rises = <Row>({ of, low }: Column<Row>, rows: Row[], turned: boolean) => (low || rows.some((row) => typeof of(row) === 'string')) !== turned;

/** Equal rows keep their order, and what is not known comes last in both directions. */
export function arrange<Row>(rows: Row[], columns: Column<Row>[], { by, turned, filters }: Asked): Row[] {
  const left = rows.filter((row) =>
    columns.every(({ key, of, shown, round = Math.round }) => {
      const wanted = filters[key];
      if (!wanted || !isFilled(wanted)) return true;
      const value = shown?.(row) ?? of(row);
      if (typeof value === 'string') return value.toLowerCase().includes((wanted.text ?? '').trim().toLowerCase());
      const [from, to] = [thousands(wanted.from ?? ''), thousands(wanted.to ?? '')];
      if (from === undefined && to === undefined) return true;
      return value !== null && round(value) >= (from ?? 0) && round(value) <= (to ?? Infinity);
    }),
  );
  const column = columns.find(({ key }) => key === by);
  if (!column) return left;
  const sign = rises(column, rows, turned) ? 1 : -1;
  return left.toSorted((one, other) => {
    const [a, b] = [column.of(one), column.of(other)];
    if (a === null || b === null) return Number(a === null) - Number(b === null);
    return sign * (typeof a === 'string' ? a.localeCompare(String(b), tag()) : a - Number(b));
  });
}
