<!--
  The tool wall: what the ship offers, and its slots.
  The slots are a ring around the ship or a list. Both are the same elements in the same order, only the styles differ.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { FITTING_ATTR } from '../../sim/attributes.ts';
  import type { FitStats, Load } from '../../sim/stats.ts';
  import ShipImage from '../../art/ShipImage.svelte';
  import { remember, remembered } from '../remember.ts';
  import type { Rack as RackName } from '../edit.ts';
  import { AROUND, type Part, type Sheet } from '../sheet.ts';
  import { number } from '../format.ts';
  import { isOver, limitsOf, type Limit } from '../limits.ts';
  import type { LimitKey } from '../implants.ts';
  import { atLeast, freeText, overText, shareOver, TEXTS, UNITS, withUnit } from '../texts.ts';
  import Dialog from './Dialog.svelte';
  import type { Edit } from './edit.ts';
  import type { Explain } from './explain.ts';
  import Place from './Place.svelte';
  import Rack from './Rack.svelte';
  import Sign, { stateSign } from './Sign.svelte';
  import SlotInfo from './SlotInfo.svelte';
  import SlotTools from './SlotTools.svelte';
  import Value from './Value.svelte';

  let {
    sheet,
    stats,
    explain,
    edit,
    says,
    marked,
  }: {
    sheet: Sheet;
    stats: FitStats;
    explain: Explain | null;
    edit: Edit | null;
    /** What the fox says. Last, so that it moves nothing. */
    says: Snippet | null;
    /** The slots a charge would go into. */
    marked: string[];
  } = $props();

  const texts = TEXTS.board;
  /** More than these do not fit into a quarter of the ring. */
  const MOST = 8;
  const around = $derived(sheet.racks.filter(({ rack }) => AROUND.includes(rack)));
  /** How many the fullest rack has. It says how small the ring can get. */
  const most = $derived(Math.max(...around.map(({ slots }) => slots.filter(({ noPlace }) => !noPlace).length)));
  const isFull = (name: RackName) => around.some(({ rack, slots }) => rack === name && slots.length >= MOST);
  const mode = $derived(sheet.modes.find(({ name }) => name === sheet.mode)?.typeId ?? '');

  type View = 'ring' | 'list';
  /** Null until the page runs: the server does not know what this browser remembers, so it sends the ring. */
  let view = $state<View | null>(null);
  $effect(() => {
    view = remembered('board') === 'list' ? 'list' : 'ring';
  });
  function look(next: View) {
    view = next;
    remember('board', next);
  }

  /**
   * The slot whose buttons and overlay are there. The newest of pointer and focus counts, and only a pointer that moves:
   * when the page scrolls under one that rests, the slot with the focus stays.
   */
  let hovered = $state<string | null>(null);
  let focused = $state<string | null>(null);
  const seat = $derived(hovered ?? focused);
  /** Its overlay was closed with Escape, until it is another slot. */
  let closed = $state<string | null>(null);
  $effect(() => {
    if (seat !== closed) closed = null;
  });
  const id = $props.id();
  let ring: HTMLElement;
  let box = $state.raw<DOMRect | null>(null);
  let explains = $state(false);
  /** So long the pointer can be somewhere else on its way to a button. */
  const GRACE = 300;
  let leaving: ReturnType<typeof setTimeout> | undefined;

  type Seat = { rack: RackName; slot: number; part: Part | null; noPlace: boolean };
  const keyOf = (rack: string, slot: number | string, item: number | string = '') => `${rack} ${slot} ${item}`;
  const seatOf = (key: string | null) =>
    around.flatMap(({ rack, slots }) => slots.map(({ number, part, noPlace }): Seat => ({ rack: rack as RackName, slot: number - 1, part, noPlace })))
      .find(({ rack, slot, part }) => keyOf(rack, slot, part?.index) === key);
  const seated = $derived(seatOf(seat));
  const facts = $derived(seated?.part && edit && seat !== closed ? edit.facts(seated.part) : []);
  // Goes on where it was when somebody comes back to the slot.
  $effect(() => (seated?.part && edit && seat !== closed ? edit.heat(seated.part) : undefined));

  const cardOf = (target: EventTarget | null) => (target instanceof Element && ring.contains(target) ? target.closest('li') : null);
  function seatAt(target: EventTarget | null): string | null {
    const data = cardOf(target)?.querySelector<HTMLElement>('.place')?.dataset;
    return data ? keyOf(data['place']!, data['slot']!, data['item']) : null;
  }
  /** Before the buttons of a slot go: the slot takes the focus from them. */
  function keepFocus(next: string | null) {
    const { activeElement } = document;
    if (!activeElement?.closest('.slot-tools') || seatAt(activeElement) === next) return;
    cardOf(activeElement)?.querySelector<HTMLElement>('.place')?.focus({ preventScroll: true });
  }
  function point(next: string | null) {
    clearTimeout(leaving);
    leaving = undefined;
    keepFocus(next);
    hovered = next;
    if (!next) focused = null;
  }
  function onpointermove({ target, pointerType, clientX: x, clientY: y }: PointerEvent) {
    if (pointerType === 'touch') return;
    const over = seatAt(target);
    // The overlay lets the pointer through, but whoever reads it keeps it.
    const reads = box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    if (over) {
      if (over !== hovered) point(over);
      clearTimeout(leaving);
      leaving = undefined;
    } else if (reads) {
      clearTimeout(leaving);
      leaving = undefined;
    } else if (seat) {
      leaving ??= setTimeout(() => point(null), GRACE);
    }
  }
  $effect(() => () => clearTimeout(leaving));

  /**
   * The overlay lets the pointer through, so that one passing by reaches the slots below. A press on it is not meant for what
   * lies there and cannot be seen: it closes the overlay and does nothing else.
   */
  let caught = false;
  function onpointerdowncapture(event: PointerEvent) {
    const { target, clientX: x, clientY: y } = event;
    const onTop = target instanceof Element && target.closest('dialog, [popover]');
    // A finger going from slot to slot only chooses the next module, and a list has it below the overlay.
    const chooses = event.pointerType === 'touch' && seatAt(target) !== seat && !!seatOf(seatAt(target))?.part;
    caught = !onTop && !chooses && box !== null && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    if (!caught) return;
    event.stopPropagation();
    closed = seat;
  }
  function stop(event: MouseEvent) {
    // One from the keyboard has no place.
    if (!caught || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') closed = seat;
    const at = seatAt(event.target);
    if (!at) return;
    // The pointer may have taken it.
    if (event.key !== 'Escape') focused = at;
    if ((event.key !== 'Delete' && event.key !== 'Backspace') || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    // The slot with the focus, whatever the pointer rests on.
    const own = seatOf(at);
    if (edit && own?.part) edit.remove(own.rack, own.part, own.slot);
  }

  function press(event: MouseEvent, { rack, slot, part, noPlace }: Seat) {
    // A finger cannot point first. It chooses the slot, and the buttons do the rest.
    if (part && 'pointerType' in event && event.pointerType === 'touch') {
      hovered = null;
      focused = keyOf(rack, slot, part.index);
    } else edit!.open(rack, part, slot, noPlace);
  }

  const offered = $derived(limitsOf(stats));
  const holds = $derived((['droneBay', 'droneBandwidth'] as const).filter((key) => offered[key].load.used > 0 || offered[key].load.total > 0));
  /** What is missing with every module online, while it fits only because some are offline. */
  const lacks = $derived(
    (['cpu', 'powergrid'] as const).flatMap((name) => {
      const missing = sheet.allOnline?.[name];
      return missing ? [`${texts.resources[name]} ${withUnit(atLeast(missing), UNITS[name])}`] : [];
    }),
  );
  /** Along the table, in degrees. */
  const ARCS = { cpu: { from: 94, to: 133 }, powergrid: { from: 137, to: 176 }, calibration: { from: 272, to: 313 } };
  const arcs = $derived(
    (Object.keys(ARCS) as (keyof typeof ARCS)[]).map((key) => {
      const { label, load } = offered[key];
      const { from, to } = ARCS[key];
      const share = load.total > 0 ? load.used / load.total : 0;
      return { key, from, length: to - from, label, share, part: isOver(load) ? 1 : share, over: isOver(load), much: shareOver(load) };
    }),
  );
  /** Where the name of each stands: in the free corner beside its end. */
  const CORNERS = { right: ['cpu', 'powergrid'], left: ['calibration'] };
</script>

<svelte:window {onpointermove} {onkeydown} {onpointerdowncapture} onmousedowncapture={stop} onclickcapture={stop} onpointerdown={({ target }) => seat && !seatAt(target) && point(null)} />

{#snippet places({ rack, slots }: Sheet['racks'][number])}
  <Rack id="rack-{rack}" title={texts.racks[rack]} seats={Math.min(MOST, slots.filter(({ noPlace }) => !noPlace).length)}>
    {#each slots as { number, noPlace, part }, i (i)}
      {const here = $derived({ rack: rack as RackName, slot: number - 1, part, noPlace })}
      {const shown = $derived(seat === keyOf(rack, number - 1, part?.index))}
      <Place
        place={rack}
        at={number}
        {part}
        {noPlace}
        out={noPlace || i >= MOST}
        marked={marked.includes(`${rack} ${number - 1}`)}
        {shown}
        info={shown && closed !== seat ? `${id}-info` : undefined}
        popup={!part?.loadable}
        onopen={edit && ((event) => press(event, here))}
      >
        {#if shown && edit && part}
          {const turn = $derived(edit.turn(part))}
          <SlotTools
            name="{texts.slots[rack]} {number}"
            turning={turn && { sign: stateSign(part), word: TEXTS.edit.states[part.state], turn }}
            onammo={part.loadable ? () => edit.ammo(part) : null}
            share={part.loadable ? edit.share(part) : null}
            onreplace={() => edit.replace(here.rack, part, here.slot)}
            onremove={() => edit.remove(here.rack, part, here.slot)}
            onmore={() => edit.more(here.rack, part, here.slot, noPlace)}
          />
        {/if}
      </Place>
    {/each}
  </Rack>
{/snippet}

{#snippet limits(all: LimitKey[])}
  {#each all as key (key)}{@render row(offered[key], key, isOver(offered[key].load))}{/each}
{/snippet}

<!-- One over its limit is a button as a whole. It says by how much, and shows what helps where there is something. -->
{#snippet row({ label, load, unit, of }: Limit, key: LimitKey | null, over: boolean)}
  <!-- Without implants that could help, it says what the others say. -->
  {const button = $derived(edit && key ? { 'aria-haspopup': 'dialog' as const, 'data-over': key } : !key && explain ? { onclick: () => explain({ label, value: freeText(load, unit), of }) } : null)}
  <div class={{ over }} data-limit={key}>
    <dt class={{ hidden: over }}>{label}</dt>
    <dd>
      {#if over}
        <svelte:element this={button ? 'button' : 'span'} class="much" type={button ? 'button' : undefined} {...button}>
          <span class="label">{label}</span>{' '}<b>{overText(load, unit)}</b>{' '}<span class="free">{freeText(load, unit)}</span>{#if !key && explain}<span class="hidden">, {TEXTS.values.explain}</span>{/if}
        </svelte:element>
      {:else}<Value {label} value={freeText(load, unit)} {of} {explain} />{/if}
    </dd>
  </div>
{/snippet}

<section class={{ round: view !== 'list' }} aria-labelledby="board-title">
  <h2 id="board-title" class="hidden">{texts.title}</h2>
  <div class="board">
    <div class={['views', { gone: view === null }]}>
      <div role="group" aria-label={texts.view}>
        {#each ['ring', 'list'] as const as one (one)}
          <button type="button" aria-pressed={view === one} onclick={() => look(one)}>{texts.views[one]}</button>
        {/each}
      </div>
    </div>
    <div class={['limits', { full: most > 7 }]} role="group" aria-label={texts.limits}>
      <!-- What is looked at most comes first. -->
      <dl class="power">{@render limits(['cpu', 'powergrid'])}</dl>
      <p class="lack">{#if lacks.length > 0}{texts.allOnline(lacks)}{/if}</p>
      <div class="left">
        <dl class="top">
          {@render limits(['calibration'])}
          {#each sheet.hardpoints as { kind, used, total } (kind)}
            <div class={['hardpoints', { over: used > total }]}>
              <dt title={texts.hardpoints[kind]}><svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d={kind === 'turret' ? 'M3 13h7v4H3zM10 12 18 4M6 13V9l4-1' : 'M4 16V8l3-4 3 4v8zM12 16V8l3-4 3 4v8z'} /></svg><span class="hidden">{texts.hardpoints[kind]}</span>{#if used > total}{' '}<b>{texts.tooMuch}</b>{/if}</dt>
              <dd>
                <span class="hidden">{texts.hardpointsUsed(used, total)}</span>
                <span class="dots" title={texts.hardpointsUsed(used, total)} aria-hidden="true">{#each { length: Math.max(used, total) }, i (i)}<i class={{ used: i < used, extra: i >= total }}></i>{/each}</span>
              </dd>
            </div>
          {/each}
          {#if sheet.modes.length > 0}
            <div class="mode">
              <dt id="mode">{texts.mode}</dt>
              <dd>
                <select aria-labelledby="mode" data-place="mode" value={mode} disabled={!edit} onchange={(event) => edit?.setMode(Number(event.currentTarget.value))}>
                  {#if mode === ''}<option value="">{TEXTS.edit.noMode}</option>{/if}
                  {#each sheet.modes as { typeId, name } (typeId)}<option value={typeId}>{name}</option>{/each}
                </select>
              </dd>
            </div>
          {/if}
        </dl>
        <dl class="bottom">
          {@render limits(holds)}
          {@render row({ label: texts.cargo, load: sheet.cargo, unit: 'm³', of: [FITTING_ATTR.capacity] }, null, sheet.cargo.used > sheet.cargo.total + 0.05)}
        </dl>
        {#each sheet.momentary as { index, name, on } (index)}
          <button type="button" class={['momentary', { on }]} disabled={!edit} onclick={() => edit?.setRunning(index, !on)}><b>{TEXTS.edit.momentary(name, on)}</b> {on ? TEXTS.hints.switchOff : TEXTS.hints.switchOn}</button>
        {/each}
      </div>
    </div>
    <div
      class={['ring', { full: most > 7, both: isFull('medium') && (isFull('high') || isFull('low')) }]}
      role="presentation"
      bind:this={ring}
      onfocusin={({ target }) => ((focused = seatAt(target)), (hovered = null))}
      onfocusout={({ relatedTarget }) => seatAt(relatedTarget) !== focused && (focused = null)}
    >
      <!-- Beside the numbers, which say the same. -->
      <svg class="arcs" viewBox="0 0 100 100" aria-hidden="true">
        {#each arcs as { key, from, length, part, over } (key)}
          <circle cx="50" cy="50" r="49.2" pathLength="360" stroke-dasharray="{length} 360" transform="rotate({from - 90} 50 50)" />
          <circle class={['used', { over }]} cx="50" cy="50" r="49.2" pathLength="360" stroke-dasharray="{length * part} 360" transform="rotate({from - 90} 50 50)" />
        {/each}
      </svg>
      {#each Object.entries(CORNERS) as [side, keys] (side)}
        <div class="names {side}">
          {#each arcs.filter(({ key }) => keys.includes(key)) as { key, label, share, over, much } (key)}
            {#if over}
              <svelte:element this={edit ? 'button' : 'span'} class="over" type={edit ? 'button' : undefined} aria-haspopup={edit ? 'dialog' : undefined} data-over={edit ? key : undefined}>
                <span>{label}{#if much}{' '}{much.all}<span class="hidden">,</span>{/if}</span>{' '}<span>{much ? texts.tooMuchShare(much.over) : texts.tooMuch}</span>
              </svelte:element>
            {:else}<span aria-hidden="true">{label} {withUnit(number(share * 100), '%')}</span>{/if}
          {/each}
        </div>
      {/each}
      <div class="centre">
        <ShipImage typeId={sheet.ship.typeId} name="" />
        {#if around.every(({ slots }) => slots.length === 0)}<p>{texts.noSlots}</p>{/if}
      </div>
      {#each around as rack (rack.rack)}{@render places(rack)}{/each}
    </div>
    <button type="button" class="legend" title={texts.legend} aria-label={texts.legend} onclick={() => (explains = true)}>?</button>
  </div>
  {#if says}<div class="says">{@render says()}</div>{/if}
</section>

{#if seated && closed !== seat}
  <SlotInfo
    id="{id}-info"
    where="{texts.slots[seated.rack]} {seated.slot + 1}"
    part={seated.part}
    noPlace={seated.noPlace}
    {facts}
    at={() => [...ring.querySelectorAll('.shown, .slot-tools button')]}
    others={() => [...ring.querySelectorAll('.place:not(.shown)'), ...document.querySelectorAll('.core dl, .words')]}
    limits={() => [...document.querySelectorAll('.limits, .legend')]}
    bind:box
  />
{/if}

{#if explains}
  <Dialog title={texts.legendTitle} onclose={() => (explains = false)}>
    {#await import('./Legend.svelte') then { default: Legend }}<Legend />{:catch}<p class="failed" role="alert">{TEXTS.alternatives.notLoaded}</p>{/await}
  </Dialog>
{/if}

<style>
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }

  /* Above the slots. Each has its fixed place, or the slots would move when a number gets longer. */
  .limits {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-auto-flow: dense;
    gap: 6px 12px;
    padding: 2px 12px 6px;
    color: var(--cream);
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .left,
  dl {
    display: contents;
  }

  /* The label lies over the upper edge of the button, which is as high as a target has to be. */
  dl > div {
    position: relative;
    padding-top: 3px;
  }

  /* The numbers of the largest ships need all of a phone. */
  @container slots (max-width: 539.98px) {
    .limits :is(.hardpoints, .mode, .power > div) {
      grid-column: 1 / -1;
    }
  }

  dt {
    position: absolute;
    top: 2px;
    font-size: 15px;
    line-height: 18px;
    white-space: nowrap;
    pointer-events: none;
  }

  dd {
    margin: 0;
    font: 600 17px / 20px var(--numbers);
    color: var(--lamp);
  }

  dl dd :global(:is(button, span)) {
    align-items: end;
  }

  /* Its line is always there, so that the slots stay under the pointer when it comes. */
  .lack {
    grid-column: 1 / -1;
    min-height: 20px;
    margin: 4px 0 0;
    font: 600 15px / 20px var(--text);
    color: #ffb39f;
  }

  /* Both in one row below the rest, on a phone each in its own. */
  dl > .hardpoints {
    display: flex;
    order: 1;
    min-height: 24px;
    gap: 6px;
    align-items: center;
  }

  .hardpoints dt,
  .mode dt {
    position: static;
  }

  .hardpoints dt {
    display: flex;
    gap: 4px;
    align-items: center;
  }

  .hardpoints svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linejoin: round;
  }

  .dots {
    display: flex;
    gap: 3px;
    padding: 4px 0;
  }

  .dots i {
    width: 9px;
    height: 9px;
    border: 2px solid var(--lamp);
    border-radius: 50%;
  }

  .dots .used {
    background: var(--lamp);
  }

  .dots .extra {
    background: var(--coral);
    border-color: var(--coral);
    border-radius: 0;
  }

  .mode select {
    width: 100%;
    padding: 4px 6px;
    font: 15px var(--text);
    color: var(--cream);
    background: var(--wall);
    opacity: 1;
  }

  /* The word and the minus sign say it too. */
  .limits .over {
    margin-inline: -6px;
    padding-inline: 6px;
    color: var(--ink);
    background: var(--coral);
    border-radius: calc(6px * var(--round));
  }

  /* Off it has the colour of what is wrong: without it the ship does far less than it can. */
  .momentary {
    grid-column: 1 / -1;
    order: 2;
    width: 100%;
    min-height: 44px;
    margin-top: 4px;
    padding: 4px 8px;
    font-size: 15px;
    line-height: 1.2;
    opacity: 1;
  }

  .momentary:not(.on, :hover) {
    color: var(--ink);
    background: var(--coral);
  }

  /* Two lines: beside the label what is too much, below it what the others say, too. As high as the others. */
  .much {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0 8px;
    align-content: center;
    /* As wide as the coral, so that the frame of the focus covers no letters. */
    width: calc(100% + 12px);
    max-width: none;
    margin-inline: -6px;
    min-height: 44px;
    padding: 1px 6px;
    font: 600 16px / 18px var(--numbers);
    color: inherit;
    text-align: end;
    background: none;
    border: 0;
    border-radius: calc(4px * var(--round));
  }

  .much .label {
    font: 700 15px / 18px var(--text);
    text-align: start;
  }

  .much b {
    text-decoration: underline dotted 1px;
    text-underline-offset: 3px;
  }

  span.much b {
    text-decoration: none;
  }

  .much:hover b {
    text-decoration-style: solid;
  }

  .much .free {
    grid-column: 1 / -1;
  }

  .over dd {
    color: inherit;
  }

  /* Inside, because the outline would lie half on the coral and half on the dark floor. */
  .over :global(:focus-visible) {
    outline-color: var(--ink);
    outline-offset: -3px;
  }

  /* The hint stands beside the ring, below what else is there, where it moves nothing. */
  @media (min-width: 1200px) {
    section {
      grid-template-columns: 250px minmax(0, 1fr);
    }

    .board {
      grid-area: 1 / 1 / 2 / 3;
    }

    .says {
      z-index: 1;
      grid-area: 1 / 1;
      align-self: end;
    }
  }

  .says {
    min-width: 0;
  }

  /* As high as with a usual hint, so that nothing below moves when the first one comes. */
  @media (min-width: 1000px) {
    .says {
      min-height: 50px;
    }
  }

  /* There the ring ends just above the lower edge of the window. */
  @media (min-width: 1200px) and (max-width: 1799.98px) and (max-height: 749.98px) {
    .says {
      margin-bottom: 18px;
    }

    .round .board {
      padding-block: 2px;
    }
  }

  .board {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    position: relative;
    padding: 5px;
    color: var(--print);
    container: slots / inline-size;
  }

  /* The width is there, the height is not: the limits stand beside the slots, one in a row. */
  @media (min-width: 1200px) {
    .board {
      padding-left: 260px;
    }

    .limits {
      position: absolute;
      /* From the edge of the board, and not of its column. */
      grid-column: auto;
      top: 5px;
      left: 5px;
      display: block;
      width: 250px;
      padding: 0 8px 6px;
    }

    .left,
    dl {
      display: block;
      margin: 0;
    }

    dl > div {
      display: flex;
      flex-wrap: wrap;
      gap: 0 8px;
      align-items: center;
      justify-content: space-between;
      min-height: 44px;
      padding: 0;
      border-bottom: 1px solid #ffffff2e;
    }

    dl > .hardpoints {
      min-height: 30px;
    }

    dl.bottom > div:last-child {
      border: 0;
    }

    dt {
      position: static;
    }

    dl dd :global(:is(button, span)) {
      align-items: center;
    }

    .over dd:has(.much) {
      flex: 1;
    }

    .power dt {
      font-weight: 700;
    }

    /* Here nothing is below it that could move. */
    .lack {
      min-height: 0;
      margin: 6px 0;
    }

    .lack:empty {
      display: none;
    }
  }

  .views,
  .centre,
  .arcs,
  .names {
    display: none;
  }

  .views {
    grid-column: 1 / -1;
    justify-self: end;
  }

  .views button {
    min-width: 52px;
    padding: 4px 8px;
    font-size: 15px;
    color: var(--cream);
    background: var(--floor);
    border-color: var(--outline);
  }

  .views button:first-child {
    border-radius: calc(10px * var(--round)) 0 0 calc(10px * var(--round));
  }

  .views button:last-child {
    border-radius: 0 calc(10px * var(--round)) calc(10px * var(--round)) 0;
  }

  .views button[aria-pressed='true'] {
    color: var(--ink);
    background: var(--lamp);
    border-color: var(--lamp);
  }

  /* Not only by its colour. */
  .views button[aria-pressed='true']::before {
    content: '✓ ' / '';
  }

  .views button:hover {
    color: var(--ink);
    background: var(--cream);
  }

  .gone {
    visibility: hidden;
  }

  /* Last for the keyboard, because it is needed once. */
  .legend {
    grid-column: 1 / -1;
    justify-self: end;
    width: 44px;
    min-width: 0;
    padding: 0;
    font: 700 22px / 1 var(--numbers);
    color: var(--cream);
    background: var(--floor);
    border-color: var(--outline);
    border-radius: 50%;
  }

  .legend:hover {
    color: var(--ink);
    background: var(--cream);
  }

  .failed {
    margin: 0;
    padding: 10px 16px 18px;
  }

  .ring {
    display: contents;
  }

  /* The list is longer than the ring is high. There all is in sight at once, so it scrolls in itself, beside the limits. */
  @media (scripting: enabled) and (min-width: 1800px) and (min-height: 800px) {
    section:not(.round) .ring {
      display: grid;
      grid-column: 1 / -1;
      grid-template-columns: subgrid;
      gap: inherit;
      align-items: start;
      max-height: calc(var(--tall) - 8px);
      padding: 4px;
      overflow-y: auto;
    }
  }

  /* The page keeps 200px free for the bar with the buttons, see Editing.svelte. Here it needs less, and slot and words
     need the rest. In a low window the bar does not stick, and from 1000px on there is none. */
  @media (min-width: 588px) and (max-width: 999.98px) and (min-height: 641px) {
    .ring {
      --spare: 60px;
    }
  }

  /*
   * The ring. Below this width of the board 32 round slots of 44 px have no room in it. Without scripts nothing would
   * tell the names, so there it is the list.
   */
  @media (scripting: enabled) {
    @container slots (min-width: 540px) {
      .views {
        display: flex;
        margin-right: 50px;
      }

      .legend {
        position: absolute;
        top: 5px;
        right: 5px;
      }

      @media (min-width: 1000px) {
        /* The round table leaves the corners free. */
        .round .views {
          position: absolute;
          top: 4px;
          right: 4px;
          z-index: 1;
          margin: 0;
        }

        .round .legend {
          top: 52px;
          right: 4px;
        }
      }

      .round :is(.limits, .ring) {
        /*
         * The width of the ring, the size of a slot, and the way from the middle to the slots. As large as width and
         * height of the window allow, but the slots never get smaller than 44 px or touch each other. For that the way
         * from one to the next along the ring has to be a bit longer than one of them.
         */
        --least: 466px;
        --step: 12.2deg;
        --s: max(var(--least), min(100cqi - var(--beside, 56px), var(--tall, 640px), 640px));
        --p: max(44px, var(--s) * 0.078);
        --r: calc((var(--s) - var(--p)) / 2);
      }

      .round .ring {
        position: relative;
        display: block;
        grid-column: 1 / -1;
        min-height: calc(var(--s) + 26px);
        margin-top: 17px;
        padding-top: calc(var(--s) + 26px);
      }

      .round .full {
        --least: 506px;
        --step: 11.2deg;
      }

      /* A round table on the wall, with a groove of four parts for the slots. */
      .round .ring::before {
        content: '';
        position: absolute;
        top: -17px;
        left: calc(50% - var(--s) / 2 - 17px);
        width: calc(var(--s) + 34px);
        height: calc(var(--s) + 34px);
        background:
          radial-gradient(
            closest-side,
            var(--floor) calc(100% - 23px - var(--p)),
            transparent calc(100% - 22px - var(--p)) calc(100% - 14px),
            var(--floor) calc(100% - 13px)
          ),
          linear-gradient(45deg, transparent calc(50% - 3px), var(--outline) 0 calc(50% + 3px), transparent 0),
          linear-gradient(-45deg, var(--line) calc(50% - 3px), var(--outline) 0 calc(50% + 3px), var(--line) 0);
        border: 4px solid var(--board-edge);
        border-radius: 50%;
      }

      @media (min-width: 1000px) and (max-width: 1199.98px) {
        /* The switch stands on it. */
        .round .limits {
          padding-right: 134px;
        }
      }

      /* The arcs lie around the table. */
      .round .arcs {
        position: absolute;
        top: calc(-1 * var(--edge, 28px));
        left: calc(50% - var(--s) / 2 - var(--edge, 28px));
        display: block;
        width: calc(var(--s) + 2 * var(--edge, 28px));
        height: calc(var(--s) + 2 * var(--edge, 28px));
        fill: none;
        stroke: var(--dark);
        stroke-width: 1.5;
        pointer-events: none;
      }

      /* In the corners that the table leaves free. */
      .round .names {
        position: absolute;
        z-index: 1;
        display: grid;
        gap: 2px;
        font: 700 calc((var(--s) + 2 * var(--edge, 28px)) * 0.026) / 1.3 var(--text);
        white-space: nowrap;
      }

      .names.left {
        top: calc(-1 * var(--edge, 28px));
        left: calc(50% - var(--s) / 2 - var(--edge, 28px));
      }

      .names.right {
        top: calc(var(--s) + var(--edge, 28px) - var(--up, 2px));
        right: calc(50% - var(--s) / 2 - var(--edge, 28px));
        justify-items: end;
        translate: 0 -100%;
      }

      /* On dark ground like the limits. */
      .names > * {
        padding: 0 3px;
        color: var(--cream);
        background: var(--floor);
      }

      .names > .over {
        display: grid;
        align-content: center;
        min-height: 44px;
        padding: 1px 8px;
        font: inherit;
        color: var(--ink);
        text-align: end;
        background: var(--coral);
        border: 0;
        border-radius: calc(6px * var(--round));
      }

      .names > .over > :last-child {
        text-decoration: underline dotted 1px;
        text-underline-offset: 3px;
      }

      .names > button.over:hover {
        background: var(--cream);
      }

      .round .arcs .used {
        stroke: var(--live);
      }

      .round .arcs .over {
        stroke: var(--coral);
      }

      /* In a low window the smallest ring stands in it to the pixel, so the page does not scroll. */
      @media (min-width: 1200px) and (max-width: 1799.98px) and (max-height: 749.98px) {
        .round .ring {
          min-height: calc(var(--s) + 18px);
          padding-top: calc(var(--s) + 18px);
        }

        .round .ring {
          --edge: 21px;
        }
      }

      /* Where each rack has its middle, and which way it counts. */
      .round .ring :global(section) {
        --turn: 1;
        --middle: 0deg;
        --label: var(--middle);
        --reach: 0.335;
        /* Its slots hang on the table, and a box without any size counts as hidden. */
        min-height: 1px;
      }
      .round .ring :global(section:has(#rack-medium)) {
        --middle: 90deg;
        --label: 76deg;
      }
      .round .ring :global(section:has(#rack-low)) {
        --turn: -1;
        --middle: 180deg;
      }
      .round .ring :global(section:has(#rack-rig)) {
        --turn: -1;
        --middle: 270deg;
        --label: 284deg;
      }
      .round .ring:has(:global(#rack-subsystem)) :global(section:has(#rack-rig)) {
        --middle: 296.5deg;
        --label: 302deg;
      }
      .round .ring :global(section:has(#rack-subsystem)) {
        --turn: -1;
        --middle: 248.8deg;
        --label: 249deg;
      }
      .round .ring :global([data-seats='1']) { --n: 1; }
      .round .ring :global([data-seats='2']) { --n: 2; }
      .round .ring :global([data-seats='3']) { --n: 3; }
      .round .ring :global([data-seats='4']) { --n: 4; }
      .round .ring :global([data-seats='5']) { --n: 5; }
      .round .ring :global([data-seats='6']) { --n: 6; }
      .round .ring :global([data-seats='7']) { --n: 7; }
      .round .ring :global([data-seats='8']) { --n: 8; }
      .round .ring :global(li:nth-child(1)) { --i: 1; }
      .round .ring :global(li:nth-child(2)) { --i: 2; }
      .round .ring :global(li:nth-child(3)) { --i: 3; }
      .round .ring :global(li:nth-child(4)) { --i: 4; }
      .round .ring :global(li:nth-child(5)) { --i: 5; }
      .round .ring :global(li:nth-child(6)) { --i: 6; }
      .round .ring :global(li:nth-child(7)) { --i: 7; }
      .round .ring :global(li:nth-child(8)) { --i: 8; }

      /* These take no ammunition. */
      .round .ring :global(section:is(:has(#rack-low), :has(#rack-rig), :has(#rack-subsystem))) {
        --reach: 0.385;
      }

      /* Its outer edge lies on a circle inside of the ammunition. */
      .round .ring :global(h3) {
        position: absolute;
        top: calc(var(--s) / 2 - var(--s) * var(--reach) * cos(var(--label)));
        left: calc(50% + var(--s) * var(--reach) * sin(var(--label)));
        padding: 2px 10px;
        font-size: 16px;
        line-height: 1.2;
        background: var(--floor);
        border-radius: calc(8px * var(--round));
        translate: calc(-50% - 50% * sin(var(--label))) calc(-50% + 50% * cos(var(--label)));
      }

      .round .ring :global(li:not(.out)) {
        --a: calc(var(--middle) + var(--turn) * (var(--i) - (var(--n) + 1) / 2) * var(--step));
        --x: calc(var(--r) * sin(var(--a)));
        --y: calc(var(--r) * -1 * cos(var(--a)));
        position: absolute;
        top: calc(var(--s) / 2 + var(--y) - var(--p) / 2);
        left: calc(50% + var(--x) - var(--p) / 2);
        width: var(--p);
        height: var(--p);
      }

      /* So that a slot comes into sight with its number and its buttons. */
      .round .ring :global(li:not(.out) > .place) {
        scroll-margin: 40px;
      }

      .round .ring :global(li:not(.out):has(.shown)) {
        z-index: 1;
      }

      .round .ring :global(li:not(.out) > .place) {
        display: grid;
        place-items: center;
        height: 100%;
        min-height: 0;
        padding: 0;
        color: var(--cream);
        background: var(--dark);
        border: 2px solid var(--empty-edge);
        border-radius: 50%;
        box-shadow: none;
      }

      .round .ring :global(li:not(.out) > .empty) {
        background: var(--wall);
        border: 2px dashed var(--outline);
      }

      .round .ring :global(li:not(.out) > button.empty)::before {
        content: '+' / '';
        font: 400 28px / 1 var(--numbers);
      }

      .round .ring :global(li:not(.out) > .wrong) {
        border-color: var(--coral);
      }

      .round .ring :global(li:not(.out) > .shown) {
        border: 3px solid var(--lamp);
      }

      .round .ring :global(li:not(.out) > button.place:hover) {
        color: var(--lamp);
        background: var(--empty);
      }

      .round .ring :global(li:not(.out) > .place:focus-visible) {
        outline-color: var(--cream);
        outline-offset: 1px;
      }

      .round .ring :global(li:not(.out) .icon) {
        width: 78%;
        height: 78%;
        background: none;
      }

      .round .ring :global(li:not(.out) .icon img) {
        display: block;
        width: 100%;
        height: 100%;
      }

      /* The brighter, the more it does. */
      .round .ring :global(li:not(.out) > :is(.active, .overload)) {
        border-color: var(--live);
      }

      .round .ring :global(li:not(.out) > .overload) {
        border: 3px double var(--lamp);
      }

      .round .ring :global(li:not(.out) > .online .icon) {
        opacity: 0.75;
      }

      .round .ring :global(li:not(.out) > .offline) {
        border: 2px dotted #ffb39f;
      }

      .round .ring :global(li:not(.out) > .offline .icon) {
        opacity: 0.35;
      }

      /* Struck, also where the picture is missing. */
      .round .ring :global(li:not(.out) > .offline)::after {
        content: '';
        position: absolute;
        inset: 0;
        background: linear-gradient(-45deg, transparent calc(50% - 1.5px), #ffb39f 0 calc(50% + 1.5px), transparent 0);
        border-radius: 50%;
      }

      /* Around the middle of a slot: how far away from the middle of the ring, and how far along it. */
      .round .ring :global(li:not(.out) :is(.number, .charge, .signs > *)) {
        --out: 0px;
        --along: 0px;
        --size: 20px;
        position: absolute;
        top: calc((var(--p) - var(--size)) / 2 - var(--out) * cos(var(--a)) + var(--along) * sin(var(--a)));
        left: calc((var(--p) - var(--size)) / 2 + var(--out) * sin(var(--a)) + var(--along) * cos(var(--a)));
        display: block;
        width: var(--size);
        height: var(--size);
      }

      .round .ring :global(li:not(.out) .number) {
        --out: calc(var(--p) / 2 + 9px);
        font-size: 15px;
        font-weight: 600;
        line-height: 20px;
        color: var(--cream);
        text-align: center;
      }

      .round .ring :global(li:not(.out) .charge) {
        --out: calc(var(--p) / -2 - 14px);
        --size: 26px;
        padding: 2px;
        background: var(--dark);
        border-radius: 50%;
      }

      .round .ring :global(li:not(.out) .signs > *) {
        --out: 17px;
        --along: 12px;
        z-index: 1;
      }

      .round .ring :global(li:not(.out) .signs) {
        display: contents;
      }

      .round .ring :global(li:not(.out) .problem.sign) {
        --out: 17px;
        --along: -12px;
        --size: 22px;
      }

      .round .ring :global(li:not(.out) .mutated.sign) {
        --out: -17px;
        --along: -13px;
      }

      /*
       * Eight slots in a rack need a larger ring than there is height for. Here it just fits: the edge of the table lies
       * under the bars above and below, and what stands outside of the lowest slots comes inside. For a wider step
       * high and low make room for eight mid slots on the side of the rigs, where fewer slots are.
       */
      @media (min-width: 1200px) and (max-width: 1799.98px) and (max-height: 699.98px) {
        .round .full {
          --least: 494px;
          --step: 12deg;
        }

        .round .ring.full {
          --shift: 0deg;
          min-height: var(--s);
          margin-top: 12px;
          padding-top: var(--s);
        }

        .round .ring.both {
          --shift: 6deg;
        }

        .round .ring.full :global(section:has(#rack-high)) {
          --middle: calc(-1 * var(--shift));
        }

        .round .ring.full:has(:global(#rack-subsystem)) :global(section:has(#rack-rig)) {
          --middle: calc(294deg - var(--shift));
        }

        .round .ring.full :global(section:has(#rack-subsystem)) {
          --middle: calc(252deg - var(--shift));
        }

        .round .ring.full :global(section:has(#rack-low)) {
          --middle: calc(180deg + var(--shift));
          --label: 180deg;
          --reach: 0.36;
        }

        .round .ring.full :global(section:has(#rack-low) li:not(.out) .number) {
          --out: calc(var(--p) / -2 - 9px);
        }

        .round .ring.full :global(section:has(#rack-low) li:not(.out) .signs > :not(.mutated)) {
          --out: 11px;
        }

        .round .full {
          --up: 21px;
        }

        /* Below the bar above the workbench. */
        .round .full .names.left {
          top: -10px;
        }
      }

      /* Only read out, until the slot is pointed at. */
      .round .ring :global(li:not(.out) :is(.text, .more)) {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
      }

      /* The buttons go from the slot to the middle of the ring, behind the ammunition. */
      .round .ring :global(li:not(.out) .slot-tools) {
        position: static;
        display: block;
        padding: 0;
        background: none;
        border: 0;
        translate: none;
      }

      .round .ring :global(li:not(.out) .slot-tools button) {
        /* So far from each other that they do not touch in any direction. */
        --step: calc((var(--icon) + 3px) / max(cos(var(--a)), -1 * cos(var(--a)), sin(var(--a)), -1 * sin(var(--a))));
        --out: calc(var(--p) / -2 - 46px - (var(--k) - var(--back, 0)) * var(--step));
        --along: 0px;
        position: absolute;
        top: calc((var(--p) - var(--icon)) / 2 - var(--out) * cos(var(--a)) + var(--along) * sin(var(--a)));
        left: calc((var(--p) - var(--icon)) / 2 + var(--out) * sin(var(--a)) + var(--along) * cos(var(--a)));
      }

      /* Beside the one for the ammunition, so that the line of buttons gets no longer. */
      .round .ring :global(.slot-tools :is(.share, .share ~ button)) {
        --back: 1;
      }

      .round .ring :global(li:not(.out) .slot-tools .share) {
        --along: var(--step);
      }

      .round .ring :global(.slot-tools button:nth-child(1)) { --k: 0; }
      .round .ring :global(.slot-tools button:nth-child(2)) { --k: 1; }
      .round .ring :global(.slot-tools button:nth-child(3)) { --k: 2; }
      .round .ring :global(.slot-tools button:nth-child(4)) { --k: 3; }
      .round .ring :global(.slot-tools button:nth-child(5)) { --k: 4; }
      .round .ring :global(.slot-tools button:nth-child(6)) { --k: 5; }

      /* For fingers in a row in the middle of the ring. */
      @media (pointer: coarse) {
        .round .ring :global(li:not(.out) .slot-tools button) {
          top: calc(var(--p) / 2 - var(--y) - 22px);
          left: calc(var(--p) / 2 - var(--x) + (var(--k) - var(--half, 2.5)) * 50px);
        }

        .round .ring :global(.slot-tools:has(button:nth-child(6))) {
          --half: 3;
        }
      }

      /* The names of the racks make room for them. */
      .round .ring :global(section:has(.slot-tools) h3) {
        opacity: 0;
      }

      .round .centre {
        position: absolute;
        /* A good part of what the groove leaves, so that the names and the buttons have room around it. */
        --d: calc(0.7 * (var(--s) - 2 * var(--p) - 10px));
        top: calc((var(--s) - var(--d)) / 2);
        left: calc(50% - var(--d) / 2);
        display: block;
        width: var(--d);
        height: var(--d);
        overflow: hidden;
        color: var(--cream);
        text-align: center;
        border-radius: 50%;
      }

      /* The picture gets lost in the table, so that the slots stay the loudest. */
      .round .centre::after {
        content: '';
        position: absolute;
        inset: 0;
        background: radial-gradient(closest-side, transparent 55%, var(--floor) 98%);
      }

      .round .centre > :global(div:first-child) {
        justify-items: center;
        height: 100%;
        aspect-ratio: auto;
        border-radius: 0;
        opacity: 0.7;
      }

      .round .centre :global(svg) {
        width: 80%;
        margin-bottom: 8%;
      }

      /* What has no room in the ring. */
      .round .ring :global(.places:has(.out)) {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        padding-top: 10px;
      }

      .round .ring :global(.places:has(.out))::before {
        content: attr(data-title) / '';
        grid-column: 1 / -1;
        justify-self: start;
        margin-bottom: -8px;
        padding: 3px 14px;
        font-size: 18px;
        font-weight: 700;
        line-height: 1.45;
        color: var(--cream);
        background: var(--dark);
        border-radius: calc(6px * var(--round)) calc(6px * var(--round)) 0 0;
      }
    }
  }

  @media (max-width: 560px) {
    .board {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
