<!-- The cards of ships or fits on the tool wall, in groups with a heading each, which folds its group away. A group without a title has none. -->
<script lang="ts" module>
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: { unfold: 'Alle aufklappen', fold: 'Alle zuklappen' },
    en: { unfold: 'Expand all', fold: 'Collapse all' },
  });
</script>

<script lang="ts" generics="G extends { key: string; title: string; count: number }">
  import type { Snippet } from 'svelte';
  import { number } from '../bench/format.ts';
  import { loadFolded, saveFolded } from './folded.ts';

  let {
    groups,
    unit,
    cards,
    mark,
    level = 2,
    short = false,
    list,
    found = '',
    login,
  }: {
    groups: G[];
    /** What is counted, one and many. */
    unit: [string, string];
    cards: Snippet<[G]>;
    /** Behind the title. */
    mark?: Snippet<[G]>;
    level?: 2 | 3;
    /** A phone has only the first five, as many as PHONE_SHOWN says. */
    short?: boolean;
    /** Its name and how it is grouped: what is folded away in it is remembered under that. */
    list: string;
    /** What is searched or filtered. Then all groups are open at first, and nothing is remembered. */
    found?: string;
    /** The mark of the session. */
    login: string | null;
  } = $props();

  const id = $props.id();
  /** The server does not know what is folded, and without scripts nothing would unfold it. */
  let live = $state(false);
  let kept = $state.raw<string[]>([]);
  // Before the page is drawn, so that Back finds it as high as it was.
  $effect.pre(() => {
    kept = loadFolded();
  });
  $effect(() => {
    live = true;
  });
  let away = $derived.by<string[]>(() => (void [found, list], []));
  const nameOf = ({ key }: G) => `${list} ${key}`;
  const folded = $derived(found ? away : kept);
  const isFolded = (group: G) => group.title !== '' && folded.includes(nameOf(group));
  const titled = $derived(groups.filter(({ title }) => title !== ''));
  const allFolded = $derived(titled.every(isFolded));

  function fold(which: G[], isAway: boolean) {
    const names = which.map(nameOf);
    // Another tab can have changed it.
    const others = (found ? away : loadFolded()).filter((one) => !names.includes(one));
    const next = isAway ? [...others, ...names] : others;
    if (found) away = next;
    else {
      kept = next;
      saveFolded(next, login);
    }
  }
</script>

{#if live && titled.length > 1}
  <p class="all"><button type="button" onclick={() => fold(titled, !allFolded)}>{allFolded ? TEXTS.unfold : TEXTS.fold}</button></p>
{/if}
<div class="groups">
  {#each groups as group, i (group.key)}
    <section>
      {#if group.title}
        <svelte:element this={`h${level}`} class="title">
          <button type="button" aria-expanded={!isFolded(group)} aria-controls="{id}-{i}" onclick={() => fold([group], !isFolded(group))}>{group.title}{@render mark?.(group)} <span class="count">{number(group.count)}<span class="hidden"> {unit[group.count === 1 ? 0 : 1]}</span></span></button>
        </svelte:element>
      {/if}
      <ul id="{id}-{i}" class={['board', { short }]} hidden={isFolded(group)}>{@render cards(group)}</ul>
    </section>
  {/each}
</div>

<style>
  /* Small groups share a line, so that a station with one ship is no bar across the page. */
  .groups {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 14px;
  }

  section {
    min-width: 0;
    max-width: 100%;
  }

  .title {
    margin: 0;
    font-size: 17px;
  }

  .title button {
    max-width: 100%;
    min-height: 44px;
    padding: 4px 8px 4px 0;
    font: inherit;
    color: inherit;
    text-align: start;
    overflow-wrap: anywhere;
    background: none;
    border: 0;
  }

  .title button:hover {
    text-decoration: underline;
  }

  /* As before the name of a fold on every page, and nothing of it is read out. */
  .title button::before {
    display: inline-block;
    margin-right: 8px;
    border: 5px solid transparent;
    border-right-width: 0;
    border-left: 8px solid var(--lamp);
    content: '';
  }

  .title [aria-expanded='true']::before {
    transform: rotate(90deg);
  }

  .all {
    margin: 0 0 4px;
  }

  .count {
    margin-left: 4px;
    font-family: var(--numbers);
    color: var(--lamp);
  }

  .board {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
    padding: 8px;
  }

  .board[hidden] {
    display: none;
  }

  /* The others in its line do not grow with it. */
  .board:has(:global([open])) {
    align-items: flex-start;
  }

  @media (max-width: 700px) {
    section {
      flex: 1 1 100%;
      max-width: none;
    }

    .short > :global(li:nth-child(n + 6)) {
      display: none;
    }
  }
</style>
