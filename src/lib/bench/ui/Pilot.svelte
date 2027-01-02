<!-- Whose skills and implants the values use. A plain form for the server until the engine runs, then every choice counts at once. -->
<script lang="ts">
  import { cloneOf, isClone, type Clone, type PilotChoice } from '../pilot.ts';
  import { TEXTS } from '../texts.ts';

  let {
    characters,
    choice,
    clones,
    source,
    hint,
    problem,
    onretry,
    form,
    live,
    onchoose,
  }: {
    characters: { id: number; name: string }[];
    choice: PilotChoice;
    /** Of the chosen pilot. */
    clones: Clone[];
    source: string | null;
    hint: string | null;
    /** Why the choice has not become the one of the values. */
    problem: string | null;
    onretry: (() => void) | null;
    /** Where the page can calculate without the engine, and what goes along. */
    form: { action: string; fields: Record<string, string> } | null;
    /** The engine runs, so nobody has to press a button. */
    live: boolean;
    onchoose: (choice: PilotChoice) => void;
  } = $props();

  const texts = TEXTS.pilot;
  let skills: HTMLSelectElement;
  let retried = false;
  // The button goes away with the problem, and it had the focus.
  $effect(() => {
    if (problem !== null || !retried) return;
    retried = false;
    if (document.activeElement === document.body) skills.focus();
  });
  const id = $props.id();
</script>

<section aria-labelledby="{id}-title">
  <h2 id="{id}-title">{texts.title}</h2>
  <form method="get" action={form?.action} onsubmit={(event) => live && event.preventDefault()}>
    {#each Object.entries(form?.fields ?? {}) as [name, value] (name)}<input type="hidden" {name} {value} />{/each}
    <label>
      {texts.skills}
      <select bind:this={skills} name="pilot" value={choice.pilot} onchange={(event) => onchoose({ pilot: event.currentTarget.value, implants: isClone(choice.implants) ? '' : choice.implants })}>
        <option value="all5">{texts.options.all5}</option>
        <option value="none">{texts.options.none}</option>
        {#each characters as character (character.id)}<option value={String(character.id)}>{character.name}</option>{/each}
      </select>
    </label>
    <label>
      {texts.implants}
      <select name="implants" value={isClone(choice.implants) && !cloneOf(choice.implants, clones) ? '' : choice.implants} onchange={(event) => onchoose({ ...choice, implants: event.currentTarget.value })}>
        {#each Object.entries(texts.implantOptions) as [value, name] (value)}<option {value}>{name}</option>{/each}
        {#if clones.length > 0}
          <optgroup label={texts.clones}>
            {#each clones as { id, name, implants } (id)}<option value="clone:{id}">{texts.clone(name, implants.length)}</option>{/each}
          </optgroup>
        {/if}
      </select>
    </label>
    <!-- Keeps its room, so that nothing moves when the engine takes over. -->
    <div>
      {#if source}<p aria-live="polite">{source}</p>{/if}
      {#if form}<button class={{ gone: live }}>{texts.calculate}</button>{/if}
    </div>
  </form>
  {#if problem}
    <p role="alert">
      <strong>{problem}</strong>
      {#if onretry}<button type="button" onclick={() => ((retried = true), onretry())}>{TEXTS.engine.retry}</button>{/if}
    </p>
  {/if}
  {#if hint}<p><strong>{hint}</strong></p>{/if}
</section>

<style>
  section {
    padding: 8px 12px 10px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  form {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 12px;
  }

  label {
    min-width: 0;
    font-weight: 600;
  }

  select {
    display: block;
    width: 100%;
    background: var(--wall);
  }

  div {
    display: flex;
    grid-column: 1 / -1;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
  }

  div p {
    margin: 0;
  }

  div button {
    flex: none;
  }

  .gone {
    visibility: hidden;
  }

  /* There nothing is below this panel, and the text needs the room, or it would scroll. */
  @media (min-width: 1800px) {
    .gone {
      display: none;
    }
  }

  p {
    margin: 8px 0 0;
  }
</style>
