/** How Fitsune looks. The colours of each stand in styles/app.css. */
export const THEMES = ['werkstatt', 'central'] as const;
export type Theme = (typeof THEMES)[number];
/** For a link from another site: any page of Fitsune with ?theme=central looks like that from then on. */
export const THEME_PARAM = 'theme';
const IN_LINKS: Record<string, Theme> = { central: 'central', workshop: 'werkstatt', werkstatt: 'werkstatt' };

export const isTheme = (text: unknown): text is Theme => THEMES.some((one) => one === text);
/** What the player has chosen, else the workshop. */
export const themeOf = (chosen: string | undefined): Theme => (isTheme(chosen) ? chosen : 'werkstatt');
export const themeInLink = (url: URL): Theme | undefined => {
  const name = url.searchParams.get(THEME_PARAM)?.toLowerCase() ?? '';
  return Object.hasOwn(IN_LINKS, name) ? IN_LINKS[name] : undefined;
};
