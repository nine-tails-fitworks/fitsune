import { expect, test } from 'vitest';
import { hasLink } from '../src/lib/bench/texts.ts';
import { fitsInText as fitsIn, linkIn } from '../src/lib/library/links.ts';
import { RIFTER } from './helpers.ts';
import { within } from './limit.ts';

const fitsInText = (text: string) => fitsIn(text, (name) => name === 'Rifter');

const VIDEO = 'aB3-_xYz019';

test.each([
  ['https://zkillboard.com/kill/130000001/', 130000001],
  ['https://zkillboard.com/kill/130000001', 130000001],
  ['  https://www.zkillboard.com/kill/130000001/?x=1#top \n', 130000001],
  ['HTTPS://ZKILLBOARD.COM/kill/7/', 7],
  ['zkillboard.com/kill/7/', 7],
  [' www.zkillboard.com/kill/7', 7],
])('%j is a killmail', (text, kill) => expect(linkIn(text)).toEqual({ kill }));

test.each([
  `https://youtube.com/watch?v=${VIDEO}`,
  `https://www.youtube.com/watch?v=${VIDEO}&list=PL0123456789&t=42s`,
  `https://m.youtube.com/watch?app=desktop&v=${VIDEO}`,
  `https://youtu.be/${VIDEO}?si=abc`,
  `https://www.youtube.com/shorts/${VIDEO}`,
  `https://www.youtube.com/live/${VIDEO}/`,
  `youtu.be/${VIDEO}`,
  `m.youtube.com/watch?v=${VIDEO}`,
])('%j is a video', (text) => expect(linkIn(text)).toEqual({ video: VIDEO }));

test.each([
  ['https://zkillboard.com.example.org/kill/1/', 'zkillboard.com.example.org'],
  ['https://zkillboard.com@example.org/kill/1/', 'example.org'],
  ['https://example.org\\@zkillboard.com/kill/1/', 'example.org'],
  ['https://name@zkillboard.com/kill/1/', 'zkillboard.com'],
  ['https://name:word@zkillboard.com/kill/1/', 'zkillboard.com'],
  ['https://zkillboard.com:8443/kill/1/', 'zkillboard.com'],
  ['https://zkillboard.com./kill/1/', 'zkillboard.com.'],
  ['https://api.zkillboard.com/kill/1/', 'api.zkillboard.com'],
  ['https://zkillboаrd.com/kill/1/', 'xn--zkillbord-26g.com'],
  ['https://zkillboard.com/character/1/', 'zkillboard.com'],
  ['https://zkillboard.com/kill/0/', 'zkillboard.com'],
  ['https://zkillboard.com/kill/1e5/', 'zkillboard.com'],
  ['https://zkillboard.com/kill/-1/', 'zkillboard.com'],
  ['https://zkillboard.com/kill/99999999999999999999/', 'zkillboard.com'],
  ['https://zkillboard.com/kill/1/../../api/history/', 'zkillboard.com'],
  ['https://zkillboard.com/kill/1%2F..%2F2/', 'zkillboard.com'],
  ['https://www.youtube.com/playlist?list=PL0123456789', 'www.youtube.com'],
  [`https://www.youtube.com/watch?v=${VIDEO},x`, 'www.youtube.com'],
  ['https://www.youtube.com/watch?v=short', 'www.youtube.com'],
  [`https://www.youtube.com.example.org/watch?v=${VIDEO}`, 'www.youtube.com.example.org'],
  [`https://music.youtube.com/watch?v=${VIDEO}`, 'music.youtube.com'],
  [`https://youtu.be:444/${VIDEO}`, 'youtu.be'],
  [`https://youtu.be/${VIDEO}/more`, 'youtu.be'],
  ['https://127.0.0.1/kill/1/', '127.0.0.1'],
  ['https://example.org/', 'example.org'],
  ['zkillboard.com/character/1/', 'zkillboard.com'],
])('%j is another address', (text, host) => {
  const link = linkIn(text) as { other: string };
  expect(Object.keys(link)).toEqual(['other']);
  if (host !== 'xn--zkillbord-26g.com') expect(link.other).toBe(host);
  else expect(link.other).toMatch(/^xn--/);
});

test.each([
  '', RIFTER, 'http://zkillboard.com/kill/1/', 'zkillboard.com@example.org/kill/1/', 'api.zkillboard.com/kill/1/', 'example.org/', 'zkillboard.com/kill/1/ danke', 'javascript:alert(1)//https://zkillboard.com/kill/1/',
  'Sieh mal: https://zkillboard.com/kill/1/', 'https://zkillboard.com/kill/1/ danke', 'https://zkillboard.com/kill/1/\nhttps://zkillboard.com/kill/2/', 'https://', 'https://[/',
])('%j is no address', (text) => expect(linkIn(text)).toBeNull());

