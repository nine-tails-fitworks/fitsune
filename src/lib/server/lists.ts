import { z } from 'zod';
import { texts } from '../i18n.ts';
import type { Need } from '../market/loader.ts';
import { MAX_QUANTITY } from '../market/list-text.ts';
import { oneLine } from '../sim/engine.ts';
import type { Query, Sql } from './db.ts';
import { FitRefused } from './fits/store.ts';

export type ListItem = Need & { /** Bought. */ done: boolean };
export type ShoppingList = { id: string; name: string; items: ListItem[] };
/** `open`: so many items are not bought yet. */
export type ListEntry = { id: string; name: string; count: number; open: number };

export const MAX_LISTS = 100;
export const MAX_ITEMS = 500;
export const MAX_NAME = 100;
export const LIST_TEXTS = texts({
  de: {
    /** The same words for a list that does not exist and one of somebody else. */
    unknown: 'Diese Liste oder dieses Teil gibt es nicht.',
    tooLong: (count: number) => `Auf eine Liste passen höchstens ${MAX_ITEMS} verschiedene Teile. Das wären ${count}.`,
    tooMany: `Du hast schon ${MAX_LISTS} Listen. Lösche eine, bevor du eine neue anlegst.`,
    tooMuch: 'Von einem Teil gehen höchstens 1 Milliarde Stück auf eine Liste.',
  },
  en: {
    unknown: 'This list or this part does not exist.',
    tooLong: (count) => `A list holds at most ${MAX_ITEMS} different parts. That would be ${count}.`,
    tooMany: `You already have ${MAX_LISTS} lists. Delete one before you create a new one.`,
    tooMuch: 'A list holds at most 1 billion pieces of one part.',
  },
});
export const listIdSchema = z.uuid();
/** The database counts characters, and JavaScript counts some of them twice. */
export const listName = (text: string) => oneLine([...oneLine(text)].slice(0, MAX_NAME).join(''));

/** The one that was changed last comes first. */
export async function listLists(sql: Query, accountId: string): Promise<ListEntry[]> {
  return sql<ListEntry[]>`
    select id, name, count(type_id)::int as count, (count(type_id) filter (where not done))::int as open
    from shopping_list left join shopping_item on list_id = id
    where account_id = ${accountId} group by id order by updated_at desc, id`;
}

/** Null: no such list in this account. */
export async function getList(sql: Query, accountId: string, listId: string): Promise<ShoppingList | null> {
  const [list] = await sql<Omit<ShoppingList, 'items'>[]>`select id, name from shopping_list where id = ${listId} and account_id = ${accountId}`;
  if (!list) return null;
  const items = await sql<ListItem[]>`
    select type_id as type, quantity, done from shopping_item join shopping_list on id = list_id
    where list_id = ${listId} and account_id = ${accountId} order by position`;
  return { ...list, items: [...items] };
}

/**
 * Puts items on a new list or on one that is there, and gives its id. What is on it already gets more, and what was bought
 * is needed again with the new number only. Null: no such list in this account. Throws FitRefused when it gets too long.
 */
export async function addItems(sql: Sql, accountId: string, target: { listId: string } | { name: string }, items: Need[]): Promise<string | null> {
  const tooLong = (count: number) => new FitRefused(409, LIST_TEXTS.tooLong(count));
  if (items.length > MAX_ITEMS) throw tooLong(items.length);
  return sql.begin(async (tx) => {
    // Two at once would both find room for one more.
    await tx`select from account where id = ${accountId} for update`;
    let listId: string;
    if ('listId' in target) {
      ({ listId } = target);
      const { count } = await tx`update shopping_list set updated_at = now() where id = ${listId} and account_id = ${accountId}`;
      if (count === 0) return null;
    } else {
      const [row] = await tx<{ count: number }[]>`select count(*)::int as count from shopping_list where account_id = ${accountId}`;
      if (row!.count >= MAX_LISTS) throw new FitRefused(409, LIST_TEXTS.tooMany);
      const [created] = await tx<{ id: string }[]>`insert into shopping_list (account_id, name) values (${accountId}, ${listName(target.name)}) returning id`;
      listId = created!.id;
    }
    const [before] = await tx<{ next: number }[]>`select coalesce(max(position) + 1, 0) as next from shopping_item where list_id = ${listId}`;
    await tx`insert into shopping_item ${tx(items.map(({ type, quantity }, i) => ({ list_id: listId, type_id: type, position: before!.next + i, quantity })))}
      on conflict (list_id, type_id) do update set done = false,
        quantity = case when shopping_item.done then 0 else shopping_item.quantity end + excluded.quantity`;
    const [after] = await tx<{ count: number; most: number }[]>`
      select count(*)::int as count, max(quantity) as most from shopping_item where list_id = ${listId}`;
    if (after!.count > MAX_ITEMS) throw tooLong(after!.count);
    if (after!.most > MAX_QUANTITY) throw new FitRefused(409, LIST_TEXTS.tooMuch);
    return listId;
  });
}

/** False for an item that is not on a list of this account. */
export async function tickItem(sql: Query, accountId: string, listId: string, type: number, done: boolean): Promise<boolean> {
  const { count } = await sql`
    update shopping_item set done = ${done} from shopping_list
    where id = list_id and account_id = ${accountId} and list_id = ${listId} and type_id = ${type}`;
  return count > 0;
}

/** What was bought is needed again when it has to be more: then `again`. False for an item that is not on a list of this account. */
export async function setQuantity(sql: Query, accountId: string, listId: string, { type, quantity }: Need): Promise<{ again: boolean } | false> {
  const [changed] = await sql<{ again: boolean }[]>`
    with old as (
      select list_id, type_id, done and quantity < ${quantity} as again from shopping_item join shopping_list on id = list_id
      where account_id = ${accountId} and list_id = ${listId} and type_id = ${type} for update of shopping_item)
    update shopping_item set quantity = ${quantity}, done = done and not again from old
    where shopping_item.list_id = old.list_id and shopping_item.type_id = old.type_id returning again`;
  return changed ?? false;
}

/** False for an item that is not on a list of this account. */
export async function removeItem(sql: Query, accountId: string, listId: string, type: number): Promise<boolean> {
  const { count } = await sql`
    delete from shopping_item using shopping_list
    where id = list_id and account_id = ${accountId} and list_id = ${listId} and type_id = ${type}`;
  return count > 0;
}

/** False for a list that is not in this account. `name` comes from listName and is not empty. */
export async function renameList(sql: Query, accountId: string, listId: string, name: string): Promise<boolean> {
  return (await sql`update shopping_list set name = ${name} where id = ${listId} and account_id = ${accountId}`).count > 0;
}

/** False for a list that is not in this account. */
export async function deleteList(sql: Query, accountId: string, listId: string): Promise<boolean> {
  return (await sql`delete from shopping_list where id = ${listId} and account_id = ${accountId}`).count > 0;
}
