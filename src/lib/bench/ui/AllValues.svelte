<!-- What is wrong with the fit, and all values that are neither in the bar nor on the board. -->
<script lang="ts">
  import { ATTR, FITTING_ATTR } from '../../sim/attributes.ts';
  import { strongestRepair, type Damage, type FitStats, type Repair } from '../../sim/stats.ts';
  import { number, percent } from '../format.ts';
  import { remember, remembered } from '../remember.ts';
  import type { Sheet } from '../sheet.ts';
  import { capacitorText, DAMAGE, damageText, TEXTS, volleyText } from '../texts.ts';
  import type { Explain } from './explain.ts';
  import Value from './Value.svelte';

  let { sheet, stats, explain, plan = [] }: { sheet: Sheet; stats: FitStats; explain: Explain | null; /** What the pilot has to train, for the game. */ plan?: string[] } = $props();

  /** Without attributes there is nothing to explain. */
  type Row = [label: string, value: string, of: number[]];
  type Icon = keyof typeof ICONS;
  /** `brief` is what a folded group shows. */
  type Group = { key: string; title: string; brief: [icon: Icon, name: string, value: string][]; rows: Row[] };
  const ICONS = {
    battery: 'M2 6h14v8H2zM16 8.5h2v3h-2M5 8.5v3M8 8.5v3',
    damage: 'M10 2v4M10 14v4M2 10h4M14 10h4M10 5.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9z',
    alpha: 'M10 2l2 5 5-2-2 5 3 3-5 .5L12 18l-3-4-5 2 1.5-5L2 8l5-.5z',
    shield: 'M10 2l6 2v5c0 4-2.5 7-6 9-3.5-2-6-5-6-9V4z',
    armor: 'M3 4h14v4H3zM3 8h14v4H3zM3 12h14v4H3zM8 4v4M13 8v4M8 12v4',
    hull: 'M2 12h16l-3 5H5zM6 12V6h6l3 6M9 6V3',
    repair: 'M12 3a4 4 0 0 0-1 5L3 16l2 2 7-8a4 4 0 0 0 5-5l-3 2-2-2z',
    range: 'M3 10h14M3 10l3-3M3 10l3 3M17 10l-3-3M17 10l-3 3',
    lock: 'M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4M10 9v2M9 10h2',
    speed: 'M4 5l5 5-5 5M10 5l5 5-5 5',
    align: 'M10 3a7 7 0 1 0 0 14 7 7 0 1 0 0-14zM10 6v4l3 2',
    warp: 'M2 6h9M5 10h13M2 14h9M14 6l4 4-4 4',
    drone: 'M10 8.5v3M8 7h4v6H8zM8 8L4 5M12 8l4-3M8 12l-4 3M12 12l4 3',
    mining: 'M10 2l6 6-6 10L4 8zM4 8h12',
  };
  const texts = TEXTS.values;
  const { groups: titles, rows } = texts;
  const types = Object.keys(DAMAGE) as (keyof Damage)[];

  let opened = $state<string[]>([]);
  // The server does not know what this browser remembers.
  $effect(() => {
    opened = (remembered('values') ?? '').split(' ');
  });
  function fold(key: string) {
    opened = opened.includes(key) ? opened.filter((one) => one !== key) : [...opened, key];
    remember('values', opened.join(' ').trim());
  }

  const REPAIR = {
    shieldPassive: { label: rows.shieldPassive, icon: 'shield', of: ATTR.passiveShieldEffectiveRechargeRate },
    shieldBoost: { label: rows.shieldBoost, icon: 'shield', of: ATTR.shieldEffectiveBoostRate },
    armor: { label: rows.armor, icon: 'armor', of: ATTR.armorEffectiveRepairRate },
    hull: { label: rows.hull, icon: 'hull', of: ATTR.hullEffectiveRepairRate },
  } as const;

  const groups = $derived.by((): Group[] => {
    const { dps, volley, repair, capacitor, targeting, drones, remote, mining } = stats;
    const rate = ({ effective, raw }: Repair) => `${number(effective, 1)} EHP/s (${number(raw, 1)} HP/s)`;
    const byType = (all: Damage, digits: number, unit: string) => (types.some((type) => all[type] > 0) ? `${damageText(all, digits)}\u00a0${unit}` : '–');
    const strongest = strongestRepair(stats);
    const untold = sheet.withoutVolley.length > 0;
    const dronesOf = texts.dronesOf(drones.active, drones.most);
    const forOthers = (['shield', 'armor', 'hull'] as const).flatMap((layer): Row[] => (remote[layer] > 0 ? [[rows.remote[layer], `${number(remote[layer], 1)} HP/s`, []]] : []));
    return [
      {
        key: 'capacitor', title: titles.capacitor,
        brief: [['battery', rows.stability, capacitorText(capacitor)]],
        rows: [
          [rows.stability, capacitorText(capacitor), [ATTR.capacitorPeakDelta, ATTR.capacitorCapacity, ATTR.rechargeRate]],
          [rows.capacity, `${number(capacitor.capacity)} GJ`, [ATTR.capacitorCapacity]],
          // At the charge where it loads fastest.
          [rows.peakDelta, `${number(capacitor.peakDelta, 1)} GJ/s (${percent(capacitor.peakShare, 1)})`, [ATTR.capacitorPeakDelta]],
        ],
      },
      {
        key: 'damage', title: titles.damage,
        brief: [['damage', rows.dps, `${number(dps.total, 1)} DPS`], ['alpha', rows.volley, volleyText(stats, untold)]],
        rows: [
          [rows.dps, `${number(dps.total, 1)} DPS`, [ATTR.dps]],
          [rows.withReload, `${number(dps.withReload, 1)} DPS`, [ATTR.dpsWithReload]],
          [rows.drones, `${number(dps.drones, 1)} DPS`, [ATTR.droneDps]],
          [rows.dpsByType, byType(dps.byType, 1, 'DPS') + (dps.untyped > 0 ? `, ${rows.untyped} ${number(dps.untyped, 1)} DPS` : ''), []],
          [rows.volley, volleyText(stats, untold), []],
          [rows.volleyByType, untold && volley.total === 0 ? volleyText(stats, true) : byType(volley.byType, 0, 'HP'), []],
        ],
      },
      {
        key: 'resist', title: titles.resist,
        brief: layers.map(({ icon, name, layer }) => [icon, texts.mixed(name), layer.ehp > 0 ? percent(1 - layer.hp / layer.ehp) : '–']),
        rows: [],
      },
      {
        key: 'repair', title: titles.repair,
        brief: [[REPAIR[strongest].icon, REPAIR[strongest].label, `${number(repair[strongest].effective, 1)} EHP/s`], ...(forOthers.length > 0 ? [['repair', forOthers[0]![0], forOthers[0]![1]] satisfies Group['brief'][number]] : [])],
        rows: [...(Object.keys(REPAIR) as (keyof typeof REPAIR)[]).map((kind): Row => [REPAIR[kind].label, rate(repair[kind]), [REPAIR[kind].of]]), ...forOthers],
      },
      {
        key: 'targeting', title: titles.targeting,
        brief: [['range', rows.range, `${number(targeting.range / 1000, 1)} km`], ['lock', rows.scanResolution, `${number(targeting.scanResolution)} mm`]],
        rows: [
          [rows.range, `${number(targeting.range / 1000, 1)} km`, [ATTR.maxTargetRange]],
          [rows.scanResolution, `${number(targeting.scanResolution)} mm`, [ATTR.scanResolution]],
          [rows.sensorStrength, texts.points(number(targeting.sensorStrength, 1)), [ATTR.sensorStrength]],
          [rows.maxTargets, number(targeting.maxTargets), [ATTR.maxTargets]],
          [rows.signature, `${number(stats.signature)} m`, [ATTR.signatureRadius]],
        ],
      },
      {
        key: 'movement', title: titles.movement,
        brief: [['speed', rows.speed, `${number(stats.speed)} m/s`], ['align', rows.alignTime, `${number(stats.alignTime, 1)} s`]],
        rows: [
          [rows.speed, `${number(stats.speed)} m/s`, [ATTR.maxVelocity]],
          [rows.alignTime, `${number(stats.alignTime, 1)} s`, [ATTR.alignTime]],
          [rows.warpSpeed, `${number(stats.warpSpeed, 2)} AU/s`, [FITTING_ATTR.warpSpeedMultiplier]],
          [rows.mass, `${number(stats.mass / 1000)} t`, [FITTING_ATTR.mass]],
          [rows.inertia, number(stats.inertia, 3), [FITTING_ATTR.agility]],
        ],
      },
      ...(drones.active > 0 || stats.resources.droneBay.total > 0
        ? [{
            key: 'drones', title: titles.drones,
            brief: [['drone', rows.dronesActive, dronesOf], ['range', rows.droneRange, `${number(drones.range / 1000, 1)} km`]],
            rows: [[rows.dronesActive, dronesOf, []], [rows.droneRange, `${number(drones.range / 1000, 1)} km`, []], [rows.drones, `${number(dps.drones, 1)} DPS`, [ATTR.droneDps]]],
          } satisfies Group]
        : []),
      ...(mining > 0
        ? [{
            key: 'mining', title: titles.mining,
            brief: [['mining', rows.mining, `${number(mining, 1)} m³/s`]],
            rows: [[rows.mining, `${number(mining, 1)} m³/s`, []], [rows.miningHour, `${number(mining * 3600)} m³/h`, []]],
          } satisfies Group]
        : []),
    ];
  });
  const layers = $derived(
    [
      { icon: 'shield', name: TEXTS.target.layers.shield, layer: stats.shield, hp: ATTR.shieldCapacity, ehp: ATTR.shieldEhp,
        resist: { em: ATTR.shieldEmDamageResonance, thermal: ATTR.shieldThermalDamageResonance, kinetic: ATTR.shieldKineticDamageResonance, explosive: ATTR.shieldExplosiveDamageResonance } },
      { icon: 'armor', name: TEXTS.target.layers.armor, layer: stats.armor, hp: ATTR.armorHP, ehp: ATTR.armorEhp,
        resist: { em: ATTR.armorEmDamageResonance, thermal: ATTR.armorThermalDamageResonance, kinetic: ATTR.armorKineticDamageResonance, explosive: ATTR.armorExplosiveDamageResonance } },
      { icon: 'hull', name: TEXTS.target.layers.hull, layer: stats.hull, hp: ATTR.hp, ehp: ATTR.hullEhp,
        resist: { em: ATTR.emDamageResonance, thermal: ATTR.thermalDamageResonance, kinetic: ATTR.kineticDamageResonance, explosive: ATTR.explosiveDamageResonance } },
    ] as const,
  );
