<!-- What is bought at one place, and what it costs there. -->
<script module lang="ts">
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: { part: 'Teil', pieces: 'Stück' },
    en: { part: 'Part', pieces: 'Quantity' },
  });
</script>

<script lang="ts">
  import { isk, number } from '../bench/format.ts';
  import Heads from '../table/Heads.svelte';
  import { UNNAMED } from './type-names.ts';
  import { arrange, type Asked, type Column } from '../table/rows.ts';

  type Item = { type: number; quantity: number; total: number };
  let { items, names }: { items: Item[]; names: Map<number, string> } = $props();
  let asked = $state.raw<Asked>({ by: null, turned: false, filters: {} });

  const nameOf = ({ type }: Item) => names.get(type) ?? UNNAMED.type(type);
  const columns: Column<Item>[] = [
    { key: 'name', title: TEXTS.part, of: nameOf },
    { key: 'quantity', title: TEXTS.pieces, of: ({ quantity }) => quantity },
    { key: 'total', title: 'ISK', of: ({ total }) => total, round: (total) => Number(total.toFixed(total < 999.995 ? 2 : 0)) },
  ];
  const shown = $derived(arrange(items, columns, asked));
</script>

<table>
  <Heads {columns} rows={items} left={shown.length} bind:asked />
  <tbody>
    {#each shown as item (item.type)}
      <tr><th scope="row">{nameOf(item)}</th><td>{number(item.quantity)}</td><td>{isk(item.total)}</td></tr>
    {/each}
  </tbody>
</table>

<style>
  table {
    width: 100%;
    font-size: 15px;
    line-height: 1.5;
    border-collapse: collapse;
  }

  th {
    font-weight: 400;
    text-align: start;
  }

  td {
    padding-left: 12px;
    font-variant-numeric: tabular-nums;
    text-align: end;
    white-space: nowrap;
  }

  table > :global(thead) {
    font-weight: 600;
    border-bottom: 1px solid #ffffff2e;
  }

  table > :global(thead th:not(:first-child) > div) {
    justify-content: flex-end;
  }
</style>
