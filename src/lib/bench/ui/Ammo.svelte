<!-- The charges for one group of modules, compared by what arrives at the target. A click loads one into the whole group. -->
<script lang="ts" module>
  import type { Charge } from '../charge.ts';
  import type { ChargeValue } from '../loaded.ts';

  /** `kind` is null for a charge that does not belong into the module. */
  export type Sort = Omit<Charge, 'kind'> & { kind: Charge['kind'] | null; value: ChargeValue; dps: number; volley: number };
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { number } from '../format.ts';
  import { TEXTS } from '../texts.ts';
  import ChargeLook from './Charge.svelte';

  let {
    groups,
    chosen,
    share,
    sorts,
    busy,
    failed,
    target,
    km,
    onchoose,
    onshare,
    onload,
  }: {
    /** `index` stands for the group. */
    groups: { index: number; label: string; charge: { typeId: number; name: string } | null; /** They hold different ones. */ mixed: boolean }[];
    chosen: number | null;
    /** For weapons that are not the only ones of their kind: loaded alone or together. */
    share: { place: string; count: number; chosen: 'one' | 'all' | null } | null;
    /** Null until they are calculated for the first time. */
    sorts: Sort[] | null;
    /** The numbers are those of the fit before. */
    busy: boolean;
    failed: boolean;
    target: string;
    km: string;
    onchoose: (index: number) => void;
    onshare: (alone: boolean) => void;
    onload: (typeId: number | null) => void;
  } = $props();

  const FIRST = 8;
  /** So many without a rank are shown at once: nothing says which of them are the best. */
  const PLAIN = 20;
  const ORDER: ChargeValue[] = ['ranked', 'idle', 'unknown', 'plain'];
  const KINDS = ['t1', 'faction', 't2'] as const;
  const texts = TEXTS.ammo;
  const id = $props.id();
  let section: HTMLElement;
  let heading: HTMLElement;
  let kinds = $state({ t1: true, faction: true, t2: true });
  let all = $state(false);

  const group = $derived(groups.find(({ index }) => index === chosen) ?? null);
  const loaded = $derived(group?.charge?.typeId ?? null);
  const isLoaded = ({ typeId }: Sort) => typeId === loaded;
  const there = $derived(KINDS.filter((kind) => sorts?.some((sort) => sort.kind === kind)));
  /** With one kind only there is no filter. */
  const wanted = $derived(there.length > 1 ? there.filter((kind) => kinds[kind]) : there);
  const passed = $derived(
    (sorts ?? [])
      .filter((sort) => isLoaded(sort) || (sort.kind && wanted.includes(sort.kind)))
      .sort((a, b) => ORDER.indexOf(a.value) - ORDER.indexOf(b.value) || b.dps - a.dps),
  );
  const first = $derived(passed.length <= PLAIN && passed.every(({ value }) => value === 'plain') ? PLAIN : FIRST);
  const shown = $derived(passed.filter((sort, i) => all || i < first || isLoaded(sort)));
  const most = $derived(Math.max(...passed.map(({ dps }) => dps)));
  const ranked = $derived(passed.some(({ value }) => value === 'ranked'));
  const idle = $derived(passed.some(({ value }) => value === 'idle'));

  export function focus() {
    heading.focus({ preventScroll: true });
    // Where all of it is in sight already, nothing has to move. What sticks to the edges is in the padding.
    const { top, bottom } = section.getBoundingClientRect();
    const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(document.documentElement);
    if (top < parseFloat(scrollPaddingTop) || bottom > innerHeight - parseFloat(scrollPaddingBottom)) heading.scrollIntoView({ block: 'start' });
  }

  /** Before the list goes: what has the focus in it goes too, and the heading takes over. */
  export function keepFocus() {
    if (!section.contains(document.activeElement)) return;
    void tick().then(() => document.activeElement === document.body && heading.focus({ preventScroll: true }));
  }
</script>

