<!-- What can take the place of a part: what each one changes, what it costs, and whether it is there. Nothing is changed before somebody chooses one. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { candidates, judge, modulesOf, needsFor, sorted, usesOf, type Added, type Judged, type Order } from '../../market/alternatives.ts';
  import { breather } from '../implants.ts';
  import type { Need } from '../../market/loader.ts';
  import { partsOf } from '../../market/parts.ts';
  import { haveText } from '../../market/stock-text.ts';
  import type { Fit } from '../../sim/engine.ts';
  import type { Bench } from '../bench.svelte.ts';
  import { coreNow, CORE_KEYS } from '../compare.ts';
  import type { Costs } from '../costs.svelte.ts';
  import { isk, number, timeOf } from '../format.ts';
  import { isMutated } from '../sheet.ts';
  import { LATER_TEXTS } from '../latertexts.ts';
  import { eachText, TEXTS, thereText, type Said } from '../texts.ts';
  import Changes from './Changes.svelte';
  import Dialog from './Dialog.svelte';

  let {
    bench,
    costs,
    typeId,
    only = null,
    onpick,
    onclose,
  }: {
    bench: Bench;
    costs: Costs;
    typeId: number;
    /** One of several equal ones, with the name of its slot. */
    only?: { index: number; slot: string } | null;
    onpick: (fit: Fit, said: Said) => void;
    onclose: () => void;
  } = $props();

  const texts = { ...TEXTS.alternatives, ...LATER_TEXTS.alternatives };
  const ORDERS = Object.keys(texts.orders) as Order[];
  const id = $props.id();
  const nameOf = (type: number) => bench.sde.type(type)?.name ?? TEXTS.unnamed.type(type);

  let all = $state(false);
  const every = $derived(usesOf(bench.fit, typeId));
  const uses = $derived(only && !all ? every.filter(({ index, charge }) => index === only.index && !charge) : every);
  /** A charge has no count of its own, its magazine depends on the module. */
  const countOf = (of: typeof uses) => of.reduce((sum, { index, charge }) => sum + (charge ? 0 : (bench.fit.items[index]!.quantity ?? 1)), 0) || 1;
  const count = $derived(countOf(uses));

  let judged = $state.raw<Judged[] | null>(null);
  let done = $state(0);
  /** So many are looked at, null until that is known. */
  let most = $state<number | null>(null);
  $effect(() => {
    const { sde, fit, flown, calc, stats } = bench;
    const [places, type] = [uses, typeId];
    const gone = new AbortController();
    const rest = breather(gone.signal);
    [judged, done, most] = [null, 0, null];
    void (async () => {
      const found: Judged[] = [];
      // The window first. Then the game data make their lists, which takes a while the first time.
      await rest();
      const types = places.length > 0 ? candidates(sde, type, modulesOf(fit, places)) : [];
      most = types.length;
      for (const type of types) {
        await rest();
        try {
          found.push(judge({ sde, fit, flown, calc, stats, fly: (any) => bench.fly(any) }, places, type));
        } catch (error) {
          console.error(error);
        }
        done++;
      }
      await rest();
      judged = found;
    })().catch(() => {
      // Nobody waits for it any more.
    });
    return () => gone.abort();
  });

  const fitting = $derived(judged?.filter(({ fits }) => fits) ?? []);
  const not = $derived(sorted(judged?.filter(({ fits }) => !fits) ?? [], 'similar', () => ({ price: null, owned: false })));
  const old = $derived<Need>({ type: typeId, quantity: partsOf(bench.fit, bench.calc, bench.sde).reduce((sum, { type, quantity }) => (type === typeId ? sum + quantity : sum), 0) });
  const isSold = $derived(!isMutated({ type_id: typeId }, bench.sde));
  /** For what is missing here only what is there helps. */
  let order = $state<Order>(untrack(() => (['none', 'partial'].includes(costs.about(old).answer?.offer.state ?? '') ? 'there' : 'similar')));

  // Asked for in the order in which they are seen, whatever they cost.
  $effect(() => {
    const seen = sorted(fitting, order === 'strong' ? 'strong' : 'similar', () => ({ price: null, owned: false })).flatMap(({ added }) => needsFor(added));
    const wanted = judged && old.quantity > 0 ? [...(isSold ? [old] : []), ...seen] : [];
    const needs = [...new Map(wanted.map((need) => [`${need.type} ${need.quantity}`, need])).values()];
    untrack(() => costs.consider(needs));
  });
  $effect(() => () => costs.consider([]));

  const about = $derived(new Map(fitting.map(({ typeId, added }) => [typeId, added.map((one) => ({ ...one, ...costs.added(one) }))])));
  const waits = $derived(!costs.enough && [...about.values()].flat().some(({ answer }) => !answer || answer.again));
  /** While prices still come the rows would jump. */
  const early = $derived(waits && (order === 'cheap' || order === 'there'));
  const shown = $derived(
    sorted(fitting, early ? 'similar' : order, ({ typeId }) => {
      const all = about.get(typeId)!;
      return { price: totalOf(all), owned: all.every(({ have }) => have?.missing === 0) };
    }),
  );
  const totalOf = (all: { price: number | null }[]) => (all.some(({ price }) => price === null) ? null : all.reduce((sum, { price }) => sum + price!, 0));
  const lists = $derived([shown.filter(({ same }) => same), shown.filter(({ same }) => !same)] as const);
  const status = $derived(
    !judged ? (most === null ? texts.fillWorks : texts.working(done, most)) : most === 0 ? texts.none : judged.length === 0 ? texts.failed : fitting.length === 0 ? texts.noneFits : texts.found(fitting.length, not.length),
  );

  function pick({ typeId: type, fit, notes, skills }: Judged) {
    onpick(fit, [texts.done(number(count), nameOf(type), nameOf(typeId)), texts.more([...notes.map((note) => `${nameOf(type)} ${note}`), ...(skills.length > 0 ? [texts.skills(skills)] : [])])]);
  }
