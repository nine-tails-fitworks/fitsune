<!-- The DPS over the distance or the transversal, with a line for the chosen value. Drawn in the browser only, as wide as there is room. -->
<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';
  import { number } from '../format.ts';
  import { TEXTS } from '../texts.ts';

  let {
    points,
    band,
    mark,
    chosen,
    dps,
    step,
    title,
    axis,
    unit,
    about,
    show,
    onmove,
  }: {
    points: { at: number; dps: number }[];
    /** Where the most arrives. */
    band: { from: number; to: number } | null;
    /** A value that is worth a line of its own. */
    mark: { at: number; text: string } | null;
    chosen: number;
    /** What arrives there. */
    dps: number;
    step: number;
    title: string;
    /** The name of the lower edge with its unit. */
    axis: string;
    unit: string;
    /** All of it in words. */
    about: string;
    /** A value without its unit. */
    show: (at: number) => string;
    onmove: (at: number) => void;
  } = $props();

  const texts = TEXTS.target;
  /** The style of the input has the same numbers. */
  const [LEFT, RIGHT, TOP, BOTTOM] = [46, 22, 24, 38];
  let width = $state(0);
  const allThere = new MediaQuery('(min-width: 1800px)');
  /** Higher where it is wide because other columns are folded away, or it would be only flat. */
  const height = $derived(allThere.current && width > 600 ? 260 : 155);

  /** From 0 in at most `most` round steps. */
  function ticks(end: number, most: number): number[] {
    if (!(end > 0)) return [0];
    const size = 10 ** Math.floor(Math.log10(end / most));
    const step = [1, 2, 5, 10].map((n) => n * size).find((step) => end / step <= most)!;
    return Array.from({ length: Math.floor(end / step + 1e-9) + 1 }, (_, i) => i * step);
  }

  const end = $derived(points.at(-1)!.at);
  const top = $derived(Math.max(...points.map(({ dps }) => dps)) * 1.05 || 1);
  const x = (at: number) => LEFT + (end > 0 ? at / end : 0) * (width - LEFT - RIGHT);
  const y = (value: number) => TOP + (1 - value / top) * (height - TOP - BOTTOM);
  const line = $derived(points.map((point, i) => `${i ? 'L' : 'M'}${x(point.at).toFixed(1)} ${y(point.dps).toFixed(1)}`).join(''));
  const label = $derived(`${number(dps)} DPS`);
  /** A text at a line stands on the side with more room, so that it is never cut off. */
  const anchor = (at: number) => (x(at) > width / 2 ? 'end' : 'start');
  const rows = $derived(points.filter((_, i) => i % 11 === 0));
</script>

