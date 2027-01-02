<!-- Looks for something that can be had for everything that is missing, and says what the whole fit is like with it. Changes nothing by itself. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { fillGaps, fillSome, lostCharges, needsFor, optionsFor, type Added, type Filled, type Judged } from '../../market/alternatives.ts';
  import { breather } from '../implants.ts';
  import type { Need } from '../../market/loader.ts';
  import { isMissing } from '../../market/parts.ts';
  import { haveText } from '../../market/stock-text.ts';
  import type { Fit } from '../../sim/engine.ts';
  import type { Bench } from '../bench.svelte.ts';
  import { changesOf, MORE_KEYS } from '../compare.ts';
  import type { Costs } from '../costs.svelte.ts';
  import { isk, number, sumText, timeOf } from '../format.ts';
  import { LATER_TEXTS } from '../latertexts.ts';
  import { TEXTS, thereText, type Said } from '../texts.ts';
  import Changes from './Changes.svelte';
  import Dialog from './Dialog.svelte';

  let { bench, costs, onpick, onclose }: { bench: Bench; costs: Costs; onpick: (fit: Fit, said: Said) => void; onclose: () => void } = $props();

  /** So many options of each gap are asked for at once. The others only when none of them can be had or goes with the rest. */
  const STEP = 8;
  /** More questions than this are not worth it. */
  const MOST_ASKED = 200;
  type Found = Awaited<ReturnType<typeof fillGaps>>;
  const texts = { ...TEXTS.alternatives, ...LATER_TEXTS.alternatives };
  const nameOf = (type: number) => bench.sde.type(type)?.name ?? TEXTS.unnamed.type(type);

  let options = $state.raw<Map<number, Judged[]> | null>(null);
  let owned = $state.raw<number[]>([]);
  /** Parts of the fit nobody knows of whether they are there. */
  let unsure = $state.raw<number[]>([]);
  /** For all gaps. The rows are those of it, whatever is chosen. */
  let result = $state.raw<Found | null>(null);
  /** Gaps that shall stay. */
  let off = $state.raw(new Set<number>());
  /** The box of a row stays then, also when it is the only one left. */
  let hasPicked = $state(false);
  /** `blind`: not everything that was looked at has an answer. */
  let some = $state.raw<{ chosen: Filled['swaps']; found: Found; blind: boolean } | null>(null);
  /** The choice waits for prices. */
  let asks = $state(false);
  let failed = $state(false);
  let steps = $state(1);
  /** What is missing is being asked for once more. */
  let waits = $state(false);
  $effect(() => {
    if (waits && costs.shown?.state === 'done') waits = false;
  });
  /** Other quantities, when one type is the answer to two gaps. */
  let more = $state.raw<Need[]>([]);
  /** Of those not more than this. */
  let room = STEP;

  /** What the account has comes later than the prices, or has changed. */
  const stock = $derived(costs.stock?.parts.map(({ type, missing }) => `${type} ${missing}`).join() ?? '');
  /** Until then the rows are those from before the stock. */
  const settled = $derived(costs.shown?.state !== 'first');
  let counted: string | null = null;
  /** What was there to be seen has been worked out once more. */
  let renewed = $state(false);
  $effect(() => {
    const { sde, fit, flown, calc, stats } = bench;
    void costs.place;
    if (waits) return;
    if (counted !== null && counted !== stock && untrack(() => result)) renewed = true;
    counted = stock;
    const gone = new AbortController();
    const rest = breather(gone.signal);
    [options, result, failed, steps, more, room] = [null, null, false, 1, [], STEP];
    if (!settled) return;
    const rows = untrack(() => costs.shown?.rows ?? []);
    unsure = rows.flatMap(({ type, answer }) => (answer?.offer.state === 'unknown' ? [type] : []));
    // With the stock taken off, a row is what is left to buy, and having that many says nothing.
    const missing = rows.filter(isMissing).map(({ type, quantity }) => ({ type, enough: untrack(() => !costs.useStock && costs.about({ type, quantity }).have?.missing === 0) }));
    owned = missing.flatMap(({ type, enough }) => (enough ? [type] : []));
    void (async () => {
      const found = new Map<number, Judged[]>();
      const gaps = missing.flatMap(({ type, enough }) => (enough ? [] : [type]));
      for (const { type, enough } of missing) {
        if (!enough) found.set(type, await optionsFor({ sde, fit, flown, calc, stats, fly: (any) => bench.fly(any) }, type, rest, gaps));
      }
      options = found;
    })().catch((error: unknown) => {
      if (gone.signal.aborted) return;
      console.error(error);
      failed = true;
    });
    return () => gone.abort();
  });

  /** One of each gap after the other, so that none waits for all of another. */
  const needs = $derived.by<Need[]>(() => {
    if (!options) return [];
    const seen = new Set<string>();
    return [...Array.from({ length: steps * STEP }, (_, i) => [...options!.values()].flatMap((all) => all[i] ?? [])).flat().flatMap(({ added }) => needsFor(added)), ...more].filter(({ type, quantity }) => {
      const key = `${type} ${quantity}`;
      return !seen.has(key) && seen.add(key);
    });
  });
  $effect(() => {
    // A price that is only guessed becomes exact.
    const wanted = [...needs, ...needsFor(filled?.added ?? [])];
    untrack(() => costs.consider(wanted));
  });
  $effect(() => () => costs.consider([]));

  const known = $derived(
    options !== null && (costs.enough || needs.every((need) => { const { answer } = costs.about(need); return answer && !answer.again; })) && costs.knowsStock(needs),
  );
  /** Of what might take the place of something. */
  const theirs = $derived(needs.map((need) => costs.about(need).have?.missing).join());
  /** The same when `result` was found. A choice can ask for more, and that is no news about these. */
  let before = new Map<Need, number | undefined>();
  $effect(() => {
    void theirs;
    untrack(() => {
      if (result && stock && [...before].some(([need, missing]) => costs.about(need).have?.missing !== missing)) [result, renewed] = [null, true];
    });
  });

  const whole = $derived(result && 'fit' in result ? result : null);
  const rows = $derived(whole?.swaps ?? []);
  const hasBoxes = $derived(rows.length > 1 || hasPicked);
  const chosen = $derived(rows.filter(({ from }) => !off.has(from)));
  /** Whatever changes in the answers, also in the exact ones for what is shown with a guess. */
  const answers = $derived.by(() => `${costs.enough} ${[...needs, ...needsFor(filled?.added ?? [])].map((need) => { const { answer } = costs.about(need); return `${answer?.offer.state} ${answer?.again}`; }).join()}`);
  function pick(gap: number, on: boolean) {
    [hasPicked, failed, asks] = [true, false, false];
    off = on ? new Set([...off].filter((one) => one !== gap)) : new Set([...off, gap]);
    room = more.length + STEP;
  }
  $effect(() => {
    // With these known already, `known` stays as it is.
    void [needs, theirs, answers];
    const [all, picked] = [whole?.swaps, chosen];
    if (waits || failed || (result ? picked.length === 0 || picked.length === rows.length : !known)) return;
    const gone = new AbortController();
    void untrack(async () => {
      const { sde, fit, flown, calc, stats } = bench;
      const unknown = new Map<string, Need>();
      const later = new Set([...options!.values()].flat().flatMap(({ added }) => needsFor(added)).map(({ type, quantity }) => `${type} ${quantity}`));
      const asked = new Set(needs.map(({ type, quantity }) => `${type} ${quantity}`));
      let [blind, isOpen] = [false, false];
      const has = (type: number, quantity: number) => {
        const { answer, have } = costs.about({ type, quantity }, true);
        const key = `${type} ${quantity}`;
        const hasNone = !answer || (answer.offer.state === 'unknown' && answer.why !== 'type');
        // What is asked for in one quantity only may be needed in another. The other options have their turn.
        if ((!answer || answer.why === 'busy') && !later.has(key) && !asked.has(key)) unknown.set(key, { type, quantity });
        if (have?.missing !== 0 && hasNone) blind = true;
        if (asked.has(key) && ((have?.missing !== 0 && hasNone && (!answer || answer.again)) || !costs.knowsStock([{ type, quantity }]))) isOpen = true;
        return have?.missing === 0 || answer?.offer.state === 'available';
      };
      const flight = { sde, fit, flown, calc, stats, fly: (any: Fit) => bench.fly(any) };
      const rest = breather(gone.signal);
      const filled = await (all ? fillSome(flight, options!, all, picked.map(({ from }) => from), has, rest) : fillGaps(flight, options!, has, rest));
      gone.signal.throwIfAborted();
      // Without answers more questions only take time.
      const isDown = needs.some((need) => { const { answer } = costs.about(need); return answer?.offer.state === 'unknown' && answer.why !== 'type' && answer.why !== 'busy'; });
      const mayAsk = !costs.enough && !isDown && needs.length < MOST_ASKED;
      // Nothing is nearer than what was there before, so questions that are open do not matter.
      const isKept = all && 'fit' in filled && picked.every((row) => filled.swaps.some(({ from, to }) => from === row.from && to === row.to));
      if (isKept) return void ([some, asks] = [{ chosen: picked, found: filled, blind: false }, false]);
      if (mayAsk && unknown.size > 0 && more.length < room) return void (more = [...more, ...unknown.values()]);
      // The answers bring it here again.
      if (all && isOpen && !costs.enough) return void (asks = true);
      const longest = Math.max(0, ...[...options!.values()].map(({ length }) => length));
      if (mayAsk && ('reason' in filled || filled.open.length > 0) && steps * STEP < longest) return void steps++;
      if (all) return void ([some, asks] = [{ chosen: picked, found: filled, blind }, false]);
      before = new Map(needs.map((need) => [need, costs.about(need).have?.missing]));
      result = filled;
    }).catch((error: unknown) => {
      if (gone.signal.aborted) return;
      console.error(error);
      failed = true;
    });
    return () => gone.abort();
  });

  /** For what is chosen, null while that is worked out. */
  const found = $derived(chosen.length === rows.length ? result : some?.chosen === chosen ? some.found : null);
  const works = $derived(!found && chosen.length > 0 && !failed);
  const failing = $derived(found ? chosen.filter(({ from }) => !('fit' in found) || !found.swaps.some((one) => one.from === from)) : []);
  let last: Filled | null = null;
  /** The one before stays in sight meanwhile, so that nothing jumps. */
  const filled = $derived(found && 'fit' in found && chosen.length > 0 && failing.length === 0 ? (last = found) : works ? last : null);
  const judgedOf = (from: number, to: number) => options?.get(from)?.find(({ typeId }) => typeId === to);
  /** Ammunition that is missing, too, and that the new part does not take. */
  const throwsOut = (from: number, to: number) => {
    const one = judgedOf(from, to);
    return one ? [...new Set(lostCharges(bench.fit, one))] : [];
  };
  const lines = $derived.by(() => {
    const now = rows.map((row) => {
      const on = chosen.includes(row);
      const swap = (on && filled?.swaps.find(({ from }) => from === row.from)) || row;
      const alone = judgedOf(row.from, swap.to)?.added ?? [];
      const counted = on && !!filled?.swaps.includes(swap);
      // Not counted it says what it takes by itself.
      return { ...swap, quantity: counted ? swap.quantity : alone[0]!.quantity - alone[0]!.had, on, old: row.to, alone, counted };
    });
    const counted = now.filter((line) => line.counted);
    // More ammunition belongs to the part that needs it, the first one if there are more.
    const ownerOf = (type: number) => counted.find(({ alone }) => alone.some((one) => one.type === type)) ?? counted[0];
    const rest = filled?.added.filter(({ type }) => !replacing.has(type)) ?? [];
    return now.map((line) => ({
      ...line,
      part: line.counted ? filled!.added.find(({ type }) => type === line.to)! : line.alone[0]!,
      /** So many pieces of its part all rows together put in. */
      of: line.counted ? counted.reduce((sum, { to, quantity }) => sum + (to === line.to ? quantity : 0), 0) : line.quantity,
      rest: line.counted ? rest.filter(({ type }) => ownerOf(type) === line) : line.alone.slice(1),
    }));
  });
  /** What the choice means for this row. */
  const notesOf = ({ from, to, old }: (typeof lines)[number]) => {
    const thrown = throwsOut(from, to).map(nameOf);
    const guns = rows.filter((row) => throwsOut(row.from, row.to).includes(from)).map((row) => nameOf(row.to));
    return [to !== old && texts.instead(nameOf(old)), thrown.length > 0 && texts.needsToo(nameOf(to), thrown), guns.length > 0 && texts.neededBy(guns)].filter(Boolean).join(' ');
  };
  const anew = $derived(lines.filter(({ to, old }) => to !== old).map(({ to }) => nameOf(to)));
  const said = $derived(
    failed ? texts.failed
    : chosen.length === 0 ? texts.pickNone
    : works ? (asks ? texts.fillPrices : texts.fillWorks)
    : failing.length > 0 && some?.blind ? texts.notKnownAlone(failing.map(({ from }) => nameOf(from)))
    : failing.length > 0 ? `${found && 'reason' in found && found.reason !== texts.nothing ? `${found.reason} ` : ''}${texts.notAlone(failing.map(({ from }) => nameOf(from)))}`
    : anew.length > 0 ? texts.foundAnew(anew)
    : '',
  );
  /** By so much the costs in the panel change. */
  const sum = $derived.by(() => {
    const all = filled?.added.map((one) => costs.added(one, true)) ?? [];
    return { total: all.reduce((sum, { counted }) => sum + counted, 0), about: all.some(({ about }) => about), left: all.filter(({ price, about }) => price === null && !about).length };
  });
  const price = $derived(texts.fillPrice(sumText(sum, '', isk(sum.total)), costs.placeName));
  const replacing = $derived(new Set(filled?.swaps.map(({ to }) => to)));
  /** Without a market for it there is nothing to know. */
  const isUnknown = ({ typeId, quantity, added }: Judged) => {
    const stateOf = (need: Need) => {
      const { answer, have } = costs.about(need);
      return have?.missing === 0 ? 'available' : !answer ? 'unknown' : answer.why === 'type' ? 'missing' : answer.offer.state;
    };
    const part = stateOf({ type: typeId, quantity });
    // Whether there is enough ammunition for it matters only when the part is there.
    return part === 'unknown' || (part === 'available' && added.some((one) => stateOf({ type: one.type, quantity: one.quantity }) === 'unknown'));
  };
  /** Gaps that stay, but only because nobody knows whether something for them is there. */
  const unknown = $derived(result ? [...(options ?? [])].flatMap(([gap, all]) => (('reason' in result! || result!.open.includes(gap)) && all.some((one) => one.skills.length === 0 && isUnknown(one)) ? [gap] : [])) : []);
  const open = $derived(result?.open.filter((gap) => !unknown.includes(gap)) ?? []);
  const reason = $derived(result && 'reason' in result && (unknown.length === 0 || result.open.length === 0) ? result.reason : '');
  const why = $derived([...options?.values() ?? []].flat().map(({ typeId, quantity }) => costs.about({ type: typeId, quantity }).answer?.why).find((why) => why && why !== 'busy') ?? (unsure.length > 0 ? costs.shown?.why : null));
  let box: HTMLElement;
  let go = $state<HTMLButtonElement>();
  /** The gap whose row had the focus when the rows went away, '' for the button. */
  let held: string | null = null;
  $effect.pre(() => {
    if (whole || !box) return;
    const focused = document.activeElement;
    if (!focused || (focused !== go && !focused.closest('[data-gap]'))) return;
    held = focused.closest<HTMLElement>('[data-gap]')?.dataset.gap ?? '';
    // Otherwise it would fall out of the window.
    box.focus();
  });
  $effect(() => {
    if (!whole || held === null) return;
    // Unless somebody has gone on.
    if (document.activeElement === box) (box.querySelector<HTMLElement>(`[data-gap="${held}"] input`) ?? go)?.focus();
    held = null;
  });
  function again() {
    costs.retry();
    // With the fit as it is then, if that was not known either.
    waits = unsure.length > 0;
    [result, failed, more, room] = [null, false, [], STEP];
  }
