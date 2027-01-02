<script module lang="ts">
  import { locale, texts as inLanguages, type Locale } from '../../lib/i18n.ts';

  const PAGE_TEXTS = inLanguages({
    de: { pilotAndStock: 'Pilot und Bestand', hits: 'Treffer' },
    en: { pilotAndStock: 'Pilot and assets', hits: 'Hits' },
  });
</script>

<script lang="ts">
  import { tick as settled, untrack, type Snippet } from 'svelte';
  import { applyAction, type SubmitFunction } from '$app/forms';
  import { enhance } from '../../lib/forms.ts';
  import { invalidate } from '$app/navigation';
  import { page } from '$app/state';
  import Fox from '../../lib/art/Fox.svelte';
  import ShipImage from '../../lib/art/ShipImage.svelte';
  import { iskShort, number } from '../../lib/bench/format.ts';
  import type { Clone, PilotChoice } from '../../lib/bench/pilot.ts';
  import { TEXTS } from '../../lib/bench/texts.ts';
  import EngineStatus from '../../lib/bench/ui/EngineStatus.svelte';
  import { PERIODS, type LibraryState, type Work } from '../../lib/library/days.ts';
  import { ACTIVITIES, CAPACITORS, COLUMNS, inField, LANGUAGE, NAMES, ON, RANGES, refusedNumbers, sortBy, sortNext, sortRises, TANKS, toSay, turnedRanges, writeFilter, writeRefused, type Amount, type Column, type Filter, type Ranged, type Refused, type Sort } from '../../lib/library/filter.ts';
  import { coreOf } from '../../lib/library/fly.ts';
  import { OwnValues } from '../../lib/library/own.svelte.ts';
  import VideoSource from '../../lib/library/VideoSource.svelte';
  import { activeFilters, LIBRARY_TEXTS as texts, sortText, usedText } from '../../lib/library/texts.ts';
  import { OwnStockLoader } from '../../lib/market/own-stock.svelte.ts';
  import { ageText } from '../../lib/market/stock-text.ts';
  import type { Rats } from '../../lib/library/rats.ts';
  import type { Owned } from '../../lib/server/library/owned.ts';
  import type { Hit } from '../../lib/server/library/search.ts';
  import type { Engine } from '../../lib/sim/engine.browser.ts';
  import type { SkillLevels } from '../../lib/sim/skills.ts';
  import { SEARCH, STOCK } from '../../lib/sync.ts';
  import Funnel from '../../lib/table/Funnel.svelte';
  import Head from '../../lib/table/Head.svelte';

  type Named = { id: number; name: string };
  type Shown = Omit<Hit, 'esf' | 'parts' | 'region'> & { name: string; region: string | null; esf?: string; owned?: Owned };
  let {
    data,
  }: {
    data: {
      crew: number;
      gameData: string | null;
      stamp: string;
      state: LibraryState;
      /** Null for whoever may not say what is loaded. */
      work: Work | null;
      /** With a login it could be said. */
      signIn: boolean;
      filter: Filter;
      /** The hits that are shown are the first ones by this. The list can be sorted by something that is known of those only. */
      picked: Sort;
      /** What stands in a field and is no number: nothing was searched. */
      refused: Refused;
      /** The language it is written in. */
      refusedIn: Locale;
      choices: { ships: (Named & { group: number })[]; groups: Named[]; regions: Named[]; factions: Named[] } | null;
      /** Null for a guest. */
      own: {
        characters: Named[];
        choice: PilotChoice;
        query: string;
        clones: Clone[];
        pilot: { name: string; skills: SkillLevels; implants: number[] } | null;
        noData: string | null;
        stock: { at: string | null; without: string[] };
        names: Record<string, string>;
      } | null;
      /** For the region or tier that is chosen. `seen` is null when there are too few killmails. */
      rats: { place: string; seen: Rats | null } | null;
      found: { total: number; atLeast: boolean; hits: Shown[] } | 'slow' | 'busy' | null;
    };
  } = $props();

  // Taken apart: a field whose value comes again as it was keeps what somebody is just writing into it.
  const { period = 1, ship, group, activity, region, faction, tier, tank, cap, sort } = $derived(data.filter);
  const by = $derived(sortBy(sort));
  let chosenGroup = $derived<number | ''>(group ?? '');
  const ships = $derived(data.choices?.ships.filter((one) => chosenGroup === '' || one.group === chosenGroup) ?? []);
  /** Another class takes the ship away when it is of the one before, and the page has to know that first. */
  async function search() {
    const before = sent;
    await new Promise((go) => setTimeout(go));
    // The Enter key changes the field and sends the form, too.
    if (sent === before) form?.requestSubmit();
  }
  let sent = 0;
  let form = $state<HTMLFormElement>();
  let sortField = $state<HTMLSelectElement>();
  /** With the form, so that a click also applies what somebody has just written into a filter. */
  function sortFor(event: MouseEvent, next: Sort) {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    sortField!.value = next;
    form!.requestSubmit();
  }
  function onsubmit({ submitter }: SubmitEvent) {
    sent++;
    // By a key or the button, and not by leaving a field. What cannot be read stays open and gets its sentence.
    if (submitter && Object.keys(refusedNumbers(new URLSearchParams(new FormData(form!) as unknown as Record<string, string>))).length === 0) form!.querySelector<HTMLElement>(':popover-open')?.hidePopover();
  }

  const isRefused = $derived(Object.keys(data.refused).length > 0);
  /** On a phone. Its fields say what is wrong with them. */
  let isUnfolded = $state(untrack(() => isRefused));
  $effect(() => {
    if (isRefused) isUnfolded = true;
  });

  /** So often the page asks how far the worker is. */
  const WORK_MS = 3000;
  /** So many more rows with each click. */
  const ROWS = 50;
  const pilot = $derived(data.own?.pilot ?? null);
  /** The workbench begins with the same skills and implants. */
  const forBench = $derived(data.own ? `&${new URLSearchParams({ pilot: data.own.choice.pilot, ...(data.own.choice.implants && { implants: data.own.choice.implants }) })}` : '');
  const hits = $derived(data.found && typeof data.found === 'object' ? data.found.hits : []);
  let engine = $state.raw<Engine | null>(null);
  let hasFailed = $state(false);
  const values = $derived(engine && new OwnValues(engine.sde));
  /** The same as long as nothing changes that the values depend on. The page gets its data again for a new stock, too. */
  const run = $derived(pilot && JSON.stringify([pilot.skills, pilot.implants, hits.map(({ id }) => id)]));
  $effect(() => {
    const of = values;
    if (!of || run === null) return;
    untrack(() => of.start(hits as (Shown & { esf: string })[], pilot!, pilot!.implants));
    return () => of.stop();
  });
  /** Null as long as the values are those with all skills at V. */
  const rows = $derived(pilot && values ? values.rows : null);
  const isDone = $derived(rows !== null && rows.size === hits.length);
  /** How the rows stand: what the pilot can fly is known only when all of it is calculated. */
  const isUnsorted = $derived(by === 'fly' && pilot !== null && !isDone);
  const standing = $derived(isUnsorted ? data.picked : sort);
  /** What depends on the skills and implants of the pilot. */
  const VALUES = ['dps', 'ehp', 'repair', 'speed'] as const;

  const list = $derived.by(() => {
    const all = hits.map((hit) => {
      const own = rows?.get(hit.id);
      return { hit, own, stats: own ? coreOf(own.stats) : hit.stats };
    });
    if (!rows) return all;
    const { fly } = data.filter;
    const ranges = VALUES.map((name) => [name, ...RANGES[name].map((end) => data.filter[end])] as const).filter(([, from, to]) => from !== undefined || to !== undefined);
    const isNarrow = fly || cap || ranges.length > 0;
    const left = all.filter(({ own, stats }) =>
      own
        ? (!fly || own.fly.yes) && (!cap || stats.capStable === (cap === 'stable')) && ranges.every(([name, from = 0, to = Infinity]) => Math.round(stats[name]) >= from && Math.round(stats[name]) <= to)
        : own === null ? !fly : !isNarrow,
    );
    // Once, at the end: rows that jump about all the time cannot be read.
    if (!isDone || !['fly', 'cap', ...VALUES].includes(by)) return left;
    const worth = ({ own, stats }: (typeof left)[number]) => (by === 'fly' ? -own!.lacks.length : by === 'cap' ? Number(stats.capStable) : stats[by as 'dps']);
    const sign = sortRises(sort) ? 1 : -1;
    return left.sort((a, b) => Number(!a.own) - Number(!b.own) || (a.own && b.own ? sign * (worth(a) - worth(b)) : 0));
  });
  // As a text: with a new stock the page gets the same filter as another object, and the rows somebody has asked for stay.
  const asked = $derived(JSON.stringify(data.filter));
  let most = $derived((void [run, asked], ROWS));

  /** The first hit in sight and how high it stands: until the values of the pilot are there, the rows have other heights. */
  type Place = { most: number; hit?: string | undefined; top: number; page: number };
  let box = $state<HTMLElement>();
  let place = $state.raw<Place | null>(null);
  const lines = () => [...(box?.querySelectorAll('tbody tr') ?? [])];
  const topOf = (index: number) => lines()[index]!.getBoundingClientRect().top;
  /** Back from a fit, the list is as it was left. */
  export const snapshot = {
    capture: (): Place => {
      const edge = Math.max(0, box?.getBoundingClientRect().top ?? 0);
      const first = lines().findIndex((line) => line.getBoundingClientRect().bottom > edge);
      return { most, hit: list[first]?.hit.id, top: first < 0 ? 0 : topOf(first), page: scrollY };
    },
    restore: (left: Place) => ([most, place] = [left.most, left]),
  };
  $effect(() => {
    if (!place || !box || list.length === 0) return;
    // With "Kann ich fliegen" the rows come only when they are calculated.
    const { hit, top, page } = place;
    const index = list.slice(0, most).findIndex((one) => one.hit.id === hit);
    if (index >= 0) {
      scrollTo(0, page);
      // The list scrolls, or on a phone the page.
      box.scrollTop += topOf(index) - top;
      scrollBy(0, topOf(index) - top);
    }
    if (!pilot || isDone) place = null;
  });

  const wanted = $derived(`${asked} ${data.own?.query}`);
  let shownFor = untrack(() => wanted);
  // Another search begins at the top, but not the page somebody comes back to.
  $effect(() => {
    if (wanted === shownFor) return;
    shownFor = wanted;
    if (!untrack(() => place)) box?.scrollTo(0, 0);
  });

  const query = (filter: Filter, refused: Refused = {}) =>
    [writeFilter(filter), writeRefused(refused, data.refusedIn), data.own?.query].filter(Boolean).join('&');
  const address = (filter: Filter, refused?: Refused) => `/bibliothek${query(filter, refused) && `?${query(filter, refused)}`}`;
  const nameOf = (name: 'ship' | 'group' | 'region' | 'faction', id: number) =>
    ({ ship: data.choices?.ships, group: data.choices?.groups, region: data.choices?.regions, faction: data.choices?.factions })[name]?.find((one) => one.id === id)?.name ?? `${texts.fields[name]} ${texts.unknownId(id)}`;
  /** Each leads to the same search without this filter. */
  const active = $derived(
    activeFilters(data.filter, data.refused, nameOf).map(({ names, text }) => {
      const without = <T extends object>(all: T) => Object.fromEntries(Object.entries(all).filter(([name]) => !(names as string[]).includes(name))) as T;
      return { names, text, href: address(without(data.filter), without(data.refused)) };
    }),
  );

  let results = $state<HTMLElement>();
  /** The place of the filter that was just taken away. */
  let gone: number | null = null;
  // Its link had the focus. The next one gets it, else the head the list is sorted by, and on a phone the list.
  $effect(() => {
    void active;
    if (gone === null) return;
    const next = results?.querySelector<HTMLElement>(`.active li:nth-child(${gone + 1}):not(.links) a`);
    gone = null;
    if (document.activeElement !== document.body) return;
    const head = box?.querySelector<HTMLElement>('th[aria-sort] a');
    (next ?? (head?.checkVisibility() ? head : results))?.focus({ preventScroll: true });
  });

  // A row that moves loses the focus.
  $effect.pre(() => {
    if (!isDone) return;
    const element = document.activeElement;
    if (element instanceof HTMLElement && element.closest('.list')) void settled().then(() => document.activeElement === document.body && element.focus({ preventScroll: true }));
  });

  let work = $derived(data.work);
  const loading = $derived(work?.loading ?? null);
  /** The days that nobody has asked for yet, and those that could not be read. */
  const isLoadable = $derived(work !== null && data.state.missing > (loading && loading.waits?.why !== 'failed' && loading.waits?.why !== 'unreachable' ? loading.left : 0));
  /** A day may come, or the worker that is missing. */
  const isWaiting = $derived(loading !== null || (work !== null && !work.alive && data.state.missing > 0));
  // Each answer plans the next question. The list is only searched again when there is another day.
  $effect(() => {
    if (!isWaiting) return;
    const before = data.work?.loading?.left;
    let isOver = false;
    let timer = setTimeout(look, WORK_MS);
    async function look() {
      if (!document.hidden) {
        try {
          const response = await fetch('/bibliothek/stand', { redirect: 'error' });
          if (response.ok) {
            const now = (await response.json()) as Work;
            if (isOver) return;
            if (now.loading?.left !== before) return void invalidate(SEARCH);
            work = now;
          }
        } catch {
          // The next one says it.
        }
      }
      if (!isOver) timer = setTimeout(look, WORK_MS);
    }
    return () => {
      isOver = true;
      clearTimeout(timer);
    };
  });
  let bar = $state<HTMLElement>();
  /** The list stays where it is, and the focus goes to the button that comes in place of the one that was pressed. */
  const inPlace: SubmitFunction = () => async ({ result }) => {
    if (result.type !== 'redirect') return void (await applyAction(result));
    await invalidate(SEARCH);
    await settled();
    if (document.activeElement === document.body) bar?.querySelector<HTMLElement>('form button, form input')?.focus();
  };
  /** Without scripts the page comes back with the same search. */
  const action = $derived((name: string) => `?/${name}${query(data.filter) && `&${query(data.filter)}`}`);

  // Once for each search: with many visitors more would only make it worse.
  let repeated = '';
  $effect(() => {
    if (data.found !== 'busy') return void (repeated = '');
    const { search } = location;
    if (repeated === search) return;
    const timer = setTimeout(() => {
      repeated = search;
      void invalidate(SEARCH);
    }, 1000);
    return () => clearTimeout(timer);
  });

  const loader = new OwnStockLoader();
  const hasStock = $derived(data.own !== null);
  $effect(() => {
    if (!hasStock) return;
    // Any type will do: this only makes the server ask EVE for what is due, and says when it is there.
    loader.want([{ type: 587, quantity: 1 }], data.stamp);
    return () => loader.clear();
  });
  $effect(() => {
    const now = loader.known;
    const before = untrack(() => data.own?.stock);
    if (now && before && (now.at !== before.at || String(now.without) !== String(before.without))) void invalidate(STOCK);
  });

  const isAll5 = $derived(data.own?.choice.pilot === 'all5');
  const columns = $derived(COLUMNS.filter((name) => (name === 'fly' ? pilot || isAll5 : name === 'owned' ? data.own : true)));
  /** The filters at the head of each column. */
  const FILTERS: Record<Column, readonly (keyof Filter)[]> = { ship: ['ship', 'activity'], fly: ['fly'], owned: ['hull', 'owned'], ...RANGES, ehp: [...RANGES.ehp, 'tank'], cap: ['cap'] };
  function ontoggle({ newState, currentTarget }: ToggleEvent & { currentTarget: HTMLElement }) {
    if (newState === 'open') currentTarget.querySelector<HTMLElement>('input, select')?.focus({ preventScroll: true });
  }
