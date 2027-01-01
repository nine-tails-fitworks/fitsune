import { error, redirect, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import type { Sde } from '@eveshipfit/sde-loader';
import { z } from 'zod';
import { isClone, type PilotChoice } from '../../lib/bench/pilot.ts';
import { texts } from '../../lib/i18n.ts';
import { PERIODS } from '../../lib/library/days.ts';
import { ON, readFilter, refusedNumbers, sortBy, sortRises, writeFilter, writeRefused, writtenIn, type Filter, type Sort } from '../../lib/library/filter.ts';
import { CALCULATED } from '../../lib/library/fly.ts';
import { UNNAMED } from '../../lib/market/type-names.ts';
import { ownStock } from '../../lib/server/assets.ts';
import { listCharacters } from '../../lib/server/auth/characters.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { getDb } from '../../lib/server/db.ts';
import { serverSde, shipNames } from '../../lib/server/fits/ships.ts';
import { ratsIn } from '../../lib/server/library/npcs.ts';
import { ownedOf, ownedTypes } from '../../lib/server/library/owned.ts';
import { factionNames, pirates, regions } from '../../lib/server/library/places.ts';
import { SearchTooSlow, SearchWithoutTurn, searchLibrary } from '../../lib/server/library/search.ts';
import { libraryState } from '../../lib/server/library/store.ts';
import { isLoadable, keepCurrent, stopLoading, wantDays, workOf } from '../../lib/server/library/work.ts';
import { networkOf, requireTake } from '../../lib/server/limits.ts';
import { pilotInClone } from '../../lib/server/pilot.ts';
import { PILOTS, SEARCH, STOCK } from '../../lib/sync.ts';

const TEXTS = texts({
  de: {
    searches: 'Suchen', changes: 'Änderungen',
    onlyOperator: 'Das darf nur der Betreiber dieses Fitsune.',
    invalid: 'Diese Eingabe ist ungültig.',
    class: (id: number) => `Klasse ${id}`,
  },
  en: {
    searches: 'searches', changes: 'changes',
    onlyOperator: 'Only the operator of this Fitsune may do that.',
    invalid: 'This input is not valid.',
    class: (id) => `Class ${id}`,
  },
});

const SEARCHES = { name: 'library searches', max: 60, windowMs: 60_000 };
const NETWORK_SEARCHES = { ...SEARCHES, name: 'library searches of a network', max: 300 };
const CHANGES = { name: 'library changes', max: 30, windowMs: 60_000 };
const SHOWN = 50;
const SHIP = 6;

export const load = (async (event) => {
  event.depends(PILOTS, SEARCH, STOCK);
  const { session } = event.locals;
  const params = event.url.searchParams;
  const asked = readFilter(params);
  const refused = refusedNumbers(params);
  const refusedIn = writtenIn(params);
  const sde = await serverSde();
  const ship = sde?.type(asked.ship ?? 0);
  // The ship says more than its class.
  if (asked.group !== undefined && ship?.categoryId === SHIP) asked.group = ship.groupId;
  const chosen = session && (await chosenPilot(session, params));
  // The form also sends the fields nobody has filled in.
  const query = [writeFilter(asked), writeRefused(refused, refusedIn), chosen?.query].filter(Boolean).join('&');
  if (params.toString() !== query) redirect(307, `/bibliothek${query && `?${query}`}`);
  const state = await libraryState(getDb(), asked.period);
  const loadable = await isLoadable(getDb(), session?.accountId ?? null);
  const work = session && loadable ? await workOf(getDb()) : null;
  const shared = { state, work, signIn: !session && loadable };
  if (state.newest === null && !state.videos) return { ...shared, filter: asked, picked: asked.sort, refused, refusedIn, choices: null, own: null, rats: null, found: null };
  requireTake(SEARCHES, event.getClientAddress(), event, TEXTS.searches);
  requireTake(NETWORK_SEARCHES, networkOf(event.getClientAddress()), event, TEXTS.searches);

  const stock = session && (await ownStock(getDb(), session.accountId, [], false));
  // Null as long as nothing is known: that is not the same as having nothing.
  const owned = stock?.at ? await ownedTypes(getDb(), session!.accountId, { fitted: asked.fitted === true }) : null;
  const { fly, hull, owned: whole, fitted, ...open } = asked;
  const filter: Filter = session ? { ...open, ...(fly && { fly }), ...(hull && { hull }), ...(whole && { owned: whole }), ...(fitted && { fitted }) } : open;
  const pilot = chosen?.pilot ?? null;
  const by = sortBy(asked.sort);
  // Nobody knows it.
  if ((by === 'owned' && !owned) || (by === 'fly' && (!chosen || chosen.noData))) filter.sort = 'seen';
  /** Only of the hits that are shown it is known what the pilot can fly and what is there of the parts. The most frequent ones are taken for that. */
  const picked: Sort = sortBy(filter.sort) === 'owned' || (sortBy(filter.sort) === 'fly' && pilot) ? 'seen' : filter.sort;
  const nameOf = await shipNames();
  // Whether the pilot can fly it says the browser, and without skills nobody. The search by skills takes too long for each change of a filter.
  const found = Object.keys(refused).length > 0 ? null : await searchLibrary(getDb(), { ...filter, sort: picked, ...((pilot || chosen?.noData) && { fly: undefined }) }, {
    limit: pilot || sortBy(filter.sort) === 'owned' ? CALCULATED : SHOWN,
    since: state.since,
    ...(owned && { owned }),
    who: session?.accountId ?? networkOf(event.getClientAddress()),
    left: event.request.signal,
  }).catch((error: unknown) => {
    if (error instanceof SearchTooSlow) return 'slow' as const;
    if (error instanceof SearchWithoutTurn) return 'busy' as const;
    throw error;
  });
  const covered = owned && found && typeof found === 'object' ? await ownedOf(getDb(), found.hits.map(({ parts }) => parts), owned) : null;
  const hits = found && typeof found === 'object' ? found.hits.map((hit, i) => ({ ...hit, ...(covered && { owned: covered[i]! }) })) : [];
  if (sortBy(filter.sort) === 'owned') {
    const share = ({ owned }: (typeof hits)[number]) => (owned && owned.of > 0 ? owned.have / owned.of : 0);
    hits.sort((a, b) => (sortRises(filter.sort) ? 1 : -1) * (share(a) - share(b)));
  }
  return {
    ...shared,
    filter,
    picked,
    refused,
    refusedIn,
    choices: { ...shipChoices(sde), regions: regionChoices(), factions: [...pirates].map((id) => ({ id, name: factionNames.get(id)! })).sort(byName) },
    own: chosen && {
      ...chosen,
      stock: { at: stock!.at, without: stock!.without },
      /** Of what is missing. */
      names: Object.fromEntries(covered?.flatMap(({ missing }) => missing.map(({ type }) => [type, sde?.type(type)?.name ?? UNNAMED.type(type)])) ?? []),
    },
    rats: await ratsOf(asked, state.since),
    found: found === null || typeof found === 'string' ? found : {
      total: found.total,
      atLeast: found.atLeast,
      hits: hits.map(({ esf, parts: _, region, ...hit }) => ({
        ...hit,
        name: nameOf(hit.ship),
        region: region === null ? null : (regions.get(region)?.name ?? null),
        // Only what the browser calculates.
        ...(pilot && { esf }),
      })),
    },
  };
}) satisfies ServerLoad;

const daysSchema = z.enum(PERIODS.map(String) as [string, ...string[]]).transform((text) => PERIODS.find((one) => String(one) === text)!);
const switchSchema = z.literal(ON).nullable();

export const actions = {
  /** Asks for the days that are missing in the period. */
  async load(event) {
    const period = await given(event, 'days', daysSchema);
    await wantDays(getDb(), period);
    back(event);
  },

  async stop(event) {
    await given(event, 'days', z.unknown());
    await stopLoading(getDb());
    back(event);
  },

  async keep(event) {
    const on = await given(event, 'on', switchSchema);
    await keepCurrent(getDb(), on !== null);
    back(event);
  },
} satisfies Actions;

/** The library is the same for all, and loading it costs the operator: see isLoadable. */
async function given<T>(event: RequestEvent, name: string, schema: z.ZodType<T>): Promise<T> {
  const { accountId } = requireSession(event);
  if (!(await isLoadable(getDb(), accountId))) error(403, TEXTS.onlyOperator);
  requireTake(CHANGES, accountId, event, TEXTS.changes);
  const value = schema.safeParse((await event.request.formData()).get(name));
  if (!value.success) error(400, TEXTS.invalid);
  return value.data;
}

/** To the same search. The first name in the address is that of the action. */
function back({ url }: RequestEvent): never {
  const query = [...url.searchParams].filter(([name]) => !name.startsWith('/'));
  redirect(303, `/bibliothek${query.length > 0 ? `?${new URLSearchParams(query)}` : ''}`);
}

/** Whose skills and implants count: the character that is logged in unless the address has another one of the account. */
async function chosenPilot({ accountId, characterId }: { accountId: string; characterId: number }, params: URLSearchParams) {
  const characters = (await listCharacters(getDb(), accountId)).map(({ id, name }) => ({ id, name }));
  const asked = params.get('pilot');
  const usual = characters.find(({ id }) => id === characterId);
  const character = asked === 'all5' ? undefined : (characters.find(({ id }) => String(id) === asked) ?? usual);
  const wanted = params.get('implants') ?? '';
  const stored = character ? await pilotInClone(getDb(), accountId, character.id, isClone(wanted) ? Number(wanted.slice('clone:'.length)) : null) : null;
  const implants = stored && (wanted === 'none' || stored.clone) ? wanted : '';
  const choice: PilotChoice = { pilot: character ? String(character.id) : 'all5', implants };
  return {
    characters,
    choice,
    query: new URLSearchParams([...(character && character === usual ? [] : [['pilot', choice.pilot]]), ...(implants ? [['implants', implants]] : [])]).toString(),
    clones: stored?.clones ?? [],
    /** Null for all skills at V. */
    pilot: stored && { name: stored.name, skills: stored.skills, implants: implants === 'none' ? [] : stored.implants },
    /** This one has no skills here. */
    noData: character && !stored ? character.name : null,
  };
}

/** What one meets in the region or tier that is chosen. Null without one. */
async function ratsOf({ region, tier }: Filter, since: string) {
  const place = tier !== undefined ? `T${tier}` : regions.get(region ?? 0)?.name;
  return place === undefined ? null : { place, seen: await ratsIn(getDb(), tier !== undefined ? { tier } : { regionId: region! }, since) };
}

type Named = { id: number; name: string };
const byName = (a: Named, b: Named) => a.name.localeCompare(b.name, 'en');

function shipChoices(sde: Sde | undefined): { ships: (Named & { group: number })[]; groups: Named[] } {
  const ships = sde?.typesInCategory(SHIP).filter(({ published }) => published).map(({ id, name, groupId }) => ({ id, name, group: groupId })) ?? [];
  const groups = [...new Set(ships.map(({ group }) => group))].map((id) => ({ id, name: sde!.group(id)?.name ?? TEXTS.class(id) }));
  return { ships: ships.sort(byName), groups: groups.sort(byName) };
}

/** Regions of wormholes have numbers for names, and come last. */
function regionChoices(): Named[] {
  const isNumbered = ({ name }: Named) => /\d\d$/.test(name);
  return [...regions.values()].sort((a, b) => Number(isNumbered(a)) - Number(isNumbered(b)) || byName(a, b));
}
