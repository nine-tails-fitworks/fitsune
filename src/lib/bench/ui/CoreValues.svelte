<!-- The name of the fit and its four most important values. They stay in sight while the page scrolls. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ATTR } from '../../sim/attributes.ts';
  import { strongestRepair, type FitStats } from '../../sim/stats.ts';
  import { number } from '../format.ts';
  import { TEXTS, alphaText } from '../texts.ts';
  import type { Note } from '../sheet.ts';
  import type { Explain } from './explain.ts';
  import Value from './Value.svelte';

  let {
    name,
    ship,
    stats,
    withoutVolley,
    notes,
    explain,
    children,
  }: { name: string; ship: string; stats: FitStats; withoutVolley: boolean; notes: Note[]; explain: Explain | null; /** After the values. */ children: Snippet } = $props();

  const texts = TEXTS.core;
  const ATTRIBUTES = {
    shieldBoost: ATTR.shieldEffectiveBoostRate,
    armor: ATTR.armorEffectiveRepairRate,
    hull: ATTR.hullEffectiveRepairRate,
    shieldPassive: ATTR.passiveShieldEffectiveRechargeRate,
  };
  const repair = $derived(strongestRepair(stats));
  const noteOf = (of: Note['of']) => notes.filter((note) => note.of === of);
  const said = (of: Note['of']) => noteOf(of).map(({ text }) => text).join(', ');
  const { capacitor } = $derived(stats);
</script>

