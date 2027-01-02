<!-- The proposals side by side, and what so many of each cost. -->
<script module lang="ts">
  import { texts } from '../../i18n.ts';

  const TEXTS = texts({
    de: {
      ship: 'Schiff', speed: 'Tempo', align: 'Align-Zeit', reach: 'Reichweite', each: 'Stückpreis', all: (count: number) => `Preis für ${count}`,
      title: 'Vergleich', ships: 'Schiffe je Fit', calculate: 'Rechnen',
    },
    en: {
      ship: 'Ship', speed: 'Speed', align: 'Align time', reach: 'Range', each: 'Price each', all: (count) => `Price for ${count}`,
      title: 'Comparison', ships: 'Ships per fit', calculate: 'Calculate',
    },
  });
</script>

<script lang="ts">
  import { number } from '../../bench/format.ts';
  import Heads from '../../table/Heads.svelte';
  import { arrange, type Asked, type Column } from '../../table/rows.ts';
  import { wholePrice, type ShownCard } from '../card.ts';
  import { ADVISOR_TEXTS } from '../texts.ts';

  let { cards, count, most, place }: { cards: ShownCard[]; count: number; most: number; /** Where the prices are from. */ place: string } = $props();
  const rows = $derived(cards.flatMap(({ ref, name, now }) => (now ? { ref, name, now } : [])));
  type Line = (typeof rows)[number];
  let asked = $state.raw<Asked>({ by: null, turned: false, filters: {} });
  const columns = $derived<Column<Line>[]>([
    { key: 'ship', title: TEXTS.ship, of: ({ name }) => name },
    { key: 'tank', title: 'Tank', of: ({ now }) => ADVISOR_TEXTS.tanks[now.tank] },
    { key: 'speed', title: TEXTS.speed, of: ({ now }) => now.speed },
    { key: 'align', title: TEXTS.align, of: ({ now }) => now.align, low: true },
    { key: 'reach', title: TEXTS.reach, of: ({ now }) => now.reach },
    { key: 'dps', title: 'DPS', of: ({ now }) => now.dps },
    { key: 'price', title: TEXTS.each, of: ({ now }) => wholePrice(now.price), low: true },
    { key: 'all', title: TEXTS.all(count), of: ({ now }) => wholePrice(now.priceOfAll), low: true },
  ]);
  const titles = $derived(columns.slice(1).map(({ title }) => title));
  const shown = $derived(arrange(rows, columns, asked));
  /** Why the price for all of them is not the whole one. */
  const whyOfAll = ({ priceOfAll: all, enough }: NonNullable<ShownCard['now']>) =>
    all.loading || !enough ? ADVISOR_TEXTS.lacks(all) : ADVISOR_TEXTS.enough(enough, count, place, all.unknown === 0);
</script>

<section aria-labelledby="compare">
  <div class="top">
    <h2 id="compare">{TEXTS.title}</h2>
    <form>
      <label>{TEXTS.ships} <input type="number" name="anzahl" min="1" max={most} value={count} required /></label>
      <button>{TEXTS.calculate}</button>
    </form>
  </div>
  <table>
    <Heads {columns} {rows} left={shown.length} bind:asked />
    <tbody>
      {#each shown as { ref, name, now } (ref)}
        {const values = $derived([
          ADVISOR_TEXTS.tanks[now.tank], `${number(now.speed)} m/s`, `${number(now.align, 1)} s`, ADVISOR_TEXTS.range(now.reach), number(now.dps),
        ])}
        <tr>
          <th scope="row">{name}</th>
          {#each values as value, i (i)}<td><span class="label">{titles[i]}</span> {value}</td>{/each}
          {#each [[ADVISOR_TEXTS.price(now.price), ADVISOR_TEXTS.lacks(now.price)], [ADVISOR_TEXTS.price(now.priceOfAll), whyOfAll(now)]] as [text, why], i (i)}
            <td class={{ wide: i === 1 }}><span class="label">{titles[values.length + i]}</span> {text}{#if why}<small>{why}</small>{/if}</td>
          {/each}
        </tr>
      {/each}
    </tbody>
  </table>
</section>

<style>
  section {
    padding: 6px 12px 10px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .top {
    justify-content: space-between;
  }

  form,
  label {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  input {
    width: 84px;
    background: var(--wall);
  }

  table {
    width: 100%;
    font-variant-numeric: tabular-nums;
    border-collapse: collapse;
  }

  th {
    font-weight: 600;
    line-height: 1.2;
    text-align: start;
  }

  td {
    font: 600 18px / 1.2 var(--numbers);
  }

  small {
    display: block;
    font: 400 14px / 1.2 var(--text);
  }

  tr {
    border-bottom: 1px solid #ffffff2e;
  }

  @media (max-width: 899.98px) {
    /* Each value has its name beside it. */
    table > :global(thead) {
      display: none;
    }

    table,
    tbody {
      display: block;
    }

    tr {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
      gap: 4px 10px;
      padding: 6px 0;
    }

    tbody th {
      grid-column: 1 / -1;
    }

    .wide {
      grid-column: span 2;
    }

    .label {
      display: block;
      font: 400 13px / 1.2 var(--text);
    }
  }

  @media (min-width: 900px) {
    .label {
      display: none;
    }

    td,
    th {
      padding: 2px 8px 2px 0;
    }

    .wide {
      width: 230px;
    }

    td {
      text-align: end;
    }

    table > :global(thead) {
      border-bottom: 1px solid #ffffff2e;
    }

    table > :global(thead th) {
      padding: 0 8px 0 0;
    }

    table > :global(thead th:not(:first-child) > div) {
      justify-content: flex-end;
    }
  }

  /* The reason fits into one line, so that six ships stay in sight. */
  @media (min-width: 1500px) {
    .wide {
      width: 40%;
    }
  }
</style>
