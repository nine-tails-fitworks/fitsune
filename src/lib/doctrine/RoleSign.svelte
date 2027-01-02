<!-- The sign of a role. The word stands beside it. -->
<script lang="ts">
  import type { Role } from './types.ts';

  let { role }: { role: Role } = $props();
</script>

<svg class={role} viewBox="0 0 24 24" aria-hidden="true">
  {#if role === 'damage'}
    <circle cx="12" cy="12" r="5" /><path d="M12 3v6M12 15v6M3 12h6M15 12h6" />
  {:else if role === 'logistics'}
    <path class="thick" d="M12 5v14M5 12h14" />
  {:else if role === 'boost'}
    <path d="m5 12 7-7 7 7M5 19l7-7 7 7" />
  {:else if role === 'tackle'}
    <circle cx="8.5" cy="12" r="4.5" /><circle cx="15.5" cy="12" r="4.5" />
  {:else if role === 'ewar'}
    <path d="M3 12q2.25-10 4.5 0t4.5 0 4.5 0 4.5 0" />
  {:else if role === 'scout'}
    <path d="M3 12q9-11 18 0-9 11-18 0z" /><circle cx="12" cy="12" r="2" />
  {:else}
    <path class="thick" d="M6 12h.01M12 12h.01M18 12h.01" />
  {/if}
</svg>

<style>
  svg {
    flex: none;
    width: 28px;
    height: 28px;
    padding: 3px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    border: 2px solid var(--line);
    border-radius: calc(8px * var(--round));
  }

  .thick {
    stroke-width: 4;
  }

  .damage {
    color: var(--ink);
    background: var(--coral);
  }

  .logistics {
    color: var(--cream);
    background: var(--wall);
  }

  .boost {
    color: var(--ink);
    background: var(--lamp);
  }

  .tackle {
    color: var(--cream);
    background: var(--board);
  }

  .ewar {
    color: var(--lamp);
    background: var(--line);
  }

  .scout {
    color: var(--wall);
    background: var(--cream);
  }

  .other {
    color: var(--print);
    background: var(--paper-line);
  }
</style>
