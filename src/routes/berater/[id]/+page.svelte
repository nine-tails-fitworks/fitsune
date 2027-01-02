<script module lang="ts">
  import { locale, texts as inBoth, type Locale } from '../../../lib/i18n.ts';

  const TEXTS = inBoth({
    de: {
      title: 'Antwort des Beraters', adviser: 'Berater', all: 'Neue Frage und alle Fragen', pro: 'Dafür', contra: 'Dagegen', unproven: 'Nicht belegt', inFleet: 'In der Flotte ansehen',
      asked: (when: string, isDraft: boolean) => `Gefragt ${when}${isDraft ? ', zum Fit auf der Werkbank' : ''}`, about: ', zu',
      cards: (skills: string, place: string) => `Die Karten sind heute ${skills} gerechnet, mit den Preisen von jetzt in ${place}.`, noSkills: (pilot: string) => `Von ${pilot} kennt Fitsune keine Skills.`,
      leave: 'Du kannst die Seite verlassen, die Antwort steht später unter „Meine Fragen“.', reload: 'Stand neu laden', again: 'Noch einmal fragen', library: 'Selbst in der Bibliothek suchen',
      followUp: 'Nachfragen', yours: 'Deine Nachfrage', after: 'Lade die Seite danach neu.', prices: 'Preise neu laden', proposals: 'Vorschläge',
      tag: 'Tag für alle', tagName: 'Berater', saveAll: 'Alle speichern', earlier: 'Davor in diesem Gespräch', now: 'Mit Werten und Preisen von jetzt', unsent: 'Deine Frage:', forget: 'Gespräch löschen',
    },
    en: {
      title: 'Answer of the adviser', adviser: 'Adviser', all: 'New question and all questions', pro: 'What speaks for it', contra: 'What speaks against it', unproven: 'Not proven', inFleet: 'Show in the fleet',
      asked: (when, isDraft) => `Asked ${when}${isDraft ? ', about the fit on the workbench' : ''}`, about: ', about',
      cards: (skills, place) => `The cards are calculated today ${skills}, with the current prices in ${place}.`, noSkills: (pilot) => `Fitsune knows no skills of ${pilot}.`,
      leave: 'You can leave the page, the answer will be under “My questions” later.', reload: 'Reload the progress', again: 'Ask again', library: 'Search the library yourself',
      followUp: 'Follow up', yours: 'Your follow-up question', after: 'Reload the page after that.', prices: 'Reload prices', proposals: 'Proposals',
      tag: 'Tag for all', tagName: 'Adviser', saveAll: 'Save all', earlier: 'Earlier in this conversation', now: 'With current values and prices', unsent: 'Your question:', forget: 'Delete conversation',
    },
  });
</script>

