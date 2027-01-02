<!-- What a change does to the values: the number with its unit, and in words whether that is better. -->
<script lang="ts">
  import type { Change } from '../compare.ts';

  let { changes }: { changes: Change[] } = $props();
</script>

<dl>
  {#each changes as { key, label, value, word, better } (key)}
    <div class={{ better: better === 'b', worse: better === 'a' }}>
      <dt>{label}</dt>
      <dd>{#if value}<b>{value}</b>{' '}{/if}<span>{word}</span></dd>
    </div>
  {/each}
</dl>

<style>
  dl {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(104px, 1fr));
    gap: 4px;
    margin: 0;
  }

  div {
    min-width: 0;
    padding: 1px 8px 3px;
    line-height: 1.2;
    background: var(--floor);
    border-left: 4px solid transparent;
    border-radius: calc(6px * var(--round));
  }

  .better {
    border-color: var(--lamp);
  }

  .worse {
    border-color: var(--coral);
  }

  dt {
    font-size: 13px;
  }

  dd {
    margin: 0;
    font-size: 14px;
  }

  b {
    font: 600 16px / 1.1 var(--numbers);
    white-space: nowrap;
  }

  span {
    white-space: nowrap;
  }
</style>
