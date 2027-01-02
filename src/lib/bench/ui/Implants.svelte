<!--
  A small window at whatever says that a limit is exceeded, with the implants that solve it. What opens it has the attribute
  `data-over` with the limit: with the pointer on it, with the focus on it, or by a tap. Calculates only while it is open.
-->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { Fit } from '../../sim/engine.ts';
  import type { Bench } from '../bench.svelte.ts';
  import type { Costs } from '../costs.svelte.ts';
  import { iskShort, tidy } from '../format.ts';
  import { breather, remediesFor, type LimitKey, type Remedies, type Remedy } from '../implants.ts';
  import { isOver, limitsOf } from '../limits.ts';
  import { LATER_TEXTS } from '../latertexts.ts';
  import { atLeast, overText, TEXTS, withUnit } from '../texts.ts';
  import type { Explain } from './explain.ts';

  let {
    bench,
    costs,
    explain,
    first,
    onput,
    onkept,
    onfitimplants,
  }: {
    bench: Bench;
    costs: Costs;
    explain: Explain | null;
    /** What somebody has pointed at while this was loading. */
    first: HTMLElement;
    onput: (remedy: Remedy) => void;
    /** Gives the focus to the value that is kept again. */
    onkept: (limit: LimitKey) => void;
    /** Makes the implants of the fit count. */
    onfitimplants: () => Promise<unknown>;
  } = $props();

  const texts = { ...TEXTS.implants, ...LATER_TEXTS.implants };
  /** So many are in sight at once. */
  const MOST = 8;
  /** So long the pointer rests before it opens, and can be somewhere else on its way to the window. */
  const [REST, GRACE] = [150, 300];
  const id = $props.id();
  let box = $state<HTMLElement>();
  let shown = $state.raw<{ limit: LimitKey; by: HTMLElement } | null>(null);
  const limit = $derived(shown?.limit);
  const about = $derived(limit && limitsOf(bench.stats)[limit]);

  /** Of one fit and pilot. Null: it could not be calculated. */
  let known = $state.raw<{ for: Fit | null; found: Partial<Record<LimitKey, Remedies | null>> }>({ for: null, found: {} });
  const found = $derived(limit && known.for === bench.flown ? known.found[limit] : undefined);
  let all = $derived.by(() => (void [limit, bench.flown], false));
  const options = $derived(found?.options ?? []);
  const single = $derived(options.filter(({ parts }) => parts.length === 1));
  const pairs = $derived(options.filter(({ parts }) => parts.length > 1));
  const inSight = $derived(all ? single : single.slice(0, MOST));
  const bothOver = $derived(limit !== undefined && ['cpu', 'powergrid'].includes(limit) && isOver(bench.stats.resources.cpu) && isOver(bench.stats.resources.powergrid));
  const counts = $derived(bench.implants === 'fit' ? null : TEXTS.edit.otherImplants[bench.implants]);

  $effect(() => {
    const { sde, flown, stats } = bench;
    if (!limit || found !== undefined || !isOver(stats.resources[limit])) return;
    const gone = new AbortController();
    const keep = (answer: Remedies | null) => {
      if (!gone.signal.aborted) known = { for: flown, found: { ...(known.for === flown && known.found), [limit]: answer } };
    };
    remediesFor({ sde, flown, stats }, limit, breather(gone.signal)).then(keep, (error: unknown) => {
      if (!gone.signal.aborted) console.error(error);
      keep(null);
    });
    return () => gone.abort();
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  function later(run: () => void, wait: number) {
    clearTimeout(timer);
    timer = setTimeout(() => ((timer = undefined), run()), wait);
  }
  function stay() {
    clearTimeout(timer);
    timer = undefined;
  }
  $effect(() => stay);
  // Whoever came with the pointer still has to rest there, and whoever has gone meanwhile wants nothing.
  $effect(() =>
    untrack(() => {
      if (first === document.activeElement) open(first);
      else if (first.matches(':hover')) later(() => first.isConnected && first.matches(':hover') && open(first), REST);
    }),
  );

  /** Only what is in sight is asked for. */
  const needs = $derived([...new Set((shown ? [...pairs, ...inSight] : []).flatMap(({ parts }) => parts.map(({ typeId }) => typeId)))].map((type) => ({ type, quantity: 1 })));
  $effect(() => {
    if (needs.length === 0) return;
    const wanted = needs;
    untrack(() => costs.consider(wanted));
    return () => costs.consider([]);
  });
  function priceOf(type: number): string {
    const { answer, have } = costs.about({ type, quantity: 1 });
    if (have?.missing === 0) return texts.owned;
    if (!answer ? !costs.enough : answer.offer.state === 'unknown' && answer.again) return texts.priceLoads;
    if (!answer || answer.offer.state === 'unknown') return TEXTS.costs.noPrice;
    return answer.offer.state === 'available' ? `${iskShort(answer.offer.total)} ISK` : texts.nowhere;
  }

  const triggerOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-over]') : null);
  const inBox = (target: EventTarget | null) => target instanceof Node && !!box?.contains(target);
  function open(by: HTMLElement) {
    stay();
    if (shown?.by !== by) shown = { limit: by.dataset['over'] as LimitKey, by };
  }
  function close() {
    stay();
    if (!shown) return;
    // Back to where it came from, while that still counts as open, so that it opens nothing.
    if (box?.contains(document.activeElement)) shown.by.focus({ preventScroll: true });
    shown = null;
  }
  // Before the window goes, because then nobody knows any more where the focus was. Bench.svelte does it for what has opened it.
  $effect.pre(() => {
    if (!shown || isOver(bench.stats.resources[shown.limit])) return;
    if (inBox(document.activeElement)) onkept(shown.limit);
    stay();
    shown = null;
  });
  $effect(() => {
    if (shown && (void bench.stats, !shown.by.isConnected)) close();
  });

  /** Closed with Escape. It stays so until the pointer has been somewhere else. */
  let dismissed: HTMLElement | null = null;
  /** Where the pointer rests while the window waits to open. */
  let waiting: HTMLElement | null = null;
  /** How far it is from the window, in px. */
  let away = 0;
  function onpointermove({ target, pointerType, clientX: x, clientY: y }: PointerEvent) {
    if (pointerType === 'touch') return;
    const { left, right, top, bottom } = box?.getBoundingClientRect() ?? new DOMRect();
    const before = away;
    away = Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
    const by = triggerOf(target);
    if (by && by === dismissed) return;
    dismissed = null;
    if (by && by !== shown?.by) {
      // On the way to the open window it may come over another one, so there only real rest counts.
      if (waiting === by && timer !== undefined && !shown) return;
      waiting = by;
      later(() => by.isConnected && open(by), REST);
      return;
    }
    if (waiting) stay();
    waiting = null;
    if (by || inBox(target)) stay();
    // Somebody who has come with the keyboard or has clicked is still there, and who comes nearer is on the way.
    else if (shown && (timer === undefined || away < before) && shown.by !== document.activeElement && !inBox(document.activeElement)) later(close, GRACE);
  }
  function onfocusin({ target }: FocusEvent) {
    const by = triggerOf(target);
    if (by) open(by);
    else if (shown && !by && !inBox(target)) close();
  }
  function onpointerdown({ target }: PointerEvent) {
    if (shown && !triggerOf(target) && !inBox(target)) close();
  }
  function onclick({ target }: MouseEvent) {
    const by = triggerOf(target);
    if (by) open(by);
  }

  function onkeydown({ key }: KeyboardEvent) {
    if (key !== 'Escape' || !shown) return;
    dismissed = shown.by;
    close();
  }

  function pop(element: HTMLElement) {
    // With its button it stands there, and the Tab key goes from the button into it.
    element.showPopover({ source: shown!.by });
  }
  async function showAll() {
    all = true;
    await tick();
    box?.querySelectorAll<HTMLElement>('li button')[pairs.length + MOST]?.focus();
  }
  async function useFit() {
    // The button goes with what it says.
    box?.focus();
    await onfitimplants();
  }
  function put(remedy: Remedy) {
    const { limit } = shown!;
    shown = null;
    onput(remedy);
    onkept(limit);
  }
  function showSource() {
    const { label, load, unit, of } = about!;
    close();
    explain?.({ label, value: TEXTS.sources.used(tidy(load.used), withUnit(tidy(load.total), unit)), of });
  }
</script>

<svelte:window {onpointermove} {onfocusin} {onpointerdown} {onclick} {onkeydown} />

{#snippet row({ parts, free, both, worse, skills }: Remedy)}
  {#each parts as { typeId, name, slot } (typeId)}
    <span class="part">
      <!-- No alternative text: the name follows. -->
      <img src="https://images.evetech.net/types/{typeId}/icon?size=32" alt="" width="32" height="32" loading="lazy" />
      <span><b>{name}</b> <small>{texts.slot(slot)} · {priceOf(typeId)}</small></span>
    </span>
  {/each}
  <small class="after">{texts.free(withUnit(tidy(Math.floor(free * 10 + 1e-6) / 10), about!.unit))}{#if both}{' '}<strong>✓ {texts.both}</strong>{/if}</small>
  {#each [
    ...parts.flatMap(({ replaces }) => (replaces ? [texts.replaces(replaces)] : [])),
    ...(worse.length > 0 ? [texts.worse(worse.length > 3 ? [...worse.slice(0, 2), texts.more(worse.length - 2)] : worse)] : []),
    ...(skills.length > 0 ? [texts.skills(skills)] : []),
  ] as line (line)}<small class="but">{line}</small>{/each}
{/snippet}

{#snippet list(all: Remedy[])}
  <ul>
    {#each all as remedy (remedy.parts.map(({ typeId }) => typeId).join())}
      <li>{#if counts}<div>{@render row(remedy)}</div>{:else}<button type="button" onclick={() => put(remedy)}>{@render row(remedy)}</button>{/if}</li>
    {/each}
  </ul>
{/snippet}

{#if shown && about}
  {#key shown}
    <div class="window" popover="manual" role="dialog" aria-labelledby="{id}-title" tabindex="-1" bind:this={box} {@attach pop}>
      <h3 id="{id}-title">{found && options.length === 0 ? texts.none : pairs.length > 0 && single.length === 0 ? texts.pairs : texts.title}</h3>
      <p>{about.label}: {overText(about.load, about.unit)}</p>
      <p class="hidden" role="status">{found && options.length > 0 ? texts.found(options.length, single.length === 0) : ''}</p>
      {#if found === undefined}
        <p role="status">{bothOver ? texts.waitsForBoth : texts.waits}</p>
      {:else if found === null}
        <p role="alert">{texts.failed}</p>
      {:else if options.length === 0}
        {const other = $derived(found.pushes && limitsOf(bench.stats)[found.pushes].label)}
        <p>
          {#if found.best}{texts.missing(withUnit(atLeast(found.best.missing), about.unit), found.best.count)}{#if other}{' '}{texts.leftOut(other)}{/if}
          {:else}{other ? texts.pushes(other) : texts.noHelp}{/if}
        </p>
        <p>{texts.ways[shown.limit]}</p>
      {:else}
        <p>{texts.prices(costs.placeName)}</p>
        {#if counts}<p>{counts} <button type="button" onclick={useFit}>{TEXTS.edit.fitImplants}</button></p>{/if}
        <!-- Both kinds are only there when pairs solve CPU and powergrid, and none does it alone. -->
        {#if pairs.length > 0}
          {#if single.length > 0}<h4>{texts.pairsForBoth}</h4>{/if}
          {@render list(pairs)}
        {/if}
        {#if single.length > 0}
          {#if pairs.length > 0}<h4>{texts.onlyOne(about.label)}</h4>{/if}
          {@render list(inSight)}
        {/if}
        {#if inSight.length < single.length}<button type="button" class="plain" onclick={showAll}>{texts.all(single.length)}</button>{/if}
      {/if}
      {#if explain && found !== undefined}<button type="button" class="plain" onclick={showSource}>{texts.explain}</button>{/if}
    </div>
  {/key}
{/if}

<style>
  /* The browser knows the button it belongs to, and never covers it. One that does not puts it into the middle of the window. */
  .window {
    width: 400px;
    max-width: calc(100vw - 16px);
    max-height: min(600px, 100vh - 16px);
    padding: 10px 12px 12px;
    overflow-y: auto;
    font-size: 15px;
    line-height: 1.25;
    color: var(--cream);
    background: var(--dark);
    border: 2px solid var(--lamp);
    border-radius: calc(10px * var(--round));
    box-shadow: 0 6px 20px #000a;
  }

  @supports (position-area: right) {
    .window {
      inset: auto;
      margin: 0 6px;
      max-height: min(600px, 100% - 12px);
      position-area: right span-bottom;
      position-try-order: most-height;
      position-try-fallbacks: right span-top, left span-top, left span-bottom, --below, --above;
    }
  }

  /* The last two for a window that is hardly wider than the box. */
  @position-try --below {
    margin: 6px 0;
    position-area: bottom span-all;
  }

  @position-try --above {
    margin: 6px 0;
    position-area: top span-all;
  }

  h3 {
    margin: 0;
    font-size: 18px;
    color: var(--lamp);
  }

  h4 {
    margin: 12px 0 0;
    font-size: 16px;
    color: var(--lamp);
  }

  p {
    margin: 4px 0 0;
  }

  ul {
    display: grid;
    gap: 6px;
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
  }

  li > * {
    display: grid;
    gap: 2px;
    width: 100%;
    min-height: 44px;
    padding: 5px 8px;
    font-size: 15px;
    font-weight: 400;
    line-height: 1.2;
    color: var(--cream);
    text-align: start;
    background: var(--floor);
    border: 1px solid var(--outline);
    border-radius: calc(8px * var(--round));
  }

  li > button:hover {
    color: var(--ink);
    background: var(--cream);
  }

  .part {
    display: grid;
    grid-template-columns: 32px minmax(0, 1fr);
    gap: 8px;
    align-items: center;
  }

  img {
    border-radius: calc(4px * var(--round));
  }

  small {
    font-size: 14px;
  }

  /* A line of its own, so that nothing moves when the price comes. */
  .part small {
    display: block;
    white-space: nowrap;
  }

  .after,
  .but {
    padding-left: 40px;
  }

  .plain {
    width: 100%;
    margin-top: 8px;
    font-size: 15px;
  }

  .plain:not(:hover) {
    color: var(--cream);
    background: var(--wall);
    border-color: var(--outline);
  }
</style>
