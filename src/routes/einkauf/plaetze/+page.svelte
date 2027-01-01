<script module lang="ts">
  import { tag, texts } from '../../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: 'Handelsplätze', lead: 'Der erste Platz ist dein Standard. Mit ISK je m³ rechnet Fitsune deinen Transport von dort mit ein.', standard: ' (Standard)',
      noAccess: 'Kein Zugang.', refused: 'Keiner deiner Charaktere darf hier handeln, oder die Freigabe fehlt.', check: 'Noch einmal prüfen',
      cost: 'ISK je m³', costOf: (name: string) => ` von ${name}`, save: 'Speichern', saveCost: (name: string) => `: ISK je m³ von ${name}`,
      up: (name: string) => `${name} nach oben`, down: (name: string) => `${name} nach unten`, remove: 'Entfernen',
      add: 'Hinzufügen', hiddenAdd: ' hinzufügen',
      searchWith: 'Suchen mit', text: 'Station oder Struktur, mindestens 3 Zeichen', search: 'Suchen',
      who: 'Strukturen findet nur ein Charakter, der dort andocken darf. In deine Liste kommt eine Struktur, wenn er dort auch handeln darf.',
      noGrant: 'Für weitere Stationen und Strukturen braucht ein Charakter die Freigabe „Märkte in Strukturen“. Du schaltest sie auf der Seite', noGrantEnd: ' ein.',
      found: 'Gefunden', there: 'Schon in deiner Liste',
      cut: 'Die Suche ist nicht vollständig. EVE hat nicht alle Namen geliefert. Suche in einer Minute noch einmal.', more: 'Es gibt noch mehr Treffer. Schreib mehr vom Namen, um sie einzugrenzen.',
    },
    en: {
      title: 'Trading places', lead: 'The first place is your default. With ISK per m³ Fitsune includes your transport from there.', standard: ' (default)',
      noAccess: 'No access.', refused: 'None of your characters may trade here, or the permission is missing.', check: 'Check again',
      cost: 'ISK per m³', costOf: (name) => ` from ${name}`, save: 'Save', saveCost: (name) => `: ISK per m³ from ${name}`,
      up: (name) => `Move ${name} up`, down: (name) => `Move ${name} down`, remove: 'Remove',
      add: 'Add', hiddenAdd: ': add',
      searchWith: 'Search with', text: 'Station or structure, at least 3 characters', search: 'Search',
      who: 'Only a character who may dock there finds a structure. A structure goes on your list if that character may also trade there.',
      noGrant: 'For more stations and structures a character needs the permission “Markets in structures”. You turn it on on the page', noGrantEnd: '.',
      found: 'Found', there: 'Already on your list',
      cut: 'The search is not complete. EVE did not send all names. Search again in a minute.', more: 'There are more hits. Type more of the name to narrow them down.',
    },
  });
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { enhance } from '../../../lib/forms.ts';
  import type { SubmitFunction } from '$app/forms';
  import type { OwnPlace } from '../../../lib/market/places.ts';

  type Search = { found: { id: string; name: string }[]; more: boolean; cut: boolean; text: string; character: number };
  let { data, form }: {
    data: { places: OwnPlace[]; hubs: { id: string; system: string }[]; characters: { id: number; name: string }[] };
    form: { message: string; search?: Search } | null;
  } = $props();

  /** The last results stay while places are added from them. */
  let search = $state.raw(untrack(() => form?.search));
  $effect.pre(() => {
    if (form?.search) search = form.search;
  });

  /** Without a new page, so that the focus stays on the button and what is typed elsewhere is kept. */
  const inPlace: SubmitFunction = () => async ({ update }) => {
    const focused = document.activeElement;
    await update({ reset: false });
    if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
  };
  /** As it is typed: without anything between the thousands. */
  const typed = (value: number) => value.toLocaleString(tag(), { useGrouping: false, minimumFractionDigits: Number.isInteger(value) ? 0 : 2 });
</script>

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

<div class="top">
  <h1>{TEXTS.title}</h1>
  <p>{TEXTS.lead}</p>
</div>

<p role="status">{form?.message ?? ''}</p>

