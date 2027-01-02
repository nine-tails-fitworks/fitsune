<!-- The head of a column. A click on its name sorts the rows: with `href` through the address, otherwise the page does it. -->
<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    title,
    hint,
    sorted,
    href,
    onsort,
    children,
  }: {
    title: string;
    /** What a click does. */
    hint?: string;
    /** Where the values go from top to bottom, when the rows are sorted by this column. */
    sorted: 'ascending' | 'descending' | undefined;
    href?: string;
    /** Without it, before the scripts are there, it is only a name. */
    onsort?: ((event: MouseEvent) => void) | undefined;
    /** Its filter. */
    children?: Snippet;
  } = $props();
</script>

<th scope="col" aria-sort={sorted}>
  <div>
    {#if href !== undefined}<a {href} title={hint} onclick={onsort}>{title}</a>
    {:else if onsort}<button type="button" title={hint} onclick={onsort}>{title}</button>
    {:else}<span>{title}</span>{/if}{@render children?.()}
  </div>
</th>

<style>
  div {
    display: flex;
    align-items: center;
  }

  a,
  button,
  span {
    display: flex;
    align-items: center;
    min-width: 44px;
    min-height: 44px;
    padding: 0;
    font: inherit;
    line-height: 1.15;
    overflow-wrap: normal;
    color: inherit;
    text-align: start;
    text-decoration: none;
    background: none;
    border: 0;
    border-radius: calc(4px * var(--round));
    outline-offset: -3px;
  }

  :is(a, button):hover {
    text-decoration: underline;
  }

  th[aria-sort] :is(a, button) {
    color: var(--lamp);
  }

  /* aria-sort says it to a screen reader. */
  th[aria-sort] :is(a, button)::after {
    margin-left: 4px;
    font-size: 11px;
    content: '▼' / '';
  }

  th[aria-sort='ascending'] :is(a, button)::after {
    content: '▲' / '';
  }
</style>
