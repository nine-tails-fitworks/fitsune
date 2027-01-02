<!-- Which boosts there are, which of them count, and what they change. -->
<script lang="ts">
  import type { Sde } from '@eveshipfit/sde-loader';
  import { number } from '../../bench/format.ts';
  import type { FleetShip } from '../fleet.ts';
  import { boostText, FLEET_TEXTS } from '../texts.ts';
  import { leftOut, nameOf, profilesOf, type Result } from '../view.ts';

  let { result, sde }: { result: Result; sde: Sde } = $props();

  const texts = FLEET_TEXTS.boosts;
  const id = $props.id();
  const without = $derived(leftOut(result));
  const name = (ship: number) => nameOf(result.rows[ship]!);
  const VALUES: { of: (stats: FleetShip['stats']) => number; unit: string }[] = [
    { of: ({ ehp }) => ehp, unit: 'EHP' },
    { of: ({ speed }) => speed, unit: 'm/s' },
    { of: ({ remote }) => remote.shield + remote.armor + remote.hull, unit: texts.repair },
  ];
  const changes = $derived(
    result.five.ships.flatMap((one, ship) => {
      if (!one) return [];
      const changed = VALUES.flatMap(({ of, unit }) => {
        const [before, after] = [number(of(one.plain)), number(of(one.stats))];
        return before === after ? [] : [{ unit, before, after }];
      });
      return changed.length > 0 ? [{ ship, changed }] : [];
    }),
  );
</script>

<section aria-labelledby="{id}-title">
  <h2 id="{id}-title">{texts.title}</h2>
  {#if result.five.boosts.length === 0}
    <p>{texts.none}</p>
  {:else}
    <ul>
      {#each result.five.boosts as boost, i (i)}
        <li class={{ lost: boost.lostTo !== null }}>
          <b>{boostText(boost)}</b>
          <span>{name(boost.from)}, {sde.type(boost.typeId)?.name ?? texts.type(boost.typeId)}, {texts.radius(boost.radius)}</span>
          <span>
            {boost.lostTo === null ? texts.counts : texts.lost(name(boost.lostTo))}{#if boost.lostTo === null && result.rows[boost.from]!.count > 1}. {texts.several(result.rows[boost.from]!.count)}{/if}
          </span>
        </li>
      {/each}
    </ul>
    <h3>{texts.difference(profilesOf(result).five)}</h3>
    {#if changes.length === 0}
      <p>{texts.same}</p>
    {:else}
      <dl>
        {#each changes as { ship, changed } (ship)}
          <div>
            <dt>{name(ship)}</dt>
            {#each changed as { unit, before, after } (unit)}<dd>{texts.without} {before}, {texts.with} {after} {unit}</dd>{/each}
          </div>
        {/each}
      </dl>
    {/if}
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
    margin: 0;
  }

  ul {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    padding: 4px 10px;
    font-size: 15px;
    line-height: 1.25;
    background: var(--wall);
    border-left: 5px solid var(--lamp);
    border-radius: calc(6px * var(--round));
  }

  .lost {
    border-left-color: var(--outline);
  }

  li b {
    font-size: 16px;
  }

  dl {
    display: grid;
    gap: 4px;
    margin: 0;
    line-height: 1.25;
  }

  dt {
    font-weight: 600;
  }

  dd {
    margin: 0;
    font-size: 15px;
  }
</style>
