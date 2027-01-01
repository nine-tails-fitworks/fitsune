// What a text from a stranger points to. Nobody opens an address from here: only the number or id in it is used.
import { splitFits } from '../doctrine/text.ts';

export const VIDEO_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'];
/** Of the description of one video. */
const MOST = 10;

/** What browsers show as an address, without https. */
const BARE = /^(?:(?:www\.)?zkillboard\.com|(?:www\.|m\.)?youtube\.com|youtu\.be)\//i;

/** `other` is the host of an address Fitsune does not open. Null for a text that is not exactly one https address. */
export function linkIn(text: string): { kill: number } | { video: string } | { other: string } | null {
  const bare = text.trim();
  const given = BARE.test(bare) ? `https://${bare}` : bare;
  if (!/^https:\/\/\S+$/i.test(given) || !URL.canParse(given)) return null;
  const { hostname, pathname, port, username, password, searchParams } = new URL(given);
  const other = { other: hostname };
  if (port || username || password) return other;
  if (hostname === 'zkillboard.com' || hostname === 'www.zkillboard.com') {
    const kill = /^\/kill\/([1-9]\d{0,14})\/?$/.exec(pathname)?.[1];
    return kill ? { kill: Number(kill) } : other;
  }
  if (!VIDEO_HOSTS.includes(hostname)) return other;
  const video = hostname === 'youtu.be' ? /^\/([^/]+)\/?$/.exec(pathname)?.[1] : pathname === '/watch' ? searchParams.get('v') : /^\/(?:shorts|live)\/([^/]+)\/?$/.exec(pathname)?.[1];
  return video && /^[\w-]{11}$/.test(video) ? { video } : other;
}

/**
 * The fits in a text with other things around them, and the killmails it links to: at most 10 together, the fits first.
 * What somebody has written below an EFT is still there. An address does not end it: parts can follow, and without them it
 * would be another fit. Nor does a header without a real ship, a broken one, a heading or a time stamp `[00:12] …`: whoever knows the parts sees whether
 * some follow.
 */
export function fitsInText(text: string, isShip: (name: string) => boolean): { eft: string[]; kills: number[] } {
  const all: string[][] = [];
  for (const block of splitFits(text, isShip).fits) {
    const hull = /^\[([^[\],]+),[^\]]*\](?:\n|$)/.exec(block)?.[1];
    if (hull !== undefined && isShip(hull)) all.push([block]);
    else all.at(-1)?.push(block);
  }
  const eft = all.slice(0, MOST).map((blocks) => blocks.join('\n\n'));
  const links = text.matchAll(/(?<![\w.@/=-])https:\/\/(?:www\.)?zkillboard\.com\/kill\/\d{1,15}(?!\d)/gi);
  const kills = [...links].flatMap(([address]) => {
    const link = linkIn(address);
    return link && 'kill' in link ? [link.kill] : [];
  });
  return { eft, kills: [...new Set(kills)].slice(0, MOST - eft.length) };
}
