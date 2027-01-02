<script lang="ts">
  import type { Snippet } from 'svelte';

  /** The workshop with a heading on its sign. `low` is only a strip of it. */
  let { children, low = false }: { children: Snippet; low?: boolean } = $props();
</script>

<div class={['hall', { low }]}>
  <svg viewBox="0 0 1500 200" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs>
      <linearGradient id="hall-wall" x2="0" y2="1"><stop stop-color="#1f5552" /><stop offset=".7" stop-color="#2b6f67" /></linearGradient>
      <linearGradient id="hall-sky" x2="0" y2="1"><stop stop-color="#41285a" /><stop offset="1" stop-color="#e06a4c" /></linearGradient>
      <linearGradient id="hall-light" x2="0" y2="1"><stop stop-color="#ffe3a0" stop-opacity=".5" /><stop offset="1" stop-color="#ffe3a0" stop-opacity="0" /></linearGradient>
    </defs>
    <path fill="url(#hall-wall)" d="M0 0h1500v200H0z" />
    <path fill="url(#hall-sky)" d="M450 14h600v130H450z" />
    <circle cx="930" cy="92" r="44" fill="#ffb067" />
    <path fill="#e88a55" d="M930 48a44 44 0 0 1 0 88 56 56 0 0 0 0-88z" />
    <g fill="#fff0d6">
      <circle cx="480" cy="34" r="2" /><circle cx="560" cy="62" r="1.5" /><circle cx="665" cy="30" r="2" />
      <circle cx="850" cy="40" r="1.5" /><circle cx="1020" cy="32" r="2" /><circle cx="520" cy="104" r="1.5" />
    </g>
    <path fill="none" stroke="#0f2b2d" stroke-width="8" d="M450 14h600v130H450zM650 14v130M850 14v130" />
    <path fill="#17474a" d="M0 144h1500v56H0z" />
    <path fill="#0f3538" d="M0 180h1500v20H0z" />
    <path fill="#245f5b" d="M300 60h120v6H300zM300 108h120v6H300zM1080 84h130v6h-130z" />
    <path fill="#e06a4c" d="M310 40h28v20h-28zM372 86h34v22h-34zM1174 62h24v22h-24z" />
    <path fill="#ffc145" d="M344 46h20v14h-20zM1090 68h34v16h-34z" />
    <path fill="#8fc9bd" d="M380 34h14v26h-14zM316 96h26v12h-26zM1140 56h16v28h-16z" />
    <path fill="#0b1f22" d="M747 0h6v14h-6zM724 14h52l14 16h-80z" />
    <path fill="url(#hall-light)" d="M714 30h72l150 134H564z" />
    <path fill="#0b1f22" d="M540 164h420v9H540zM560 173h12v27h-12zM928 173h12v27h-12z" />
    <path fill="#ffc145" d="M540 161h420v4H540z" />
  </svg>
  <div class="content">{@render children()}</div>
</div>

<style>
  .hall {
    position: relative;
    /* To the edges of the page, over the padding of the layout. */
    margin: -8px -16px 12px;
    overflow: hidden;
    border-bottom: 3px solid var(--line);
  }

  .hall > svg {
    position: absolute;
    width: 100%;
    height: 100%;
  }

  /* No workshop but space: a star behind dust, with the streak of light of a lens. */
  :global(:root[data-theme='central']) .hall {
    background:
      radial-gradient(circle at 72% 50%, #fffffff0 0 1.5%, #cfe0ffb0 4%, transparent 11%),
      radial-gradient(60% 9% at 72% 50%, #ffc98ac0, #e59a4a50 45%, transparent 75%),
      radial-gradient(22% 75% at 72% 50%, #7f9fd070, transparent 75%),
      radial-gradient(30% 90% at 84% 78%, #3f7f8f50, transparent 75%),
      radial-gradient(26% 80% at 60% 18%, #6a5a9a50, transparent 75%),
      var(--wall);
  }

  :global(:root[data-theme='central']) .hall > svg {
    display: none;
  }

  .content {
    position: relative;
    display: flex;
    align-items: end;
    justify-content: space-between;
    gap: 16px;
    min-height: 240px;
    padding: 12px 16px 0;
  }

  .low .content {
    min-height: 110px;
  }

  .content :global(h1) {
    align-self: start;
    margin: 0 0 12px;
    padding: 6px 16px 8px;
    background: var(--floor);
    border: 3px solid var(--line);
    border-radius: calc(10px * var(--round));
  }

  .content :global(.fox) {
    flex: none;
    width: 210px;
    margin: 0 0 -6px auto;
  }

  .low .content :global(.fox) {
    width: 120px;
  }

  @media (max-width: 560px) {
    .hall:not(.low) .content :global(.fox) {
      width: 110px;
    }
  }
</style>
