<script lang="ts" module>
  import { number } from '../../lib/bench/format.ts';
  import { texts } from '../../lib/i18n.ts';

  const PAGE_TEXTS = texts({
    de: {
      title: 'Fittings',
      group: 'Gruppieren', category: 'Kategorie', source: 'Herkunft', doctrine: (name: string, room: string) => `Doktrin ${name}, ${room}`, all: 'Alle', hull: 'Schiffstyp', character: 'Charakter',
      search: 'Name, Schiff, Klasse oder Tag', searchGame: 'Name des Fits, Schiff oder Klasse',
      count: (count: number) => `${number(count)} ${count === 1 ? 'Fit' : 'Fits'}`,
      units: ['Fit', 'Fits'] as [string, string],
      more: (count: number) => `Mehr zeigen, es fehlen noch ${number(count)}`,
      showAll: 'Alle Fits zeigen', newFit: 'Neuer Fit', fromGame: 'Aus dem Spiel holen', compare: 'Zwei Fits vergleichen', asFleet: 'Als Flotte öffnen',
      toFit: 'Zum Fit', inVideo: (dps: number, ehp: number) => `${number(dps)} DPS, ${number(ehp)} EHP mit allen Skills auf V`,
      yours: 'Alle Fits', none: 'Du hast noch keine Fits.', noneFor: (text: string) => `Kein Fit passt zu „${text}“.`, noMatch: 'Kein Fit passt dazu.',
      refitOf: (name: string) => `Refit von „${name}“`,
      changed: (time: string, tags: string) => `geändert ${time}${tags && `, Tags: ${tags}`}`,
      save: 'Speichern',
      inGame: 'Fits im Spiel', show: 'Fits anzeigen', onlyNew: 'Nur neue',
      about: (name: string, all: number, news: number) => `${name}: ${number(all)} ${all === 1 ? 'Fit' : 'Fits'}, ${number(news)} neu`,
      loading: 'Die Fits aus dem Spiel werden geladen …', failed: 'Die Fits aus dem Spiel ließen sich nicht laden. Lade die Seite neu.',
      noneInGame: (name: string) => (name ? `${name} hat keine Fits im Spiel.` : 'Keiner deiner Charaktere hat Fits im Spiel.'), everybody: 'Alle Charaktere', allFetched: 'Du hast schon alle geholt.',
      isFetched: '✓ schon geholt', fetch: 'Holen', fetchOne: (name: string) => `„${name}“ holen`,
      fetched: (name: string) => `„${name}“ ist geholt.`, gone: (name: string) => `„${name}“ gibt es im Spiel nicht mehr.`, notFetched: (name: string) => `„${name}“ ließ sich nicht holen. Versuche es noch einmal.`,
      file: {
        title: 'Fits von Corp oder Allianz',
        why: 'EVE gibt die Fits von Corp und Allianz keinem anderen Programm. Was das Spiel als Datei exportiert, kannst du aber hier hochladen.',
        how: 'Öffne im Spiel das Fenster mit deinen gespeicherten Fits und exportiere dort, was du brauchst. Das Spiel legt eine XML-Datei an, meist in „Dokumente\\EVE\\fittings“.',
        label: 'XML-Datei, höchstens 500 KB', tag: 'Tag für alle (freiwillig)', send: 'Datei hochladen',
        share: 'Mit einem Tag findest du sie hier wieder. Ein FC nimmt damit alle auf einmal in eine Doktrin, und die ganze Gruppe sieht sie.',
        more: (count: number) => `und ${number(count)} weitere`,
      },
    },
    en: {
      title: 'Fittings',
      group: 'Group', category: 'Category', source: 'Source', doctrine: (name, room) => `Doctrine ${name}, ${room}`, all: 'All', hull: 'Ship class', character: 'Character',
      search: 'Name, ship, class or tag', searchGame: 'Name of the fit, ship or class',
      count: (count) => `${number(count)} ${count === 1 ? 'fit' : 'fits'}`,
      units: ['fit', 'fits'],
      more: (count) => `Show more, ${number(count)} left`,
      showAll: 'Show all fits', newFit: 'New fit', fromGame: 'Fetch from the game', compare: 'Compare two fits', asFleet: 'Open as fleet',
      toFit: 'To the fit', inVideo: (dps, ehp) => `${number(dps)} DPS, ${number(ehp)} EHP with all skills at V`,
      yours: 'All fits', none: 'You have no fits yet.', noneFor: (text) => `No fit matches “${text}”.`, noMatch: 'No fit matches.',
      refitOf: (name) => `Refit of “${name}”`,
      changed: (time, tags) => `changed ${time}${tags && `, tags: ${tags}`}`,
      save: 'Save',
      inGame: 'Fits in the game', show: 'Show fits', onlyNew: 'Only new ones',
      about: (name, all, news) => `${name}: ${number(all)} ${all === 1 ? 'fit' : 'fits'}, ${number(news)} new`,
      loading: 'The fits from the game are loading …', failed: 'The fits from the game could not be loaded. Reload the page.',
      everybody: 'All characters', noneInGame: (name) => !name ? 'None of your characters has fits in the game.' : `${name} has no fits in the game.`, allFetched: 'You have already fetched all of them.',
      isFetched: '✓ already fetched', fetch: 'Fetch', fetchOne: (name) => `Fetch “${name}”`,
      fetched: (name) => `“${name}” is fetched.`, gone: (name) => `“${name}” is no longer in the game.`, notFetched: (name) => `“${name}” could not be fetched. Try again.`,
      file: {
        title: 'Fits of a corporation or alliance',
        why: 'EVE gives the fits of corporations and alliances to no other program. But what the game exports as a file you can upload here.',
        how: 'In the game, open the window with your saved fits and export there what you need. The game writes an XML file, mostly in “Documents\\EVE\\fittings”.',
        label: 'XML file, at most 500 KB', tag: 'Tag for all (optional)', send: 'Upload the file',
        share: 'With a tag you find them here again. An FC can use it to add all of them to a doctrine at once, and the whole group sees them.',
        more: (count) => `and ${number(count)} more`,
      },
    },
  });

  /** What was searched among the fits in the game. Never stored, unlike a snapshot: the next login loads the page anew, and after a reload it is gone. */
  let searched: { q: string; typ: string | undefined } | undefined;
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { afterNavigate, invalidate } from '$app/navigation';
  import type { SubmitFunction } from '$app/forms';
  import { remember, remembered } from '../../lib/bench/remember.ts';
  import { TEXTS } from '../../lib/bench/texts.ts';
  import { timeText } from '../../lib/clock.svelte.ts';
  import { enhance } from '../../lib/forms.ts';
  import { CATEGORIES } from '../../lib/hangar/categories.ts';
  import { HANGAR_TEXTS } from '../../lib/hangar/texts.ts';
  import { LINK_TEXTS } from '../../lib/library/linktexts.ts';
  import VideoSource from '../../lib/library/VideoSource.svelte';
  import type { ShownGameFits } from '../../lib/server/fits/requests.ts';
  import Board from '../../lib/ships/Board.svelte';
  import Card from '../../lib/ships/Card.svelte';
  import { isPlain } from '../../lib/ships/more.ts';
  import Filters, { type Field } from '../../lib/ships/Filters.svelte';
  import { FIT_GROUPINGS, GAME, groupFits, PHONE_SHOWN, SOURCES, togetherIn, type Source, type FitGroup, type FitView, type ListedFit } from '../../lib/ships/fits.ts';
  import Peek from '../../lib/ships/Peek.svelte';
  import { FITS } from '../../lib/sync.ts';

  type Fit = ListedFit & { id: string; tags: string[]; refitOf?: string | null; at: Date };
  type GameFit = ShownGameFits['fits'][number];
  type GameView = FitView & { neu: boolean };
  type Classes = { name: string; count: number }[];
  let {
    data,
    form,
  }: {
    data: {
      stamp: string;
      /** From the layout. */
      login: string | null;
      view: FitView;
      hull: number | null;
      groups: FitGroup<Fit>[];
      total: number;
      left: number;
      classes: Classes;
      sources: { id: Source; count: number }[];
      hasFits: boolean;
      links: { kills: boolean; videos: boolean };
      tags: string[];
      characters: { id: number; name: string }[];
      game: ShownGameFits | null;
      gameView: GameView;
    };
    form: { message: string; notes?: string[]; text?: string; fitId?: string; video?: { id: string; fits: { id: string; ship: string; dps: number; ehp: number }[] } } | null;
  } = $props();

  const MOST_NOTES = 20;
  const listed = (names: Record<string, string>) => Object.entries(names).map(([value, name]) => ({ value, name }));
  /** Both lists have the same, but only the upper one has fits of others. */
  const fieldsOf = ({ gruppe, kategorie, herkunft }: FitView, prefix = '', sources: typeof data.sources = []): Field[] => [
    { name: `${prefix}gruppe`, label: PAGE_TEXTS.group, value: gruppe, options: listed(FIT_GROUPINGS).filter(({ value }) => value !== 'herkunft' || sources.length > 0) },
    ...(sources.length > 0 ? [{ name: `${prefix}herkunft`, label: PAGE_TEXTS.source, value: herkunft ?? '', options: [{ value: '', name: PAGE_TEXTS.all }, ...sources.map(({ id, count }) => ({ value: id, name: `${SOURCES[id]} (${number(count)})` }))] }] : []),
    { name: `${prefix}kategorie`, label: PAGE_TEXTS.category, value: kategorie ?? '', options: [{ value: '', name: PAGE_TEXTS.all }, ...listed(CATEGORIES)] },
  ];
  const moreOf = (typ: string | undefined, classes: Classes, prefix = ''): Field[] => [
    { name: `${prefix}typ`, label: PAGE_TEXTS.hull, value: typ ?? '', options: classes.map(({ name, count }) => ({ value: name, name: `${name} (${number(count)})` })) },
  ];
  /** Fields that say nothing are left out. */
  const address = (values: Record<string, string | number | boolean | null | undefined>, prefix = '') =>
    new URLSearchParams(Object.entries(values).flatMap(([name, value]) => (value ? [[prefix + name, String(value)]] : [])));
  const pageWith = (change: Partial<FitView>) =>
    `/fits?${address({ ...data.view, ...(data.hull && { q: '', schiff: data.hull }), zeigen: undefined, ...change })}`;
  const isFiltered = $derived(data.view.q !== '' || data.view.kategorie !== undefined || data.view.herkunft !== undefined || data.view.typ !== undefined);

  // Taken apart: when the page loads its data again and these are the same, what somebody has done here stays.
  const served = $derived(data.game?.characterId);
  const main = $derived(data.characters[0]?.id);
  /** 0 is everybody, and only there with more than one. */
  const first = $derived(data.characters.length > 1 ? 0 : main);
  let character = $derived(served ?? first);
  /** As text: when the page loads its data again and they are the same, nobody asks EVE again. */
  const characters = $derived(data.characters.map(({ id }) => id).join(' '));
  /** Comes after the page, which does not wait for EVE. */
  let loaded = $state.raw<ShownGameFits | 'failed' | null>(null);
  /** Only the browser loads them. */
  let live = $state(false);
  const game = $derived(served === character ? data.game : loaded);

  let view = $state.raw(untrack(() => data.gameView));
  /** Copied since the list came. By the character and the number in the game. */
  let taken = $state.raw<Record<string, string>>({});
  const keyOf = (fit: GameFit) => `${fit.pilot.id} ${fit.id}`;
  const ownOf = (fit: GameFit) => fit.own ?? taken[keyOf(fit)] ?? null;
  /** No longer in the game, and the list does not know it yet. */
  let gone = $state.raw<string[]>([]);
  const all = $derived(game && game !== 'failed' ? game.fits.filter((fit) => !gone.includes(keyOf(fit))) : []);
  const news = $derived(all.filter((fit) => !ownOf(fit)));
  const found = $derived(groupFits(view.neu ? news : all, view));
  const about = $derived(game && game !== 'failed' && !game.message ? PAGE_TEXTS.about(game.name || PAGE_TEXTS.everybody, all.length, news.length) : '');

  /** With no fits of one's own it is what somebody comes for. */
  let isOpen = $state(untrack(() => !data.hasFits || data.game !== null));
  $effect(() => {
    untrack(() => {
      const kept = remembered('game');
      if (location.hash === '#spiel' || served !== undefined) isOpen = true;
      else if (kept) isOpen = kept === 'open';
      live = true;
    });
  });
  $effect(() => {
    // Folded away nobody asks EVE for them.
    if (!live || !isOpen || character === undefined || served === character) return;
    const stop = new AbortController();
    const known = untrack(() => (loaded && loaded !== 'failed' && loaded.characterId === character ? loaded : null));
    loaded = known;
    void (character === 0 ? askAll(stop.signal, known === null) : ask(character, stop.signal).then((answer) => {
      if (!stop.signal.aborted) loaded = answer;
    }));
    return () => stop.abort();
  });

  const ask = (id: number, signal: AbortSignal): Promise<ShownGameFits | 'failed'> =>
    fetch(`/pilot/${id}/fits`, { signal, redirect: 'error' }).then((response) => (response.ok ? response.json() : 'failed'), () => 'failed');
  /** So many characters are still to come. */
  let coming = $state(0);
  /** One after the other, and what has come is shown: somebody can have many characters. A list that is there is replaced by a whole one. */
  async function askAll(signal: AbortSignal, isNew: boolean) {
    const lists: ShownGameFits[] = [];
    const ids = characters.split(' ').map(Number);
    for (const [i, id] of ids.entries()) {
      coming = ids.length - i;
      const answer = await ask(id, signal);
      if (signal.aborted) return;
      lists.push(answer === 'failed' ? { characterId: id, name: '', fits: [], message: PAGE_TEXTS.failed } : answer);
      if (i === ids.length - 1 || (isNew && lists.some(({ fits }) => fits.length > 0))) loaded = togetherIn(lists, '');
    }
    coming = 0;
  }

  /** Back from a fit the page is as it was left. The browser stores this, also for whoever uses it next, so it says neither who the characters are nor what they have or look for. */
  export const snapshot = {
    capture: () => {
      const { q, typ, ...chosen } = view;
      searched = { q, typ };
      return { view: chosen, isOpen, at: data.characters.findIndex(({ id }) => id === character) };
    },
    restore: (left: { view: Omit<GameView, 'q' | 'typ'>; isOpen: boolean; at: number }) =>
      ([view, isOpen, character] = [{ ...view, ...left.view, ...searched }, left.isOpen, data.characters[left.at]?.id ?? first]),
  };

  function pick(field: string, value: string) {
    if (field === 'character') [character, copied] = [Number(value), null];
    else view = { ...view, zeigen: 1, [field.slice(GAME.length)]: value || (field === `${GAME}q` ? '' : undefined) };
  }
  const gameWith = (change: Partial<FitView>) => `/fits?${address({ character })}&${address({ ...view, zeigen: undefined, ...change }, GAME)}#spiel`;

  let copied = $state.raw<{ message: string; fitId?: string } | null>(null);
  type List = 'deine-fits' | 'spiel';
  const cardsOf = (list: List) => [...document.querySelectorAll<HTMLElement>(`#${list} .card`)].filter((card) => card.checkVisibility());
  const focusOn = (card: HTMLElement | undefined) => card?.querySelector<HTMLElement>('.open')?.focus({ preventScroll: true });
  /** The list that gets longer, and how many cards it had. */
  let growing: { list: List; from: number } | null = null;
  /** The link for more goes with its last click. Then the first card that has come gets the focus. */
  function grown() {
    if (growing && document.activeElement === document.body) {
      const cards = cardsOf(growing.list);
      focusOn(cards[growing.from] ?? cards.at(-1));
    }
    growing = null;
  }
  afterNavigate(grown);

  /** The page stays as it is, and only the card changes. */
  const copy = (fit: GameFit): SubmitFunction => ({ formElement }) => {
    const key = keyOf(fit);
    const at = cardsOf('spiel').indexOf(formElement.closest<HTMLElement>('.card')!);
    copied = null;
    return async ({ result }) => {
      const fitId = result.type === 'redirect' ? result.location.split('/').at(-1) : result.type === 'success' ? (result.data as { fitId: string }).fitId : undefined;
      const isGone = result.type === 'error' && result.status === 404;
      const says = result.type === 'redirect' ? PAGE_TEXTS.fetched : isGone ? PAGE_TEXTS.gone : result.type === 'error' ? PAGE_TEXTS.notFetched : null;
      copied = { message: says ? says(fit.name || fit.ship) : String((result as { data?: { message?: string } }).data?.message), fitId };
      if (!fitId && !isGone) return;
      const hadFocus = formElement.contains(document.activeElement);
      if (fitId) taken = { ...taken, [key]: fitId };
      else gone = [...gone, key];
      await tick();
      // Its button is gone. With "Nur neue" so is the card, and the next one stands there.
      const cards = cardsOf('spiel');
      if (hadFocus && cards.length > 0) focusOn(cards[at] ?? cards.at(-1));
      else if (hadFocus) document.querySelector<HTMLElement>(`#spiel [name="${GAME}neu"]`)?.focus({ preventScroll: true });
      if (fitId) await invalidate(FITS);
    };
  };
