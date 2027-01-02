<!-- Finds a part for one place by its name, with the keyboard as well as by touch. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { ATTR, FITTING_ATTR } from '../../sim/attributes.ts';
  import type { Calculation, Fit } from '../../sim/engine.ts';
  import { attr } from '../../sim/stats.ts';
  import type { Catalog, Part } from '../catalog.ts';
  import { LATER_TEXTS } from '../latertexts.ts';
  import { misfitText, TEXTS } from '../texts.ts';
  import { amountIn, type Problem } from './amount.ts';
  import Dialog from './Dialog.svelte';

  let {
    title,
    catalog,
    fit,
    calc,
    place,
    withAmount,
    fill = 0,
    problem,
    onpick,
    onclose,
  }: {
    title: string;
    catalog: Catalog;
    /** What the part is to be added to, so without the one it replaces. */
    fit: Fit;
    calc: Calculation;
    place: Part['place'] | 'cargo';
    /** Asks how many, too. */
    withAmount: boolean;
    /** So many slots are empty. With more than one it can go into all of them. */
    fill?: number;
    problem: Problem | null;
    onpick: (part: Part, amount: number, all: boolean) => void;
    onclose: () => void;
  } = $props();

  const LIMIT = 50;
  const texts = LATER_TEXTS.search;
  const id = $props.id();
  let query = $state('');
  // One flight of drones.
  // svelte-ignore state_referenced_locally
  let amount = $state(place === 'drone_bay' ? '5' : '1');
  let all = $state(false);
  let list = $state<HTMLElement>();
  let amountField = $state<HTMLInputElement>();

  const found = $derived(catalog.search(query, fit, calc, LIMIT, place));
  const typed = $derived(query.trim() !== '');
  /** The type chosen with the arrow keys. It stays when the skills arrive and the order changes. */
  let chosen = $derived.by<number | null>(() => (void query, null));
  /** The one Enter takes. Without words that is none, so that a second Enter does not put in just anything. */
  const active = $derived.by(() => {
    const at = found.findIndex(({ typeId }) => typeId === chosen);
    return at < 0 && typed && found.length > 0 ? 0 : at;
  });
  const hasBay = $derived(attr(calc.ship, place === 'fighter_bay' ? FITTING_ATTR.fighterCapacity : ATTR.droneCapacity) > 0);

  $effect(() => {
    if (problem?.amount) amountField?.focus();
  });

  async function move(by: 1 | -1) {
    if (found.length === 0) return;
    const next = active < 0 ? (by > 0 ? 0 : found.length - 1) : (active + by + found.length) % found.length;
    chosen = found[next]!.typeId;
    await tick();
    list?.children[next]?.scrollIntoView({ block: 'nearest' });
  }

  function onkeydown(event: KeyboardEvent) {
    // While letters are composed, these keys belong to the input method.
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      const part = found[active];
      if (part) onpick(part, amountIn(amount), all);
    } else if (event.key === 'ArrowDown') void move(1);
    else if (event.key === 'ArrowUp') void move(-1);
    else return;
    event.preventDefault();
  }
</script>

<Dialog {title} {onclose}>
  <div class="search">
    <div class="fields">
      <label class="words">
        {texts.label}
        <!-- svelte-ignore a11y_autofocus (the window is there to search) -->
        <input
          bind:value={query}
          {onkeydown}
          autofocus
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          enterkeyhint="done"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={found.length > 0}
          aria-controls="{id}-list"
          aria-activedescendant={active < 0 ? undefined : `${id}-${active}`}
          aria-describedby="{id}-help"
        />
      </label>
      {#if withAmount}
        <label class="amount">
          {TEXTS.edit.amount}
          <input
            bind:this={amountField}
            bind:value={amount}
            {onkeydown}
            inputmode="numeric"
            autocomplete="off"
            aria-invalid={problem?.amount || undefined}
            aria-describedby={problem?.amount ? `${id}-problem` : undefined}
          />
        </label>
      {/if}
    </div>
    {#if fill > 1}
      <label class="fill"><input type="checkbox" bind:checked={all} {onkeydown} aria-describedby="{id}-fill" />{texts.fill(fill)}</label>
      {#if all && place === 'high'}<p id="{id}-fill">{texts.fillHint}</p>{/if}
    {/if}
    {#if problem}<p class="problem" role="alert" id="{id}-problem">{problem.text}</p>{/if}
    <p id="{id}-help">{texts.help}</p>
    <p role="status">{found.length > 0 ? (found.length === LIMIT ? texts.more : texts.found(found.length)) : typed ? texts.nothing : ''}</p>
  </div>
  <div class="list">
    {#if found.length > 0}
      <!-- The field keeps the focus and says which one is chosen. -->
      <ul bind:this={list} id="{id}-list" role="listbox" aria-label={texts.results}>
        {#each found as part, i (part.typeId)}
          {const why = $derived(misfitText(part, hasBay))}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
          <li id="{id}-{i}" role="option" aria-selected={i === active} onclick={() => onpick(part, amountIn(amount), all)}>
            <span>{part.name}</span>{#if why}{' '}<small>{why}</small>{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</Dialog>

<style>
  .search {
    padding: 12px 16px 8px;
  }

  .fields {
    display: flex;
    gap: 10px;
  }

  label {
    font-weight: 600;
  }

  .fill {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
  }

  .fill input {
    flex: none;
    width: 24px;
    min-height: 24px;
    height: 24px;
    margin: 0;
  }

  .words {
    flex: 1;
    min-width: 0;
  }

  .amount {
    flex: 0 1 96px;
    min-width: 0;
  }

  input {
    display: block;
    width: 100%;
    /* Room for the mark of the focus. */
    margin-top: 6px;
    background: var(--wall);
  }

  p {
    margin: 6px 0 0;
    font-size: 15px;
  }

  .problem {
    font-size: 16px;
    font-weight: 600;
    color: var(--lamp);
  }

  /* Always as high, so that the window does not jump while the list changes. */
  .list {
    height: 420px;
    min-height: 0;
  }

  ul {
    display: grid;
    align-content: start;
    gap: 6px;
    height: 100%;
    margin: 0;
    padding: 0 16px 16px;
    overflow-y: auto;
    list-style: none;
  }

  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 12px;
    min-height: 44px;
    /* Heights with fractions would leave a hair of the chosen one outside. */
    scroll-margin-block: 2px;
    padding: 6px 12px;
    font-weight: 600;
    color: var(--print);
    background: var(--paper);
    border-radius: calc(4px * var(--round)) calc(10px * var(--round)) calc(10px * var(--round));
    cursor: pointer;
  }

  /* Quiet, because Enter does not take the one under the mouse. */
  li:hover {
    background: var(--paper-hover);
  }

  /* Not only by its colour. */
  li[aria-selected='true'] {
    background: var(--lamp);
    outline: 3px solid var(--coral);
    outline-offset: -3px;
  }

  small {
    font-size: 14px;
    color: var(--bad-print);
  }

  li[aria-selected='true'] small {
    color: var(--ink);
  }
</style>
