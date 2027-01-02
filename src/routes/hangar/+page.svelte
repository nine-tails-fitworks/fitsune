<script lang="ts" module>
  import { texts as inBoth } from '../../lib/i18n.ts';

  const TEXTS = inBoth({
    de: {
      all: 'Alle', group: 'Gruppieren', security: 'Sicherheit', units: ['Schiff', 'Schiffe'] as [string, string],
      toCrew: 'Zu den Freigaben', notReloaded: 'Dein Bestand ließ sich nicht ganz neu laden.', reload: 'Neu laden', showAll: 'Alle Schiffe zeigen',
      noScript: 'Neu geladen wird der Bestand nur mit JavaScript.', called: (name: string) => `„${name}“`, fitsFor: (ship: string) => ` für ${ship}`,
    },
    en: {
      all: 'All', group: 'Group', security: 'Security', units: ['ship', 'ships'],
      toCrew: 'To the permissions', notReloaded: 'Your assets could not be fully reloaded.', reload: 'Reload', showAll: 'Show all ships',
      noScript: 'Your assets are only reloaded with JavaScript.', called: (name) => `“${name}”`, fitsFor: (ship) => ` for ${ship}`,
    },
  });
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { afterNavigate, invalidate } from '$app/navigation';
  import { number } from '../../lib/bench/format.ts';
  import { CATEGORIES } from '../../lib/hangar/categories.ts';
  import { GROUPINGS, MOST_SHOWN, type Group, type Options, type ShownShip, type View } from '../../lib/hangar/hangar.ts';
  import { HANGAR_TEXTS as texts, packedText, stateTexts, unloaded } from '../../lib/hangar/texts.ts';
  import Board from '../../lib/ships/Board.svelte';
  import { isPlain } from '../../lib/ships/more.ts';
  import Card from '../../lib/ships/Card.svelte';
  import Filters from '../../lib/ships/Filters.svelte';
  import Peek from '../../lib/ships/Peek.svelte';
  import ValuesButton from '../../lib/ships/ValuesButton.svelte';
  import { PLACE_FIELD_NAMES, PLACE_FIELDS, securityText, type PlaceField } from '../../lib/hangar/where.ts';
  import { OwnStockLoader } from '../../lib/market/own-stock.svelte.ts';
  import type { OwnStock } from '../../lib/market/stock.ts';
  import { STOCK } from '../../lib/sync.ts';

  let {
    data,
  }: {
    data: {
      stamp: string;
      /** From the layout. */
      login: string | null;
      view: View;
      groups: Group[];
      options: Options;
      total: number;
      /** So many rows are not shown. */
      left: number;
      /** There is no ship at all, whatever is searched. */
      isEmpty: boolean;
      /** Filters without which something would be left. */
      hides: { field: keyof View; count: number }[];
      /** Empty when there is only one. */
      characters: { id: number; name: string }[];
      own: Pick<OwnStock, 'at' | 'latest' | 'without' | 'denied' | 'failed' | 'places'>;
    };
  } = $props();

  const ALL = { value: '', name: TEXTS.all };
  // Taken apart: a field whose value comes again as it was keeps what somebody is just writing into it.
  const { q, gruppe, kategorie, charakter, zeigen } = $derived(data.view);
  const chosen = $derived(PLACE_FIELD_NAMES.filter((field) => data.view[field] !== undefined));
  const listed = (names: Record<string, string>) => Object.entries(names).map(([value, name]) => ({ value, name }));
  const fields = $derived([
    { name: 'gruppe', label: TEXTS.group, value: gruppe as string, options: listed(GROUPINGS) },
    { name: 'kategorie', label: texts.fields.kategorie, value: kategorie ?? '', options: [ALL, ...listed(CATEGORIES)] },
    ...(data.characters.length > 0 ? [{ name: 'charakter', label: texts.fields.charakter, value: String(charakter ?? ''), options: [ALL, ...data.characters.map(({ id, name }) => ({ value: String(id), name }))] }] : []),
  ]);
  const more = $derived(PLACE_FIELD_NAMES.map((name) => ({
    name, label: PLACE_FIELDS[name], value: data.view[name] ?? '',
    options: data.options[name].map(({ value, name, security, count }) => ({ value, name: `${name}${security === undefined ? '' : ` ${securityText(security)}`} (${number(count)})` })),
  })));
  const isFiltered = $derived(q !== '' || kategorie !== undefined || charakter !== undefined || chosen.length > 0);
  /** The page as it is, but for this. */
  function pageWith(change: Partial<Record<keyof View, number | undefined>>): string {
    const all = Object.entries({ ...data.view, zeigen: undefined, ...change }).filter(([, value]) => value !== undefined && value !== '');
    return `/hangar?${new URLSearchParams(all.map(([name, value]) => [name, String(value)]))}`;
  }

  /** So many cards there were before the last click for more. Its link can be gone then, and the first new card gets the focus. */
  let shown: number | null = null;
  const cards = () => [...document.querySelectorAll<HTMLElement>('.card')].filter((card) => card.checkVisibility());
  afterNavigate(() => {
    if (shown !== null && document.activeElement === document.body) {
      const all = cards();
      (all[shown] ?? all.at(-1))?.querySelector<HTMLElement>('.open, summary')?.focus({ preventScroll: true });
    }
    shown = null;
  });

  /** Only the browser asks for what is new. */
  let live = $state(false);
  $effect(() => void (live = true));
  const loader = new OwnStockLoader();
  $effect(() => {
    loader.want('schiffe', data.stamp);
    return () => loader.clear();
  });
  const mark = ({ at, latest, without, denied, failed, places }: typeof data.own) => JSON.stringify([at, latest, without, denied, failed, places]);
  $effect(() => {
    const { known } = loader;
    if (known && mark(known) !== untrack(() => mark(data.own))) void invalidate(STOCK);
  });
  /** With the last names come their systems, which the answer does not have. */
  let wasNaming = false;
  $effect(() => {
    const { known } = loader;
    if (wasNaming && known && !known.naming) void invalidate(STOCK);
    wasNaming = known?.naming ?? false;
  });
  const isLoading = $derived(!loader.ended && !loader.failed);

  /** For the age of the stock. */
  let now = $state(Date.now());
  $effect(() => {
    const clock = setInterval(() => (now = Date.now()), 20_000);
    return () => clearInterval(clock);
  });

  /** The rows that are unfolded. Back from a fit they are as they were, or the page would be somewhere else. */
  let unfolded = $state<string[]>([]);
  const keyOf = ({ type, place, character }: ShownShip) => `${type} ${place} ${character}`;
  const keys = () => data.groups.flatMap(({ ships }) => ships.map(keyOf));
  /** Only their places in the page: the browser stores it, and whoever uses the computer next is not to read what somebody owns. */
  export const snapshot = {
    capture: () => unfolded.map((key) => keys().indexOf(key)).filter((at) => at >= 0),
    restore: (places: number[]) => (unfolded = places.flatMap((at) => keys()[at] ?? [])),
  };
  function fold(key: string, isOpen: boolean) {
    if (unfolded.includes(key) !== isOpen) unfolded = isOpen ? [...unfolded, key] : unfolded.filter((one) => one !== key);
  }
