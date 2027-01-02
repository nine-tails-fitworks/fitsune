<!-- Where a login ends that the operator does not let in. -->
<script module lang="ts">
  import { texts } from '../../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: 'Kein Zugang',
      lost: (name: string) => `Der Main dieses Kontos ist nicht mehr da, und ${name} hat kein Login-Recht. Deshalb kann niemand mehr das Konto öffnen.`,
      heading: 'Meine Daten löschen',
      what: 'Hier liegen noch Daten deines Kontos. Du kannst sie löschen, ohne angemeldet zu sein. Das löscht sofort alle Charaktere, Fits und Einstellungen und auch deine Freundeskreise für alle Mitglieder. Es beendet Fitsunes Berechtigungen bei EVE. Es lässt sich nicht rückgängig machen. In Sicherungen stehen die Daten noch etwa vier Wochen.',
      type: (name: string) => `Tippe zur Bestätigung „${name}“`,
      button: 'Meine Daten endgültig löschen',
      time: 'Das geht 5 Minuten lang. Danach melde dich noch einmal mit EVE an.',
    },
    en: {
      title: 'No access',
      lost: (name) => `The main of this account is gone, and ${name} has no login right. So nobody can open the account any more.`,
      heading: 'Delete my data',
      what: 'There is still data of your account here. You can delete it without being logged in. This immediately deletes all characters, fits and settings, and also your circles of friends for all members. It ends Fitsune’s permissions at EVE. It cannot be undone. The data stays in backups for about four more weeks.',
      type: (name) => `Type “${name}” to confirm`,
      button: 'Delete my data for good',
      time: 'You can do this for 5 minutes. After that, log in with EVE again.',
    },
  });
</script>

<script lang="ts">
  import { ACCESS_TEXTS } from '../../../lib/access.ts';
  import { LAYOUT_TEXTS } from '../../../lib/layout-texts.ts';

  let { data, form }: { data: { name: string | null; /** Nobody can open the account any more. */ lost: boolean }; form: { message: string } | null } = $props();
</script>

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

<h1>{TEXTS.title}</h1>
<p><strong>{data.lost && data.name !== null ? TEXTS.lost(data.name) : ACCESS_TEXTS.notWelcome}</strong></p>
{#if form}<p role="status">{form.message}</p>{/if}

{#if data.name !== null}
  <section aria-labelledby="delete">
    <h2 id="delete">{TEXTS.heading}</h2>
    <p>{TEXTS.what}</p>
    <form method="post" action="?/delete">
      <label>{TEXTS.type(data.name)} <input name="name" required autocomplete="off" /></label>
      <button class="danger">{TEXTS.button}</button>
    </form>
    <p>{TEXTS.time}</p>
  </section>
{/if}
<p class="links"><a href="/">{LAYOUT_TEXTS.home}</a></p>

<style>
  section {
    max-width: 90ch;
    padding: 10px 14px;
    border: 3px solid var(--coral);
    border-radius: calc(12px * var(--round));
  }

  form {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    align-items: end;
  }

  input {
    display: block;
    margin-top: 4px;
  }
</style>
