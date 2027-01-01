<!-- What a pilot has to train for a fit, to paste into a skill plan of the game. -->
<script module lang="ts">
  import { texts } from './i18n.ts';

  const TEXTS = texts({
    de: {
      copy: 'Skillplan kopieren',
      about: (levels: number) => `${levels === 1 ? '1 Stufe' : `${levels} Stufen`} mit allen Voraussetzungen, der Reihe nach. In EVE fügst du den Text im Fenster „Skills“ in einen Skillplan ein.`,
    },
    en: {
      copy: 'Copy skill plan',
      about: (levels) => `${levels === 1 ? '1 level' : `${levels} levels`} with everything they require, in order. In EVE, paste the text into a skill plan in the “Skills” window.`,
    },
  });
</script>

<script lang="ts">
  import CopyText from './doctrine/CopyText.svelte';

  let { plan, about }: { /** A line for each level. */ plan: string[]; /** Only read out, where the same button stands more than once. */ about?: string } = $props();
</script>

{#if plan.length > 0}
  <div>
    <CopyText text={plan.join('\n')} label={TEXTS.copy} {about} quiet />
    <small>{TEXTS.about(plan.length)}</small>
  </div>
{/if}

<style>
  div {
    margin: 6px 0;
  }

  small {
    display: block;
    margin-top: 4px;
    font-size: 14px;
  }
</style>
