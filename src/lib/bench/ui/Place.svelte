<!-- One slot on the tool wall with what is in it. With `onopen` it is a button. Both ways take the same room. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Part, Sheet } from '../sheet.ts';
  import { stateWord, TEXTS } from '../texts.ts';
  import Sign, { stateSign, type SignName } from './Sign.svelte';

  let {
    place,
    part,
    at,
    noPlace = false,
    out = false,
    shown = false,
    marked = false,
    info,
    popup = true,
    onopen,
    children,
  }: {
    place: Sheet['racks'][number]['rack'];
    part: Part | null;
    /** The number of the slot, from 1. */
    at: number;
    noPlace?: boolean;
    /** Stands below the ring. */
    out?: boolean;
    /** Its buttons are there. */
    shown?: boolean;
    /** The charges to choose from go into it. */
    marked?: boolean;
    /** The id of what tells more about it. */
    info?: string | undefined;
    /** A click opens a window. */
    popup?: boolean;
    onopen: ((event: MouseEvent) => void) | null;
    /** Its buttons. */
    children?: Snippet;
  } = $props();

  const texts = TEXTS.board;
  const problems = $derived([...(noPlace ? [texts.noPlace] : []), ...(part?.problems ?? [])]);
  const signs = $derived<SignName[]>(
    part ? [...(problems.length > 0 ? (['problem'] as const) : []), stateSign(part), ...(part.mutation ? (['mutated'] as const) : [])] : [],
  );
</script>

<li class={{ out }}>
  <svelte:element
    this={onopen ? 'button' : 'div'}
    type={onopen ? 'button' : undefined}
    role={onopen ? 'button' : undefined}
    aria-haspopup={onopen && popup ? 'dialog' : undefined}
    aria-describedby={info}
    class={['place', { empty: !part, wrong: problems.length > 0, shown, marked }, part?.state]}
    data-place={place}
    data-slot={at - 1}
    data-item={part?.index}
    onclick={onopen}
  >
    <span class="number"><span class="hidden">{texts.slot} </span>{at}</span>
    {#if part}
      <!-- No alternative text: the name follows. -->
      <span class="icon"><img src="https://images.evetech.net/types/{part.typeId}/icon?size=64" alt="" width="32" height="32" loading="lazy" /></span>
      <span class="text">
        <span class="name">{part.name}</span>
        {#if part.charge}<small>{part.charge}</small>{:else if part.loadable}<small>{texts.noCharge}</small>{/if}
        <small class="state">{stateWord(part.state, part.maxState)}</small>
        {#if part.heldBack}<small class="state">{part.heldBack}</small>{/if}
        {#if part.mutated}<small class="state">{part.mutated}</small>{/if}
        {#each problems as problem (problem)}<small class="problem">{problem}</small>{/each}
      </span>
      {#if part.chargeTypeId !== null}
        <img class="charge" src="https://images.evetech.net/types/{part.chargeTypeId}/icon?size=32" alt="" width="24" height="24" loading="lazy" />
      {/if}
      <span class="signs">{#each signs as sign (sign)}<Sign name={sign} />{/each}</span>
    {:else}
      <span class="text">{texts.empty}</span>{' '}<span class={['more', { gone: !onopen }]}>{TEXTS.edit.fill}</span>
    {/if}
  </svelte:element>
  {@render children?.()}
</li>

<style>
  li {
    position: relative;
  }

  .place {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 46px;
    padding: 4px 10px 4px 8px;
    font-weight: 400;
    color: inherit;
    text-align: start;
    background: var(--paper);
    border: 0;
    border-radius: calc(4px * var(--round)) calc(10px * var(--round)) calc(10px * var(--round));
    box-shadow: var(--lift);
  }

  li:first-child > .place {
    border-top-left-radius: 0;
  }

  .empty {
    min-height: 44px;
    color: var(--cream);
    background: var(--empty);
    border: 2px dashed var(--empty-edge);
    box-shadow: none;
  }

  button.place:hover {
    color: var(--ink);
    background: var(--lamp);
  }

  /* On the wood and on the cards the yellow of the page is hard to see. */
  .place:focus-visible {
    outline-color: var(--cream);
    box-shadow: 0 0 0 7px var(--print);
  }

  .wrong {
    box-shadow:
      inset 5px 0 0 var(--bad-mark),
      var(--lift);
  }

  .marked:not(:focus-visible) {
    outline: 3px dashed var(--lamp);
    outline-offset: 1px;
  }

  .number {
    flex: none;
    width: 18px;
    font: 700 18px / 1 var(--numbers);
    text-align: right;
  }

  .icon {
    flex: none;
    width: 32px;
    height: 32px;
    overflow: hidden;
    background: var(--dark);
    border-radius: calc(6px * var(--round));
  }

  .text {
    min-width: 0;
    line-height: 1.25;
  }

  .name {
    font-weight: 600;
  }

  .more {
    margin-left: auto;
    font-weight: 600;
  }

  .charge {
    display: none;
  }

  .signs {
    display: flex;
    gap: 3px;
    margin-left: auto;
  }

  /* Not only by its sign: dark and struck. */
  .offline {
    background: var(--paper-off);
  }

  .offline .name {
    text-decoration: line-through;
  }

  .offline .icon {
    opacity: 0.5;
  }

  .gone {
    visibility: hidden;
  }

  small {
    display: block;
    font-size: 14px;
  }

  .state {
    font-style: italic;
  }

  .problem {
    font-weight: 700;
    color: var(--bad-print);
  }
</style>
