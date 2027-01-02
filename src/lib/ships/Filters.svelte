<!--
  The search and the filters above a list of ships or fits. Without `onpick` each choice loads the page of its address, with it
  the page itself does what is chosen. Both work without scripts.
-->
<script lang="ts" module>
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: { search: 'Suchen', all: 'Alle', remove: (filter: string) => `Filter ${filter} entfernen`, add: '+ Filter' },
    en: { search: 'Search', all: 'All', remove: (filter) => `Remove filter ${filter}`, add: '+ Filter' },
  });

  export type Field = { name: string; label: string; /** Empty for one of `more` that is not set. */ value: string; options: { value: string; name: string }[] };
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    title,
    label = title,
    action,
    search,
    fields,
    more = [],
    without,
    onpick,
    submit = TEXTS.search,
    children,
  }: {
    /** Of the whole page. */
    title?: string;
    /** Of the form, when it is not the one of the page. */
    label?: string;
    action: string;
    search: { name: string; label: string; value: string };
    /** Always there. */
    fields: Field[];
    /** Each one is added on its own. */
    more?: Field[];
    /** The address without this one of `more`. */
    without: (name: string) => string;
    onpick?: (name: string, value: string) => void;
    /** Its button, which nobody needs with `onpick` and scripts. */
    submit?: string;
    children?: Snippet;
  } = $props();

  // Taken apart: when they come again as they were, the field keeps what somebody is just writing into it.
  const { name: field, label: hint, value: text } = $derived(search);
  let fold = $state<HTMLDetailsElement>();
  let form: HTMLFormElement;
  /** Something here was chosen or taken off, and what had the focus may go with the next change. */
  let moved = false;
  const chosen = $derived(more.filter(({ value }) => value !== ''));
  const open = $derived(more.filter(({ value, options }) => value === '' && options.length > 0));

  function pick({ currentTarget }: { currentTarget: HTMLSelectElement }) {
    if (onpick) onpick(currentTarget.name, currentTarget.value);
    else currentTarget.form?.requestSubmit();
  }
  /** What had the focus goes, so the button that is left gets it. */
  function rest() {
    moved = true;
    if (!fold) return;
    fold.open = false;
    fold.querySelector('summary')!.focus();
  }
  // The button comes with the first filter that can be added again, and goes with the last.
  $effect(() => {
    const next = fold ? fold.querySelector('summary') : form.querySelector<HTMLElement>('.chosen select');
    if (moved && document.activeElement === document.body) next?.focus();
    moved = false;
  });
</script>

{#snippet choice({ name, label, value, options }: Field, isMore: boolean, onchange: typeof pick)}
  <label>
    <span>{label}</span>
    <select {name} {value} {onchange}>
      {#if isMore}<option value="">{TEXTS.all}</option>{/if}
      {#each options as option (option.value)}<option value={option.value} selected={option.value === value}>{option.name}</option>{/each}
    </select>
  </label>
{/snippet}

<div class="top">
  {#if title}<h1>{title}</h1>{/if}
  <form
    bind:this={form} method="get" {action} role="search" aria-label={label} data-sveltekit-reset="false"
    onsubmit={(event) => onpick && event.preventDefault()}
  >
    <input type="search" name={field} value={text} maxlength="200" aria-label={hint} placeholder={hint} oninput={({ currentTarget }) => onpick?.(field, currentTarget.value)} />
    <button class={{ live: onpick }}>{submit}</button>
    {#each fields as one (one.name)}{@render choice(one, false, pick)}{/each}
    {@render children?.()}
    {#if chosen.length + open.length > 0}
      <div class={['more', { set: chosen.length > 0 }]}>
        {#each chosen as field (field.name)}
          <span class="chosen">
            {@render choice(field, true, pick)}
            <a
              href={without(field.name)} aria-label={TEXTS.remove(field.label)} data-sveltekit-reset="false"
              onclick={(event) => {
                if (onpick) {
                  event.preventDefault();
                  onpick(field.name, '');
                }
                rest();
              }}>×</a>
          </span>
        {/each}
        {#if open.length > 0}
          <details bind:this={fold}>
            <summary>{TEXTS.add}</summary>
            <div>{#each open as field (field.name)}{@render choice(field, true, (event) => (pick(event), rest()))}{/each}</div>
          </details>
        {/if}
      </div>
    {/if}
  </form>
</div>

<style>
  .top {
    align-items: flex-start;
  }

  /* As high as the fields beside it. */
  h1 {
    line-height: 44px;
  }

  form,
  .more,
  details,
  details > div {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
  }

  form {
    flex: 1 1 600px;
  }

  input {
    flex: 1 1 220px;
    min-width: 0;
    max-width: 420px;
  }

  label {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  /* With something in it, it needs a line of its own. */
  .more:is(.set, :has([open])) {
    flex: 1 1 100%;
  }

  .more select {
    max-width: 170px;
  }

  .chosen {
    display: flex;
    align-items: center;
    padding-left: 8px;
    border: 2px solid var(--lamp);
    border-radius: calc(10px * var(--round));
  }

  .chosen a {
    display: grid;
    place-content: center;
    min-width: 44px;
    min-height: 44px;
    font-size: 28px;
    line-height: 1;
    text-decoration: none;
  }

  /* As a button. */
  summary {
    min-height: 44px;
    padding: 8px 12px;
    font-weight: 600;
    color: var(--ink);
    list-style: none;
    background: var(--lamp);
    border-radius: calc(8px * var(--round));
    cursor: pointer;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  summary:hover {
    background: var(--cream);
  }

  /* All in one line: the choices give way. */
  @media (min-width: 1000px) {
    form,
    .more > *,
    details::details-content {
      min-width: 0;
    }

    .more,
    details,
    details > div {
      flex-wrap: nowrap;
      min-width: 0;
    }

    details::details-content,
    .more :is(.chosen, label) {
      min-width: 0;
    }

    .more select {
      flex: 0 1 170px;
      min-width: 70px;
    }

    .more :is(span, summary) {
      flex-shrink: 0;
      white-space: nowrap;
    }

    .more .chosen {
      flex-shrink: 1;
    }
  }

  /* The list follows while somebody writes. */
  @media (scripting: enabled) {
    .live {
      display: none;
    }
  }

  @media (max-width: 700px) {
    form {
      flex-basis: 100%;
    }

    input {
      flex-basis: 160px;
      max-width: none;
    }

    label {
      flex: 1 1 140px;
      flex-wrap: wrap;
      gap: 0;
    }

    select,
    .more select {
      width: 100%;
      min-width: 0;
      max-width: none;
    }

    .chosen,
    details[open],
    details > div {
      flex: 1 1 100%;
    }

    .chosen label {
      flex-wrap: nowrap;
      gap: 6px;
      min-width: 0;
    }

    .chosen span {
      flex: none;
    }
  }
</style>
