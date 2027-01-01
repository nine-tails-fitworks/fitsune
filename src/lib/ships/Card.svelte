<!-- A ship or a fit: all of the card is its link, or unfolds what is in it. `children` are its lines, `aside` what else can be done. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import ShipImage from '../art/ShipImage.svelte';
  import ValuesButton from './ValuesButton.svelte';

  let {
    ship,
    title,
    href,
    opens,
    peek,
    called = title,
    fold,
    open = $bindable(false),
    children,
    aside,
  }: {
    ship: { type: number; name: string };
    title: string;
    /** Without it and without `fold` there is nothing to click. */
    href?: string;
    /** What the click does, where it is not to be seen. */
    opens?: string;
    /** Where its values are. */
    peek?: string;
    /** Whose values they are. */
    called?: string;
    fold?: Snippet;
    open?: boolean;
    children: Snippet;
    aside?: Snippet;
  } = $props();
</script>

{#snippet face()}
  <ShipImage typeId={ship.type} name={ship.name} size={128} />
  <span><span class="name">{title}</span>{@render children()}</span>
{/snippet}

<li class="card" data-peek={peek}>
  {#if fold}
    <details bind:open>
      <summary class="face">{@render face()}</summary>
      {@render fold()}
    </details>
  {:else if href}
    <a class="open face" {href}>{@render face()}{#if opens}<span class="hidden">, {opens}</span>{/if}</a>
    {#if peek}<ValuesButton name={called} />{/if}
  {:else}
    <div class="face">{@render face()}</div>
  {/if}
  {@render aside?.()}
</li>

<style>
  .card {
    display: grid;
    flex: 1 1 288px;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 0 8px;
    align-items: start;
    width: 288px;
    max-width: min(100%, 330px);
    padding: 0 8px 0 0;
  }

  /* All of the card but its other links. */
  .face {
    display: grid;
    grid-template-columns: 48px minmax(0, 1fr);
    gap: 0 8px;
    align-items: center;
    min-height: 56px;
    padding: 4px 0 4px 4px;
    text-decoration: none;
    outline-offset: -3px;
  }

  summary {
    cursor: pointer;
  }

  :is(a, summary).face:hover .name {
    text-decoration: underline;
  }

  /* As before the name of a fold on every page. */
  summary .name::before {
    display: inline-block;
    width: 14px;
    content: '▸';
  }

  [open] > summary .name::before {
    content: '▾';
  }

  .name {
    display: block;
    font-size: 16px;
    font-weight: 700;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }

  .card :global(.line) {
    display: block;
    font-size: 13px;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  @media (max-width: 700px) {
    .card {
      flex: 1 1 100%;
      max-width: none;
    }
  }
</style>
