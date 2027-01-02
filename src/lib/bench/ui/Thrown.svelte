<!-- On the page after a workbench was closed: the draft that was thrown away with it can come back. -->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { bringBack, rawDraft } from '../draft.ts';
  import { LATER_TEXTS } from '../latertexts.ts';
  import { TEXTS } from '../texts.ts';
  import { thrown } from '../thrown.svelte.ts';

  let { login }: { /** The mark of the session. */ login: string | null } = $props();
  const texts = LATER_TEXTS.leaving;
  let occupied = $state(false);
  let failed = $state(false);

  function back() {
    const { key, raw } = thrown.it!;
    failed = !bringBack(key, raw, login);
    occupied = failed && rawDraft(key) !== null;
    if (failed) return;
    thrown.it = null;
    void goto(key === 'neu' ? '/werkbank' : `/fits/${key}`);
  }
</script>

{#if thrown.it}
  <div class="line">
    <p role="status">{occupied ? texts.occupied : failed ? texts.failed : texts.dropped(thrown.it.name)}</p>
    {#if !occupied}<button type="button" onclick={back}>{TEXTS.save.bringBack}</button>{/if}
  </div>
{/if}

<style>
  .line {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    align-items: center;
    margin: 0 0 8px;
    padding: 4px 12px;
    background: var(--floor);
    border-left: 5px solid var(--lamp);
    border-radius: calc(10px * var(--round));
  }

  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
