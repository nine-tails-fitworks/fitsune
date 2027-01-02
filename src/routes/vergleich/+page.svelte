<!-- Two own fits side by side. The server calculates both, so all of it works without scripts. -->
<script module lang="ts">
  import { texts as both } from '../../lib/i18n.ts';

  const PAGE = both({
    de: {
      title: 'Fits vergleichen',
      choose: 'Welche Fits?',
      a: 'Fit A',
      b: 'Fit B',
      pick: 'Bitte wählen',
      show: 'Vergleichen',
      noFits: 'Du hast noch keinen Fit gespeichert.',
      toFittings: 'Zu den Fittings',
      open: 'Zum Fit',
      swap: 'A und B tauschen',
      other: { a: 'Anderen Fit A wählen', b: 'Anderen Fit B wählen' },
      values: 'Werte',
      /** Before what the values are calculated with. */
      both: 'Beide Fits sind gleich gerechnet.',
      reading: 'Der Unterschied sagt, wie B gegenüber A ist.',
      only: 'Nur Unterschiede zeigen',
      sameValues: 'Bei den Werten gibt es keinen Unterschied.',
      difference: 'Unterschied',
      parts: 'Was eingebaut ist',
      sameParts: 'Module, Munition, Drohnen, Implantate und Fracht sind gleich.',
      onlyA: 'Nur in A',
      onlyB: 'Nur in B',
      nothing: 'nichts',
      noParts: 'Die Teile lassen sich nur vergleichen, wenn beide Fits lesbar sind.',
    },
    en: {
      title: 'Compare fits',
      choose: 'Which fits?',
      a: 'Fit A',
      b: 'Fit B',
      pick: 'Please choose',
      show: 'Compare',
      noFits: 'You have not saved a fit yet.',
      toFittings: 'To the Fittings',
      open: 'To the fit',
      swap: 'Swap A and B',
      other: { a: 'Choose another fit A', b: 'Choose another fit B' },
      values: 'Values',
      both: 'Both fits are calculated the same way.',
      reading: 'The difference tells how B compares to A.',
      only: 'Show only differences',
      sameValues: 'The values do not differ.',
      difference: 'Difference',
      parts: 'What is fitted',
      sameParts: 'Modules, ammo, drones, implants and cargo are the same.',
      onlyA: 'Only in A',
      onlyB: 'Only in B',
      nothing: 'nothing',
      noParts: 'The parts can be compared only when both fits can be read.',
    },
  });
</script>

<script lang="ts">
  import type { compareFits } from '../../lib/bench/compare.ts';
  import type { compareParts } from '../../lib/bench/compareparts.ts';
  import { timeText } from '../../lib/clock.svelte.ts';
  import { sourceText, type Clone, type PilotChoice, type Source } from '../../lib/bench/pilot.ts';
  import { TEXTS } from '../../lib/bench/texts.ts';
  import Pilot from '../../lib/bench/ui/Pilot.svelte';

  type Side = {
    id: string;
    name: string;
    ship: string;
    mode: string | null;
    problem: string | null;
    violations: string[];
    missingSkills: string[];
    notes: { strong: string; rest: string }[];
  };
  type Data = {
    /** Empty until it is chosen. */
    a: string;
    b: string;
    choice: PilotChoice;
    /** To choose from, while one is missing. */
    fits: { id: string; name: string; ship: string }[];
    compared: {
      sides: { a: Side; b: Side };
      characters: { id: number; name: string }[];
      clones: Clone[];
      source: Source;
      hint: string | null;
      groups: ReturnType<typeof compareFits>;
      /** Null when one of the fits could not be read. */
      parts: ReturnType<typeof compareParts> | null;
    } | null;
  };
  let { data }: { data: Data } = $props();

  /** The others belong to the calculation, which the workbench loads, too. */
  const texts = {
    ...TEXTS.compare,
    ...PAGE,
  };
  const SIDES = ['a', 'b'] as const;
  /** What goes along with every link and form when it is not what counts anyway. */
  const pilot = $derived(
    Object.fromEntries(Object.entries(data.choice).filter(([name, value]) => value !== '' && !(name === 'pilot' && value === 'all5'))),
  );
  const link = (sides: { a?: string; b?: string }) => `/vergleich?${new URLSearchParams({ ...sides, ...pilot })}`;