</script>

<svelte:head>
  <title>{texts.title} – Fitsune</title>
</svelte:head>

{#snippet safety(security: number | null)}{#if security !== null}{' '}<small class="security"><span class="hidden">{TEXTS.security} </span>{securityText(security)}</small>{/if}{/snippet}

<Filters
  title={texts.title} action="/hangar" search={{ name: 'q', label: texts.search, value: q }} {fields} {more}
  without={(name) => pageWith({ [name]: undefined })}
/>

<div class="says links" role="status">
  {#if data.total > 0}<strong>{texts.count(data.total)}</strong>{/if}
  {#each stateTexts(data.own, now, live && isLoading) as text (text)}<span>{text}</span>{/each}
  {#if loader.known?.naming && loader.asks}<span>{texts.naming}</span>{/if}
  {#if data.own.denied.length > 0}<a href="/crew">{TEXTS.toCrew}</a>{/if}
  {#if !isLoading}<span>{TEXTS.notReloaded}</span> <button type="button" onclick={() => loader.retry()}>{TEXTS.reload}</button>{/if}
  {#if data.isEmpty}
    {#if data.own.at && unloaded(data.own).length === 0}<span>{texts.none}</span>{/if}
  {:else if data.total === 0}
    <span>{texts.noMatch}</span>
    {#each data.hides as { field, count } (field)}<a href={pageWith({ [field]: undefined })}>{texts.without(field in PLACE_FIELDS ? PLACE_FIELDS[field as PlaceField] : texts.fields[field as keyof typeof texts.fields], count)}</a>{/each}
  {/if}
  {#if isFiltered}<a href="/hangar?gruppe={gruppe}">{TEXTS.showAll}</a>{/if}
  <noscript><span>{TEXTS.noScript}</span></noscript>
</div>

<Peek stamp="{data.stamp} {data.own.latest}">
  <Board groups={data.groups} unit={TEXTS.units} list="hangar {gruppe}" found={isFiltered ? pageWith({}) : ''} login={data.login}>
    {#snippet mark({ security })}{@render safety(security)}{/snippet}
    {#snippet cards({ ships, title })}
      {#each ships as ship (keyOf(ship))}
        {const [first, second] = $derived(ship.singles)}
        <Card
          {ship} title="{ship.count > 1 ? `${number(ship.count)} × ` : ''}{ship.name}" fold={second ? singles : undefined}
          bind:open={() => unfolded.includes(keyOf(ship)), (isOpen) => fold(keyOf(ship), isOpen)}
          {...first && !second && { href: `/werkbank?schiff=${first.id}`, opens: texts.open, peek: `/hangar/${first.id}`, called: first.name ?? ship.name }}
        >
          {#each ship.called as name, i (i)}<span class="line">{TEXTS.called(name)}</span>{/each}
          <span class="line">{ship.group}, {CATEGORIES[ship.category]}</span>
          {#if ship.placeName !== title}<span class="line at"><span class="place" title={ship.placeName}>{ship.placeName}</span>{@render safety(ship.security)}</span>{/if}
          <span class="line">{ship.character}, {packedText(ship)}</span>
          {#snippet aside()}
            <span class="more-links">
              {#if ship.fits > 0}<a class="fits" href="/fits?schiff={ship.type}">{texts.fits(ship.fits)}<span class="hidden">{TEXTS.fitsFor(ship.name)}</span></a>{/if}
              {#if first && !second}<a class="fits" href="/umbau?schiff={first.id}" aria-label="{texts.rebuild} {first.name ?? ship.name}">{texts.rebuild}</a>{/if}
            </span>
          {/snippet}
        </Card>
        {#snippet singles()}
          <ul class="singles">
            {#each ship.singles as { id, name } (id)}
              <li data-peek="/hangar/{id}">
                <a class="open" href="/werkbank?schiff={id}" title={texts.open}>{name ?? ship.name}{#if !name}{' '}<small>{texts.nameless}</small>{/if}</a>
                <ValuesButton name={name ?? ship.name} />
                <a class="fits" href="/umbau?schiff={id}" aria-label="{texts.rebuild} {name ?? ship.name}">{texts.rebuild}</a>
              </li>
            {/each}
          </ul>
          {#if ship.hidden > 0}<p class="more">{texts.moreShips(ship.hidden)}</p>{/if}
        {/snippet}
      {/each}
    {/snippet}
  </Board>
</Peek>
{#if data.left > 0}<p class="links">{#if zeigen < MOST_SHOWN}<a href={pageWith({ zeigen: zeigen + 1 })} data-sveltekit-reset="false" onclick={(event) => isPlain(event) && (shown = cards().length)}>{texts.more(data.left)}</a>{:else}{texts.tooMany(data.left)}{/if}</p>{/if}
{#if !data.isEmpty}<p class="about">{texts.about}</p>{/if}

<style>
  .says {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 14px;
    margin-bottom: 8px;
  }

  .more {
    margin: 4px 0 6px 8px;
    font-size: 13px;
  }

  .singles {
    max-height: 60vh;
    margin: 0;
    padding: 0 0 4px 8px;
    overflow-y: auto;
    list-style: none;
  }

  .singles li {
    display: flex;
    gap: 8px;
    border-top: 1px solid var(--hair);
  }

  .singles .open {
    flex: 1;
    align-content: center;
    min-width: 0;
    min-height: 44px;
    padding: 4px;
    font-size: 15px;
    line-height: 1.2;
    outline-offset: -3px;
  }

  .singles .open:hover {
    text-decoration: underline;
  }

  .line.at {
    display: flex;
    gap: 4px;
  }

  .security {
    flex: none;
    white-space: nowrap;
    font-size: 13px;
    font-weight: 400;
  }

  /* The group and the search have it in full. */
  .place {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .more-links {
    display: grid;
    align-self: center;
  }

  .fits {
    display: flex;
    align-items: center;
    align-self: center;
    max-width: 62px;
    min-width: 44px;
    min-height: 44px;
    font-size: 13px;
    line-height: 1.15;
  }

  .about {
    font-size: 14px;
  }
</style>
