// Names for the next search. In a file of its own, so that whatever ends an access can forget them.
const NAME_MS = 10 * 60_000;
const MAX_NAMES = 10_000;

// shortcut: kept per process. A clean-up in the worker does not reach those of the server, which are gone after 10 minutes.
const names = new Map<string, { name: string; until: number }>();
type Owner = readonly [accountId: string, characterId: number];

/** That of a structure is kept for the character that got it, and only in this account. Without an owner it is for everybody. */
export async function remembered(owner: Owner | null, id: string, ask: () => Promise<string>): Promise<string> {
  const key = `${owner?.join(' ') ?? ''} ${id}`;
  const known = names.get(key);
  if (known && known.until > Date.now()) return known.name;
  const name = await ask();
  names.delete(key);
  const entry = { name, until: Date.now() + NAME_MS };
  names.set(key, entry);
  // Also when nobody searches any more.
  setTimeout(() => names.get(key) === entry && names.delete(key), NAME_MS).unref();
  // The oldest come first.
  if (names.size > MAX_NAMES) names.delete(names.keys().next().value!);
  return name;
}

const keysOf = (accountId: string, characterId?: number) =>
  [...names.keys()].filter((key) => key.startsWith(characterId === undefined ? `${accountId} ` : `${accountId} ${characterId} `));

/** After the commit of what ends the access: a search that is under way looks at the permission once more and forgets its own. */
export const forgetNames = (accountId: string, characterId?: number) => keysOf(accountId, characterId).forEach((key) => names.delete(key));

export const namesKept = (accountId: string) => keysOf(accountId).length;
