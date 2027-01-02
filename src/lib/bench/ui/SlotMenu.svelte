<!-- What can be done with one place that is not empty. Shows only what it is given. -->
<script lang="ts">
  import { TEXTS } from '../texts.ts';
  import Dialog from './Dialog.svelte';
  import { amountIn, type Problem } from './amount.ts';

  export type Entry = { label: string; detail?: string; run: () => void; danger?: boolean };
  /** A field for a number with its button. */
  export type Amount = { label: string; hint?: string; start: number; button: string; run: (amount: number) => void };

  let {
    title,
    facts = [],
    states,
    amounts = [],
    choices,
    actions,
    problem,
    onclose,
  }: {
    title: string;
    /** What the place on the board says besides the name and the state. */
    facts?: string[];
    states?: (Entry & { current: boolean })[];
    amounts?: Amount[];
    choices?: { title: string; entries: Entry[] };
    actions: Entry[];
    problem: Problem | null;
    onclose: () => void;
  } = $props();

  const texts = TEXTS.edit;
  const id = $props.id();
  // The menu closes with every change, so this is only the start.
  // svelte-ignore state_referenced_locally
  let written = $state(amounts.map(({ start }) => String(start)));
  let fields = $state<HTMLInputElement[]>([]);
  /** Which of them the problem is about. */
  let sent = $state(0);
  $effect(() => {
    if (problem?.amount) fields[sent]?.focus();
  });
</script>

{#snippet entry({ label, detail, run, danger = false }: Entry)}
  <button type="button" class={{ danger }} onclick={run}>{label}{#if detail}{' '}<small>{detail}</small>{/if}</button>
{/snippet}

<Dialog {title} {onclose}>
  <div class="menu">
    {#if problem}<p role="alert" id="{id}-problem">{problem.text}</p>{/if}
    {#if facts.length > 0}<ul>{#each facts as fact (fact)}<li>{fact}</li>{/each}</ul>{/if}
    {#if states}
      <div role="group" aria-labelledby="{id}-state">
        <h3 id="{id}-state">{texts.state}</h3>
        <div class="states">
          {#each states as { label, current, run } (label)}
            <button type="button" aria-pressed={current} onclick={run}>{label}</button>
          {/each}
        </div>
      </div>
    {/if}
    {#if choices}
      <div role="group" aria-labelledby="{id}-choices">
        <h3 id="{id}-choices">{choices.title}</h3>
        <div class="entries">{#each choices.entries as choice, i (i)}{@render entry(choice)}{/each}</div>
      </div>
    {/if}
    {#each amounts as { label, hint, button, run }, i (label)}
      {const wrong = $derived(problem?.amount && sent === i)}
      <form onsubmit={(event) => (event.preventDefault(), (sent = i), run(amountIn(written[i]!)))}>
        <label>
          {label}
          <input
            bind:this={fields[i]}
            bind:value={written[i]}
            inputmode="numeric"
            autocomplete="off"
            aria-invalid={wrong || undefined}
            aria-describedby={wrong ? `${id}-problem` : hint ? `${id}-hint-${i}` : undefined}
          />
        </label>
        <button>{button}</button>
        {#if hint}<p class="hint" id="{id}-hint-{i}">{hint}</p>{/if}
      </form>
    {/each}
    <div class="entries">{#each actions as action (action.label)}{@render entry(action)}{/each}</div>
  </div>
</Dialog>

<style>
  .menu {
    display: grid;
    gap: 16px;
    padding: 14px 16px 18px;
    overflow-y: auto;
  }

  p {
    margin: 0;
    font-weight: 600;
    color: var(--lamp);
  }

  ul {
    margin: 0;
    padding-left: 20px;
  }

  .hint {
    flex-basis: 100%;
    font-weight: 400;
    color: inherit;
  }

  h3 {
    margin: 0 0 6px;
    font-size: 17px;
    line-height: 1.3;
  }

  .states {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
    gap: 8px;
  }

  .entries {
    display: grid;
    gap: 8px;
  }

  button:not(:hover, form > button) {
    color: var(--cream);
    background: var(--wall);
    border-color: var(--outline);
  }

  button[aria-pressed='true']:not(:hover) {
    color: var(--ink);
    background: var(--lamp);
    border-color: var(--lamp);
  }

  /* Not only by its colour. */
  button[aria-pressed='true']::before {
    content: '✓ ' / '';
  }

  button.danger:not(:hover) {
    background: var(--floor);
    border-color: var(--coral);
  }

  small {
    font-weight: 400;
  }

  form {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 8px;
  }

  label {
    flex: 1 1 120px;
    font-weight: 600;
  }

  input {
    display: block;
    width: 100%;
    /* Room for the mark of the focus. */
    margin-top: 6px;
    background: var(--wall);
  }
</style>
