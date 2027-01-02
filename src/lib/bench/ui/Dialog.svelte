<!-- A window over the page with a heading and a button to close it. Exists only while it is open, or keeps what is typed in it and opens with `shown`. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { TEXTS } from '../texts.ts';

  let { title, wide = false, shown = true, close: closeText = TEXTS.sources.close, onclose, children }: { title: string; /** For a table. */ wide?: boolean; shown?: boolean; /** What the button says that closes it. */ close?: string; onclose: () => void; children: Snippet } = $props();
  const id = $props.id();
  let open = false;

  function show(dialog: HTMLDialogElement) {
    const close = () => {
      // The event comes later, when another one may be open, or this one again.
      open = false;
      dialog.close();
    };
    $effect(() => {
      if (!shown) {
        // SvelteKit takes the last answer away for a moment before it brings the next one. The window stays, and so does the focus in it.
        const timer = setTimeout(close);
        return () => clearTimeout(timer);
      }
      open = true;
      if (!dialog.open) dialog.showModal();
    });
    // Without this the focus would not go back when the element goes away.
    return close;
  }
</script>

<!-- Escape closes it, and the browser gives the focus back. -->
<dialog class={{ wide }} {@attach show} onclose={({ currentTarget }) => open && !currentTarget.open && onclose()} closedby="any" aria-labelledby="{id}-title">
  <div class="content">
    <header>
      <h2 id="{id}-title">{title}</h2>
      <form method="dialog"><button>{closeText}</button></form>
    </header>
    {@render children()}
  </div>
</dialog>

<style>
  dialog {
    width: min(640px, calc(100vw - 24px));
    max-height: min(85vh, 800px);
    padding: 0;
    overflow: hidden;
    color: var(--cream);
    background: var(--floor);
    border: 3px solid var(--line);
    border-radius: calc(12px * var(--round));
  }

  .wide {
    width: min(1240px, calc(100vw - 24px));
    max-height: 92vh;
  }

  dialog::backdrop {
    background: #000a;
  }

  .content {
    display: flex;
    flex-direction: column;
    max-height: inherit;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    border-bottom: 2px solid var(--wall);
  }

  header button {
    white-space: nowrap;
  }

  h2 {
    margin: 0;
    font-size: 22px;
  }
</style>
