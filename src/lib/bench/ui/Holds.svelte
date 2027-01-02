<!--
  What is not around the ring: drones, fighters and their tubes, implants, boosters and cargo.
  With the ring they are tiles that say more when they are pointed at. In the list, and where nobody can point, each is a line with its name.
-->
<script lang="ts">
  import type { FitStats } from '../../sim/stats.ts';
  import { iskShort, number } from '../format.ts';
  import { AROUND, type Hold, type Part, type Sheet } from '../sheet.ts';
  import { TEXTS } from '../texts.ts';
  import type { Edit } from './edit.ts';
  import Sign, { type SignName } from './Sign.svelte';

  let { sheet, drones, edit }: { sheet: Sheet; drones: FitStats['drones']; edit: Edit | null } = $props();

  const texts = TEXTS.board;
  type Tile = { place: Hold | 'fighter_tube'; part: Part | null; at?: number; noPlace?: boolean };
  const tubes = $derived(sheet.racks.filter(({ rack }) => !AROUND.includes(rack)).flatMap(({ slots }) => slots));

  const problemsOf = ({ part, noPlace }: Tile) => [...(noPlace ? [texts.noPlace] : []), ...(part?.problems ?? [])];
  const signsOf = (tile: Tile): SignName[] => [
    ...(problemsOf(tile).length > 0 ? (['problem'] as const) : []),
    ...(tile.place === 'drone_bay' && tile.part ? [tile.part.state === 'active' ? ('active' as const) : ('docked' as const)] : []),
    ...(tile.part?.mutation ? (['mutated'] as const) : []),
  ];
  /** On the picture there is room for five digits. */
  const short = (quantity: number) => (quantity < 100_000 ? number(quantity) : iskShort(quantity, true));

  /** What is pointed at or has the focus. */
  let told = $state.raw<{ by: HTMLElement; tile: Tile } | null>(null);
  const tell = (by: HTMLElement, tile: Tile) => tile.part && (told = { by, tile });
  const hush = () => (told = null);
  // It says what was there before the change.
  $effect(() => (void sheet, hush));
  /** The browser knows the tile it belongs to. */
  const pop = (box: HTMLElement) => box.showPopover({ source: told!.by });
</script>

<svelte:window onkeydown={({ key }) => key === 'Escape' && hush()} />

