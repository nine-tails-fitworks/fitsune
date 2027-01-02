<!-- Who can fly one fit of a doctrine: a row for each character that shares it. -->
<script module lang="ts">
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: { name: 'Charakter', fly: 'Fliegen', ready: 'Bereit', week: 'Woche ab' },
    en: { name: 'Character', fly: 'Can fly', ready: 'Ready', week: 'Week of' },
  });
</script>

<script lang="ts">
  import Heads from '../table/Heads.svelte';
  import { arrange, type Asked, type Column } from '../table/rows.ts';
  import { ANSWER_TEXTS, dayText, type Answers } from './answers.ts';

  type Row = { name: string; answers: Answers | undefined };
  let { rows, label, week }: { rows: Row[]; /** The fit. */ label: string; /** Said elsewhere when all data is from one. */ week: Date | null } = $props();

  let asked = $state.raw<Asked>({ by: null, turned: false, filters: {} });
  const columns = $derived<Column<Row>[]>([
    { key: 'name', title: TEXTS.name, of: ({ name }) => name },
    { key: 'fly', title: TEXTS.fly, of: ({ answers }) => (answers ? ANSWER_TEXTS.answers[answers.fly] : null) },
    { key: 'ready', title: TEXTS.ready, of: ({ answers }) => (answers ? ANSWER_TEXTS.answers[answers.ready] : null) },
    ...(week || !rows.some(({ answers }) => answers?.at) ? [] : [{ key: 'week', title: TEXTS.week, of: ({ answers }: Row) => answers?.at?.getTime() ?? null, shown: ({ answers }: Row) => (answers?.at ? dayText(answers.at) : '') }]),
  ]);
  const shown = $derived(arrange(rows, columns, asked));
</script>

<table aria-label={label}>
  <Heads {columns} {rows} left={shown.length} bind:asked />
  <tbody>
    {#each shown as row, i (i)}
      <tr>
        <th scope="row" title={row.name}>{row.name}</th>
        {#each columns.slice(1) as { key, of, shown } (key)}
          <td class={{ yes: key === 'fly' && row.answers?.fly === 'yes' }}>{#if key === 'ready' && row.answers?.ready === 'not_shared'}<!-- Explained below the list, and too long for one line. --><span title={ANSWER_TEXTS.answers.not_shared}><span aria-hidden="true">–</span><span class="hidden">{ANSWER_TEXTS.answers.not_shared}</span></span>{:else}{(shown ?? of)(row) || '–'}{/if}</td>
        {/each}
      </tr>
    {/each}
  </tbody>
</table>

<style>
  table {
    /* The heads mark the sorted column with it, and on this light card it cannot be read. */
    --lamp: currentcolor;

    width: 100%;
    margin-bottom: 8px;
    /* So that a long name is cut and does not widen the table. */
    table-layout: fixed;
    border-collapse: collapse;
  }

  th,
  td {
    padding: 4px 4px 4px 0;
    font-size: 15px;
    text-align: start;
  }

  /* The name gets what the two short ones leave. */
  table :global(thead th:not(:first-child)) {
    width: 74px;
  }

  @media (min-width: 700px) {
    table :global(thead th:not(:first-child)) {
      width: 90px;
    }
  }

  tbody th {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  tr {
    border-top: 1px solid var(--paper-line);
  }

  .yes {
    font-weight: 600;
  }
</style>