<script lang="ts">
  import { enhance } from '../../../lib/forms.ts';
  import { invalidateAll } from '$app/navigation';
  import type { Answer } from '../../../lib/advisor/answer.ts';
  import type { ShownCard } from '../../../lib/advisor/card.ts';
  import { MOST_QUESTIONS } from '../../../lib/advisor/money.ts';
  import { ADVISOR_TEXTS as texts } from '../../../lib/advisor/texts.ts';
  import type { ProviderId } from '../../../lib/advisor/explain.ts';
  import Ask from '../../../lib/advisor/ui/Ask.svelte';
  import Card from '../../../lib/advisor/ui/Card.svelte';
  import Fleet from '../../../lib/advisor/ui/Fleet.svelte';
  import Doing from '../../../lib/advisor/ui/Progress.svelte';
  import Fox from '../../../lib/art/Fox.svelte';
  import { timeText } from '../../../lib/clock.svelte.ts';
  import { MOST_SHIPS } from '../../../lib/fleet/fleet.ts';
  import { AGAIN_MS } from '../../../lib/market/price.ts';
  import type { Prices } from '../../../lib/server/advisor/cards.ts';
  import type { Offer } from '../../../lib/server/advisor/giving.ts';
  import type { Progress } from '../../../lib/server/advisor/loop.ts';

  type Turn = {
    id: string;
    text: string;
    /** Of the answer. */
    locale: Locale;
    state: keyof typeof texts.states;
    counts: boolean;
    own: boolean;
    at: Date;
    answer: Answer | null;
    note: keyof typeof texts.notes | null;
    topReason: string | null;
  };
  type Data = {
    /** The question of the address. */
    id: string;
    /** The newest of the talk. */
    question: Turn & { pilot: string | null; noSkills: boolean; /** The fit was on the workbench. */ isDraft: boolean; fitId: string | null; fit: string | null; place: string };
    earlier: (Turn & { isOpen: boolean; cards: ShownCard[]; saved: Record<string, string> })[];
    advisor: { agreed: ProviderId[]; missing: ProviderId[]; offers: Offer[]; payer: Offer | null; fake: boolean };
    next: string;
    progress: Progress | null;
    ms: number;
    skills: boolean;
    count: number;
    market: string;
    open: string;
    cards: ShownCard[];
    prices: Prices;
    problem: string | null;
    saved: Record<string, string>;
    /** From the layout. */
    crew: number;
  };
  let { data, form }: { data: Data; form: { message: string; tag?: string; asked?: { text: string; payer: string } } | null } = $props();

  const question = $derived(data.question);
  const { state: stands, answer } = $derived(data.question);

  // While EVE has not answered everything, like the workbench.
  const id = $derived(data.id);
  let tries = 0;
  let isStuck = $state(false);
  $effect(() => {
    void id;
    [tries, isStuck] = [0, false];
  });
  $effect(() => {
    if (!data.prices.pending) return;
    const wait = AGAIN_MS[tries++];
    isStuck = wait === undefined;
    if (isStuck) return;
    const timer = setTimeout(() => void invalidateAll(), wait);
    return () => clearTimeout(timer);
  });
  const open = $derived(data.prices.pending ? (isStuck ? 'stuck' : 'loading') : data.prices.why);

  const again = $derived(stands === 'unreachable' || stands === 'aborted' || (stands === 'done' && data.cards.length === 0 && !answer));
  /** Asked again as a new question it would know nothing of the talk or of the fit on the workbench. */
  const goesOn = $derived(again && (data.earlier.length > 0 || question.isDraft));
  const asked = $derived(form?.asked ?? { text: goesOn ? question.text : '', payer: '' });
  const isFull = $derived(data.earlier.length + 1 >= MOST_QUESTIONS);
  const skills = $derived(question.pilot && data.skills ? texts.skills.of(question.pilot) : question.noSkills ? texts.skills.none : texts.skills.all5);
  /** Of what the AI has written, when it is not the one of the page. */
  const langOf = (turn: Turn) => (turn.locale === locale() ? undefined : turn.locale);
  /** What somebody has opened or closed stays so when a card is saved. */
  const unfolded = $state<Record<string, boolean>>({});
  const opened = $derived(data.earlier.find(({ isOpen }) => isOpen));
</script>

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

