<!-- Folds one of the columns of a wide window to a strip, and is the strip then, so that the focus stays on it. The columns are those of Editing.svelte. -->
<script lang="ts">
  import type { Column, Tabs } from '../tabs.svelte.ts';
  import { TEXTS } from '../texts.ts';

  let { column, tabs, wrong = false }: { column: Column; tabs: Tabs; /** Something in it does not fit. */ wrong?: boolean } = $props();

  const texts = TEXTS.panels;
  const name = $derived(texts.columns[column]);
  const folded = $derived(tabs.isFolded(column));
</script>

<button
  type="button"
  class={['fold', { strip: folded, bar: column === 'values' }]}
  aria-label="{texts.column(name)}{folded && wrong ? `, ${texts.wrong}` : ''}"
  aria-expanded={!folded}
  aria-controls={column === 'values' ? 'panel-values panel-holds' : `panel-${column}`}
  title={folded ? texts.unfold : texts.foldAway}
  onclick={() => tabs.fold(column)}
>
  {#if folded || column === 'values'}<span class="name">{name}</span>{/if}
  {#if folded && wrong}<span class="wrong">!</span>{/if}
</button>

<style>
  .fold {
    display: none;
  }

  @media (scripting: enabled) and (min-width: 1800px) {
    .fold {
      position: absolute;
      top: 0;
      right: 0;
      z-index: 1;
      display: flex;
      gap: 10px;
      align-items: center;
      justify-content: center;
      min-width: 44px;
      min-height: 44px;
      padding: 0;
      color: var(--cream);
      background: none;
      border-color: transparent;
      border-radius: calc(10px * var(--round));
    }

    .fold::after {
      content: '»' / '';
      font-size: 22px;
      line-height: 1;
    }

    /* The values have no title of their own. */
    .bar {
      position: static;
      justify-content: space-between;
      width: 100%;
      padding: 0 15px 0 12px;
      background: var(--floor);
    }

    .strip {
      position: static;
      flex-direction: column;
      justify-content: start;
      width: 44px;
      height: 100%;
      min-height: 260px;
      padding: 12px 0;
      background: var(--floor);
      border-color: var(--outline);
    }

    .strip::after {
      content: '☰' / '';
      order: -1;
    }

    .strip .name {
      writing-mode: vertical-rl;
      white-space: nowrap;
    }

    .fold:hover {
      color: var(--ink);
      background: var(--lamp);
    }
  }

  .wrong {
    width: 20px;
    line-height: 20px;
    color: var(--ink);
    text-align: center;
    background: var(--coral);
    border-radius: 50%;
  }
</style>
