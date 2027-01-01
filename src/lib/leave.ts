import { goto } from '$app/navigation';
import { thrown } from './bench/thrown.svelte.ts';

const WORKBENCH = /^\/(werkbank|fits\/[0-9a-f-]{36})$/;
/** Pages with fits to open. */
const SOURCES = /^\/(hangar|fits|bibliothek|doktrin|gruppen|berater|teilen|flotte|vergleich|einkauf)(\/|$)/;

/** The pages before this one in this tab, the last one first. Older browsers do not tell. */
const before = () => {
  const { navigation } = globalThis as { navigation?: Navigation };
  const now = navigation?.currentEntry?.index ?? 0;
  return (navigation?.entries() ?? []).slice(0, now).reverse().flatMap(({ url, sameDocument }, i) => (url === null ? [] : [{ url: new URL(url), sameDocument, back: i + 1 }]));
};
const addressOf = ({ pathname, search, hash }: URL) => pathname + (search.startsWith('?/') ? '' : search + hash);

/** The page from which a workbench was opened, whatever workbenches were open in between. Null when it was none with fits. */
export function cameFrom(): string | null {
  const last = before().find(({ url }) => !WORKBENCH.test(url.pathname));
  return last && SOURCES.test(last.url.pathname) ? addressOf(last.url) : null;
}

/** Back to it as it was left, with its place, or to the address as a new page. */
export function leaveTo(address: string): void {
  const there = before().find(({ url }) => url.pathname + url.search + url.hash === address);
  // Another document would not know what was just thrown away.
  if (there && (there.sameDocument || !thrown.it)) history.go(-there.back);
  else void goto(address);
}