{#snippet points(title: string, list: string[], lang?: string)}
  {#if list.length > 0}
    <h3>{title}</h3>
    <ul {lang}>{#each list as point, i (i)}<li>{point}</li>{/each}</ul>
  {/if}
{/snippet}

<!-- The words of an answer. -->
{#snippet said(turn: Turn, hasCards: boolean)}
  {const { answer, note, topReason } = $derived(turn)}
  {const lang = $derived(langOf(turn))}
  <div class="answer">
    <Fox tails={data.crew} />
    <div>
      {#if note}<p>{texts.notes[note](hasCards)} {topReason ? texts.reason(topReason) : ''}</p>{/if}
      {#if answer?.text}<p class="text" {lang}>{answer.text}</p>{/if}
    </div>
  </div>
  {@render points(TEXTS.pro, answer?.pro ?? [], lang)}
  {@render points(TEXTS.contra, answer?.contra ?? [], lang)}
  <div class="unproven">{@render points(TEXTS.unproven, answer?.unproven.length ? answer.unproven : [texts.unproven], answer?.unproven.length ? lang : undefined)}</div>
{/snippet}

<!-- Why there is no answer. -->
{#snippet ended({ state, note, own, counts }: Turn)}
  {#if state !== 'running'}
    {state === 'unreachable' && note ? texts.notes[note](false) : texts.ended[state]}
    {#if state === 'unreachable' && !note && own}{texts.ownKey}{/if}
    {#if !counts && !own}{texts.free}{/if}
  {/if}
{/snippet}

<div class="page">
  <div class="top">
    <h1>{TEXTS.adviser}</h1>
    <p class="links"><a href="/berater">{TEXTS.all}</a></p>
  </div>

  <!-- Read out when it changes. While the question runs, what the adviser does is read out below. -->
  <div role="status" class={['state says', { quiet: (stands === 'done' || stands === 'running') && !form }]}>
    {#if form}<p>{form.message} {#if form.tag}<a href="/flotte?tag={encodeURIComponent(form.tag)}">{TEXTS.inFleet}</a>{/if}</p>
    {:else if stands !== 'running'}
      <p>{@render ended(question)}</p>
    {/if}
  </div>

  <!-- Another question begins at the top. -->
  {#key id}
    <div class={['columns', { alone: data.cards.length === 0 }]}>
      <section class="words" aria-labelledby="asked">
        <h2 id="asked" class="asked">{question.text}</h2>
        <p class="small">
          {TEXTS.asked(timeText(question.at), question.isDraft)}{#if question.fitId}{TEXTS.about} <a href="/fits/{question.fitId}">{question.fit}</a>{/if}.
          {#if data.cards.length > 0}
            {TEXTS.cards(skills, question.place)}
            {#if question.pilot && !data.skills}{TEXTS.noSkills(question.pilot)}{/if}
          {/if}
        </p>
        {#if stands === 'running'}
          <Doing id={question.id} progress={data.progress} ms={data.ms} crew={data.crew} onover={invalidateAll} />
          <p class="small">{TEXTS.leave}</p>
          <p class="links reload"><a href="/berater/{id}">{TEXTS.reload}</a></p>
        {:else if stands === 'done'}
          <p class="basis">{texts.basis}</p>
          {@render said(question, data.cards.length > 0)}
        {/if}
        {#if again}
          <p class="links">{#if !goesOn}<a href="/berater?nochmal={question.id}">{TEXTS.again}</a>{' '}{/if}<a href="/bibliothek">{TEXTS.library}</a></p>
        {/if}
        {#if stands !== 'running'}<p class="links down"><a href="#nachfragen">{TEXTS.followUp}</a></p>{/if}
      </section>

      <div class="on">
        <!-- Also for the cards of an earlier answer that is open. -->
        {#if data.cards.length > 0 || opened?.cards.length}
          {#if data.problem}<p role="alert">{data.problem} {TEXTS.after}</p>{/if}
          {#if open}<p role="status" class="open"><strong>{texts.prices[open]}</strong> <a href="/berater/{id}?anzahl={data.count}" data-sveltekit-reload>{TEXTS.prices}</a></p>{/if}
        {/if}
        {#if data.cards.length > 0}
          <section class="fits" aria-label={TEXTS.proposals}>
            <ul class="board">
              {#each data.cards as card (card.ref)}<Card {card} question={question.id} fitId={data.saved[card.ref]} open={data.open} hasFailed={data.problem !== null} lang={langOf(question)} />{/each}
            </ul>
            {#if data.cards.length > 1 && !data.problem}
              <Fleet cards={data.cards} count={data.count} most={MOST_SHIPS} place={data.market} />
              <form method="post" action="?anzahl={data.count}&/saveAll" class="all" {@attach enhance(() => ({ update }) => update({ reset: false }))}>
                <input type="hidden" name="question" value={question.id} />
                <label>{TEXTS.tag} <input name="tag" value={TEXTS.tagName} maxlength="50" required /></label>
                <button>{TEXTS.saveAll}</button>
              </form>
            {/if}
          </section>
        {/if}

        {#if data.earlier.length > 0}
          <section aria-labelledby="earlier">
            <h2 id="earlier">{TEXTS.earlier}</h2>
            {#each data.earlier as turn (turn.id)}
              <details class="turn" id="davor-{turn.id}" open={unfolded[turn.id] ?? turn.isOpen} ontoggle={(event) => (unfolded[turn.id] = event.currentTarget.open)}>
                <summary>{turn.text} <small>{timeText(turn.at)}, {turn.state === 'done' ? texts.proposals(turn.cards.length) : texts.states[turn.state]}</small></summary>
                {#if turn.state === 'done'}{@render said(turn, turn.cards.length > 0)}{:else}<p>{@render ended(turn)}</p>{/if}
                {#if turn.cards.length > 0}
                  {#if !turn.isOpen}<p class="links"><a href="/berater/{turn.id}#davor-{turn.id}">{TEXTS.now}</a></p>{/if}
                  <ul class="board">
                    {#each turn.cards as card (card.ref)}<Card {card} question={turn.id} fitId={turn.saved[card.ref]} open={data.open} hasFailed={data.problem !== null} plain={!turn.isOpen} lang={langOf(turn)} />{/each}
                  </ul>
                {/if}
              </details>
            {/each}
          </section>
        {/if}
      </div>

      <div class="follow">
        <!-- Not taken away while another window asks: what is typed here stays. -->
        <section id="nachfragen" tabindex="-1" aria-label={TEXTS.followUp} hidden={stands === 'running' && !form?.asked}>
          {#if data.advisor.fake}<p class="small"><strong>{texts.fake.name}</strong> {texts.fake.says}</p>{/if}
          {#if isFull}
            {#if form?.asked}<p>{TEXTS.unsent} {form.asked.text}</p>{/if}
            <p>{texts.long}</p>
            <p class="links"><a href="/berater">{texts.fresh}</a></p>
          {:else}
            {#if data.advisor.offers.length > 0}<p class="small">{texts.payer(data.advisor.payer, true)}</p>{/if}
            <Ask
              advisor={data.advisor} {asked} unsent={form?.asked?.text} action="?/ask" consent="?/consent"
              title={TEXTS.yours} button={TEXTS.followUp} chips={data.cards.length > 0 ? texts.more : []}
              goes="{texts.followUp} {texts.stays({ skills, place: data.next, fit: question.fit, isDraft: question.isDraft })}"
            />
          {/if}
        </section>
        <form method="post" action="?/forget" class="forget">
          <button class="danger">{TEXTS.forget}</button>
          <p class="small">{texts.forget(data.earlier.length + 1)}</p>
        </form>
      </div>
    </div>
  {/key}
</div>

<style>
  .state {
    margin-bottom: 8px;
    padding: 6px 12px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .state p {
    margin: 0;
  }

  /* Whoever sees the page sees the answer. */
  .quiet {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .columns {
    display: grid;
    gap: 12px 20px;
    align-items: start;
  }

  .columns > * {
    min-width: 0;
  }

  .alone {
    max-width: 860px;
  }

  .asked {
    font-size: 19px;
    line-height: 1.25;
    white-space: pre-line;
  }

  .small {
    margin: 0 0 6px;
    font-size: 15px;
    line-height: 1.3;
  }

  .basis {
    margin: 10px 0 6px;
    font-weight: 600;
    color: var(--lamp);
  }

  .answer {
    display: grid;
    grid-template-columns: 76px minmax(0, 1fr);
    gap: 12px;
    align-items: start;
  }

  .answer p {
    margin: 0 0 6px;
  }

  .text {
    white-space: pre-line;
  }

  /* The page asks by itself. */
  @media (scripting: enabled) {
    .reload {
      display: none;
    }
  }

  :is(.words, .turn) > ul:not(.board),
  .unproven ul {
    margin: 0;
    padding-left: 20px;
    line-height: 1.3;
  }

  .unproven {
    margin-top: 10px;
    padding: 2px 12px 8px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .unproven :global(h3) {
    margin-top: 6px;
  }

  .forget {
    display: flex;
    gap: 12px;
    align-items: center;
    margin-top: 14px;
  }

  .forget button {
    flex: none;
  }

  .fits {
    display: grid;
    gap: 10px;
  }

  .on {
    display: grid;
    gap: 16px;
  }

  .on > * {
    min-width: 0;
  }

  .turn {
    margin-bottom: 6px;
    padding: 0 12px;
    border: 2px solid var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .turn[open] {
    padding-bottom: 12px;
  }

  summary {
    min-height: 44px;
    padding: 8px 0;
    font-weight: 600;
    line-height: 1.25;
    white-space: pre-line;
    cursor: pointer;
  }

  summary small {
    font-weight: 400;
  }

  .turn > .board {
    margin-top: 10px;
  }

  .board {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, max(290px, 30%)), 1fr));
  }

  .open {
    margin: 0;
    padding: 0 12px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .open a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    margin-left: 8px;
  }

  .all {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
    align-items: center;
  }

  .all input {
    width: 220px;
  }

  @media (min-width: 1000px) {
    .columns:not(.alone) {
      grid-template-columns: minmax(340px, 1fr) minmax(0, 2.6fr);
      /* Like a chat: what is asked next stands right below the answer. */
      grid-template-rows: minmax(0, auto) minmax(0, auto) minmax(0, 1fr);
    }

    .columns:not(.alone) > .on {
      grid-area: 1 / 2 / -1;
    }

    .columns:not(.alone) > .follow {
      grid-area: 2 / 1;
    }

    /* The field stands right below. Still there for the keyboard, which cannot scroll this half without something in it. */
    .columns:not(.alone) .down:not(:focus-within) {
      position: absolute;
      width: 1px;
      height: 1px;
      margin: 0;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }

  /* The page does not scroll, only its two halves do. What is taken off are the bar above and the line below. */
  @media (min-width: 1200px) {
    .page {
      display: flex;
      flex-direction: column;
      max-height: calc(100vh - 87px);
    }

    .columns:not(.alone) {
      min-height: 0;
    }

    .columns:not(.alone) > *,
    .alone {
      max-height: 100%;
      overflow-y: auto;
    }
  }
</style>
