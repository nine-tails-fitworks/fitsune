<!-- Undo or redo: one step with the button, several with the list behind the arrow, as in Word or Excel. -->
<script lang="ts">
  import { number } from '../format.ts';
  import { stepName, TEXTS } from '../texts.ts';
  import Drop from './Drop.svelte';
  import Icon from './Icon.svelte';

  let {
    way,
    steps,
    ongo,
  }: {
    way: 'undo' | 'redo';
    /** The nearest first. */
    steps: string[];
    ongo: (count: number) => void;
  } = $props();

  const texts = $derived(TEXTS.steps[way]);
  /** So many are marked: all up to the one that is pointed at. */
  let pointed = $state(1);
  /** The keys may take steps away while the list is open. */
  const marked = $derived(Math.max(1, Math.min(pointed, steps.length)));
  let list = $state<HTMLElement>();

  function onkeydown(event: KeyboardEvent) {
    const next = { ArrowDown: marked, ArrowUp: marked - 2, Home: 0, End: steps.length - 1 }[event.key];
    if (next === undefined || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    list!.querySelectorAll('button')[Math.min(Math.max(0, next), steps.length - 1)]?.focus();
  }
</script>

<div class="split">
  <!-- Not disabled, because a button that is loses the focus. -->
  <button type="button" title="{texts.name} ({texts.keys})" aria-label={texts.name} aria-disabled={steps.length === 0} onclick={() => ongo(1)}><Icon name={way} /></button>
  <Drop label={texts.list} kind="arrow">
    {#snippet face()}<Icon name="down" />{/snippet}
    {#snippet children(close)}
      {#if steps.length > 0}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions (the keys go from one of its buttons to the next) -->
        <ol bind:this={list} {onkeydown}>
          {#each steps as step, i (i)}
            <li>
              <button
                type="button"
                class={{ marked: i < marked }}
                tabindex={i === marked - 1 ? 0 : -1}
                onpointermove={() => (pointed = i + 1)}
                onfocus={() => (pointed = i + 1)}
                onclick={() => (close(), ongo(i + 1), (pointed = 1))}>{stepName(step)}</button>
            </li>
          {/each}
        </ol>
        <p>{texts.count(number(marked), marked)}</p>
      {:else}
        <p>{texts.none}</p>
      {/if}
    {/snippet}
  </Drop>
</div>

<style>
  .split {
    display: flex;
  }

  .split > button {
    width: 44px;
    padding: 0 8px;
    border-radius: calc(8px * var(--round)) 0 0 calc(8px * var(--round));
  }

  .split > :global(.arrow) {
    margin-left: -2px;
    border-radius: 0 calc(8px * var(--round)) calc(8px * var(--round)) 0;
  }

  ol {
    max-height: 50vh;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }

  li button {
    width: 100%;
    min-height: 44px;
    padding: 4px 10px;
    font-weight: 400;
    color: var(--cream);
    text-align: start;
    background: none;
    border-color: transparent;
    border-radius: 0;
  }

  @media (pointer: fine) {
    li button {
      min-height: 32px;
    }
  }

  /* Not only by its colour: the line at the side goes from the first to the last. */
  li .marked {
    background: var(--wall);
    border-left: 5px solid var(--lamp);
  }

  li button:focus-visible {
    outline-offset: -3px;
  }

  p {
    margin: 0;
    padding: 8px 10px 4px;
    font-weight: 600;
  }
</style>
