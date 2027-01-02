<!-- The adviser beside the fit on the workbench. Its answers change nothing there until somebody takes a proposal. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { Bench } from '../../bench/bench.svelte.ts';
  import { changesOf, CORE_KEYS, MORE_KEYS } from '../../bench/compare.ts';
  import { compareParts } from '../../bench/compareparts.ts';
  import { costs } from '../../bench/costs.svelte.ts';
  import { isk, number } from '../../bench/format.ts';
  import { isClone, usedImplants, type PilotChoice } from '../../bench/pilot.ts';
  import { readBack } from '../../bench/readback.ts';
  import { sheetOf } from '../../bench/sheet.ts';
  import { keepTalk, markOf, talkOf, textOf, typed } from '../../bench/talk.ts';
  import type { Said } from '../../bench/texts.ts';
  import Changes from '../../bench/ui/Changes.svelte';
  import { post } from '../../post.ts';
  import { partsOf, wanted, type Part } from '../../market/parts.ts';
  import type { Offer } from '../../server/advisor/giving.ts';
  import type { Progress } from '../../server/advisor/loop.ts';
  import { calculateFit, importFit, type Fit } from '../../sim/engine.ts';
  import { allSkills } from '../../sim/skills.ts';
  import { statsFrom } from '../../sim/stats.ts';
  import { locale, type Locale } from '../../i18n.ts';
  import type { Answer, Card } from '../answer.ts';
  import type { ProviderId } from '../explain.ts';
  import { MOST_QUESTIONS } from '../money.ts';
  import { ADVISOR_TEXTS as texts } from '../texts.ts';
  import Ask from './Ask.svelte';
  import Doing from './Progress.svelte';

  type Talk = {
    advisor: { agreed: ProviderId[]; missing: ProviderId[]; offers: Offer[]; payer: Offer | null; fake: boolean };
    /** Its questions. */
    count: number;
    last: { id: string; text: string; locale: Locale; state: keyof typeof texts.states; counts: boolean; own: boolean; answer: Answer | null; note: keyof typeof texts.notes | null; topReason: string | null; /** The fit it was about. */ esf: string | null; /** Whose skills and implants. */ choice: PilotChoice; cards: Card[] } | null;
    progress: Progress | null;
    ms: number;
  };
  let {
    bench,
    name,
    talkKey,
    fitId,
    place,
    crew,
    takesFocus,
    onpick,
    onclose,
  }: {
    bench: Bench;
    /** Of a saved fit, which stays. */
    name: string | undefined;
    /** Under which the talk is kept. */
    talkKey: string;
    /** Null for a fit that was never saved. */
    fitId: string | null;
    /** Whose prices count. */
    place: string;
    crew: number;
    takesFocus: boolean;
    onpick: (fit: Fit, said: Said) => void;
    onclose: () => void;
  } = $props();

  const RESISTS = ['shield', 'armor', 'hull'].flatMap((layer) => ['em', 'thermal', 'kinetic', 'explosive'].map((type) => `${layer}.${type}`));
  const { work } = texts;
  let title = $state<HTMLElement>();
  let now = $state.raw<Talk | null>(null);
  let problem = $state('');
  let payer = $state('');
  // Read once: from then on it is this one that keeps it.
  // svelte-ignore state_referenced_locally
  let talk = talkOf(talkKey)?.id ?? null;
  /** Where it is kept. Once this is gone the page has another fit, and an answer that is late still belongs here. */
  // svelte-ignore state_referenced_locally
  let mine = talkKey;
  $effect.pre(() => void (mine = talkKey));
  /** The mark of the fit that was opened with the talk. */
  // svelte-ignore state_referenced_locally
  const start = talkOf(talkKey)?.start;

  async function load(): Promise<void> {
    const answer = await post('/berater?/talk', { talk: talk ?? '' }, work.noState);
    if (!('data' in answer)) return void (problem = 'problem' in answer ? answer.problem : work.noState);
    now = answer.data as unknown as Talk;
    problem = '';
    // Deleted, or of whoever was logged in before.
    if (!now.last) talk = null;
  }

  async function ask(fields: Record<string, string>): Promise<void> {
    let esf: string;
    try {
      esf = readBack(bench.fit, bench.sde).text;
    } catch (error) {
      console.error(error);
      return void (problem = work.unreadable);
    }
    payer = fields.payer ?? '';
    const { pilot, implants } = bench.choice;
    const answer = await post('/berater?/bench', { ...fields, esf, pilot, implants, fit: fitId ?? '', place, talk: talk ?? '' }, work.unclear);
    if ('location' in answer) {
      talk = answer.location.split('/').at(-1)!;
      keepTalk({ key: mine, id: talk, open: true });
      typed.delete(mine);
      await load();
      return toTop();
    }
    // Who pays may have changed, too.
    await load();
    problem = 'problem' in answer ? answer.problem : work.unclear;
  }

  function startOver(): void {
    talk = null;
    keepTalk({ key: talkKey, id: null, open: true });
    now = { ...now!, last: null, count: 0 };
    toTop();
  }

  /** What is new stands there. Only after a click: whoever reads something else when the answer comes stays there. */
  function toTop(): void {
    const panel = title?.closest('.panel');
    if (panel) panel.scrollTop = 0;
    title?.focus({ preventScroll: true });
    if (title && title.getBoundingClientRect().top < 0) title.scrollIntoView({ block: 'center' });
  }
  onMount(() => {
    if (takesFocus) {
      title?.focus({ preventScroll: true });
      title?.scrollIntoView({ block: 'nearest' });
    }
    void load();
  });

  const last = $derived(now?.last ?? null);
  /** Of what the AI has written, when it is not the one of the page. */
  const lang = $derived(last && last.locale !== locale() ? last.locale : undefined);
  /** Only those that could get the question. */
  const offers = $derived(now?.advisor.offers.filter(({ provider }) => now!.advisor.agreed.includes(provider)) ?? []);
  const unsure = $derived(now?.advisor.offers.length === 0);
  const canAsk = $derived(offers.some(texts.pays));

  const read = (esf: string) => importFit(esf, allSkills(bench.sde, 5)).fit;
  const attempt = <T,>(make: () => T): T | null => {
    try {
      return make();
    } catch (error) {
      console.error(error);
      return null;
    }
  };
  function shownOf(fit: Fit) {
    const flown = bench.fly(fit);
    const calc = calculateFit(flown, { validate: true });
    const stats = statsFrom(flown, calc);
    const implants = fit.items.flatMap(({ slot, type_id }) => (slot.type === 'implant' ? (bench.sde.type(type_id)?.name ?? '') : []));
    return { stats, sheet: sheetOf(flown, calc, bench.sde, stats), implants, parts: partsOf(fit, calc, bench.sde) };
  }

  const here = $derived.by(() => attempt(() => textOf(readBack(bench.fit, bench.sde).fit)));
  const proposals = $derived((last?.cards ?? []).map((card) => ({ card, fit: attempt(() => read(card.esf)) })));
  /** Each against the fit that lies there now. */
  const compared = $derived.by(() => {
    const mine = attempt(() => shownOf(bench.fit));
    return proposals.map(({ card, fit }) => {
      const theirs = fit && mine && attempt(() => shownOf(fit));
      if (!theirs) return { card, fit: null };
      const parts = compareParts(mine, theirs);
      return {
        card,
        fit,
        /** Its name when it is not the one that lies there. */
        ship: theirs.sheet.ship.typeId === mine.sheet.ship.typeId ? null : theirs.sheet.ship.name,
        bought: [mine.parts, theirs.parts] as const,
        isHere: textOf(fit) === here,
        out: parts.flatMap(({ onlyA }) => onlyA),
        in: parts.flatMap(({ onlyB }) => onlyB),
        changes: changesOf(mine.stats, theirs.stats, [...CORE_KEYS, ...RESISTS, ...MORE_KEYS]).filter(({ better }) => better !== 'same'),
        lacks: theirs.sheet.missingSkills,
        breaks: theirs.sheet.violations,
      };
    });
  });
  /** What somebody has made by hand would go without a word. */
  const isChanged = $derived.by(() => {
    if (compared.length === 0 || compared.some((one) => one.fit && one.isHere)) return false;
    const { esf } = last!;
    if (esf) return attempt(() => textOf(read(esf))) !== here;
    return here === null || start !== markOf(here);
  });
  const isOtherPilot = $derived.by(() => {
    if (!last || (compared.length === 0 && !last.answer)) return false;
    const { choice, pilot } = bench;
    const worn = (implants: string) => (isClone(implants) ? implants : usedImplants(implants, pilot !== null));
    return last.choice.pilot !== choice.pilot || worn(last.choice.implants) !== worn(choice.implants);
  });

  /** What the second costs more, in ISK. Null unless all prices are there already: nobody is asked for them. */
  function priceGap(before: Part[], after: Part[]): number | null {
    const [had, has] = [before, after].map((parts) => new Map(wanted(parts, costs.withWorn).map((part) => [part.type, part])));
    let gap = 0;
    for (const type of new Set([...had!.keys(), ...has!.keys()])) {
      const [a, b] = [had!.get(type)?.quantity ?? 0, has!.get(type)?.quantity ?? 0];
      if (a === b) continue;
      const { price } = costs.added({ type, quantity: Math.max(a, b), had: Math.min(a, b) });
      if (price === null || (had!.get(type) ?? has!.get(type))!.unbuyable) return null;
      gap += b > a ? price : -price;
    }
    return gap;
  }
  const gaps = $derived(compared.map((one) => (one.fit ? priceGap(...one.bought) : null)));

  function take(fit: Fit, n: number, ship: string | null, button: HTMLElement): void {
    // The button makes way for words. From here the next proposal is near.
    button.closest('article')!.querySelector('h3')!.focus({ preventScroll: true });
    // Only the name of the old ship is no name for the new one.
    const own = ship && bench.fit.name === bench.sheet.ship.name ? '' : bench.fit.name;
    const kept = ship && (name ?? own);
    onpick({ ...fit, name: own }, [work.taken(n, ship), kept ? `${work.keepsName(kept)} ${work.unsaved}` : work.unsaved]);
  }
