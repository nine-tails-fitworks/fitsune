<!-- What is in a slot and what it does, beside the slot. It covers neither the slot nor its buttons, and other slots only when there is no other room. -->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { Part } from '../sheet.ts';
  import { stateWord, TEXTS } from '../texts.ts';
  import ChargeLook from './Charge.svelte';
  import type { ShownFacts } from './edit.ts';
  import Sign, { stateSign } from './Sign.svelte';

  let {
    id,
    where,
    part,
    noPlace,
    facts,
    at,
    others,
    limits,
    box = $bindable(null),
  }: {
    id: string;
    /** The name of the slot. */
    where: string;
    part: Part | null;
    noPlace: boolean;
    facts: ShownFacts;
    /** What must stay in sight: the slot first, then its buttons. */
    at: () => Element[];
    /** What should. */
    others: () => Element[];
    /** What the ship offers is looked at while a module is chosen, and a press on the overlay only closes it: these are covered only when there is no other room. */
    limits: () => Element[];
    /** Where it stands in the window. */
    box?: DOMRect | null;
  } = $props();

  const texts = TEXTS.board;
  /** To the edges of the window. */
  const GAP = 8;
  const STEP = 12;
  /** The line at the lower edge of the window. */
  const FOOT = 26;
  let info: HTMLElement;
  let spot = $state.raw<{ x: number; y: number } | null>(null);

  const overlap = (a: DOMRect, b: DOMRect) =>
    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

  /** With the room between it and the slot. */
  const grown = ({ x, y, width, height }: DOMRect) => new DOMRect(x - 6, y - 6, width + 12, height + 12);

  function put() {
    const own = at().map((one) => grown(one.getBoundingClientRect()));
    const [slot] = own;
    if (!slot || !info) return;
    const rest = others().map((one) => one.getBoundingClientRect());
    const free = limits().map((one) => one.getBoundingClientRect());
    const { offsetWidth: width, offsetHeight: height } = info;
    const [mostX, mostY] = [innerWidth - width - GAP, innerHeight - FOOT - height - GAP];
    let best = Infinity;
    // Every place near the slot. What it covers there costs its area, and the way to it costs too.
    for (let x = GAP; x < mostX + STEP; x += STEP) {
      for (let y = GAP; y < mostY + STEP; y += STEP) {
        const here = new DOMRect(Math.max(GAP, Math.min(x, mostX)), Math.max(GAP, Math.min(y, mostY)), width, height);
        const far = Math.hypot(Math.max(0, here.x - slot.right, slot.left - here.right), Math.max(0, here.y - slot.bottom, slot.top - here.bottom));
        let cost = far * 12;
        for (const one of own) cost += overlap(here, one) * 1000;
        for (const one of free) cost += overlap(here, one) * 100;
        for (const one of rest) cost += overlap(here, one);
        if (cost >= best) continue;
        best = cost;
        spot = { x: here.x, y: here.y };
        box = here;
      }
    }
  }

  /** The slot whose values were still loading. It keeps the room for them, so that nothing moves when they come. */
  let held = $state('');
  $effect.pre(() => {
    if (facts === 'loading') held = where;
    else if (untrack(() => held) !== where) held = '';
  });
  $effect(() => {
    void [part, facts, where, held];
    void tick().then(put);
  });
  $effect(() => () => (box = null));
</script>

<svelte:window onscroll={put} onresize={put} />

<!-- Exists only in the browser, so the policy allows the place. -->
<div class={['info', { placed: spot, held: part && held === where }]} role="tooltip" {id} bind:this={info} style:left="{spot?.x ?? 0}px" style:top="{spot?.y ?? 0}px">
  <p class="where">{where}</p>
  {#if part}
    <p class="name">{part.name}</p>
    <p class="state"><Sign name={stateSign(part)} />{stateWord(part.state, part.maxState)}{#if part.heldBack}: {part.heldBack}{/if}</p>
    {#if part.mutated}<p class="state"><Sign name="mutated" />{part.mutated}</p>{/if}
    {#each [...(noPlace ? [texts.noPlace] : []), ...part.problems] as problem (problem)}
      <p class="state problem"><Sign name="problem" />{problem}</p>
    {/each}
    {#if typeof facts === 'string'}<p class="state">{facts === 'loading' ? texts.factsLoading : texts.factsFailed}</p>{/if}
    <dl>
      {#each typeof facts === 'string' ? [] : facts as { label, value, charge, room } (label)}
        <div class={room && `room-${room}`}>{#if charge}<dt class="hidden">{label}</dt><dd class="charge"><span>{value}</span><ChargeLook {charge} /></dd>{:else}<dt>{label}</dt><dd>{value}</dd>{/if}</div>
      {/each}
    </dl>
  {:else}
    <p>{texts.empty}</p>
  {/if}
</div>

<style>
  /* Lets the pointer through: it reaches the slots below. A press closes it, see Board.svelte. */
  .info {
    position: fixed;
    z-index: 4;
    width: max-content;
    max-width: min(310px, calc(100vw - 16px));
    padding: 8px 12px 10px;
    font-size: 15px;
    line-height: 1.25;
    color: var(--cream);
    background: var(--dark);
    border: 2px solid var(--lamp);
    border-radius: calc(10px * var(--round));
    box-shadow: 0 4px 14px #0009;
    pointer-events: none;
    visibility: hidden;
  }

  .held {
    width: 310px;
    min-height: 330px;
  }

  .placed {
    visibility: visible;
  }

  p {
    margin: 0;
  }

  .where {
    font: 600 15px / 1.2 var(--numbers);
    color: var(--lamp);
  }

  .name {
    font-weight: 700;
  }

  .state {
    display: flex;
    gap: 6px;
    align-items: center;
    margin-top: 3px;
  }

  .problem {
    font-weight: 600;
    color: #ffb39f;
  }

  dl {
    margin: 6px 0 0;
  }

  dl > div {
    display: flex;
    gap: 14px;
    justify-content: space-between;
    padding: 1px 0;
    border-top: 1px solid #ffffff24;
  }

  dt {
    flex: none;
    max-width: 50%;
  }

  dd {
    margin: 0;
    font-weight: 600;
    text-align: right;
  }

  /* As wide and as high as with its value, so that nothing moves when that comes. */
  .info:has(.room-2, .room-3) {
    width: 310px;
  }

  .room-2 {
    min-height: calc(2lh + 3px);
  }

  .room-3 {
    display: block;
    min-height: calc(3lh + 3px);
  }

  .room-3 dt {
    max-width: none;
  }

  .charge {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 3px 0;
  }
</style>
