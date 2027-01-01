import type { Page } from '@playwright/test';
import { germanWords, wordsIn } from '../german.ts';
import { expect } from './server.ts';

const GERMAN = /[äöüßÄÖÜ„]|\b(der|das|dem|ein|eine|einen|einer|und|oder|nicht|ist|sind|wird|werden|wurde|mit|ohne|von|vom|zum|zur|auf|aus|bei|noch|nur|auch|kein|keine|alle|dein|deine|du|dich|dir|gibt|gerade|wieder|schon|mehr|nach|beim|wenn|dass|diese|dieser|dieses|bis|Teil|Teile|Preis|Preise|Schiff|Suchen|Speichern|Entfernen|Löschen|Neu|Zurück|Tempo|Typ)\b/;

const inLanguage = (sprache: string) => async (page: Page, app: { url: string }): Promise<void> => {
  await page.goto('about:blank');
  await page.context().addCookies([{ name: 'sprache', value: sprache, url: app.url }]);
};
/** From now on every page comes in English. The open one is left first, because it reloads as soon as it notices the other language. */
export const inEnglish = inLanguage('en');
export const inGerman = inLanguage('de');

let words: Set<string> | undefined;
/** Names of the game and short words of tables, which stand in German sentences, too. */
const SAME = new Set(['exp', 'kin', 'therm', 'repairer', 'painter']);
/** Nothing on the page is German, also not what is folded away or only read out. `within`: the parts to look at. `but`: what another part still says in German. */
export async function noGerman(page: Page, { within = 'body', but }: { within?: string; but?: RegExp } = {}): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  const texts = await page.evaluate((within) => {
    const all = [document.title];
    for (const part of document.querySelectorAll(within)) {
      const walker = document.createTreeWalker(part, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let node: Node | null = part; node; node = walker.nextNode()) {
        const element = node instanceof Element ? node : node.parentElement!;
        if (element.closest('script, style, [lang]:not(html)')) continue;
        if (node instanceof Element) for (const name of ['title', 'aria-label', 'aria-valuetext', 'placeholder', 'alt']) all.push(node.getAttribute(name) ?? '');
        else all.push(node.textContent ?? '');
      }
    }
    return all.map((text) => text.trim()).filter(Boolean);
  }, within);
  expect(texts.length).toBeGreaterThan(1);
  // The fake EVE has made up names with umlauts.
  words ??= germanWords();
  const isGerman = (text: string) => GERMAN.test(text) || wordsIn(text).some((word) => words!.has(word) && !SAME.has(word));
  expect(texts.filter((text) => isGerman(text.replaceAll(/Attrappe \S+/g, '')) && !but?.test(text))).toEqual([]);
}
