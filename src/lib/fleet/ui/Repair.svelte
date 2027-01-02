<!-- What the logistics ships do for each ship, and how far they reach. -->
<script lang="ts">
  import { number } from '../../bench/format.ts';
  import Heads from '../../table/Heads.svelte';
  import { arrange, type Asked, type Column } from '../../table/rows.ts';
  import { fades, type FleetShip } from '../fleet.ts';
  import { ABOUT_REPAIR, hintsOfBoth } from '../hints.ts';
  import { repairRange } from '../ranges.ts';
  import { FLEET_TEXTS, km } from '../texts.ts';
  import { leftOut, nameOf, profilesOf, type Result } from '../view.ts';

  let { result }: { result: Result } = $props();

  const texts = FLEET_TEXTS.repair;
  const id = $props.id();
  const titles = $derived(profilesOf(result));
  const without = $derived(leftOut(result));
  const notes = $derived(
    hintsOfBoth(result.four, result.five, result.ships).flatMap(({ kind, ships, onlyFour }) =>
      (ABOUT_REPAIR as readonly string[]).includes(kind) && !onlyFour ? [FLEET_TEXTS.hints[kind](ships.map((ship) => nameOf(result.rows[ship]!)), [])] : [],
    ),
  );
  const any = $derived(result.five.repairModules.subcapital + result.five.repairModules.capital > 0);
  const ships = $derived(result.rows.flatMap((row, i) => (result.five.ships[i] ? [{ row, cells: [result.four.ships[i], result.five.ships[i]] }] : [])));
  type Line = (typeof ships)[number];
  let asked = $state.raw<Asked>({ by: null, turned: false, filters: {} });
  const repairOf = (cell: Line['cells'][number]) => (cell && !fades(cell.repair) ? cell.repair.effective : null);
  const columns = $derived<Column<Line>[]>([
    { key: 'ship', title: texts.ship, of: ({ row }) => nameOf(row) },
    { key: 'four', title: titles.four, of: ({ cells }) => repairOf(cells[0]) },
    { key: 'five', title: titles.five, of: ({ cells }) => repairOf(cells[1]) },
  ]);
  const shown = $derived(arrange(ships, columns, asked));
  /** The one that gets the least, but gets something. */
  const least = $derived(
    ships
      .map(({ row, cells }) => ({ row, repair: cells[1]!.repair }))
      .filter(({ repair }) => repair.effective >= 0.5 && !fades(repair))
      .sort((a, b) => a.repair.effective - b.repair.effective)[0],
  );
  const logis = $derived(
    result.rows.flatMap((row, i) => {
      const one: FleetShip | null | undefined = result.five.ships[i];
      const { shield, armor, hull } = one?.stats.remote ?? { shield: 0, armor: 0, hull: 0 };
      return one && shield + armor + hull > 0 ? [{ row, ranges: repairRange(one.calc) }] : [];
    }),
  );
</script>

<section aria-labelledby="{id}-title">
  <h2 id="{id}-title">{texts.title}</h2>
  {#if !any}
    <p>{texts.none}</p>
  {:else}
    {#if least}<p><strong>{texts.plain(nameOf(least.row), number(least.repair.effective), titles.five)}</strong></p>{/if}
    {#each notes as note (note)}<p>{note}</p>{/each}
    <table>
      <Heads {columns} rows={ships} left={shown.length} bind:asked />
      <tbody>
        {#each shown as { row, cells } (row.key)}
          <tr>
            <th scope="row">{nameOf(row)} <small>{texts.layers[cells[1]!.repair.layer]}</small></th>
            {#each cells as cell, i (i)}
              <td>
                {#if !cell}–{:else if fades(cell.repair)}{texts.less}{:else}<b>{texts.effective(number(cell.repair.effective))}</b><small>{texts.raw(number(cell.repair.raw))}</small>{/if}
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
    <p>{texts.note}</p>
    <h3>{texts.ranges(titles.five)}</h3>
    <ul>
      {#each logis as { row, ranges } (row.key)}
        <li>{nameOf(row)}: {ranges.length === 0 ? texts.drones : ranges.map(({ full, half }) => texts.range(km(full), km(half))).join('; ')}</li>
      {/each}
    </ul>
    <p>{texts.estimate}</p>
  {/if}
  {#if without.length > 0}<p><strong>{FLEET_TEXTS.without(without)}</strong></p>{/if}
</section>

<style>
  section {
    padding: 8px 12px 10px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  p {
    margin: 6px 0 0;
    font-size: 15px;
    line-height: 1.25;
  }

  h2 + p {
    margin: 0 0 6px;
    font-size: 16px;
  }

  table {
    width: 100%;
    font-variant-numeric: tabular-nums;
    line-height: 1.2;
    border-collapse: collapse;
  }

  th {
    font-weight: 600;
    text-align: start;
  }

  td {
    padding-left: 10px;
    text-align: end;
  }

  table > :global(thead th:not(:first-child) > div) {
    justify-content: flex-end;
  }

  table > :global(thead) {
    border-bottom: 1px solid #ffffff2e;
  }

  td,
  th {
    padding-block: 3px;
  }

  tr {
    border-bottom: 1px solid #ffffff2e;
  }

  small {
    display: block;
    font-size: 14px;
    font-weight: 400;
  }

  ul {
    margin: 0;
    padding-left: 20px;
  }
</style>
