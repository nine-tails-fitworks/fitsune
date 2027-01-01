<!-- What the signs at the slots mean and how the ring is used, in its window. -->
<script lang="ts">
  import { LATER_TEXTS } from '../latertexts.ts';
  import { TEXTS } from '../texts.ts';
  import Sign from './Sign.svelte';

  const { signs, help } = LATER_TEXTS;
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (so that the keyboard can scroll it) -->
<div tabindex="0" role="group" aria-label={TEXTS.board.legendTitle}>
  <ul class="signs">{#each Object.entries(signs) as [name, means] (name)}<li><Sign name={name as keyof typeof signs} />{means}</li>{/each}</ul>
  <ul>{#each help as line (line)}<li>{line}</li>{/each}</ul>
</div>

<style>
  div {
    padding: 10px 16px 18px;
    overflow-y: auto;
  }

  div:focus-visible {
    outline-offset: -3px;
  }

  li {
    margin: 8px 0;
  }

  .signs {
    padding: 0;
    list-style: none;
  }

  .signs li {
    display: flex;
    gap: 10px;
    align-items: center;
  }
</style>
