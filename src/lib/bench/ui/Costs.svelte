<!-- What the parts cost and where they are to be had. A click on a trade hub chooses it. -->
<script lang="ts">
  import type { Sde } from '@eveshipfit/sde-loader';
  import { tick, untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { page } from '$app/state';
  import { tag } from '../../i18n.ts';
  import { isMissing, type Row } from '../../market/parts.ts';
  import type { OwnPlace } from '../../market/places.ts';
  import { ageText, countText, haveText, loadingText, placeText, withoutText } from '../../market/stock-text.ts';
  import { TRADE_HUBS, type Costs } from '../costs.svelte.ts';
  import { isk, leftText, number, shortSum, sumWord, whatDiffers } from '../format.ts';
  import Drop from './Drop.svelte';
  import Icon from './Icon.svelte';
  import { costSentence, costText, eachText, isSum, lackText, TEXTS, thereText } from '../texts.ts';

  let {
    costs,
    sde,
    lacking,
    onother,
    onfill,
  }: {
    costs: Costs;
    sde: Sde;
    /** What the pilot has not trained, for each type. */
    lacking?: Map<number, string[]>;
    /** Shows what can take the place of a type. */
    onother?: (typeId: number) => void;
    /** Looks for something for everything that is missing. */
    onfill?: () => void;
  } = $props();

  /** Those of the account, from the page. Null for a visitor. */
  const own = $derived((page.data['places'] as OwnPlace[] | null | undefined) ?? null);
  $effect(() => {
    const places = own;
    untrack(() => costs.offer(places));
  });
  $effect(() => {
    const stamp = own && String(page.data['stamp'] ?? '');
    // With a new answer there may be other parts left to buy.
    void costs.own.known;
    untrack(() => costs.account(stamp));
  });
  const owned = $derived(costs.own.known);
  const stock = $derived(costs.stock);
  const haves = $derived(new Map(stock?.parts.map((have) => [have.type, have])));
  const complete = $derived(stock?.parts.filter(({ missing }) => missing === 0).length ?? 0);
  const covered = $derived(costs.useStock ? (stock?.parts.filter(({ missing }) => missing === 0) ?? []) : []);

  const offered = $derived(stock !== null && (costs.useStock || owned!.assets.length > 0));

  /** So many of them stand before the fold. */
  const FIRST = 3;
  /** The category of all hulls. */
  const SHIPS = 6;
  const texts = TEXTS.costs;
  const id = $props.id();
  let section: HTMLElement;
  let fold = $state<HTMLElement>();
  let heading: HTMLElement;
  /** There all panels are in sight at once, and there is no room for the whole list. */
  const wide = new MediaQuery('(min-width: 1800px)');
  let unfolded = $derived(!wide.current);

  const labels = $derived(whatDiffers((costs.compared ?? []).map(({ name }) => name)));
  const cost = $derived(costs.shown);
  const gaps = $derived(onfill !== undefined && cost !== null && cost.missing > 0 && cost.state !== 'first');
  const needsCare = (row: Row) => isMissing(row) || row.unbuyable !== undefined;
  const first = $derived(cost?.rows.filter(needsCare).slice(0, FIRST) ?? []);
  const others = $derived(cost?.rows.slice(first.length) ?? []);
  const minutes = $derived(cost?.at == null ? null : Math.max(0, Math.floor((costs.now - cost.at) / 60_000)));
  const reason = $derived.by(() => {
    if (!cost || cost.unknown === 0) return '';
    if (cost.why) return `${texts.why[cost.why]}${cost.state === 'done' ? '' : ` ${texts.byItself}`}`;
    return cost.state === 'again' ? texts.waiting : '';
  });

  /** Somebody has asked for something here, and hears what has come of it. A change of the fit is not read out. */
  let asked = $state(false);
  let said = $state('');
  /** The button was pressed: from when the prices are is said until something else is wanted. */
  let pressed = $state(false);
  const from = $derived(cost?.at == null ? null : new Date(cost.at).toLocaleTimeString(tag(), { hour: '2-digit', minute: '2-digit' }));
  $effect(() => {
    if (!asked || !cost || cost.state !== 'done') return;
    asked = false;
    said = `${costSentence(cost, costs.placeName, costs.without)}. ${reason}${pressed ? ` ${texts.asked(from)}` : ''}`;
  });
  function choose(place: string) {
    [asked, said, pressed] = [true, '', false];
    costs.choose(place);
  }
  function retry() {
    [asked, said, pressed] = [true, '', true];
    costs.retry();
  }

  function watch(element: HTMLElement) {
    const observer = new IntersectionObserver(([entry]) => costs.see(entry!.isIntersecting));
    observer.observe(element);
    return () => {
      observer.disconnect();
      costs.see(false);
    };
  }

  /** Beside the other panels the box ends below this line. So it goes to the top of the box, and the parts have the rest. */
  $effect(() => {
    const box = section.closest('.panel');
    if (wide.current && unfolded && fold && box) box.scrollTop += fold.getBoundingClientRect().top - box.getBoundingClientRect().top;
  });

  export function focus() {
    unfolded = true;
    heading.focus({ preventScroll: true });
    // Beside the others it lies low, and what has just unfolded is still below.
    if (wide.current) {
      return void tick().then(() => {
        section.scrollIntoView({ block: 'nearest' });
        // Its box has gone to the line of the parts.
        heading.scrollIntoView({ block: 'nearest' });
      });
    }
    const { top, bottom } = heading.getBoundingClientRect();
    const { scrollPaddingTop } = getComputedStyle(document.documentElement);
    if (top < parseFloat(scrollPaddingTop) || bottom > innerHeight / 2) heading.scrollIntoView({ block: 'start' });
  }
</script>

{#snippet position(row: Row)}
  {const offer = $derived(row.answer?.offer)}
  {const have = $derived(haves.get(row.type))}
  {const text = $derived(have && owned && haveText(have, owned))}
  {const skills = $derived(lacking?.get(row.type))}
  {const name = $derived(sde.type(row.type)?.name ?? TEXTS.unnamed.type(row.type))}
  <!-- The hull is the fit itself. -->
  {const other = $derived(onother && sde.type(row.type)?.categoryId !== SHIPS ? () => onother(row.type) : null)}
  {const offers = $derived(isMissing(row) || skills !== undefined)}
  <li class={{ lacks: needsCare(row), with: other }}>
    <span class="name">{number(row.quantity)} × {name}</span>
    <span class="sum">{offer && offer.found > 0 ? `${isk(offer.total)} ISK` : ''}</span>
    <small class="there">{#if needsCare(row)}<b class="mark" aria-hidden="true">!</b>{/if}{thereText(row, sde)}</small>
    <small class="each">{offer && offer.found > 0 ? eachText(offer) : ''}</small>
    {#if text}<small class="have">{text}</small>{/if}
    {#if skills}<small class="have"><b class="mark" aria-hidden="true">!</b>{TEXTS.alternatives.skills(skills)}</small>{/if}
    {#if other}
      <button type="button" class={['other', { offers }]} title={TEXTS.alternatives.openFor(name)} aria-label={TEXTS.alternatives.openFor(name)} onclick={other}><Icon name="other" />{#if offers}{TEXTS.alternatives.open}{/if}</button>
    {/if}
  </li>
{/snippet}

{#snippet lacks()}{#if first.length > 0}<ul class="first">{#each first as row (row.type)}{@render position(row)}{/each}</ul>{/if}{/snippet}

{#snippet fill()}<button type="button" class="fill" title={TEXTS.alternatives.fill} aria-label={TEXTS.alternatives.fill} onclick={onfill}><Icon name="other" /><span>{TEXTS.alternatives.fill}</span></button>{/snippet}

<section aria-labelledby="{id}-title" class={{ many: labels.length > 5, gaps }} bind:this={section}>
  <div class="top">
    <h2 id="{id}-title" tabindex="-1" title={costs.placeName} bind:this={heading}>{texts.title(costs.placeName)}</h2>
    <div class="ways">
      {#if gaps && wide.current}{@render fill()}{/if}
      {#if cost}<button type="button" title={texts.retry} aria-label={texts.retry} onclick={retry}><Icon name="again" /><span class="word">{texts.retryShort}</span></button>{/if}
      {#if own}
        <a class="button" href="/einkauf/plaetze" title={texts.choose} aria-label={texts.choose}><Icon name="place" /><span class="word">{texts.chooseShort}</span></a>
      {:else}
        <Drop label={texts.choose}>
          {#snippet face()}<Icon name="place" /><span class="word">{texts.chooseShort}</span>{/snippet}
          {#snippet children()}
            <fieldset>
              <legend>{texts.chooseHere}</legend>
              {#each TRADE_HUBS as { id, name } (id)}
                {const on = $derived(costs.places.some((place) => place.id === id))}
                {const last = $derived(on && costs.places.length === 1)}
                <label><input type="checkbox" checked={on} disabled={last} onchange={(event) => costs.chooseHub(id, event.currentTarget.checked)} />{name}{#if last}<small>{texts.lastOne}</small>{/if}</label>
              {/each}
              <p>{texts.chooseNote}</p>
            </fieldset>
          {/snippet}
        </Drop>
      {/if}
    </div>
  </div>
  <p class="hidden" role="status">{said}</p>
  {#if cost && costs.compared}
    <p class="total">
      {#if cost.priced > 0 || !cost.atLeast}
        {sumWord(cost)} <b>{shortSum(cost)} ISK</b>{leftText(cost).replace(', ', '')}
      {:else}
        <b>{costText(cost)}</b>
      {/if}
      <span>
        {#if cost.state !== 'first' && cost.missing > 0}<strong>{texts.missingLong(cost.missing)}</strong>{/if}
        {#if cost.state === 'first'}{texts.loadingPart}{:else if cost.unknown > 0}{texts.unclearLong(cost.unknown)}{:else if cost.missing === 0}{texts.completeLong}{#if costs.without > 0}<span class="without">, {texts.without(costs.without)}</span>{/if}{/if}
        {#if cost.about}<small>{texts.partlyCounted}</small>{/if}
        {#if minutes !== null}<small>{texts.age(minutes)}</small>{/if}
      </span>
    </p>
    {#if reason}
      <p>{reason}</p>
    {/if}
    {#if pressed && cost.state === 'done' && !reason}<p>{texts.asked(from)}</p>{/if}
    {#if costs.compared.length > 1}<div class="places" role="group" aria-label={texts.places} {@attach watch}>
      {#each costs.compared as { id, name, cost: own }, i (id)}
        <!-- The same number as in the head. -->
        {const cost = $derived(id === costs.place && costs.shown ? costs.shown : own)}
        {const late = $derived(cost.state === 'first')}
        {const rests = $derived(late && costs.resting && id !== costs.place)}
        <button type="button" aria-pressed={id === costs.place} title={rests ? texts.title(name) : costSentence(cost, name, costs.without)} onclick={() => choose(id)}>
          <span class="name">{#if labels[i] === name}{name}{:else}<span class="hidden">{name}</span><span aria-hidden="true">{labels[i]}</span>{/if}</span>
          <b>{#if cost.about}<i>{sumWord(cost)}&nbsp;</i>{shortSum(cost)}{:else}{rests && cost.priced === 0 ? texts.nothing : costText(cost)}{#if isSum(cost)}<i>&nbsp;ISK</i>{/if}{/if}</b>
          <small class={{ lacking: !late && cost.missing > 0 }}>{cost.why === 'access' ? texts.noAccess : (lackText(cost) ?? (late && !rests ? texts.loadingPart : cost.atLeast ? '\u00a0' : texts.complete))}</small>
        </button>
      {/each}
    </div>{/if}
    {#if costs.resting}<p>{texts.resting(costs.placeName)}</p>{/if}
    {#if cost.rows.length === 0 && covered.length > 0}<p>{texts.ownAll}</p>{/if}
    {#if gaps && !wide.current}{@render fill()}{/if}
    <!-- One line with the way to the parts: whatever is missing, all of it stays in sight, and only the parts scroll. -->
    {#if costs.worn > 0}
      {const [short, more] = $derived(texts.worn(costs.worn))}
      <label class="beside" title="{short} {more}"><input type="checkbox" checked={costs.withWorn} onchange={(event) => costs.countWorn(event.currentTarget.checked)} /><span class="short">{short} <span class="more">{more}</span></span></label>
    {/if}
    {#if offered}
      <label class="beside"><input type="checkbox" checked={costs.useStock} onchange={(event) => costs.countStock(event.currentTarget.checked, costs.withFitted)} />{texts.ownUse}</label>
    {/if}
    {#if others.length > 0 || own}
      <details class="fold" bind:open={unfolded} bind:this={fold}>
        <!-- Its end can be cut off. -->
        <summary>
          {[costs.stockWaits ? texts.ownLoadingShort : own && costs.own.ended && texts.ownEndedShort, cost.rows.length > 0 && (costs.useStock ? texts.others : texts.all)(cost.rows.length), stock && texts.ownShort(complete)].filter(Boolean).join(', ') || texts.own}
        </summary>
        {#if unfolded}{@render lacks()}{/if}
        <ul>{#each others as row (row.type)}{@render position(row)}{/each}</ul>
        {#if own}
          <p class="own links">
            {#if stock && owned?.at}
              <b>{texts.own}:</b> {countText(stock.parts)}{#if stock.at}, {texts.ownAt(placeText(owned, stock.at))}{/if}{#if costs.unasked > 0}, {texts.ownUnasked(costs.unasked)}{/if}.
              <small>{[ageText(owned.at, costs.now), loadingText(owned), withoutText(owned)].filter(Boolean).join('. ')}</small>
            {:else if costs.own.failed}{texts.ownFailed}
            {:else if !owned || owned.pending}{texts.ownLoading}
            {:else}{texts.ownUnknown} <a href="/crew">{texts.ownAllow}</a>{/if}
            {#if costs.own.ended}{#if owned?.at}{texts.ownEnded} {/if}<button type="button" onclick={() => costs.own.retry()}>{texts.ownAgain}</button>{/if}
          </p>
        {/if}
        {#if stock && (costs.withFitted || owned?.assets.some(({ fitted }) => fitted))}
          <label><input type="checkbox" checked={costs.withFitted} onchange={(event) => costs.countStock(costs.useStock, event.currentTarget.checked)} />{texts.ownFitted}</label>
        {/if}
        <p>{#if !cost.atLeast}{texts.exactly(isk(cost.total))}{/if} {texts.howCounted}</p>
        {#if covered.length > 0 && owned}
          <p><b>{texts.ownCovered}</b></p>
          <ul>
            {#each covered as have (have.type)}
              <li><span class="name">{number(have.quantity)} × {sde.type(have.type)?.name ?? TEXTS.unnamed.type(have.type)}</span><small class="have">{haveText(have, owned)}</small></li>
            {/each}
          </ul>
        {/if}
      </details>
    {/if}
    {#if !unfolded || (others.length === 0 && !own)}{@render lacks()}{/if}
  {/if}
</section>

<style>
  section {
    padding: 6px 12px 8px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .top {
    justify-content: space-between;
    margin: 0;
  }

  .ways {
    display: flex;
    flex: none;
    gap: 6px;
  }

  .ways > :global(:is(button, a)) {
    display: flex;
    gap: 6px;
    align-items: center;
    min-height: 44px;
    padding: 4px 8px;
    font-size: 15px;
    font-weight: 600;
    color: var(--cream);
    text-decoration: none;
    background: var(--wall);
    border: 2px solid var(--outline);
    border-radius: calc(8px * var(--round));
  }

  .ways > :global(:is(button, a):hover) {
    color: var(--ink);
    background: var(--cream);
  }

  fieldset {
    margin: 0;
    padding: 6px 8px;
    border: 0;
  }

  legend {
    padding: 0;
    font-weight: 700;
  }

  label small {
    margin-left: 8px;
  }

  @media (max-width: 480px) {
    .word {
      display: none;
    }
  }

  h2:focus {
    outline: none;
  }

  p {
    margin: 4px 0;
    font-size: 15px;
    line-height: 1.25;
  }

  .total {
    display: flex;
    flex-wrap: wrap;
    gap: 0 6px;
    align-items: baseline;
    margin: 0 0 4px;
  }

  .total b {
    font: 700 25px / 1.1 var(--numbers);
    color: var(--lamp);
  }

  .total > span {
    margin-left: auto;
  }

  strong {
    padding: 0 6px;
    color: var(--ink);
    background: var(--coral);
    border-radius: calc(4px * var(--round));
  }

  small {
    font-size: 14px;
    line-height: 1.2;
  }

  /* Chooser and comparison in one. */
  .places {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(84px, 1fr));
    gap: 4px;
  }

  .places button {
    display: grid;
    justify-items: center;
    min-width: 0;
    padding: 2px 0;
    line-height: 1.15;
    color: var(--cream);
    white-space: nowrap;
    background: var(--wall);
    border-color: var(--outline);
  }

  .places button:hover {
    background: var(--floor);
  }

  .places button[aria-pressed='true'] {
    border-color: var(--lamp);
    box-shadow: inset 0 0 0 1px var(--lamp);
  }

  .places button[aria-pressed='true'] > span {
    padding: 0 6px;
    color: var(--ink);
    background: var(--lamp);
    border-radius: calc(4px * var(--round));
  }

  /* Names of stations and structures are long. All of it is in the title and above. */
  .places .name {
    display: -webkit-box;
    max-width: 100%;
    overflow: hidden;
    white-space: normal;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .places span,
  .places small {
    font-size: 14px;
  }

  .places small {
    font-weight: 400;
  }

  .places i {
    font: 600 11px var(--text);
  }

  .places b {
    font: 600 17px / 1.2 var(--numbers);
  }

  .places .lacking {
    font-weight: 700;
  }

  .fill {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: center;
    width: 100%;
    margin-top: 4px;
  }

  /* Two rows of places, where the panel is only as high as the ring leaves it: name and sum share the line with the buttons. */
  @media (min-width: 1800px) {
    .many {
      padding-block: 4px;
    }

    /* There the way to fill the gaps stands in the same line. */
    .many .word,
    .gaps .word,
    .many .fill span {
      display: none;
    }

    .fill {
      width: auto;
      margin: 0;
    }

    /* The switch beside the parts says the same. */
    .without {
      display: none;
    }

    .beside {
      float: left;
      gap: 6px;
      margin-right: 8px;
      font-size: 15px;
      white-space: nowrap;
    }

    .short::before {
      content: '+ ' / '';
    }

    /* Still read out, and in the title. */
    .more {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }

    .fold {
      margin-top: 0;
    }

    /* The room the switches leave. */
    .fold > summary {
      margin: 0 -12px 0 0;
      padding: 0 12px 0 0;
      overflow: hidden;
      font-size: 15px;
      line-height: 44px;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .fold > :global(:not(summary)),
    .first {
      clear: both;
    }

    .many {
      position: relative;
    }

    .many .top {
      flex-wrap: nowrap;
      align-items: start;
    }

    .many h2 {
      margin-right: 110px;
      overflow: hidden;
      font-size: 16px;
      line-height: 18px;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    .many .total {
      margin-block: -28px 2px;
      padding-right: 112px;
    }

    .many.gaps .total {
      padding-right: 162px;
    }

    /* At the end of the line of the name. */
    .many .total small {
      position: absolute;
      top: 5px;
      right: 124px;
    }

    .many.gaps .total small {
      right: 174px;
    }

    .many .places button {
      min-height: 44px;
      padding: 0;
      line-height: 1;
    }

    .many .places .name {
      display: block;
      font: 600 14px / 1 var(--numbers);
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    .many .places b {
      font-size: 16px;
      line-height: 1;
    }

    .many .places small {
      font-size: 12px;
    }
  }

  ul {
    display: grid;
    gap: 3px;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0 12px;
    padding: 2px 10px 4px;
    line-height: 1.2;
    background: var(--wall);
    border-radius: calc(6px * var(--round));
  }

  .with {
    grid-template-columns: minmax(0, 1fr) auto auto;
    padding-right: 2px;
  }

  .with .have {
    grid-column: 1 / 3;
  }

  .other {
    display: flex;
    grid-row: 1 / span 2;
    grid-column: 3;
    gap: 4px;
    align-items: center;
    align-self: center;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    padding: 2px;
    font-size: 14px;
    color: var(--cream);
    background: none;
    border-color: transparent;
  }

  /* On a phone the button has a line of its own, or the words beside it would break in the middle. */
  @media (max-width: 480px) {
    .with {
      grid-template-columns: minmax(0, 1fr) auto;
      padding-right: 10px;
    }

    .other {
      grid-row: auto;
      grid-column: 1 / -1;
      justify-self: end;
    }
  }

  .offers {
    padding: 2px 8px;
    border-color: var(--lamp);
  }

  .other:hover {
    color: var(--ink);
    background: var(--cream);
  }

  .lacks {
    border-left: 5px solid var(--coral);
  }

  .name {
    font-weight: 600;
  }

  .sum,
  .each {
    text-align: end;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .sum {
    font-weight: 600;
  }

  .mark {
    display: inline-block;
    width: 18px;
    margin-right: 6px;
    line-height: 18px;
    color: var(--ink);
    text-align: center;
    background: var(--coral);
    border-radius: 50%;
  }

  .have {
    grid-column: 1 / -1;
    overflow-wrap: anywhere;
  }

  .own small {
    margin-left: 4px;
  }


  .fold {
    margin-top: 2px;
  }

  .fold[open] {
    padding-bottom: 2px;
  }

  .fold ul {
    margin: 0 -12px;
  }
</style>