</script>

{#snippet list(label: string, sign: string, parts: { name: string; quantity: number }[])}
  {#if parts.length > 0}<p class="parts"><b>{label}:</b> {parts.map(({ name, quantity }) => `${sign} ${quantity > 1 ? `${number(quantity)} × ` : ''}${name}`).join(', ')}</p>{/if}
{/snippet}

<section class="adviser" aria-labelledby="adviser-title">
  <div class="top">
    <h2 id="adviser-title" tabindex="-1" bind:this={title}>{work.title}</h2>
    <button type="button" class="close" aria-label={work.close} title={work.close} onclick={onclose}>×</button>
  </div>
  <div role="status" class={{ hidden: !problem && now !== null }}>
    {#if problem}<p class="problem">{problem}</p>{:else if !now}<p>{work.loading}</p>{:else if last && last.state !== 'running'}<p>{texts.ended[last.state]}</p>{/if}
  </div>
  {#if !now && problem}<button type="button" onclick={load}>{work.again}</button>{/if}

  {#if last}
    <p class="asked">{last.text}</p>
    {#if last.state === 'running'}
      <Doing id={last.id} progress={now!.progress} ms={now!.ms} {crew} onover={load} />
    {:else}
      {#if last.state !== 'done'}
        <p>
          {last.state === 'unreachable' && last.note ? texts.notes[last.note](false) : texts.ended[last.state]}
          {#if last.state === 'unreachable' && !last.note && last.own}{texts.ownKey}{/if}
          {#if !last.counts && !last.own}{texts.free}{/if}
        </p>
      {:else}
        {#if last.note}<p>{texts.notes[last.note](last.cards.length > 0)} {last.topReason ? texts.reason(last.topReason) : ''}</p>{/if}
        {#if last.answer?.text}<p class="basis">{texts.basis}</p><p class="text" {lang}>{last.answer.text}</p>{/if}
        {#if last.answer && last.answer.contra.length > 0}
          <ul>{#each last.answer.contra as point, i (i)}<li {lang}>{point}</li>{/each}</ul>
        {/if}
      {/if}
      <p class="links"><a href="/berater/{last.id}">{work.all(now!.count)}</a></p>
    {/if}
  {/if}

  {#if isOtherPilot}<p class="changed">{work.otherPilot}</p>{/if}
  {#if isChanged}<p class="changed">{last?.esf ? work.changed : work.changedSince}</p>{/if}
  {#each compared as one, i (one.card.ref)}
    {const ship = $derived(one.fit && one.ship)}
    <article aria-labelledby="proposal-{i}">
      <h3 id="proposal-{i}" tabindex="-1">{work.proposal(i + 1, ship ? work.otherShip(ship) : one.card.role || one.card.name)}</h3>
      {#if ship && one.card.role}<p {lang}>{one.card.role}</p>{/if}
      {#if one.card.reason}<p {lang}>{one.card.reason}</p>{/if}
      {#if !one.fit}
        <p>{texts.unreadable}</p>
      {:else if one.isHere}
        <p class="there">✓ {work.there}</p>
      {:else}
        {@render list(work.out, '−', one.out)}
        {@render list(work.in, '+', one.in)}
        {#if one.out.length + one.in.length === 0}<p>{work.nothing}</p>{/if}
        {#if one.changes.length > 0}<Changes changes={one.changes} />{:else}<p>{work.sameValues}</p>{/if}
        {#if gaps[i]}<p>{work.price(isk(Math.abs(gaps[i])), gaps[i] > 0, costs.placeName)}</p>{:else if gaps[i] === null}<p>{work.priceLater}</p>{/if}
        {#if one.breaks.length > 0}<p class="problem">{work.breaks}: {one.breaks.join(', ')}</p>{/if}
        {#if one.lacks.length > 0}<p class="problem">{work.lacks(one.lacks)}</p>{/if}
        <button type="button" aria-describedby="proposal-{i}" onclick={(event) => take(one.fit, i + 1, one.ship, event.currentTarget)}>{work.take}</button>
      {/if}
    </article>
  {/each}

  {#if now && last?.state !== 'running'}
    {#if now.count >= MOST_QUESTIONS}
      <p>{texts.long}</p>
      <button type="button" onclick={startOver}>{texts.fresh}</button>
    {:else if canAsk}
      {#if now.advisor.fake}<p><strong>{texts.fake.name}</strong> {texts.fake.says}</p>{/if}
      <p>{texts.payer(now.advisor.payer, true)}</p>
      {#key last?.id}
        <Ask
          advisor={{ ...now.advisor, offers, missing: [] }} asked={{ text: typed.get(talkKey) ?? (last && !last.answer && last.cards.length === 0 && last.state !== 'refused' ? last.text : ''), payer }} unsent={undefined} send={ask} ontext={(text) => typed.set(talkKey, text)}
          title={work.question} button={work.ask} chips={work.chips} goes="{work.goes}{last ? ` ${texts.followUp}` : ''}"
        />
      {/key}
    {:else if unsure}
      <p>{texts.off} <a href="/konto/ki">{work.key}</a></p>
    {:else if offers.length === 0}
      <p>{work.consent} <a href="/berater">{work.agree}</a></p>
    {:else}
      <p>{texts.none(offers[0]!.until)} <a href="/konto/ki">{work.key}</a></p>
    {/if}
  {/if}
</section>

<style>
  .adviser {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    padding: 0 12px 12px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .top {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    margin-right: -12px;
  }

  h2 {
    margin: 0;
    font-size: 20px;
  }

  h3 {
    margin: 0;
    font-size: 17px;
    line-height: 1.2;
  }

  p,
  ul {
    margin: 0;
    font-size: 15px;
    line-height: 1.3;
  }

  ul {
    padding-left: 20px;
  }

  .close {
    flex: none;
    width: 44px;
    padding: 0;
    font-size: 24px;
    line-height: 1;
  }

  .close:not(:hover) {
    color: inherit;
    background: none;
    border-color: transparent;
  }

  .asked {
    font-weight: 600;
    white-space: pre-line;
  }

  .text {
    white-space: pre-line;
  }

  .basis {
    font-weight: 600;
    color: var(--lamp);
  }

  article {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    padding: 8px 10px 10px;
    background: var(--wall);
    border-radius: calc(8px * var(--round));
  }

  article button {
    justify-self: end;
  }

  .parts {
    overflow-wrap: anywhere;
  }

  .there {
    font-weight: 600;
    color: var(--lamp);
  }

  .changed,
  .problem {
    padding-left: 8px;
    border-left: 5px solid var(--coral);
  }

  a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
  }

  /* The form stands in the same box. */
  .adviser :global(form.ask) {
    padding: 0;
  }
</style>
