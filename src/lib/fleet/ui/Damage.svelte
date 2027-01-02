<!-- What arrives at a target when all ships shoot from the same distance. -->
<script lang="ts">
  import type { Sde } from '@eveshipfit/sde-loader';
  import { aim } from '../../bench/aim.svelte.ts';
  import { bestRange } from '../../bench/loaded.ts';
  import { number } from '../../bench/format.ts';
  import { TEXTS } from '../../bench/texts.ts';
  import Curve from '../../bench/ui/Curve.svelte';
  import Target from '../../bench/ui/Target.svelte';
  import { dpsCurve } from '../../sim/target.ts';
  import { fleetCurve, fleetPoint } from '../ranges.ts';
  import { FLEET_TEXTS, km } from '../texts.ts';
  import { leftOut, profilesOf, type Result } from '../view.ts';

  let { result, sde, version, hasFits }: { result: Result; sde: Sde; version: string; hasFits: boolean } = $props();

  const texts = FLEET_TEXTS.damage;
  const id = $props.id();
  /** Each eleventh is in the table below the curve, and so are the first and the last. */
  const POINTS = 67;
  let webs = $state(false);
  let profile = $state<'four' | 'five'>('five');

  const fleet = $derived(result[profile]);
  const isFit = $derived(aim.choice === 'fit' && aim.fit !== null);
  const target = $derived(isFit ? { fit: aim.fit!.fit, webs, layer: aim.layer } : aim.target);
  const curve = $derived(fleetCurve(fleet, result.ships, target, POINTS));
  const best = $derived(bestRange(curve));
  const end = $derived(Math.floor((curve.at(-1)?.distance ?? 0) / 100) * 100);
  /** In metres. */
  const step = $derived(end > 30_000 ? 1000 : 100);
  const distance = $derived(Math.min(aim.distance, end));
  const arrives = $derived(fleetPoint(fleet, result.ships, target, distance));
  const others = $derived(fleet.ships.flatMap((one) => (one ? [{ one, ...dpsCurve(one.fit, one.calc, aim.target, 1) }] : [])));
  const unknown = $derived([...new Set(others.flatMap(({ one, notCalculated }) => notCalculated.map((index) => sde.type(one.fit.items[index]!.type_id)?.name ?? '')))]);
  const without = $derived(leftOut(result));
</script>

<section aria-labelledby="{id}-title">
  <h2 id="{id}-title">{texts.title}</h2>
  <div class="aim">
    <div>
      <Target {version} {hasFits} />
      {#if isFit}
        <label><input type="checkbox" bind:checked={webs} />{texts.webs}</label>
        <p>{texts.websNote}</p>
      {/if}
    </div>
    <div>
      <label class="field">
        {texts.skills}
        <select bind:value={profile}>
          <option value="four">{profilesOf(result).four}</option>
          <option value="five">{profilesOf(result).five}</option>
        </select>
      </label>
      {#if end > 0}
        <label class="field">
          {texts.distance}: {km(distance)} km
          <input
            type="range"
            min="0"
            max={end / 1000}
            step={step / 1000}
            value={distance / 1000}
            aria-valuetext="{km(distance)} km"
            oninput={(event) => (aim.distance = Math.min(Number(event.currentTarget.value) * 1000, end))}
          />
        </label>
        {#if aim.distance > end + 100}<p>{texts.nearer(km(aim.distance), km(distance))}</p>{/if}
      {/if}
    </div>
  </div>
  {#if end > 0}
    <dl>
      <div><dt>{texts.arrives}</dt><dd class="arrives">{number(arrives.dps)} DPS</dd></div>
      <div><dt>{texts.volley}</dt><dd>{number(arrives.volley)} HP</dd></div>
      <div><dt>{texts.best}</dt><dd>{best.dps > 0 ? `${km(best.from)}–${km(best.to)} km` : texts.none}</dd></div>
    </dl>
    <Curve
      points={curve.map(({ distance, dps }) => ({ at: distance, dps }))}
      band={best.dps > 0 ? best : null}
      mark={null}
      chosen={distance}
      dps={arrives.dps}
      {step}
      title={TEXTS.target.curve.distance}
      axis={TEXTS.target.distanceIn}
      unit="km"
      about={best.dps > 0 ? TEXTS.target.curveText(km(best.from), km(best.to), number(best.dps, 1)) : TEXTS.target.noCurveText}
      show={km}
      onmove={(metres) => (aim.distance = metres)}
    />
    <p>{texts.all}{#if others.some(({ dronesEstimated }) => dronesEstimated)}{' '}{TEXTS.target.drones}{/if}</p>
  {:else}
    <p>{texts.noWeapons}</p>
  {/if}
  {#if unknown.length > 0}<p><strong>{TEXTS.target.notCalculated(unknown)}</strong></p>{/if}
  {#if without.length > 0}<p><strong>{FLEET_TEXTS.without(without)}</strong></p>{/if}
</section>

<style>
  section {
    padding: 8px 12px 10px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .aim {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr));
    gap: 4px 20px;
  }

  .field {
    display: block;
  }

  label {
    font-weight: 600;
  }

  .field > * {
    display: block;
    width: 100%;
    background: var(--wall);
  }

  input[type='range'] {
    padding: 0;
    background: none;
    border: 0;
    accent-color: var(--lamp);
  }

  p {
    margin: 4px 0 0;
    font-size: 15px;
    line-height: 1.25;
  }

  dl {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 28px;
    margin: 8px 0 4px;
  }

  dt {
    font-size: 15px;
    font-weight: 600;
    line-height: 1.2;
  }

  dd {
    margin: 0;
    font: 700 25px / 1.1 var(--numbers);
  }

  .arrives {
    color: var(--lamp);
  }
</style>
