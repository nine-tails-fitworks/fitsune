<!-- A button and what it opens below itself, or above where there is no room. Escape or a click beside it closes it. -->
<script lang="ts">
  import { tick, type Snippet } from 'svelte';

  let {
    label,
    kind = 'plain',
    face,
    children,
  }: {
    label: string;
    /** How the button looks. */
    kind?: 'plain' | 'arrow' | 'help' | 'funnel';
    face: Snippet;
    children: Snippet<[close: () => void]>;
  } = $props();

  const id = $props.id();
  let box: HTMLElement;
  let open = $state(false);
  const close = () => box.hidePopover();

  async function ontoggle({ newState }: ToggleEvent) {
    open = newState === 'open';
    await tick();
    if (open) box.querySelector<HTMLElement>('button, input:enabled')?.focus({ preventScroll: true });
  }
</script>

<button type="button" class={kind} popovertarget={id} title={label} aria-label={label} aria-expanded={open}>{@render face()}</button>
<div popover="auto" {id} role="group" aria-label={label} bind:this={box} {ontoggle}>{@render children(close)}</div>

<style>
  /* The browser knows the button it belongs to. One that does not puts it into the middle of the window. */
  div {
    width: max-content;
    max-width: min(420px, calc(100vw - 16px));
    max-height: 70vh;
    padding: 6px;
    overflow-y: auto;
    font-size: 16px;
    font-weight: 400;
    line-height: 1.3;
    color: var(--cream);
    text-align: start;
    background: var(--floor);
    border: 2px solid var(--lamp);
    border-radius: calc(10px * var(--round));
    box-shadow: 0 6px 20px #000a;
  }

  @supports (position-area: bottom) {
    div {
      inset: auto;
      margin: 4px 0;
      position-area: bottom span-left;
      /* The last two for a window that is hardly wider than the box: with the whole width, below or above. */
      position-try-fallbacks: flip-inline, flip-block, flip-block flip-inline, bottom span-all, top span-all;
    }
  }

  .arrow {
    width: 44px;
    min-width: 0;
    padding: 0;
  }

  .arrow :global(svg) {
    margin: auto;
  }

  /* The circle is small, what can be hit is not. */
  .help {
    display: inline-grid;
    place-items: center;
    width: 44px;
    height: 44px;
    margin: -10px -6px;
    padding: 0;
    background: none;
    border: 0;
  }

  .help :global(span) {
    width: 22px;
    font: 700 16px / 20px var(--numbers);
    color: var(--cream);
    border: 1.5px solid var(--outline);
    border-radius: 50%;
  }

  .help:hover :global(span),
  .help[aria-expanded='true'] :global(span) {
    color: var(--ink);
    background: var(--lamp);
    border-color: var(--lamp);
  }
</style>
