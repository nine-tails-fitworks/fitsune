<!-- One group of slots: its name and its places. -->
<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    id,
    title,
    seats,
    children,
  }: {
    id: string;
    title: string;
    /** How many places have room in the ring, see Board.svelte. */
    seats?: number;
    children: Snippet;
  } = $props();
</script>

<section aria-labelledby={id} data-seats={seats}>
  <h3 {id}>{title}</h3>
  <ol class="places" data-title={title}>{@render children()}</ol>
</section>

<style>
  section {
    min-width: 0;
  }

  h3 {
    display: inline-block;
    margin: 0;
    padding: 2px 12px;
    font-size: 16px;
    color: var(--cream);
    background: var(--dark);
    border-radius: calc(6px * var(--round)) calc(6px * var(--round)) 0 0;
  }

  .places {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
