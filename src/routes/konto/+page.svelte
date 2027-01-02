<script module lang="ts">
  import { texts } from '../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      access: 'Wer hinein darf',
      export: 'Alles als JSON herunterladen',
      private: ['Gib diese Datei nicht weiter.', 'Mit ihr kommt niemand in dein Konto, aber sie verrät viel über dich: was du besitzt, wo es liegt und was du die KI gefragt hast.'] as [string, string],
      download: 'Verstanden, herunterladen',
      notRevoked: (names: string) => `EVE hat den Widerruf der Berechtigung nicht bestätigt für: ${names}.`,
      remove: 'Entferne Fitsune in deinem EVE-Konto auf der Seite „Third-Party Applications“.',
      sessions: 'Sitzungen', current: ' (diese Sitzung)', since: (since: string, seen: string) => `Angemeldet seit ${since}, zuletzt aktiv ${seen}.`,
      end: 'Beenden', endAll: 'Alle Sitzungen beenden',
      adviser: 'KI-Berater', fake: 'KI-Attrappe:', noAi: 'Hier antwortet keine echte KI, und nichts kostet Geld.',
      on: 'Der Berater ist eingeschaltet.', ownKey: 'Mit einem eigenen Schlüssel kannst du trotzdem fragen.', agreed: (provider: string) => `Dem hast du zugestimmt: ${provider}`,
      withdraw: 'Zustimmung zurücknehmen', keys: 'Eigener Schlüssel und KI-Freigaben',
      shared: 'Geteilte Fits', link: (made: string, until: string) => `Link vom ${made}, gilt bis ${until}.`,
      delete: 'Konto löschen',
      what: 'Das löscht sofort alle Charaktere, Fits und Einstellungen und beendet Fitsunes Berechtigungen bei EVE. Es lässt sich nicht rückgängig machen. Nur wie viele Fragen deine Charaktere diesen Monat auf Kosten anderer gestellt haben und was sie gekostet haben, bleibt bis zum Monatsende. Hat jemand seinen KI-Schlüssel für einen deiner Charaktere freigegeben, bleibt auch diese Freigabe, bis er sie beendet. In Sicherungen der Datenbank stehen deine Daten noch etwa vier Wochen. War Fitsune eine Zeit lang aus oder ist die Datenbank neu, kann es länger dauern. War es das letzte Konto, bleiben sie, bis sich wieder jemand anmeldet, und danach noch mindestens eine Woche.',
      circles: 'Auch deine Freundeskreise werden für alle Mitglieder gelöscht, mit allem darin:',
      /** Before and after the link to the groups. */
      goOn: ['Soll einer weitergehen, übergib vorher die Leitung an ein Mitglied: auf der Seite', 'unter „Kreis verwalten“. Das Mitglied muss annehmen, bevor du dein Konto löschst.'] as [string, string],
      type: (name: string) => `Tippe zur Bestätigung „${name}“`, button: 'Konto endgültig löschen',
    },
    en: {
      access: 'Who may enter',
      export: 'Download everything as JSON',
      private: ['Do not pass this file on.', 'Nobody gets into your account with it, but it tells a lot about you: what you own, where it is and what you asked the AI.'],
      download: 'Understood, download',
      notRevoked: (names) => `EVE has not confirmed that the permission is revoked for: ${names}.`,
      remove: 'Remove Fitsune in your EVE account on the page “Third-Party Applications”.',
      sessions: 'Sessions', current: ' (this session)', since: (since, seen) => `Logged in since ${since}, last active ${seen}.`,
      end: 'End', endAll: 'End all sessions',
      adviser: 'AI adviser', fake: 'Fake AI:', noAi: 'No real AI answers here, and nothing costs money.',
      on: 'The adviser is switched on.', ownKey: 'You can still ask with your own key.', agreed: (provider) => `You agreed to this: ${provider}`,
      withdraw: 'Withdraw consent', keys: 'Own key and AI shares',
      shared: 'Shared fits', link: (made, until) => `Link from ${made}, valid until ${until}.`,
      delete: 'Delete account',
      what: 'This immediately deletes all characters, fits and settings and ends Fitsune’s permissions at EVE. It cannot be undone. Only how many questions your characters asked this month at the expense of others, and what they cost, stays until the end of the month. If somebody has shared their AI key with one of your characters, that share also stays until they end it. Your data stays in backups of the database for about four more weeks. If Fitsune was off for a while or the database is new, it can take longer. If it was the last account, the data stays in the backups until somebody logs in again, and then for at least one more week.',
      circles: 'Your circles of friends are also deleted for all members, with everything in them:',
      goOn: ['If one of them is to go on, hand over the lead to a member first: on the page', 'under “Manage circle”. The member has to accept before you delete your account.'],
      type: (name) => `Type “${name}” to confirm`, button: 'Delete account for good',
    },
  });
</script>

<script lang="ts">
  import Consent from '../../lib/advisor/Consent.svelte';
  import { PROVIDERS, type ProviderId } from '../../lib/advisor/explain.ts';
  import { ADVISOR_TEXTS } from '../../lib/advisor/texts.ts';
  import FreshLogin from '../../lib/FreshLogin.svelte';
  import { timeText } from '../../lib/clock.svelte.ts';
  import { LAYOUT_TEXTS } from '../../lib/layout-texts.ts';
  import type { Offer } from '../../lib/server/advisor/giving.ts';

  type Shown = { id: string; device: string; since: Date; seen: Date; current: boolean };
  type Advisor = { agreed: ProviderId[]; missing: ProviderId[]; payer: Offer | null; offers: Offer[]; fake: boolean };
  type Data = { /** The operator, who decides who may log in. */ isOwner: boolean; sessions: Shown[]; name: string | null; circles: { id: string; name: string }[]; links: { id: string; fitId: string; name: string; made: Date; until: Date }[]; advisor: Advisor | null };
  let { data, form }: { data: Data; form: { message: string; notRevoked?: string; /** The login is too old for it. */ stale?: boolean } | null } =
    $props();
