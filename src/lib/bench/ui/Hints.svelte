<!-- What the fox says, one hint at a time. Not a live region: hints change with every step and would talk over its message. -->
<script lang="ts">
  import Fox from '../../art/Fox.svelte';
  import { HINT_TEXTS as texts, hints as hintsFor } from '../hints.ts';
  import { TEXTS } from '../texts.ts';

  let {
    about,
    tails,
    on,
    onswitch,
    onswitchon,
    onfill = null,
  }: {
    /** Null while there is no fit. */
    about: Parameters<typeof hintsFor>[0] | null;
    tails: number;
    on: boolean;
    onswitch: () => void;
    /** Switches the module at `index` on. Null before the engine runs. */
    onswitchon: ((index: number) => void) | null;
    /** Fills the gaps. */
    onfill?: (() => void) | null;
  } = $props();

  const hints = $derived(about ? hintsFor(about) : []);
  /** The one somebody went on to. It stays as long as it is true. */
  let wanted = $state<string | null>(null);
  const at = $derived(Math.max(0, hints.findIndex(({ key }) => key === wanted)));
  const over = $derived(on && onswitchon ? hints[at]?.over : undefined);
  const switchOn = $derived(on ? hints[at]?.switchOn : undefined);
  let next = $state<HTMLButtonElement | null>(null);
  let toggle: HTMLButtonElement;

  // The button goes with the second hint, and it may have the focus.
  $effect.pre(() => {
    if (hints.length < 2 && next && next === document.activeElement) toggle.focus();
  });
</script>

<section aria-label={texts.label}>
  {#if on && hints.length > 0}
    <Fox {tails} />
    <p>{hints[at]!.text}</p>
  {/if}
  <div>
    {#if over}<button type="button" data-over={over} aria-haspopup="dialog">{texts.implants}</button>{/if}
    {#if switchOn !== undefined && onswitchon}
      <button type="button" onclick={() => onswitchon(switchOn)}>{TEXTS.hints.switchOn}</button>{/if}
    {#if on && hints[at]?.fill && onfill}<button type="button" onclick={onfill}>{TEXTS.alternatives.fill}</button>{/if}
    {#if on && hints.length > 1}
      <button type="button" bind:this={next} onclick={() => (wanted = hints[(at + 1) % hints.length]!.key)}>{texts.next(at + 1, hints.length)}</button>
    {/if}
    <button type="button" bind:this={toggle} onclick={onswitch}>{on ? texts.off : texts.on}</button>
  </div>
</section>

<style>
  section {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }

  section > :global(.fox) {
    flex: none;
    width: 60px;
  }

  p {
    flex: 1 1 130px;
    margin: 0;
    padding: 6px 12px;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.25;
    color: var(--print);
    background: var(--paper);
    border-radius: calc(12px * var(--round)) calc(12px * var(--round)) calc(12px * var(--round)) calc(2px * var(--round));
  }

  div {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-left: auto;
  }

  button {
    padding: 4px 8px;
    font-size: 15px;
    color: var(--cream);
    background: var(--floor);
    border-color: var(--outline);
  }

  button:hover {
    color: var(--ink);
    background: var(--cream);
  }

  /* In a low window two of the buttons have to stand beside each other, or the fox covers the limits. */
  @media (min-width: 1200px) and (max-width: 1799.98px) and (max-height: 749.98px) {
    div {
      column-gap: 2px;
    }

    button {
      padding-inline: 4px;
    }
  }
</style>
