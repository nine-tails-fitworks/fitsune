<!-- What a role may do, in a small box above whatever has data-role: under the pointer, and with the focus on it. -->
<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import { RIGHTS, TIPS, type Right } from './texts.ts';

  let { children }: { children: Snippet } = $props();

  const [GAP, EDGE] = [6, 8];
  let box: HTMLElement;
  let seat: HTMLElement | null = null;
  let shown = $state.raw<{ role: Exclude<Right, 'read'>; by: string } | null>(null);

  const seatOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-role]') : null);

  async function show(next: HTMLElement | null) {
    if (next === seat) return;
    seat = next;
    if (!next) return box.hidePopover();
    shown = { role: next.dataset.role as Exclude<Right, 'read'>, by: next.dataset.by ?? '' };
    box.showPopover();
    await tick();
    const at = next.getBoundingClientRect();
    const [width, height] = [box.offsetWidth, box.offsetHeight];
    const above = at.top - GAP - height;
    box.style.left = `${Math.max(EDGE, Math.min(at.left + at.width / 2 - width / 2, document.documentElement.clientWidth - width - EDGE))}px`;
    box.style.top = `${above >= EDGE ? above : at.bottom + GAP}px`;
  }

  function watch(node: HTMLElement) {
    const over = ({ target, pointerType }: PointerEvent) => pointerType !== 'touch' && void show(seatOf(target));
    const leave = () => void show(null);
    const focus = ({ target }: FocusEvent) => target instanceof Element && target.matches(':focus-visible') && void show(seatOf(target));
    node.addEventListener('pointerover', over);
    node.addEventListener('pointerleave', leave);
    node.addEventListener('focusin', focus);
    node.addEventListener('focusout', leave);
    return () => {
      node.removeEventListener('pointerover', over);
      node.removeEventListener('pointerleave', leave);
      node.removeEventListener('focusin', focus);
      node.removeEventListener('focusout', leave);
    };
  }
</script>

<svelte:window onkeydown={({ key }) => key === 'Escape' && void show(null)} onscrollcapture={() => void show(null)} />

<div {@attach watch}>{@render children()}</div>
<!-- Hidden from readers: each button says it by itself. -->
<div class="tip" popover="manual" aria-hidden="true" bind:this={box}>
  {#if shown}
    <strong>{RIGHTS[shown.role]}</strong>
    <p>{TIPS[shown.role]}</p>
    {#if shown.by}<p>{shown.by}</p>{/if}
  {/if}
</div>

<style>
  .tip {
    inset: auto;
    width: max-content;
    max-width: min(340px, calc(100vw - 16px));
    margin: 0;
    padding: 8px 12px;
    font-size: 15px;
    line-height: 1.35;
    color: var(--cream);
    pointer-events: none;
    background: var(--floor);
    border: 2px solid var(--lamp);
    border-radius: calc(10px * var(--round));
    box-shadow: 0 6px 20px #000a;
  }

  strong {
    color: var(--lamp);
  }

  p {
    margin: 2px 0 0;
  }
</style>