</script>

{#snippet note({ strong, rest }: { strong: string; rest: string })}
  <p class="note"><strong>{strong}</strong> {rest}</p>
{/snippet}

{#each sheet.notes as { of, text } (text)}{@render note({ strong: `${texts.noteOf[of]}:`, rest: `${text}.` })}{/each}
{#if sheet.withoutValues.length > 0}{@render note(texts.withoutValues(sheet.withoutValues))}{/if}
{#if sheet.withoutVolley.length > 0}{@render note(texts.withoutVolley(sheet.withoutVolley))}{/if}
{#if sheet.violations.length > 0}
  <section class="problems" aria-labelledby="violations">
    <h2 id="violations">{texts.problems}</h2>
    <ul>{#each sheet.violations as text (text)}<li>{text}</li>{/each}</ul>
  </section>
{/if}
{#if sheet.missingSkills.length > 0}
  <section class="problems" aria-labelledby="missing-skills">
    <details>
      <summary><h2><span id="missing-skills">{texts.missingSkills}</span>: {sheet.missingSkills.length}</h2></summary>
      <ul>{#each sheet.missingSkills as text (text)}<li>{text}</li>{/each}</ul>
      {#if plan.length > 0}{#await import('../../SkillPlan.svelte') then { default: SkillPlan }}<SkillPlan {plan} />{:catch}{/await}{/if}
    </details>
  </section>
{/if}

<div class="values">
  {#each groups as { key, title, brief, rows } (key)}
    {const isOpen = $derived(opened.includes(key))}
    <section class={{ folded: !isOpen }}>
      <h3>
        <button type="button" aria-expanded={isOpen} aria-controls="values-{key}" onclick={() => fold(key)}>
          <span class="title">{title}</span>
          <span class="brief">
            {#each brief as [icon, name, value] (name)}
              <span title={name}><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d={ICONS[icon]} /></svg><span class="hidden">{name}:{' '}</span>{value}</span>
            {/each}
          </span>
        </button>
      </h3>
      <div class="body" id="values-{key}">
        {#if key === 'resist'}
          <div class="layers">
            {#each layers as { icon, name, layer, hp, ehp, resist } (name)}
              <section aria-label={name}>
                <h4><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d={ICONS[icon]} /></svg> {name}</h4>
                <dl>
                  <div><dt class="hidden">EHP</dt><dd><Value label="{name}, EHP" value="{number(layer.ehp)} EHP" of={[ehp]} {explain} /></dd></div>
                  <div><dt class="hidden">HP</dt><dd><Value label="{name}, HP" value="{number(layer.hp)} HP" of={[hp]} {explain} /></dd></div>
                  {#each types as type (type)}
                    <div>
                      <dt>{DAMAGE[type]}</dt>
                      <dd><Value label="{name}, {DAMAGE[type]}" value={percent(layer.resist[type], 1)} of={[resist[type]]} {explain} /></dd>
                      <svg class="bar {type}" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect width={Math.max(0, Math.min(1, layer.resist[type])) * 100} height="4" /></svg>
                    </div>
                  {/each}
                </dl>
              </section>
            {/each}
          </div>
        {:else}
          <dl>
            {#each rows as [label, value, of] (label)}
              <div><dt>{label}</dt><dd>{#if of.length > 0}<Value {label} {value} {of} {explain} />{:else}{value}{/if}</dd></div>
            {/each}
          </dl>
        {/if}
      </div>
    </section>
  {/each}
</div>

<style>
  .note,
  .problems {
    margin: 0 0 8px;
    padding: 6px 12px;
    background: var(--floor);
    border-left: 6px solid var(--coral);
    border-radius: calc(4px * var(--round)) calc(10px * var(--round)) calc(10px * var(--round)) calc(4px * var(--round));
  }

  h2 {
    margin: 0;
    font-size: 17px;
  }

  summary {
    min-height: 44px;
    align-content: center;
    cursor: pointer;
  }

  summary h2 {
    display: inline;
  }

  ul {
    margin: 0;
    padding-left: 20px;
  }

  .values {
    display: grid;
    gap: 4px;
  }

  /* Two beside each other when other columns are folded away. */
  @media (min-width: 1800px) {
    .values {
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 400px), 1fr));
      align-items: start;
    }
  }

  .values > section {
    min-width: 0;
    container-type: inline-size;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  h3 {
    margin: 0;
    font-size: 16px;
  }

  h3 button {
    display: flex;
    flex-wrap: wrap;
    gap: 0 12px;
    align-items: center;
    width: 100%;
    min-height: 44px;
    padding: 4px 10px;
    font: inherit;
    color: var(--cream);
    text-align: start;
    background: none;
    border: 0;
    border-radius: calc(10px * var(--round));
  }

  h3 button:hover {
    background: #ffffff14;
  }

  .title {
    font-weight: 700;
    color: var(--lamp);
  }

  .title::before {
    display: inline-block;
    width: 18px;
    content: '\25be' / '';
  }

  .folded .title::before {
    content: '\25b8' / '';
  }

  .brief {
    display: flex;
    flex-wrap: wrap;
    gap: 0 14px;
    margin-inline-start: auto;
    font-weight: 600;
  }

  .brief > span {
    display: inline-flex;
    gap: 5px;
    align-items: center;
    white-space: nowrap;
  }

  svg:not(.bar) {
    fill: none;
    stroke: var(--live);
    stroke-width: 1.6;
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  .body {
    padding: 0 12px 8px;
  }

  /* Without scripts nothing could unfold it. */
  @media (scripting: enabled) {
    .folded .body,
    section:not(.folded) .brief {
      display: none;
    }
  }

  @media (scripting: none) {
    .brief {
      display: none;
    }
  }

  h4 {
    display: flex;
    gap: 6px;
    align-items: center;
    margin: 0;
    font-size: 16px;
  }

  dl {
    margin: 0;
  }

  dl > div {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 44px;
    border-bottom: 1px solid #ffffff2e;
  }

  dt {
    overflow-wrap: anywhere;
  }

  dd :global(:is(button, span)) {
    white-space: nowrap;
  }

  dd {
    margin: 0 0 0 auto;
    font-weight: 600;
    text-align: right;
  }

  /* The number says the same. */
  .bar {
    position: absolute;
    bottom: 0;
    left: 0;
    width: 100%;
    height: 4px;
  }

  .em {
    fill: #7fb8ff;
  }

  .thermal {
    fill: #ff8f70;
  }

  .kinetic {
    fill: #c9d3d6;
  }

  .explosive {
    fill: #ffc04a;
  }

  .layers {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
  }

  @container (max-width: 420px) {
    .layers {
      gap: 10px;
    }

    .layers dl > div {
      gap: 4px;
      font-size: 14px;
    }

    .layers dt {
      overflow-wrap: normal;
    }
  }
</style>