{#snippet brief(of: Note['of'])}
  {#each noteOf(of) as { short, text } (text)}{#if short}{' '}<small>{short}</small>{/if}{/each}
{/snippet}

<section class="core" aria-label={texts.label}>
  <div class="title">
    <h1 title={name}>{name}</h1>
    {#if ship !== name}<p>{ship}</p>{/if}
  </div>
  <dl>
    <div title={said('dps') || undefined}>
      <dt>DPS{@render brief('dps')}</dt>
      <dd><Value label="DPS" value={number(stats.dps.total, 1)} unit="DPS" of={[ATTR.dps]} about={said('dps') || undefined} {explain} /></dd>
      <dd class="more alpha">{alphaText(stats, withoutVolley)}</dd>
    </div>
    <div title={said('ehp') || undefined}>
      <dt>EHP{@render brief('ehp')}</dt>
      <dd><Value label="EHP" value={number(stats.ehp)} unit="EHP" of={[ATTR.ehp]} about={said('ehp') || undefined} {explain} /></dd>
      <dd class="more">{texts.ehp}</dd>
    </div>
    <div title={texts.about[repair]}>
      <dt>{texts.short[repair]}<small class="unit" aria-hidden="true">&nbsp;EHP/s</small></dt>
      <dd><Value label={TEXTS.values.noteOf.repair} value={number(stats.repair[repair].effective, 1)} unit="EHP/s" of={[ATTRIBUTES[repair]]} about={[texts.about[repair], said('repair')].filter(Boolean).join(' ')} {explain} /></dd>
      <dd class="more">{texts.repair[repair]}</dd>
    </div>
    <div title={capacitor.stable ? texts.about.stable : texts.about.empty}>
      <dt>{capacitor.stable ? texts.short.stable : texts.short.empty}</dt>
      <dd>
        <Value
          label={texts.capacitor}
          value={capacitor.stable ? number(capacitor.stablePercent ?? 0, 1) : number(capacitor.lastsSeconds ?? 0)}
          unit={capacitor.stable ? '%' : 's'}
          of={[ATTR.capacitorPeakDelta, ATTR.capacitorCapacity, ATTR.rechargeRate]}
          about={capacitor.stable ? texts.about.stable : texts.about.empty}
          {explain}
        />
      </dd>
      <dd class="more">{capacitor.stable ? texts.stable : texts.empty}</dd>
    </div>
  </dl>
  {@render children()}
</section>

<style>
  /* What gets the focus must not end up below the bar. */
  :global(html:has(.core)) {
    scroll-padding-top: 140px;
  }

  .core {
    position: sticky;
    top: 0;
    z-index: 2;
    margin: -8px -16px 8px;
    background: var(--floor);
    border-bottom: 3px solid var(--line);
  }

  .title {
    display: flex;
    align-items: baseline;
    gap: 12px;
    min-width: 0;
    padding: 2px 16px;
  }

  h1 {
    overflow: hidden;
    font-size: 24px;
    line-height: 1.25;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title p {
    /* Only the name of the fit gives way. */
    flex: none;
    max-width: 45%;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  dl {
    display: grid;
    /* The EHP of a titan need more than a quarter of a phone. */
    grid-template-columns: repeat(4, minmax(max-content, 1fr));
    margin: 0;
    color: var(--ink);
    background: var(--lamp);
  }

  /* The label lies over the upper edge of the button, which is as high as a target has to be. */
  dl > div {
    position: relative;
    padding: 2px 4px 0 8px;
    border-right: 2px solid var(--lamp-edge);
  }

  dl > div:last-child {
    border: 0;
  }

  dt {
    position: absolute;
    top: 2px;
    left: 8px;
    font-size: 15px;
    font-weight: 600;
    line-height: 18px;
    white-space: nowrap;
    pointer-events: none;
  }

  dt small {
    font-size: inherit;
    font-weight: 400;
  }

  dd {
    margin: 0;
    font: 700 24px / 24px var(--numbers);
    white-space: nowrap;
  }

  dd :global(:is(button, span)) {
    align-items: end;
  }

  /* Screen readers get the long words. */
  dd.more {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .core :global(:focus-visible) {
    outline-color: var(--ink);
    outline-offset: -2px;
  }

  .unit {
    display: none;
  }

  @media (max-width: 420px) {
    /* Only the numbers of a ship nobody can fly are longer. */
    dl {
      overflow-x: clip;
    }

    dt {
      font-size: 14px;
    }

    dl > div {
      padding: 2px 2px 0 6px;
    }

    /* Its unit stands beside the label here, and the label takes no room of its own. */
    dl > div:nth-child(3) {
      min-width: 118px;
    }

    .unit {
      display: inline;
    }

    dt {
      left: 6px;
    }

    dd {
      font-size: 21px;
    }
  }

  /* One line: the name, and the values as a sign beside it. */
  @media (min-width: 760px) {
    :global(html:has(.core)) {
      scroll-padding-top: 64px;
    }

    .core {
      display: flex;
      align-items: center;
      gap: 16px;
      padding-left: 16px;
    }

    /* The ship below the name of the fit, so that both have all of the room. */
    .title {
      display: block;
      flex: 1;
      padding: 0;
    }

    .title p {
      max-width: none;
    }

    h1 {
      line-height: 26px;
    }

    .title p {
      font-size: 15px;
      line-height: 18px;
    }

    dl {
      flex: none;
      grid-template-columns: repeat(4, auto);
      height: 48px;
    }

    /* Not on the lower edge of the sign. */
    dd {
      margin-top: -4px;
    }

    dl > div {
      min-width: 92px;
      padding: 2px 12px 0;
    }

    dt {
      left: 12px;
    }

    dd {
      font-size: 26px;
    }
  }

  /* It is a part of the head, see Editing.svelte. */
  @media (min-width: 1000px) {
    :global(html:has(.core)) {
      scroll-padding-top: 120px;
    }

    .core {
      position: static;
      min-width: 0;
      margin: 0;
      padding: 0;
      border: 0;
    }
  }

  /* No room for a unit that the label says already. */
  @media (max-width: 1199.98px) {
    dl > div:nth-child(-n + 2) dd :global(small) {
      position: absolute;
      clip-path: inset(50%);
    }
  }

  @media (max-width: 420px) {
    dl > div:nth-child(3) dd :global(small) {
      position: absolute;
      clip-path: inset(50%);
    }
  }

  @media (min-width: 1000px) and (max-width: 1199.98px) {
    .core {
      gap: 8px;
    }

    dl > div {
      min-width: 0;
      padding-inline: 4px;
    }

    /* Their labels lie over them and take no room. */
    dl > div:nth-child(n + 3) {
      min-width: 86px;
    }

    dt {
      left: 4px;
    }
  }

  /* The place in the sign of the costs has the room that both names leave. */
  @media (min-width: 1800px) {
    .title {
      flex: 1 1 auto;
    }
  }

  /* What one salvo does, beside what it does in a second. */
  @media (min-width: 1300px) {
    dl > div:first-child {
      display: flex;
      gap: 8px;
      align-items: baseline;
    }

    dd.alpha {
      position: static;
      width: auto;
      height: auto;
      clip-path: none;
      font: 600 16px / 24px var(--text);
    }
  }
</style>