</script>

<svelte:head>
  <title>{PAGE_TEXTS.title} – Fitsune</title>
</svelte:head>

{#snippet rest(list: List, shown: { left: number; total: number }, view: FitView, href: string, more?: (event: MouseEvent) => Promise<void>)}
  {const onPhone = $derived(view.gruppe === 'keine' && view.zeigen === 1 ? shown.left + Math.max(0, shown.total - shown.left - PHONE_SHOWN) : shown.left)}
  {#if onPhone > 0}
    <p class={['links', { phone: shown.left === 0 }]}>
      <a
        {href} data-sveltekit-reset="false"
        onclick={(event) => {
          if (!isPlain(event)) return;
          growing = { list, from: cardsOf(list).length };
          void more?.(event);
        }}><span class="wide">{PAGE_TEXTS.more(shown.left)}</span><span class="phone">{PAGE_TEXTS.more(onPhone)}</span></a>
    </p>
  {/if}
{/snippet}

<Filters
  title={PAGE_TEXTS.title} action="/fits" search={{ name: 'q', label: PAGE_TEXTS.search, value: data.view.q }}
  fields={fieldsOf(data.view, '', data.sources)} more={moreOf(data.view.typ, data.classes)} without={(name) => pageWith({ [name]: undefined })}
/>
<div class="says links">
  {#if data.total > 0}<strong>{PAGE_TEXTS.count(data.total)}</strong>{/if}
  {#if isFiltered}<a href="/fits">{PAGE_TEXTS.showAll}</a>{/if}
  <a class="jump" href="#neu">{PAGE_TEXTS.newFit}</a>
  <a href="#spiel" onclick={() => (isOpen = true)}>{PAGE_TEXTS.fromGame}</a>
  {#if data.hasFits}<a href="/vergleich">{PAGE_TEXTS.compare}</a>{/if}
  {#if data.tags.length > 0}
    <form class="fleet" method="get" action="/flotte">
      <label for="tag">Tag</label>
      <select id="tag" name="tag">
        {#each data.tags as tag (tag)}<option>{tag}</option>{/each}
      </select>
      <button>{PAGE_TEXTS.asFleet}</button>
    </form>
  {/if}
</div>

{#if form}
  <p class="links" role="status">{form.message}{#if form.fitId} <a href="/fits/{form.fitId}">{PAGE_TEXTS.toFit}</a>{/if}</p>
  {#if form.notes && form.notes.length > 0}
    <ul class="found notes">
      {#each form.notes.slice(0, MOST_NOTES) as note, i (i)}<li>{note}</li>{/each}
      {#if form.notes.length > MOST_NOTES}<li>{PAGE_TEXTS.file.more(form.notes.length - MOST_NOTES)}</li>{/if}
    </ul>
  {/if}
  {#if form.video && form.video.fits.length > 0}
    <div class="found">
      <ul>
        {#each form.video.fits as { id, ship, dps, ehp } (id)}
          <li class="links"><a href="/werkbank?bibliothek={id}">{LINK_TEXTS.openFit(ship)}</a> {PAGE_TEXTS.inVideo(dps, ehp)}</li>
        {/each}
      </ul>
      <VideoSource video={form.video.id} />
    </div>
  {/if}
{/if}

<Peek stamp={data.stamp}>
  <div class="columns">
    <section id="deine-fits">
      <h2 class="hidden">{PAGE_TEXTS.yours}</h2>
      {#if data.total === 0}
        <p>{!data.hasFits && !isFiltered ? PAGE_TEXTS.none : data.view.q ? PAGE_TEXTS.noneFor(data.view.q) : PAGE_TEXTS.noMatch}</p>
      {/if}
      <Board groups={data.groups} unit={PAGE_TEXTS.units} level={3} short={data.view.gruppe === 'keine' && data.view.zeigen === 1} list="fits {data.view.gruppe}" found={isFiltered || data.hull !== null ? pageWith({}) : ''} login={data.login}>
        {#snippet cards({ fits })}
          {#each fits as fit (fit.id)}
            <Card ship={{ type: fit.shipTypeId, name: fit.ship }} title={fit.name} href={fit.from ? `/werkbank?doktrin=${fit.id}` : `/fits/${fit.id}`} opens={fit.from && HANGAR_TEXTS.open} peek="/fits/{fit.id}/werte">
              <span class="line">{fit.ship}, {CATEGORIES[fit.category]}</span>
              {#if fit.refitOf}<span class="line">{PAGE_TEXTS.refitOf(fit.refitOf)}</span>{/if}
              <span class="line">{fit.from ? PAGE_TEXTS.doctrine(fit.from.doctrine, fit.from.name) : PAGE_TEXTS.changed(timeText(fit.at), fit.tags.join(', '))}</span>
            </Card>
          {/each}
        {/snippet}
      </Board>
      {@render rest('deine-fits', data, data.view, pageWith({ zeigen: data.view.zeigen + 1 }))}
    </section>

    <section id="neu">
      <h2>{PAGE_TEXTS.newFit}</h2>
      <form method="post" action="?/create">
        <p><label for="text">{data.links.kills || data.links.videos ? LINK_TEXTS.label(data.links) : TEXTS.start.pasteLabel}</label></p>
        <textarea id="text" name="text" rows="4" cols="70" required value={form?.text ?? ''}></textarea>
        <p><button>{PAGE_TEXTS.save}</button></p>
      </form>
      <details class="fold file">
        <summary>{PAGE_TEXTS.file.title}</summary>
        <p>{PAGE_TEXTS.file.why}</p>
        <p>{PAGE_TEXTS.file.how}</p>
        <form method="post" action="?/importFile" enctype="multipart/form-data">
          <p><label>{PAGE_TEXTS.file.label} <input type="file" name="file" accept=".xml" required onchange={({ currentTarget }) => currentTarget.setCustomValidity((currentTarget.files?.[0]?.size ?? 0) > 500_000 ? PAGE_TEXTS.file.label : '')} /></label></p>
          <p><label>{PAGE_TEXTS.file.tag} <input name="tag" maxlength="50" autocomplete="off" /></label></p>
          <p><button>{PAGE_TEXTS.file.send}</button></p>
        </form>
        <p>{PAGE_TEXTS.file.share}</p>
      </details>
    </section>
  </div>

  <details id="spiel" class="fold" bind:open={isOpen}>
    <!-- Only what the player does is remembered. The click comes before the change. -->
    <summary onclick={({ currentTarget }) => remember('game', (currentTarget.parentElement as HTMLDetailsElement).open ? 'folded' : 'open')}><h2>{PAGE_TEXTS.fromGame}</h2>{#if about}{' '}<span class="about">{about}</span>{/if}</summary>
    <Filters
      label={PAGE_TEXTS.inGame} action="/fits#spiel" submit={PAGE_TEXTS.show} search={{ name: `${GAME}q`, label: PAGE_TEXTS.searchGame, value: view.q }}
      fields={[{ name: 'character', label: PAGE_TEXTS.character, value: String(character), options: [...(data.characters.length > 1 ? [{ value: '0', name: PAGE_TEXTS.everybody }] : []), ...data.characters.map(({ id, name }) => ({ value: String(id), name }))] }, ...fieldsOf(view, GAME)]}
      more={moreOf(found.typ, found.classes, GAME)} without={(name) => gameWith({ [name.slice(GAME.length)]: undefined })} onpick={pick}
    >
      <label><input type="checkbox" name="{GAME}neu" checked={view.neu} onchange={({ currentTarget }) => (view = { ...view, zeigen: 1, neu: currentTarget.checked })} />{PAGE_TEXTS.onlyNew}</label>
    </Filters>
    <div class="says links" role="status">
      {#if game === null}
        {#if live}<span>{PAGE_TEXTS.loading}</span>{/if}
      {:else if game === 'failed'}
        <span>{PAGE_TEXTS.failed}</span>
      {:else if game.message}
        <span>{game.message}</span>
      {:else if all.length === 0}
        <span>{PAGE_TEXTS.noneInGame(game.name)}</span>
      {:else}
        <strong>{PAGE_TEXTS.count(found.total)}</strong>
        {#if character === 0 && coming > 0 && game === loaded}<span>{PAGE_TEXTS.loading}</span>{/if}
        {#each game.problems ?? [] as problem (problem)}<span>{problem}</span>{/each}
        {#if found.total === 0}<span>{view.neu && news.length === 0 ? PAGE_TEXTS.allFetched : PAGE_TEXTS.noMatch}</span>{/if}
      {/if}
      {#if copied}<span>{copied.message}</span>{#if copied.fitId}<a href="/fits/{copied.fitId}">{PAGE_TEXTS.toFit}</a>{/if}{/if}
    </div>
    <Board groups={found.groups} unit={PAGE_TEXTS.units} level={3} short={view.gruppe === 'keine' && view.zeigen === 1} list="spiel {view.gruppe}" found={view.q || view.kategorie || view.typ || view.neu ? gameWith({}) : ''} login={data.login}>
      {#snippet cards({ fits })}
        {#each fits as fit (keyOf(fit))}
          {const own = $derived(ownOf(fit))}
          <Card
            ship={{ type: fit.shipTypeId, name: fit.ship }} title={fit.name || fit.ship} peek="/pilot/{fit.pilot.id}/fits/{fit.id}"
            href={own ? `/fits/${own}` : `/werkbank?spiel=${fit.id}&charakter=${fit.pilot.id}`} opens={own ? undefined : HANGAR_TEXTS.open}
          >
            <span class="line">{fit.ship}, {CATEGORIES[fit.category]}</span>
            {#if character === 0}<span class="line">{fit.pilot.name}</span>{/if}
            {#if own}<span class="line">{PAGE_TEXTS.isFetched}</span>{/if}
            {#snippet aside()}
              {#if !own}
                <form class="take" method="post" action="?character={character}&/importGame" {@attach enhance(copy(fit))}>
                  <input type="hidden" name="character" value={fit.pilot.id} />
                  <input type="hidden" name="fitting" value={fit.id} />
                  <button aria-label={PAGE_TEXTS.fetchOne(fit.name || fit.ship)}>{PAGE_TEXTS.fetch}</button>
                </form>
              {/if}
            {/snippet}
          </Card>
        {/each}
      {/snippet}
    </Board>
    {@render rest('spiel', found, view, gameWith({ zeigen: view.zeigen + 1 }), async (event) => {
      event.preventDefault();
      view = { ...view, zeigen: view.zeigen + 1 };
      await tick();
      grown();
    })}
  </details>
</Peek>

<style>
  .says {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 14px;
    margin-bottom: 8px;
  }

  .fleet {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
  }

  .found {
    width: fit-content;
    margin: 0 0 12px;
    padding: 8px 12px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .notes {
    list-style: none;
  }

  .found ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .columns {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 320px;
    gap: 16px;
    margin-bottom: 12px;
  }

  .columns p {
    margin: 0 0 6px;
  }

  #neu h2 {
    margin: 0 0 4px;
    font-size: 17px;
  }

  textarea {
    width: 100%;
  }

  .file {
    margin-top: 10px;
    font-size: 15px;
  }

  .file input {
    width: 100%;
    min-height: 44px;
  }

  summary h2 {
    display: inline;
    margin: 0;
    font-size: inherit;
  }

  .about {
    margin-left: 10px;
    font-size: 15px;
    font-weight: 400;
  }

  .take {
    align-self: center;
  }

  .take button {
    padding: 4px 8px;
    font-size: 13px;
  }

  .jump,
  .phone {
    display: none;
  }

  @media (max-width: 900px) {
    .columns {
      grid-template-columns: minmax(0, 1fr);
    }

    .jump {
      display: inline-flex;
    }
  }

  @media (max-width: 700px) {
    textarea {
      height: 64px;
    }

    .file {
      margin: 0;
    }

    .columns {
      margin-bottom: 4px;
    }

    .phone {
      display: block;
    }

    span.phone {
      display: inline;
    }

    .wide {
      display: none;
    }
  }
</style>
