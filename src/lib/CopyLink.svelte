<!-- A link that is shown only once, or a name, and a button that copies it. -->
<script module lang="ts">
  import { texts } from './i18n.ts';

  const TEXTS = texts({
    de: {
      copy: { link: 'Link kopieren', name: 'Name kopieren' },
      copied: { link: 'Der Link ist kopiert.', name: 'Der Name ist kopiert.' },
      refused: {
        link: 'Der Browser erlaubt das Kopieren nicht. Der Link ist markiert, kopiere ihn mit Strg+C.',
        name: 'Der Browser erlaubt das Kopieren nicht. Der Name ist markiert, kopiere ihn mit Strg+C.',
      },
    },
    en: {
      copy: { link: 'Copy link', name: 'Copy name' },
      copied: { link: 'The link is copied.', name: 'The name is copied.' },
      refused: {
        link: 'Your browser does not allow copying. The link is selected, copy it with Ctrl+C.',
        name: 'Your browser does not allow copying. The name is selected, copy it with Ctrl+C.',
      },
    },
  });
</script>

<script lang="ts">
  import { copyText } from './copy.ts';

  let { link, label, what = 'link' }: { link: string; label: string; what?: 'link' | 'name' } = $props();
  const id = $props.id();

  let field: HTMLInputElement;
  let copied = $state('');
  async function copy() {
    if (await copyText(link)) copied = TEXTS.copied[what];
    else {
      field.select();
      copied = TEXTS.refused[what];
    }
  }
</script>

<div>
  <label for={id}>{label}</label>
  <input {id} readonly value={link} bind:this={field} />
  <button type="button" onclick={copy}>{TEXTS.copy[what]}</button>
  <span role="status">{copied}</span>
</div>

<style>
  div {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }

  input {
    flex: 1 1 100%;
  }
</style>
