<!-- What is shot at: a ready target, own values or a fit. A wrong entry leaves the target as it was. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { importAnyLanguage, loadEngine } from '../../sim/engine.browser.ts';
  import { calculateFit, FitImportError } from '../../sim/engine.ts';
  import { statsFrom, type Damage } from '../../sim/stats.ts';
  import { targetFromFit, TARGETS } from '../../sim/target.ts';
  import { aim, type OwnFit } from '../aim.svelte.ts';
  import { ownTarget } from '../loaded.ts';
  import { number, numberIn, tidy, withUnit } from '../format.ts';
  import { withoutValues } from '../sheet.ts';
  import { DAMAGE, importProblem, missingItems, TEXTS } from '../texts.ts';

  let { version, hasFits }: { version: string; hasFits: boolean } = $props();

  /** The fit is not there any more. */
  class Gone extends Error {}
  type Field = 'signature' | 'speed' | keyof Damage;
  const texts = TEXTS.target;
  const id = $props.id();
  const TYPES = Object.keys(DAMAGE) as (keyof Damage)[];
  const LIMITS = { signature: [1, 100_000], speed: [0, 100_000], resist: [0, 100] } as const;
  const isType = (field: Field): field is keyof Damage => field in DAMAGE;
  const limitsOf = (field: Field) => LIMITS[isType(field) ? 'resist' : field];
  const FIELDS: { field: Field; label: string }[] = [
    { field: 'signature', label: texts.signature },
    { field: 'speed', label: texts.speed },
    ...TYPES.map((field) => ({ field, label: texts.resist(DAMAGE[field]) })),
  ];

  const writtenOf = ({ signature, speed, resist }: typeof aim.target): Record<Field, string> => ({
    signature: tidy(signature),
    speed: tidy(speed),
    em: tidy(resist.em * 100),
    thermal: tidy(resist.thermal * 100),
    kinetic: tidy(resist.kinetic * 100),
    explosive: tidy(resist.explosive * 100),
  });
  let written = $state(writtenOf(aim.own ?? aim.target));
  let wrong = $state<Partial<Record<Field, boolean>>>({});

  let fits = $state.raw<OwnFit[] | null>(null);
  let listFailed = $state(false);
  let choices = $state<HTMLSelectElement>();
  let ownFits = $state<HTMLSelectElement>();
  let picked = $state('');
  let text = $state('');
  let reading = $state(false);
  let problem = $state<string | null>(null);
  /** An answer to anything but the last request is outdated. */
  let turn = 0;

  const summary = $derived.by(() => {
    const { signature, speed, resist } = aim.target;
    const some = TYPES.filter((type) => resist[type] !== 0).map((type) => `${DAMAGE[type]} ${withUnit(tidy(resist[type] * 100), '%')}`);
    return texts.summary(tidy(signature), tidy(speed), some.join(', ') || texts.noResist);
  });

  function choose(choice: typeof aim.choice) {
    aim.choice = choice;
    aim.transversal = null;
    if (choice === 'fit') useFit();
    else if (choice === 'own') {
      aim.own ??= ownTarget(aim.target);
      written = writtenOf(aim.own);
      wrong = {};
      aim.target = aim.own;
    } else aim.target = TARGETS[choice];
  }

  function setOwn(field: Field) {
    const value = numberIn(written[field]);
    const [least, most] = limitsOf(field);
    wrong[field] = !(value >= least && value <= most);
    if (wrong[field]) return;
    const { signature, speed, resist } = aim.own!;
    aim.own = ownTarget(isType(field) ? { signature, speed, resist: { ...resist, [field]: value / 100 } } : { signature, speed, resist, [field]: value });
    aim.target = aim.own;
  }

  function useFit() {
    if (aim.fit) aim.target = { ...targetFromFit(aim.fit.stats, aim.fit.calc, aim.layer), name: aim.fit.name };
  }

  $effect(() => {
    if (aim.choice === 'fit' && hasFits && !fits && !listFailed) void loadList();
  });
  async function loadList() {
    try {
      fits = (await loaded('/ziel')) as OwnFit[];
      listFailed = false;
    } catch (error) {
      console.error(error);
      // An older list is better than none.
      listFailed = fits === null;
    }
  }
  /** What had the focus can go away: the button with its problem, the list with its last fit. */
  async function again() {
    await loadList();
    await tick();
    if (document.activeElement === document.body) (ownFits ?? choices)?.focus();
  }
  async function loaded(path: string): Promise<unknown> {
    // A session that has ended answers with a redirect.
    const response = await fetch(path, { redirect: 'error', headers: { accept: 'application/json' } });
    if (response.status === 404) throw new Gone();
    if (!response.ok) throw new Error(`The target did not load: ${response.status}`);
    return response.json();
  }

  async function read(source: () => Promise<{ esf: string; name?: string }>) {
    const mine = ++turn;
    reading = true;
    problem = null;
    try {
      const { esf, name } = await source();
      const { fit, missing } = await importAnyLanguage(esf, version);
      const { sde } = await loadEngine(version);
      const calc = calculateFit(fit);
      if (mine !== turn) return;
      aim.fit = { name: name || fit.name || (sde.type(fit.ship.type_id)?.name ?? ''), fit, stats: statsFrom(fit, calc), calc };
      if (aim.choice === 'fit') useFit();
      const assumed = withoutValues(fit, sde);
      problem = [missingItems(missing).trim(), assumed.length > 0 && TEXTS.values.withoutValues(assumed).strong].filter(Boolean).join(' ') || null;
    } catch (error) {
      if (mine !== turn) return;
      if (!(error instanceof FitImportError)) console.error(error);
      problem = error instanceof FitImportError ? importProblem(error) : error instanceof Gone ? texts.fitGone : texts.fitFailed;
      // So that it can be chosen again.
      picked = '';
      if (error instanceof Gone) void again();
    }
    reading = false;
  }
