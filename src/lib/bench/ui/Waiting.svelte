<!-- One line about the draft that lies beside the fit that is open. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { draftTime } from '../draft.ts';
  import { LATER_TEXTS } from '../latertexts.ts';
  import type { Saving } from '../saving.svelte.ts';
  import { TEXTS } from '../texts.ts';

  let { saving }: { saving: Saving } = $props();
  const texts = LATER_TEXTS.leaving;
  let line: HTMLElement;

  /** The button that was pressed goes with it. */
  function then(change: () => void) {
    change();
    void tick().then(() => line?.querySelector('button')?.focus());
  }
</script>

<section class="line" aria-label={TEXTS.save.title} bind:this={line}>
  {#if saving.waiting}
    <p role="status">{texts.waits(saving.waiting.name, draftTime(saving.waiting.at))}</p>
    <button type="button" onclick={() => saving.goOn()}>{TEXTS.save.goOn}</button>
    <button type="button" class="danger" onclick={() => then(() => saving.dropWaiting())}>{texts.drop}</button>
  {:else if saving.gone}
    <p role="status">{texts.dropped(saving.gone.name)}</p>
    <button type="button" onclick={() => then(() => saving.bringBack())}>{TEXTS.save.bringBack}</button>
  {/if}
</section>

<style>
  .line {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    align-items: center;
    margin: 0 0 8px;
    padding: 4px 12px;
    background: var(--floor);
    border-left: 5px solid var(--lamp);
    border-radius: calc(10px * var(--round));
  }

  p {
    flex: 0 1 auto;
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