</script>

<svelte:head>
  <title>{texts.title} – Fitsune</title>
</svelte:head>

<div class="top"><h1>{texts.title}</h1></div>

{#if data.compared}
  {const { sides, characters, clones, source, hint, groups, parts } = $derived(data.compared)}
  {const rows = $derived(groups.flatMap(({ rows }) => rows))}
  <div class="compared">
    <div class="fits">
      {#each SIDES as side (side)}
        {const fit = $derived(sides[side])}
        <section class="panel" aria-labelledby="fit-{side}">
          <h2 id="fit-{side}">{texts[side]}: {fit.name}</h2>
          <p>{fit.ship}{#if fit.mode}, {TEXTS.board.mode}: {fit.mode}{/if}</p>
          {#if fit.problem}<p><strong>{TEXTS.values.missing}</strong> {fit.problem}</p>{/if}
          {#if fit.violations.length > 0}<p><strong>{TEXTS.values.problems}:</strong> {fit.violations.join('; ')}</p>{/if}
          {#if fit.missingSkills.length > 0}
            <details>
              <summary>{TEXTS.values.missingSkills}: {fit.missingSkills.length}</summary>
              <ul>{#each fit.missingSkills as skill (skill)}<li>{skill}</li>{/each}</ul>
            </details>
          {/if}
          {#each fit.notes as { strong, rest } (strong)}<p><strong>{strong}</strong> {rest}</p>{/each}
          <p class="links">
            <a href="/fits/{fit.id}">{texts.open}</a>
            <a href={link(side === 'a' ? { b: data.b } : { a: data.a })}>{texts.other[side]}</a>
          </p>
        </section>
      {/each}
    <p class="links"><a href={link({ a: data.b, b: data.a })}>{texts.swap}</a></p>
    <!-- Another choice counts when the button is pressed. -->
    <Pilot
      {characters}
      choice={data.choice}
      {clones}
      source={null}
      {hint}
      problem={null}
      onretry={null}
      form={{ action: '/vergleich', fields: { a: data.a, b: data.b } }}
      live={false}
      onchoose={() => {}}
    />
    </div>

    {#if groups.length > 0}
      <section class="values" aria-labelledby="values">
        <div class="top">
          <h2 id="values">{texts.values}</h2>
          <p>{texts.both} {sourceText(data.choice, source, timeText)} {parts ? texts.reading : ''}</p>
          {#if parts}
            {#if rows.every(({ better }) => better === 'same')}
              <p><strong>{texts.sameValues}</strong></p>
            {:else}
              <label><input type="checkbox" id="only" /> {texts.only}</label>
            {/if}
          {/if}
        </div>
        <div class="tables">
          {#each groups as { group, title, rows } (group)}
            <table>
              <thead>
                <tr><th scope="col">{title}</th><th scope="col">{texts.a}</th><th scope="col">{texts.b}</th><th scope="col">{texts.difference}</th></tr>
              </thead>
              <tbody>
                {#each rows as { key, label, a, b, difference, better } (key)}
                  <tr class={['row', better]}>
                    <th scope="row">{label}</th>
                    <td>{a}</td>
                    <td>{b}</td>
                    <td>{difference}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {/each}
        </div>
      </section>
    {/if}

    <section class="panel parts" aria-labelledby="parts">
      <h2 id="parts">{texts.parts}</h2>
      {#if !parts}
        <p>{texts.noParts}</p>
      {:else if parts.length === 0}
        <p>{texts.sameParts}</p>
      {:else}
        {#each parts as { kind, onlyA, onlyB } (kind)}
          <h3>{texts.kinds[kind]}</h3>
          <div class="sides">
            {#each [{ title: texts.onlyA, list: onlyA }, { title: texts.onlyB, list: onlyB }] as { title, list } (title)}
              <div>
                <h4>{title}</h4>
                {#if list.length === 0}
                  <p>{texts.nothing}</p>
                {:else}
                  <ul>{#each list as { name, quantity } (name)}<li>{quantity} × {name}</li>{/each}</ul>
                {/if}
              </div>
            {/each}
          </div>
        {/each}
      {/if}
    </section>
  </div>
{:else if data.fits.length === 0}
  <p>{texts.noFits}</p>
  <p class="links"><a href="/fits">{texts.toFittings}</a></p>
{:else}
  <section class="panel" aria-labelledby="choose">
    <h2 id="choose">{texts.choose}</h2>
    <form method="get" action="/vergleich">
      {#each SIDES as side (side)}
        <label>
          {texts[side]}
          <select name={side} required>
            <option value="" selected={data[side] === ''}>{texts.pick}</option>
            {#each data.fits as { id, name, ship } (id)}<option value={id} selected={id === data[side]}>{name} ({ship})</option>{/each}
          </select>
        </label>
      {/each}
      {#each Object.entries(pilot) as [name, value] (name)}<input type="hidden" {name} {value} />{/each}
      <button>{texts.show}</button>
    </form>
  </section>
{/if}

<style>
  .compared {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px 16px;
    align-items: start;
  }

  .compared > * {
    min-width: 0;
  }

  /* The fits and the pilot beside the values. */
  @media (min-width: 1000px) {
    .compared {
      grid-template: 'fits values' auto 'parts values' 1fr / 320px minmax(0, 1fr);
    }

    .fits {
      grid-area: fits;
    }

    .values {
      grid-area: values;
    }

    .parts {
      grid-area: parts;
    }
  }

  .panel {
    margin-bottom: 8px;
    padding: 8px 12px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  h2,
  h4,
  p {
    margin: 0 0 4px;
  }

  h3 {
    color: var(--lamp);
  }

  h4 {
    margin-bottom: 2px;
    font-size: 16px;
  }

  summary {
    padding: 10px 0;
    font-weight: 600;
    cursor: pointer;
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 0 20px;
    margin: 0;
  }

  .sides {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 16px;
  }

  ul {
    margin: 0 0 8px;
    padding-left: 20px;
  }

  form {
    display: grid;
    gap: 12px;
    justify-items: start;
  }

  form label {
    width: min(100%, 520px);
    font-weight: 600;
  }

  select {
    display: block;
    width: 100%;
    background: var(--wall);
  }

  .values {
    margin: 0 0 10px;
  }

  .top > label {
    width: fit-content;
    font-weight: 600;
  }

  .tables {
    columns: 440px;
    column-gap: 20px;
  }

  table {
    width: 100%;
    margin-bottom: 10px;
    break-inside: avoid;
    table-layout: fixed;
    border-collapse: collapse;
  }

  thead th {
    background: var(--floor);
  }

  thead th:first-child {
    font-size: 17px;
    color: var(--lamp);
  }

  th,
  td {
    padding: 3px 8px;
    font-size: 15px;
    text-align: end;
    vertical-align: baseline;
    border-bottom: 1px solid #ffffff2e;
  }

  td {
    font-variant-numeric: tabular-nums;
  }

  tr > th:first-child {
    width: 34%;
    text-align: start;
  }

  .row th {
    font-weight: 400;
  }

  /* Besides the word. */
  :is(.a, .b, .neither) td:last-child {
    font-weight: 700;
  }

  .b td:last-child {
    color: #8fe0cf;
  }

  .a td:last-child {
    color: #ffb59f;
  }

  .values:has(#only:checked) :is(.same, table:not(:has(.a, .b, .neither))) {
    display: none;
  }

  @media (max-width: 560px) {
    .sides {
      grid-template-columns: minmax(0, 1fr);
    }

    th,
    td {
      padding: 4px;
      font-size: 14px;
    }

    tr > th:first-child {
      width: 25%;
    }

    /* The heading of this column is the longest word. */
    tr > th:last-child:not(:first-child) {
      width: 28%;
    }
  }
</style>
