<!-- Says where a value comes from. Exists only while it is open. -->
<script lang="ts">
  import { sourcesOf } from '../sources.ts';
  import { TEXTS } from '../texts.ts';
  import type { Bench } from '../bench.svelte.ts';
  import Dialog from './Dialog.svelte';

  let { bench, label, value, of, about, onclose }: { bench: Bench; label: string; value: string; of: number[]; about?: string; onclose: () => void } = $props();

  const sections = $derived(sourcesOf(bench.flown, bench.sde, of));
</script>

<Dialog title="{label}: {value}" {onclose}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (so that the keyboard can scroll it) -->
  <div class="scroll" tabindex="0" role="group" aria-label={label}>
    {#if about}<p>{about}</p>{/if}
    {#each sections as section, i (i)}
      <section>
        <h3>{section.title}</h3>
        <ul>
          {#each section.rows as row, j (j)}
            <li><span>{row.name}</span> <b>{row.amount}</b></li>
          {/each}
        </ul>
      </section>
    {:else}
      <p>{TEXTS.sources.none}</p>
    {/each}
  </div>
</Dialog>

<style>
  h3 {
    margin: 14px 0 4px;
    font-size: 17px;
    line-height: 1.3;
    color: var(--lamp);
  }

  .scroll {
    padding: 0 16px 16px;
    overflow-y: auto;
  }

  .scroll:focus-visible {
    outline-offset: -3px;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0 16px;
    padding: 4px 0;
    border-bottom: 1px solid var(--wall);
  }

  b {
    font-variant-numeric: tabular-nums;
  }
</style>
