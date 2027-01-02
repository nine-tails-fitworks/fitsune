<!-- What the fit does to a target: the target, the distance, the curve and the charges to choose from. Needs the engine. -->
<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { ATTR } from '../../sim/attributes.ts';
  import type { Fit } from '../../sim/engine.ts';
  import { attr } from '../../sim/stats.ts';
  import { angularSpeed, damageAgainst, dpsCurve, reachOf, transversalCurve } from '../../sim/target.ts';
  import { aim } from '../aim.svelte.ts';
  import type { Bench } from '../bench.svelte.ts';
  import type { Tabs } from '../tabs.svelte.ts';
  import { catalogOf } from '../catalog.ts';
  import { betterAmmo, chargeOf } from '../charge.ts';
  import { bestRange, chargeGroups, loadCharge, slotKey, usable, valueOf, type ChargeValue, type Loaded } from '../loaded.ts';
  import { HARDPOINTS, sameKind, sameWeapons, type Rack } from '../edit.ts';
  import { number, numberIn, percent, tidy } from '../format.ts';
  import { TEXTS } from '../texts.ts';
  import Ammo, { type Sort } from './Ammo.svelte';
  import ChargeLook from './Charge.svelte';
  import Curve from './Curve.svelte';
  import Drop from './Drop.svelte';
  import type { Share } from './edit.ts';
  import Panel from './Panel.svelte';
  import Target from './Target.svelte';

  let {
    bench,
    tabs,
    version,
    hasFits,
    onload,
    onchosen,
  }: {
    bench: Bench;
    tabs: Tabs;
    /** Of the game data, to read a fit as a target. */
    version: string;
    /** Somebody is logged in. */
    hasFits: boolean;
    /** Null unloads. */
    onload: (indexes: number[], typeId: number | null) => void;
    /** The slots a charge would go into, while somebody can see the charges. */
    onchosen: (slots: string[]) => void;
  } = $props();

  const texts = TEXTS.target;
  const id = $props.id();
  /** So long the comparison may hold up the page at once. */
  const SLICE_MS = 10;
  let ammo = $state<Ammo>();

  /** The slots of the chosen modules and their type. They stay together, whatever others are loaded with. */
  let kept = $derived.by<{ typeId: number; slots: string[] } | null>(() => (void bench, null));
  const keptOf = (indexes: number[]) => ({ typeId: bench.flown.items[indexes[0]!]!.type_id, slots: indexes.map((index) => slotKey(bench.flown, index)) });
  /** Without those that hold something else now. */
  const same = $derived(bench.flown.items.flatMap(({ type_id }, i) => (type_id === kept?.typeId && kept.slots.includes(slotKey(bench.flown, i)) ? [slotKey(bench.flown, i)] : [])));
  const groups = $derived(chargeGroups(bench.flown, bench.sde, bench.sheet, same));
  const deals = ([first]: number[]) => attr(bench.calc.items[first!], ATTR.dps) > 0;
  const group = $derived.by<number[] | null>(() => {
    // With all replaced it is what took their place. That can be several, and then it is the largest.
    const inSlots = (slots: string[]) => groups.filter((group) => group.some((index) => slots.includes(slotKey(bench.flown, index)))).sort((a, b) => b.length - a.length)[0];
    return inSlots(same) ?? inSlots(kept?.slots ?? []) ?? groups.find(deals) ?? groups[0] ?? null;
  });

  /** The slot somebody came from. While it is in the group it is the one that can be loaded alone. */
  let from = $state<string | null>(null);
  const seat = $derived(group && (group.find((index) => slotKey(bench.flown, index) === from) ?? group[0]!));
  const placeOf = (index: number) => {
    const { slot } = bench.flown.items[index]!;
    return 'index' in slot ? `${TEXTS.board.slots[slot.type as Rack]} ${slot.index + 1}` : '';
  };
  /** For weapons that are not the only ones of their kind. `chosen` is null when it is neither only this one nor all of them. */
  function choiceAt(index: number) {
    const { length: count } = sameKind(bench.flown, bench.sde, index);
    if (count < 2) return null;
    const chosen = !group?.includes(index) ? null : group.length === 1 ? 'one' : group.length === count ? 'all' : null;
    return { place: placeOf(index), count, chosen } as const;
  }
  function choose(index: number, alone: boolean) {
    from = slotKey(bench.flown, index);
    kept = keptOf(alone ? [index] : sameKind(bench.flown, bench.sde, index));
  }
  /** The same choice for the buttons at a slot. */
  export function shareAt(index: number): Share | null {
    const choice = choiceAt(index);
    if (!choice) return null;
    // Of a group that is only some of them all are the next step.
    const alone = choice.chosen === 'all' || !group?.includes(index);
    return {
      label: TEXTS.ammo.choose(alone ? TEXTS.ammo.onlyThis(choice.place) : TEXTS.ammo.allSame(choice.count)),
      count: alone ? 1 : choice.count,
      run: () => {
        choose(index, alone);
        // Only there the slots are marked.
        tabs.show('ammo');
      },
    };
  }
  $effect(() => onchosen(group && tabs.sees('ammo') ? group.map((index) => slotKey(bench.flown, index)) : []));
  onDestroy(() => onchosen([]));

  /** Leads to the charges for the module at `index` and all that are loaded with it, unless it was chosen alone. */
  export async function showAmmo(index: number) {
    from = slotKey(bench.flown, index);
    if (group?.length !== 1 || group[0] !== index) kept = keptOf(sameWeapons(bench.flown, bench.sde, index));
    tabs.show('ammo');
    await tick();
    ammo?.focus();
  }

  /** The tip beside the diagram needs it, too. */
  const compares = $derived(tabs.sees('ammo') || tabs.sees('target') || tabs.on);
  type Compared = { for: Fit; module: number; group: number[]; sorts: (Loaded & Pick<Sort, 'name' | 'kind' | 'marks'> & { value: ChargeValue; usable: boolean })[]; span: number };
  /** Of the fit before until the one for the fit of now is complete. */
  let compared = $state.raw<Compared | null>(null);
  let failed = $state(false);

  // The core values come first: this starts after the frame with them and goes on in slices. A newer fit or group ends it.
  $effect(() => {
    const { flown, sde } = bench;
    const indexes = group;
    failed = false;
    if (!indexes || !compares) return void (compared = null);
    const { type_id: module, charge: now } = flown.items[indexes[0]!]!;
    const charges: Pick<Sort, 'typeId' | 'name' | 'kind' | 'marks'>[] = catalogOf(sde).chargesFor(module).map(({ typeId }) => chargeOf(sde, typeId));
    // What is loaded is always there, even if it does not belong there.
    if (now && !charges.some(({ typeId }) => typeId === now.type_id)) charges.push({ ...chargeOf(sde, now.type_id), kind: null });
    const sorts: Compared['sorts'] = [];
    let span = 0;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      const start = performance.now();
      try {
        while (sorts.length < charges.length && performance.now() - start < SLICE_MS) {
          const sort = charges[sorts.length]!;
          const loaded = loadCharge(flown, indexes, sort.typeId);
          span = Math.max(span, reachOf(loaded.fit, loaded.calc));
          sorts.push({ ...sort, ...loaded, value: valueOf(loaded, indexes), usable: usable(loaded, indexes) });
        }
      } catch (error) {
        console.error(error);
        ammo?.keepFocus();
        failed = true;
        compared = null;
        return;
      }
      if (sorts.length < charges.length) timer = setTimeout(step);
      else compared = { for: flown, module, group: indexes, sorts, span };
    };
    const frame = requestAnimationFrame(() => (timer = setTimeout(step)));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  });

  const nameOf = (index: number) => bench.sde.type(bench.flown.items[index]!.type_id)?.name ?? '';
  const isMixed = (indexes: number[]) => new Set(indexes.map((index) => bench.flown.items[index]!.charge?.type_id)).size > 1;
  /** Null also when they hold different ones. */
  const loadedIn = (indexes: number[]) => {
    const charge = isMixed(indexes) ? undefined : bench.flown.items[indexes[0]!]!.charge;
    return charge ? { typeId: charge.type_id, name: bench.sde.type(charge.type_id)?.name ?? '' } : null;
  };
  /** The comparison, unless it is one of other modules. */
  const current = $derived(group && compared?.module === bench.flown.items[group[0]!]!.type_id ? compared : null);

  const across = $derived(aim.transversal ?? aim.target.speed);
  const shotAt = $derived({ ...aim.target, transversal: across });
  const curve = $derived(dpsCurve(bench.flown, bench.calc, shotAt, 100, current?.span));
  const best = $derived(bestRange(curve.points));
  /** Down to 100 m, like all distances on the page. */
  const end = $derived(Math.floor(curve.points.at(-1)!.distance / 100) * 100);
  const distance = $derived(Math.min(aim.distance, end));
  const reach = $derived(reachOf(bench.flown, bench.calc));
  /** Something deals damage, but nothing on board has a formula. That must not look like 0. */
  const unknown = $derived(curve.notCalculated.length > 0 && reach === 0);
  const arrives = $derived(damageAgainst(bench.flown, bench.calc, shotAt, distance).dps);
  const sorts = $derived.by<(Sort & { usable: boolean })[] | null>(() => {
    if (!current) return null;
    const { group } = current;
    return current.sorts.map(({ typeId, name, kind, marks, value, usable, fit, calc }) => ({
      typeId: typeId!,
      name,
      kind,
      marks,
      value,
      usable,
      ...damageAgainst(fit, calc, shotAt, distance, group),
    }));
  });

  const km = (metres: number) => {
    const tenths = Math.round(metres / 100);
    return number(tenths / 10, tenths % 10 === 0 ? 0 : 1);
  };
  /** Only said when several weapons deal damage. */
  const weapon = $derived(group && groups.filter(deals).length > 1 ? nameOf(group[0]!) : null);
  /** What would bring more in all weapons that are loaded like this one. */
  const tip = $derived.by(() => {
    const now = group && loadedIn(group);
    if (!group || !now || !sorts) return null;
    const found = betterAmmo(sorts.filter(({ value }) => value === 'ranked'), now.typeId);
    if (!found) return null;
    const type = bench.sde.type(bench.flown.items[group[0]!]!.type_id);
    const kind = HARDPOINTS.find(({ effect }) => type?.effectIds.has(effect))?.kind ?? null;
    return { ...found, now, kind, indexes: sameWeapons(bench.flown, bench.sde, group[0]!) };
  });
  const noTip = $derived.by(() => {
    const now = group && loadedIn(group);
    const ranked = (sorts ?? []).filter(({ value }) => value === 'ranked');
    if (!now || !ranked.some(({ typeId }) => typeId === now.typeId)) return TEXTS.ammo.noTip;
    const better = betterAmmo(ranked.map((sort) => ({ ...sort, usable: true })), now.typeId);
    return better ? TEXTS.ammo.noSkill(weapon, better.best.name) : TEXTS.ammo.goodTip(weapon);
  });
  let tipBox: HTMLElement;
  /** Below the tip, in px. Without it a column that is scrolled to its end would slide under the pointer when the tip gets shorter. */
  let room = $state(0);
  $effect.pre(() => {
    void [tip, noTip];
    if (!tipBox) return;
    const before = tipBox.offsetHeight + untrack(() => room);
    room = before;
    void tick().then(() => {
      if (!tipBox) return;
      room = Math.max(0, before - tipBox.offsetHeight);
      giveBack();
    });
  });
  /** As soon as nothing moves without it. */
  function giveBack() {
    if (room > 0 && [tipBox.closest('.panel')!, document.documentElement].every(({ scrollTop, clientHeight, scrollHeight }) => scrollTop === 0 || scrollTop + clientHeight <= scrollHeight - room)) room = 0;
  }
  function loadTip({ indexes, best }: NonNullable<typeof tip>) {
    // Its button goes with it.
    tipBox.focus({ preventScroll: true });
    kept = keptOf(indexes);
    onload(indexes, best.typeId);
  }

  const step = $derived(end > 30_000 ? 1 : 0.1);
  /** What is in the field. It follows the slider. */
  let written = $derived(km(distance));
  let wrong = $derived.by(() => (void [distance, end], false));
  function setDistance() {
    const metres = numberIn(written) * 1000;
    wrong = !(metres <= end);
    if (!wrong) aim.distance = metres;
  }

  /** More than any two ships reach. */
  const MOST = 100_000;
  /** The largest that was typed in, or came from a faster target. The scale does not shrink while somebody moves the line. */
  let widest = $derived.by(() => (void aim.target, untrack(() => aim.transversal ?? 0)));
  const most = $derived(Math.max(500, Math.ceil(aim.target.speed / 50) * 100, widest));
  const acrossStep = $derived(most > 1000 ? 10 : 1);
  let writtenAcross = $derived(tidy(across));
  let wrongAcross = $derived.by(() => (void across, false));
  function setAcross() {
    const speed = numberIn(writtenAcross);
    wrongAcross = !(speed <= MOST);
    if (wrongAcross) return;
    widest = Math.max(widest, speed);
    aim.transversal = speed;
  }

  const AXES = ['distance', 'transversal'] as const;
  let axis = $state<(typeof AXES)[number]>('distance');
  const drawn = $derived.by(() => {
    if (axis === 'distance') {
      return {
        points: curve.points.map(({ distance, dps }) => ({ at: distance, dps })),
        band: best.dps > 0 ? best : null,
        mark: curve.lockLimited ? { at: curve.points.at(-1)!.distance, text: texts.lock(km(end)) } : null,
        chosen: distance,
        step: step * 1000,
        axis: texts.distanceIn,
        unit: 'km',
        about: best.dps > 0 ? texts.curveText(km(best.from), km(best.to), number(best.dps, 1)) : texts.noCurveText,
        show: km,
        onmove: (metres: number) => (aim.distance = Math.min(metres, end)),
      };
    }
    const points = transversalCurve(bench.flown, bench.calc, aim.target, distance, most).map(({ transversal, dps }) => ({ at: transversal, dps }));
    return {
      points,
      band: null,
      mark: aim.target.speed > 0 ? { at: aim.target.speed, text: texts.fullSpeed } : null,
      chosen: across,
      step: acrossStep,
      axis: texts.transversalIn,
      unit: 'm/s',
      about: texts.transversalText(km(distance), number(points[0]!.dps, 1), number(points.at(-1)!.dps, 1)),
      show: tidy,
      onmove: (speed: number) => (aim.transversal = speed),
    };
  });
