<script module lang="ts">
  import { texts } from '../../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: 'KI-Freigaben', intro: 'Hier trägst du einen eigenen Schlüssel für den Berater ein und entscheidest, wer auf deine Kosten fragen darf.', toAdviser: 'Zum Berater', account: 'Konto',
      loginFor: 'Einen Schlüssel speichern, mehr Geld erlauben und jemanden freigeben geht nur in den ersten 15 Minuten nach einer Anmeldung. So kann niemand dein Geld ausgeben, der nur an deinen offenen Browser kommt. Danach landest du wieder hier.',
      taking: 'Für dich freigegeben', refuse: 'Ablehnen', refused: 'Abgelehnt', allow: 'Wieder zulassen',
      refuseHint: 'Deine Fragen laufen über das Konto dessen, der sie bezahlt. Willst du das bei jemandem nicht, lehne ihn ab. Das gilt auch für spätere Freigaben von dort. Es wird ihm nicht gesagt.',
      yours: 'Dein Schlüssel',
      saved: (provider: string, last4: string) => `Gespeichert ist der Schlüssel von ${provider}, der auf „${last4}“ endet. Er bezahlt deine eigenen Fragen.`,
      sure: 'Ja, löschen', drop: 'Schlüssel löschen', no: 'Nein', keep: ', Schlüssel behalten',
      drops: 'Löschst du ihn, enden auch alle deine Freigaben. Ersetzt du ihn durch einen neuen vom selben Anbieter, bleiben sie. Bei einem anderen Anbieter enden sie.',
      none: 'Du hast keinen eigenen Schlüssel eingetragen. Du brauchst nur einen, wenn du selbst bezahlen oder für andere bezahlen willst.',
      provider: 'Anbieter', choose: 'bitte wählen', newKey: 'Neuer Schlüssel', key: 'Schlüssel', check: 'Prüfen und speichern',
      onlyThere: 'Fitsune schickt den Schlüssel nur an den Anbieter, den du hier wählst, und nur, wenn er so beginnt wie dessen Schlüssel.',
      whatIs: 'Was ist ein Schlüssel, und wie bekomme ich einen?', canShare: 'Kann ich ihn freigeben?',
      asOf: (date: string, provider: string) => `Stand ${date}, laut ${provider}. Lies dort nach, ob es noch so ist:`,
      sharing: 'Was passiert, wenn ich meinen Schlüssel freigebe?',
      onlyFrom: (provider: string) => `Freigeben kannst du nur einen Schlüssel von ${provider}. Warum die anderen nicht, steht oben beim Anbieter.`,
      asOwner: ['Als Besitzer kannst du den Schlüssel aus', 'auch freigeben, wenn er von OpenAI oder OpenRouter ist. Einen von EUrouter nicht.'],
      resell: (provider: string, date: string) => `Weiterverkaufen verbietet ${provider}. Stand ${date}:`,
      operatorKey: 'Schlüssel des Betreibers', notSetUp: ['Er ist noch nicht eingerichtet: Trage in der Datei', 'auf dem Server', 'und', 'ein und starte Fitsune neu.'],
      owner: (provider: string) => `Du bist der Besitzer. Der Schlüssel von ${provider} aus der Datei`,
      ownOnly: (most: string, provider: string) => `bezahlt nur deine eigenen Fragen, höchstens ${most} im Monat. Freigeben kannst du ihn nicht: Die Bedingungen von ${provider} verbieten, den Zugang ohne schriftliche Erlaubnis weiterzugeben.`,
      forAll: (most: string) => `bezahlt deine Fragen und die von allen, für die du ihn hier freigibst, zusammen höchstens ${most} im Monat. Den Betrag änderst du dort bei`,
      forOthers: 'Dein Schlüssel für andere', amount: 'US-Dollar im Monat für alle Freigaben zusammen', saveAmount: 'Betrag speichern',
      notCounted: 'Deine eigenen Fragen zählen nicht dazu.', noAmount: 'Ohne Betrag kannst du nichts freigeben.', first: 'Dafür brauchst du zuerst einen eigenen Schlüssel.',
    },
    en: {
      title: 'AI shares', intro: 'Here you enter your own key for the adviser and decide who may ask at your expense.', toAdviser: 'To the adviser', account: 'Account',
      loginFor: 'Saving a key, allowing more money and sharing with somebody only work in the first 15 minutes after a login. So nobody who only gets to your open browser can spend your money. Afterwards you come back here.',
      taking: 'Shared with you', refuse: 'Refuse', refused: 'Refused', allow: 'Allow again',
      refuseHint: 'Your questions go through the account of whoever pays for them. If you do not want that from somebody, refuse them. It also holds for later shares from there. They are not told.',
      yours: 'Your key',
      saved: (provider, last4) => `The saved key is from ${provider} and ends in “${last4}”. It pays for your own questions.`,
      sure: 'Yes, delete', drop: 'Delete key', no: 'No', keep: ', keep the key',
      drops: 'If you delete it, all your shares end, too. If you replace it with a new one from the same provider, they stay. With another provider they end.',
      none: 'You have not entered a key of your own. You only need one if you want to pay yourself or pay for others.',
      provider: 'Provider', choose: 'please choose', newKey: 'New key', key: 'Key', check: 'Check and save',
      onlyThere: 'Fitsune sends the key only to the provider you choose here, and only if it begins the way keys from that provider do.',
      whatIs: 'What is a key, and how do I get one?', canShare: 'Can I share it?',
      asOf: (date, provider) => `As of ${date}, according to ${provider}. Read there whether it is still so:`,
      sharing: 'What happens when I share my key?',
      onlyFrom: (provider) => `You can only share a key from ${provider}. Why not the others is explained above at each provider.`,
      asOwner: ['As the owner you can also share the key from', 'if it is from OpenAI or OpenRouter. One from EUrouter you cannot.'],
      resell: (provider, date) => `${provider} forbids reselling. As of ${date}:`,
      operatorKey: 'Key of the operator', notSetUp: ['It is not set up yet: in the file', 'on the server, enter', 'and', 'and restart Fitsune.'],
      owner: (provider) => `You are the owner. The key from ${provider} in the file`,
      ownOnly: (most, provider) => `pays only for your own questions, at most ${most} per month. You cannot share it: the terms of ${provider} forbid passing the access on without written permission.`,
      forAll: (most) => `pays for your questions and those of everybody you share it with here, together at most ${most} per month. You change the amount there at`,
      forOthers: 'Your key for others', amount: 'US dollars per month for all shares together', saveAmount: 'Save amount',
      notCounted: 'Your own questions do not count towards it.', noAmount: 'Without an amount you cannot share anything.', first: 'For this you first need a key of your own.',
    },
  });
