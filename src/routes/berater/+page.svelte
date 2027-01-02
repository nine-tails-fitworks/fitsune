<script module lang="ts">
  import { texts } from '../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: 'Berater', shares: 'KI-Freigaben', question: 'Frage', yours: 'Deine Frage', ask: 'Fragen',
      fit: 'Fit', noFit: 'keiner', pilot: 'Pilot', all5: 'Alle Skills V', pricesIn: 'Preise in',
      only: 'An die KI gehen nur seine Teile und Werte, nicht sein Name und keine Notiz.', empty: 'Die Bibliothek ist noch leer. Der Berater kann Fits nur selbst bauen und kennt keine geflogenen.',
      examples: 'Zum Beispiel', mine: 'Meine Fragen', none: 'Noch keine. Hier findest du später auch die Antworten wieder.',
    },
    en: {
      title: 'Adviser', shares: 'AI shares', question: 'Question', yours: 'Your question', ask: 'Ask',
      fit: 'Fit', noFit: 'none', pilot: 'Pilot', all5: 'All skills at V', pricesIn: 'Prices in',
      only: 'Only its parts and values go to the AI, not its name and no note.', empty: 'The library is still empty. The adviser can only build fits itself and knows none that were flown.',
      examples: 'For example', mine: 'My questions', none: 'None yet. Later you will also find the answers here.',
    },
  });
</script>

<script lang="ts">
  import type { ProviderId } from '../../lib/advisor/explain.ts';
  import { ADVISOR_TEXTS } from '../../lib/advisor/texts.ts';
  import ShipImage from '../../lib/art/ShipImage.svelte';
  import { timeText } from '../../lib/clock.svelte.ts';
  import Ask from '../../lib/advisor/ui/Ask.svelte';
  import Notices from '../../lib/advisor/ui/Notices.svelte';
  import type { Offer } from '../../lib/server/advisor/giving.ts';
  import type { Notice } from '../../lib/server/advisor/notices.ts';

  type Named = { id: string; name: string };
  type Asked = { text: string; pilot: string; place: string; fit: string; payer: string };
  type Data = {
    advisor: { agreed: ProviderId[]; missing: ProviderId[]; offers: Offer[]; payer: Offer | null; fake: boolean };
    notices: Notice[];
    questions: { id: string; text: string; asked: number; state: keyof typeof ADVISOR_TEXTS.states; at: Date; ships: { id: number; name: string }[] }[];
    characters: { id: number; name: string }[];
    places: Named[];
    fits: (Named & { doctrine: boolean })[];
    asked: Asked;
    library: boolean;
  };
  let { data, form }: { data: Data; form: { message: string; asked?: Asked; at?: string } | null } = $props();

  const { offers, payer, agreed, fake } = $derived(data.advisor);
  const paid = $derived(offers.length > 0);
  const asked = $derived(form?.asked ?? data.asked);
  /** The consent leads back to the same fit. */
  const about = $derived(data.asked.fit ? `fit=${data.asked.fit}&` : '');
  let fit = $derived(asked.fit);
  /** Whether there is a form to ask with. */
  const open = $derived(offers.some((offer) => ADVISOR_TEXTS.pays(offer) && agreed.includes(offer.provider)));
</script>

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

