// The fits of an account or of a character in the game as their page shows them: searched, filtered and in groups.
import { z } from 'zod';
import { CATEGORIES, CATEGORY_IDS, UNKNOWN_CLASS, type Category } from '../hangar/categories.ts';
import { locale, tag, texts } from '../i18n.ts';

export type ListedFit = {
  /** Text of players. */
  name: string;
  shipTypeId: number;
  ship: string;
  /** The class, as EVE calls it. */
  group: string;
  category: Category;
  tags?: string[];
  /** Whose it is. Without it, one's own. `name` is the one of the group. */
  from?: { source: Exclude<Source, 'eigene'>; id: string; name: string; doctrine: string };
};

/** Where a fit comes from, as the address says it. */
export const SOURCES = texts({
  de: { eigene: 'Eigene', corp: 'Corporation', allianz: 'Allianz', kreis: 'Freundeskreise' },
  en: { eigene: 'My own', corp: 'Corporation', allianz: 'Alliance', kreis: 'Circles of friends' },
});
export type Source = 'eigene' | 'corp' | 'allianz' | 'kreis';
const SOURCE_IDS = ['eigene', 'corp', 'allianz', 'kreis'] as const satisfies Source[];

export const FIT_GROUPINGS = texts({
  de: { keine: 'Nein', klasse: 'Schiffstyp', kategorie: 'Kategorie', herkunft: 'Herkunft' },
  en: { keine: 'No', klasse: 'Ship class', kategorie: 'Category', herkunft: 'Source' },
});
/** At once. Each more click brings as many again. */
const SHOWN = 24;
/** On a phone, where each card is a line. The style of Board.svelte hides the others. */
export const PHONE_SHOWN = 5;
/** Enough for all fits an account can have. */
const MOST_SHOWN = 100;
/** Before the names in the address about the fits in the game, because both lists have the same filters. */
export const GAME = 'spiel-';

const viewSchema = z.object({
  q: z.string().trim().max(200).catch(''),
  gruppe: z.enum(Object.keys(FIT_GROUPINGS) as (keyof typeof FIT_GROUPINGS)[]).catch('keine'),
  herkunft: z.enum(SOURCE_IDS).optional().catch(undefined),
  kategorie: z.enum(CATEGORY_IDS).optional().catch(undefined),
  // The name of a class is the same in both languages, but for the one that has none.
  typ: z.string().max(100).transform((typ) => (Object.values(UNKNOWN_CLASS).includes(typ) ? UNKNOWN_CLASS[locale()] : typ)).optional().catch(undefined),
  zeigen: z.string().regex(/^[1-9]\d{0,2}$/).transform((times) => Math.min(Number(times), MOST_SHOWN)).catch(1),
});
export type FitView = z.infer<typeof viewSchema>;
/** What cannot be read in an address counts as not chosen. */
export const readFitView = (params: URLSearchParams, prefix = ''): FitView =>
  viewSchema.parse(Object.fromEntries([...params].flatMap(([name, value]) => (name.startsWith(prefix) ? [[name.slice(prefix.length), value]] : []))));

export type FitGroup<F> = { key: string; title: string; count: number; fits: F[] };

/** In the order they come. `typ` is left out of the answer when no fit is of that class. */
export function groupFits<F extends ListedFit>(fits: F[], view: FitView) {
  const wanted = view.q.toLowerCase().split(/\s+/).filter(Boolean);
  const typ = fits.some(({ group }) => group === view.typ) ? view.typ : undefined;
  const classes = new Map<string, number>();
  const sources = new Map<Source, number>();
  const found: F[] = [];
  for (const fit of fits) {
    if (view.kategorie && fit.category !== view.kategorie) continue;
    const text = [fit.name, fit.ship, fit.group, ...(fit.tags ?? []), fit.from?.name ?? '', fit.from?.doctrine ?? ''].join('\n').toLowerCase();
    if (!wanted.every((word) => text.includes(word))) continue;
    const source = fit.from?.source ?? 'eigene';
    sources.set(source, (sources.get(source) ?? 0) + 1);
    if (view.herkunft && source !== view.herkunft) continue;
    classes.set(fit.group, (classes.get(fit.group) ?? 0) + 1);
    if (typ === undefined || fit.group === typ) found.push(fit);
  }
  if (typ !== undefined && !classes.has(typ)) classes.set(typ, 0);
  if (view.herkunft && !sources.has(view.herkunft)) sources.set(view.herkunft, 0);
  const { compare } = new Intl.Collator(tag());
  const byKey = Map.groupBy(found, ({ group, category, from }) => ({ keine: '', klasse: group, kategorie: category, herkunft: from?.id ?? '-' })[view.gruppe]);
  const titleOf = (key: string, [first]: F[]) => ({ keine: '', klasse: key, kategorie: CATEGORIES[key as Category], herkunft: first!.from?.name ?? SOURCES.eigene })[view.gruppe];
  const titled = [...byKey].map(([key, all]) => ({ key, title: titleOf(key, all), all }));
  let room = SHOWN * view.zeigen;
  const groups: FitGroup<F>[] = [];
  for (const { key, title, all } of titled.sort((a, b) => b.all.length - a.all.length || compare(a.title, b.title))) {
    if (room <= 0) break;
    const first = all.slice(0, room);
    room -= first.length;
    groups.push({ key, title, count: all.length, fits: first });
  }
  return {
    groups,
    total: found.length,
    left: Math.max(0, found.length - SHOWN * view.zeigen),
    typ,
    /** So many of each are left by the other filters, but the one for the class. */
    sources: SOURCE_IDS.flatMap((id) => (sources.has(id) ? [{ id, count: sources.get(id)! }] : [])),
    classes: [...classes].sort(([a], [b]) => compare(a, b)).map(([name, count]) => ({ name, count })),
  };
}

type OfPilot = { fits: unknown[]; message: string | null };
/** What all characters have in the game, as one list. It is the one of character 0, whom nobody has. */
export function togetherIn<L extends OfPilot>(lists: L[], name: string) {
  const fits = lists.flatMap((list) => list.fits as L['fits']);
  const problems = [...new Set(lists.flatMap(({ message }) => message ?? []))];
  return { characterId: 0, name, fits: fits as L['fits'], ...(fits.length === 0 && problems.length > 0 ? { message: problems.join(' ') } : { message: null, problems }) };
}
