<!--
  The values of a ship in a small box beside it, for whatever has data-peek with the address of them: at rest under the pointer, with
  the focus on its link (.open), or after a click on its button (.values). They are calculated only then.
-->
<script lang="ts">
  import { onDestroy, tick, untrack, type Snippet } from 'svelte';
  import { HANGAR_TEXTS as texts } from '../hangar/texts.ts';
  import type { ShipFacts } from '../hangar/values.ts';

  let { stamp, children }: { /** Another one when the ships or the characters have changed. */ stamp: string; children: Snippet } = $props();

  /** So long somebody rests on a ship before it is calculated, and so long the pointer can take from the ship to the box. */
  const [REST_MS, GRACE_MS] = [350, 300];
  const MOST_KEPT = 50;
  const [GAP, EDGE] = [6, 8];

  const id = $props.id();
  let box: HTMLElement;
  let seat: HTMLElement | null = null;
  /** Closed with Escape, until it is another one. */
  let closed: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let facts = $state.raw<ShipFacts | null>(null);
  let problem = $state<string | null>(null);
  const kept = new Map<string, Promise<ShipFacts | string>>();
  /** Ends the request nobody has seen the answer of. */
  let stop: (() => void) | undefined;
  /** A click on the button closes only what a click has opened, or it would take away what the pointer has just opened. */
  let clicked = false;

  $effect(() => {
    void stamp;
    untrack(() => {
      kept.clear();
      hide();
    });
  });
  onDestroy(() => {
    clearTimeout(timer);
    stop?.();
  });

  /** Gives what is to say when it does not work. */
  async function load(address: string, signal: AbortSignal): Promise<ShipFacts | string> {
    try {
      const response = await fetch(address, { signal, redirect: 'error', headers: { accept: 'application/json' } });
      const answer = (await response.json()) as ShipFacts | { message?: string };
      return response.ok ? (answer as ShipFacts) : ((answer as { message?: string }).message ?? texts.noValues);
    } catch {
      return texts.noValues;
    }
  }

  async function show(next: HTMLElement) {
    clearTimeout(timer);
    if (seat === next) return;
    hide();
    seat = next;
    [facts, problem] = [null, null];
    box.showPopover();
    next.querySelector('.values')?.setAttribute('aria-expanded', 'true');
    next.querySelector('.open')?.setAttribute('aria-describedby', id);
    void place();
    const ship = next.dataset.peek!;
    let asked = kept.get(ship);
    if (!asked) {
      const request = new AbortController();
      asked = load(ship, request.signal);
      kept.set(ship, asked);
      stop = () => {
        kept.delete(ship);
        request.abort();
      };
    }
    if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!);
    const answer = await asked;
    // The next one asks again.
    if ((typeof answer === 'string' || answer.problem) && kept.get(ship) === asked) kept.delete(ship);
    if (seat !== next) return;
    stop = undefined;
    if (typeof answer === 'string') problem = answer;
    else facts = answer;
    void place();
  }

  function hide() {
    clearTimeout(timer);
    if (!seat) return;
    stop?.();
    stop = undefined;
    clicked = false;
    seat.querySelector('.values')?.setAttribute('aria-expanded', 'false');
    seat.querySelector('.open')?.removeAttribute('aria-describedby');
    seat = null;
    box.hidePopover();
  }

  /** Beside the ship, else below or above it, and never over it. */
  async function place() {
    await tick();
    if (!seat) return;
    const ship = seat.getBoundingClientRect();
    if (!seat.isConnected || ship.bottom < 0 || ship.top > innerHeight) return hide();
    const width = document.documentElement.clientWidth;
    box.style.maxHeight = '';
    const { offsetWidth: wide, offsetHeight: high } = box;
    const within = (at: number, size: number, room: number) => Math.max(EDGE, Math.min(at, room - size - EDGE));
    const right = ship.right + GAP;
    const left = ship.left - GAP - wide;
    if (right + wide + EDGE <= width || left >= EDGE) {
      box.style.left = `${right + wide + EDGE <= width ? right : left}px`;
      box.style.top = `${within(ship.top, high, innerHeight)}px`;
      return;
    }
    const [below, above] = [innerHeight - ship.bottom - GAP - EDGE, ship.top - GAP - EDGE];
    const isBelow = high <= below || below >= above;
    const height = Math.min(high, isBelow ? below : above);
    box.style.maxHeight = `${height}px`;
    box.style.left = `${within(ship.left, wide, width)}px`;
    box.style.top = `${isBelow ? ship.bottom + GAP : ship.top - GAP - height}px`;
  }

  const seatOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-peek]') : null);
  const inBox = (target: EventTarget | null) => target instanceof Node && box.contains(target);

  function rest(next: HTMLElement | null) {
    if (next !== closed) closed = null;
    clearTimeout(timer);
    if (next === seat || (next && next === closed)) return;
    timer = setTimeout(() => (next ? void show(next) : hide()), next ? REST_MS : GRACE_MS);
  }

  function watch(area: HTMLElement) {
    const over = (event: PointerEvent) => {
      // A finger cannot point. It has the button.
      if (event.pointerType === 'touch') return;
      if (inBox(event.target)) clearTimeout(timer);
      else rest(seatOf(event.target));
    };
    const leave = (event: PointerEvent) => event.pointerType !== 'touch' && rest(null);
    const focus = (event: FocusEvent) => {
      const { target } = event;
      if (target instanceof Element && target.matches('.open:focus-visible')) rest(seatOf(target));
    };
    const blur = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.matches('.open') && seatOf(event.target)?.matches(':hover') === false) rest(null);
    };
    const click = (event: MouseEvent) => {
      const button = event.target instanceof Element ? event.target.closest('.values') : null;
      const next = button && seatOf(button);
      if (!next) return;
      if (next === seat && clicked) return hide();
      void show(next);
      clicked = true;
    };
    area.addEventListener('pointerover', over);
    area.addEventListener('pointerleave', leave);
    area.addEventListener('focusin', focus);
    area.addEventListener('focusout', blur);
    area.addEventListener('click', click);
    return () => {
      area.removeEventListener('pointerover', over);
      area.removeEventListener('pointerleave', leave);
      area.removeEventListener('focusin', focus);
      area.removeEventListener('focusout', blur);
      area.removeEventListener('click', click);
    };
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    closed = seat;
    hide();
  }
  function onpointerdown({ target }: PointerEvent) {
    if (seat && !inBox(target) && seatOf(target) !== seat) hide();
  }
