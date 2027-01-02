<!-- The sums and ranges of the fleet, with both skill profiles side by side. -->
<script lang="ts">
  import { number, withMinus } from '../../bench/format.ts';
  import { roles, type Fleet, type Span } from '../fleet.ts';
  import { ABOUT_REPAIR, hintsOfBoth } from '../hints.ts';
  import { isRole, ROLES } from '../roles.ts';
  import { FLEET_TEXTS } from '../texts.ts';
  import { leftOut, nameOf, profilesOf, type Result } from '../view.ts';

  let {
    result,
    incoming = $bindable(),
    groupOf,
  }: { result: Result; incoming: keyof typeof FLEET_TEXTS.values.profiles; groupOf: (typeId: number) => number | undefined } = $props();

  const texts = FLEET_TEXTS.values;
  const id = $props.id();
  const names = (ships: number[]) => ships.map((ship) => nameOf(result.rows[ship]!));
  const without = $derived(leftOut(result));
  const profiles = $derived([result.four, result.five]);

  type Cell = { value: string; ship?: string };
  type Line = { label: string; cells: Cell[]; part?: true };
  const line = (label: string, cell: (fleet: Fleet) => Cell): Line => ({ label, cells: profiles.map(cell) });
  const spans = (labels: Partial<Record<'min' | 'median' | 'max', string>>, of: 'ehp' | 'speed' | 'align' | 'warp', unit: string, digits: number): Line[] =>
    Object.entries(labels).map(([which, label]) =>
      line(label, (fleet) => {
        const span: Span = fleet[of];
        const ship = which === 'min' ? span.minShip : which === 'max' ? span.maxShip : -1;
        return { value: `${number(span[which as 'min'], digits)} ${unit}`, ...(ship >= 0 && { ship: nameOf(result.rows[ship]!) }) };
      }),
    );
  const lines = $derived.by<Line[]>(() => {
    const [four, five] = profiles.map((fleet) => roles(fleet, result.ships));
    return [
      line(texts.dps, ({ dps }) => ({ value: `${number(dps)} DPS` })),
      line(texts.volley, ({ volley }) => ({ value: `${number(volley)} HP` })),
      ...(five!.length < 2 ? [] : five!).map(({ role, count }, i): Line => ({
        label: texts.ofRole(isRole(role) ? ROLES[role] : role, count),
        cells: [four![i]!, five![i]!].map(({ dps, volley }) => ({ value: `${number(dps)} DPS`, ship: `Alpha ${number(volley)} HP` })),
        part: true,
      })),
      ...spans(texts.ehp, 'ehp', 'EHP', 0),
      ...spans(texts.speed, 'speed', 'm/s', 0),
      ...spans(texts.align, 'align', 's', 1),
      ...spans(texts.warp, 'warp', 'AU/s', 2),
    ];
  });
  const noVolley = $derived(result.five.ships.flatMap((one, i) => (one && one.stats.dps.untyped > 0.05 ? [i] : [])));
  const titles = $derived(profilesOf(result));
  const hints = $derived(
    hintsOfBoth(result.four, result.five, result.ships, groupOf)
      .filter(({ kind }) => !(ABOUT_REPAIR as readonly string[]).includes(kind))
      .map(({ kind, ships, onlyFour }) => {
        const others = result.rows.flatMap((_, i) => (result.five.ships[i] && !ships.includes(i) ? [i] : []));
        return { key: `${kind} ${onlyFour}`, text: (onlyFour ? texts.only(titles.four) : '') + FLEET_TEXTS.hints[kind](names(ships), names(others)) };
      }),
  );
</script>

<section aria-labelledby="{id}-title">
  <div class="top">
    <h2 id="{id}-title">{texts.title}</h2>
    <label>
      {texts.incoming}
      <select bind:value={incoming}>
        {#each Object.entries(texts.profiles) as [key, name] (key)}<option value={key}>{name}</option>{/each}
      </select>
    </label>
  </div>
  {#if without.length > 0}<p class="without"><strong>{FLEET_TEXTS.without(without)}</strong></p>{/if}
  <table>
    <thead>
      <tr><th scope="col">{texts.value}</th><th scope="col">{titles.four}</th><th scope="col">{titles.five}</th></tr>
    </thead>
    <tbody>
      {#each lines as { label, cells, part } (label)}
        <tr class={{ part }}>
          <th scope="row">{label}</th>
          {#each cells as { value, ship }, i (i)}<td><b>{withMinus(value)}</b>{#if ship}<small>{ship}</small>{/if}</td>{/each}
        </tr>
      {/each}
    </tbody>
  </table>
  <p>{texts.paper}</p>
  {#if noVolley.length > 0}<p><strong>{texts.noVolley(names(noVolley))}</strong></p>{/if}
  {#if hints.length > 0}
    <h3>{texts.hints}</h3>
    <ul>{#each hints as { key, text } (key)}<li>{text}</li>{/each}</ul>
  {/if}
</section>

<style>
  section {
    padding: 8px 12px 10px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .top {
    justify-content: space-between;
    margin: 0 0 4px;
  }

  label {
    display: flex;
    flex-wrap: wrap;
    gap: 0 8px;
    align-items: center;
    font-weight: 600;
  }

  select {
    background: var(--wall);
  }

  table {
    width: 100%;
    font-variant-numeric: tabular-nums;
    border-collapse: collapse;
  }

  /* Its longest word sets the width of the column. */
  th {
    overflow-wrap: break-word;
    font-weight: 600;
    text-align: start;
  }

  td,
  thead th:not(:first-child) {
    padding-left: 10px;
    text-align: end;
  }

  tr {
    line-height: 1.2;
    border-bottom: 1px solid #ffffff2e;
  }

  td,
  th {
    padding-block: 2px;
  }

  td b {
    font: 700 19px / 1.15 var(--numbers);
    white-space: nowrap;
  }

  td small {
    display: block;
    font-size: 14px;
  }

  .part th {
    padding-left: 14px;
    font-weight: 400;
  }

  .part b {
    font-size: 17px;
    font-weight: 600;
  }

  p {
    margin: 6px 0 0;
    font-size: 15px;
    line-height: 1.25;
  }

  .without {
    margin: 0 0 4px;
  }

  .without strong {
    padding: 0 6px;
    color: var(--ink);
    background: var(--coral);
    border-radius: calc(4px * var(--round));
  }

  ul {
    margin: 0;
    padding-left: 20px;
    line-height: 1.3;
  }

  /* Side by side where there is room, so that the ship stands beside its number. */
  @media (min-width: 1500px) {
    td small {
      display: inline;
      margin-left: 6px;
    }
  }
</style>