{#if data.places.length > 0}
  <ol class="board">
    {#each data.places as { id, name, iskPerM3, refused }, index (id)}
      <li class="card">
        <h2>{index + 1}. {name}{index === 0 ? TEXTS.standard : ''}</h2>
        {#if refused}
          <div class="line">
            <p><strong>{TEXTS.noAccess}</strong> {TEXTS.refused}</p>
            <form method="post" action="?/check" {@attach enhance(inPlace)}>
              <input type="hidden" name="place" value={id} />
              <button>{TEXTS.check}<span class="hidden">: {name}</span></button>
            </form>
          </div>
        {/if}
        <div class="line">
          <form method="post" action="?/cost" class="cost" {@attach enhance(inPlace)}>
            <input type="hidden" name="place" value={id} />
            <label for="cost-{id}">{TEXTS.cost}<span class="hidden">{TEXTS.costOf(name)}</span></label>
            <input id="cost-{id}" name="iskPerM3" inputmode="decimal" autocomplete="off" maxlength="20" required value={typed(iskPerM3)} />
            <button>{TEXTS.save}<span class="hidden">{TEXTS.saveCost(name)}</span></button>
          </form>
          <form method="post" action="?/move" {@attach enhance(inPlace)}>
            <input type="hidden" name="place" value={id} />
            <!-- Not disabled at the ends: the button that has just been pressed would lose the focus. -->
            <button name="to" value="up" aria-label={TEXTS.up(name)} aria-disabled={index === 0}>↑</button>
            <button name="to" value="down" aria-label={TEXTS.down(name)} aria-disabled={index === data.places.length - 1}>↓</button>
          </form>
          <form method="post" action="?/remove" {@attach enhance(inPlace)}>
            <input type="hidden" name="place" value={id} />
            <button class="danger">{TEXTS.remove}<span class="hidden">: {name}</span></button>
          </form>
        </div>
      </li>
    {/each}
  </ol>

  <section aria-labelledby="add">
    <h2 id="add">{TEXTS.add}</h2>
    {#if data.hubs.length > 0}
      <div class="line hubs">
        {#each data.hubs as { id, system } (id)}
          <form method="post" action="?/add" {@attach enhance(inPlace)}>
            <input type="hidden" name="place" value={id} />
            <button>{system}<span class="hidden">{TEXTS.hiddenAdd}</span></button>
          </form>
        {/each}
      </div>
    {/if}
    {#if data.characters.length > 0}
      <form method="post" action="?/search" class="search" {@attach enhance(inPlace)}>
        <label>{TEXTS.searchWith}
          <select name="character" value={search?.character ?? data.characters[0]!.id}>
            {#each data.characters as { id, name } (id)}<option value={id}>{name}</option>{/each}
          </select>
        </label>
        <label>{TEXTS.text}
          <input name="text" type="search" minlength="3" maxlength="100" required autocomplete="off" value={search?.text ?? ''} />
        </label>
        <button>{TEXTS.search}</button>
      </form>
      <p>{TEXTS.who}</p>
    {:else}
      <p>
        {TEXTS.noGrant}
        <a href="/crew">Crew</a>{TEXTS.noGrantEnd}
      </p>
    {/if}

    {#if search && search.found.length > 0}
      <ul class="board" aria-label={TEXTS.found}>
        {#each search.found as { id, name } (id)}
          <li class="card line">
            <p>{name}</p>
            {#if data.places.some((place) => place.id === id)}
              <p class="there">{TEXTS.there}</p>
            {:else}
              <form method="post" action="?/add" {@attach enhance(inPlace)}>
                <input type="hidden" name="place" value={id} />
                <input type="hidden" name="character" value={search.character} />
                <button>{TEXTS.add}<span class="hidden">: {name}</span></button>
              </form>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if search?.cut}
      <p>{TEXTS.cut}</p>
    {:else if search?.more}
      <p>{TEXTS.more}</p>
    {/if}
  </section>
{/if}

<style>
  .board {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 490px), 1fr));
  }

  .card {
    display: grid;
    gap: 6px;
    align-content: start;
    font-size: 15px;
    line-height: 1.25;
  }

  .card :is(h2, p) {
    margin: 0;
  }

  .card h2 {
    font-size: 17px;
  }

  .line,
  .search {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 10px;
  }

  .hubs,
  .search {
    justify-content: start;
  }

  .search {
    align-items: end;
  }

  .search label {
    display: grid;
  }

  .line > p {
    flex: 1 1 140px;
  }

  .line > .there {
    flex: none;
  }

  .cost {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .cost input:not([type='hidden']) {
    width: 100px;
    color: var(--cream);
  }

  .card button {
    min-width: 44px;
    padding: 4px 10px;
  }

  [aria-disabled='true'] {
    opacity: 0.45;
  }

  section > h2 {
    margin-top: 12px;
  }
</style>