<div class={['plot', { high: height > 155 }]} bind:clientWidth={width}>
  {#if width > 0}
    <svg {width} {height} role="img" aria-label={about}>
      {#if band}<rect class="best" x={x(band.from)} y={TOP} width={Math.max(3, x(band.to) - x(band.from))} height={height - TOP - BOTTOM} />{/if}
      {#each ticks(top, 4) as value (value)}
        <path class="grid" d="M{LEFT} {y(value)}H{width - RIGHT}" />
        <text x={LEFT - 6} y={y(value) + 4} text-anchor="end">{number(value, value % 1 === 0 ? 0 : 1)}</text>
      {/each}
      {#each ticks(end, width < 400 ? 4 : 6) as at (at)}
        <text x={x(at)} y={height - BOTTOM + 17} text-anchor="middle">{show(at)}</text>
      {/each}
      <text x="0" y="13">DPS</text>
      <text x={width - RIGHT} y={height - 5} text-anchor="end">{axis}</text>
      <path class="line" d={line} />
      {#if mark}
        <path class="mark" d="M{x(mark.at)} {TOP}V{y(0)}" />
      {/if}
      <path class="chosen" d="M{x(chosen)} {TOP}V{y(0)}" />
      <circle cx={x(chosen)} cy={y(dps)} r="5" />
      {#if mark}<text class="on" x={x(mark.at) + (anchor(mark.at) === 'end' ? -5 : 5)} y={TOP + 14} text-anchor={anchor(mark.at)}>{mark.text}</text>{/if}
      <text class="value" x={x(chosen)} y={TOP - 8} text-anchor={anchor(chosen)}>{label}</text>
    </svg>
    <!-- Lies over the diagram. What is dragged is the line, which is drawn above. -->
    <input
      type="range"
      min="0"
      max={end}
      {step}
      value={chosen}
      aria-label={texts.handle}
      aria-valuetext="{show(chosen)} {unit}"
      oninput={(event) => onmove(Math.min(Number(event.currentTarget.value), end))}
    />
  {/if}
</div>
<details>
  <summary>{texts.table}</summary>
  <table>
    <caption>{title}</caption>
    <thead><tr><th scope="col">{axis}</th><th scope="col">DPS</th></tr></thead>
    <tbody>
      {#each rows as point, i (i)}<tr><th scope="row">{show(point.at)} {unit}</th><td>{number(point.dps, 1)} DPS</td></tr>{/each}
    </tbody>
  </table>
</details>

<style>
  .plot {
    position: relative;
  }

  /* Its thumb is 44 px wide and stands exactly over the line. */
  input {
    position: absolute;
    top: 24px;
    right: 0;
    left: 24px;
    width: auto;
    height: 93px;
    min-height: 0;
    margin: 0;
    padding: 0;
    appearance: none;
    background: none;
    border: 0;
    cursor: pointer;
    touch-action: pan-y;
  }

  .high input {
    --thumb: 198px;
    height: 198px;
  }

  input::-webkit-slider-thumb {
    width: 44px;
    height: var(--thumb, 93px);
    appearance: none;
    background: none;
    cursor: ew-resize;
  }

  input::-moz-range-thumb {
    width: 44px;
    height: var(--thumb, 93px);
    background: none;
    border: 0;
    cursor: ew-resize;
  }

  input:focus-visible {
    outline: none;
  }

  input:focus-visible::-webkit-slider-thumb {
    border: 3px solid var(--lamp);
    border-radius: calc(8px * var(--round));
  }

  input:focus-visible::-moz-range-thumb {
    border: 3px solid var(--lamp);
    border-radius: calc(8px * var(--round));
  }

  svg {
    display: block;
    max-width: 100%;
  }

  text {
    font-size: 14px;
    fill: var(--cream);
    font-variant-numeric: tabular-nums;
  }

  .value {
    font-weight: 700;
  }

  .grid {
    stroke: #ffffff2e;
  }

  .best {
    fill: var(--live-soft);
    fill-opacity: 0.22;
  }

  .line {
    fill: none;
    stroke: var(--lamp);
    stroke-width: 2;
    stroke-linejoin: round;
  }

  .mark {
    stroke: var(--coral);
    stroke-width: 2;
  }

  /* Readable over the curve, too. */
  .on {
    stroke: var(--floor);
    stroke-width: 4px;
    paint-order: stroke;
  }

  .chosen {
    stroke: var(--cream);
    stroke-width: 1.5;
    stroke-dasharray: 6 4;
  }

  circle {
    fill: var(--lamp);
    stroke: var(--floor);
    stroke-width: 2;
  }

  summary {
    display: flex;
    align-items: center;
    min-height: 44px;
    font-weight: 600;
    cursor: pointer;
  }

  summary::before {
    margin-right: 8px;
    content: '▸' / '';
  }

  [open] > summary::before {
    content: '▾' / '';
  }

  table {
    width: 100%;
    font-variant-numeric: tabular-nums;
    border-collapse: collapse;
  }

  caption {
    text-align: start;
  }

  th {
    text-align: start;
  }

  td,
  thead th:last-child {
    text-align: end;
  }

  tr {
    border-bottom: 1px solid #ffffff2e;
  }
</style>