</script>

<!-- Who scrolls while it is still calculated goes elsewhere, and so does a screen reader that moves the focus. The body gets it from the navigation. -->
<svelte:window onwheel={() => (place = null)} ontouchstart={() => (place = null)} onpointerdown={() => (place = null)} onkeydown={() => (place = null)} onfocusin={({ target }) => target !== document.body && (place = null)} />

<svelte:head>
  <title>{texts.title} – Fitsune</title>
</svelte:head>

{#snippet choice(name: keyof Filter, options: readonly (readonly [value: string | number, text: string])[], chosen: string | number | undefined, known = options)}
  <label>
    <span>{texts.fields[name]}</span>
    <select name={NAMES[name]} value={chosen ?? ''}>
      <option value="">{texts.anyOf[name] ?? texts.any}</option>
      {#if chosen !== undefined && !known.some(([value]) => value === chosen)}<option value={chosen} selected>{texts.unknownId(chosen)}</option>{/if}
      {#each options as [value, text] (value)}<option {value} selected={value === chosen}>{text}</option>{/each}
    </select>
  </label>
{/snippet}

{#snippet amount(name: Amount)}
  {const refused = $derived(data.refused[name])}
  {const value = $derived(data.filter[name])}
  <div class="amount">
    <label>
      <span>{texts.fields[name]}</span>
      <input
        name={NAMES[name]}
        inputmode="decimal"
        autocomplete="off"
        maxlength="20"
        value={refused ?? (value === undefined ? '' : inField(name, value))}
        aria-invalid={refused !== undefined}
        aria-describedby={refused === undefined ? undefined : `bad-${name}`}
      />
    </label>
    {#if refused !== undefined}<p class="bad" id="bad-{name}">{texts.badNumber(/^(dps|ehp|repair)/.test(name))}</p>{/if}
  </div>
{/snippet}

<!-- On a wide screen it opens at the head of its column. On a phone its fields stand with the others, see the style. -->
{#snippet columnFilter(column: Column, more?: Snippet)}
  <div popover="auto" id="filter-{column}" role="group" aria-label={texts.columns[column]} {ontoggle}>
    {#if column in RANGES}{#each RANGES[column as Ranged] as name (name)}{@render amount(name)}{/each}{/if}
    {@render more?.()}
  </div>
{/snippet}

{#snippet tick(name: 'fly' | 'hull' | 'owned' | 'fitted')}
  <label><input type="checkbox" name={NAMES[name]} value={ON} checked={data.filter[name] === true} />{texts.fields[name]}</label>
{/snippet}

{#snippet days()}
  {const { newest, since, missing, absent, contact } = $derived(data.state)}
  <div class="days" bind:this={bar}>
    <div class="period" role="group" aria-label={texts.period.name}>
      {#each PERIODS as one (one)}
        <a href={address({ ...data.filter, period: one })} aria-current={one === period ? 'true' : undefined} data-sveltekit-replacestate data-sveltekit-reset="false">{texts.period.names[one]}</a>
      {/each}
    </div>
    {#if period !== 1}<input type="hidden" form="search" name={NAMES.period} value={period} />{/if}
    <p>
      {#if newest !== null}<b>{texts.period.shown(since, newest)}</b>{:else}{data.state.videos ? texts.onlyVideos : texts.empty}{/if}
      {#if !contact}{texts.nothingNew}{:else if missing > 0 && !loading?.asked}{texts.period.missing(data.state, period)} {data.signIn ? texts.period.signIn : ''}{/if}
      {#if absent.length > 0}{texts.period.absent(absent)}{/if}
    </p>
    {#if work}
      {#if loading}
        <p class="loading">
          {#if loading.asked}
            {const all = $derived(loading.done + loading.left)}
            <progress value={loading.done} max={all} aria-label={texts.work.done(loading.done, all)}></progress> <b>{texts.work.done(loading.done, all)}</b>.
          {/if}
          {work.alive ? texts.work.now(loading, data.state.last) : ''}
        </p>
      {/if}
      {#if !work.alive && (loading || missing > 0)}<p class="mark" role="alert">{texts.work.noWorker}</p>{/if}
      {#if loading?.asked}<form method="post" action={action('stop')} {@attach enhance(inPlace)}><button class="danger">{texts.work.stop}</button></form>{/if}
      {#if isLoadable}<form method="post" action={action('load')} {@attach enhance(inPlace)}><button name="days" value={period}>{texts.work.load}</button></form>{/if}
      <form class="keep" method="post" action={action('keep')} {@attach enhance(inPlace)}>
        <label><input type="checkbox" name="on" value={ON} checked={work.keeps} onchange={(event) => event.currentTarget.form!.requestSubmit()} />{texts.work.keep}</label>
        <noscript><button>{texts.work.apply}</button></noscript>
      </form>
    {/if}
  </div>
{/snippet}

<div class="page">
  <div class="top">
    <h1>{texts.title}</h1>
    {#if data.own}
      {const { characters, choice, clones } = $derived(data.own)}
      <div class="own" role="group" aria-label={PAGE_TEXTS.pilotAndStock} onchange={search}>
        <select form="search" name="pilot" aria-label={texts.own.pilot} value={choice.pilot}>
          {#each characters as { id, name } (id)}<option value={String(id)} selected={String(id) === choice.pilot}>{name}</option>{/each}
          <option value="all5" selected={choice.pilot === 'all5'}>{texts.own.all5}</option>
        </select>
        <select form="search" name="implants" aria-label={texts.own.implants} value={choice.implants} disabled={!pilot}>
          {#each Object.entries(texts.own.implantOptions) as [value, text] (value)}<option {value} selected={value === choice.implants}>{text}</option>{/each}
          {#each clones as { id, name, implants } (id)}<option value="clone:{id}" selected={`clone:${id}` === choice.implants}>{TEXTS.pilot.clone(name, implants.length)}</option>{/each}
        </select>
      </div>
    {/if}
    {#if data.choices}
      {const { groups, regions, factions, ships: hulls } = $derived(data.choices)}
      <!-- On a wide screen its content is always there, see the style. -->
      <details class="fold" bind:open={isUnfolded}>
        <summary>{texts.filters} <small>{sortText(standing)}</small></summary>
        <form id="search" bind:this={form} method="get" action="/bibliothek" role="search" data-sveltekit-reset="false" data-sveltekit-replacestate onchange={search} {onsubmit}>
          {#if toSay(locale())}<input type="hidden" name={LANGUAGE} value={toSay(locale())} />{/if}
          <!-- On a wide screen the heads of the columns say it. -->
          <label class="sort">
            <span>{texts.fields.sort}</span>
            <select name={NAMES.sort} value={sort} bind:this={sortField}>
              {#each COLUMNS as column (column)}
                {#if columns.includes(column) || column === by}
                  {#each [column, `-${column}`] as const as one (one)}<option value={one} selected={one === sort}>{sortText(one)}</option>{/each}
                {/if}
              {/each}
            </select>
          </label>
          <label>
            <span>{texts.fields.group}</span>
            <select name={NAMES.group} bind:value={chosenGroup}>
              <option value="">{texts.anyOf.group}</option>
              {#if typeof chosenGroup === 'number' && !groups.some(({ id }) => id === chosenGroup)}<option value={chosenGroup}>{texts.unknownId(chosenGroup)}</option>{/if}
              {#each groups as { id, name } (id)}<option value={id}>{name}</option>{/each}
            </select>
          </label>
          {#snippet used()}
            {@render choice('ship', ships.map(({ id, name }) => [id, name] as const), ship, hulls.map(({ id, name }) => [id, name] as const))}
            {@render choice('activity', ACTIVITIES.map((one) => [one, texts.activities[one]] as const), activity)}
          {/snippet}
          {@render columnFilter('ship', used)}
          {@render choice('region', regions.map(({ id, name }) => [id, name] as const), region)}
          {@render choice('faction', factions.map(({ id, name }) => [id, name] as const), faction)}
          {@render choice('tier', texts.tiers.map((text, tier) => [tier, text] as const), tier)}
          {#if data.own}
            {#snippet flies()}{@render tick('fly')}{/snippet}
            {#snippet has()}{#each ['hull', 'owned', 'fitted'] as const as name (name)}{@render tick(name)}{/each}{/snippet}
            {@render columnFilter('fly', flies)}
            {@render columnFilter('owned', has)}
          {/if}
          {#snippet tanks()}{@render choice('tank', TANKS.map((one) => [one, texts.tanks[one]] as const), tank)}{/snippet}
          {#snippet lasts()}{@render choice('cap', CAPACITORS.map((one) => [one, texts.capacitors[one]] as const), cap)}{/snippet}
          {@render columnFilter('dps')}
          {@render columnFilter('ehp', tanks)}
          {@render columnFilter('repair')}
          {@render columnFilter('speed')}
          {@render columnFilter('cap', lasts)}
          {@render columnFilter('price')}
          {@render columnFilter('seen')}
          <button>{texts.search}</button>
        </form>
      </details>
    {/if}
  </div>

  {#if !data.choices}
    {#if !data.state.contact}
      <p><strong>{texts.notSetUp}</strong></p>
      <p class="why">{texts.why}</p>
    {:else}
      {@render days()}
    {/if}
  {:else}
    <div class="columns">
      {@render days()}
      <section aria-label={PAGE_TEXTS.hits} tabindex="-1" bind:this={results}>
        <div class="says">
          <p role="status">
            {#if isRefused}{texts.notSearched}{:else if data.found === 'slow'}{data.filter.owned ? texts.slowOwned(period) : texts.slow}{:else if data.found === 'busy'}{texts.busy}{:else if data.found}
              {#if data.found.total === 0}
                {texts.none}
                {#if activity === 'abyss' ? region !== undefined || faction !== undefined : tier !== undefined}{texts.noneInAbyss}{/if}
                {#if (data.filter.hull || data.filter.owned) && !data.filter.fitted}{texts.own.assembled}{/if}
                {#if turnedRanges(data.filter).length > 0}{texts.turned(turnedRanges(data.filter))}{/if}
              {:else if !pilot || !rows}{texts.found(data.found.total, data.found.atLeast, Math.min(most, hits.length))} {texts.basis}
              {:else if isDone}
                {const { total, atLeast } = $derived(data.found)}
                {const isPart = $derived(hits.length < total)}
                {#if list.length === 0}{texts.own.none(pilot.name)}{/if}
                {isPart ? texts.own.first(hits.length, total, atLeast, data.picked) : texts.own.calculated(hits.length, total, atLeast)}.
                {list.length > 0 && list.length < hits.length ? texts.own.left(list.length) : ''}
                {isPart ? texts.own.narrow : ''} {texts.basisFor(pilot.name)}
              {/if}
              {#if data.picked !== standing && data.found.total > hits.length}{texts.own.onlyThese(hits.length, sort)}{/if}
              {#if pilot && (cap === 'empty' || VALUES.some((name) => data.filter[RANGES[name][1]] !== undefined))}{texts.own.atMost}{/if}
            {/if}
          </p>
          <!-- Not read out: it changes many times a second. -->
          {#if rows && !isDone && data.found && typeof data.found === 'object'}<p>{texts.own.calculated(rows.size, data.found.total, data.found.atLeast)} …</p>{/if}
          {#if data.rats && !isRefused}
            {const { place, seen } = $derived(data.rats)}
            <p class="rats">
              <b>{texts.rats.in(place)}</b>{#if seen}, {texts.rats.from(seen.kills)}
                {#each seen.profiles as profile (profile.faction)}<b>{texts.rats.who(profile)}</b> {texts.rats.says(profile)}{' '}{/each}
                {#if seen.others >= 0.01}{texts.rats.others(seen.others)}{/if}
              {:else}: {texts.rats.few}{/if}
            </p>
          {/if}
          {#if data.own}
            {const { stock, noData } = $derived(data.own)}
            {#if data.filter.fly && data.found && (noData || (pilot && !rows))}
              <p>{noData ? texts.own.flyWithoutSkills(noData) : hasFailed || data.gameData === null ? texts.own.flyFails : texts.own.flyWaits}</p>
            {/if}
            {#if isUnsorted && hits.length > 0}<p>{hasFailed || data.gameData === null ? texts.own.sortFails : texts.own.sortWaits}</p>{/if}
            {#if noData}<p>{TEXTS.pilot.noData(noData)}</p>{/if}
            <p>
              {#if stock.at === null}
                {texts.own.unknown(stock.without)}
                {#if data.filter.hull || data.filter.owned || page.url.searchParams.get(NAMES.sort)?.endsWith('owned')}{texts.own.unfiltered}{/if}
              {:else}
                {texts.own.stock(ageText(stock.at, Date.now()))}
                {#if stock.without.length > 0}{texts.own.without(stock.without)}{/if}
              {/if}
            </p>
          {/if}
          {#if active.length > 0}
            <ul class="active">
              {#each active as { names, text, href }, i (names[0])}
                <li><a {href} onclick={() => (gone = i)} data-sveltekit-replacestate data-sveltekit-reset="false"><span>{text}<i aria-hidden="true">✕</i></span><span class="hidden">{texts.away}</span></a></li>
              {/each}
              <li class="links"><a onclick={() => (gone = active.length)} href={address({ period, sort, ...(data.filter.fitted && { fitted: true }) })} data-sveltekit-replacestate data-sveltekit-reset="false">{texts.all}</a></li>
            </ul>
          {/if}
          <details class="about">
            <summary>{texts.about}</summary>
            <ul>{#each [...texts.explained, ...(data.own ? texts.explainedOwn : [])] as sentence (sentence)}<li>{sentence}</li>{/each}</ul>
          </details>
        </div>
        {#if pilot}<EngineStatus version={data.gameData} bind:engine bind:failed={hasFailed} without={texts.own.noEngine} />{/if}
        {#if list.length === 0 && data.found && typeof data.found === 'object' && (isDone || data.found.total === 0) && active.length > 0}
          <div class="nothing">
            <Fox tails={data.crew} />
            <div>
              <p>{texts.without}</p>
              {#if period !== 30}
                <p>{texts.longer}</p>
                <ul>{#each PERIODS.filter((one) => one > period) as one (one)}<li><a href={address({ ...data.filter, period: one })}>{texts.period.names[one]}</a></li>{/each}</ul>
              {/if}
            </div>
          </div>
        {/if}
        <div class={['list', { mine: data.own }]} bind:this={box}>
          <table>
            <thead>
              <tr>
                {#each columns as column (column)}
                  {const next = $derived(sortNext(sort, column))}
                  {const isOn = $derived(active.some(({ names }) => names.some((name) => FILTERS[column].includes(name))))}
                  <Head title={texts.columns[column]} hint={sortText(next)} href={address({ ...data.filter, sort: next })} onsort={(event) => sortFor(event, next)} sorted={sortBy(standing) !== column ? undefined : sortRises(standing) ? 'ascending' : 'descending'}>
                    <button type="button" class="funnel" popovertarget="filter-{column}" aria-label={texts.filterOf(texts.columns[column], isOn)}><Funnel on={isOn} /></button>
                  </Head>
                {/each}
              </tr>
            </thead>
            <tbody>
              {#each list.slice(0, most) as { hit, own, stats } (hit.id)}
                <tr>
                  <th scope="row">
                    <div class="ship">
                      <ShipImage typeId={hit.ship} name={hit.name} size={128} />
                      <div>
                        <a href="/werkbank?bibliothek={hit.id}{forBench}">{hit.name}</a>
                        {#if hit.seen > 0}<p class="used">{usedText(hit, activity !== undefined)}</p>{/if}
                        {#if hit.video}<VideoSource video={hit.video} />{/if}
                        {#if hit.mutated}<p class="mark">{texts.mutated}</p>{/if}
                        {#if !hit.fitsAll5 && !own && !isAll5}<p class="mark">{texts.needsMore}</p>{/if}
                        {#if hit.outdated}<p class="mark">{texts.outdated}</p>{/if}
                      </div>
                    </div>
                  </th>
                  {#if pilot}
                    <td class="wide">
                      <span class="label">{texts.columns.fly}</span>
                      {#if !own}<small>{own === null ? texts.own.unreadable : texts.own.waits}</small>
                      {:else if own.fly.yes}<b>{texts.own.yes}</b>
                      {:else}
                        <details>
                          <summary><b class="no">{texts.own.no}</b> <small>{texts.own.lacks(own.lacks[0]!, own.fly.skills.length > 0, own.lacks.length - 1)}</small></summary>
                          <ul>{#each own.lacks as lack (lack)}<li>{lack}</li>{/each}</ul>
                        </details>
                      {/if}
                    </td>
                  {:else if isAll5}
                    <td class="wide">
                      <span class="label">{texts.columns.fly}</span>
                      {#if hit.fitsAll5}<b>{texts.own.yes}</b>{:else}<b class="no">{texts.own.no}</b> <small>{texts.own.implantsOnly}</small>{/if}
                    </td>
                  {/if}
                  {#if data.own}
                    <td class="wide">
                      <span class="label">{texts.columns.owned}</span>
                      {#if !hit.owned}{texts.noPrice}
                      {:else if hit.owned.missing.length === 0}<b>{texts.own.parts(hit.owned.have, hit.owned.of)}</b> <small>{texts.own.complete}</small>
                      {:else}
                        <details>
                          <summary><b>{texts.own.parts(hit.owned.have, hit.owned.of)}</b> <small>{texts.own.rest(hit.owned.rest, hit.owned.atLeast)}</small></summary>
                          <ul>{#each hit.owned.missing as { type, quantity } (type)}<li>{number(quantity)} × {data.own.names[type]}</li>{/each}</ul>
                        </details>
                      {/if}
                    </td>
                  {/if}
                  <td><span class="label">{texts.columns.dps}</span> <b>{number(stats.dps)}</b> <small>DPS</small></td>
                  <td><span class="label">{texts.columns.ehp}</span> <b>{number(stats.ehp)}</b> <small>EHP, {texts.tanks[hit.tank]}</small></td>
                  <td><span class="label">{texts.columns.repair}</span> <b>{number(stats.repair)}</b> <small>EHP/s</small></td>
                  <td><span class="label">{texts.columns.speed}</span> <b>{number(stats.speed)}</b> <small>m/s</small></td>
                  <td><span class="label">{texts.columns.cap}</span> {stats.capStable ? texts.capacitors.stable : texts.capacitors.empty}</td>
                  <td>
                    <span class="label">{texts.columns.price}</span>
                    {#if hit.price === null}{texts.noPrice}{:else}<b>{iskShort(hit.price)}</b> <small>ISK</small>{/if}
                  </td>
                  <td>
                    <span class="label">{texts.columns.seen}</span>
                    {#if hit.source.kind === 'killmail'}
                      <a class="lost" href="https://zkillboard.com/kill/{hit.source.ref}/" target="_blank" rel="noopener noreferrer">
                        <b>{texts.times(hit.seen)}</b> <small>{texts.last(hit.lastSeen)}</small> <span class="hidden">{texts.killmailOf(hit.name)}{texts.newTab}</span>
                      </a>
                    {:else}{texts.neverLost}{/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
          {#if list.length > most}<p class="more"><button type="button" onclick={() => (most += ROWS)}>{texts.own.more(Math.min(ROWS, list.length - most))}</button></p>{/if}
        </div>
      </section>
    </div>
  {/if}
</div>

<style>
  .why {
    max-width: 70ch;
  }

  .fold > summary small {
    font-weight: 400;
  }

  /* On a phone the fields of all columns stand among the others. */
  [popover] {
    display: contents;
  }

  /* A single field after pairs of two takes the line, so that the next pair stays together. */
  #filter-ehp > label,
  #filter-cap > label,
  .sort,
  form button {
    grid-column: 1 / -1;
  }

  .active {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* What can be hit is as high as a finger needs, what is seen is small. */
  .active a {
    display: flex;
    align-items: center;
    min-height: 44px;
  }

  .active li:not(.links) a {
    color: inherit;
    text-decoration: none;
  }

  .active a > span:first-child {
    display: flex;
    gap: 6px;
    padding: 2px 10px;
    font-size: 15px;
    line-height: 1.35;
    background: var(--floor);
    border: 1.5px solid var(--lamp);
    border-radius: calc(14px * var(--round));
  }

  .active a:hover > span:first-child {
    color: var(--ink);
    background: var(--lamp);
  }

  .active i {
    font-style: normal;
  }

  form {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 10px;
    align-items: end;
  }

  label span {
    display: block;
    font-size: 14px;
    line-height: 18px;
  }

  label :is(input:not([type='checkbox']), select) {
    width: 100%;
  }

  .amount {
    align-self: start;
  }

  .bad {
    margin: 2px 0 6px;
    font-size: 14px;
    line-height: 1.25;
    color: var(--lamp);
  }

  .says {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 16px;
  }

  .says p {
    margin: 4px 0;
  }

  .about summary {
    display: flex;
    align-items: center;
    min-height: 44px;
    cursor: pointer;
  }

  .about[open] {
    flex-basis: 100%;
  }

  .about ul {
    margin: 0 0 8px;
    padding-left: 20px;
  }

  .list {
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  table {
    width: 100%;
    border-collapse: collapse;
  }

  th {
    font-weight: 400;
    text-align: left;
  }

  .ship {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr);
    gap: 0 10px;
    align-items: center;
  }

  .ship a {
    display: block;
    min-height: 44px;
    font-size: 17px;
    font-weight: 700;
    color: inherit;
  }

  /* It lies on the lower half of the link, which is as high as a finger needs. */
  .ship .used {
    margin-top: -20px;
    pointer-events: none;
  }

  .ship p,
  small {
    margin: 0;
    font-size: 14px;
    line-height: 1.25;
  }

  .ship .mark {
    color: var(--lamp);
  }

  td b {
    font: 700 19px / 1.2 var(--numbers);
    font-variant-numeric: tabular-nums;
  }

  .lost {
    /* What is only read out must not make the page higher. */
    position: relative;
    display: block;
    min-height: 44px;
    color: inherit;
  }

  .days {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 16px;
    line-height: 1.25;
  }

  .days p {
    margin: 0;
  }

  .days .mark {
    color: var(--lamp);
  }

  .period {
    display: flex;
    border: 2px solid var(--outline);
    border-radius: calc(8px * var(--round));
  }

  .period a {
    display: flex;
    align-items: center;
    min-height: 44px;
    padding: 0 12px;
    font-weight: 600;
    color: inherit;
    text-decoration: none;
    background: var(--floor);
  }

  .period a:first-child {
    border-radius: calc(6px * var(--round)) 0 0 calc(6px * var(--round));
  }

  .period a:last-child {
    border-radius: 0 calc(6px * var(--round)) calc(6px * var(--round)) 0;
  }

  .period a:hover {
    text-decoration: underline;
  }

  .period [aria-current] {
    color: var(--ink);
    background: var(--lamp);
  }

  progress {
    width: 80px;
    height: 10px;
    accent-color: var(--lamp);
  }

  .days form {
    display: flex;
    gap: 8px;
  }

  .own {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    flex: 1 1 100%;
    gap: 4px 14px;
    align-items: center;
  }

  /* All of it is in the list that opens. */
  td summary {
    display: -webkit-box;
    min-height: 44px;
    overflow: hidden;
    list-style: none;
    cursor: pointer;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }

  .wide {
    line-height: 18px;
  }

  /* Only links are underlined. */
  :is(td, .about) summary::after {
    content: '\a0▾' / '';
  }

  .rats {
    flex-basis: 100%;
  }

  .nothing {
    display: grid;
    grid-template-columns: 110px minmax(0, 1fr);
    gap: 16px;
    align-items: center;
    max-width: 640px;
    padding: 12px 16px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .nothing :is(p, ul) {
    margin: 0;
    padding: 0;
  }

  .nothing ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0 20px;
    list-style: none;
  }

  .nothing a {
    display: inline-flex;
    align-items: center;
    min-width: 44px;
    min-height: 44px;
  }

  td ul {
    margin: 2px 0 6px;
    padding-left: 16px;
    font-size: 14px;
    line-height: 1.3;
  }

  .no {
    color: var(--lamp);
  }

  .more {
    margin: 0;
    padding: 8px;
    text-align: center;
  }

  @media (max-width: 1199.98px) {
    /* Each value has its name beside it. */
    thead {
      display: none;
    }

    table,
    tbody {
      display: block;
    }

    tr {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
      gap: 4px 12px;
      padding: 8px 10px;
      border-bottom: 3px solid var(--wall);
    }

    tbody th {
      grid-column: 1 / -1;
    }

    .wide {
      grid-column: span 2;
    }

    .label {
      display: block;
      font-size: 13px;
      line-height: 1.2;
    }
  }

  /* On a phone the first hit comes before what explains the words. */
  @media (max-width: 599.98px) {
    section {
      display: flex;
      flex-direction: column;
    }

    .says {
      display: contents;
    }

    .about {
      order: 1;
    }
  }

  @media (min-width: 1200px) {
    /* The page does not scroll, only the list does. What is taken off are the bar above and the line below. */
    .page,
    .columns,
    section {
      display: flex;
      flex-direction: column;
      min-height: 0;
    }

    .page {
      max-height: calc(100vh - 87px);
    }

    .list {
      overflow-y: auto;
    }

    .top {
      flex-wrap: nowrap;
      gap: 4px 12px;
    }

    .own {
      display: flex;
      flex: none;
      gap: 8px;
    }

    .own select {
      width: 160px;
    }

    .label {
      display: none;
    }

    thead :global(th) {
      position: sticky;
      top: 0;
      z-index: 1;
      padding: 0 0 0 8px;
      font-size: 14px;
      font-weight: 600;
      background: var(--floor);
      border-bottom: 3px solid var(--wall);
    }

    td,
    tbody th {
      padding: 4px 8px;
      border-bottom: 2px solid var(--wall);
    }

    td {
      white-space: nowrap;
    }

    td.wide {
      width: 170px;
      white-space: normal;
    }

    td:not(.wide) :is(b, small) {
      display: block;
    }

    [popover] {
      display: none;
    }

    [popover]:popover-open {
      display: grid;
      grid-template-columns: repeat(2, 132px);
      gap: 4px 10px;
      padding: 8px 12px 12px;
      color: inherit;
      background: var(--floor);
      border: 2px solid var(--lamp);
      border-radius: calc(10px * var(--round));
      box-shadow: 0 6px 20px #000a;
    }

    [popover] :is(input:not([type='checkbox']), select) {
      background: var(--wall);
    }

    /* The ring of the field that has the focus needs the place. */
    [popover] label span {
      margin-bottom: 4px;
    }

    [popover] > label {
      grid-column: 1 / -1;
    }
  }

  @media (min-width: 1700px) {
    td.wide {
      width: 240px;
    }
  }

  /* The browser knows the button it belongs to. One that does not puts it into the middle of the window. */
  @supports (position-area: bottom) {
    @media (min-width: 1200px) {
      [popover]:popover-open {
        inset: auto;
        margin: 0;
        position-area: bottom span-left;
        position-try-fallbacks: flip-inline;
      }
    }
  }

  @supports selector(::details-content) {
    @media (min-width: 1200px) {
      .fold {
        flex: 1;
        min-width: 0;
        padding: 0;
        background: none;
      }

      /* What is chosen says what it is, and without a choice the field does. */
      .fold form {
        display: flex;
        gap: 8px;
      }

      .fold form > label {
        flex: 1 1 0;
        min-width: 0;
        max-width: 230px;
      }

      .fold form > label > span {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
      }

      .fold form > .sort {
        display: none;
      }

      .fold > summary {
        display: none;
      }

      .fold::details-content {
        display: block;
        content-visibility: visible;
      }
    }
  }
</style>
