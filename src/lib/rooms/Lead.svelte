<!-- With which own character the owner of a circle of friends leads it. Without scripts too, and also from a page beside it. -->
<script module lang="ts">
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: {
      choose: 'Wähle, mit welchem Charakter du leitest',
      inside: 'im Kreis', last: 'hat zuletzt geleitet', joins: 'macht dann mit',
      take: 'Leitung übernehmen', anyway: 'Trotzdem übernehmen',
    },
    en: {
      choose: 'Choose which character you lead with',
      inside: 'in the circle', last: 'led last', joins: 'will take part',
      take: 'Take the lead', anyway: 'Take it anyway',
    },
  });

  export type LeadChoice = { characters: { id: number; name: string; inside: boolean; last: boolean }[]; reveals: boolean };
</script>

<script lang="ts">
  import { ROOM_TEXTS } from './texts.ts';

  let { id, name, choice }: { id: string; name: string; choice: LeadChoice } = $props();
</script>

{#snippet form()}
  <form method="post" action="/gruppen/{id}?/lead">
    <label>{TEXTS.choose}
      <select name="character">
        {#each choice.characters as one (one.id)}
          <option value={one.id}>{one.name} ({one.inside ? TEXTS.inside : one.last ? TEXTS.last : TEXTS.joins})</option>
        {/each}
      </select>
    </label>
    {#if choice.reveals}<input type="hidden" name="knowingly" value="yes" />{/if}
    <button>{choice.reveals ? TEXTS.anyway : TEXTS.take}<span class="hidden">: {name}</span></button>
  </form>
{/snippet}

{#if choice.reveals}
  <details>
    <summary>{TEXTS.take}<span class="hidden">: {name}</span></summary>
    <p>{ROOM_TEXTS.reveals}</p>
    {@render form()}
  </details>
{:else}
  {@render form()}
{/if}

<style>
  form {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 6px 10px;
  }

  label {
    flex: 1 1 180px;
  }

  summary {
    display: list-item;
    min-height: 44px;
    padding: 10px 0;
    font-weight: 600;
    cursor: pointer;
  }

  details p {
    margin: 0 0 6px;
  }

  select {
    display: block;
    width: 100%;
  }
</style>
