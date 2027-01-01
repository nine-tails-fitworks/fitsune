<!-- The fit of now as text, in the forms other programs know. What each one leaves out stands there before it is copied. -->
<script lang="ts">
  import { copyText } from '../../copy.ts';
  import { FitImportError, importKnown, type Fit } from '../../sim/engine.ts';
  import { exportDna, exportEft, exportRolledEft } from '../../sim/export.ts';
  import { losses } from '../../sim/losses.ts';
  import { allSkills } from '../../sim/skills.ts';
  import type { Bench } from '../bench.svelte.ts';
  import { readBack } from '../readback.ts';
  import { LATER_TEXTS } from '../latertexts.ts';
  import { TEXTS } from '../texts.ts';
  import Dialog from './Dialog.svelte';

  /** `name` is the one the fit has on this page. */
  let { bench, name, onclose }: { bench: Bench; name: string; onclose: () => void } = $props();

  const texts = LATER_TEXTS.copy;
  const id = $props.id();
  type Form = keyof typeof texts.forms;
  const FORMS = Object.keys(texts.forms) as Form[];
  const fit = $derived<Fit>({ ...bench.fit, name });
  let message = $state.raw({ text: '' });
  /** Shown only when the browser does not let us copy. */
  let field = $derived.by<Form | null>(() => (void fit, null));

  const copies = $derived.by(() => {
    const rolled = fit.items.some(({ mutation, slot }) => mutation && slot.type !== 'cargo') && exportRolledEft(fit) !== null;
    return FORMS.filter((form) => (form === 'eft' ? !rolled : rolled || (form !== 'game' && form !== 'rolled'))).map((form) => ({ form, ...written(form, fit) }));
  });

  function written(form: Form, fit: Fit): { text: string; missing: string[] } | { text: null; missing: [] } {
    try {
      if (form === 'esf') {
        const { text, lost } = readBack(fit, bench.sde);
        return { text, missing: lost };
      }
      const text = form === 'dna' ? exportDna(fit) : form === 'rolled' ? exportRolledEft(fit)! : exportEft(fit);
      const { fit: again } = importKnown(text, allSkills(bench.sde, 5), bench.sde);
      return { text, missing: [...(again.name === '' ? [texts.name] : []), ...losses(fit, again).map((loss) => LATER_TEXTS.losses[loss])] };
    } catch (error) {
      if (!(error instanceof FitImportError)) console.error(error);
      return { text: null, missing: [] };
    }
  }

  async function copy(form: Form, text: string) {
    if (await copyText(text)) {
      field = null;
      message = { text: texts.done(texts.forms[form].name) };
    } else {
      field = form;
      message = { text: texts.notAllowed };
    }
  }

  function select(element: HTMLTextAreaElement) {
    element.focus();
    element.select();
  }
</script>

<Dialog title={TEXTS.copy.title} {onclose}>
  <div class="export">
    {#each copies as { form, text, missing }, i (form)}
      <section aria-labelledby="{id}-{i}">
        <h3 id="{id}-{i}">{texts.forms[form].name}</h3>
        <p>{texts.forms[form].about}</p>
        {#if text === null}
          <p><strong>{texts.failed}</strong></p>
        {:else}
          <p>{#if missing.length > 0}<strong>{texts.missing(missing)}</strong>{:else}{texts.nothingMissing}{/if}</p>
          <button type="button" onclick={() => copy(form, text)}>{texts.button(texts.forms[form].name)}</button>
          {#if field === form}
            <textarea {@attach select} readonly rows="8" autocomplete="off" aria-label={texts.field(texts.forms[form].name)} value={text}></textarea>
          {/if}
        {/if}
      </section>
    {/each}
    <!-- Only a new element is read out for sure. -->
    <div role="status">{#key message}<p>{message.text}</p>{/key}</div>
  </div>
</Dialog>

<style>
  .export {
    padding: 4px 16px 18px;
    overflow-y: auto;
  }

  p {
    margin: 4px 0;
  }

  textarea {
    display: block;
    width: 100%;
    margin-top: 10px;
  }
</style>
