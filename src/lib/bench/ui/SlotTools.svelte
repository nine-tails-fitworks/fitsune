<!-- What can be done with a module, as buttons at its slot. One stop for the keyboard, the arrow keys go from one to the next. -->
<script lang="ts">
  import { TEXTS } from '../texts.ts';
  import type { Share } from './edit.ts';
  import Sign, { type SignName } from './Sign.svelte';

  let {
    name,
    turning,
    onammo,
    share,
    onreplace,
    onremove,
    onmore,
  }: {
    /** Of the slot. */
    name: string;
    /** Null for what has only one state. */
    turning: { sign: SignName; word: string; turn: (back: boolean) => void } | null;
    /** Null for what takes no ammunition. */
    onammo: (() => void) | null;
    /** Null for what is the only one of its kind. */
    share: Share | null;
    onreplace: () => void;
    onremove: () => void;
    onmore: () => void;
  } = $props();

  const texts = TEXTS.edit;
  const ICONS = {
    ammo: 'M7 21v-9c0-4 2-7 5-9 3 2 5 5 5 9v9zM7 16h10',
    replace: 'M4 8h13l-4-4M20 16H7l4 4',
    remove: 'M6 6l12 12M18 6 6 18',
    others: 'M5 12h.01M12 12h.01M19 12h.01',
  };
  const buttons = $derived([
    ...(onammo ? [{ icon: 'ammo' as const, label: TEXTS.ammo.open, run: onammo }] : []),
    ...(share ? [{ icon: 'share' as const, label: share.label, run: share.run }] : []),
    { icon: 'replace' as const, label: texts.replace, run: onreplace },
    { icon: 'remove' as const, label: texts.remove, run: onremove },
    { icon: 'others' as const, label: texts.moreActions, run: onmore },
  ]);
  let bar: HTMLElement;
  /** Which of them the Tab key reaches. */
  let at = $state(0);
  const all = () => [...bar.querySelectorAll('button')];

  function onkeydown(event: KeyboardEvent) {
    const there = all();
    const now = there.indexOf(document.activeElement as HTMLButtonElement);
    const next = { ArrowRight: now + 1, ArrowDown: now + 1, ArrowLeft: now - 1, ArrowUp: now - 1, Home: 0, End: -1 }[event.key];
    if (next === undefined || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    there.at(next % there.length)!.focus();
  }
</script>

<div class="slot-tools" role="toolbar" aria-label={texts.tools(name)} tabindex="-1" bind:this={bar} {onkeydown} onfocusin={({ target }) => (at = Math.max(0, all().indexOf(target as HTMLButtonElement)))}>
  {#if turning}
    <button
      type="button"
      class="turn"
      tabindex={at === 0 ? 0 : -1}
      title={texts.turnHint(turning.word)}
      aria-label={texts.turn(turning.word)}
      onclick={(event) => turning.turn(event.shiftKey)}
      oncontextmenu={(event) => (event.preventDefault(), turning.turn(true))}
    ><Sign name={turning.sign} /></button>
  {/if}
  {#each buttons as { icon, label, run }, i (icon)}
    <button type="button" class={icon} tabindex={at === i + (turning ? 1 : 0) ? 0 : -1} title={label} aria-label={label} aria-haspopup={icon === 'others' || icon === 'replace' ? 'dialog' : undefined} onclick={run}>
      {#if icon === 'share'}{share!.count}×{:else}<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d={ICONS[icon]} /></svg>{/if}
    </button>
  {/each}
</div>

<style>
  /* In a list at the right of the card, in the ring where Board.svelte puts them. */
  .slot-tools {
    --icon: 28px;
    position: absolute;
    top: 50%;
    right: 4px;
    z-index: 2;
    display: flex;
    gap: 2px;
    padding: 2px;
    background: var(--dark);
    border-radius: calc(9px * var(--round));
    translate: 0 -50%;
  }

  /* Off the middle of a card, or a click meant for the card would meet a button that just appeared. */
  @media (pointer: fine) {
    .slot-tools {
      top: calc(100% - 7px);
    }
  }

  button {
    display: grid;
    place-items: center;
    width: var(--icon);
    min-width: 0;
    height: var(--icon);
    min-height: 0;
    padding: 0;
    color: var(--cream);
    background: var(--wall);
    border: 1px solid var(--cream);
    border-radius: calc(7px * var(--round));
  }

  button:hover {
    color: var(--ink);
    background: var(--lamp);
  }

  button:focus-visible {
    z-index: 1;
    outline: 3px solid var(--lamp);
    outline-offset: 1px;
  }

  .share {
    font: 700 16px / 1 var(--numbers);
  }

  .remove:not(:hover) {
    color: #ffb39f;
    border-color: #ffb39f;
  }

  button > svg:not(:global(.sign)) {
    fill: none;
    stroke: currentColor;
    stroke-width: 2.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .others > svg:not(:global(.sign)) {
    stroke-width: 4;
  }

  /* For fingers. They cover the name, which the overlay says, and no other card. */
  @media (pointer: coarse) {
    .slot-tools {
      --icon: 44px;
      gap: 6px;
    }
  }
</style>