</script>

{#snippet there(need: Need)}
  {const { answer, have, toBuy } = $derived(costs.about(need))}
  {const own = $derived(have && costs.own.known && haveText(have, costs.own.known))}
  {#if toBuy > 0}<small>{#if answer?.offer.state === 'none' || answer?.offer.state === 'partial'}<b class="mark" aria-hidden="true">!</b>{/if}{!answer && costs.enough ? TEXTS.costs.noPrice : thereText({ type: need.type, quantity: toBuy, answer }, bench.sde)}</small>{/if}
  {#if own}<small class="own">{own}</small>{/if}
{/snippet}
{#snippet offer(added: Added[])}
  {const total = $derived(totalOf(added.map((one) => costs.added(one))))}
  {const [first, ...rest] = $derived(added as [Added, ...Added[]])}
  {const { answer, price, toBuy } = $derived(costs.added(first))}
  <div class="offer">
    {#if total !== null}<b>{isk(total)} ISK</b>{:else if price !== null}<b>{isk(price)} ISK</b>{/if}
    {#if answer && answer.offer.found > 0 && toBuy > 1}<small>{eachText(answer.offer)}</small>{/if}
    {@render there(first)}
    {#if first.had > 0}<small>{texts.inFit(number(first.had), number(first.quantity))}</small>{/if}
    {#each rest as one (one.type)}
      {const { price } = $derived(costs.added(one))}
      <small>{texts.moreOf(number(one.quantity), number(one.had), nameOf(one.type))}{#if price !== null}: {isk(price)} ISK{/if}</small>
      {@render there(one)}
    {/each}
  </div>
{/snippet}
{#snippet picture(type: number)}<img src="https://images.evetech.net/types/{type}/icon?size=64" alt="" width="40" height="40" loading="lazy" />{/snippet}

{#snippet option(one: Judged)}
  {const name = $derived(nameOf(one.typeId))}
  <li class="row">
    {@render picture(one.typeId)}
    <div class="part">
      <b>{name}</b>
      {#if one.variant}<small>{texts.variant}</small>{/if}
      {#if one.skills.length > 0}<small><b class="mark" aria-hidden="true">!</b>{texts.skills(one.skills)}</small>{/if}
      {#each one.notes as note (note)}<small><b class="mark" aria-hidden="true">!</b>{note}</small>{/each}
    </div>
    {@render offer(one.added)}
    <div class="changes">
      <Changes changes={one.core} />
      {#if one.facts.length + one.more.length > 0}
        <p class="also">
          {texts.also}
          {#each one.facts as { label, before, after, word } (label)}<span>{label} <b>{after ?? texts.gone}</b>{#if before}{' '}{texts.was(before)}{/if}{#if word}, {word}{/if}</span>{' '}{/each}
          {#each one.more as { key, label, value, word } (key)}<span>{key.startsWith('free.') ? texts.free(label) : label} <b>{value}</b>{' '}{word}</span>{' '}{/each}
        </p>
      {/if}
    </div>
    <button type="button" aria-label={texts.takeThis(name)} onclick={() => pick(one)}>{texts.take}</button>
  </li>
{/snippet}

<Dialog title={texts.title(number(count), nameOf(typeId))} wide {onclose}>
  <div class="all">
    <div class="ways">
      {#if only && every.length > 1}
        <div role="group" aria-labelledby="{id}-where">
          <span id="{id}-where">{texts.where}</span>
          <button type="button" aria-pressed={!all} onclick={() => (all = false)}>{texts.only(only.slot)}</button>
          <button type="button" aria-pressed={all} onclick={() => (all = true)}>{texts.all(countOf(every))}</button>
        </div>
      {/if}
      <div role="group" aria-labelledby="{id}-order">
        <span id="{id}-order">{texts.order}</span>
        {#each ORDERS as one (one)}
          <button type="button" aria-pressed={order === one} title={texts.orderAbout[one]} onclick={() => (order = one)}>{texts.orders[one]}</button>
        {/each}
      </div>
      <p><span role="status">{status}</span> {early ? texts.waitsForPrices : texts.orderAbout[order]}</p>
    </div>
    {#if costs.pausedUntil > 0}<p>{texts.busyUntil(timeOf(costs.pausedUntil))}</p>{/if}
    {#if costs.enough}<p>{texts.resting}</p>{/if}
    {#if costs.stockWaits}<p>{TEXTS.costs.ownLoading}</p>{/if}

    <section class="row now" aria-label={texts.now}>
      {@render picture(typeId)}
      <div class="part">
        <small>{texts.now}</small>
        <b>{nameOf(typeId)}</b>
      </div>
      {#if isSold}{@render offer([{ ...old, had: 0 }])}{:else}<div></div>{/if}
      <dl class="values">
        {#each coreNow({ stats: bench.stats, sheet: bench.sheet, implants: [] }) as value, i (CORE_KEYS[i])}
          <div><dt>{texts.columns[i]}</dt><dd>{value}</dd></div>
        {/each}
      </dl>
    </section>

    {#if lists[0].length > 0}
      <ul aria-label={texts.list(lists[0].length)}>
        {#each lists[0] as one (one.typeId)}{@render option(one)}{/each}
      </ul>
    {/if}
    {#if lists[1].length > 0}
      <section aria-labelledby="{id}-other">
        <h3 id="{id}-other">{texts.otherJob}</h3>
        <ul>
          {#each lists[1] as one (one.typeId)}{@render option(one)}{/each}
        </ul>
      </section>
    {/if}
    {#if not.length > 0}
      <section aria-labelledby="{id}-not">
        <h3 id="{id}-not">{texts.notFitting(not.length)}</h3>
        <ul class="not">
          {#each not as one (one.typeId)}<li><b>{nameOf(one.typeId)}</b><small>{one.reasons.join('. ')}</small></li>{/each}
        </ul>
      </section>
    {/if}
  </div>
</Dialog>

<style>
  .all {
    display: grid;
    gap: 8px;
    align-content: start;
    padding: 10px 16px 18px;
    overflow-y: auto;
  }

  .ways,
  .ways > div {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 24px;
    align-items: center;
  }

  .ways > div {
    gap: 6px;
  }

  .ways button {
    color: var(--cream);
    background: var(--wall);
    border-color: var(--outline);
  }

  .ways button[aria-pressed='true'] {
    color: var(--ink);
    background: var(--lamp);
  }

  p {
    margin: 0;
    font-size: 15px;
    line-height: 1.25;
  }

  ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr) minmax(0, 210px) minmax(0, 610px) 98px;
    gap: 6px 12px;
    align-items: center;
    padding: 6px 10px;
    line-height: 1.2;
    background: var(--wall);
    border-radius: calc(8px * var(--round));
  }

  .now {
    box-shadow: inset 0 0 0 2px var(--lamp);
  }

  .part,
  .offer {
    display: grid;
    gap: 2px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  small {
    font-size: 14px;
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

  .values {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(104px, 1fr));
    gap: 4px;
    margin: 0;
  }

  .values div {
    padding-left: 12px;
  }

  dt {
    font-size: 13px;
  }

  dd {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .also {
    margin-top: 4px;
    font-size: 14px;
  }

  .also span {
    display: inline-block;
    margin-right: 14px;
  }

  h3 {
    margin: 8px 0 6px;
    font-size: 18px;
  }

  .not li {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 16px;
    justify-content: space-between;
    padding: 6px 10px;
    background: var(--wall);
    border-left: 5px solid var(--coral);
    border-radius: calc(6px * var(--round));
  }

  @media (max-width: 1100px) {
    .row {
      grid-template-columns: 40px minmax(0, 1fr) auto;
    }

    .offer {
      grid-column: 1 / -1;
      grid-row: 2;
    }

    .changes,
    .values {
      grid-column: 1 / -1;
    }

    .row > button {
      grid-row: 1;
      grid-column: 3;
    }
  }
</style>
