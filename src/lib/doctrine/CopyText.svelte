<!-- Copies a text the server writes. Without scripts it is a link to that text. Or `text`, which is there already and needs scripts. -->
<script module lang="ts">
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: {
      writing: 'Der Text wird geschrieben …',
      failed: 'Der Text ließ sich nicht laden. Versuche es noch einmal.',
      copied: 'Kopiert.',
      refused: 'Der Browser erlaubt das Kopieren nicht. Der Text ist markiert, kopiere ihn mit Strg+C.',
      field: 'Text zum Kopieren',
    },
    en: {
      writing: 'Writing the text …',
      failed: 'The text could not be loaded. Try again.',
      copied: 'Copied.',
      refused: 'Your browser does not allow copying. The text is selected, copy it with Ctrl+C.',
      field: 'Text to copy',
    },
  });
</script>

<script lang="ts">
  import { copyText } from '../copy.ts';

  let { href, text: given, label, about, quiet = false }: ({ href: string; text?: undefined } | { href?: undefined; text: string }) & { label: string; /** An outline, beside something that is used more. */ quiet?: boolean; /** Only read out, where the same button stands more than once. */ about?: string } = $props();

  /** The page is no longer only what the server has sent. */
  let runs = $state(false);
  $effect(() => {
    runs = true;
  });
  let message = $state('');
  /** Shown only when the browser does not let us copy. */
  let text = $state<string | null>(null);

  async function copy() {
    if (given !== undefined) return put(given);
    [message, text] = [TEXTS.writing, null];
    let written: string;
    try {
      const response = await fetch(href!, { headers: { accept: 'application/json' }, redirect: 'error' });
      if (!response.ok) {
        message = ((await response.json()) as { message: string }).message;
        return;
      }
      written = await response.text();
    } catch {
      message = TEXTS.failed;
      return;
    }
    await put(written);
  }

  async function put(written: string) {
    [message, text] = (await copyText(written)) ? [TEXTS.copied, null] : [TEXTS.refused, written];
  }

  function select(element: HTMLTextAreaElement) {
    element.focus();
    element.select();
  }
</script>

<div>
  {#if runs}<button type="button" class={{ quiet }} onclick={copy}>{label}{#if about}<span class="hidden">: {about}</span>{/if}</button>{:else if href}<p class="links"><a {href}>{label}{#if about}<span class="hidden">: {about}</span>{/if}</a></p>{/if}
  <span role="status">{message}</span>
  {#if text !== null}<textarea {@attach select} readonly rows="6" aria-label={TEXTS.field} value={text}></textarea>{/if}
</div>

<style>
  div {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }

  p {
    margin: 0;
  }

  /* Takes no gap from what stands beside the button. */
  [role='status']:empty {
    margin-left: -10px;
  }

  .quiet {
    color: inherit;
    background: none;
    border-color: currentcolor;
  }

  .quiet:hover {
    text-decoration: underline;
  }

  textarea {
    flex: 1 1 100%;
    color: var(--cream);
  }
</style>
