<script lang="ts">
  /** Without a name it is decoration. */
  let { name }: { name?: string } = $props();
</script>

<svg class="ship" viewBox="0 0 600 300" role={name ? 'img' : undefined} aria-label={name} aria-hidden={name ? undefined : 'true'}>
  <g class="line">
    <path fill="#ffd166" d="M70 104 8 122l62 16zM70 162 8 178l62 16z" />
    <path fill="#8a4236" d="M170 92 214 26l96 24 34 48zM170 208l44 66 96-24 34-48z" />
    <path fill="#b5573c" d="M66 92l84-20 210 14 150 34c50 12 74 22 74 30s-24 18-74 30l-150 34-210 14-84-20z" />
    <path class="shade" d="M66 150h518c0 8-24 18-74 30l-150 34-210 14-84-20z" />
    <path fill="#8a4236" d="M190 122h150l34 28-34 28H190l-26-28z" />
    <path fill="#a8e6dc" d="M296 134h36l18 16-18 16h-36z" />
    <path fill="#ffc145" d="M410 98l30 7v90l-30 7zM458 109l12 3v76l-12 3z" />
    <path fill="none" d="M128 78v144M250 82v40M250 178v40M520 124v52M86 124h26M86 134h26M86 166h26M86 176h26" />
    <path fill="#b9c4bd" d="M226 52h26v7h60v8h-60v7h-26zM226 226h26v7h60v8h-60v7h-26zM352 92h20v6h50v7h-50v6h-20zM352 189h20v6h50v7h-50v6h-20z" />
    <path fill="#3a2430" d="M52 100h22v42H52zM52 158h22v42H52z" />
  </g>
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: auto;
  }

  .line {
    stroke: var(--line);
    stroke-width: 3;
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  .shade {
    fill: #1a10264d;
    stroke: none;
  }
</style>
