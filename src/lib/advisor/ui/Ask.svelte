<!-- The form of a question, with who pays for it, or why nobody can ask now. The page it is on has the actions. -->
<script module lang="ts">
  import { texts } from '../../i18n.ts';

  const TEXTS = texts({
    de: {
      copy: 'Deine Frage, zum Kopieren',
      ways: (most: string) => `Du hast zwei Wege: Jemand gibt dir, deiner Corporation oder deiner Allianz seinen Schlüssel frei, oder du trägst einen eigenen Schlüssel einer KI ein, zum Beispiel von Anthropic oder OpenAI. Damit kostet dich eine Frage höchstens ${most}. Alles andere in Fitsune geht ohne den Berater.`,
      fresh: 'Hat dir gerade jemand etwas freigegeben, lade die Seite in einer Minute neu. Fitsune fragt EVE, zu welcher Corporation du gehörst.',
      ownKey: 'Eigenen Schlüssel eintragen', switchOn: 'Berater einschalten', library: 'Bibliothek mit Filtern',
      until: 'Bis dahin findest du Fits in der Bibliothek, oder du fragst mit einem eigenen Schlüssel.',
      who: 'Wer bezahlt diese Frage?', chips: 'Zum Antippen', asking: 'Wird gefragt …', what: 'Was geht an die KI?', also: (provider: string) => `Auch ${provider} fragen`,
    },
    en: {
      copy: 'Your question, to copy',
      ways: (most) => `You have two options: somebody shares their key with you, your corporation or your alliance, or you enter your own key for an AI, for example from Anthropic or OpenAI. With that a question costs you at most ${most}. Everything else in Fitsune works without the adviser.`,
      fresh: 'If somebody has just shared something with you, reload the page in a minute. Fitsune asks EVE which corporation you belong to.',
      ownKey: 'Enter your own key', switchOn: 'Switch on the adviser', library: 'Library with filters',
      until: 'Until then you can find fits in the library, or ask with your own key.',
      who: 'Who pays for this question?', chips: 'Suggestions to tap', asking: 'Asking …', what: 'What goes to the AI?', also: (provider) => `Ask ${provider}, too`,
    },
  });
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { enhance } from '../../forms.ts';
  import type { Offer } from '../../server/advisor/giving.ts';
  import Consent from '../Consent.svelte';
  import { PROVIDERS, type ProviderId } from '../explain.ts';
  import { QUESTION_NANO, usd } from '../money.ts';
  import { ADVISOR_TEXTS } from '../texts.ts';

  type Props = {
    advisor: { agreed: ProviderId[]; missing: ProviderId[]; offers: Offer[]; payer: Offer | null };
    asked: { text: string; payer: string };
    /** What was sent and has not started. */
    unsent: string | undefined;
    /** Without it `send` gets what is in the form. */
    action?: string;
    send?: (fields: Record<string, string>) => Promise<void>;
    /** The action that agrees to a provider. */
    consent?: string;
    title: string;
    button: string;
    /** What a click writes into the field. */
    chips?: { chip: string; text: string }[];
    fields?: Snippet;
    notes?: Snippet;
    /** What else goes to the AI from here, and what stays as it is. */
    goes?: string;
    /** Gets what stands in the field, whenever it changes. */
    ontext?: (text: string) => void;
  };
  let { advisor, asked, unsent, action = '', send, consent = '', title, button, chips = [], fields, notes, goes = '', ontext }: Props = $props();

  const uid = $props.id();
  const { offers, payer, agreed, missing } = $derived(advisor);
  const paid = $derived(offers.length > 0);
  /** Whether it can be chosen now. */
  const can = (offer: Offer) => ADVISOR_TEXTS.pays(offer) && agreed.includes(offer.provider);
  const open = $derived(offers.some(can));
  const given = $derived(asked.text);
  /** Bound, so that what is typed before the scripts are there stays, and also when the page loads its data again. */
  let text = $derived(given);
  let field = $state<HTMLTextAreaElement>();
  let sending = $state(false);

  $effect(() => ontext?.(text));

  function add(words: string): void {
    text = `${text.trim()} ${words}`.trim();
    field?.focus();
  }
</script>