</script>

{#snippet bought(name: string, one: Added, line?: (typeof lines)[number], notes = '')}
  {const { answer, have, price, toBuy, about } = $derived(costs.added(one, true))}
  {const share = $derived(line ? line.quantity / line.of : 1)}
  {const isShared = $derived(share < 1 && !(toBuy === one.quantity && one.had === 0 && answer?.offer.state === 'available'))}
  {const own = $derived(have && costs.own.known && haveText(have, costs.own.known))}
  {#if line && hasBoxes}
    <label><input type="checkbox" checked={line.on} onchange={(event) => pick(line.from, event.currentTarget.checked)} aria-describedby={notes ? `gap-${line.from}` : undefined} /><b>{name}</b></label>
  {:else}<b>{name}</b>{/if}
  <span>{price === null ? '' : sumText({ total: price * share, about, left: 0 }, '', isk(price * share))}</span>
  <small>{#if isShared}{texts.forAll(line!.of)}{' '}{/if}{#if one.had > 0 && replacing.has(one.type)}{texts.inFit(number(one.had), number(one.quantity))}{' '}{/if}{[toBuy > 0 && (share < 1 && !isShared ? TEXTS.costs.there(number(line!.quantity), number(line!.quantity)) : thereText({ type: one.type, quantity: toBuy, answer }, bench.sde)), own].filter(Boolean).join('. ')}</small>
{/snippet}

<Dialog title={texts.fillTitle(costs.placeName)} {onclose}>
  <div class="all" bind:this={box} tabindex="-1">
    <p>{texts.fillAbout}</p>
    <p role="status">
      {#if failed}{whole ? '' : texts.failed}{:else if waits}{texts.fillPrices}{:else if !options}{texts.fillWorks}{:else if !result}{texts.fillPrices}{:else if options.size === 0}{unsure.length > 0 ? '' : texts.gone_}{:else}{reason}{/if}
    </p>
    <p role="status">{costs.own.ended ? TEXTS.costs.ownEnded : costs.stockWaits ? TEXTS.costs.ownLoading : renewed ? texts.renewed : ''}</p>
    {#if costs.pausedUntil > 0}<p>{texts.busyUntil(timeOf(costs.pausedUntil))}</p>{/if}
    {#if result && unknown.length + unsure.length > 0}
      <div class="unknown">
        {#if unknown.length > 0}<p>{texts.unknown(unknown.map(nameOf))}</p>{/if}
        {#if unsure.length > 0}<p>{texts.unknownGaps(unsure.map(nameOf))}</p>{/if}
        {#if why}<p>{TEXTS.costs.why[why]}</p>{/if}
        {#if why && why !== 'access'}<button type="button" onclick={again}>{texts.again}</button><p>{texts.againTakes}</p>{/if}
      </div>
    {/if}
    {#if whole}
      {#if hasBoxes}<p>{texts.pickAbout}</p>{/if}
      <ul>
        {#each lines as line (line.from)}
          {const notes = $derived(notesOf(line))}
          <li data-gap={line.from} class={{ off: !line.on, fails: failing.some(({ from }) => from === line.from) }}>
            {@render bought(texts.swap(number(line.quantity), nameOf(line.to), nameOf(line.from)), line.part, line, notes)}
            {#each line.rest as one (one.type)}
              {@render bought(texts.moreOf(number(one.quantity), number(one.had), nameOf(one.type)), one)}
            {/each}
            {#if notes}<small id="gap-{line.from}">{notes}</small>{/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if filled}
      <p class={{ works }}>{price}</p>
      <h3>{texts.fillChanges}</h3>
      <div class={['changes', { works }]}><Changes changes={[...filled.core, ...changesOf(bench.stats, filled.stats, MORE_KEYS).filter(({ better }) => better !== 'same').map((one) => (one.key.startsWith('free.') ? { ...one, label: texts.free(one.label) } : one))]} /></div>
    {/if}
    {#if whole}
      <!-- Not disabled, because a button that is loses the focus. -->
      <button type="button" bind:this={go} aria-disabled={works || !filled} aria-describedby="gaps-said" onclick={() => !works && filled && onpick(filled.fit, texts.filled(filled.swaps.map(({ from, to }) => texts.swapped(nameOf(to), nameOf(from)))))}>{texts.fillAll(chosen.length, rows.length)}</button>
      <p role="status" id="gaps-said">{said}{#if hasPicked && filled && !works}{' '}<span class="hidden">{texts.picked(chosen.length, rows.length)} {price}</span>{/if}</p>
    {/if}
    {#if result && !reason}{#each result.untrained as text (text)}<p><strong>{text}</strong></p>{/each}{/if}
    {#if result && open.length > 0 && whole}<p><strong>{texts.open_(open.map(nameOf))}</strong></p>{/if}
    {#if result && owned.length > 0}<p>{texts.owned(owned.map(nameOf))}</p>{/if}
    {#if result && costs.enough}<p>{texts.resting}</p>{/if}
  </div>
</Dialog>

<style>
  .all {
    display: grid;
    gap: 8px;
    padding: 10px 16px 18px;
    overflow-y: auto;
  }

  p {
    margin: 0;
    line-height: 1.3;
  }

  [role='status']:empty {
    display: none;
  }

  /* Always there, because what comes into sight together with its text is not read out everywhere. */
  #gaps-said:empty {
    display: block;
  }

  #gaps-said {
    position: relative;
  }

  .all:focus {
    outline: none;
  }

  ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 2px 12px;
    padding: 6px 10px;
    line-height: 1.25;
    background: var(--wall);
    border-radius: calc(6px * var(--round));
  }

  li.off {
    background: none;
    outline: 2px solid var(--wall);
    outline-offset: -2px;
  }

  .fails {
    border-left: 5px solid var(--coral);
  }

  @media (max-width: 480px) {
    li label {
      grid-column: 1 / -1;
    }
  }

  .off b {
    font-weight: 400;
  }

  li label ~ span {
    align-self: center;
  }

  li b {
    overflow-wrap: anywhere;
  }

  li span {
    font-weight: 600;
    white-space: nowrap;
  }

  small {
    grid-column: 1 / -1;
    font-size: 14px;
  }

  .works {
    opacity: 0.5;
    transition: opacity 0.2s 0.3s;
  }

  button[aria-disabled='true'] {
    color: var(--muted);
    background: var(--wall);
    border-color: var(--outline);
    border-style: dashed;
    cursor: default;
  }

  .unknown {
    display: grid;
    gap: 6px;
    justify-items: start;
    padding: 8px 10px;
    border-left: 5px solid var(--coral);
  }

  h3 {
    margin: 4px 0 0;
    font-size: 18px;
  }

  .changes {
    padding: 6px;
    background: var(--wall);
    border-radius: calc(8px * var(--round));
  }
</style>
