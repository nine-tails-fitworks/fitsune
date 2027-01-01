<!-- One part beside the slots. Where only one of them has room, a tab brings it up, see Bench.svelte. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { COLUMNS, type PanelName, type Tabs } from '../tabs.svelte.ts';
  import Fold from './Fold.svelte';

  let { name, tabs, children }: { name: PanelName; tabs: Tabs; children: Snippet } = $props();
  /** The values share their column with the holds, see Bench.svelte. */
  const column = $derived(name === 'values' ? undefined : COLUMNS.find((one) => one === name));
</script>

<div
  class={['panel', { shown: tabs.current === name, runs: tabs.started, behind: tabs.isBehind(name), folded: column && tabs.isFolded(column) }]}
  id="panel-{name}"
  role={tabs.on ? 'tabpanel' : undefined}
  aria-labelledby={tabs.on ? `tab-${name}` : undefined}
>
  {#if column}<Fold {column} {tabs} />{/if}
  {@render children()}
</div>

<style>
  .panel {
    min-width: 0;
  }

  .folded > :global(:not(.fold)) {
    display: none;
  }

  @media (min-width: 1800px) {
    .behind {
      display: none;
    }
  }

  @media (min-width: 1000px) and (max-width: 1799.98px) {
    /* Stays where it is when the others go. */
    .shown {
      order: -1;
    }

    .runs:not(.shown) {
      display: none;
    }

    /* Until the page runs no tab can bring the others up. */
    .panel:not(.runs) {
      margin-bottom: 10px;
    }
  }

  /* Usually it runs at once. Then nobody has seen them come and go. */
  @media (scripting: enabled) and (min-width: 1000px) and (max-width: 1799.98px) {
    .panel:not(.runs, .shown) {
      /* Nothing moves here, so it also counts for those who want less motion. */
      animation: wait 1s !important;
    }
  }

  @keyframes wait {
    from,
    to {
      visibility: hidden;
    }
  }
</style>