</script>

<svelte:window onscrollcapture={giveBack} />

<Panel name="target" {tabs}>
  <section aria-labelledby="{id}-title">
    <div class="title">
      <h2 id="{id}-title">{texts.title}</h2>
      <Drop label={texts.help} kind="help">
        {#snippet face()}<span aria-hidden="true">?</span>{/snippet}
        {#snippet children()}
          {#await import('../latertexts.ts') then { LATER_TEXTS }}
            <dl class="help">{#each LATER_TEXTS.curveHelp as [what, text] (what)}<dt>{what}</dt><dd>{text}</dd>{/each}</dl>
          {:catch}{TEXTS.alternatives.notLoaded}{/await}
        {/snippet}
      </Drop>
    </div>
    <div class="aim">
      <div><Target {version} {hasFits} /></div>
      <div>
        <div class="distance">
          <label class="slider">
            <span>{texts.distance}</span>
            <input
              type="range"
              min="0"
              max={end / 1000}
              {step}
              value={distance / 1000}
              aria-valuetext="{km(distance)} km"
              oninput={(event) => (aim.distance = Math.min(Number(event.currentTarget.value) * 1000, end))}
            />
          </label>
          <label class="field">
            <span class="hidden">{texts.distanceIn}</span>
            <input
              bind:value={written}
              onchange={setDistance}
              inputmode="decimal"
              autocomplete="off"
              aria-invalid={wrong || undefined}
              aria-describedby={wrong ? `${id}-wrong` : undefined}
            />
            <span aria-hidden="true">km</span>
          </label>
        </div>
        {#if wrong}<p class="wrong" role="alert" id="{id}-wrong">{texts.wrong('0', km(end))}</p>{/if}
        <div class="distance">
          <label class="slider">
            <span>{texts.transversal}</span>
            <input
              type="range"
              min="0"
              max={most}
              step={acrossStep}
              value={across}
              aria-valuetext="{tidy(across)} m/s"
              oninput={(event) => (aim.transversal = Number(event.currentTarget.value))}
            />
          </label>
          <label class="field">
            <span class="hidden">{texts.transversalIn}</span>
            <input
              bind:value={writtenAcross}
              onchange={setAcross}
              inputmode="decimal"
              autocomplete="off"
              aria-invalid={wrongAcross || undefined}
              aria-describedby={wrongAcross ? `${id}-across` : undefined}
            />
            <span aria-hidden="true">m/s</span>
          </label>
        </div>
        {#if wrongAcross}<p class="wrong" role="alert" id="{id}-across">{texts.wrong('0', number(MOST))}</p>{/if}
        <div class="angular">
          <span title={texts.angular}><span class="hidden">{texts.angular} </span>{number(angularSpeed(bench.calc, shotAt, distance), 4)} rad/s</span>
          <button type="button" title={texts.fullSpeed} aria-label={texts.fullSpeed} aria-pressed={across === aim.target.speed} onclick={() => (aim.transversal = null)}>{texts.fullSpeedShort}</button>
        </div>
        {#if curve.missiles}<p>{texts.missiles}</p>{/if}
        {#if aim.distance > end + 100}<p>{texts.nearer(km(aim.distance), km(distance))}</p>{/if}
        <dl>
          <div class="arrives">
            <dt>{texts.arrives}</dt>
            <dd class={{ unknown }}>{unknown ? texts.unknown : `${number(arrives, 1)} DPS`}</dd>
            {#if !unknown}<dd class="more">{curve.notCalculated.length > 0 ? texts.arrivesPartly : texts.arrivesMore}</dd>{/if}
          </div>
          <div>
            <dt>{texts.paper}</dt>
            <dd>{number(bench.stats.dps.total, 1)} DPS</dd>
            <dd class="more">{texts.paperMore}</dd>
          </div>
          <div>
            <dt>{texts.best}</dt>
            <dd>{best.dps > 0 ? `${km(best.from)}–${km(best.to)} km` : unknown ? texts.unknown : texts.noBest}</dd>
            {#if !unknown}<dd class="more">{best.dps > 0 ? texts.bestMore(number(best.dps, 1)) : texts.noBestMore}</dd>{/if}
          </div>
        </dl>
      </div>
    </div>
    <div class="axis" role="group" aria-label={texts.axis}>
      {#each AXES as one (one)}<button type="button" aria-pressed={axis === one} onclick={() => (axis = one)}>{texts.axes[one]}</button>{/each}
    </div>
    {#if reach > 0 || current?.span}<Curve {...drawn} dps={arrives} title={texts.curve[axis]} />{/if}
    {#if curve.dronesEstimated}<p>{texts.drones}</p>{/if}
    {#if curve.notCalculated.length > 0}<p><strong>{texts.notCalculated([...new Set(curve.notCalculated.map(nameOf))])}</strong></p>{/if}
    {#if curve.notCalculated.length === 0 && reach === 0}<p>{texts.noWeapons}</p>{/if}
    <!-- Last, so that nothing moves when a tip comes or goes. -->
    <div class={['tip', { found: tip }]} tabindex="-1" role="group" aria-label={TEXTS.ammo.tip} style:margin-bottom="{room}px" bind:this={tipBox}>
      {#if tip}
        <ChargeLook charge={tip.best} large>{' '}<b class="gain">{tip.gain === null ? `${number(tip.best.dps, 1)} DPS` : TEXTS.ammo.gain(percent(tip.gain))}</b></ChargeLook>
        <p>{TEXTS.ammo.instead(weapon, tip.now.name, aim.target.name, km(distance))}</p>
        <button type="button" onclick={() => loadTip(tip)}>{TEXTS.ammo.loadInto(tip.indexes.length, tip.kind)}</button>
      {:else}
        <p>{noTip}</p>
      {/if}
    </div>
  </section>
</Panel>

<Panel name="ammo" {tabs}>
  <Ammo
    bind:this={ammo}
    groups={groups.map((group) => ({ index: group[0]!, label: TEXTS.ammo.modules(group.length, nameOf(group[0]!), placeOf(group[0]!)), charge: loadedIn(group), mixed: isMixed(group) }))}
    chosen={group?.[0] ?? null}
    share={seat === null ? null : choiceAt(seat)}
    {sorts}
    busy={compares && group !== null && !failed && current?.for !== bench.flown}
    {failed}
    target={aim.target.name}
    km={km(distance)}
    onchoose={(index) => (kept = keptOf(groups.find(([first]) => first === index)!))}
    onshare={(alone) => choose(seat!, alone)}
    onload={(typeId) => {
      if (!group) return;
      kept = keptOf(group);
      onload(group, typeId);
    }}
  />
</Panel>

<style>
  section {
    padding: 8px 12px 10px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .tip {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 2px 10px;
    align-content: center;
    align-items: center;
    margin-top: 6px;
    padding: 6px 10px;
    background: var(--wall);
    border: 2px solid transparent;
    border-radius: calc(10px * var(--round));
  }

  .tip.found {
    border-color: var(--lamp);
  }

  .tip > :global(.charge),
  .tip > p:only-child {
    grid-column: 1 / -1;
  }

  .tip :global(.name) {
    font-size: 16px;
  }

  .tip p {
    margin: 0;
    font-size: 14px;
    line-height: 1.2;
  }

  .tip button {
    max-width: 112px;
    padding: 4px 8px;
    line-height: 1.15;
  }

  .gain {
    font-size: 16px;
    color: var(--lamp);
    white-space: nowrap;
  }

  .title,
  .angular,
  .axis {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    align-items: center;
    font-size: 15px;
  }

  .title {
    margin-bottom: 4px;
  }

  h2 {
    margin: 0;
  }

  .angular {
    justify-content: space-between;
    margin-top: 4px;
  }

  .angular button,
  .axis button {
    padding: 4px 10px;
    font-size: 15px;
  }

  button[aria-pressed='false']:not(:hover) {
    color: var(--cream);
    background: var(--wall);
    border-color: var(--outline);
  }

  /* Not only by its colour. */
  button[aria-pressed='true']::before {
    content: '✓ ' / '';
  }

  .help {
    margin: 4px 6px;
  }

  .help dt {
    margin-top: 6px;
    color: var(--lamp);
  }

  .help dd {
    font: 400 15px / 1.3 var(--text);
  }

  .aim {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr));
    gap: 4px 20px;
  }

  .distance {
    display: flex;
    gap: 10px;
    margin-top: 4px;
  }

  label {
    font-weight: 600;
  }

  .slider,
  .field {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .slider {
    flex: 1;
    min-width: 0;
  }

  .slider span {
    flex: 0 0 84px;
  }

  .slider input {
    flex: 1;
    min-width: 0;
  }

  .field {
    flex: 0 0 112px;
  }

  .field span:not(.hidden) {
    flex: 0 0 28px;
  }

  input {
    display: block;
    width: 100%;
    background: var(--wall);
  }

  input[type='range'] {
    padding: 0;
    background: none;
    border: 0;
    accent-color: var(--lamp);
  }

  p {
    margin: 4px 0 0;
    font-size: 15px;
    line-height: 1.25;
  }

  .wrong {
    font-weight: 600;
    color: var(--lamp);
  }

  dl:not(.help) {
    display: grid;
    grid-template-columns: repeat(3, auto);
    justify-content: space-between;
    gap: 4px 12px;
    margin: 8px 0 4px;
  }

  dt {
    font-size: 15px;
    font-weight: 600;
    line-height: 1.2;
  }

  dd {
    margin: 0;
    font: 700 25px / 1.1 var(--numbers);
  }

  /* No word breaks. Only here: with numbers it would share the columns otherwise, and they would need a second line. */
  .unknown {
    overflow-wrap: break-word;
  }

  .arrives dd:not(.more) {
    color: var(--lamp);
  }

  dd.more {
    font: 400 15px / 1.2 var(--text);
  }

  /* A larger number needs a second line there, and the diagram below must not move. */
  @media (min-width: 1800px) {
    dd.more {
      min-height: 2.4em;
    }
  }

  @media (max-width: 560px) {
    dl:not(.help) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    dl:not(.help) > :last-child {
      grid-column: 1 / -1;
    }
  }

  /* There the ammunition stands below it, and must not move under a finger. */
  @media (max-width: 999.98px) {
    .tip {
      min-height: 178px;
    }
  }
</style>