</script>

<svelte:head>
  <title>{LAYOUT_TEXTS.pages.account} – Fitsune</title>
</svelte:head>

<div class="top">
  <h1>{LAYOUT_TEXTS.pages.account}</h1>
  {#if data.isOwner}<p class="links"><a href="/konto/zugang">{TEXTS.access}</a></p>{/if}
</div>

{#if data.name !== null}
  <details class="export">
    <summary>{TEXTS.export}</summary>
    <p><strong>{TEXTS.private[0]}</strong> {TEXTS.private[1]}</p>
    <p class="links"><a href="/konto/export" download>{TEXTS.download}</a></p>
  </details>
{/if}

{#if form}
  <p role="status">{form.message}</p>
  {#if form.stale}<FreshLogin back="konto" />{/if}
  {#if form.notRevoked}
    <p>
      <strong>{TEXTS.notRevoked(form.notRevoked)}</strong> {TEXTS.remove}
    </p>
  {/if}
{/if}

{#if data.name !== null}
  <h2>{TEXTS.sessions}</h2>
  <ul class="board">
    {#each data.sessions as session (session.id)}
      <li class="card">
        <p id="session-{session.id}">
          {session.device}{session.current ? TEXTS.current : ''}. {TEXTS.since(timeText(session.since), timeText(session.seen))}
        </p>
        <form method="post" action="?/end">
          <input type="hidden" name="session" value={session.id} />
          <button class="danger" aria-describedby="session-{session.id}">{TEXTS.end}</button>
        </form>
      </li>
    {/each}
  </ul>
  <form method="post" action="?/endAll"><button class="danger">{TEXTS.endAll}</button></form>

  {#if data.advisor}
    {const { agreed, missing, payer, offers, fake } = $derived(data.advisor)}
    <section class="advisor">
      <h2>{TEXTS.adviser}</h2>
      {#if fake}<p><strong>{TEXTS.fake}</strong> {TEXTS.noAi}</p>{/if}
      {#if agreed.length > 0}
        <p>
          {TEXTS.on}
          {ADVISOR_TEXTS.payer(payer, offers.length > 0)}
          {#if offers.length === 0}{TEXTS.ownKey}{/if}
        </p>
        {#each agreed as provider (provider)}
          <details>
            <summary>{TEXTS.agreed(PROVIDERS[provider].name)}</summary>
            <Consent action="?/consent" {provider} agreed />
          </details>
        {/each}
        <form method="post" action="?/withdraw"><button class="danger">{TEXTS.withdraw}</button></form>
      {/if}
      {#each missing as provider (provider)}<Consent action="?/consent" {provider} />{/each}

      <p class="links"><a href="/konto/ki">{TEXTS.keys}</a></p>
    </section>
  {/if}
  {#if data.links.length > 0}
    <h2 class="shared">{TEXTS.shared}</h2>
    <ul class="board">
      {#each data.links as { id, fitId, name, made, until } (id)}
        <li class="card">
          <p id="link-{id}"><a href="/fits/{fitId}">{name}</a>: {TEXTS.link(timeText(made), timeText(until))}</p>
          <form method="post" action="?/endLink">
            <input type="hidden" name="link" value={id} />
            <button class="danger" aria-describedby="link-{id}">{TEXTS.end}</button>
          </form>
        </li>
      {/each}
    </ul>
  {/if}

  <section class="delete">
    <h2>{TEXTS.delete}</h2>
    <p>{TEXTS.what}</p>
    {#if data.circles.length > 0}
      <p><strong>{TEXTS.circles}</strong></p>
      <ul>{#each data.circles as { id, name } (id)}<li>{name}</li>{/each}</ul>
      <p>
        {TEXTS.goOn[0]} <a href="/gruppen">{LAYOUT_TEXTS.pages.groups}</a> {TEXTS.goOn[1]}
      </p>
    {/if}
    <form method="post" action="?/delete">
      <label>{TEXTS.type(data.name)} <input name="name" required autocomplete="off" /></label>
      <button class="danger">{TEXTS.button}</button>
    </form>
  </section>
{/if}

<style>
  .board {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
    margin-bottom: 8px;
  }

  .card {
    display: flex;
    gap: 10px;
    align-items: center;
    justify-content: space-between;
  }

  .card p {
    margin: 0;
    font-size: 15px;
  }

  .card button {
    white-space: nowrap;
  }

  .advisor {
    margin-top: 16px;
  }

  .export p,
  .advisor p {
    max-width: 80ch;
  }

  summary {
    min-height: 44px;
    align-content: center;
    cursor: pointer;
  }

  .shared {
    margin-top: 16px;
  }

  .delete {
    margin-top: 16px;
    padding: 10px 14px;
    border: 3px solid var(--coral);
    border-radius: calc(12px * var(--round));
  }

  .delete form {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    align-items: end;
  }

  .delete input {
    display: block;
    margin-top: 4px;
  }
</style>