</script>

<script lang="ts">
  import FreshLogin from '../../../lib/FreshLogin.svelte';
  import { ADVISOR_TEXTS } from '../../../lib/advisor/texts.ts';
  import type { SubmitFunction } from '$app/forms';
  import type { ComponentProps } from 'svelte';
  import { factsFrom, paysNot, PROVIDER_IDS, PROVIDERS, sharing, type ProviderId } from '../../../lib/advisor/explain.ts';
  import { usd } from '../../../lib/advisor/money.ts';
  import Giving from '../../../lib/advisor/ui/Giving.svelte';
  import Notices from '../../../lib/advisor/ui/Notices.svelte';
  import Said from '../../../lib/advisor/ui/Said.svelte';
  import { enhance } from '../../../lib/forms.ts';
  import { LIBRARY_TEXTS } from '../../../lib/library/texts.ts';
  import type { Giving as Given, Offer } from '../../../lib/server/advisor/giving.ts';
  import type { Notice } from '../../../lib/server/advisor/notices.ts';
  import type { Refused } from '../../../lib/server/advisor/shares.ts';

  type Data = { notices: Notice[]; key: { last4: string; provider: ProviderId; canShare: boolean } | null; own: Given; operator: (Given & { hasKey: boolean; provider: ProviderId; canShare: boolean }) | null; offers: Offer[]; refused: Refused[]; isFresh: boolean; fake: boolean };
  type Form = ComponentProps<typeof Giving>['form'];
  let { data, form }: { data: Data; form: Form } = $props();

  /** Whose rules hold for the key that this player could share. */
  const shared = $derived(data.operator?.canShare ? data.operator.provider : 'anthropic');
  const sure = $derived(form?.at === 'key' ? form.sure : undefined);

  /** The button may be gone after it: then the message gets the focus, and not the start of the page. */
  const inPlace: SubmitFunction = ({ action }) => async ({ update }) => {
    const focused = document.activeElement;
    // Only the key does not stay in its field: a reset would empty the others when they are saved as they were.
    // The data also after a refusal, which may come from what another tab has done.
    await update({ reset: action.search === '?/saveKey', refreshAll: true });
    const said = document.querySelector<HTMLElement>('[role=status][tabindex]:not(:empty)');
    if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
    else said?.focus({ preventScroll: true });
    said?.scrollIntoView({ block: 'nearest' });
  };