{#snippet about(tile: Tile)}
  {const { place, part } = $derived(tile)}
  {#if part}
    <span class="name">{#if part.quantity > 1}<b>{number(part.quantity)} ×</b>{' '}{/if}{part.name}</span>
    {#if place === 'drone_bay'}{' '}<span class="state">{part.state === 'active' ? texts.launched : texts.docked}</span>{/if}
    {#each [...(part.heldBack ? [part.heldBack] : []), ...(part.mutated ? [part.mutated] : [])] as line (line)}{' '}<span class="state">{line}</span>{/each}
    {#each problemsOf(tile) as problem (problem)}{' '}<span class="problem">{problem}</span>{/each}
  {/if}
{/snippet}

{#snippet tiles(all: Tile[], open: ((tile: Tile) => void) | null)}
  <svelte:element this={all[0]?.at ? 'ol' : 'ul'} class="tiles">
    {#each all as tile, i (tile.part?.index ?? `empty ${i}`)}
      {const { place, part, at } = $derived(tile)}
      <li>
        <!-- What cannot be opened gets the focus too, because there it says its name. -->
        <svelte:element
          this={open ? 'button' : 'div'}
          type={open ? 'button' : undefined}
          role={open ? 'button' : undefined}
          tabindex={open || !part ? undefined : 0}
          aria-haspopup={open ? 'dialog' : undefined}
          class={['tile', { empty: !part, wrong: problemsOf(tile).length > 0 }]}
          data-place={place}
          data-slot={at === undefined ? undefined : at - 1}
          data-item={part?.index}
          onclick={open && (() => (hush(), open(tile)))}
          onpointerenter={({ pointerType, currentTarget }: PointerEvent) => pointerType !== 'touch' && tell(currentTarget as HTMLElement, tile)}
          onpointerleave={hush}
          onfocus={({ currentTarget }: FocusEvent) => (currentTarget as HTMLElement).matches(':focus-visible') && tell(currentTarget as HTMLElement, tile)}
          onblur={hush}
        >
          {#if at !== undefined}<span class="number"><span class="hidden">{texts.slot} </span>{at}</span>{/if}
          {#if part}
            <!-- No alternative text: the name follows. -->
            <img src="https://images.evetech.net/types/{part.typeId}/icon?size=64" alt="" width="46" height="46" loading="lazy" />
            {#if part.quantity > 1}<span class={['count', { long: part.quantity >= 100_000 }]} aria-hidden="true">{short(part.quantity)}</span>{/if}
            <span class="text">{@render about(tile)}</span>
            <span class="signs">{#each signsOf(tile) as sign (sign)}<Sign name={sign} />{/each}</span>
          {:else}
            <span class="text">{texts.empty}{#if open}{' '}{TEXTS.edit.fillTube}{/if}</span>
            <span class="plus" aria-hidden="true">{open ? '+' : ''}</span>
          {/if}
        </svelte:element>
      </li>
    {/each}
  </svelte:element>
{/snippet}

<div class="board">
  {#if tubes.length > 0}
    <section aria-labelledby="rack-fighter_tube">
      <h3 id="rack-fighter_tube">{texts.racks.fighter_tube}</h3>
      {@render tiles(
        tubes.map(({ number, part, noPlace }) => ({ place: 'fighter_tube', part, at: number, noPlace })),
        edit && (({ part, at, noPlace }) => edit.open('fighter_tube', part, at! - 1, noPlace!)),
      )}
    </section>
  {/if}
  {#each sheet.holds as { place, parts } (place)}
    {const other = $derived(place === 'implant' && edit && edit.implants !== 'fit' ? edit.implants : null)}
    <section aria-labelledby="hold-{place}">
      <h3 id="hold-{place}">{texts.holds[place]}</h3>
      {#if parts.length > 0 && place === 'drone_bay'}<span class="sum">{texts.inSpace(drones)}</span>{/if}
      {#if parts.length > 0 && place === 'cargo'}<span class="sum">{texts.loaded(sheet.cargo)}</span>{/if}
      <!-- Without the engine its room stays free, so that nothing moves when it takes over. -->
      {#if edit && !other}
        <button type="button" class="add" title={TEXTS.edit.add[place]} aria-label={TEXTS.edit.add[place]} aria-haspopup="dialog" data-place={place} onclick={() => edit.openHold(place, null)}>+</button>
      {:else}
        <span class="add gone"></span>
      {/if}
      {#if other}
        <div class="note">
          <p>{TEXTS.edit.otherImplants[other]}</p>
          <button type="button" onclick={edit?.useFitImplants}>{TEXTS.edit.fitImplants}</button>
        </div>
      {/if}
      {#if parts.length > 0}
        {@render tiles(parts.map((part) => ({ place, part })), edit && !other ? ({ part }) => edit.openHold(place, part) : null)}
      {/if}
    </section>
  {/each}
  <!-- The shade at the lower edge says that there is more. The end lies over it. -->
  <div class="end"></div>
  <div class="shade"></div>
</div>

{#if told}
  {#key told}<div class="tip" popover="manual" aria-hidden="true" {@attach pop}>{@render about(told.tile)}</div>{/key}
{/if}

<style>
  .board {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 8px 8px 0;
  }

  section {
    display: grid;
    flex: 1 1 auto;
    grid-template-columns: auto auto minmax(44px, 1fr);
    align-content: start;
    align-items: center;
    column-gap: 10px;
    min-width: 0;
    max-width: 100%;
    padding: 0 0 0 8px;
    background: var(--dark);
    border-radius: calc(8px * var(--round));
  }

  h3 {
    margin: 0;
    font-size: 16px;
  }

  .sum {
    font: 600 15px / 1.2 var(--numbers);
    color: var(--lamp);
  }

  .add {
    grid-column: 3;
    justify-self: end;
    width: 44px;
    height: 44px;
    padding: 0;
    font: 700 24px / 1 var(--numbers);
  }

  .add:not(:hover) {
    color: var(--lamp);
    background: none;
    border-color: transparent;
  }

  .gone {
    visibility: hidden;
  }

  .note,
  .tiles {
    grid-column: 1 / -1;
    margin: 0 8px 8px 0;
  }

  .note p {
    margin: 0 0 8px;
  }

  .tiles {
    display: grid;
    /* Two beside each other where most names have the room. */
    grid-template-columns: repeat(auto-fill, minmax(max(min(100%, var(--least, 225px)), 50% - 4px), 1fr));
    gap: 3px 6px;
    padding: 0;
    list-style: none;
  }

  .tiles:has(.state) {
    --least: 270px;
  }

  /* More of them when other columns are folded away. */
  @media (min-width: 1800px) {
    .tiles {
      grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--least, 225px)), 1fr));
    }
  }

  /* One low line for each part. */
  .tile {
    position: relative;
    display: flex;
    gap: 8px;
    align-items: center;
    width: 100%;
    min-height: 44px;
    padding: 1px 6px 1px 2px;
    font-size: 15px;
    font-weight: 400;
    line-height: 1.2;
    color: var(--cream);
    text-align: start;
    background: #ffffff14;
    border: 0;
    border-radius: calc(6px * var(--round));
  }

  button.tile:hover {
    color: var(--ink);
    background: var(--lamp);
  }

  .tile:focus-visible,
  .add:focus-visible {
    outline-offset: 1px;
  }

  img {
    flex: none;
    width: 26px;
    height: 26px;
    background: var(--dark);
    border-radius: calc(5px * var(--round));
  }

  .text {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    gap: 0 8px;
    justify-content: space-between;
    min-width: 0;
  }

  .name {
    font-weight: 600;
  }

  .state {
    font-style: italic;
  }

  .problem {
    flex-basis: 100%;
    font-weight: 700;
    color: #ffb39f;
  }

  button.tile:hover .problem {
    color: var(--bad-print);
  }

  .wrong {
    box-shadow: inset 4px 0 0 var(--coral);
  }

  .number {
    min-width: 16px;
    font: 700 16px / 1 var(--numbers);
    text-align: right;
  }

  .signs {
    display: flex;
    gap: 2px;
  }

  .count,
  .plus,
  .shade,
  .tip {
    display: none;
  }

  @media (hover: hover) and (not (any-pointer: coarse)) {
    .tile {
      min-height: 28px;
    }
  }

  /* Without scripts nothing would say the names of the tiles. Board.svelte says whether there is a ring. */
  @media (scripting: enabled) and (hover: hover) {
    :global(.round ~ .side) .tiles {
      display: flex;
      flex-wrap: wrap;
      gap: 3px;
    }

    :global(.round ~ .side) .tile {
      display: block;
      width: 46px;
      height: 46px;
      padding: 0;
      overflow: hidden;
      background: var(--wall);
      box-shadow: inset 0 0 0 1px var(--outline);
    }

    :global(.round ~ .side) .tile img {
      width: 46px;
      height: 46px;
      border-radius: calc(6px * var(--round));
    }

    /* Over the picture, which would cover a shadow. */
    :global(.round ~ .side) .tile::after {
      position: absolute;
      inset: 0;
      content: '';
      border-radius: calc(6px * var(--round));
      box-shadow: inset 0 0 0 1px var(--outline);
    }

    :global(.round ~ .side) .empty::after {
      border: 2px dashed var(--outline);
      box-shadow: none;
    }

    :global(.round ~ .side) .wrong::after {
      box-shadow: inset 0 0 0 3px var(--coral);
    }

    :global(.round ~ .side) button.tile:hover::after {
      box-shadow: inset 0 0 0 3px var(--lamp);
    }

    /* Only read out: what is pointed at says it beside itself. */
    :global(.round ~ .side) .tile .text {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    :global(.round ~ .side) .count {
      position: absolute;
      right: 1px;
      bottom: 1px;
      z-index: 1;
      display: block;
      padding: 1px 3px;
      font: 700 14px / 1 var(--numbers);
      color: var(--cream);
      white-space: nowrap;
      background: var(--dark);
      border-radius: calc(4px * var(--round));
    }

    :global(.round ~ .side) .long {
      padding: 1px;
      font-size: 12px;
    }

    :global(.round ~ .side) .signs {
      position: absolute;
      top: 1px;
      left: 1px;
      z-index: 1;
      gap: 0;
    }

    :global(.round ~ .side) .signs :global(svg) {
      width: 17px;
      height: 17px;
    }

    :global(.round ~ .side) .number {
      position: absolute;
      top: 3px;
      right: 4px;
      z-index: 1;
      padding: 0 2px;
      background: var(--dark);
      border-radius: calc(4px * var(--round));
    }

    :global(.round ~ .side) .plus {
      display: grid;
      place-items: center;
      height: 46px;
      font: 700 22px / 1 var(--numbers);
    }

    :global(.round ~ .side) .tip:popover-open {
      display: grid;
    }
  }

  /* Lets the pointer through to the tiles below. */
  .tip {
    width: max-content;
    max-width: min(300px, 100vw - 16px);
    padding: 6px 10px;
    font-size: 15px;
    line-height: 1.25;
    color: var(--cream);
    background: var(--dark);
    border: 2px solid var(--lamp);
    border-radius: calc(8px * var(--round));
    box-shadow: 0 4px 14px #0009;
    pointer-events: none;
  }

  @supports (position-area: bottom) {
    .tip {
      inset: auto;
      margin: 4px 0;
      position-area: top span-right;
      position-try-fallbacks: flip-inline, flip-block, flip-block flip-inline, top span-all, bottom span-all;
    }
  }

  .end,
  .shade {
    flex: 0 0 100%;
    height: 8px;
    margin-top: -6px;
    pointer-events: none;
  }

  .end {
    position: relative;
    z-index: 3;
    background: var(--board);
  }

  .shade {
    position: sticky;
    bottom: 0;
    z-index: 2;
    margin-top: -14px;
    background: #000b;
  }

  @media (scripting: enabled) and (min-width: 1000px) and (max-width: 1799.98px) {
    .board {
      max-height: max(220px, 100vh - 230px);
      overflow-y: auto;
    }

    .shade {
      display: block;
    }
  }

  /* There it is the column that scrolls, see Bench.svelte. */
  @media (scripting: enabled) and (min-width: 1800px) and (min-height: 800px) {
    .shade {
      display: block;
    }
  }
</style>
