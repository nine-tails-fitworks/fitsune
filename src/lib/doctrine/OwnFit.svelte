<!-- An open fit of a doctrine for the chosen pilot: what is missing, what is there and what the rest costs. -->
<script module lang="ts">
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: { lacks: 'Dir fehlt zum Fliegen:', missing: 'Fehlende Teile auf die Einkaufsliste', all: 'Alle Teile auf die Einkaufsliste', copy: 'In die Fittings kopieren' },
    en: { lacks: 'You lack this to fly it:', missing: 'Missing parts to the shopping list', all: 'All parts to the shopping list', copy: 'Copy to the fittings' },
  });
</script>

<script lang="ts">
  import type { Sde } from '@eveshipfit/sde-loader';
  import { untrack } from 'svelte';
  import { TEXTS as BENCH_TEXTS } from '../bench/texts.ts';
  import { costs } from '../bench/costs.svelte.ts';
  import Costs from '../bench/ui/Costs.svelte';
  import { wanted } from '../market/parts.ts';
  import SkillPlan from '../SkillPlan.svelte';
  import type { OwnRow } from './own.svelte.ts';

  let { row, sde, esf, name }: { row: OwnRow; sde: Sde; esf: string; name: string } = $props();

  // Only one is open at a time, so all share the prices.
  $effect(() => {
    const stop = costs.start();
    untrack(() => costs.countStock(true, false));
    return stop;
  });
  $effect(() => {
    const { parts } = row;
    untrack(() => costs.show(parts));
  });
  /** Whatever is not known to be there counts as missing. A mutated module cannot be bought by its name. */
  const missing = $derived.by(() => {
    const left = new Map(costs.stock?.parts.map((part) => [part.type, part.missing]));
    return wanted(row.parts, false).flatMap(({ type, quantity, unbuyable }) => {
      const count = left.get(type) ?? quantity;
      return count > 0 && unbuyable !== 'mutated' ? [`${sde.type(type)?.name} ${count}`] : [];
    });
  });
</script>

{#if row.lacks.length > 0}
  <div>
    <strong>{TEXTS.lacks}</strong>
    <ul>{#each row.lacks as lack (lack)}<li>{lack}</li>{/each}</ul>
    <SkillPlan plan={row.plan} about={name} />
  </div>
{/if}
{#if row.withoutValues.length > 0}<p>{BENCH_TEXTS.values.withoutValues(row.withoutValues).strong}</p>{/if}
<div class="costs"><Costs {costs} {sde} /></div>
<div class="row">
  {#if missing.length > 0}
    <form method="post" action="/einkauf?/add">
      <input type="hidden" name="name" value={name.slice(0, 100)} />
      <input type="hidden" name="text" value={missing.join('\n')} />
      <button>{costs.stock ? TEXTS.missing : TEXTS.all}<span class="hidden">: {name}</span></button>
    </form>
  {/if}
  <form method="post" action="/fits?/create">
    <input type="hidden" name="text" value={esf} />
    <input type="hidden" name="origin" value="doctrine" />
    <button>{TEXTS.copy}<span class="hidden">: {name}</span></button>
  </form>
</div>

<style>
  ul {
    margin: 0;
    padding-left: 20px;
  }

  /* Dark, as everywhere else it stands. */
  .costs {
    color: var(--cream);
  }

  .costs :global(:focus-visible) {
    outline-color: var(--lamp);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 10px;
  }
</style>
