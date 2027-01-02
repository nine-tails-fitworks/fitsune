<!-- A value of the ship in a list. With `explain` a click says where it comes from. Both ways take the same room. -->
<script lang="ts">
  import { TEXTS, withUnit } from '../texts.ts';
  import type { Explain } from './explain.ts';

  let {
    label,
    value,
    unit = '',
    of,
    about,
    explain,
    warn = false,
  }: {
    label: string;
    value: string;
    /** Smaller behind a large number. */
    unit?: string;
    /** The attributes of the ship that make up the value. */
    of: number[];
    /** What it means, for a label that does not say it. */
    about?: string | undefined;
    explain: Explain | null;
    warn?: boolean;
  } = $props();
  const whole = $derived(withUnit(value, unit));
</script>

{#snippet text()}{#if unit}<span class="with">{value}<small>{whole.slice(value.length)}</small></span>{:else}{value}{/if}{/snippet}

{#if explain}<button type="button" class={{ warn }} aria-label="{label}: {whole}, {TEXTS.values.explain}" onclick={() => explain({ label, value: whole, of, about })}>{@render text()}</button>{:else}<span class={{ warn }}>{@render text()}</span>{/if}

<style>
  button,
  span:where(:not(.with)) {
    display: inline-grid;
    align-items: center;
    min-width: 44px;
    min-height: 44px;
    padding: 0;
    font: inherit;
    color: inherit;
    text-align: inherit;
    background: none;
    border: 0;
    border-radius: calc(4px * var(--round));
  }

  button {
    text-decoration: underline dotted 1px;
    text-underline-offset: 5px;
  }

  button:hover {
    background: none;
    text-decoration-style: solid;
  }

  small {
    font: 600 0.6em var(--text);
  }

  .warn {
    font-weight: 700;
  }
</style>