</script>

<svelte:window {onkeydown} {onpointerdown} onscrollcapture={({ target }) => target !== box && void place()} onresize={() => void place()} />

<div {@attach watch}>
  {@render children()}
  <div class="peek" popover="manual" role="tooltip" {id} aria-live="polite" bind:this={box}>
    {#if facts}
      {const { hull, name, values } = $derived(facts)}
      <p class="head"><strong>{name ?? hull}</strong> {name ? hull : texts.nameless}</p>
      {#if values}
        <dl>
          {#each values.lines as { label, value, more } (label)}
            <div><dt>{label}</dt><dd>{value}{#if more}{' '}<small>{more}</small>{/if}</dd></div>
          {/each}
        </dl>
      {:else}
        <p>{facts.problem}</p>
      {/if}
      {#each facts.parts as { title, parts } (title)}<p class="rack"><b>{title}:</b> {parts.join(' · ')}</p>{:else}{#if values}<p>{texts.empty}</p>{/if}{/each}
      {#if values}
        {#if values.notes}<p class="small">{values.notes}</p>{/if}
        {#if values.lacks.length > 0}<p class="lacks">{texts.lacks(values.lacks)}</p>{/if}
        <p class="small">{texts.pilot(values.pilot)}</p>
      {/if}
    {:else}
      <p>{problem ?? texts.calculates}</p>
    {/if}
  </div>
</div>

<style>
  .peek {
    inset: auto;
    width: max-content;
    max-width: min(380px, calc(100vw - 16px));
    margin: 0;
    padding: 8px 12px;
    overflow-y: auto;
    font-size: 14px;
    line-height: 1.3;
    color: var(--cream);
    background: var(--floor);
    border: 2px solid var(--lamp);
    border-radius: calc(10px * var(--round));
    box-shadow: 0 6px 20px #000a;
  }

  p {
    margin: 4px 0 0;
  }

  .head {
    margin: 0;
  }

  .head strong {
    font-size: 17px;
  }

  dl {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px 14px;
    margin: 4px 0 6px;
  }

  dt {
    font-size: 13px;
    line-height: 1.2;
  }

  dd {
    margin: 0;
    font: 700 18px / 1.15 var(--numbers);
    color: var(--lamp);
  }

  dd small {
    font: 400 13px var(--text);
    color: var(--cream);
  }

  .small {
    font-size: 13px;
  }

  .lacks {
    padding-left: 8px;
    border-left: 3px solid var(--coral);
  }
</style>
