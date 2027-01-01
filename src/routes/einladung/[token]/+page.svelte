<script module lang="ts">
  import { texts } from '../../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: 'Einladung', into: 'Einladung in einen Freundeskreis',
      /** Between the name of who invites and the one of the circle, and after that. */
      invites: { before: 'lädt dich in den Freundeskreis', after: ' ein.' },
      once: 'Der Link gilt nur einmal und für einen Charakter.',
      join: (name: string) => `Mit ${name} mitmachen`,
      login: 'Melde dich zuerst oben mit EVE an und öffne den Link danach noch einmal.',
    },
    en: {
      title: 'Invitation', into: 'Invitation to a circle of friends',
      invites: { before: 'invites you to the circle of friends', after: '.' },
      once: 'The link is valid only once and for one character.',
      join: (name) => `Take part with ${name}`,
      login: 'First log in with EVE at the top, then open the link again.',
    },
  });
</script>

<script lang="ts">
  import { ROOM_TEXTS } from '../../../lib/rooms/texts.ts';

  let { data, form }: {
    data: { invitation: { circle: string | null; by: string | null; local: boolean; characters: { id: number; name: string; banned: boolean }[] } | null };
    form: { message: string } | null;
  } = $props();
</script>

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

{#if data.invitation}
  {const { circle, by, local, characters } = $derived(data.invitation)}
  <h1>{TEXTS.into}</h1>
  {#if circle}<p class="lead"><strong>{by}</strong> {TEXTS.invites.before} <strong>{circle}</strong>{TEXTS.invites.after}</p>{/if}
  {#if form}<p role="status">{form.message}</p>{/if}
  {#if circle}<p>{TEXTS.once} {ROOM_TEXTS.seen}</p>{/if}
  {#each characters.filter(({ banned }) => banned) as { id, name } (id)}<p>{ROOM_TEXTS.banned(name)}</p>{/each}
  <ul>
    {#each characters.filter(({ banned }) => !banned) as { id, name } (id)}
      <li>
        <form method="post" action="?/accept">
          <input type="hidden" name="character" value={id} />
          <button>{TEXTS.join(name)}</button>
        </form>
      </li>
    {/each}
  </ul>
  {#if local && circle}<p>{ROOM_TEXTS.onlyHere}</p>{/if}
{:else}
  <h1>{TEXTS.title}</h1>
  <p class="lead">{TEXTS.login}</p>
{/if}

<style>
  p {
    max-width: 80ch;
  }

  .lead {
    font-size: 18px;
    overflow-wrap: anywhere;
  }

  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