{#if !open && unsent}
  <label class="unsent">{TEXTS.copy} <textarea rows="4" readonly value={unsent}></textarea></label>
{/if}
{#if !paid}
  <p>
    {ADVISOR_TEXTS.off} {TEXTS.ways(usd(QUESTION_NANO))}
  </p>
  <p>{TEXTS.fresh}</p>
  <p class="links"><a href="/konto/ki">{TEXTS.ownKey}</a></p>
{:else if !open && missing.length > 0}
  <h2>{TEXTS.switchOn}</h2>
  {#each missing as provider (provider)}<Consent action={consent} {provider} />{/each}
{:else if !open}
  <p>{ADVISOR_TEXTS.none(offers[0]!.until)} {TEXTS.until}</p>
  <p class="links"><a href="/bibliothek">{TEXTS.library}</a> <a href="/konto/ki">{TEXTS.ownKey}</a></p>
{:else}
  <form
    method="post"
    {action}
    class="ask"
    {@attach enhance(({ formData, cancel }) => {
      sending = true;
      if (send) {
        cancel();
        return void send(Object.fromEntries(formData) as Record<string, string>).finally(() => (sending = false));
      }
      return async ({ update }) => {
        // Also after a refusal: somebody else may pay now, or nobody.
        await update({ reset: false, refreshAll: true });
        document.querySelector('.says')?.scrollIntoView({ block: 'nearest' });
        sending = false;
      };
    })}
  >
    <!-- The one named above: nobody else pays without being chosen. -->
    {#if offers.length === 1}
      <input type="hidden" name="payer" value={offers[0]!.id} />
    {:else}
      <fieldset>
        <legend>{TEXTS.who}</legend>
        {#each offers as offer (offer.id)}
          {const { who, what } = $derived(ADVISOR_TEXTS.offer(offer))}
          <label>
            <input type="radio" name="payer" value={offer.id} required disabled={!can(offer)} checked={can(offer) && offer.id === (asked.payer || payer?.id)} />
            <span><strong>{who}</strong>, {what}{#if !agreed.includes(offer.provider)}. {ADVISOR_TEXTS.agreeFirst(offer.provider)}{/if}</span>
          </label>
        {/each}
      </fieldset>
    {/if}
    <label for="{uid}-text">{title}</label>
    <textarea id="{uid}-text" name="text" rows="2" maxlength="1000" required bind:value={text} bind:this={field} aria-describedby="{uid}-ai"></textarea>
    {#if fields}<div class="fields">{@render fields()}</div>{/if}
    {#if chips.length > 0}
      <div class="chips" role="group" aria-label={TEXTS.chips}>
        {#each chips as { chip, text: words } (chip)}<button type="button" onclick={() => add(words)}><span>{chip}</span></button>{/each}
      </div>
    {/if}
    <div class="send">
      <p id="{uid}-ai">{ADVISOR_TEXTS.ai}</p>
      <button disabled={sending}>{sending ? TEXTS.asking : button}</button>
    </div>
    {@render notes?.()}
    <!-- Always in sight: somebody else may be able to read the question at the provider. -->
    {#if offers.some(({ share }) => share)}<p>{ADVISOR_TEXTS.through(offers)}</p>{/if}
    <details>
      <summary>{TEXTS.what}</summary>
      <p>{ADVISOR_TEXTS.goes} {goes}</p>
    </details>
    <div aria-live="polite">{#if sending}<p class="sent">{ADVISOR_TEXTS.sent}</p>{/if}</div>
  </form>
  {#each missing as provider (provider)}
    <h2 class="try">{TEXTS.also(PROVIDERS[provider].name)}</h2>
    <Consent action={consent} {provider} />
  {/each}
{/if}

<style>
  .ask {
    display: grid;
    gap: 6px;
    padding: 10px 14px 14px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .ask > label {
    font-size: 20px;
    font-weight: 700;
  }

  .unsent {
    display: block;
    margin-bottom: 8px;
  }

  .ask :global(p),
  summary {
    margin: 0;
    font-size: 15px;
    line-height: 1.3;
  }

  summary {
    min-height: 44px;
    align-content: center;
    cursor: pointer;
  }

  details p {
    margin-bottom: 6px;
  }

  textarea {
    min-height: calc(2lh + 16px);
    max-height: 40vh;
    /* Grows with what is typed. */
    field-sizing: content;
  }

  /* Something moves until the next page is there. */
  .sent {
    margin: 0;
    font-weight: 600;
  }

  .sent::after {
    display: block;
    width: 25%;
    height: 6px;
    margin-top: 6px;
    background: var(--lamp);
    border-radius: calc(3px * var(--round));
    content: '';
    animation: run 0.9s ease-in-out infinite alternate;
  }

  @keyframes run {
    to {
      transform: translateX(300%);
    }
  }

  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    padding: 0;
    font-weight: 700;
  }

  fieldset label {
    display: flex;
    gap: 10px;
    align-items: center;
    min-height: 44px;
    font-size: 15px;
    line-height: 1.3;
  }

  fieldset label:has(:disabled) {
    color: var(--muted);
  }

  input[type='radio'] {
    flex: none;
    width: 24px;
    min-height: 24px;
    accent-color: var(--lamp);
  }

  textarea,
  .fields :global(select) {
    width: 100%;
    background: var(--wall);
  }

  .try {
    margin: 16px 0 6px;
  }

  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));
    gap: 8px 12px;
    align-items: end;
  }

  .fields :global(label) {
    font-size: 15px;
  }

  .send {
    display: flex;
    gap: 12px;
    align-items: center;
    justify-content: space-between;
  }

  .send > button {
    flex: none;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0 6px;
  }

  /* Not as loud as the button that asks. */
  .chips button {
    padding: 0;
    font-size: 14px;
    line-height: 1.2;
    color: inherit;
    background: none;
    border: 0;
  }

  /* Small to look at, and still as high as a finger needs. */
  .chips span {
    display: block;
    padding: 4px 9px;
    background: var(--wall);
    border: 1px solid var(--lamp);
    border-radius: calc(8px * var(--round));
  }

  .chips button:hover span {
    color: var(--ink);
    background: var(--cream);
  }

  /* They only write into the field. */
  @media (scripting: none) {
    .chips {
      display: none;
    }
  }
</style>
