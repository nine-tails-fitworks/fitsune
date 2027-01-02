<!-- What the fit costs, beside the core values. Leads to the panel with the parts. -->
<script lang="ts">
  import { shortSum, sumWord } from '../format.ts';
  import type { Cost } from '../../market/parts.ts';
  import { costSentence, costText, isSum, lackText, TEXTS } from '../texts.ts';

  let { cost, place, without, rest, onopen }: { /** Null without the engine. */ cost: Cost | null; place: string; without: number; /** Only what the account does not have. */ rest: boolean; onopen: () => void } = $props();

  const texts = TEXTS.costs;
  const sentence = $derived(cost && `${costSentence(cost, place, without)}${rest ? `, ${texts.restMore}` : ''}`);
  const lacks = $derived(cost && lackText(cost));
</script>

{#snippet sign()}
  <span class="name">{#if rest}{texts.rest}<span class="hidden"> {texts.restMore}</span>{:else}{texts.name}{/if}{#if lacks}<strong>! {lacks}</strong>{:else if cost?.state === 'first'}<small>{texts.loadingPart}</small>{/if}</span>
  <span class="value">{#if cost?.about}<small>{sumWord(cost)}&nbsp;</small>{shortSum(cost)}{:else}{cost ? costText(cost) : texts.nothing}{#if cost && isSum(cost)}<small>&nbsp;ISK</small>{/if}{/if}</span>
  <span class="more">{texts.at(place)}</span>
{/snippet}

{#if cost}
  <button type="button" class="sign" title={sentence} onclick={onopen}>{@render sign()}<span class="hidden">, {texts.lead}</span></button>
{:else}
  <!-- As large as the button, so that nothing moves when it comes. -->
  <div class="sign">{@render sign()}</div>
{/if}

<style>
  /* On a phone a line of its own below the values. */
  .sign {
    display: flex;
    gap: 8px;
    align-items: center;
    width: 100%;
    min-height: 44px;
    padding: 0 8px;
    font-weight: 400;
    color: var(--ink);
    text-align: start;
    background: var(--lamp);
    border: 0;
    border-top: 2px solid var(--lamp-edge);
    border-radius: 0;
  }

  button:hover .value {
    text-decoration-style: solid;
  }

  .name {
    display: flex;
    flex: 1 0 auto;
    gap: 8px;
    align-items: center;
    font-size: 15px;
    font-weight: 600;
    line-height: 18px;
    white-space: nowrap;
  }

  strong {
    padding: 0 6px;
    font-size: 14px;
    color: var(--cream);
    background: var(--ink);
    border-radius: calc(4px * var(--round));
  }

  small {
    font-size: 14px;
    font-weight: 400;
  }

  .value small {
    margin: 0;
    padding: 0;
    font: 600 12px var(--text);
  }

  .value {
    font: 700 24px / 24px var(--numbers);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  button .value {
    text-decoration: underline dotted 1px;
    text-underline-offset: 5px;
  }

  /* The name of a structure can be long. It gives way first, and all of it is in the title. */
  .more {
    min-width: 0;
    overflow: hidden;
    font-size: 15px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Without scripts nobody asks for prices. */
  @media (scripting: none) {
    .sign {
      display: none;
    }
  }

  /* One more value of the sign. */
  @media (min-width: 760px) {
    .sign {
      display: grid;
      flex: none;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 0 10px;
      align-content: space-between;
      /* Room for the longest, so that the values beside it stay where they are. */
      width: 148px;
      height: 48px;
      margin-left: -16px;
      padding: 2px 8px 5px 10px;
      border-top: 0;
      border-left: 2px solid var(--lamp-edge);
    }

    .name {
      grid-column: 1 / -1;
      gap: 6px;
    }

    strong,
    small {
      margin-left: auto;
      padding: 0 4px;
    }

    .value {
      font-size: 26px;
    }

    .more {
      display: none;
    }
  }

  @media (min-width: 1000px) and (max-width: 1199.98px) {
    .sign {
      width: 136px;
      padding-inline: 6px;
    }

    .value {
      font-size: 23px;
    }
  }

  @media (min-width: 1800px) {
    .sign {
      flex: 0 9999 auto;
      grid-template-columns: minmax(118px, auto) minmax(0, 1fr);
      width: auto;
      min-width: 190px;
    }

    .more {
      display: block;
      align-self: end;
      padding-bottom: 2px;
      line-height: 18px;
    }
  }
</style>