<div class="top">
  <h1>{TEXTS.title}</h1>
  {#if paid}<p>{ADVISOR_TEXTS.payer(payer, paid)}</p>{/if}
  <p class="links"><a href="/konto/ki">{TEXTS.shares}</a></p>
</div>
{#if fake}<p><strong>{ADVISOR_TEXTS.fake.name}</strong> {ADVISOR_TEXTS.fake.says}</p>{/if}
{#if form && !form.at}<p role={form.asked ? 'alert' : 'status'} class="says">{form.message}</p>{/if}
<Notices notices={data.notices} {form} />

<div class="columns">
  <section aria-label={TEXTS.question}>
    <Ask advisor={data.advisor} {asked} action="?{about}/ask" consent="?{about}/consent" title={TEXTS.yours} button={TEXTS.ask} unsent={form?.asked?.text}>
      {#snippet fields()}
        <label>
          {TEXTS.fit}
          <select name="fit" bind:value={fit}>
            <option value="">{TEXTS.noFit}</option>
            {#each data.fits as { id, name } (id)}<option value={id} selected={id === asked.fit}>{name}</option>{/each}
          </select>
        </label>
        <label>
          {TEXTS.pilot}
          <select name="pilot" value={asked.pilot}>
            {#each data.characters as { id, name } (id)}<option value={String(id)} selected={String(id) === asked.pilot}>{name}</option>{/each}
            <option value="all5" selected={asked.pilot === 'all5'}>{TEXTS.all5}</option>
          </select>
        </label>
        <label>
          {TEXTS.pricesIn}
          <select name="place" value={asked.place || data.places[0]?.id}>
            {#each data.places as { id, name } (id)}<option value={id} selected={id === asked.place}>{name}</option>{/each}
          </select>
        </label>
      {/snippet}
      {#snippet notes()}
        {#if data.fits.find(({ id }) => id === fit)?.doctrine}<p><strong>{ADVISOR_TEXTS.doctrine}</strong> {TEXTS.only}</p>{/if}
        {#if !data.library}<p>{TEXTS.empty}</p>{/if}
      {/snippet}
    </Ask>
    {#if open}
      <h2 class="try">{TEXTS.examples}</h2>
      <ul class="examples">
        {#each ADVISOR_TEXTS.examples as { text, gets }, i (i)}
          <li>
            <a href="?{about}beispiel={i}">{text}</a>
            <p>{gets}</p>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section aria-labelledby="mine">
    <h2 id="mine">{TEXTS.mine}</h2>
    {#if data.questions.length === 0}
      <p>{TEXTS.none}</p>
    {:else}
      <ul class="mine">
        {#each data.questions as { id, text, asked: count, state, at, ships } (id)}
          <li>
            <a href="/berater/{id}">
              {#if ships[0]}<span aria-hidden="true"><ShipImage typeId={ships[0].id} name={ships[0].name} size={128} /></span>{/if}
              <span>
                <span class="text">{text}</span>
                {#if ships.length > 0}<span class="ships">{ships.map(({ name }) => name).join(', ')}</span>{/if}
                <small>{timeText(at)}, {count > 1 ? `${ADVISOR_TEXTS.asked(count)}, ` : ''}{ADVISOR_TEXTS.states[state]}</small>
              </span>
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

<style>
  .says {
    padding: 6px 12px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .columns {
    display: grid;
    gap: 16px 24px;
    align-items: start;
  }

  .columns > section {
    min-width: 0;
  }

  .try {
    margin: 16px 0 6px;
  }

  .examples {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr));
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .examples li {
    padding: 6px 14px 12px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .examples a {
    display: flex;
    align-items: flex-start;
    padding-top: 4px;
    min-height: 44px;
    font-weight: 600;
    line-height: 1.25;
  }

  .examples p {
    margin: 4px 0 0;
    font-size: 15px;
    line-height: 1.3;
  }

  .mine {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .mine a {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr);
    gap: 0 12px;
    align-items: center;
    min-height: 44px;
    padding: 6px 12px;
    color: inherit;
    text-decoration: none;
    background: var(--floor);
    border-bottom: 2px solid var(--wall);
  }

  .mine a:hover .text {
    text-decoration: underline;
  }

  .text {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    font-weight: 600;
    line-height: 1.25;
  }

  .mine a > span:only-child {
    grid-column: 1 / -1;
  }

  .ships {
    display: block;
    color: var(--lamp);
  }

  small {
    font-size: 14px;
  }

  @media (min-width: 1000px) {
    .columns {
      grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    }

    /* Only the list scrolls. */
    .mine {
      max-height: calc(100vh - 170px);
      overflow-y: auto;
      border-radius: calc(10px * var(--round));
    }
  }
</style>
