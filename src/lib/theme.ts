/** How Fitsune looks. The colours of each stand in styles/app.css. */
export const THEMES = ['werkstatt', 'central'] as const;
export type Theme = (typeof THEMES)[number];
