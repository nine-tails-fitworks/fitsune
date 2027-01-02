<!-- The values of an Abyssal module or drone, or what an ordinary one becomes with a mutaplasmid. The ship beside them is calculated with every step, and nothing is changed before somebody applies it. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { tag } from '../../i18n.ts';
  import { calculateFit, type Fit, type Mutation } from '../../sim/engine.ts';
  import { abyssOf } from '../../sim/abyss.ts';
  import { statsFrom } from '../../sim/stats.ts';
  import type { Bench } from '../bench.svelte.ts';
  import { compareFits } from '../compare.ts';
  import { setMutation } from '../edit.ts';
  import { number, percent, percentSign, withMinus } from '../format.ts';
  import { LATER_TEXTS } from '../latertexts.ts';
  import { bestOf, isSame, linesOf, mutationOf, readTyped, rollFor, sameRoll, shownDigits, unrolled, withBase, withValue, type Line, type Roll } from '../mutation.ts';
  import { sheetOf } from '../sheet.ts';
  import { TEXTS } from '../texts.ts';
  import type { Problem } from './amount.ts';
  import Dialog from './Dialog.svelte';

  let {
    bench,
    index,
    problem,
    onapply,
    onclose,
  }: {
    bench: Bench;
    index: number;
    problem: Problem | null;
    /** The changed fit, the type that is there now and what has happened. */
    onapply: (edit: (fit: Fit) => Fit, typeId: number, said: string) => void;
    onclose: () => void;
  } = $props();

  const texts = LATER_TEXTS.abyss;
  const id = $props.id();
  const { sde } = untrack(() => bench);
  // The window belongs to the fit it was opened for.
  const item = untrack(() => bench.fit.items[index]!);
  const same = untrack(() => sameRoll(bench.fit, index));
  const isMutated = abyssOf(sde, item.type_id) !== undefined;
  const nameOf = (typeId: number) => sde.type(typeId)!.name;

  const start = rollFor(item, sde)!;
  let roll = $state.raw(start);
  let all = $state(false);
  const indexes = $derived(all ? same : [index]);
  const lines = $derived(linesOf(roll, sde));
  /** What somebody types, as long as it is typed. */
  let typed = $state<Record<number, string>>({});
  const fields: Record<number, HTMLInputElement> = {};

  /** The first four stay in sight. */
  const SHOWN = ['dps', 'ehp', 'repair', 'capacitor', 'speed', 'free.cpu', 'free.powergrid', 'signature'];
  const about = (fit: Fit) => {
    const flown = bench.fly(fit);
    const calc = calculateFit(flown, { validate: true });
    const stats = statsFrom(flown, calc);
    return { stats, sheet: sheetOf(flown, calc, sde, stats), implants: [] };
  };
  const now = $derived(about(setMutation(bench.fit, indexes, roll.typeId, mutationOf(roll))));
  const ship = $derived.by(() => {
    const rows = compareFits({ stats: bench.stats, sheet: bench.sheet, implants: [] }, now).flatMap(({ rows }) => rows);
    return SHOWN.map((key) => rows.find((row) => row.key === key)!);
  });

  const digitsText = (value: number, line: Line) => withMinus(value.toLocaleString(tag(), { maximumFractionDigits: shownDigits(line), signDisplay: 'negative' }));
  const withUnit = (value: number, line: Line) => digitsText(value, line) + (line.unit === '%' ? percentSign() : line.unit && ` ${line.unit}`);
  const changeText = ({ change }: Line) => `${change > 0 ? '+' : ''}${percent(change / 100, 1)}`;

  const set = (line: Line, shown: number) => (roll = withValue(roll, line.id, line.rawOf(shown)));
  function slide(line: Line, shown: number) {
    delete typed[line.id];
    set(line, shown);
  }
  function type(line: Line, text: string) {
    typed[line.id] = text;
    const shown = readTyped(text, line);
    if (typeof shown === 'number') set(line, shown);
  }
  /** What to say about something that is no number. */
  function wrongIn(line: Line): string | null {
    const read = typed[line.id] === undefined ? 0 : readTyped(typed[line.id]!, line);
    return typeof read === 'string' ? read : null;
  }
  /** Every value or its range is another one now. */
  function change(next: Roll) {
    typed = {};
    roll = next;
  }

  const countOf = (which: number[]) => which.reduce((sum, i) => sum + (bench.fit.items[i]!.quantity ?? 1), 0);
  const countText = () => (countOf(indexes) > 1 ? number(countOf(indexes)) : null);
  function put(typeId: number, mutation: Mutation | null, said: string) {
    const chosen = indexes;
    onapply((fit) => setMutation(fit, chosen, typeId, mutation), typeId, said);
  }
  function apply() {
    const wrong = lines.find(wrongIn);
    if (wrong) return fields[wrong.id]?.focus();
    // Whoever has only looked has said nothing about the values. An ordinary module still becomes a mutated one.
    if (isMutated && isSame(roll, start)) return onclose();
    const name = nameOf(roll.typeId);
    put(roll.typeId, mutationOf(roll), isMutated ? texts.applied(countText(), name) : texts.mutated(countText(), nameOf(item.type_id), name));
  }
