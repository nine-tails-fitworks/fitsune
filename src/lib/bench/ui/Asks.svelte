<!-- What the person has to decide about saving or about the draft, before something would be lost. -->
<script lang="ts">
  import { GRANT } from '../../grant.ts';
  import { draftTime } from '../draft.ts';
  import { LATER_TEXTS } from '../latertexts.ts';
  import type { Saving } from '../saving.svelte.ts';
  import { TEXTS } from '../texts.ts';
  import Dialog from './Dialog.svelte';

  let { saving, asks }: { saving: Saving; asks: NonNullable<Saving['asks']> } = $props();
  const texts = LATER_TEXTS.asks;
  const id = $props.id();
</script>

<Dialog title={texts.titles[asks]} close={asks === 'leave' || asks === 'replace' ? texts.cancel : TEXTS.sources.close} onclose={() => saving.dismiss()}>
  <div class="question">
    {#if asks === 'leave'}
      <p>{texts.leaveText(saving.name)}{#if saving.kept === null}{' '}{texts.noDraft}{/if}</p>
      <div class="answers">
        <button type="button" onclick={() => saving.save()}>{TEXTS.save.save}</button>
        {#if saving.kept !== null}<button type="button" onclick={() => saving.leaveIt()}>{texts.leaveIt}</button>{/if}
        <button type="button" class="danger" onclick={() => saving.leaveWithout()}>{LATER_TEXTS.leaving.drop}</button>
      </div>
    {:else if asks === 'replace'}
      {#if saving.waiting}
        {const { name, at, text } = $derived(saving.waiting)}
        <p>{texts.replaceText(name, draftTime(at))}</p>
        {#if saving.problem}<p role="alert">{saving.problem}</p>{/if}
        <div class="answers">
          {#if text !== null && !saving.guest}<button type="button" aria-disabled={saving.busy} onclick={() => saving.saveWaiting()}>{texts.storeFirst(name)}</button>{/if}
          <button type="button" class="danger" aria-disabled={saving.busy} onclick={() => saving.busy || saving.replaceWaiting()}>{texts.replace}</button>
        </div>
      {/if}
    {:else if asks === 'lost'}
      <p>{texts.lostText}</p>
      <ul>{#each saving.lost as part, i (i)}<li>{part}</li>{/each}</ul>
      <p>{texts.lostHint}</p>
      <button type="button" onclick={() => saving.save({ lossy: true })}>{texts.lossy}</button>
    {:else if asks === 'login'}
      <p>{texts.loginText} {saving.beside ? texts.loginBeside : saving.kept === null ? texts.loginNotKept : texts.loginKept}</p>
      <p>{GRANT.login}</p>
      <form method="post" action="/auth/login"><button>{texts.login}</button></form>
    {:else if asks === 'name'}
      <form onsubmit={(event) => (event.preventDefault(), saving.save({ name: saving.typed }))}>
        {#if saving.problem}<p role="alert" id="{id}-problem">{saving.problem}</p>{/if}
        <label>
          {texts.name}
          <!-- svelte-ignore a11y_autofocus -->
          <input bind:value={saving.typed} required autocomplete="off" autofocus aria-invalid={saving.problem !== '' || undefined} aria-describedby={saving.problem ? `${id}-problem` : undefined} />
        </label>
        <button aria-disabled={saving.busy}>{TEXTS.save.save}</button>
      </form>
    {:else}
      <p>{texts.otherText}</p>
      <button type="button" onclick={() => saving.takeOther()}>{texts.take}</button>
      <button type="button" onclick={() => saving.keepThis()}>{texts.keep}</button>
    {/if}
  </div>
</Dialog>

<style>
  .question,
  form {
    display: grid;
    gap: 14px;
    justify-items: start;
  }

  .question {
    padding: 14px 16px 18px;
    overflow-y: auto;
  }

  .answers {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  p,
  ul {
    margin: 0;
    overflow-wrap: anywhere;
  }

  button {
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  [role='alert'] {
    font-weight: 600;
    color: var(--lamp);
  }

  form,
  label {
    width: 100%;
    font-weight: 600;
  }

  input {
    display: block;
    width: 100%;
    margin-top: 6px;
    background: var(--wall);
  }
</style>
