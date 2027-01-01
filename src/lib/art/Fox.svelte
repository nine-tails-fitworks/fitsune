<script module lang="ts">
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: { fox: (tails: number) => `Fuchs-Mechanikerin mit ${tails === 1 ? 'einem Schweif' : `${tails} Schweifen`}` },
    en: { fox: (tails) => `Fox mechanic with ${tails === 1 ? 'one tail' : `${tails} tails`}` },
  });
</script>

<script lang="ts">
  /** One tail per linked character, from 1 to 9. */
  let { tails }: { tails: number } = $props();

  const count = $derived(Math.min(9, Math.max(1, tails)));
  // Fanned out to both sides, because the head hides everything behind it.
  const angles = $derived(
    Array.from({ length: count }, (_, i) => {
      const [side, inSide] = i % 2 === 0 ? [1, Math.ceil(count / 2)] : [-1, Math.floor(count / 2)];
      return side * (62 + (Math.floor(i / 2) - (inSide - 1) / 2) * 17);
    }),
  );
</script>

<svg
  class="fox"
  viewBox="-80 0 500 380"
  role="img"
  aria-label={TEXTS.fox(count)}
>
  <g class="line">
    {#each angles as angle (angle)}
      <g transform="translate(170 330) rotate({angle})">
        <path fill="#f0793a" d="M-9 0C-34-70-40-150-6-236c4-9 10-9 13 0C38-150 34-70 9 0z" />
        <path fill="#fff0d6" d="M-27-160c4-26 11-51 21-76 4-9 10-9 13 0 9 24 16 48 19 72-10-9-18-9-27 3-9-10-17-9-26 1z" />
      </g>
    {/each}
    <path fill="#2f8f86" d="M88 384c0-78 26-116 82-116s82 38 82 116z" />
    <path class="shade" d="M206 276c32 16 46 54 46 108h-38c4-42 2-78-8-108z" />
    <path fill="#fff0d6" d="M140 270l30 32 30-32-30-14z" />
    <path fill="#ffc145" d="M134 318h72v34h-72z" />
    <path fill="none" d="M134 330h72M152 318v12M188 318v12" />
    <path fill="#f0793a" d="M96 128 78 26c-1-9 7-12 13-6l66 62zM244 128l18-102c1-9-7-12-13-6l-66 62z" />
    <path fill="#3a2430" d="M106 100 95 50l36 34zM234 100l11-50-36 34z" />
    <path fill="#c9502a" d="M84 262c-14-40-14-92 0-126 14-40 46-62 86-62s72 22 86 62c14 34 14 86 0 126-14-4-24-14-30-28H114c-6 14-16 24-30 28z" />
    <path fill="#ffdcb8" d="M106 160c0 54 28 92 64 100 36-8 64-46 64-100 0-28-26-44-64-44s-64 16-64 44z" />
    <path class="shade" d="M234 160c0 54-28 92-64 100 28-20 44-50 48-104z" />
    <path fill="#c9502a" d="M100 176c-2-46 24-72 70-72s72 26 70 72c-14-8-24-20-30-34-8 12-20 20-36 24 4-8 4-16 2-24-14 18-34 28-56 30 2-6 4-12 4-18-10 5-18 12-24 22z" />
    <path fill="#3a2430" d="M88 118c50-18 114-18 164 0v13c-50-16-114-16-164 0z" />
    <path fill="#ffc145" d="M112 86h46c6 0 9 4 8 10l-3 20c-1 6-5 9-11 9h-31c-6 0-10-3-11-9l-6-20c-1-6 2-10 8-10zM182 86h46c6 0 9 4 8 10l-6 20c-1 6-5 9-11 9h-31c-6 0-10-3-11-9l-3-20c-1-6 2-10 8-10z" />
    <path fill="#a8e6dc" d="M118 94h37l-4 23h-27zM185 94h37l-6 23h-27z" />
    <path fill="#fff" d="M120 188c2-17 32-19 36 0 1 18-7 27-18 27s-19-9-18-27zM184 188c4-19 34-17 36 0 1 18-7 27-18 27s-19-9-18-27z" />
    <g stroke="none">
      <path fill="#2a8a80" d="M128 192c0-19 21-19 21 0s-21 19-21 0zM191 192c0-19 21-19 21 0s-21 19-21 0z" />
      <path fill="#231519" d="M133 194c0-11 11-11 11 0s-11 11-11 0zM196 194c0-11 11-11 11 0s-11 11-11 0z" />
      <path fill="#fff" d="M139 186c0-6 8-6 8 0s-8 6-8 0zM202 186c0-6 8-6 8 0s-8 6-8 0z" />
    </g>
    <path fill="none" d="M154 230c9 9 23 9 32-2M169 215l3 2" />
    <path fill="#b9c4bd" d="M262 362 288 248c-20-12-20-40 2-52l1 28 15 6 19-20c12 22 2 44-20 48l-27 110c-6 8-18 4-16-6z" />
    <path fill="#2f8f86" d="M236 298c26-2 44 6 54 24l-20 30c-10-10-22-14-38-14z" />
    <path fill="#ffdcb8" d="M260 322c12-10 34-6 38 8 2 14-6 24-20 24-14 1-24-8-24-18 0-6 2-10 6-14z" />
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
    stroke-width: 3.5;
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  .shade {
    fill: #1a10264d;
    stroke: none;
  }
</style>