test('finds a fit between other text and the links to killmails', () => {
  const text = `Mein neues Video! Links: https://example.org/kill/9/ und https://zkillboard.com.example.org/kill/8/\r\n\r\nDer Fit:\r\n${RIFTER.replaceAll('\n', '\r\n')}\r\n\r\nVerluste (https://zkillboard.com/kill/11/), https://zkillboard.com/kill/12/. Nochmal: https://zkillboard.com/kill/11/`;
  const { eft, kills } = fitsInText(text);
  // Whoever knows the parts cuts off what is behind them.
  expect(eft).toEqual([text.slice(text.indexOf('[')).replaceAll('\r', '')]);
  expect(kills).toEqual([11, 12]);
});

test('a link to a killmail inside of another address and one with too long a number are none', () => {
  const inside = ['https://example.org/?to=https://zkillboard.com/kill/21/', 'https://example.org/https://zkillboard.com/kill/22/', 'x@https://zkillboard.com/kill/23/', 'www.https://zkillboard.com/kill/24/'];
  expect(fitsInText(inside.join('\n')).kills).toEqual([]);
  expect(fitsInText('https://zkillboard.com/kill/9234567890123456/ https://zkillboard.com/kill/123456789012345/').kills).toEqual([123456789012345]);
});

test('an address does not end a fit', () => {
  const [head, ...rest] = RIFTER.split('\n');
  const text = [head, 'https://example.org/', ...rest].join('\n');
  expect(fitsInText(text).eft).toEqual([text]);
});

test.each(['http://zkillboard.com/kill/1/', 'zkillboard.com/kill/1/', '<https://zkillboard.com/kill/1/>', 'https://zkillboard.com/kill/1/ danke', 'Sieh mal: https://youtu.be/abcdefghijk'])('%j has a link', (text) => expect(hasLink(text)).toBe(true));
test.each([`${RIFTER}\nhttps://example.org/`, `Mein Fit https://example.org/\n${RIFTER}`, '{"name":"https://example.org/"}', 'Rifter', ''])('%j is no link with something around it', (text) => expect(hasLink(text)).toBe(false));

test('finds two fits, and what looks like a header is none', () => {
  const second = RIFTER.replace('Example', 'Second');
  expect(fitsInText(`${RIFTER}\n\n${second}`).eft).toEqual([RIFTER, second]);
  expect(fitsInText('[Musik]\n[Empty High slot]\nmitten [Rifter, x] im Satz\n[a, b').eft).toEqual([]);
});

test.each(['[00:12] Gyros', '[1:02:03] Ende', '[1] Einleitung', '[Musik]', '[Rifter ohne Komma]', '[Rifter, B', '[Rifter, C] :)', '[Riftr, D]', '[Mid, high]', 'Rigs [T1, billig]'])('%j is no fit, and what follows it stays with the one before it', (heading) => {
  const [first, second] = ['[Rifter, A]\nDamage Control I [1]\n\n[1] Damage Control I\nMutaplasmid', '[Rifter, Z]\nDamage Control I'];
  // The mark of the mutated module is taken, so a heading has another one.
  const line = heading.replace('[1] ', '[2] ');
  const { eft } = fitsInText(`${heading}\nGyrostabilizer I\n\n${first}\n\n${line}\nGyrostabilizer I\n\n${second}`);
  expect(eft).toEqual([`${first}\n\n${line}\nGyrostabilizer I`, second]);
  // They do not take the places of fits either.
  expect(fitsInText(`${`${heading}\n`.repeat(20)}${second}`).eft).toEqual([second]);
});

test('a fit behind a time stamp or a sign on the line of its head is found', () => {
  expect(fitsInText(`[00:12] [Rifter, A]\nDamage Control I\n1:02:03 [Rifter, B]\nGyrostabilizer I\n**[Rifter, C]**\nDamage Control I`).eft)
    .toEqual(['[Rifter, A]\nDamage Control I', '[Rifter, B]\nGyrostabilizer I', '[Rifter, C]\nDamage Control I']);
});

test('at most 10 together, and the fits come first', () => {
  const kills = Array.from({ length: 12 }, (_, i) => `https://zkillboard.com/kill/${i + 1}/`).join(' ');
  expect(fitsInText(kills).kills).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const fits = Array.from({ length: 8 }, (_, i) => `[Rifter, ${i}]\nDamage Control I`).join('\n\n');
  const both = fitsInText(`${kills}\n${fits}`);
  expect([both.eft.length, both.kills]).toEqual([8, [1, 2]]);
  expect(fitsInText(`${fits}\n\n${fits.replaceAll(', ', ', b')}\n${kills}`)).toMatchObject({ eft: { length: 10 }, kills: [] });
});

test.each(['a', '[', '[a,', ' ', '\n', 'https://', 'https://zkillboard.com/kill/', '[a, b]\n', ')', '[a, '.repeat(20) + '\n'])('5,000 characters of %j take less than 50 ms', (part) => {
  const text = part.repeat(5000).slice(0, 5000);
  fitsInText(text);
  const start = performance.now();
  fitsInText(text);
  expect(performance.now() - start).toBeLessThan(within(50));
});