<section aria-labelledby="{id}-title" aria-busy={busy} bind:this={section}>
  <h2 id="{id}-title" tabindex="-1" bind:this={heading}>{group ? texts.titleFor(group.label) : texts.title}</h2>
  {#if !group}
    <p>{texts.none}</p>
  {:else}
    <div class="pick">
      {#if groups.length > 1}
        <label>
          <span class="hidden">{texts.group}</span>
          <select value={group.index} onchange={(event) => onchoose(Number(event.currentTarget.value))}>
            {#each groups as { index, label, charge, mixed } (index)}
              <option value={index}>{texts.groupOf(label, mixed ? texts.different : (charge?.name ?? null))}</option>
            {/each}
          </select>
        </label>
      {/if}
      {#if share}
        <div class="filter" role="group" aria-label={texts.how}>
          {#each [true, false] as alone (alone)}
            <button type="button" aria-pressed={share.chosen === (alone ? 'one' : 'all')} onclick={() => onshare(alone)}>{alone ? texts.onlyThis(share.place) : texts.allSame(share.count)}</button>
          {/each}
        </div>
      {/if}
      {#if sorts && there.length > 1}
        <div class="filter" role="group" aria-label={texts.filter}>
          {#each there as kind (kind)}
            <button type="button" aria-pressed={kinds[kind]} onclick={() => (kinds[kind] = !kinds[kind])}>{texts.kinds[kind]}</button>
          {/each}
        </div>
      {/if}
      {#if sorts && sorts.length > 0}
        <!-- Not disabled, because a button that is loses the focus. -->
        <button type="button" class="unload" aria-label={texts.unload} title={texts.unload} aria-disabled={loaded === null && !group.mixed} onclick={() => onload(null)}>{texts.unloadShort}</button>
      {/if}
    </div>
    {#if group.mixed && groups.length === 1}<p>{texts.loadedMixed}</p>{/if}
    <p role="status">{failed ? texts.failed : sorts ? '' : texts.calculating}</p>
    {#if sorts?.length === 0}
      <p>{texts.noSorts}</p>
    {:else if sorts}
      <p>{ranked ? texts.against(target, km) : idle ? texts.idle : sorts.every(({ value }) => value === 'plain') ? texts.plain : ''}</p>
      {#if ranked && most === 0}<p><strong>{texts.nothing}</strong></p>{/if}
      <ul>
        {#each shown as sort (sort.typeId)}
          {const known = $derived(sort.value === 'ranked' || sort.value === 'idle')}
          <li>
            <button type="button" aria-pressed={isLoaded(sort)} onclick={() => onload(sort.typeId)}>
              <ChargeLook charge={sort}>
                {#if isLoaded(sort)}{sort.kind ? ', ' : ''}<strong>{texts.loaded}</strong>{/if}
                {#snippet beside()}{#if known}<b class="number">{number(sort.dps, 1)} DPS</b>{/if}{/snippet}
                {#snippet below()}
                  {#if known}<span class="number" title="Alpha"><span class="hidden">Alpha </span>{number(sort.volley)} HP</span>
                  {:else if sort.value === 'unknown'}<span>{texts.unknown}</span>{/if}
                {/snippet}
              </ChargeLook>
              <!-- Only in the browser, so the policy allows the width. -->
              {#if known}<span class="bar" aria-hidden="true"><span style:width="{most > 0 ? (100 * sort.dps) / most : 0}%"></span></span>{/if}
            </button>
          </li>
        {/each}
      </ul>
      {#if wanted.length === 0}<p>{texts.allHidden}</p>{/if}
      {#if passed.some((sort, i) => i >= first && !isLoaded(sort))}
        <button type="button" class="more" aria-expanded={all} onclick={() => (all = !all)}>{all ? texts.fewer : texts.all(passed.length)}</button>
      {/if}
    {/if}
  {/if}
</section>

<style>
  section {
    padding: 6px 12px 10px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  h2 {
    margin-bottom: 4px;
  }

  /* Beside it is the button that folds the column. */
  @media (scripting: enabled) and (min-width: 1800px) {
    h2 {
      padding-right: 36px;
    }
  }

  h2:focus {
    outline: none;
  }

  label {
    font-weight: 600;
  }

  select {
    display: block;
    width: 100%;
    background: var(--wall);
  }

  p {
    margin: 4px 0;
    font-size: 15px;
    line-height: 1.25;
  }

  p:empty {
    margin: 0;
  }

  .pick {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .pick label {
    flex: 1 1 240px;
    min-width: 0;
  }

  .filter {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .filter button,
  .unload {
    padding-inline: 8px;
  }

  .more {
    margin-top: 4px;
  }

  .more:not(:hover),
  .unload:not(:hover),
  .filter button:not(:hover, [aria-pressed='true']) {
    color: var(--cream);
    background: var(--wall);
    border-color: var(--outline);
  }

  /* Not only by its colour. */
  .filter button[aria-pressed='true']::before {
    content: '✓ ' / '';
  }

  .unload[aria-disabled='true'] {
    color: var(--muted);
    background: var(--wall);
    border-color: var(--outline);
    border-style: dashed;
    cursor: default;
  }

  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 270px), 1fr));
    gap: 3px 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li button {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1px;
    align-items: center;
    width: 100%;
    height: 100%;
    min-height: 46px;
    padding: 1px 10px 3px;
    color: var(--cream);
    text-align: start;
    background: var(--wall);
    border-color: transparent;
  }

  li button:hover {
    border-color: var(--outline);
    background: var(--wall);
  }

  li button[aria-pressed='true'] {
    border-color: var(--lamp);
  }

  li button[aria-pressed='true'] strong {
    padding: 0 6px;
    color: var(--ink);
    background: var(--lamp);
    border-radius: calc(4px * var(--round));
  }

  .number {
    flex: none;
    font-variant-numeric: tabular-nums;
  }

  .bar {
    height: 4px;
    overflow: hidden;
    background: #ffffff1f;
    border-radius: 0 calc(3px * var(--round)) calc(3px * var(--round)) 0;
  }

  .bar span {
    display: block;
    height: 100%;
    background: var(--live-soft);
    border-radius: inherit;
  }
</style>