</script>

<Dialog title={texts.title(nameOf(item.type_id))} wide {onclose}>
  <!-- The browser would refuse the end of a slider for its last digit. -->
  <form class="abyss" novalidate onsubmit={(event) => (event.preventDefault(), apply())}>
    <div class="all">
      {#if problem}<p role="alert" class="wrong">{problem.text}</p>{/if}
      {#if !start.known || !isMutated}<p>{(roll.known ? texts.stored : texts.assumed)(roll.base.name)}</p>{/if}
      <div class="from">
        <label>
          {texts.base}
          <select value={roll.known ? roll.base.id : ''} onchange={({ currentTarget }) => change(withBase(roll, roll.bases.find((type) => type.id === Number(currentTarget.value)) ?? null, sde))}>
            {#if !start.known}<option value="">{texts.unknownBase(start.base.name)}</option>{/if}
            {#each roll.bases as type (type.id)}<option value={type.id}>{type.name}</option>{/each}
          </select>
        </label>
        <label>
          {texts.mutaplasmid}
          <select value={roll.mutaplasmid.id} aria-describedby="{id}-plasmid" onchange={({ currentTarget }) => change({ ...roll, mutaplasmid: roll.mutaplasmids.find((one) => one.id === Number(currentTarget.value))! })}>
            {#each roll.mutaplasmids as one (one.id)}<option value={one.id}>{nameOf(one.id)}</option>{/each}
          </select>
        </label>
        <p id="{id}-plasmid" class="hint">{texts.aboutMutaplasmid}</p>
      </div>
      {#if same.length > 1}
        <div class="buttons" role="group" aria-labelledby="{id}-where">
          <span id="{id}-where">{texts.where}</span>
          <button type="button" aria-pressed={!all} onclick={() => (all = false)}>{texts.only(item.slot.type === 'drone_bay')}</button>
          <button type="button" aria-pressed={all} onclick={() => (all = true)}>{texts.all(number(countOf(same)))}</button>
        </div>
      {/if}

      <section class="ship" aria-labelledby="{id}-ship">
        <h3 id="{id}-ship">{texts.ship}</h3>
        {#each [ship.slice(0, 4), ship.slice(4)] as part, i (i)}
          <dl class={{ core: i === 0 }}>
            {#each part as { key, label, b, difference, better } (key)}
              <!-- Always with its second line, or the sliders would move below the finger. -->
              <div class={{ better: better === 'b', worse: better === 'a' }}>
                <dt>{label}</dt>
                <dd><b>{b}</b><small>{difference}</small></dd>
              </div>
            {/each}
          </dl>
        {/each}
        {#if now.sheet.violations.length > 0}<p class="wrong">{TEXTS.edit.notFitting(now.sheet.violations)}</p>{/if}
      </section>

      <section class="values" aria-labelledby="{id}-values">
        <h3 id="{id}-values">{texts.values}</h3>
        <div class="buttons">
          <button type="button" onclick={() => change(unrolled(roll))}>{texts.toBase}</button>
          <button type="button" onclick={() => change(bestOf(roll, sde))}>{texts.toBest}</button>
          {#if isMutated}<button type="button" class="danger" onclick={() => put(roll.base.id, null, texts.removed(countText(), roll.base.name))}>{texts.remove}</button>{/if}
        </div>
        <ul>
          {#each lines as line (line.id)}
            {const { label, unit, value, base, min, max, better, outside } = $derived(line)}
            {const wrong = $derived(wrongIn(line))}
            <li>
              <b id="{id}-{line.id}">{label}</b>
              <!-- The sign and the word say it too, not only the colour. -->
              <span class={['change', { better: better === true, worse: better === false }]}>
                {#if better === null}{texts.same}{:else}<span aria-hidden="true">{better ? '▲' : '▼'}</span> {changeText(line)} {better ? texts.better : texts.worse}{/if}
              </span>
              <input
                type="range"
                {min}
                {max}
                step="any"
                {value}
                aria-label={texts.slider(label)}
                aria-valuetext={withUnit(value, line)}
                oninput={({ currentTarget }) => slide(line, Number(currentTarget.value))}
              />
              <span class="field">
                <input
                  bind:this={fields[line.id]}
                  value={typed[line.id] ?? digitsText(value, line)}
                  inputmode={min < 0 ? 'text' : 'decimal'}
                  autocomplete="off"
                  aria-label={unit ? `${label} (${unit})` : label}
                  aria-invalid={wrong !== null || undefined}
                  aria-describedby="{id}-about-{line.id}"
                  oninput={({ currentTarget }) => type(line, currentTarget.value)}
                  onchange={() => wrong === null && delete typed[line.id]}
                />
                <span aria-hidden="true">{unit}</span>
              </span>
              <small id="{id}-about-{line.id}">
                {texts.baseValue(withUnit(base, line))} · {texts.range(digitsText(min, line), withUnit(max, line))}
                {#if wrong}<strong>{wrong}</strong>{:else if outside}<strong>{texts.outside}</strong>{/if}
              </small>
            </li>
          {/each}
        </ul>
      </section>
    </div>
    <div class="buttons end">
      <button type="button" onclick={onclose}>{texts.cancel}</button>
      <button class="apply">{texts.apply}</button>
    </div>
  </form>
</Dialog>

<style>
  .abyss {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .all {
    display: grid;
    gap: 14px 24px;
    align-content: start;
    padding: 12px 16px;
    overflow-y: auto;
    /* What gets the focus does not hide behind the core values. */
    scroll-padding: 160px 0 8px;
  }

  p,
  ul,
  dl,
  h3 {
    margin: 0;
  }

  h3 {
    margin-bottom: 6px;
    font-size: 17px;
    line-height: 1.3;
  }

  .hint,
  small {
    font-size: 14px;
    line-height: 1.3;
  }

  .from {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr));
    gap: 6px 16px;
  }

  .from p {
    grid-column: 1 / -1;
  }

  .from label {
    min-width: 0;
    font-weight: 600;
  }

  select {
    display: block;
    width: 100%;
    margin-top: 4px;
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .end {
    justify-content: end;
    padding: 10px 16px;
    border-top: 2px solid var(--wall);
  }

  button:not(.apply, :hover) {
    color: var(--cream);
    background: var(--wall);
    border-color: var(--outline);
  }

  button[aria-pressed='true']:not(:hover) {
    color: var(--ink);
    background: var(--lamp);
    border-color: var(--lamp);
  }

  /* Not only by its colour. */
  button[aria-pressed='true']::before {
    content: '✓ ' / '';
  }

  button.danger:not(:hover) {
    background: var(--floor);
    border-color: var(--coral);
  }

  dl {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 4px;
  }

  dl div {
    min-width: 0;
    padding: 2px 8px 4px;
    line-height: 1.2;
    background: var(--wall);
    border-left: 4px solid transparent;
    border-radius: calc(6px * var(--round));
  }

  dl .better {
    border-color: var(--lamp);
  }

  dl .worse {
    border-color: var(--coral);
  }

  dt {
    font-size: 13px;
  }

  dd {
    margin: 0;
    font-size: 15px;
  }

  dd small {
    display: block;
  }

  .wrong,
  strong {
    font-weight: 600;
    color: #ffb39f;
  }

  /* On a phone the four core values stay at the top and what does not fit comes last, so that nothing moves below the finger. */
  .ship {
    display: contents;
  }

  .ship h3 {
    margin-bottom: -8px;
  }

  .core {
    position: sticky;
    top: -12px;
    z-index: 1;
    margin: 0 -16px;
    padding: 6px 16px;
    background: var(--floor);
  }

  .ship .wrong {
    order: 1;
  }

  ul {
    display: grid;
    gap: 6px;
    margin-top: 8px;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 2px 14px;
    align-items: center;
    padding: 6px 12px 8px;
    background: var(--wall);
    border-radius: calc(8px * var(--round));
  }

  li b {
    hyphens: auto;
  }

  .change {
    grid-row: 3;
    grid-column: 1 / -1;
    font-size: 14px;
  }

  .change.better {
    color: var(--lamp);
  }

  .change.worse {
    color: #ffb39f;
  }

  input[type='range'] {
    grid-row: 2;
    grid-column: 1 / -1;
    width: 100%;
    min-width: 0;
    min-height: 44px;
    margin: 0;
    padding: 0;
    accent-color: var(--lamp);
  }

  .field {
    grid-row: 1;
    grid-column: 2;
    display: flex;
    width: 150px;
    gap: 6px;
    align-items: center;
  }

  .field input {
    width: 0;
    min-width: 0;
    flex: 1;
    text-align: right;
  }

  .field span {
    min-width: 34px;
  }

  li small {
    grid-column: 1 / -1;
  }

  strong {
    display: block;
  }

  /* On a low screen it would leave hardly any room for them. */
  @media (max-height: 600px) {
    .all {
      scroll-padding-top: 8px;
    }

    .core {
      position: static;
    }
  }

  /* What the ship gains stays in sight while somebody moves a slider. */
  @media (min-width: 900px) {
    .all {
      scroll-padding-top: 8px;
      grid-template-columns: minmax(0, 1fr) 330px;
    }

    .all > :not(.ship) {
      grid-column: 1;
    }

    .ship {
      position: sticky;
      top: 0;
      display: grid;
      grid-row: 1 / span 6;
      grid-column: 2;
      gap: 4px;
      align-self: start;
    }

    .ship h3 {
      margin-bottom: 2px;
    }

    .core {
      position: static;
      margin: 0;
      padding: 0;
    }

    .change {
      grid-row: 1;
      grid-column: 2;
      text-align: right;
    }

    li {
      grid-template-columns: minmax(0, 1fr) 150px;
    }

    .field {
      grid-row: 2;
    }

    input[type='range'] {
      grid-row: 2;
      grid-column: 1;
    }
  }
</style>
