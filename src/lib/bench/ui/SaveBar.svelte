<!-- The button that saves, and the questions that come up with it or with the draft. -->
<script lang="ts">
  import type { Saving } from '../saving.svelte.ts';
  import { TEXTS } from '../texts.ts';
  import Dialog from './Dialog.svelte';
  import Icon from './Icon.svelte';

  let { saving }: { saving: Saving | null } = $props();

  const texts = TEXTS.save;
</script>

<!-- Not disabled, because a button that is loses the focus. -->
<button type="button" class="save" title={texts.save} aria-label={texts.save} aria-disabled={!saving?.savable || saving.busy} onclick={() => saving?.save()}><Icon name="save" /><span class="word">{texts.save}</span></button>

{#if saving?.asks}
  <!-- Editing.svelte has it loaded with the first fit, so that the first visit stays small. -->
  {#await import('./Asks.svelte') then { default: Asks }}
    {#key saving.asks}{#if saving.asks}<Asks {saving} asks={saving.asks} />{/if}{/key}
  {:catch}<Dialog title={texts.title} onclose={() => saving.dismiss()}><p class="failed" role="alert">{TEXTS.alternatives.notLoaded}</p></Dialog>{/await}
{/if}

<style>
  .failed {
    margin: 0;
    padding: 14px 16px 18px;
    font-weight: 600;
    color: var(--lamp);
  }
</style>
