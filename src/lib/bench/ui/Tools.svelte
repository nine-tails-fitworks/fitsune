<!-- The menu with everything that is not needed all the time. Each entry leads to a window. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { TEXTS } from '../texts.ts';
  import Drop from './Drop.svelte';
  import Icon from './Icon.svelte';
  import type { Tool } from './tools.ts';

  let { tools }: { tools: Tool[] } = $props();
  const texts = TEXTS.tools;

  let list: HTMLElement;
  // An entry can go while the menu is open, when the window grows. Its focus must not be lost.
  $effect.pre(() => {
    void tools;
    const had = list?.contains(document.activeElement);
    if (had) void tick().then(() => document.activeElement === document.body && (list.closest('[popover]')?.previousElementSibling as HTMLElement | null)?.focus());
  });

  function onkeydown(event: KeyboardEvent & { currentTarget: HTMLElement }) {
    const all = [...event.currentTarget.querySelectorAll('button')];
    const now = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: -1 }[event.key];
    if (next === undefined || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    all.at(next % all.length)!.focus();
  }
</script>

<Drop label={texts.title}>
  {#snippet face()}<Icon name="menu" /><span class="word">{texts.title}</span>{/snippet}
  {#snippet children(close)}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions (the keys go from one of its buttons to the next) -->
    <ul {onkeydown} bind:this={list}>
      {#each tools as { label, icon, run, danger } (label)}
        <!-- Closed first, so that the focus comes back to the button of the menu afterwards. -->
        <li class={{ apart: danger }}><button type="button" class={{ danger }} onclick={() => (close(), run())}><Icon name={icon} />{label}</button></li>
      {/each}
    </ul>
  {/snippet}
</Drop>

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li button {
    display: flex;
    gap: 12px;
    align-items: center;
    width: 100%;
    text-align: start;
  }

  li button:not(.danger, :hover) {
    color: var(--cream);
    background: none;
    border-color: transparent;
  }

  .apart {
    margin-top: 8px;
    padding-top: 10px;
    border-top: 2px solid var(--outline);
  }
</style>