</script>

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

{#snippet outside(text: string, href: string)}
  <a {href} target="_blank" rel="noopener noreferrer">{text}<span class="hidden">{LIBRARY_TEXTS.newTab}</span></a>
{/snippet}

<div class="top">
  <h1>{TEXTS.title}</h1>
  <p>{TEXTS.intro}</p>
  <p class="links"><a href="/berater">{TEXTS.toAdviser}</a> <a href="/konto">{TEXTS.account}</a></p>
</div>
{#if data.fake}<p><strong>{ADVISOR_TEXTS.fake.name}</strong> {ADVISOR_TEXTS.fake.says}</p>{/if}
<Notices notices={data.notices} {form} />
{#if !data.isFresh}
  <FreshLogin back="ki" why={TEXTS.loginFor} />
{/if}

<div class="columns">
  <div>
    <section class="key" aria-labelledby="key">
      <h2 id="key">{TEXTS.yours}</h2>
      {#if data.key}
        <p id="own-key">{TEXTS.saved(PROVIDERS[data.key.provider].name, data.key.last4)}</p>
        <form method="post" action="?/dropKey#said-key" class="line" {@attach enhance(inPlace)}>
          <button class="danger" name="sure" value={sure ?? ''} aria-describedby="own-key drops">{sure ? TEXTS.sure : TEXTS.drop}</button>
          {#if sure}<button name="sure" value="no">{TEXTS.no}<span class="hidden">{TEXTS.keep}</span></button>{/if}
        </form>
        <p id="drops">{TEXTS.drops}</p>
      {:else}
        <p>{TEXTS.none}</p>
      {/if}
      <form method="post" action="?/saveKey#said-key" class="line" {@attach enhance(inPlace)}>
        <label>{TEXTS.provider}
          <select name="provider" required aria-describedby="only-there">
            <option value="">{TEXTS.choose}</option>
            {#each PROVIDER_IDS as id (id)}<option value={id}>{PROVIDERS[id].name} ({PROVIDERS[id].begins}…)</option>{/each}
          </select>
        </label>
        <label>{data.key ? TEXTS.newKey : TEXTS.key} <input type="password" name="key" required autocomplete="off" /></label>
        <button>{TEXTS.check}</button>
      </form>
      <p id="only-there">{TEXTS.onlyThere}</p>
      <Said id="said-key" text={form?.at === 'key' ? form.message : ''} />
    </section>

    {#if data.offers.length > 0 || data.refused.length > 0 || form?.at === 'taking'}
      <section class="key" aria-labelledby="taking">
        <h2 id="taking">{TEXTS.taking}</h2>
        <Said id="said-taking" text={form?.at === 'taking' ? form.message : ''} />
        <p>{TEXTS.refuseHint}</p>
        {#each data.offers as offer (offer.id)}
          {const { who, what } = $derived(ADVISOR_TEXTS.offer(offer))}
          <form method="post" action="?/refuse#said-taking" class="line" {@attach enhance(inPlace)}>
            <p><strong>{who}</strong>: {what}</p>
            <button name="share" value={offer.id}>{TEXTS.refuse}<span class="hidden">: {who}</span></button>
          </form>
        {/each}
        {#each data.refused as one (one.id)}
          {const who = $derived(ADVISOR_TEXTS.taking.giver(one))}
          <form method="post" action="?/allow#said-taking" class="line" {@attach enhance(inPlace)}>
            <p><strong>{who}</strong>: {TEXTS.refused}</p>
            <button name="refusal" value={one.id}>{TEXTS.allow}<span class="hidden">: {who}</span></button>
          </form>
        {/each}
      </section>
    {/if}

    <section aria-labelledby="providers">
      <h2 id="providers">{TEXTS.whatIs}</h2>
      <p>{paysNot()}</p>
      {#each PROVIDER_IDS as id (id)}
        {const { name, what, steps, console, plan, sources, terms, alone } = $derived(PROVIDERS[id])}
        <details class="fold" open={!data.key && id === 'anthropic'}>
          <summary>{name}</summary>
          {#each what as text (text)}<p>{text}</p>{/each}
          <ol>
            {#each steps as text (text)}<li>{text}</li>{/each}
          </ol>
          <p class="links">{@render outside(console.text, console.href)}</p>
          <h3>{plan.title}</h3>
          <ul>
            {#each plan.points as text (text)}<li>{text}</li>{/each}
          </ul>
          {#if alone}
            <h3>{TEXTS.canShare}</h3>
            <p>{alone}</p>
          {/if}
          <p>{TEXTS.asOf(factsFrom(), name)}</p>
          <p class="links">{#each alone ? [...sources, terms] : sources as { text, href } (href)}{@render outside(text, href)}{' '}{/each}</p>
        </details>
      {/each}
    </section>
    <details class="fold">
      <summary>{TEXTS.sharing}</summary>
      <p>{TEXTS.onlyFrom(PROVIDERS.anthropic.name)}{#if data.operator} {TEXTS.asOwner[0]} <code>.env</code> {TEXTS.asOwner[1]}{/if}</p>
      <ul>
        {#each sharing(PROVIDERS[shared].name) as text (text)}<li>{text}</li>{/each}
      </ul>
      <p>{TEXTS.resell(PROVIDERS[shared].name, factsFrom())}</p>
      <p class="links">{@render outside(PROVIDERS[shared].terms.text, PROVIDERS[shared].terms.href)}</p>
    </details>
  </div>

  <div>
    {#if data.operator}
      <Giving giving={data.operator} canShare={data.operator.canShare} operator title={TEXTS.operatorKey} {form} {inPlace}>
        {#if !data.operator.hasKey || data.operator.limit === 0}
          <p>{TEXTS.notSetUp[0]} <code>.env</code> {TEXTS.notSetUp[1]} <code>AI_API_KEY</code> {TEXTS.notSetUp[2]} <code>AI_MONTHLY_USD</code> {TEXTS.notSetUp[3]}</p>
        {:else if !data.operator.canShare}
          <p>{TEXTS.owner(PROVIDERS[data.operator.provider].name)} <code>.env</code> {TEXTS.ownOnly(usd(data.operator.limit), PROVIDERS[data.operator.provider].name)}</p>
        {:else}
          <p>{TEXTS.owner(PROVIDERS[data.operator.provider].name)} <code>.env</code> {TEXTS.forAll(usd(data.operator.limit))} <code>AI_MONTHLY_USD</code>.</p>
        {/if}
      </Giving>
    {/if}
    <Giving giving={data.own} canShare={data.key?.canShare ?? false} operator={false} title={TEXTS.forOthers} {form} {inPlace}>
      {#if data.key && !data.key.canShare}
        <p>{PROVIDERS[data.key.provider].alone}</p>
      {:else if data.key}
        <form method="post" action="?/limit#said-limit" class="line" {@attach enhance(inPlace)}>
          <label>{TEXTS.amount}
            <input name="usd" inputmode="decimal" required maxlength="20" autocomplete="off" value={data.own.limit > 0 ? usd(data.own.limit).split(' ')[0] : ''} />
          </label>
          <button>{TEXTS.saveAmount}</button>
        </form>
        <Said id="said-limit" text={form?.at === 'limit' ? form.message : ''} />
        <p>{TEXTS.notCounted} {#if data.own.limit === 0}{TEXTS.noAmount}{/if}</p>
      {:else}
        <p>{TEXTS.first}</p>
      {/if}
    </Giving>
  </div>
</div>

<style>
  .top > p:not(.links) {
    flex: 1 1 320px;
    font-size: 15px;
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 0 16px;
  }

  .columns {
    display: grid;
    gap: 16px 24px;
    align-items: start;
  }

  .columns > div {
    display: grid;
    gap: 12px;
    min-width: 0;
  }


  .key {
    padding: 10px 14px 14px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .key :is(input, select) {
    background: var(--wall);
  }

  .line {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
    align-items: end;
  }

  .line label {
    min-width: 0;
    font-size: 15px;
  }

  .line :is(input, select) {
    display: block;
    margin-top: 4px;
  }

  :is(ol, ul) {
    margin: 8px 0;
    padding-left: 22px;
  }

  li {
    margin: 4px 0;
  }

  @media (min-width: 1000px) {
    .columns {
      grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    }
  }
</style>
