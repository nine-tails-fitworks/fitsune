<!-- One proposal: the words are of the AI, the numbers of the engine. -->
<script module lang="ts">
  import { texts } from '../../i18n.ts';

  const TEXTS = texts({
    de: {
      repair: 'Reparatur', stable: 'stabil', drains: 'leert sich', price: 'Preis', stock: 'Bestand', unknown: 'unbekannt',
      have: (have: number, of: number) => `${have} von ${of} Teilen`,
      cannot: 'Noch nicht fliegbar', lacks: (first: string, more: number) => `, es fehlt ${first}${more > 0 ? ` und ${more} mehr` : ''}`,
      missing: 'Teile, die dir fehlen', goOn: 'Damit weiterarbeiten', open: 'In den Fittings öffnen', save: 'In die Fittings',
    },
    en: {
      repair: 'Repair', stable: 'stable', drains: 'runs out', price: 'Price', stock: 'Stock', unknown: 'unknown',
      have: (have, of) => `${have} of ${of} parts`,
      cannot: 'Cannot be flown yet', lacks: (first, more) => `, missing: ${first}${more > 0 ? ` and ${more} more` : ''}`,
      missing: 'Parts you lack', goOn: 'Continue with it', open: 'Open in the fittings', save: 'Add to fittings',
    },
  });
</script>

<script lang="ts">
  import { enhance } from '../../forms.ts';
  import ShipImage from '../../art/ShipImage.svelte';
  import { number } from '../../bench/format.ts';
  import type { ShownCard } from '../card.ts';
  import { LIBRARY_TEXTS } from '../../library/texts.ts';
  import { ADVISOR_TEXTS } from '../texts.ts';

  let { card, question, fitId, open, hasFailed, plain = false, lang }: { card: ShownCard; /** That has proposed it. */ question: string; /** Where it lies in the own fittings. */ fitId: string | undefined; /** The skills and implants the values are for, as its page takes them in its address. */ open: string; /** No card could be calculated, and the page says why. */ hasFailed: boolean; /** Of an earlier answer, whose values nobody has asked for. */ plain?: boolean; /** Of its words, when it is not the one of the page. */ lang?: string | undefined } = $props();
  const { now } = $derived(card);
  const lacks = $derived(now && ADVISOR_TEXTS.lacks(now.price));
</script>

<li class="card">
  <div class="head">
    {#if now}<ShipImage typeId={now.ship} name={card.name} size={128} />{/if}
    <div>
      <h3>{card.name}</h3>
      {#if card.role}<p class="role" {lang}>{card.role}</p>{/if}
    </div>
  </div>
  {#if now}
    <dl>
      <div><dt>DPS</dt><dd>{number(now.dps)}</dd></div>
      <div><dt>EHP</dt><dd>{number(now.ehp)}</dd></div>
      <div><dt>{TEXTS.repair}</dt><dd>{number(now.repair)} <small>EHP/s</small></dd></div>
      <div><dt>Capacitor</dt><dd class="word">{now.capStable ? TEXTS.stable : TEXTS.drains}</dd></div>
      <div><dt>{TEXTS.price}</dt><dd class="word">{ADVISOR_TEXTS.price(now.price)}{#if lacks}<small class="lacks">{lacks}</small>{/if}</dd></div>
      <div><dt>{TEXTS.stock}</dt><dd class="word">{now.stock ? TEXTS.have(now.stock.have, now.stock.of) : TEXTS.unknown}</dd></div>
    </dl>
    {#if now.mutated}<p>{LIBRARY_TEXTS.mutated}</p>{/if}
    {#if now.lacks.length > 0}
      <details>
        <summary><b>{TEXTS.cannot}</b>{TEXTS.lacks(now.lacks[0]!, now.lacks.length - 1)}</summary>
        <ul>{#each now.lacks as lack (lack)}<li>{lack}</li>{/each}</ul>
      </details>
    {/if}
  {:else if !hasFailed && !plain}
    <p>{ADVISOR_TEXTS.unreadable}</p>
  {/if}
  {#if card.reason}<p class="reason" {lang}>{card.reason}</p>{/if}
  <div class="foot">
    {#if now?.stock && now.stock.missing.length > 0}
      <details>
        <summary>{TEXTS.missing}</summary>
        <ul>{#each now.stock.missing as { name, quantity } (name)}<li>{number(quantity)} × {name}</li>{/each}</ul>
      </details>
    {/if}
    {#if now || plain}<p class="links"><a href="/werkbank?frage={question}&vorschlag={card.ref}">{TEXTS.goOn}<span class="hidden">: {card.name}</span></a></p>{/if}
    {#if fitId}
      <p class="links"><a href="/fits/{fitId}{open}">{TEXTS.open}<span class="hidden">: {card.name}</span></a></p>
    {:else if now || plain}
      <form method="post" action="?/save" {@attach enhance()}>
        <input type="hidden" name="question" value={question} />
        <input type="hidden" name="ref" value={card.ref} />
        <button>{TEXTS.save}<span class="hidden">: {card.name}</span></button>
      </form>
    {/if}
  </div>
</li>

<style>
  .card {
    /* What is only read out must not make the page higher. */
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .head {
    display: grid;
    grid-template-columns: 60px minmax(0, 1fr);
    gap: 10px;
    align-items: center;
  }

  .head > :only-child {
    grid-column: 1 / -1;
  }

  h3 {
    margin: 0;
    font-size: 18px;
    line-height: 1.15;
  }

  p {
    margin: 0;
    font-size: 15px;
    line-height: 1.25;
  }

  dl {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px 10px;
    margin: 0;
  }

  dt {
    font-size: 13px;
    line-height: 1.2;
  }

  dd {
    margin: 0;
    font: 700 20px / 1.1 var(--numbers);
  }

  dd small,
  .word {
    font-size: 16px;
  }

  .word .lacks {
    display: block;
    font: 400 14px / 1.2 var(--text);
  }

  summary {
    min-height: 44px;
    align-content: center;
    font-size: 15px;
    line-height: 1.2;
    cursor: pointer;
  }

  ul {
    margin: 0;
    padding-left: 20px;
    font-size: 15px;
  }

  /* What is missing and the button share a line, until the list opens. */
  .foot {
    display: flex;
    flex-wrap: wrap;
    gap: 0 12px;
    align-items: center;
    margin-top: auto;
  }

  .foot details[open] {
    flex-basis: 100%;
  }

  form,
  .links:last-child {
    margin-left: auto;
  }
</style>
