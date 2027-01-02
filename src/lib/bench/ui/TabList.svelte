<!-- Brings up one of the panels beside the slots. Only there where not all of them have room, see Bench.svelte. -->
<script lang="ts">
  import type { PanelName, Tabs } from '../tabs.svelte.ts';
  import { TEXTS } from '../texts.ts';

  let { tabs, wrong }: { tabs: Tabs; /** The panels with something that does not fit. */ wrong: PanelName[] } = $props();

  const texts = TEXTS.panels;
  let list: HTMLElement;

  function onkeydown(event: KeyboardEvent) {
    const at = tabs.there.indexOf(tabs.current);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 }[event.key];
    if (next === undefined || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    const name = tabs.there.at(next % tabs.there.length)!;
    tabs.choose(name);
    list.querySelector<HTMLElement>(`#tab-${name}`)?.focus();
  }
</script>

<div class={['tabs', { gone: !tabs.started }]} role="tablist" aria-label={texts.label} bind:this={list}>
  {#each tabs.there as name (name)}
    {const chosen = $derived(tabs.current === name)}
    <button
      type="button"
      role="tab"
      id="tab-{name}"
      aria-selected={chosen}
      aria-controls="panel-{name}"
      tabindex={chosen ? 0 : -1}
      onclick={() => tabs.choose(name)}
      {onkeydown}
    >
      {texts.names[name]}{#if wrong.includes(name)}<span class="wrong" aria-hidden="true">!</span><span class="hidden">, {texts.wrong}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .tabs {
    display: none;
  }

  @media (scripting: enabled) and (min-width: 1000px) and (max-width: 1799.98px) {
    .tabs {
      display: flex;
      order: -2;
      flex-wrap: wrap;
      gap: 2px;
      margin-bottom: 6px;
      container-type: inline-size;
      border-bottom: 3px solid var(--lamp);
    }
  }

  .tabs:has(.wrong) {
    --sign: 26px;
  }

  .gone {
    visibility: hidden;
  }

  /* Whole words in one row, as large as the column allows. With the adviser there can be two. */
  button {
    flex: 1 0 auto;
    min-width: 44px;
    padding: 4px 2px;
    font-size: clamp(12px, (100cqi - var(--sign, 0px) - 80px) / 19.6, 16px);
    white-space: nowrap;
    color: var(--cream);
    background: var(--floor);
    border-color: var(--outline);
    border-bottom: 0;
    border-radius: calc(8px * var(--round)) calc(8px * var(--round)) 0 0;
  }

  /* Not only by its colour: its lower edge is open, too. */
  button[aria-selected='true'] {
    color: var(--ink);
    background: var(--lamp);
    border-color: var(--lamp);
    text-decoration: underline 2px;
    text-underline-offset: 4px;
  }

  button:hover {
    color: var(--ink);
    background: var(--cream);
  }

  .wrong {
    display: inline-block;
    width: 20px;
    margin-left: 6px;
    line-height: 20px;
    color: var(--ink);
    background: var(--coral);
    border-radius: 50%;
  }
</style>
