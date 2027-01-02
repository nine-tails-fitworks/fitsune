<!-- What has happened to shares and the own key, at the top of a page: the unread, and on request those that are read. -->
<script module lang="ts">
  import { texts } from '../../i18n.ts';

  const TEXTS = texts({
    de: {
      fresh: 'Neue Hinweise', read: 'Gelesen', all: ': alle neuen Hinweise', old: 'Gelesene Hinweise',
    },
    en: {
      fresh: 'New notices', read: 'Mark as read', all: ': all new notices', old: 'Notices you have read',
    },
  });
</script>

<script lang="ts">
  import { applyAction, type SubmitFunction } from '$app/forms';
  import { invalidateAll } from '$app/navigation';
  import { timeText } from '../../clock.svelte.ts';
  import { enhance } from '../../forms.ts';
  import type { Notice } from '../../server/advisor/notices.ts';
  import { ADVISOR_TEXTS } from '../texts.ts';
  import Said from './Said.svelte';

  let { notices, form }: { notices: Notice[]; form: { message: string; at?: string } | null } = $props();
  const unread = $derived(notices.filter(({ read }) => !read));
  const read = $derived(notices.filter(({ read }) => read));

  let said = $state('');

  /** The button is gone after it, so the message gets the focus. The answer to another form stays, with a question that was refused. */
  const inPlace: SubmitFunction = () => async ({ result }) => {
    if (result.type !== 'success' && result.type !== 'failure') return applyAction(result);
    said = (result.data as { message: string }).message;
    await invalidateAll();
    document.getElementById('said-notices')?.focus();
  };
</script>

{#snippet list(some: Notice[])}
  <ul>
    {#each some as notice (notice.id)}<li>{ADVISOR_TEXTS.notices.text(notice)} <small>{timeText(notice.at)}</small></li>{/each}
  </ul>
{/snippet}

{#if unread.length > 0}
  <section aria-labelledby="notices">
    <h2 id="notices">{TEXTS.fresh}</h2>
    {@render list(unread)}
    <form method="post" action="?/read#said-notices" {@attach enhance(inPlace)}>
      {#each unread as { id } (id)}<input type="hidden" name="notice" value={id} />{/each}
      <button>{TEXTS.read}<span class="hidden">{TEXTS.all}</span></button>
    </form>
  </section>
{/if}
<Said id="said-notices" text={said || (form?.at === 'notices' ? form.message : '')} />
{#if read.length > 0}
  <details class="fold">
    <summary>{TEXTS.old}</summary>
    {@render list(read)}
  </details>
{/if}

<style>
  section {
    margin: 8px 0 12px;
    padding: 8px 14px 12px;
    background: var(--floor);
    border: 2px solid var(--lamp);
    border-radius: calc(10px * var(--round));
  }

  details {
    margin: 8px 0;
  }

  ul {
    margin: 0 0 8px;
    padding-left: 20px;
  }

  li {
    margin: 4px 0;
    line-height: 1.35;
  }

  small {
    font-size: 14px;
    white-space: nowrap;
  }
</style>