</script>

<label>
  {texts.label}
  <select bind:this={choices} value={aim.choice} onchange={(event) => choose(event.currentTarget.value as typeof aim.choice)}>
    <optgroup label={texts.ready}>
      {#each Object.entries(TARGETS) as [key, { name }] (key)}<option value={key}>{name}</option>{/each}
    </optgroup>
    <optgroup label={texts.others}>
      <option value="own">{texts.own}</option>
      <option value="fit">{texts.fit}</option>
    </optgroup>
  </select>
</label>

{#if aim.choice === 'own'}
  <div class="values">
    {#each FIELDS as { field, label } (field)}
      <label>
        {label}
        <input
          bind:value={written[field]}
          onchange={() => setOwn(field)}
          inputmode="decimal"
          autocomplete="off"
          aria-invalid={wrong[field] || undefined}
          aria-describedby={wrong[field] ? `${id}-${field}` : undefined}
        />
      </label>
      {#if wrong[field]}
        {const [least, most] = $derived(limitsOf(field))}
        <p class="wrong" role="alert" id="{id}-{field}">{label}: {texts.wrong(number(least), number(most))}</p>
      {/if}
    {/each}
  </div>
{:else if aim.choice === 'fit'}
  <div class="fit">
    {#if hasFits}
      {#if listFailed}
        <p class="wrong" role="alert">{texts.listFailed} <button type="button" onclick={again}>{TEXTS.engine.retry}</button></p>
      {:else if fits?.length === 0}
        <p>{texts.noFits}</p>
      {:else}
        <label>
          {texts.ownFit}
          <select
            bind:this={ownFits}
            bind:value={picked}
            onchange={() => picked && read(async () => (await loaded(`/ziel/${picked}`)) as { esf: string; name: string })}
          >
            <option value="">{texts.choose}</option>
            {#each fits ?? [] as { id, name, ship } (id)}<option value={id}>{name} ({ship})</option>{/each}
          </select>
        </label>
      {/if}
    {/if}
    <form onsubmit={(event) => (event.preventDefault(), (picked = ''), void read(async () => ({ esf: text })))}>
      <label>{texts.pasteLabel}<textarea rows="4" required bind:value={text}></textarea></label>
      <button>{texts.use}</button>
    </form>
    <p class="wrong" role="alert">{problem ?? ''}</p>
    {#if reading}<p>{texts.loading}</p>{/if}
    {#if aim.fit}
      <label>
        {texts.layer}
        <select bind:value={aim.layer} onchange={useFit}>
          {#each Object.entries(texts.layers) as [layer, name] (layer)}<option value={layer}>{name}</option>{/each}
        </select>
      </label>
      <p>{texts.fitNote}</p>
    {:else}
      <p>{texts.still(aim.target.name)}</p>
    {/if}
  </div>
{/if}
<!-- Own values stand in their fields. -->
<p role="status" class={{ hidden: aim.choice === 'own' }}><strong>{aim.target.name}:</strong> {summary}</p>

<style>
  label {
    display: block;
    font-weight: 600;
  }

  select,
  input,
  textarea {
    display: block;
    width: 100%;
    background: var(--wall);
  }

  .values {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px 10px;
    margin-top: 4px;
  }

  .values p {
    grid-column: 1 / -1;
  }

  .fit,
  form {
    display: grid;
    gap: 8px;
    justify-items: start;
    margin-top: 6px;
  }

  .fit > label,
  form,
  form label {
    width: 100%;
  }

  form {
    margin: 0;
  }

  p {
    margin: 4px 0 0;
    font-size: 15px;
    line-height: 1.25;
  }

  p:empty {
    margin: 0;
  }

  .wrong {
    font-weight: 600;
    color: var(--lamp);
  }
</style>
